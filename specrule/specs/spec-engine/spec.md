# spec-engine Specification

Core deterministic specification parsing, delta merging, unified diff preview, and verification evidence engine.

## Requirements

### Requirement: Deterministic Delta Spec Merging
The merger SHALL apply `RENAMED`, `REMOVED`, `MODIFIED`, and `ADDED` delta sections in deterministic order while preserving document preambles and untouched living requirements.

#### Scenario: Merging delta operations into an existing living spec
- **GIVEN** an existing living spec under `specrule/specs/<capability>/spec.md`
- **WHEN** `specrule archive <change-id>` merges a valid delta spec
- **THEN** renamed, removed, modified, and added requirements are applied cleanly with zero data loss on untouched requirements

#### Scenario: Rejecting broken delta references
- **GIVEN** a delta spec modifying or removing a nonexistent requirement
- **WHEN** `specrule validate` or `specrule archive` runs
- **THEN** the engine reports explicit merge errors and blocks archival

### Requirement: Deterministic Command Verification Evidence
`specrule verify <change-id>` SHALL execute configured test, lint, and build commands and append timestamped exit codes and output summaries to `evidence.md`.

#### Scenario: Recording passing command evidence
- **GIVEN** an active change and configured verification commands
- **WHEN** `specrule verify <change-id>` runs and all commands exit with code 0
- **THEN** `evidence.md` is updated with fresh verification output and the command exits 0
