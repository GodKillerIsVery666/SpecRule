import type { ResolvedLanguage, WorkflowMode } from '../types.js';

export function renderProjectDocTemplate(lang: ResolvedLanguage): string {
  if (lang === 'zh-CN') {
    return `# 项目上下文（Project Context）

> 本文件由 SpecRule 维护，作为所有 AI Agent 与变更规范的共享项目背景。

## 项目概览
<!-- 简述项目目标、核心领域与用户群体 -->

## 技术栈与目录结构
<!-- 列出语言、框架、构建工具、测试框架与关键目录 -->

## 工程约束与编码规范
<!-- 列出不可违背的架构原则、安全红线、测试要求与提交规范 -->

## 常用验证命令
- 测试：\`npm test\`
- 构建：\`npm run build\`
- Lint / 类型检查：\`npm run typecheck\`
`;
  }

  return `# Project Context

> Maintained with SpecRule as shared architectural context for all AI agents and changes.

## Overview
<!-- Brief description of the project purpose, domain, and users -->

## Tech Stack & Structure
<!-- Languages, frameworks, build system, test runner, and key directories -->

## Engineering Conventions & Guardrails
<!-- Architectural boundaries, security constraints, testing standards, commit rules -->

## Standard Verification Commands
- Test: \`npm test\`
- Build: \`npm run build\`
- Lint / Typecheck: \`npm run typecheck\`
`;
}

export function renderProposalTemplate(
  changeId: string,
  title: string,
  mode: WorkflowMode,
  lang: ResolvedLanguage
): string {
  if (lang === 'zh-CN') {
    return `# 变更提案：${title}

- **变更 ID**: \`${changeId}\` | **模式**: \`${mode}\`

## 目标与范围（Why & Scope）
- **In Scope**:
- **Out of Scope**:

## 设计与关键决策（Design）
- 核心模块、接口边界、并发/错误策略与既有活规范约束：
`;
  }

  return `# Proposal: ${title}

- **Change ID**: \`${changeId}\` | **Mode**: \`${mode}\`

## Why & Scope
- **In Scope**:
- **Out of Scope**:

## Design & Key Decisions
- Module boundaries, API contracts, edge/error handling, and existing living-spec invariants:
`;
}

export function renderDesignTemplate(
  changeId: string,
  title: string,
  lang: ResolvedLanguage
): string {
  if (lang === 'zh-CN') {
    return `# 技术设计：${title}

- **变更 ID**: \`${changeId}\`

## 方案对比与决策（Brainstorm Trade-offs）
| 候选方案 | 优点 | 缺点 / 风险 | 结论 |
| :--- | :--- | :--- | :--- |
| 方案 A（推荐） | | | 采纳 |
| 方案 B | | | 备选 |

## 架构与关键改动
<!-- 描述核心模块职责、数据流、接口变更与边界处理 -->

## 测试与验证策略（TDD Plan）
- 单元测试：
- 集成 / 端到端测试：
- 回归风险点：
`;
  }

  return `# Design: ${title}

- **Change ID**: \`${changeId}\`

## Approaches & Trade-offs (from Brainstorm)
| Option | Pros | Cons / Risks | Decision |
| :--- | :--- | :--- | :--- |
| Option A (Recommended) | | | Selected |
| Option B | | | Rejected |

## Architecture & Key Changes
<!-- Module boundaries, data flow, interfaces, error handling, edge cases -->

## Test & Verification Strategy (TDD Plan)
- Unit tests:
- Integration / E2E tests:
- Regression guardrails:
`;
}

export function renderQuickMicroSpecTemplate(
  changeId: string,
  title: string,
  lang: ResolvedLanguage
): string {
  if (lang === 'zh-CN') {
    return `# Quick 微规格：${title}

- **变更 ID**: \`${changeId}\` | **目标**: <!-- 1 句话描述本次修复或改动目标 -->

#### 场景 [S1]: 正常路径行为
- **WHEN** 合法输入触发核心行为
- **THEN** 返回预期结果

#### 场景 [S2]: 负向 / 非法输入与边界保护
- **WHEN** 传入空值、非法字符、越界或畸形输入
- **THEN** 按契约抛出预期错误或安全处理

### 不变量: <!-- 不可破坏的 1 条核心业务/安全约束 -->
`;
  }

  return `# Quick Micro-Spec: ${title}

- **Change ID**: \`${changeId}\` | **Goal**: <!-- 1-line summary of the fix or change -->

#### Scenario [S1]: Primary happy-path behavior
- **WHEN** valid input triggers the target behavior
- **THEN** it produces the expected observable outcome

#### Scenario [S2]: Negative / invalid input & boundary guard
- **WHEN** empty, malformed, illegal, or out-of-range input is supplied
- **THEN** it rejects cleanly with the expected error or boundary behavior

### Invariant: <!-- 1 non-negotiable behavioral or safety invariant -->
`;
}

