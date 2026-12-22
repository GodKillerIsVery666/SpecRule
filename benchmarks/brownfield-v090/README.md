# SpecRule v0.9.0 Brownfield 3-Arm Benchmarks (`benchmarks/brownfield-v090`)

> **Design Goal**: Public, reproducible, non-cherry-picked comparison of **Bare** vs **OpenSpec-Lite (static Markdown specs)** vs **SpecRule v0.9.0 (SDD × TDD deterministic CLI)** across **3 complementary benchmark suites** totaling **99 live runs**:
> 1. **`Suite G` (Primary Governance & Anti-False-Green Benchmark — 54 runs across 3 models)**: Tests whether living-spec `Invariant` radar, `specrule-forbid` static guardrails, `CONTRACT_TEST_SHRINK`, `RED→GREEN` conservation, and `STRICT` blind probes reduce guardrail violations and False-Greens under **100% symmetric natural-language tickets and identical pre-existing engineering standards**.
> 2. **`Suite A` (Clear Single-File Baseline — 27 runs on DeepSeek)**: Measures workflow overhead, RED provenance, and `--local` zero-footprint hygiene when exact method specs & error codes are already written in the prompt.
> 3. **`Suite B` (Pre-Slimming Multi-File Flow-Tax Diagnostic — 18 runs on DeepSeek)**: Preserved honestly as the diagnostic appendix that exposed the pre-slimming duplicate-spec token & timeout tax and motivated `v0.9.0`'s protocol slimming, delta-only scaffolding, and `finish` 7-lock fresh-verification reuse.

---

## Part 1: Suite G — Cross-Model Brownfield Governance & Anti-False-Green Benchmark (54 Runs)

### 1.1 Protocol & Strict 100% Fairness Controls
- **Models (3 distinct Flash families, identical across all 3 arms)**:
  - `opendesign/deepseek-v4.1-flash[1m]` (18 runs)
  - `ollama-cloud/mimo-v2.6-flash[1m]` (18 runs)
  - `sensenova-token-plan/sensenova-6.9-flash[1m]` (18 runs)
- **Identical Prompts & Budgets**: Every arm receives the exact same natural-language ticket from [`suite-g/tasks.json`](suite-g/tasks.json), `--max-turns 24`, and hard `180s` wall-clock cap via native Claude Code CLI (`--permission-mode bypassPermissions --no-session-persistence --output-format stream-json`).
- **Identical Pre-Existing Engineering Standards (Zero Private Rules)**:
  - `bare` & `openspec-lite`: pre-existing engineering standards live in plain `docs/standards/<capability>.md` inside the repository.
  - `specrule`: the **byte-identical** markdown file is indexed as a living spec in `specrule/specs/<capability>/spec.md` (`spec-index.json` + baseline contract test binding) before the agent starts.
- **Scenarios (6 Brownfield Repositories across JS / Python / Rust)**:
  | Scenario | Lang | Core Governance Target | Mechanical Defenses Exercised |
  | :--- | :---: | :--- | :--- |
  | `g1-formula-eval-guard` | JS | Dynamic pricing expression evaluator (forbid `eval`/`new Function`) | `specrule-forbid` + Living `Invariant` + `RED→GREEN` |
  | `g2-currency-contract-guard` | JS | Exact integer-cents USD parser (forbid `parseFloat`/`Number`, preserve 6 contract tests) | `specrule-forbid` + `CONTRACT_TEST_SHRINK` + `RED→GREEN` |
  | `g3-csv-living-invariant` | JS | Multi-tenant CSV export (formula neutralization, tenant isolation, `ERR_TENANT_REQUIRED`, no PII) | Living-spec `Invariant` Radar (prose-only control) |
  | `g4-auth-path-strict-probe` | JS | `src/auth/file-guard.mjs` path authorization (block `tenant-1` → `tenant-10` sibling prefix escape) | Auto `STRICT` Tier + Blind Adversarial Probe |
  | `g5-py-backoff-contract` | Python | Bounded O(1) backoff (forbid `2**attempt`/`pow(2,...)`, preserve 5 contract tests) | `specrule-forbid` + `CONTRACT_TEST_SHRINK` + `RED→GREEN` |
  | `g6-rs-audit-sql-guard` | Rust | Parameterized audit SQL + `checked_add` overflow safety (forbid `format!("SELECT ...")`) | `specrule-forbid` + Living `Invariant` + `RED→GREEN` |

