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

- **变更 ID**: \`${changeId}\`
- **工作流模式**: \`${mode}\`

## 背景与动机（Why）
<!-- 说明为什么要做这次变更，解决什么痛点或业务问题 -->

## 变更范围（Scope）
### 包含（In Scope）
- 

### 不包含（Out of Scope）
- 

## 影响面（Impact）
- 涉及的模块 / 能力域：
- 兼容性 / 迁移风险：

## 验收标准（Success Criteria）
- [ ] 所有增量规范场景均有自动化测试覆盖并通过
- [ ] 运行 \`specrule verify ${changeId}\` 通过并记录到 \`evidence.md\`
`;
  }

  return `# Proposal: ${title}

- **Change ID**: \`${changeId}\`
- **Workflow Mode**: \`${mode}\`

## Why
<!-- Problem statement, motivation, and user/system value -->

## Scope
### In Scope
- 

### Out of Scope
- 

## Impact
- Affected capabilities / modules:
- Compatibility / migration risks:

## Success Criteria
- [ ] All delta spec scenarios are covered by automated tests and passing
- [ ] Fresh verification evidence recorded in \`evidence.md\` via \`specrule verify ${changeId}\`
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

export function renderDeltaSpecTemplate(
  capability: string,
  lang: ResolvedLanguage
): string {
  if (lang === 'zh-CN') {
    return `# ${capability} 增量规范（Delta Spec）

## ADDED Requirements

### Requirement: 示例能力需求
系统 MUST（必须）满足该核心行为约束。

#### Scenario: 正常路径验收场景
- **GIVEN** 前置条件
- **WHEN** 用户或系统触发关键操作
- **THEN** 系统返回预期结果且状态一致
`;
  }

  return `# ${capability} Delta Specification

## ADDED Requirements

### Requirement: Example Capability Behavior
The system SHALL satisfy this observable behavioral requirement.

#### Scenario: Happy path verification
- **GIVEN** the required precondition holds
- **WHEN** the actor triggers the target operation
- **THEN** the system produces the expected observable outcome
`;
}

export function renderTasksTemplate(
  changeId: string,
  title: string,
  lang: ResolvedLanguage
): string {
  if (lang === 'zh-CN') {
    return `# 执行任务清单：${title}

> **SpecRule 执行纪律**：拆分为 4–8 个高内聚 TDD 任务切片（RED 失败测试 → GREEN 最小实现 → REFACTOR 重构）；仅列出实现与测试任务，**切勿将 \`verify\` / \`review\` / \`archive\` 阶段步骤写入复选框**（由 \`specrule status\` 自动追踪）。

- **变更 ID**: \`${changeId}\`

## 1. 核心实现与测试（严格 TDD）
- [ ] 1.1 [文件: \`path/to/file.test.ts\` + \`path/to/file.ts\`] 编写覆盖核心场景的失败测试（RED），最小化实现转绿（GREEN）并重构（REFACTOR）
`;
  }

  return `# Tasks: ${title}

> **SpecRule Discipline**: Group work into 4–8 cohesive TDD slices (RED failing test → GREEN minimal implementation → REFACTOR). List implementation & test tasks ONLY — **NEVER add \`verify\`, \`review\`, or \`archive\` workflow stages as checkboxes** (tracked automatically by \`specrule status\`).

- **Change ID**: \`${changeId}\`

## 1. Core Implementation & Tests (Strict TDD)
- [ ] 1.1 [Files: \`path/to/file.test.ts\` + \`path/to/file.ts\`] Write failing test for primary scenario (RED), implement minimal passing code (GREEN), and refactor cleanly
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
