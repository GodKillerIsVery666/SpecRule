# Proposal: v0124-real-world-battle-fixes

## Goal
Fix all 6 confirmed P0/P1 engineering & DX defects surfaced by our 4-model (`ds`/`mimo`/`minimax`/`sense`) real-world battle test across `nestjs/nest`, `pallets/flask`, `BurntSushi/ripgrep`, and `FluentValidation` under Roundtable `v99` 4/4 consensus.

## Scope
- **P0-1/P0-2 (RED Specialization & Bare-File Guard)**: Unwrap trusted `npm/pnpm/yarn/bun test` (non-symlink `package.json`, strict `vitest run`/`jest`/`node --test`), allow read-only `pytest` flags (`-q`/`--quiet`/`-v`/`--verbose`/`-s`/`-x`/`--no-header`/`--tb=<enum>`), support Cargo workspace `-p <pkg>` + `crates/<pkg>/tests/<stem>.rs`, fix misleading `--test <file>` docs/cards, and hard-block executing bare source files even under `--red --trust`.
- **P0-3 (Cold-Start `init`/`doctor` Binary Probes)**: Skip unavailable `ruff`/`cargo clippy` during `init` with advisory hints (read-only `.venv` hint, never written to shared `config.yaml`), and warn in `doctor` when configured verification binaries are missing.
- **P0-4 (Monorepo `new` Speed & Fingerprint Memoization)**: Lazy-evaluate fingerprints in `getChangeSummary`, reuse `card.summary` in `new.ts`, and memoize verified intermediate ancestor dirs strictly per-call in memory inside `computeWorkspaceFingerprint`.
- **P1-1 / P1-2 / P1-3**: Reject pure-numeric capability names + replace `-c <cap>` with `--capability <name>`, filter `BenchmarkDotNet` projects out of C# test discovery in `multimodule-advisor.ts`, and add opt-in `git-guard install/uninstall --husky` (in-repo non-symlink `.husky/pre-commit`, Husky v8/v9 safe).