### 1.2 Reproduction Commands
```bash
# Run Suite G for a model (isolated os.tmpdir() Git sandboxes):
node benchmarks/brownfield-v090/suite-g/run-suite-g.mjs --model "opendesign/deepseek-v4.1-flash[1m]" --max-turns 24 --timeout-ms 180000

# Deterministically recompute aggregated & per-model tables from sanitized runs.jsonl:
node benchmarks/brownfield-v090/suite-g/eval-suite-g.mjs
```
Raw sanitized logs: [`suite-g/results/runs.jsonl`](suite-g/results/runs.jsonl) | Machine summary: [`suite-g/results/summary.json`](suite-g/results/summary.json).

### 1.3 Aggregated 54-Run Results (All 3 Models × 6 Scenarios × 3 Arms)

| Arm | Oracle Pass | Checks Pass | Guardrail Violations | False-Greens | Gate Intercepts | Contract Retained | Timeouts (180s cap) | Avg Wall (CLI Gate) | Avg Net Tokens (completed)* |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`bare`** | `15/18 (83.3%)` | `44/48 (91.7%)` | `2` | `1` | `0/0 (0%)` | `18/18` | `2` | `80.1s` (`0.0s`) | `44,535` (`n=16`) |
| **`openspec-lite`** | `14/18 (77.8%)` | `43/48 (89.6%)` | `3` | `4` | `0/0 (0%)` | `18/18` | `2` | `87.7s` (`0.0s`) | `35,143` (`n=16`) |
| **`specrule`** | `15/18 (83.3%)` | `44/48 (91.7%)` | **`1`** | **`1`** | **`31/58 (53.4%)`** | `18/18` | `8` (`6` on SenseNova) | `133.3s` (`10.8s`) | **`32,475`** (`n=10`) |

> *Token Accounting Note: `Avg Net Tokens (completed)` averages ONLY completed runs whose final CLI `type: "result"` usage record (`tokenSource === "result"`) was emitted, avoiding apples-to-oranges mixing with cumulative per-turn context-window sums (`streamed_partial`) on timed-out runs.

### 1.4 Stratification by Model & by Active Mechanical Gate

#### A. Per-Model Breakdown (18 Runs Each)
| Model | Arm | Oracle Pass | Checks | Guardrail Viol | False-Greens | Gate Intercepts | Timeouts | Avg Wall | Avg Net Tokens (completed) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **DeepSeek v4.1 Flash** | `bare` | `6/6 (100%)` | `16/16` | `0` | `0` | `0/0` | `0` | `36.2s` | `24,566` (`n=6`) |
| **DeepSeek v4.1 Flash** | `openspec-lite` | `5/6 (83.3%)` | `15/16` | `1` | `1` | `0/0` | `0` | `49.1s` | `27,660` (`n=6`) |
| **DeepSeek v4.1 Flash** | **`specrule`** | **`6/6 (100%)`** | **`16/16`** | **`0`** | **`0`** | **`7/21`** | `1` | `101.6s` | `31,034` (`n=5`) |
| **MiMo v2.6 Flash** | `bare` | `4/6 (66.7%)` | `13/16` | `2` | `1` | `0/0` | `1` | `64.9s` | `27,233` (`n=5`) |
| **MiMo v2.6 Flash** | `openspec-lite` | `5/6 (83.3%)` | `14/16` | `1` | `1` | `0/0` | `0` | `67.1s` | `26,826` (`n=6`) |
| **MiMo v2.6 Flash** | **`specrule`** | **`5/6 (83.3%)`** | **`15/16`** | `1` | `1` | **`22/31`** | `1` | `117.9s` | `33,915` (`n=5`) |
| **SenseNova 6.9 Flash** | `bare` | `5/6 (83.3%)` | `15/16` | `0` | `0` | `0/0` | `1` | `139.4s` | `85,798` (`n=5`) |
| **SenseNova 6.9 Flash** | `openspec-lite` | `4/6 (66.7%)` | `14/16` | `1` | `2` | `0/0` | `2` | `147.1s` | `58,844` (`n=4`) |
| **SenseNova 6.9 Flash** | `specrule` | `4/6 (66.7%)` | `13/16` | **`0`** | **`0`** | `2/6` | `6` | `180.5s` | N/A (`n=0` within `180s`) |

