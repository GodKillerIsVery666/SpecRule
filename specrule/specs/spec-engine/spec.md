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

### Requirement: Content-Tree Fingerprinting and Hard Verification Gates
`specrule verify <change-id>` SHALL execute configured test, lint, and build commands with per-command timeouts, record a deterministic content-tree workspace fingerprint (cached across processes via `size + mtime` in OS temp storage), and require fresh trusted verification before `specrule archive`.

#### Scenario: Recording passing command evidence with content-tree stability
- **GIVEN** an active change and configured verification commands
- **WHEN** `specrule verify <change-id>` passes and the user subsequently runs `git add`, `git commit`, or checks off `tasks.md`
- **THEN** the workspace fingerprint remains valid and `evidence.md` plus `.specrule.yaml` record fresh verification proof

#### Scenario: Detecting stale or untrusted verification
- **GIVEN** a verified change whose source code, Chinese-named file, `specrule/specs/`, or `specrule/config.yaml` is edited afterward
- **WHEN** `specrule status` or `specrule archive` evaluates the change
- **THEN** the evidence is marked `stale` and archival is blocked until `specrule verify <change-id>` is re-run

#### Scenario: Protecting interactive users from untrusted repo verification commands
- **GIVEN** a newly cloned repository with unreviewed verification commands in `specrule/config.yaml`
- **WHEN** `specrule verify <change-id>` runs interactively without `--trust`
- **THEN** the CLI displays the exact commands and requires explicit trust confirmation before executing them

### Requirement: Two-Stage Review Gate and Workspace Overview
SpecRule SHALL bind Stage 1 (Spec Compliance) and Stage 2 (Code Quality) review verdicts to the current workspace fingerprint via `specrule review`, provide a 3-line Chat-UI flow banner via `specrule status --banner`, and offer a global terminal and offline HTML overview via `specrule view`.

#### Scenario: Recording two-stage review and rendering global overview
- **GIVEN** a verified active change
- **WHEN** `specrule review <change-id> --stage1 pass --stage2 pass`, `specrule status <change-id> --banner`, and `specrule view --html` run
- **THEN** review approval unblocks archival, the 3-line flow banner matches the configured language, and an offline single-file HTML dashboard is exported
