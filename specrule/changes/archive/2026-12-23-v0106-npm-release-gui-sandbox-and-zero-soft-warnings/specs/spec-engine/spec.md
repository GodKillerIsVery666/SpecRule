# Delta Specification: spec-engine

## ADDED Requirements

### Requirement: v0.10.6 npm Official Publishing Readiness, GUI Sandbox Expansion & Zero Soft-Warning Codebase
The system SHALL provide reproducible npm publishing automation with tarball integrity verification, expand the 60-second human-in-the-loop GUI IDE Level-2 sandbox harness to `copilot`, `qoder`, and `lingma`, and keep 100% of `src/` TypeScript modules strictly under the 700-line soft budget with zero runtime circular dependencies.

#### Scenario [S1]: npm OIDC + NPM_TOKEN dual-path release workflow & tarball guard
- **GIVEN** `package.json`, `.github/workflows/release.yml`, and `docs/publishing-npm.md`
- **WHEN** auditing npm publishing readiness and tarball contents
- **THEN** `package.json` declares `"publishConfig": { "access": "public", "provenance": true }`, `release.yml` validates tarball inclusions/exclusions and supports both OIDC Trusted Publishing (`NPM_OIDC_ENABLED`) and `NPM_TOKEN` with `npm view` idempotency, and `docs/publishing-npm.md` documents the setup without prematurely claiming live npm availability in `README.md`.

#### Scenario [S2]: GUI IDE 60s Level-2 sandbox supports copilot, qoder & lingma without corrupting user custom rules
- **GIVEN** `scripts/prepare-ide-level2-sandbox.mjs`
- **WHEN** preparing and verifying isolated sandboxes for `copilot`, `qoder`, and `lingma` (and rejecting unsupported tool IDs)
- **THEN** each sandbox initializes cleanly, SHA-256 locks all managed adapter files, preserves user custom rules intact on `--verify`, and keeps unverified adapters honestly marked `community` in `src/adapters/registry.ts`.

#### Scenario [S3]: Zero >=700-line soft warnings across 100% of src/ with zero circular dependencies and preserved facade exports
- **GIVEN** the refactored `src/` modules (`jvm-probe.ts`, `diff-audit.ts`, `spec-parser.ts`, `csharp-lexer.ts`, `test-counter.ts` and their extracted leaf modules)
- **WHEN** running `npm run lint:size`, `npm run lint:cycles`, and importing all existing exports from `dist/`
- **THEN** `lint:size` reports 0 files `>= 700` lines, `lint:cycles` reports 0 runtime cycles and 0 case mismatches, all legacy exports remain 100% intact, and `v0.10.6` version metadata + `CHANGELOG.md` are synced.

### Invariant:
- `release.yml` 必须在 npm 未配置凭据时优雅跳过 npm 发布而不阻断 GitHub Release，且绝不允许将 `tests/`、`specrule/` 或 `.git/` 打包进 npm tarball；未通过真机 Level-2 实测的 GUI 适配器绝不升格为 `verified`。
