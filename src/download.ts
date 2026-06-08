// Pure-Node logic for obtaining a `cntrdct-lsp` release binary.
//
// This module has NO dependency on the `vscode` API so it can be exercised
// from a headless test (see test/e2e.test.ts). The vscode-aware resolution
// (settings, global storage cache) lives in binaryManager.ts on top of this.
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

const RELEASES_BASE = "https://github.com/ktrysmt/cntrdct/releases/download";
export const DEFAULT_VERSION = "v0.11.0";

export type LogFn = (message: string) => void;

export interface Target {
  /** Rust target triple, e.g. `aarch64-apple-darwin`. */
  triple: string;
  /** Archive format used by the release asset. */
  archive: "tar.gz" | "zip";
  /** Binary file name inside the archive. */
  binaryName: string;
}

/** Binary file name for the current platform. */
export function binaryFileName(): string {
  return process.platform === "win32" ? "cntrdct-lsp.exe" : "cntrdct-lsp";
}

/** Maps the running platform/arch to a published release asset, or null. */
export function currentTarget(): Target | null {
  const { platform, arch } = process;
  const binaryName = binaryFileName();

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

export async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** Looks for `cntrdct-lsp` on PATH; returns the first hit or undefined. */
export async function findOnPath(binaryName: string): Promise<string | undefined> {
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

async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) {
    throw new Error(`GET ${url} -> ${res.status} ${res.statusText}`);
  }
  return res;
}

async function downloadFile(url: string, dest: string): Promise<void> {
  const res = await fetchOk(url);
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(dest, buf);
}

/**
 * Downloads the release asset for `version`/`target`, verifies its SHA-256,
 * extracts the `cntrdct-lsp` binary, and installs it at `destPath`
 * (creating parent directories and marking it executable on POSIX).
 */
export async function installServerBinary(
  version: string,
  target: Target,
  destPath: string,
  log: LogFn,
): Promise<void> {
  const assetBase = `cntrdct-${version}-${target.triple}`;
  const archiveName = `${assetBase}.${target.archive}`;
  const archiveUrl = `${RELEASES_BASE}/${version}/${archiveName}`;
  const shaUrl = `${archiveUrl}.sha256`;

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "cntrdct-lsp-"));
  try {
    const archivePath = path.join(tmpRoot, archiveName);

    log(`fetching ${archiveUrl}`);
    await downloadFile(archiveUrl, archivePath);

    // Verify SHA-256 against the published sidecar. Format: "<hex>  <name>".
    log("verifying checksum");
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
    log(`extracting ${archiveName}`);
    if (target.archive === "tar.gz") {
      await tar.x({ file: archivePath, cwd: extractDir });
    } else {
      await extractZip(archivePath, { dir: extractDir });
    }

    const extractedBinary = path.join(extractDir, assetBase, target.binaryName);
    if (!(await pathExists(extractedBinary))) {
      throw new Error(`binary not found in archive: ${assetBase}/${target.binaryName}`);
    }

    await fs.mkdir(path.dirname(destPath), { recursive: true });
    await fs.copyFile(extractedBinary, destPath);
    if (process.platform !== "win32") {
      await fs.chmod(destPath, 0o755);
    }
    log(`installed cntrdct-lsp to ${destPath}`);
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}