export function renderDeltaSpecTemplate(
  capability: string,
  lang: ResolvedLanguage,
  options: { existingLivingSpecRel?: string } = {}
): string {
  const existingRef = options.existingLivingSpecRel;
  if (lang === 'zh-CN') {
    const refNote = existingRef
      ? `\n> 增量引用模式：仅记录相对 \`${existingRef}\` 的新增/修改条款与场景，禁止全文复制未变规则；未变化的既有不变量无需重复抄写。\n`
      : '';
    return `# ${capability} 增量规范（Delta Spec）
${refNote}
## ${existingRef ? 'MODIFIED' : 'ADDED'} Requirements

### Requirement: 示例能力需求
系统 MUST（必须）满足该核心行为约束。

#### Scenario [S1]: 正常路径验收场景
- **GIVEN** 前置条件
- **WHEN** 用户或系统触发关键操作
- **THEN** 系统返回预期结果且状态一致

#### Scenario [S2]: 负向与非法输入边界场景
- **GIVEN** 异常或非法边界输入
- **WHEN** 用户或系统触发该操作
- **THEN** 系统拒绝非法输入并抛出预期错误，不污染状态

### Invariant: <!-- 本能力不可破坏的核心不变量 -->
`;
  }

  const refNote = existingRef
    ? `\n> Delta-only reference: document ONLY changes relative to \`${existingRef}\` — do NOT copy unchanged living-spec rules or restate unchanged invariants.\n`
    : '';
  return `# ${capability} Delta Specification
${refNote}
## ${existingRef ? 'MODIFIED' : 'ADDED'} Requirements

### Requirement: Example Capability Behavior
The system SHALL satisfy this observable behavioral requirement.

#### Scenario [S1]: Happy path verification
- **GIVEN** the required precondition holds
- **WHEN** the actor triggers the target operation
- **THEN** the system produces the expected observable outcome

#### Scenario [S2]: Negative & boundary error handling
- **GIVEN** invalid, empty, or out-of-bounds input
- **WHEN** the actor triggers the target operation
- **THEN** the system rejects the input with the expected error without corrupting state

### Invariant: <!-- Non-negotiable invariant preserved across future changes -->
`;
}

export function renderTasksTemplate(
  changeId: string,
  title: string,
  lang: ResolvedLanguage
): string {
  if (lang === 'zh-CN') {
    return `# 执行任务清单：${title}

> **模块批处理 TDD**：拆为 1–3 个高内聚模块组（每组一次性写齐失败测试 → 跑 1 次确认行为 RED → 批量实现 → 跑 1 次确认 GREEN）；严禁把 \`verify\` / \`review\` / \`archive\` 写入复选框。

- **变更 ID**: \`${changeId}\`

- [ ] 1.1 [文件: \`path/to/file.test.ts\` + \`path/to/file.ts\`] 编写覆盖全部场景与边界表的失败测试（RED），批量实现转绿（GREEN）并重构
`;
  }

  return `# Tasks: ${title}

> **Module-Batched TDD**: Group work into 1–3 cohesive module groups (write all failing tests for the group → run once verifying behavioral RED → batch-implement → run once GREEN). NEVER add \`verify\`, \`review\`, or \`archive\` checkboxes.

- **Change ID**: \`${changeId}\`

- [ ] 1.1 [Files: \`path/to/file.test.ts\` + \`path/to/file.ts\`] Write failing tests for all scenarios & edge cases (RED), batch-implement (GREEN), and refactor
`;
}

export function renderEvidenceTemplate(
  changeId: string,
  title: string,
  lang: ResolvedLanguage
): string {
  if (lang === 'zh-CN') {
    return `# 验证与审查证据日志：${title}

- **变更 ID**: \`${changeId}\`

> **铁律（Verification Before Completion）**：未亲手运行命令并粘贴真实结果前，禁止宣称任务“已完成”或“测试通过”。

## 命令验证记录
<!-- 运行 \`specrule verify ${changeId}\` 将自动在此追加时间戳、命令、退出码与输出摘要 -->

## 两阶段审查记录
### Stage 1 — Spec 合规性审查
- 状态：待审查
- 检查项：是否完整覆盖 \`proposal.md\` 与 Delta \`specs/\` 的全部需求与场景，且无范围蔓延？

### Stage 2 — 代码质量审查
- 状态：待审查
- 检查项：架构清晰度、边界处理、安全性、可维护性与测试质量。
`;
  }

  return `# Verification & Review Evidence: ${title}

- **Change ID**: \`${changeId}\`

> **Iron Law (Verification Before Completion)**: Never claim completion or passing tests without running the actual verification commands and recording fresh evidence here.

## Command Verification Log
<!-- Running \`specrule verify ${changeId}\` appends timestamped command proofs here automatically -->

## Two-Stage Review Log
### Stage 1 — Spec Compliance Review
- Status: Pending
- Checklist: Does the implementation satisfy every requirement & scenario in \`proposal.md\` and delta \`specs/\` with zero scope creep?

### Stage 2 — Code Quality Review
- Status: Pending
- Checklist: Clarity, edge cases, security, maintainability, and test rigor.
`;
}
