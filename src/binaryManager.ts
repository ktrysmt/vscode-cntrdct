// Resolves a `cntrdct-lsp` binary for the current platform.
//
// Resolution order:
//   1. `cntrdct.server.path` setting (explicit override).
//   2. A previously downloaded binary cached in the extension's global storage.
//   3. Download the pinned release from GitHub Releases, verify its SHA-256,
//      and extract it into global storage.
//   4. Fall back to a `cntrdct-lsp` found on PATH (also used when the platform
//      has no prebuilt asset or a download fails).
//
// The release asset layout mirrors `ktrysmt/cntrdct`'s `release.yml`:
//   cntrdct-<tag>-<target>.tar.gz   (Linux / macOS)
//   cntrdct-<tag>-<target>.zip      (Windows)
// each containing a top-level `cntrdct-<tag>-<target>/` directory with the
// `cntrdct-lsp` (or `cntrdct-lsp.exe`) binary inside, plus a `.sha256` sidecar.

import * as crypto from "crypto";
import * as fs from "fs/promises";
import { createReadStream } from "fs";
import * as os from "os";
import * as path from "path";
import * as tar from "tar";
import extractZip from "extract-zip";
import * as vscode from "vscode";

const RELEASES_BASE = "https://github.com/ktrysmt/cntrdct/releases/download";
export const DEFAULT_VERSION = "v0.11.0";

interface Target {
  /** Rust target triple, e.g. `aarch64-apple-darwin`. */
  triple: string;
  /** Archive format used by the release asset. */
  archive: "tar.gz" | "zip";
  /** Binary file name inside the archive. */
  binaryName: string;
}

