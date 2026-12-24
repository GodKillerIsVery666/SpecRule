# Proposal: Lossless Living-Spec Split (`SPEC_BLOAT` Governance), Context-Aware Handoff & Post-Compaction Eval (`v0.12.0`)

## Why
Long-running SpecRule repositories accumulate bloated umbrella living specs (our own `spec-engine/spec.md` reached 1,240 lines / 36 invariants / 71 bound contract tests), triggering `SPEC_BLOAT` warnings without a mechanically verified lossless way to split capabilities while conserving invariants, guardrails, and `contractTests` baselines. Meanwhile, `handoff` queried `querySpecContext` with empty paths, risking missed invariants after compaction or spec splitting.

## What Changes
- Add lossless living-spec planning and splitting under `specrule sync` (keeping exact `25` top-level CLI subcommands): `--split-plan <cap>` (read-only deterministic plan with `sourceDigest`) and `--split <cap> --plan <file> [--dry-run] [--allow-oversize]` with 100% Requirement/Scenario/full-block Invariant/guardrail/`contractTests` conservation, active-change lock, symlink containment, post-split bloat gate, and atomic rollback (`src/core/spec-split/`).
- Upgrade `src/core/handoff.ts` to feed dirty Git files and active-change targets into `querySpecContext`, surfacing `activeGuardrails` and `contextHint` post-compaction.
- Add zero-network black-box CLI post-compaction behavioral evaluation (`scripts/eval-post-compaction.mjs` + Vitest suite) covering 5 adversarial scenarios with positive/negative controls (`falsePositives === 0`).
