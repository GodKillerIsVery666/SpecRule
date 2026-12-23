# SpecRule v0.9.0 Adapter & Toolchain Verification Log

This document records sanitized, reproducible real-device verification evidence for adapter promotions (`experimental` → `verified`) and compiled-language RED specialization tests.

> **Policy**: No adapter may be promoted to `verified` without real-client verification evidence recorded here. Unverified clients (`cursor`, `windsurf`, `dsh`, etc.) remain `community` (`experimental: true` in `specrule tools --json`).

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
- **Decision**: Promoted `gemini` to `maturity: 'verified'` (`experimental: false`).

## 1B. Real-Device GUI IDE Adapter Verification (`trae` / `Trae CN 3.4.18` → Promoted to `verified` in `v0.10.1`)

- **Date (UTC)**: `2026-12-23T06:29:56Z` – `2026-12-23T06:39:19Z`
- **Host OS**: `win32-x64` (Node.js `v24.18.1`)
- **Client**: ByteDance **Trae CN `3.4.18`** (CLI/Electron `1.107.1`, commit `e9a230d57e18d2277818242552b82a145ef27ba0`, x64)
- **SpecRule Commit**: `53bcbd0` (`v0.10.0`)
- **Level-1 Filesystem Hygiene (`2026-12-23T01:20:14Z`)**: PASS — `specrule init --tools trae --lang zh-CN --yes` (`10` skills under `.trae/skills/`, `8` commands under `.trae/commands/`, `.trae/rules/specrule.md`), `doctor --json` (`exit 0`), `update` (`exit 0`), `uninstall` (`exit 0`, preserved pre-existing `.trae/rules/user-custom.md` byte-for-byte).
- **Level-2 Real GUI Session Proof (`scripts/prepare-ide-level2-sandbox.mjs --tool trae` & `--verify`)**:
  - Opened isolated temporary Git sandbox (`baseSha: b30ef2b0e169b674426b51f6dbb9c81af35ee740`) directly in **Trae CN `3.4.18`** and executed the 3 natural-language prompts (zero user CLI commands).
  - **Rule & Skill Ingestion Observed**: Trae CN automatically loaded `.trae/rules/specrule.md` & `.trae/skills/*`, responded in Simplified Chinese per `language: zh-CN`, executed zero-command Autopilot SDD×TDD for both `quick` (`2026-12-23-quota-overdraw-guard`) and `full` (`2026-12-23-quota-overdraw-redgreen`), recorded a genuine **`STRONG` RED receipt** (`prodFingerprintAtRed: e08dd0e015c35777`, `failedCount: 1`, real behavioral assertion failure in `tests/quota.test.mjs`), implemented `src/quota.mjs`, mapped `[S1]`/`[S2]` Chinese tests (`3/3` passing in `node --test`), ran `specrule finish` cleanly (`verifiedFingerprint: dc8d940a09945d7d`, `verifiedArtifactsFingerprint: 5ad3ecff36c0b962`), and synced living spec `specrule/specs/quota/spec.md` + `specrule/spec-index.json`.
  - **Cryptographic Sandbox Audit (`--verify`, `exit 0`)**: `checksumsValid: true` (**23/23** `.trae/` managed files SHA-256 intact, `0` mismatches), `userCustomRuleIntact: true` (`.trae/rules/user-custom.md` byte-for-byte untouched), `doctorExitCode: 0`, `readyForHumanLevel2PromotionLog: true`.
  - **Verification Scope Disclosure**: Single-device, single-session proof bound to `Trae CN 3.4.18` (`win32-x64`); re-verify on future major Trae client architecture changes.
- **Decision**: Promoted `trae` to `maturity: 'verified'` (`experimental: false`) in `v0.10.1` — our first Level-2 verified GUI IDE adapter! Total verified core adapters: **6** (`claude`, `codex`, `antigravity`, `gemini`, `trae`, `universal`); remaining **18** adapters stay `community` (`experimental: true`).

