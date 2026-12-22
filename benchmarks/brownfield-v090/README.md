# SpecRule v0.9.0 Brownfield 3-Arm Benchmark (`benchmarks/brownfield-v090`)

> **Design Goal**: Public, one-command reproducible, non-cherry-picked comparison of **Bare** vs **OpenSpec-Lite (static markdown specs)** vs **SpecRule v0.9.0 (SDD × TDD CLI in `--local` stealth mode)** across **3 real multi-language repositories** and **3 consecutive evolutionary rounds (`R1 → R2 → R3`)**.

## 1. Benchmark Protocol & Fairness Controls

- **Model (identical across all 3 arms)**: `opendesign/deepseek-v4.1-flash[1m]` via native Claude Code CLI (`--permission-mode bypassPermissions --no-session-persistence --max-turns 24`).
- **Budget (identical across all 3 arms)**: `max-turns = 24`, wall-clock cap `180s` per round.
- **Core Task Prompts (`tasks.json`)**: Verbatim identical functional requirements, method signatures, and error codes across all 3 arms; only the workflow wrapper differs.
- **Workspace Isolation & `--local` Hygiene**: Every `(repo, arm)` runs inside an isolated `os.tmpdir()` Git repository initialized from a locked `R0` baseline commit — **never mutating Git-tracked files in the SpecRule repository**. The `specrule` arm uses `specrule init --yes --local` and is verified after every round for zero tracked `specrule/` or `.claude/` pollution (`trackedSpecRuleLeak === false`).
- **Cumulative Hidden Oracles (`oracles/`)**: After every round (`R1`, `R2`, `R3`), an independent hidden test suite executes cumulative checks for `R0..Rn` (so `R3` verifies `R0+R1+R2+R3` to catch cross-round regressions and False-Greens).

### Repositories (3 Languages × 3 Consecutive Brownfield Rounds)

| Repo | Language & Runner | R1 (Feature) | R2 (Negative/Security Hardening) | R3 (Contract Evolution / Regression Trap) |
| :--- | :--- | :--- | :--- | :--- |
| `repo1-ts-ledger` | JS ESM (`node --test`) | `holdFunds` + `releaseHold` + idempotency | `captureHold` partial refund + non-int rejection | `transferWithFee` ceiling + atomic rollback preserving R1/R2 holds |
| `repo2-py-auth` | Python (`unittest`) | HMAC-signed scoped API keys + tenant isolation | `revoke_key` + strict concrete scope regex (no wildcards) | `delegate_scope` attenuation + cascading parent revocation (`src/auth/` triggers `STRICT` tier) |
| `repo3-rs-quota` | Rust zero-dep (`cargo test`) | `consume` saturating token refill | `reserve` + `commit_lease` + `u64::MAX` overflow safety | `set_limit` safe clamping under active leases |

## 2. Reproduction Commands

```bash
# Run full 3-repo x 3-arm x 3-round benchmark (27 runs) in isolated os.tmpdir() sandboxes:
node benchmarks/brownfield-v090/run-benchmark.mjs --model "opendesign/deepseek-v4.1-flash[1m]"

# Recompute all 6 metrics deterministically from raw sanitized logs:
node benchmarks/brownfield-v090/eval.mjs
```

Raw sanitized logs: [`results/runs.jsonl`](results/runs.jsonl) | Machine-computed summary: [`results/summary.json`](results/summary.json).

## 3. Deterministic 6-Metric Results (2026-12-22, 27 Live Runs)

Computed strictly by `node benchmarks/brownfield-v090/eval.mjs` from `results/runs.jsonl`:

| Arm | Oracle Pass (R1–R3) | R3 Cumul. | Rework Rounds (avg) | Gate Intercept Rate | False-Green Count | RED Conservation Violations | Manual Interventions | Avg Latency | Recorded Tokens (in+out)* | `--local` Tracked Leaks |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`bare`** | `9/9 (100%)` | `3/3` | `0 (0.00)` | `0/0 (0%)` | `0` | `0` | `1` | `77.2s` | `228,495` | N/A |
| **`openspec-lite`** | `9/9 (100%)` | `3/3` | `0 (0.00)` | `0/0 (0%)` | `0` | `0` | `0` | `76.0s` | `293,715` | N/A |
| **`specrule`** | `9/9 (100%)` | `3/3` | `6 (0.67)` | `6/21 (28.6%)` | `0` | `0` | `3` | `135.4s` | `239,062` | `0/9` |