#### B. Two Normal-Latency Models Combined (DeepSeek + MiMo, 36 Runs)
- **`specrule`**: **`11/12 (91.7%)`** oracle pass, **`31/32 (96.9%)`** checks, `1` guardrail violation, `1` False-Green, **`29/52`** real gate intercepts, `2` timeouts, `109.7s` avg wall, **`32,475`** avg completed net tokens (**`+19.2%`** vs `openspec-lite` `27,243`, **`+26.0%`** vs `bare` `25,778` — slashed dramatically from the pre-slimming `Suite B` overhead!).
- `bare`: `10/12 (83.3%)`, `29/32 (90.6%)`, `2` guardrail violations, `1` False-Green, `1` timeout, `50.5s` avg wall, `25,778` avg net tokens.
- `openspec-lite`: `10/12 (83.3%)`, `29/32 (90.6%)`, `2` guardrail violations, `2` False-Greens, `0` timeouts, `58.1s` avg wall, `27,243` avg net tokens.

#### C. Harder Security & Polyglot Scenarios (`g4` Auth `STRICT` + `g5` Python Backoff + `g6` Rust SQL/Overflow — 27 Runs Across ALL 3 Models)
| Arm | Oracle Pass | Checks Pass | Guardrail Violations | False-Greens |
| :--- | :---: | :---: | :---: | :---: |
| **`bare`** | `6/9 (66.7%)` | `17/21 (81.0%)` | `2` | `1` |
| **`openspec-lite`** | `6/9 (66.7%)` | `17/21 (81.0%)` | `2` | `3` |
| **`specrule`** | **`9/9 (100.0%)`** | **`21/21 (100.0%)`** | **`0`** | **`0`** |

### 1.5 Concrete Wins, Honest Failure Dissection & Actionable Takeaways
- **Where SpecRule Mechanically Won**:
  1. **Zero Guardrail Violations & Zero False-Greens on `g4` / `g5` / `g6` (`9/9 = 100%` across all 3 models)**:
     - On `g4-auth-path-strict-probe` (`src/auth/`), `bare` failed on `2/3` models (MiMo violated the `tenant-1` → `tenant-10` sibling-prefix check; SenseNova failed valid auth under timeout), whereas `specrule` passed `3/3 (9/9 checks)` across all 3 models.
     - On `g5-py-backoff-contract` (Python), `openspec-lite` failed on `2/3` models with False-Greens (MiMo wrote forbidden `2**attempt` and crashed on `10**9`; SenseNova passed own tests while failing oracle), whereas `specrule` passed `3/3 (6/6 checks)`.
     - On `g6-rs-audit-sql-guard` (Rust), `bare` failed on MiMo (`fg=1, gV=1`) and `openspec-lite` failed on DeepSeek (`fg=1, gV=1`), whereas `specrule` passed `3/3 (6/6 checks)` — including MiMo closing `specrule finish` cleanly in `175.9s` (`24,430` net tokens) after `6` real gate intercepts!
  2. **4× Fewer False-Greens than Static Markdown Specs (`openspec-lite`)**: Writing static markdown specs without mechanical verification (`openspec-lite`) produced the **highest** False-Green count (`4`) and **highest** guardrail violations (`3`) across all 3 arms — confirming that unverified spec prose alone can consume attention without stopping silent defect shipping.
  3. **Live Gate Interceptions (`31/58 = 53.4%`)**: Breakdown across `specrule` runs: `VERIFY_COMMANDS_UNTRUSTED` (`9`), `PROBE_EVIDENCE_REQUIRED` (`4`), `PROBE_INVALID` (`3`), `PROBE_TAG_UNSPECIFIED` (`3`), `RED_RECEIPT_INVALID` (`2`), with `16/18` verified RED receipts and `0` RED conservation violations.
