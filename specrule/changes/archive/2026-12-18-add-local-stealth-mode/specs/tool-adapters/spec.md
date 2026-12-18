## ADDED Requirements

### Requirement: Personal Zero-Footprint Local Stealth Mode (`--local`)
SpecRule SHALL support an opt-in `--local` mode on `specrule init` and `specrule update` (persisted as `workflow.localOnly: true` in `specrule/config.yaml`) that writes all generated SpecRule paths (`specrule/`, `.agents/skills/specrule-*/`, tool skill/command/rule/hook paths, and untracked instruction files) into a managed `# SPECRULE:LOCAL:START ... # SPECRULE:LOCAL:END` block inside Git's private `info/exclude` file (resolved via `git rev-parse --git-path info/exclude`) WITHOUT touching `.gitignore`. In `--local` mode, SpecRule MUST NEVER modify any file already tracked by Git (such as team-committed `AGENTS.md`, `CLAUDE.md`, `.claude/settings.json`, or rule files): for Claude Code it SHALL route local hooks to `.claude/settings.local.json` and route tracked `CLAUDE.md` instructions to `CLAUDE.local.md` (both excluded via `info/exclude`), while skipping other Git-tracked instruction/rule files with a clear warning. `specrule doctor` SHALL recognize `--local` tracked-file skips without false out-of-sync warnings, and `specrule uninstall` SHALL remove the managed `info/exclude` block, `CLAUDE.local.md`, and `.claude/settings.local.json` hooks non-destructively.

#### Scenario [L1]: Fresh Git repository stays 100% clean under `specrule init --local`
- **GIVEN** a clean Git repository with an existing committed `.gitignore`
- **WHEN** `specrule init --yes --local --tools claude,codex,antigravity,dsh,pi --lang zh-CN` executes
- **THEN** `git status --porcelain` is completely empty, `.gitignore` is byte-for-byte unchanged, `.git/info/exclude` contains the managed `# SPECRULE:LOCAL:START` block covering `specrule/` and adapters, and Claude hooks live in `.claude/settings.local.json`

#### Scenario [L2]: Pre-existing Git-tracked `AGENTS.md`, `CLAUDE.md`, and `.claude/settings.json` are NEVER dirtied in `--local` mode
- **GIVEN** a Git repository where `AGENTS.md`, `CLAUDE.md`, and `.claude/settings.json` are already committed and tracked
- **WHEN** `specrule init --yes --local --tools claude,codex,universal --lang zh-CN` runs
- **THEN** `AGENTS.md`, `CLAUDE.md`, and `.claude/settings.json` remain byte-for-byte unmodified (`git status --porcelain` is empty), Claude instructions are written to excluded `CLAUDE.local.md`, Claude hooks are written to excluded `.claude/settings.local.json`, and a clear warning explains that Git-tracked `AGENTS.md` was preserved untouched

#### Scenario [L3]: `specrule update` preserves `localOnly` and `specrule doctor` reports healthy status without false warnings
- **GIVEN** a repository initialized with `--local` (including Git-tracked `AGENTS.md` and `CLAUDE.md`)
- **WHEN** `specrule update` and `specrule doctor --json` run
- **THEN** `specrule update` keeps `workflow.localOnly: true` and zero dirty files in `git status`, and `specrule doctor` reports all configured adapters and local stealth exclude status as `ok`

#### Scenario [L4]: `specrule uninstall` cleans `.git/info/exclude`, `CLAUDE.local.md`, and `.claude/settings.local.json` without losing user entries
- **GIVEN** a `--local` repository whose `.git/info/exclude` also contains a custom user pattern (`my-secret.tmp`)
- **WHEN** `specrule uninstall --purge-specs` executes
- **THEN** the `# SPECRULE:LOCAL:START ... END` block, `CLAUDE.local.md`, `.claude/settings.local.json` hooks, skills, and `specrule/` are cleanly removed while `my-secret.tmp` in `.git/info/exclude` and all team-committed files remain intact

#### Scenario [L5]: Non-Git repository running `--local` fails gracefully with a warning instead of crashing
- **GIVEN** a plain directory without `.git`
- **WHEN** `specrule init --yes --local --tools claude,universal` executes
- **THEN** initialization succeeds without throwing an unhandled error and emits a clear warning that `.git/info/exclude` was skipped because no Git repository was detected

### Invariant: `--local` 隐身模式严禁修改 `.gitignore` 或任何已被 Git 跟踪的文件；默认团队模式（`localOnly: false`）的全部行为必须与改动前完全一致、零回归。
