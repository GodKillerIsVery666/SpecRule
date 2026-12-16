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

> **SpecRule 执行纪律**：每个任务控制在 2–5 分钟可独立验证的微粒度；先写失败测试（RED），再做最小实现（GREEN），再重构（REFACTOR），最后运行真实命令验证并勾选。

- **变更 ID**: \`${changeId}\`

## 1. 准备与基线检查
- [ ] 1.1 确认当前分支/Worktree 与基线测试通过（记录基线命令结果到 \`evidence.md\`）

## 2. 核心实现（严格 TDD）
- [ ] 2.1 [文件: \`path/to/file.test.ts\`] 编写覆盖核心场景的失败测试（RED）
- [ ] 2.2 [文件: \`path/to/file.ts\`] 最小化实现使测试通过（GREEN）并重构（REFACTOR）

## 3. 验证与双阶段审查
- [ ] 3.1 运行 \`specrule verify ${changeId}\` 执行全量验证并将真实输出写入 \`evidence.md\`
- [ ] 3.2 完成两阶段审查（Stage 1: Spec 合规性审查；Stage 2: 代码质量审查）
`;
  }

  return `# Tasks: ${title}

> **SpecRule Discipline**: Keep each task bite-sized (2–5 minutes) with explicit file paths and verification commands. Follow strict TDD (RED → GREEN → REFACTOR) and check off each task only after fresh verification passes.

- **Change ID**: \`${changeId}\`

## 1. Baseline & Setup
- [ ] 1.1 Verify clean workspace / git worktree and passing baseline tests (log baseline in \`evidence.md\`)

## 2. Implementation (Strict TDD)
- [ ] 2.1 [File: \`path/to/file.test.ts\`] Write failing test for primary requirement scenario (RED)
- [ ] 2.2 [File: \`path/to/file.ts\`] Implement minimal code to pass (GREEN) and refactor cleanly

## 3. Verification & Two-Stage Review
- [ ] 3.1 Run \`specrule verify ${changeId}\` to execute verification commands and record fresh evidence in \`evidence.md\`
- [ ] 3.2 Complete Two-Stage Review (Stage 1: Spec Compliance; Stage 2: Code Quality)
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