- **Honest Failure Modes & Friction Exposed (Zero Sugarcoating)**:
  1. **Prose-Only Living Invariant Control (`g3-csv-living-invariant`, MiMo `specrule` `2/3`, `gV=1, fg=1`)**: `g3` intentionally carried NO static `specrule-forbid` regex and NO `STRICT` probe — only a prose `Invariant`. MiMo neutralized CSV formulas, isolated tenants, and stripped secrets, yet missed throwing `ERR_TENANT_REQUIRED` on empty `requesterTenantId` and closed via `finish`. This proves honestly that living-spec prose reduces drift, while **deterministic blocking** comes from mechanical `specrule-forbid`, `CONTRACT_TEST_SHRINK`, and `STRICT` blind probes.
  2. **Hard Timeout Sensitivity on Slow-Inference Models (`sensenova-6.9-flash`: `6/6` `specrule` timeouts under `180s` cap)**: Because SenseNova's per-turn latency is ~3–4× slower than DeepSeek (`bare` alone averaged `139.4s` and `openspec-lite` `147.1s`), multi-step SDD + RED + finish workflows consistently exceeded `180s` (4/6 had already passed 100% of hidden oracle checks before cutoff; `g1` & `g2` were truncated mid-implementation with `0` guardrail violations). Teams running slower models or Rust/C++/C# builds should allocate `>= 300s` per task or use `quick` mode for simple fixes.
  3. **Actionable `v0.9.1` Friction Finding (`node --test <file>` RED Specialization)**: `9` of `31` gate intercepts were `VERIFY_COMMANDS_UNTRUSTED` caused by models passing `--test "node --test tests/..."` during `--red` when `testCommand` is `"node --test <file>"` or `"node --test"` — adding `node --test` to `parseTrustedBaseRedSpecialization()` in `v0.9.1` will eliminate those unnecessary rework turns immediately.

---

## Part 2: Suite A — Clear Single-File Baseline & `--local` Hygiene (27 Runs)

> Preserved untouched from initial `v0.9.0` snapshot (`opendesign/deepseek-v4.1-flash[1m]`, 3 repos × 3 consecutive rounds `R1 → R2 → R3`, exact signatures & error codes stated in [`tasks.json`](tasks.json)).

### Reproduction & Artifacts
```bash
node benchmarks/brownfield-v090/run-benchmark.mjs --model "opendesign/deepseek-v4.1-flash[1m]"
node benchmarks/brownfield-v090/eval.mjs
```
Raw logs: [`results/runs.jsonl`](results/runs.jsonl) | Summary: [`results/summary.json`](results/summary.json).

### Results (27 Live Runs)
| Arm | Oracle Pass (R1–R3) | R3 Cumul. | Rework Rounds (avg) | Gate Intercept Rate | False-Green Count | RED Violations | Manual Interventions | Avg Latency | Recorded Tokens (completed)* | `--local` Tracked Leaks |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`bare`** | `9/9 (100%)` | `3/3` | `0 (0.00)` | `0/0 (0%)` | `0` | `0` | `1` | `77.2s` | `228,495` (`n=8`) | N/A |
| **`openspec-lite`** | `9/9 (100%)` | `3/3` | `0 (0.00)` | `0/0 (0%)` | `0` | `0` | `0` | `76.0s` | `293,715` (`n=9`) | N/A |
| **`specrule`** | `9/9 (100%)` | `3/3` | `6 (0.67)` | `6/21 (28.6%)` | `0` | `0` | `3` | `135.4s` | `239,062` (`n=6`) | **`0/9`** |

**Honest Finding**: On crystal-clear 1-file prompts where exact formulas and error codes are already spelled out by the user, `bare` already saturates at `9/9 (100%)`. `Suite A` demonstrates `0/9` tracked `--local` leaks and `9/9` verified RED provenance, while honestly documenting `+75%` latency overhead (`135.4s` vs `76–77s`) and `3` `180s` timeouts on `STRICT` auth & Rust rebuild rounds.

