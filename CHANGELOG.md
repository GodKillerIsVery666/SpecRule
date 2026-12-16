# Changelog

All notable changes to **SpecRule** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-16

### Added
- **Unified Spec-Driven × Disciplined Execution Core Engine**:
  - Deterministic Living Spec & Delta Spec (`ADDED` / `MODIFIED` / `REMOVED` / `RENAMED`) parser and merger supporting both English (`### Requirement:`, `#### Scenario:`) and Chinese (`### 需求:`, `#### 场景:`) headings.
  - Workflow profiles (`full` vs `quick` mode) eliminating ceremony bloat for small bug fixes.
  - `specrule verify <change-id>` deterministic verification runner executing configured `test`, `lint`, and `build` commands and appending timestamped evidence to `evidence.md`.
  - `specrule diff <change-id>` colored line-level Unified Diff preview before merging Delta Specs into `specrule/specs/`.
  - `specrule uninstall` non-destructive cleanup removing SpecRule adapters and managed blocks without touching user rules or business specs.
  - `specrule migrate-openspec` non-destructive importer for existing `openspec/` repositories.
- **10 Cohesive, Conflict-Free Agent Skills (`skills/specrule-*/SKILL.md`)**:
  - `specrule-using`, `specrule-explore`, `specrule-propose`, `specrule-execute`, `specrule-tdd`, `specrule-debug`, `specrule-worktree`, `specrule-verify`, `specrule-review`, `specrule-archive`.
  - Dual-Layer Language Protocol (English procedural logic core + configurable `zh-CN` / `en` / `auto` output).
- **Cross-Platform Hooks & Native Plugin Manifests**:
  - Cross-platform Node.js `SessionStart` bootstrap hook and `PreToolUse` conflicting-plan guard hook (Windows / macOS / Linux).
  - Native Claude Code plugin & marketplace manifests (`.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`) and Antigravity plugin manifests (`plugin.json`, `hooks.json`, `rules/AGENTS.md`).
- **22 AI Coding Tool Adapters**:
  - Tier 1 Flagship: Claude Code, OpenAI Codex CLI, Antigravity.
  - Tier 2 Global Mainstream: OpenCode, Devin, GitHub Copilot, Cursor, Windsurf, Gemini CLI, Cline, Roo Code, Amp.
  - Tier 3 ZCode & Chinese Agents: ZCode, Trae, Qoder, CodeBuddy, Qwen Code, Kimi Code CLI, Tongyi Lingma, Baidu Comate, iFlow CLI, plus Universal Open Standard.
- **Bilingual CLI (`en` / `zh-CN`), Docs, and Examples (`examples/`)**.
