# Changelog

All notable changes to the cntrdct VS Code extension are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Initial extension scaffolding (R-6, Phase 2 of `docs/spec/lsp-v0.md`).
- LSP client that launches `cntrdct-lsp` over stdio for Rust, Python,
  TypeScript, and Go.
- Lazy binary management: downloads the matching `cntrdct-lsp` release asset
  from GitHub Releases, verifies its SHA-256, and caches it in global storage.
- Settings: `cntrdct.enable`, `cntrdct.server.path`, `cntrdct.server.version`,
  `cntrdct.trace.server`.
- Commands: `cntrdct: Restart Language Server`, `cntrdct: Show Output Channel`.