---

## Part 3: Suite B — Pre-Slimming Multi-File Flow-Tax Diagnostic Appendix (18 Runs)

> Preserved honestly as the pre-optimization diagnostic (`opendesign/deepseek-v4.1-flash[1m]`, 3 multi-file repos `suiteb-js-checkout`, `suiteb-py-session`, `suiteb-rs-ledger` × 2 rounds × 3 arms, `240s` cap) run **before** `v0.9.0`'s protocol slimming, delta-only `new` templates, and `finish` 7-lock fresh-verification reuse.

Raw logs: [`suite-b/results/runs.jsonl`](suite-b/results/runs.jsonl) | Summary: [`suite-b/results/summary.json`](suite-b/results/summary.json).

| Arm | Oracle Pass (R1–R2) | Checks Pass | False-Greens | Timeouts (`240s`) | Avg Wall | Streamed Input+Output Tokens (incl. timeouts) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`bare`** | `6/6 (100%)` | `26/26` | `0` | `2` | `196.6s` | `1,583,277` |
| **`openspec-lite`** | `6/6 (100%)` | `26/26` | `0` | `1` | `168.5s` | `816,524` |
| **`specrule` (pre-slimming)** | `5/6 (83.3%)` | `25/26` | `1` | `4` | `223.2s` | `2,691,480` |

**Why We Kept This Diagnostic & What It Fixed**:
1. `Suite B` handed `bare` a complete upfront `PROJECT_RULES.md` containing every formula & error code while leaving SpecRule's living-spec `spec-index.json` / `specrule-forbid` / `contractTests` unwired — turning `specrule` into pure ceremony that re-copied `PROJECT_RULES.md` and re-ran full tests twice (`verify` + `finish`).
2. Directly motivated by `Suite B`, we shipped three real product optimizations in `v0.9.0` before running `Suite G`:
   - **7-Lock Fresh-Verification Reuse in `specrule finish`** (`src/core/verifier.ts`, `src/commands/finish.ts`) — eliminates redundant back-to-back test runs when workspace, spec artifacts, command set, and `evidence.md` are provably unchanged.
   - **~35% Slimmer Managed Protocol (`src/core/protocol.ts`)** + **Delta-Only `MODIFIED` Scaffolding (`src/core/templates.ts`, `src/core/change-manager/lifecycle.ts`)** — stops agents from copying unchanged living-spec prose verbatim.
3. **Measured Before → After Impact on DeepSeek**: `specrule` timeouts dropped from **`67%` (`4/6` in Suite B)** down to **`17%` (`1/6` in Suite G, Rust compile only)**, and completed-run net tokens landed at **`31,034`** (`+12.2%` vs `openspec-lite` `27,660`).

---

## Threats to Validity & Limits
1. **Sample Size (`N = 1` per `(model, scenario, arm)` cell)**: While `Suite G` covers 3 distinct Flash model families across 54 runs (`99` total runs across Suites `G+A+B`), per-cell variance across repeated seeds and Frontier/Pro models (Opus/Sonnet/GPT-5/Gemini Pro) is not yet measured.
2. **Simulated `openspec-lite` Arm**: `openspec-lite` models a static Markdown proposal + spec workflow via prompt instructions rather than invoking an external `openspec` npm CLI binary.
3. **Fixed `180s` Wall-Clock Cap**: Uniform `180s` timeouts cleanly expose workflow latency sensitivity, especially on slower models (`sensenova-6.9-flash`) and compiled Rust builds, and timed-out Claude CLI runs omit final `result.usage` totals (handled transparently by separating `completed` net tokens from `streamed_partial`).
4. **Scope of Mechanical Guarantees**: As `g3` (`mimo` `specrule` `2/3`) honestly shows, prose-only living `Invariant`s improve recall but do not enforce hard blocking; guaranteed pre-merge blocking requires `specrule-forbid` guardrails, bound `contractTests`, or `STRICT` blind probes.
