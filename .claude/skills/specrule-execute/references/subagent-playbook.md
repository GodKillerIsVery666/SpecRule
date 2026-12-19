# SpecRule On-Demand Subagent Orchestration Playbook (`v0.6.1`)

> Loaded **only on demand** for multi-slice parallel execution or `STRICT` blind review. Zero daily token overhead on small single-module tasks.

## 1. Hard Trigger Gate (When to Dispatch vs. Skip)
- **SKIP subagents** on single-module or **1–2 file** tasks — execute directly on the primary branch (`quick` or `full`) to avoid ~3.5x token and turnaround overhead.
- **DISPATCH subagents** ONLY when one of these holds:
  1. **Parallel Implementation**: `>=2` disjoint `[files:]` slices (`>=3` files total) that can execute independently in isolated git worktrees (`--touch` / `[files:]`), OR
  2. **STRICT Blind Review**: `specrule finish <id>` stops at `PROBE_EVIDENCE_REQUIRED` and requires 1 fresh-context blind adversarial probe reviewer.

## 2. Minimal Context Packet (Never Dump Full Conversation History)
- **Implementer Subagent** (template: `references/implementer-prompt.md`):
  - Pass ONLY: `changeId`, isolated worktree path & branch, exact `[files:]` / `--touch` write-set globs, relevant `[Sn]` Scenarios + `Invariant`, and relevant interface signature.
  - Forbidden: unrelated chat history, other slices' internals.
- **Blind Probe Reviewer (`STRICT`)** (template: `../specrule-review/references/spec-reviewer-prompt.md`):
  - Pass ONLY: `specrule/changes/<id>/.review-brief.md` + public production diff + language directive.
  - Forbidden: `design.md`, `tests/`, or implementer reasoning (strict blind isolation).
- **Code Quality Reviewer** (template: `../specrule-review/references/quality-reviewer-prompt.md`):
  - Use on `standard`/`strict` multi-slice changes after Stage 1 passes when architectural/security smell checks are needed.

## 3. Host-Agnostic Execution & Single-Session Fallback
- **Native subagent hosts**: map directly to your host's native primitive (e.g., Claude Code `Agent`, Antigravity `invoke_subagent`, Codex / Cursor background agent).
- **No-subagent / quota-constrained hosts**: execute slices sequentially in isolated worktrees, resetting context between roles (write a crisp slice handoff summary before switching from implementer to reviewer).

## 4. Deterministic 4-Step Loop + Retry & Escalation Caps
1. **Slice & Conflict Gate**:
   - Declare disjoint `[files: ...]` in `tasks.md` (or `--touch "<globs>"`, always using POSIX forward slashes `/` across Windows/macOS/Linux), then run `specrule worktree status <id>` to confirm `0` `sliceConflicts` and `0` `crossChangeConflicts`.
   - Create one worktree per slice: `specrule worktree create <id> --slice <name> --touch "<globs>"`.
2. **Scoped RED -> GREEN Execution (Implementer Retry Cap = 1)**:
   - Each implementer writes `[Sn]`-tagged failing tests -> implements strictly inside its `touchGlobs` -> runs targeted tests -> commits cleanly on its slice branch.
   - **Retry / Escalation Cap**: Allow at most **1** targeted fix retry per slice. On a 2nd failure or any spec contradiction (`STATUS: BLOCKED`), **STOP and escalate** to the parent/user — never silently modify specs or edit outside `touchGlobs`.
3. **Bounds Audit & Atomic Merge (`mergedCommits` Closure)**:
   - Run `specrule worktree status <id>` to verify `0` `outOfBoundsFiles`.
   - Merge each slice via `specrule worktree merge <id> --slice <name> --clean` (automatically aborts conflicted merges cleanly and persists `mergedCommits` so post-merge `verify`/`finish` keeps full diff & `STRICT` risk visibility).
4. **Master Closure (Review / Probe Cap = 2)**:
   - Run `specrule finish <id>` on the merged primary branch.
   - On `STRICT`, dispatch 1 blind probe subagent -> `specrule probe <id>` (hard cap **2** attempts per code fingerprint). If probe fails on a real bug, run `specrule probe <id> --promote`, fix via TDD, and re-run; if `UNSPECIFIED`, adjudicate explicitly via `specrule review --adjudicate-probe spec-gap`.
