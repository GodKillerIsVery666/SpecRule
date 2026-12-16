# tool-adapters Specification

Cross-platform multi-agent installation, managed instruction blocks, and non-destructive uninstallation across 22 AI coding tools.

## Requirements

### Requirement: Non-Destructive Managed Instruction Blocks
SpecRule SHALL update `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, and `.github/copilot-instructions.md` exclusively inside `<!-- SPECRULE:START -->` and `<!-- SPECRULE:END -->` markers.

#### Scenario: Updating an existing instruction file
- **GIVEN** a repository with custom team rules in `AGENTS.md`
- **WHEN** `specrule init` or `specrule update` runs
- **THEN** all custom user text outside the markers remains byte-for-byte preserved

### Requirement: Clean Non-Destructive Uninstallation
`specrule uninstall` SHALL remove synced skills, commands, hooks, rule files, and managed instruction blocks while keeping user rules and `specrule/` business specifications intact unless `--purge-specs` is explicitly specified.

#### Scenario: Uninstalling without purging specs
- **GIVEN** a repository initialized with SpecRule and containing custom user rules and specs
- **WHEN** `specrule uninstall` executes without `--purge-specs`
- **THEN** all SpecRule adapters and managed blocks are removed while custom user text and `specrule/specs/` remain intact
