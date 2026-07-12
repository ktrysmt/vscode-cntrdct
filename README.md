# cntrdct for VS Code

Inline diagnostics from [cntrdct](https://github.com/ktrysmt/cntrdct), an
evidence-based contradiction linter. Every finding cites the peer-reviewed
prior art that justifies the detection.

This extension is a thin client: it launches the `cntrdct-lsp` language server
(shipped by the `cntrdct` crate) and renders its diagnostics in the editor.

## Installation

This extension is distributed as a `.vsix` on
[GitHub Releases](https://github.com/ktrysmt/vscode-cntrdct/releases) — it is
not published to the VS Code Marketplace.

1. Download the latest `vscode-cntrdct-<version>.vsix` from the
   [Releases page](https://github.com/ktrysmt/vscode-cntrdct/releases/latest).
2. Install it from the command line:

   ```sh
   code --install-extension vscode-cntrdct-<version>.vsix
   ```

   Or, in VS Code: open the Extensions view, click the `...` menu in its
   header, and choose "Install from VSIX...".

To update later, download the newer `.vsix` and run the same command with
`--force` to replace the installed version:

```sh
code --install-extension vscode-cntrdct-<version>.vsix --force
```

## Supported languages

Rust, Python, TypeScript (`.ts` / `.mts` / `.cts`), and Go.

The cross-cutting detectors are:

- arg-swap — swapped call arguments
- clone-drift — drifted copy-pasted clones
- comment-code — doc/code contradictions
- unreachable-after-terminator — code after a divergent terminator
- pr-miner — association-rule violations mined from the corpus

(Rust also ships `config-interaction`, and Python ships
`unreachable-except`.)

## How the server binary is obtained

On first activation the extension downloads the matching `cntrdct-lsp` binary
from [cntrdct's GitHub Releases](https://github.com/ktrysmt/cntrdct/releases),
verifies its SHA-256, and caches it under the extension's global storage. No
binary is bundled in the `.vsix`.

Prebuilt binaries exist for:

| OS | Arch | Target |
| --- | --- | --- |
| Linux | x64 | `x86_64-unknown-linux-gnu` |
| Linux | arm64 | `aarch64-unknown-linux-gnu` |
| macOS | arm64 (Apple Silicon) | `aarch64-apple-darwin` |
| Windows | x64 | `x86_64-pc-windows-msvc` |

On any other platform (for example Intel macOS), install the server yourself —
`cargo install cntrdct --features lsp` — and point the extension at it via
`cntrdct.server.path`, or place `cntrdct-lsp` on your `PATH`.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `cntrdct.enable` | `true` | Enable/disable the language server. |
| `cntrdct.server.path` | `""` | Absolute path to a `cntrdct-lsp` binary. Overrides the download. |
| `cntrdct.server.version` | `v0.15.1` | Release tag to download when no `server.path` is set. |
| `cntrdct.trace.server` | `off` | Trace JSON-RPC traffic (`off` / `messages` / `verbose`). |

## Commands

- `cntrdct: Restart Language Server`
- `cntrdct: Show Output Channel`

## Privacy / network

The default `scan` path is deterministic and network-free. This extension only
reaches the network to download the `cntrdct-lsp` release asset on first use
(or when `cntrdct.server.version` changes). It never sends your source code
anywhere.

## Development

```sh
pnpm install
pnpm run compile        # bundle to dist/extension.js
pnpm run watch          # rebuild on change
pnpm run check-types    # tsc --noEmit
pnpm run lint
pnpm run test:e2e       # download cntrdct-lsp + drive a real LSP round-trip
pnpm run package        # build a .vsix (requires @vscode/vsce)
```

`test:e2e` runs headlessly (no VS Code). It obtains a real `cntrdct-lsp`
binary (downloaded, or `CNTRDCT_LSP_PATH` if set) and asserts that opening a
document yields a diagnostic with `source: "cntrdct"`. It skips with exit 0 on
platforms with no prebuilt asset.

Press F5 in VS Code to launch an Extension Development Host.

## License

MIT. See [LICENSE](./LICENSE).
