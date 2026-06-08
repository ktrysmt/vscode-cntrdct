// Headless end-to-end test for the cntrdct LSP integration.
//
// It exercises the real client path without VS Code:
//   1. Obtains a real `cntrdct-lsp` binary via download.ts (the same code the
//      extension's binaryManager builds on), or reuses one from
//      CNTRDCT_LSP_PATH.
//   2. Spawns it and drives an LSP round-trip over stdio with a hand-rolled
//      JSON-RPC client: initialize -> initialized -> didOpen -> wait for
//      publishDiagnostics -> shutdown -> exit.
//   3. Asserts a diagnostic fires with source "cntrdct" and the
//      unreachable-after-terminator detector id, mirroring tests/lsp_smoke.rs
//      in the cntrdct crate.
//
// Run: `pnpm run test:e2e`. On a platform with no prebuilt asset (and no
// CNTRDCT_LSP_PATH), the test skips with exit code 0.

import assert from "node:assert/strict";
import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_VERSION,
  binaryFileName,
  currentTarget,
  installServerBinary,
  pathExists,
} from "../src/download";

interface JsonRpcMessage {
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

/** Minimal JSON-RPC-over-stdio client for an LSP server. */
class LspClient {
  private nextId = 1;
  private buffer = Buffer.alloc(0);
  private pending = new Map<number, (msg: JsonRpcMessage) => void>();
  private notificationWaiters: Array<{
    predicate: (msg: JsonRpcMessage) => boolean;
    resolve: (msg: JsonRpcMessage) => void;
  }> = [];

  constructor(private proc: ChildProcessWithoutNullStreams) {
    proc.stdout.on("data", (chunk: Buffer) => this.onData(chunk));
    proc.stderr.on("data", (chunk: Buffer) => process.stderr.write(chunk));
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) {
        return;
      }
      const header = this.buffer.subarray(0, headerEnd).toString("ascii");
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match) {
        // Malformed header; drop it to avoid an infinite loop.
        this.buffer = this.buffer.subarray(headerEnd + 4);
        continue;
      }
      const length = Number(match[1]);
      const bodyStart = headerEnd + 4;
      if (this.buffer.length < bodyStart + length) {
        return;
      }
      const body = this.buffer.subarray(bodyStart, bodyStart + length).toString("utf8");
      this.buffer = this.buffer.subarray(bodyStart + length);
      this.dispatch(JSON.parse(body) as JsonRpcMessage);
    }
  }

  private dispatch(msg: JsonRpcMessage): void {
    if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
      const cb = this.pending.get(msg.id as number);
      if (cb) {
        this.pending.delete(msg.id as number);
        cb(msg);
      }
      return;
    }
    if (msg.method) {
      for (let i = 0; i < this.notificationWaiters.length; i++) {
        const waiter = this.notificationWaiters[i];
        if (waiter.predicate(msg)) {
          this.notificationWaiters.splice(i, 1);
          waiter.resolve(msg);
          return;
        }
      }
    }
  }

  private send(msg: JsonRpcMessage): void {
    const payload = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...msg }), "utf8");
    const header = `Content-Length: ${payload.length}\r\n\r\n`;
    this.proc.stdin.write(header);
    this.proc.stdin.write(payload);
  }

  request(method: string, params?: unknown): Promise<JsonRpcMessage> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.send(params === undefined ? { id, method } : { id, method, params });
    });
  }

  notify(method: string, params?: unknown): void {
    this.send(params === undefined ? { method } : { method, params });
  }

  waitForNotification(predicate: (msg: JsonRpcMessage) => boolean): Promise<JsonRpcMessage> {
    return new Promise((resolve) => {
      this.notificationWaiters.push({ predicate, resolve });
    });
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`timed out after ${ms}ms: ${label}`)), ms),
    ),
  ]);
}

async function resolveBinary(): Promise<string | null> {
  const envPath = process.env.CNTRDCT_LSP_PATH;
  if (envPath && (await pathExists(envPath))) {
    console.log(`[e2e] using CNTRDCT_LSP_PATH: ${envPath}`);
    return envPath;
  }
  const target = currentTarget();
  if (!target) {
    return null;
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cntrdct-e2e-"));
  const dest = path.join(dir, binaryFileName());
  console.log(`[e2e] downloading cntrdct-lsp ${DEFAULT_VERSION} (${target.triple})`);
  await installServerBinary(DEFAULT_VERSION, target, dest, (m) => console.log(`[e2e]   ${m}`));
  return dest;
}

async function main(): Promise<void> {
  const binary = await resolveBinary();
  if (!binary) {
    console.log(`[e2e] SKIP: no prebuilt cntrdct-lsp for ${process.platform}/${process.arch}`);
    return;
  }

  // A Rust function whose statement after `return` is unreachable.
  const source = "fn demo() -> i32 {\n    return 1;\n    let _x = 2;\n}\n";
  const fileDir = await fs.mkdtemp(path.join(os.tmpdir(), "cntrdct-e2e-src-"));
  const filePath = path.join(fileDir, "sample.rs");
  await fs.writeFile(filePath, source);
  const uri = pathToFileURL(filePath).toString();

  const proc = spawn(binary, [], { stdio: ["pipe", "pipe", "pipe"] });
  const client = new LspClient(proc);
  const exited = new Promise<number>((resolve) => proc.on("exit", (code) => resolve(code ?? -1)));

  try {
    const init = await withTimeout(
      client.request("initialize", { processId: process.pid, rootUri: null, capabilities: {} }),
      20000,
      "initialize",
    );
    assert.ok(init.result, "initialize returned a result");

    client.notify("initialized", {});

    const diagnosticsPromise = client.waitForNotification(
      (msg) =>
        msg.method === "textDocument/publishDiagnostics" &&
        (msg.params as { uri?: string }).uri === uri &&
        ((msg.params as { diagnostics?: unknown[] }).diagnostics?.length ?? 0) > 0,
    );

    client.notify("textDocument/didOpen", {
      textDocument: { uri, languageId: "rust", version: 1, text: source },
    });

    const diagMsg = await withTimeout(diagnosticsPromise, 20000, "publishDiagnostics");
    const params = diagMsg.params as {
      diagnostics: Array<{ source?: string; code?: unknown; severity?: number; message?: string }>;
    };

    assert.ok(params.diagnostics.length > 0, "at least one diagnostic was published");
    const codes = params.diagnostics.map((d) => String(d.code));
    assert.ok(
      params.diagnostics.every((d) => d.source === "cntrdct"),
      `every diagnostic has source "cntrdct" (got ${params.diagnostics.map((d) => d.source).join(",")})`,
    );
    assert.ok(
      codes.includes("unreachable-after-terminator"),
      `unreachable-after-terminator fired (got codes: ${codes.join(",")})`,
    );

    console.log(`[e2e] OK: ${params.diagnostics.length} diagnostic(s), codes=[${codes.join(",")}]`);

    const shutdown = await withTimeout(client.request("shutdown"), 10000, "shutdown");
    assert.ok(shutdown.error === undefined, "shutdown returned without error");
    client.notify("exit");
    proc.stdin.end();

    const code = await withTimeout(exited, 10000, "process exit");
    assert.equal(code, 0, "server exited cleanly after shutdown/exit");
    console.log("[e2e] server exited cleanly");
  } finally {
    if (proc.exitCode === null) {
      proc.kill();
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[e2e] FAIL:", err);
    process.exit(1);
  });
