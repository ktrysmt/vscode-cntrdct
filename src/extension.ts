// cntrdct VS Code extension entry point.
//
// Starts the `cntrdct-lsp` server (a stdio JSON-RPC LSP server shipped by the
// `ktrysmt/cntrdct` crate) and wires its diagnostics into VS Code for Rust,
// Python, TypeScript, and Go. The binary is resolved/downloaded lazily by
// `binaryManager`. The server itself decides which files it can analyse from
// the file extension; the document selector below mirrors that set.

import * as vscode from "vscode";
import {
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
  TransportKind,
} from "vscode-languageclient/node";
import { resolveServerBinary } from "./binaryManager";

const SUPPORTED_LANGUAGES = ["rust", "python", "typescript", "go"];

let client: LanguageClient | undefined;
let output: vscode.OutputChannel;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  output = vscode.window.createOutputChannel("cntrdct");
  context.subscriptions.push(output);

  context.subscriptions.push(
    vscode.commands.registerCommand("cntrdct.showOutputChannel", () => output.show()),
    vscode.commands.registerCommand("cntrdct.restartServer", async () => {
      await stopClient();
      await startClient(context);
    }),
  );

  // Restart on relevant configuration changes so edits to the binary path /
  // version / enable flag take effect without a full window reload.
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async (e) => {
      if (
        e.affectsConfiguration("cntrdct.enable") ||
        e.affectsConfiguration("cntrdct.server.path") ||
        e.affectsConfiguration("cntrdct.server.version") ||
        e.affectsConfiguration("cntrdct.trace.server")
      ) {
        await stopClient();
        await startClient(context);
      }
    }),
  );

  await startClient(context);
}

export async function deactivate(): Promise<void> {
  await stopClient();
}

async function startClient(context: vscode.ExtensionContext): Promise<void> {
  const cfg = vscode.workspace.getConfiguration("cntrdct");
  if (!cfg.get<boolean>("enable", true)) {
    output.appendLine("cntrdct is disabled (cntrdct.enable = false).");
    return;
  }

  let command: string;
  try {
    command = await resolveServerBinary(context, output);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    output.appendLine(`could not start cntrdct: ${message}`);
    void vscode.window
      .showErrorMessage(`cntrdct: ${message}`, "Show Output")
      .then((choice) => {
        if (choice === "Show Output") {
          output.show();
        }
      });
    return;
  }

  const serverOptions: ServerOptions = {
    run: { command, transport: TransportKind.stdio },
    debug: { command, transport: TransportKind.stdio },
  };

  const clientOptions: LanguageClientOptions = {
    documentSelector: SUPPORTED_LANGUAGES.map((language) => ({ scheme: "file", language })),
    outputChannel: output,
    diagnosticCollectionName: "cntrdct",
  };

  client = new LanguageClient(
    "cntrdct",
    "cntrdct Language Server",
    serverOptions,
    clientOptions,
  );

  try {
    await client.start();
    output.appendLine(`cntrdct language server started: ${command}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    output.appendLine(`failed to start language server: ${message}`);
    void vscode.window.showErrorMessage(`cntrdct: failed to start language server. ${message}`);
    client = undefined;
  }
}

async function stopClient(): Promise<void> {
  if (!client) {
    return;
  }
  const stopping = client;
  client = undefined;
  try {
    await stopping.stop();
  } catch {
    // Best-effort: the server may already be gone.
  }
}
