# tool-adapters Specification

Cross-platform multi-agent installation, single-source protocol distribution, managed instruction and `.gitignore` blocks, maturity badges, and non-destructive uninstallation across 22 AI coding tools.

## Requirements

### Requirement: Non-Destructive Managed Instruction and Gitignore Blocks
SpecRule SHALL update `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, and `.github/copilot-instructions.md` exclusively inside `<!-- SPECRULE:START -->` and `<!-- SPECRULE:END -->` markers, and when `--gitignore-adapters` is enabled SHALL manage mirrored adapter ignore rules inside `# SPECRULE:ADAPTERS:START` and `# SPECRULE:ADAPTERS:END` markers in `.gitignore`.

#### Scenario: Updating existing instruction and gitignore files
- **GIVEN** a repository with custom team rules in `AGENTS.md` and custom patterns in `.gitignore`
- **WHEN** `specrule init --gitignore-adapters` or `specrule update` runs
- **THEN** all custom user text outside managed markers remains byte-for-byte preserved while mirrored tool adapters are listed in the managed `.gitignore` block

### Requirement: Single-Source Protocol and Skill References Sync
SpecRule SHALL generate `specrule/protocol.json` from a single protocol renderer for zero-dependency hooks and recursively sync skill `references/` subagent prompt templates across `.agents/skills/` and every configured tool directory.

#### Scenario: Syncing skills with subagent prompt templates and protocol manifest
- **GIVEN** a workspace configured with `claude` and `antigravity`
- **WHEN** `specrule init` runs
- **THEN** `specrule/protocol.json` and `references/*-prompt.md` files are synced cleanly, and `guardMode: off` skips registering `PreToolUse` hooks

### Requirement: Honest Adapter Maturity Classification
Every registered tool adapter SHALL declare its verification maturity (`verified` vs `community`), surfaced in `specrule tools` and `specrule tools --json`.

#### Scenario: Listing tool maturity badges
- **GIVEN** the 22 registered adapters in `TOOL_ADAPTERS`
- **WHEN** `specrule tools --json` runs
- **THEN** each tool reports an explicit `maturity` field distinguishing directly verified hosts from community convention adapters

### Requirement: Clean Non-Destructive Uninstallation
`specrule uninstall` SHALL remove synced skills, references, commands, hooks, rule files, and managed instruction/`.gitignore` blocks while keeping user rules and `specrule/` business specifications intact unless `--purge-specs` is explicitly specified.

#### Scenario: Uninstalling without purging specs
- **GIVEN** a repository initialized with SpecRule (`--gitignore-adapters`) and containing custom user rules and specs
- **WHEN** `specrule uninstall` executes without `--purge-specs`
- **THEN** all SpecRule adapters and managed blocks (including `.gitignore`) are removed while custom user text and `specrule/specs/` remain intact
