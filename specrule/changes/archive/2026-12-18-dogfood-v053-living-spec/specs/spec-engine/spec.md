## ADDED Requirements

### Requirement: Single-Command Finish, Hard/Soft STRICT Purity Escape, Multi-Language Probes, and Duplicate Scenario Guard
SpecRule SHALL provide single-command `specrule finish <id>` (delegating `quick` to `verify --close`; enforcing full-mode TDD RED conservation unless explicitly waived via `--allow-no-red "<reason>"`; pre-checking pending `tasks.md` items before recording review PASS; auto-reviewing with `SECOND_PASS: skipped (0 findings)` and archiving clean `light`/`standard` changes; and gating `strict` changes on a matching `codeFingerprint` + `specHash` passing probe or adjudicated `spec-gap`), support `specrule abandon <id> --reason "<text>"` for stale changes, separate hard security paths from soft billing/payment paths with purity escape in `review-planner.ts` (filtering `^specrule/` from `untrackedFiles`), enforce CLI probe bounds (`<=1` file, `<=4` cases, `<=12` assertions, `<=150` effective non-blank/non-comment code lines, 60s timeout, max 2 attempts, JS/TS/Python/Go prod-import detection, ignoring prose brackets like `[BOM]`), require at least one explicit `[Sn]` scenario on `quick --close`, and reject duplicate explicit `[Sn]` scenario IDs within the same spec file (`DUPLICATE_SCENARIO_ID`).

#### Scenario [V51]: Single-command finish, hard/soft STRICT purity escape, and stale-change abandonment
- **GIVEN** a repository with pure in-memory billing code, async authenticated payment code, and clean `quick` / `standard` / stale changes
- **WHEN** `computeReviewPlan`, `specrule finish`, and `specrule abandon` execute
- **THEN** pure in-memory billing routes to `standard` while async authenticated payment escalates to `strict`, clean `quick`/`standard` changes close in one `finish` command, and stale changes move cleanly under `specrule/changes/abandoned/`

#### Scenario [V52]: Full-mode RED conservation, tasks pre-check, strict specHash/spec-gap, and multi-language probe caps
- **GIVEN** full-mode changes with missing/tampered RED receipts, unchecked `tasks.md`, post-probe spec edits, adjudicated `spec-gap` probes, and JS/TS/Python/Go probes containing prose brackets or comments
- **WHEN** `specrule finish` and `runChangeProbes` execute
- **THEN** missing or tampered RED receipts block with exit `2` unless waived via `--allow-no-red`, incomplete `tasks.md` blocks before recording PASS review, passing `strict` probes enforce `specHash` while `spec-gap` adjudication remains valid after spec clarification, and probes ignore `[BOM]` while counting non-blank/non-comment code lines and supporting Python/Go imports

#### Scenario [V53]: Duplicate scenario ID blocking and specrule untracked-file filtering
- **GIVEN** a `full` or `quick` change spec reusing `[S1]`/`[S2]` in the same file, or an untracked probe under `specrule/changes/<id>/.probes/`
- **WHEN** `validateChange`, `specrule finish`, and `computeReviewPlan` execute
- **THEN** same-file duplicate scenario IDs fail validation with `DUPLICATE_SCENARIO_ID` (while separate capability files remain independent), and `specrule/` internal paths are excluded from `untrackedFiles` and `.review-brief.md`

### Invariant: 全链路 SDD×TDD 确定性门禁（RED 守恒、唯一 `[Sn]` 追溯、契约测试防删、`strict` 盲探针与 `specHash`）不得被静默绕过，且所有命令与 Hook 必须跨 Windows/macOS/Linux 原生运行。