/** Maps the running platform/arch to a published release asset, or null. */
export function currentTarget(): Target | null {
  const { platform, arch } = process;
  const binaryName = platform === "win32" ? "cntrdct-lsp.exe" : "cntrdct-lsp";

  if (platform === "linux" && arch === "x64") {
    return { triple: "x86_64-unknown-linux-gnu", archive: "tar.gz", binaryName };
  }
  if (platform === "linux" && arch === "arm64") {
    return { triple: "aarch64-unknown-linux-gnu", archive: "tar.gz", binaryName };
  }
  if (platform === "darwin" && arch === "arm64") {
    return { triple: "aarch64-apple-darwin", archive: "tar.gz", binaryName };
  }
  if (platform === "win32" && arch === "x64") {
    return { triple: "x86_64-pc-windows-msvc", archive: "zip", binaryName };
  }
  return null;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function cachedBinaryPath(
  context: vscode.ExtensionContext,
  version: string,
  target: Target,
): string {
  return path.join(context.globalStorageUri.fsPath, "bin", version, target.binaryName);
}

/** Looks for `cntrdct-lsp` on PATH; returns the first hit or undefined. */
async function findOnPath(binaryName: string): Promise<string | undefined> {
  const pathVar = process.env.PATH;
  if (!pathVar) {
    return undefined;
  }
  for (const dir of pathVar.split(path.delimiter)) {
    if (!dir) {
      continue;
    }
    const candidate = path.join(dir, binaryName);
    if (await pathExists(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

async function sha256OfFile(file: string): Promise<string> {
  return await new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = createReadStream(file);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

async function downloadFile(url: string, dest: string): Promise<void> {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) {
    throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(dest, buf);
}

/** Downloads, verifies, and extracts the release asset into the cache. */
async function downloadAndExtract(
  context: vscode.ExtensionContext,
  version: string,
  target: Target,
  output: vscode.OutputChannel,
): Promise<void> {
  const assetBase = `cntrdct-${version}-${target.triple}`;
  const archiveName = `${assetBase}.${target.archive}`;
  const archiveUrl = `${RELEASES_BASE}/${version}/${archiveName}`;
  const shaUrl = `${archiveUrl}.sha256`;

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "cntrdct-lsp-"));
  try {
    const archivePath = path.join(tmpRoot, archiveName);

    output.appendLine(`fetching ${archiveUrl}`);
    await downloadFile(archiveUrl, archivePath);

    // Verify SHA-256 against the published sidecar. Format: "<hex>  <name>".
    output.appendLine(`verifying checksum`);
    const shaText = await (await fetchOk(shaUrl)).text();
    const expected = shaText.trim().split(/\s+/)[0]?.toLowerCase();
    const actual = (await sha256OfFile(archivePath)).toLowerCase();
    if (!expected || expected !== actual) {
      throw new Error(
        `checksum mismatch for ${archiveName}: expected ${expected ?? "<none>"}, got ${actual}`,
      );
    }

    const extractDir = path.join(tmpRoot, "extract");
    await fs.mkdir(extractDir, { recursive: true });
    output.appendLine(`extracting ${archiveName}`);
    if (target.archive === "tar.gz") {
      await tar.x({ file: archivePath, cwd: extractDir });
    } else {
      await extractZip(archivePath, { dir: extractDir });
    }

    const extractedBinary = path.join(extractDir, assetBase, target.binaryName);
    if (!(await pathExists(extractedBinary))) {
      throw new Error(`binary not found in archive: ${assetBase}/${target.binaryName}`);
    }

    const dest = cachedBinaryPath(context, version, target);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(extractedBinary, dest);
    if (process.platform !== "win32") {
      await fs.chmod(dest, 0o755);
    }
    output.appendLine(`installed cntrdct-lsp to ${dest}`);
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) {
    throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`);
  }
  return res;
}

/**
 * Resolves an absolute path to a usable `cntrdct-lsp` binary, downloading it
 * on first use. Throws with an actionable message when no binary can be found.
 */
export async function resolveServerBinary(
  context: vscode.ExtensionContext,
  output: vscode.OutputChannel,
): Promise<string> {
  const cfg = vscode.workspace.getConfiguration("cntrdct");

  const explicit = (cfg.get<string>("server.path") ?? "").trim();
  if (explicit) {
    if (await pathExists(explicit)) {
      output.appendLine(`using cntrdct.server.path: ${explicit}`);
      return explicit;
    }
    throw new Error(`cntrdct.server.path is set but the file was not found: ${explicit}`);
  }

  const version = (cfg.get<string>("server.version") ?? DEFAULT_VERSION).trim() || DEFAULT_VERSION;
  const target = currentTarget();
  const binaryName = process.platform === "win32" ? "cntrdct-lsp.exe" : "cntrdct-lsp";

  if (!target) {
    const onPath = await findOnPath(binaryName);
    if (onPath) {
      output.appendLine(`using cntrdct-lsp from PATH: ${onPath}`);
      return onPath;
    }
    throw new Error(
      `No prebuilt cntrdct-lsp for ${process.platform}/${process.arch}. ` +
        `Install it (e.g. 'cargo install cntrdct --features lsp') and set 'cntrdct.server.path', ` +
        `or add 'cntrdct-lsp' to your PATH.`,
    );
  }

  const cached = cachedBinaryPath(context, version, target);
  if (await pathExists(cached)) {
    output.appendLine(`using cached cntrdct-lsp: ${cached}`);
    return cached;
  }

  try {
    await downloadAndExtract(context, version, target, output);
    return cached;
  } catch (err) {
    output.appendLine(`download failed: ${err instanceof Error ? err.message : String(err)}`);
    const onPath = await findOnPath(binaryName);
    if (onPath) {
      output.appendLine(`falling back to cntrdct-lsp from PATH: ${onPath}`);
      return onPath;
    }
    throw new Error(
      `Failed to obtain cntrdct-lsp ${version} for ${target.triple}: ` +
        `${err instanceof Error ? err.message : String(err)}. ` +
        `Check your network, the 'cntrdct.server.version' setting, or set 'cntrdct.server.path'.`,
    );
  }
}
