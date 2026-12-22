# SpecRule v0.9.0 Adapter & Toolchain Verification Log

This document records sanitized, reproducible real-device verification evidence for adapter promotions (`experimental` → `verified`) and compiled-language RED specialization tests.

> **Policy**: No adapter may be promoted to `verified` without real-client verification evidence recorded here. Unverified clients (`cursor`, `trae`, `windsurf`, `dsh`, etc.) remain `community` (`experimental: true` in `specrule tools --json`).

---

## 1. Real-Device Adapter Verification (`gemini` CLI → Promoted to `verified`)

- **Date**: `2026-12-22T07:22:33Z`
- **Host OS**: `win32-x64` (Node.js `v24.18.1`)
- **Client**: Google Gemini CLI (`gemini --version` → `0.65.0`)
- **Workspace**: Isolated temporary Git repository (with isolated `HOME` containing `trustedFolders.json` scoped strictly to the temp repo)
- **Checks Executed**:
  1. `specrule init --tools gemini --lang zh-CN --yes` → **exit 0** (generated `.gemini/skills/specrule-*` and appended `<!-- SPECRULE:START/END -->` managed block to existing `GEMINI.md` without altering user content).
  2. `gemini skills list` → **exit 0**, **10/10** SpecRule skills natively discovered and marked `[Enabled]`:
     - `specrule-archive [Enabled]`
     - `specrule-debug [Enabled]`
     - `specrule-execute [Enabled]`
     - `specrule-explore [Enabled]`
     - `specrule-propose [Enabled]`
     - `specrule-review [Enabled]`
     - `specrule-tdd [Enabled]`
     - `specrule-using [Enabled]`
     - `specrule-verify [Enabled]`
     - `specrule-worktree [Enabled]`
  3. `specrule doctor --json` → **exit 0** (SHA-256 verified across all synced skills & `GEMINI.md`).
  4. `specrule update` → **exit 0** (idempotent re-sync).
  5. `specrule uninstall` → **exit 0** (stripped managed block from `GEMINI.md`, preserved pre-existing user note, removed `.gemini/skills/specrule-*`).
- **Decision**: Promoted `gemini` to `maturity: 'verified'` (`experimental: false`). Total verified core adapters: **5** (`claude`, `codex`, `antigravity`, `gemini`, `universal`); remaining **19** adapters stay `community` (`experimental: true`).

### Adapters Kept `community / experimental` (Honest Non-Promotion Record)
- **`dsh` (`0.3.0-rc.4`)**: `specrule init --tools dsh` and `doctor` succeeded (`exit 0`), generating `.dsh/skills/` + `AGENTS.md`. However, `dsh --profile headless` exited `1` on this host due to an unconfigured provider model (`UNKNOWN_MODEL`), so end-to-end agent execution was not completed. Per verification policy, `dsh` remains `community` (`experimental: true`).
- **`cursor`, `trae`, `windsurf`, `opencode`, `qwen`, `kimi`, etc.**: Not installed on this verification host; remain `community` (`experimental: true`), guarded by automated tests in `tests/adapters.test.ts` and `tests/docs-consistency.test.ts`.

---

## 2. Four-State Multi-Language Verification Matrix

| Language | Trusted Single-Target RED Specialization | Auto Blind Probe (`specrule probe`) | Verification Evidence State |
| :--- | :--- | :--- | :--- |
| **JS / TS** | `vitest`, `jest`, `node --test` (`supported`) | `native` (Vitest / `node --test`) | **Live verified** (local + 3-OS CI + 12-arm cross-model) |
| **Python** | `pytest`, `unittest` (`supported`) | `native` (`pytest` / stdlib `unittest`) | **Live verified** (local + 3-OS CI + 12-arm cross-model) |
| **Rust** | `cargo test` (`supported`) | `native` (zero-config temp mount) | **Live verified** (local + 3-OS CI + 12-arm cross-model) |
| **Go** | `go test` (`supported`) | `native` (package-dir temp copy) | **Unit & stub verified** (`go` not installed on local Win host; tested via stub/parser unit suites) |
| **C# / .NET** | `dotnet test --filter` (`supported`) | `manual-cmd` | **Live 3-OS CI verified** (`Run 51008605508`: Ubuntu 20/22, Windows 20/22, macOS 20 via `tests/v090-compiled-live-red.test.ts`); `not-installed` on local Win host (explicit `skipIf`) |
| **C / C++** | `ctest -R` (`supported`) | `manual-cmd` | **Live 3-OS CI verified** (`Run 51008605508`: Ubuntu 20/22, Windows 20/22, macOS 20 via `tests/v090-compiled-live-red.test.ts`); `not-installed` on local Win host (explicit `skipIf`) |
| **Java** | `mvn test -Dtest=`, `gradle test --tests` (`supported`) | `manual-cmd` | **Unit & stub verified** (blind-audited for goal/task/flag smuggling & `Outer$InnerTest`; `mvn`/`gradle` not installed locally; note Windows `.cmd`/`.bat` requires `--trust` for `shell: false` safety) |
| **Kotlin** | `gradle test --tests`, `mvn test -Dtest=` (`supported`) | `manual-cmd` | **Unit & stub verified** (`.kts` workspace attribution verified via stub suites) |