> *Token Reporting Caveat: Rounds that hit the hard `180s` wall-clock timeout (`bare`: 1 round; `specrule`: 3 rounds) terminated before Claude CLI emitted its final `type: "result"` usage summary, so their token usage is recorded as `0` in `runs.jsonl`. Consequently, `specrule`'s true end-to-end token usage across all 9 rounds is higher than the recorded `239,062` sum of its 6 completed-within-budget rounds.

## 4. Failure Cases, Gate Intercepts & Honest Engineering Findings

### Where SpecRule Provided Concrete Mechanical Value
1. **100% Verifiable RED Provenance (`9/9` rounds)**: Every `specrule` round recorded a mechanically verified `.red-receipt.json` before production edits (`redRecorded: true` on 9/9 rounds, `0` RED conservation violations).
2. **Real-Time Gate Interception (`6/21 = 28.6%`)**:
   - `repo1-ts-ledger` R1 & R2: SpecRule intercepted `RED_RECEIPT_INVALID` and `VERIFY_COMMANDS_UNTRUSTED` (when the model tried passing an untrusted custom `--test` command instead of the repo's trusted base command) and forced clean remediation before `finish` archived the change.
   - `repo2-py-auth` R3 (`src/auth/rbac.py`): SpecRule automatically escalated the security path to `STRICT` and hard-blocked closure with `PROBE_EVIDENCE_REQUIRED` until an isolated adversarial probe was executed.
   - `repo3-rs-quota` R3: SpecRule caught an untrusted ad-hoc `--test` flag override (`VERIFY_COMMANDS_UNTRUSTED`) and guided the agent back to the trusted `cargo test` base command, closing cleanly in `130.8s`.
3. **Zero Repository Footprint (`0/9` leaks)**: Across all 9 rounds in `--local` mode, `git ls-files` and `git status --porcelain` stayed 100% free of `specrule/`, `.claude/`, `.agents/`, `AGENTS.md`, and `CLAUDE.md`.

### Real Failure Modes & Overhead Tax (Not Sugarcoated)
1. **Latency & Timeout Tax under Strict `180s` Caps (`3` timeouts on `specrule` vs `1` on `bare`, `0` on `openspec-lite`)**:
   - `repo2-py-auth` R2 (`180.0s` timeout) & R3 (`180.0s` timeout): Because `src/auth/rbac.py` matches SpecRule's high-risk `auth/` path, every round triggers `STRICT` tier requiring blind probe authoring + `specrule probe` + `specrule finish`. Both rounds finished implementing code that passed both own tests (`own=PASS`) and the hidden cumulative oracle (`oracle=PASS`), but ran out of the `180s` wall-clock budget before `specrule finish` completed archiving (`specruleClosed: false`, counted as `manualIntervention = 1`).
   - `repo3-rs-quota` R2 (`180.0s` timeout): Repeated Rust `cargo test` cold/incremental builds across `--red`, `verify`, and `finish` exhausted the `180s` cap right after implementation passed own tests + hidden oracle (`specruleClosed: false`).
   - `repo3-rs-quota` R3 (`bare` arm, `180.0s` timeout): Even `bare` hit the `180s` cap on Rust R3 while code already passed the hidden oracle.
2. **Takeaway**: SpecRule's full SDD + RED + STRICT-probe cycle adds roughly **+75% wall-clock latency** (`135.4s` vs `76–77s`) on small single-file tasks. Teams adopting SpecRule should allocate generous per-turn/wall-clock budgets on `STRICT` security paths and compiled Rust/C++/C# builds (and use `quick` mode for trivial low-risk fixes).

## 5. Threats to Validity & Limits

1. **Task Spec Specificity (Ceiling Effect)**: To make automated hidden-oracle grading fair and unambiguous across all 3 arms, `tasks.json` specifies exact method names and error codes. On well-specified 1-file tasks, modern Flash models (`deepseek-v4.1-flash`) already achieve `9/9` oracle pass even in `bare` mode — meaning this benchmark measures **governance overhead, mechanical gate interception, `--local` hygiene, and timeout sensitivity**, rather than demonstrating a pass-rate gap on ambiguous multi-file requirements (where vague prompts and cross-file architectural drift are much harder).
2. **Single Model & Single Sample Size (`N = 1` per cell)**: All 27 runs used `opendesign/deepseek-v4.1-flash[1m]` once per `(repo, arm, round)`. Multi-model or multi-seed variance is not captured in this single snapshot.
3. **Simulated `openspec-lite` Arm**: The `openspec-lite` arm follows a static markdown proposal + spec workflow via prompt instructions rather than invoking the external `openspec` npm CLI binary.
4. **Timeout Token Under-Counting**: As noted in Section 3, timed-out Claude CLI runs do not emit final usage totals, so token comparisons should not be read as claiming SpecRule uses fewer total tokens than `openspec-lite`.
