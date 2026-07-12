# Changelog

All notable changes to the cntrdct VS Code extension are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.15.1] - 2026-07-12

### Added

- Initial extension scaffolding (R-6, Phase 2 of `docs/spec/lsp-v0.md`).
- LSP client that launches `cntrdct-lsp` over stdio for Rust, Python,
  TypeScript, and Go.
- Lazy binary management: downloads the matching `cntrdct-lsp` release asset
  from GitHub Releases, verifies its SHA-256, and caches it in global storage.
- Settings: `cntrdct.enable`, `cntrdct.server.path`, `cntrdct.server.version`,
  `cntrdct.trace.server`.
- Commands: `cntrdct: Restart Language Server`, `cntrdct: Show Output Channel`.
- Headless end-to-end test (`pnpm run test:e2e`) that downloads a real
  `cntrdct-lsp` and drives an initialize -> didOpen -> publishDiagnostics ->
  shutdown round-trip; wired into CI.

### Changed

- Split the vscode-free download/verify/extract core into `src/download.ts`
  so it can be exercised headlessly; `src/binaryManager.ts` now layers the
  VS Code settings / global-storage cache on top.
