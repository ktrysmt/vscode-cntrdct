// Resolves a `cntrdct-lsp` binary for the current platform (vscode-aware).
//
// Resolution order:
//   1. `cntrdct.server.path` setting (explicit override).
//   2. A previously downloaded binary cached in the extension's global storage.
//   3. Download the pinned release from GitHub Releases (download.ts).
//   4. Fall back to a `cntrdct-lsp` found on PATH (also used when the platform
//      has no prebuilt asset or a download fails).

import * as path from "path";
import * as vscode from "vscode";
import {
  DEFAULT_VERSION,
  Target,
  binaryFileName,
  currentTarget,
  findOnPath,
  installServerBinary,
  pathExists,
} from "./download";

function cachedBinaryPath(
  context: vscode.ExtensionContext,
  version: string,
  target: Target,
): string {
  return path.join(context.globalStorageUri.fsPath, "bin", version, target.binaryName);
}

/**
 * Resolves an absolute path to a usable `cntrdct-lsp` binary, downloading it
 * on first use. Throws with an actionable message when no binary can be found.
 */
export async function resolveServerBinary(
  context: vscode.ExtensionContext,
  output: vscode.OutputChannel,
): Promise<string> {
  const log = (m: string) => output.appendLine(m);
  const cfg = vscode.workspace.getConfiguration("cntrdct");

  const explicit = (cfg.get<string>("server.path") ?? "").trim();
  if (explicit) {
    if (await pathExists(explicit)) {
      log(`using cntrdct.server.path: ${explicit}`);
      return explicit;
    }
    throw new Error(`cntrdct.server.path is set but the file was not found: ${explicit}`);
  }

  const version = (cfg.get<string>("server.version") ?? DEFAULT_VERSION).trim() || DEFAULT_VERSION;
  const target = currentTarget();
  const binaryName = binaryFileName();

  if (!target) {
    const onPath = await findOnPath(binaryName);
    if (onPath) {
      log(`using cntrdct-lsp from PATH: ${onPath}`);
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
    log(`using cached cntrdct-lsp: ${cached}`);
    return cached;
  }

  try {
    log(`downloading cntrdct-lsp ${version} (${target.triple})`);
    await installServerBinary(version, target, cached, log);
    return cached;
  } catch (err) {
    log(`download failed: ${err instanceof Error ? err.message : String(err)}`);
    const onPath = await findOnPath(binaryName);
    if (onPath) {
      log(`falling back to cntrdct-lsp from PATH: ${onPath}`);
      return onPath;
    }
    throw new Error(
      `Failed to obtain cntrdct-lsp ${version} for ${target.triple}: ` +
        `${err instanceof Error ? err.message : String(err)}. ` +
        `Check your network, the 'cntrdct.server.version' setting, or set 'cntrdct.server.path'.`,
    );
  }
}
