# spec-engine Specification

Core deterministic specification parsing, idempotent delta merging, unified diff preview, content-tree fingerprinting, verification evidence, two-stage review gating, and workspace visualization.

## Requirements

### Requirement: Deterministic Idempotent Delta Spec Merging
The merger SHALL apply `RENAMED`, `REMOVED`, `MODIFIED`, and `ADDED` delta sections in deterministic order while preserving document preambles, Chinese/English heading prefixes, and untouched living requirements. Re-applying an identical already-synced requirement MUST succeed idempotently, while conflicting duplicate definitions MUST fail fast.

#### Scenario: Merging delta operations into an existing living spec
- **GIVEN** an existing living spec under `specrule/specs/<capability>/spec.md`
- **WHEN** `specrule sync <change-id>` or `specrule archive <change-id>` merges a valid delta spec
- **THEN** renamed, removed, modified, and added requirements are applied cleanly with zero data loss on untouched requirements and original Chinese/English heading prefixes preserved

#### Scenario: Idempotent sync followed by archive
- **GIVEN** an active change whose delta specs were already merged via `specrule sync <change-id>`
- **WHEN** `specrule sync <change-id>` is re-run or `specrule archive <change-id>` executes later
- **THEN** identical requirements are treated as safe no-ops and archival succeeds atomically with backup and rollback protection

#### Scenario: Rejecting broken delta references and conflicting duplicates
- **GIVEN** a delta spec modifying/removing a nonexistent requirement or adding an existing requirement with different content
- **WHEN** `specrule validate`, `specrule sync`, or `specrule archive` runs
- **THEN** the engine reports explicit merge errors and blocks the operation

### Requirement: Dual Fingerprinting (Code vs Change Artifacts) and Hard Verification Gates
`specrule verify <change-id>` SHALL execute configured test, lint, and build commands via streaming hang detection (idle silence watchdog with process-tree CPU liveness probing, optional `maxTimeoutMs` ceiling, and graceful process-tree cleanup), record a deterministic code-tree workspace fingerprint excluding `specrule/changes/**` (cached across processes via `size + mtime` in OS temp storage), and require fresh trusted verification before `specrule archive`. `specrule review <change-id>` SHALL bind verdicts to BOTH the workspace code fingerprint and a dedicated change artifacts fingerprint (`proposal.md`, `design.md`, and delta `specs/**/*.md`).

#### Scenario: Recording passing command evidence with content-tree stability
- **GIVEN** an active change and configured verification commands
- **WHEN** `specrule verify <change-id>` passes and the user subsequently runs `git add`, `git commit`, checks off `tasks.md`, or updates `proposal.md` / `design.md`
- **THEN** the code workspace fingerprint remains valid and `evidence.md` plus `.specrule.yaml` keep fresh verification proof without falsely staling `verify`

#### Scenario: Detecting stale code verification or stale spec-artifact review
- **GIVEN** a verified and reviewed change
- **WHEN** source code, a Chinese-named file, `specrule/specs/`, or `specrule/config.yaml` is edited afterward, OR `proposal.md` / `design.md` / delta `specs/` is edited after review
- **THEN** code/config edits stale both `verify` and `review`, while change-artifact edits stale `review` (`REVIEW_STALE`) without falsely staling `verify`

#### Scenario: Protecting interactive and non-interactive users from untrusted repo verification commands
- **GIVEN** a newly cloned repository with unreviewed verification commands in `specrule/config.yaml` (or modified `package.json#scripts`)
- **WHEN** `specrule verify <change-id>` runs without `--trust`
- **THEN** interactive TTY prompts `[y/N]` (default N) while non-TTY / `--json` runs fail closed with exit code `3` and structured fix instructions

### Requirement: Single-Screen Phase Cards, Tiered Two-Stage Review with Structured Deferrals, and Deep Adapter Hygiene
SpecRule SHALL expose `specrule phase [change-id] --brief` (`<=30` lines, also echoed by `specrule new`) tailored to the active phase, echo single-source review tier plans and verbatim risk warnings at the end of passing `specrule verify`, compute deterministic review tiers (`light` / `standard` / `strict`) including untracked files and bounded `<=250`-line inline `-U3` review briefs via `specrule review <change-id> --plan --brief`, enforce structured `--defer <item>` (rejecting `CRITICAL`/`BLOCKING` tags, blocking empty or non-TTY autonomous `--defer-approved`, and never regex-scanning free-text `--notes`), scan cross-change conflicts in O(N), prune orphaned `specrule-*` adapter skill directories while preserving user skills, and verify SHA-256 skill content integrity inside `specrule doctor`.

#### Scenario: Single-screen phase guidance, bounded inline review brief, and non-TTY deferral lock
- **GIVEN** an active verified change
- **WHEN** `specrule phase <change-id> --brief`, `specrule review <change-id> --plan --brief`, and `specrule review <change-id> --stage1 pass --stage2 pass --defer "<item>"` run
- **THEN** `phase --brief` stays `<=12` lines, `review --plan --brief` stays `<=250` lines with inline `-U3` diffs, untracked previews, and `truncatedFiles`, `--defer` rejects `CRITICAL`/`BLOCKING` (`REVIEW_DEFER_BLOCKING`), non-TTY `--defer-approved` fails closed without leaking env overrides, and `doctor` flags drifted or orphaned `specrule-*` skills

### Requirement: Ultra-Fast Quick Closure, Active Living Spec Radar, and Bounded Post-Review Refresh
SpecRule SHALL scaffold only `.specrule.yaml` for `quick` mode, keep `design.md` optional in `full` mode, support single-command `specrule verify <id> --close --notes "<summary>"` (idempotently verifying, light-reviewing, and archiving clean `quick` changes while hard-rejecting with exit code `4` and auto-upgrading to `full` whenever `QUICK_RISK_EXCEEDED` or `QUICK_FORBIDDEN_PATH` triggers), maintain `specrule/spec-index.json` (excluded from workspace `codeFingerprint`) via `archive`/`sync` for bounded `<=80`-line `specrule context [paths...]` queries and `UNCOVERED_SPEC_REQUIREMENT` hints, auto-write `.review-brief.md` on passing `verify`, route `standard` to in-session `SECOND-PASS` and `strict` to a single blind adversarial probe subagent (`.probes/` cleaned on archive), enforce 6-gate `verify --refresh-review` for non-`strict` bounded fixes (`<=2` files, `<=40` lines, `<=1x`, zero deleted/shrunk tests), emit inline 3-line Flow Banners on non-`--json` lifecycle commands, and auto-run `validate --all` after `archive`.

#### Scenario: Quick closure escalation, context radar lookup, and bounded post-review refresh
- **GIVEN** a SpecRule workspace with indexed living specs and active changes
- **WHEN** `specrule verify <id> --close --notes "<summary>"`, `specrule context <paths...>`, and `specrule verify <id> --refresh-review` execute
- **THEN** clean `quick` changes archive in one command while risky `quick` changes fail closed with exit code `4` and auto-upgrade to `full`, `context` surfaces matched living-spec invariants within `<=80` lines, and `--refresh-review` succeeds once for bounded non-`strict` fixes while rejecting `strict`, oversized, repeat, or test-shrinking edits