### Adapters Kept `community / experimental` (Honest Non-Promotion Record)
- **`dsh` (`0.3.0-rc.4`)**: `specrule init --tools dsh` and `doctor` succeeded (`exit 0`), generating `.dsh/skills/` + `AGENTS.md`. However, `dsh --profile headless` exited `1` on this host due to an unconfigured provider model (`UNKNOWN_MODEL`), so end-to-end agent execution was not completed. Per verification policy, `dsh` remains `community` (`experimental: true`).
- **`cursor`, `windsurf`, `opencode`, `qwen`, `kimi`, etc.**: Not installed on this verification host; remain `community` (`experimental: true`), guarded by automated tests in `tests/adapters.test.ts`, `tests/docs-consistency.test.ts`, `tests/v091-ci-and-csharp-probe.test.ts`, and `tests/v0101-trae-verified.test.ts`. Community real-device submissions follow [`gui-ide-verification-protocol.md`](./gui-ide-verification-protocol.md) and can use `node scripts/prepare-ide-level2-sandbox.mjs --tool <cursor|windsurf>`.

---

## 2. Four-State Multi-Language Verification Matrix

| Language | Trusted Single-Target RED Specialization | Auto Blind Probe (`specrule probe`) | Verification Evidence State |
| :--- | :--- | :--- | :--- |
| **JS / TS** | `vitest`, `jest`, `node --test` (`supported`) | `native` (Vitest / `node --test`) | **Live verified** (local + 3-OS CI + 117-run Brownfield) |
| **Python** | `pytest`, `unittest` (`supported`) | `native` (`pytest` / stdlib `unittest`) | **Live verified** (local + 3-OS CI + 117-run Brownfield) |
| **Rust** | `cargo test` (`supported`) | `native` (zero-config temp mount) | **Live verified** (local + 3-OS CI + 117-run Brownfield) |
| **Go** | `go test -run` (`supported`) | `native` (package-dir temp copy) | **Live 3-OS CI verified** (`tests/v090-compiled-live-red.test.ts` zero-dep `go test` RED→GREEN + native probe across Ubuntu/Windows/macOS; explicit `skipIf` when `go` absent locally) |
| **C# / .NET** | `dotnet test --filter` (`supported`) | `native` (unambiguous single SDK-style test `.csproj` auto-mount + `shell: false` `--filter`; multi-project fails closed to `manual-cmd`) | **Live 3-OS CI verified** (`tests/v090-compiled-live-red.test.ts` real `dotnet test --filter` RED→GREEN + zero-config native probe; `tests/v091-ci-and-csharp-probe.test.ts` security guards) |
| **C / C++** | `ctest -R` (`supported`) | `manual-cmd` *(intentional permanent boundary: CMake/Make does not safely auto-glob arbitrary mounted `.cpp` files without mutating `CMakeLists.txt`)* | **Live 3-OS CI verified** (`ctest -R` RED→GREEN across Ubuntu/Windows/macOS; explicit `skipIf` when `cmake`/`ctest` absent locally) |
| **Java** | `mvn test -Dtest=`, `gradle test --tests` (`supported`, out-of-repo `shell: false` launcher incl. Windows direct `java.exe` + JAR boot) | `native` (unambiguous single-module Maven & Gradle auto-mount with anchored Surefire results & fresh `TEST-<fqn>.xml` disk verification; multi-module/hybrid fails closed to `manual-cmd`) | **Live 3-OS CI verified** (`tests/v0100-jvm-live.test.ts` live offline `mvn -B -o test -Dtest=` & `gradle --no-daemon --offline test --tests` RED→GREEN + zero-config native Maven/Gradle blind probes across Ubuntu/Windows/macOS; explicit `skipIf` locally when `mvn`/`gradle` absent) |
| **Kotlin** | `gradle test --tests`, `mvn test -Dtest=` (`supported`, out-of-repo `shell: false` launcher) | `native` (unambiguous single-module Gradle/Maven auto-mount with stack-aware Kotlin lexer, fresh `TEST-<fqn>.xml` verification & `.kt` probe guidance/promote) | **Live 3-OS CI + deterministic unit verified** (shared Gradle/Maven live 3-OS harness + `tests/v0100-jvm-part-b.test.ts` Kotlin DSL/Gradle native & blind-audit guards) |

> **JVM Security Boundary Note**: `pom.xml` and `build.gradle(.kts)` are trusted repository build scripts authored by the project; SpecRule's JVM native probe guards prevent accidental false-greens, environment/wrapper injection escapes, and test-class collisions — they are NOT an OS sandbox for untrusted build scripts.
