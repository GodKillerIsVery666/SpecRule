# Proposal: Promote GitHub Copilot (`copilot`) to `verified` (10 Verified + 14 Community), CRLF-Safe Sandbox Harness & Thinking-Language Guidance (`v0.12.1`)

## Why
GitHub Copilot Desktop `1.8.0` (`copilot-runtime 1.0.126-4`, Autopilot mode) completed a full real-device Level-2 SDD×TDD sandbox closure (`quota-overdraft-guard`, `STRONG` RED `0770b444dcb2df43`, `4/4` tests PASS, living spec merged, `doctor` exit 0, 23/23 managed files + user custom rule intact inside Copilot's isolated Git worktree). During live verification we also uncovered that Windows `core.autocrlf=true` worktree checkouts convert LF → CRLF in `prepare-ide-level2-sandbox.mjs`, and users requested Chinese thinking/reasoning guidance under `language: zh-CN`.

## What Changes
- Promote `copilot` (`GitHub Copilot`) to `maturity: 'verified'` in `src/adapters/registry.ts` (**10 verified core + 14 experimental community**), record real-device Section 1F evidence in `docs/verification/adapter-verification-v090.md`, and sync `README.md`, `README_en.md`, `ARCHITECTURE.md`, and version manifests to `0.12.1`.
- Normalize `\r\n` → `\n` in `scripts/prepare-ide-level2-sandbox.mjs` `sha256File()` so Windows `core.autocrlf=true` isolated worktree checkouts verify cleanly without false-failing while still blocking any real content tampering.
- Extend `renderLanguageProtocol()` in `src/core/protocol.ts` to include thinking/reasoning summaries alongside dialogue/specs/checklists under `zh-CN` and `auto` modes, and resync repository adapters.
