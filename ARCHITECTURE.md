# SpecRule Architecture

SpecRule eliminates the four core friction points that appear when stacking **OpenSpec** and **Superpowers** side-by-side:

| Conflict in Naive Stacking | How SpecRule Resolves It |
| :--- | :--- |
| **Duplicate plan directories** (`docs/plans/` vs `openspec/changes/`) | Single Source of Truth under `specrule/changes/<id>/` + runtime `PreToolUse` guard hook warning against competing plan folders. |
| **Overlapping phases** (`brainstorming` vs `explore/propose`, `executing-plans` vs `apply`) | One cohesive 10-skill pipeline (`specrule-*`) with clean phase handoffs and zero conflicting directives. |
| **Disconnected verification & archive** | `specrule verify <id>` executes real test/lint/build commands into `evidence.md`; `specrule diff <id>` previews merged spec diffs; `specrule archive <id>` enforces deterministic merge gates. |
| **Heavy ceremony for small fixes** | First-class workflow profiles: `full` mode (Proposal + Delta Specs + Design + Tasks) vs `quick` mode (lightweight Proposal + Tasks). |

## Repository Layout

```text
SpecRule/
├── bin/specrule.js               # Executable CLI entry (specrule / sr)
├── skills/specrule-*/SKILL.md    # 10 canonical Agent Skills (English Logic Core + Language Protocol)
├── hooks/
│   ├── session-start.mjs         # Cross-platform SessionStart bootstrap hook (Win/macOS/Linux)
│   ├── pre-tool-guard.mjs        # Cross-platform PreToolUse conflicting-plan guard hook
│   └── hooks.json                # Claude Code plugin hook manifest
├── .claude-plugin/               # Native Claude Code plugin & marketplace manifests
├── plugin.json & hooks.json      # Native Antigravity plugin manifest & root hooks
├── rules/AGENTS.md               # Antigravity plugin rule
├── examples/                     # Complete bilingual end-to-end change examples (zh & en)
├── specrule/                     # SpecRule's own dogfooded Living Specs
├── src/
│   ├── core/                     # Config, paths, protocol single-source, content-tree fingerprint, errors, spec parser, idempotent delta merger, diff, verifier, validator, atomic change manager
│   ├── adapters/                 # 22-tool adapter registry & idempotent installer/uninstaller (syncs skills + references/)
│   ├── skills/                   # Skill + reference loader & host-aware slash command renderer
│   ├── commands/                 # 16 CLI subcommands (including sync, review, view, and status --banner)
│   └── i18n/                     # Bilingual CLI messages (en / zh-CN) + system locale detection
└── tests/                        # Unit & end-to-end Vitest suites
```

## Dual-Layer Language Protocol

Why keep skill rules in English while supporting full Chinese workflows?
1. Frontier and open-weight coding models exhibit the highest adherence to crisp English procedural constraints (`IRON LAW`, `HARD GATE`, `MUST`, `NEVER`, `RED → GREEN → REFACTOR`).
2. `specrule/config.yaml` (`language: zh-CN | en | auto`) instructs the agent to conduct all discussions, proposals, designs, spec prose, task lists, and review summaries in the user's configured language.
3. Both English (`### Requirement:`, `#### Scenario:`) and Chinese (`### 需求:`, `#### 场景:`) spec headings are accepted by `src/core/spec-parser.ts`, keeping deterministic validation, diff preview, and delta merging rock-solid in either language.

## Deterministic Delta Spec Merger

`src/core/delta-merger.ts` applies delta operations in strict, reproducible order:
1. `RENAMED` → renames existing requirement headings in-place
2. `REMOVED` → deletes retired requirements (fails fast if target does not exist)
3. `MODIFIED` → replaces existing requirements atomically (fails fast if missing)
4. `ADDED` → appends new requirements (fails fast on duplicate names)

Untouched living requirements, document preambles, and trailing notes are preserved verbatim.
