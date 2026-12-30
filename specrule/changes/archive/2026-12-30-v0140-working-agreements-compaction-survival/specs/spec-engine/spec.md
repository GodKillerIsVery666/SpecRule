# Delta Spec: spec-engine

## ADDED Requirements

### Requirement: Structured Working Agreements Extraction from `local-rules.md` and `project.md`
SpecRule MUST provide `collectWorkingAgreements` and `renderWorkingAgreementsBanner` in `src/core/working-agreements.ts` reading personal `specrule/local-rules.md` first (local-priority) and team `specrule/project.md` second (strictly under recognized agreement/constraint H2 sections: `Working Agreements`, `Hard Constraints`, `Engineering Conventions & Guardrails`, `Conventions`, `用户硬约定`, `工作约定`, `协作约定`, `工程约定与硬约束`, `工程约束与编码规范`, `硬约束`). Extraction MUST mask fenced code blocks and HTML comments, strip ANSI/control characters, deduplicate NFKC case-insensitively, enforce bounded per-item and total caps, and return `[]` for default placeholder-only templates.

#### Scenario [S1]: Extracts local-first working agreements while ignoring fenced blocks, HTML comments, and unrelated sections
- **WHEN** a repo defines `specrule/local-rules.md` with personal cost/workflow bullets and `specrule/project.md` with bullets under `## 工程约定与硬约束` alongside fenced code examples, HTML comments, and unrelated `## 技术栈与目录结构` bullets
- **THEN** `collectWorkingAgreements` returns `[local]` items first followed by `[project]` agreement bullets only, ignoring fenced blocks, HTML comments, and tech-stack bullets, with ANSI/control chars stripped

### Requirement: Compaction-Resilient Multi-Surface Injection (`session-start`, `handoff`, `new`, `context`)
Whenever non-empty working agreements exist, `buildHandoffSummary` / `renderHandoffMarkdown` MUST include `workingAgreements` at the highest section priority (before guardrails and invariants), `hooks/session-start.mjs` MUST inject a bounded `- Working Agreements (MUST follow): ...` line into its dynamic card, `specrule new` MUST echo the compact agreements banner, and `querySpecContext` (`specrule context`) MUST place working agreements in reserved critical-priority lines so line-budget truncation never silently drops them.

#### Scenario [S2]: Surfaces working agreements across handoff, session-start hook, new, and truncated context radar
- **WHEN** `specrule/local-rules.md` contains a cost/budget working agreement and a user runs `specrule handoff`, `hooks/session-start.mjs --plain`, `specrule new`, or `querySpecContext(..., { maxLines: 20 })`
- **THEN** all four surfaces prominently render the agreement without being truncated away

### Requirement: Symlink Fail-Closed, Handoff Write Protection, and Code-Fingerprint Isolation for `local-rules.md`
Both `src/core/working-agreements.ts` and `hooks/session-start.mjs` MUST reject symlinked or out-of-repo `specrule/local-rules.md` / `specrule/project.md` fail-closed without reading external targets. `writeHandoffFileSafely` MUST reject `--out specrule/local-rules.md` and `--out specrule/project.md`. `computeWorkspaceFingerprint` MUST exclude `specrule/local-rules.md` so editing private working agreements never stales verified code fingerprints.

#### Scenario [S3]: Rejects symlinked local-rules.md, blocks handoff overwrite, and keeps codeFingerprint invariant on local-rules edits
- **WHEN** `specrule/local-rules.md` points outside the repo via symlink/junction, or `writeHandoffFileSafely` targets `specrule/local-rules.md`, or a developer edits a real in-repo `specrule/local-rules.md`
- **THEN** symlinked files yield `[]` in both `collectWorkingAgreements` and `session-start.mjs`, `writeHandoffFileSafely` throws `INVALID_ARGUMENT`, and `computeWorkspaceFingerprint` stays identical before and after editing `specrule/local-rules.md`

### Requirement: Zero-Noise Default Behavior on Unconfigured Repositories
On a freshly initialized repository (`specrule init`) with no `specrule/local-rules.md` and untouched placeholder `specrule/project.md`, working agreements extraction MUST return `[]` and emit zero extra lines across `handoff`, `session-start.mjs`, `new`, and `context`.

#### Scenario [S4]: Emits zero working-agreement lines on default initialized repo
- **WHEN** a repo is initialized via `specrule init` without editing `specrule/project.md` or creating `specrule/local-rules.md`
- **THEN** `collectWorkingAgreements` returns `[]`, `buildHandoffSummary().workingAgreements` is `[]`, and `hooks/session-start.mjs --plain` omits any `Working Agreements` line

## Invariants
- `specrule/local-rules.md` 与 `specrule/project.md` 的工作约定读取必须始终拒绝软链/仓外逃逸、屏蔽围栏代码块与 HTML 注释、并限制输出体积；修改 `specrule/local-rules.md` 绝不得污染代码指纹 `computeWorkspaceFingerprint`。
- 未配置任何非占位工作约定的默认初始化仓库必须保持零额外噪音输出（向后 100% 兼容既有契约）。
