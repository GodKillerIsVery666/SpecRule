import fs from 'node:fs';
import path from 'node:path';
import type {
  ChangePhase,
  ChangeSummary,
  GuardMode,
  LanguageCode,
  ResolvedLanguage,
  SpecRuleConfig,
  WorkflowMode
} from '../types.js';
import { getSpecRuleRoot } from './paths.js';
import { assertSafeProjectPath } from './safe-path.js';

export const PROTOCOL_MANIFEST_FILE = 'protocol.json';

export interface ProtocolManifest {
  version: number;
  language: LanguageCode;
  defaultMode: WorkflowMode;
  guardMode: GuardMode;
  autoPromptFlow: boolean;
  languageDirective: string;
  guardMessage: string;
}

const FLOW_ORDER: ChangePhase[] = [
  'explore',
  'propose',
  'execute',
  'verify',
  'review',
  'archive'
];

const PHASE_LABELS_ZH: Record<ChangePhase, string> = {
  explore: 'Explore（探索与方案权衡）',
  propose: 'Propose（提案与微任务）',
  execute: 'Execute（TDD 纪律执行）',
  verify: 'Verify（确定性验证取证）',
  review: 'Review（独立两阶段审查）',
  archive: 'Archive（预览合并与归档）'
};

/**
 * Single Source of Truth for the Dual-Layer Language Protocol directive.
 */
export function renderLanguageProtocol(language: LanguageCode): string {
  if (language === 'zh-CN') {
    return 'Keep CLI/slash commands (`/sr:*`, `specrule ...`) and spec parser keywords in English; use **Simplified Chinese (简体中文)** consistently for ALL user-facing output — including dialogue, UI progress checklists / task steps (`Steps`/`Todo`), live status summaries, tool/command summaries, chat flow prompts, specs, proposals, designs, tasks, and review notes.';
  }
  if (language === 'en') {
    return 'Use **English** consistently across EVERYTHING — CLI/slash commands, dialogue, UI progress checklists / task steps (`Steps`/`Todo`), live status summaries, tool/command summaries, chat flow prompts, specs, proposals, designs, tasks, and review notes.';
  }
  return 'Keep CLI/slash commands (`/sr:*`, `specrule ...`) and spec parser keywords in English; match the **user conversation language consistently** across ALL user-facing output — dialogue, UI progress checklists / task steps (`Steps`/`Todo`), live status summaries, tool/command summaries, chat flow prompts, specs, proposals, designs, tasks, and review notes (e.g. all English for English users, all Chinese for Chinese users).';
}

/**
 * Single Source of Truth for the guard message emitted by `pre-tool-guard.mjs`.
 */
export function renderGuardMessage(language: LanguageCode): string {
  if (language === 'zh-CN') {
    return '[SpecRule Guard] 检测到写入冲突目录。当前仓库以 SpecRule 为单一事实源，请将所有提案、技术设计、Delta Specs 与任务计划统一存放在 `specrule/changes/<change-id>/`，不要写入 `docs/plans/`、`docs/superplans/` 或 `openspec/changes/`。';
  }
  return '[SpecRule Guard] Detected write to a conflicting plan/change path. This repository uses SpecRule as its Single Source of Truth — store all proposals, designs, delta specs, and micro-task plans strictly under `specrule/changes/<change-id>/` instead of `docs/plans/`, `docs/superplans/`, or `openspec/changes/`.';
}

/**
 * Single Source of Truth for managed instruction blocks (`CLAUDE.md`, `AGENTS.md`, rule files).
 */
export function renderManagedInstructionBody(config: SpecRuleConfig): string {
  const langRule = renderLanguageProtocol(config.language);

  const tddLine = config.workflow.requireTdd
    ? '- **Mechanically Verified TDD (`specrule-tdd`)**: Write `[S1]`/`[S2]`-tagged failing tests FIRST → record RED via `specrule verify <id> --red --test "<cmd>"` → implement production code WITHOUT deleting/weakening RED test blocks → run `specrule verify <id>` once GREEN.'
    : '- **Testing**: Write automated tests covering all spec scenarios.';

  const worktreeLine = config.workflow.requireWorktree
    ? '- **Git Worktree (`specrule-worktree`)**: Isolate active feature changes in dedicated worktrees.'
    : '- **Git Worktree (`specrule-worktree`)**: Recommended for parallel or risky refactors.';

  const reviewLine = config.workflow.requireTwoStageReview
    ? '- **Tiered SDD+TDD Verification & Review (`specrule-review`)**: `verify` checks RED→GREEN conservation, explicit `[Sn]` scenario traceability, Diff-to-Test negative coverage, and living-spec contract test integrity, and auto-writes `.review-brief.md`. `quick` closes via `verify <id> --close --notes "<verified boundaries>"` (exit 2 once on missing boundaries, exit 4 on high-risk); `standard` runs in-session Stage 1 + `SECOND-PASS`; `strict` dispatches 1 fresh blind subagent (NO `design.md` / `tests/`) to write 1 probe file (2-4 cases, <=12 assertions, <=150 lines) in `.probes/` and run `specrule probe <id>` (hard gate `PROBE_EVIDENCE_REQUIRED`).'
    : '- **Review (`specrule-review`)**: Review against `specrule diff` before archiving.';

  const autoPromptLine = config.workflow.autoPromptFlow
    ? '- **Inline Chat-UI Flow Banner**: `new`, `verify`, `review`, and `archive` print the canonical 3-line Flow Banner automatically (no separate `status --banner` call needed; mirror it in chat replies).'
    : '';

  return [
    '## SpecRule Engineering Protocol',
    '',
    'This repository uses **SpecRule** (SDD Spec-Driven Governance × Disciplined TDD Execution).',
    '',
    `- **Language Protocol**: ${langRule}`,
    '- **Zero-Command Natural Dialogue (Autopilot)**: Users NEVER need to type `specrule ...` or `/sr:*` commands. Accept plain natural-language requests, auto-select `quick` vs `full`, execute ALL `specrule` CLI commands yourself under the hood, and communicate in plain human language (for clear localized `quick` fixes, run end-to-end and summarize results; for ambiguous, multi-file, or high-risk `full` tasks, FIRST run `specrule new` to persist a draft `proposal.md` + `spec.md` capturing exact verbatim user error codes, field names, and constants before pausing with 2–5 plain-language rules + 1 `Invariant` for user confirmation so follow-up or post-`/compact` turns never lose context — never ask the user to manually type CLI commands).',
    '- **Single Source of Truth**: Keep active change artifacts strictly in `specrule/changes/<change-id>/` and durable behavior + bound contract tests in `specrule/specs/`. Never create `docs/plans/`, `docs/superplans/`, or `openspec/changes/`.',
    '- **Living Spec Contracts & Radar (`specrule context`)**: Living-spec `Invariant`s are auto-injected at session start, `new`, `verify`, and `.review-brief.md`; `archive`/`sync` auto-binds `contractTests` into `spec-index.json` and blocks deletion/shrinkage (`CONTRACT_TEST_SHRINK`).',
    '- **Workflow Modes**: `quick` (`specrule new <id> --mode quick` → fill 10-line micro `spec.md` with unique `[S1]`/`[S2]` & `Invariant` → tests + code → `specrule finish <id>`) or `full` (`new <id> --mode full --no-tasks -c <cap>` → concise `proposal.md` + delta spec with unique `[S1]`/`[S2]`… & `Invariant` → TDD `verify --red` → implement → `specrule finish <id>`; `strict` runs 1 blind probe via `specrule probe <id>` then re-runs `finish`).',
    ...(autoPromptLine ? [autoPromptLine] : []),
    tddLine,
    worktreeLine,
    '- **Systematic Debugging (`specrule-debug`)**: Investigate root cause with evidence before fixing; escalate after 3 failed attempts.',
    '- **Verification Before Completion (`specrule-verify`)**: Never claim done without running `specrule verify <id>` after your final edit.',
    reviewLine,
    '- **Compact Phase Card**: `specrule new` prints a `<=12`-line Phase Card (or run `specrule phase [id] --brief`); load full `.agents/skills/specrule-*/SKILL.md` only on demand in `full` mode.'
  ].join('\n');
}

/**
 * Deterministically renders the canonical 3-line Chat-UI Flow Banner so AI agents can paste it
 * verbatim with zero format drift across hosts.
 */
export function renderFlowBanner(
  summary: ChangeSummary,
  lang: ResolvedLanguage
): string {
  const currentIdx = FLOW_ORDER.indexOf(summary.phase);
  const progressLine = FLOW_ORDER.map((step, idx) => {
    const label = step.charAt(0).toUpperCase() + step.slice(1);
    if (idx < currentIdx) return `${label} ✔`;
    if (idx === currentIdx) return `[${label}]`;
    return label;
  }).join(' → ');

  if (lang === 'zh-CN') {
    const phaseLabel = PHASE_LABELS_ZH[summary.phase];
    const nextHint = buildChineseNextHint(summary);
    return [
      `📍 [SpecRule 流程] 变更 \`${summary.id}\`（${summary.mode}）｜当前阶段：${phaseLabel}（任务 ${summary.tasks.completed}/${summary.tasks.total}）`,
      `进度：${progressLine}`,
      `👉 下一步：${nextHint}`
    ].join('\n');
  }

  const phaseTitle = summary.phase.charAt(0).toUpperCase() + summary.phase.slice(1);
  return [
    `📍 [SpecRule Flow] Change \`${summary.id}\` (${summary.mode}) | Stage: ${phaseTitle} (Tasks ${summary.tasks.completed}/${summary.tasks.total})`,
    `Progress: ${progressLine}`,
    `👉 Next: ${summary.recommendedNext}`
  ].join('\n');
}

/**
 * Renders the final 3-line completion Flow Banner emitted inline after `archive` or `verify --close`.
 */
export function renderArchivedFlowBanner(
  changeId: string,
  mode: WorkflowMode,
  lang: ResolvedLanguage,
  relArchiveDir?: string
): string {
  const doneBar = 'Explore ✔ → Propose ✔ → Execute ✔ → Verify ✔ → Review ✔ → Archive ✔';
  if (lang === 'zh-CN') {
    return [
      `📍 [SpecRule 流程] 变更 \`${changeId}\`（${mode}）｜已完成归档${relArchiveDir ? ` -> ${relArchiveDir}` : ''}`,
      `进度：${doneBar}`,
      '👉 下一步：变更已闭环沉淀至主规范库，可直接提交代码或开启下一项变更。'
    ].join('\n');
  }
  return [
    `📍 [SpecRule Flow] Change \`${changeId}\` (${mode}) | Archived${relArchiveDir ? ` -> ${relArchiveDir}` : ''}`,
    `Progress: ${doneBar}`,
    '👉 Next: Change closed cleanly; ready to commit or start the next change.'
  ].join('\n');
}

function buildChineseNextHint(summary: ChangeSummary): string {
  const id = summary.id;
  if (summary.phase === 'explore') {
    return '先与用户明确需求目标、边界条件与核心不变量，再由 AI 推进提案（无需用户手敲命令）';
  }
  if (summary.phase === 'propose') {
    return `先用大白话和用户对齐核心规则与不变量，再并行写齐 \`proposal.md\` 与 \`specs/*/spec.md\`（AI 自动执行，无需用户敲命令）`;
  }
  if (summary.phase === 'execute') {
    return `AI 按模块批处理 TDD 完成剩余 ${summary.tasks.pending} 项任务（底层自动执行）`;
  }
  if (summary.phase === 'verify') {
    if (summary.mode === 'quick') {
      return `AI 后台运行 \`specrule finish ${id}\` 一步完成验证、轻审与归档`;
    }
    if (summary.evidenceStatus === 'failed') {
      return `修复失败项后由 AI 重跑 \`specrule finish ${id}\` 获取最新通过取证`;
    }
    if (summary.evidenceStatus === 'stale') {
      return `代码已改动，由 AI 重跑 \`specrule finish ${id}\` 刷新指纹取证`;
    }
    return `AI 后台运行 \`specrule finish ${id}\` 完成取证、自动审查并归档（高危路径自动触发盲探针）`;
  }
  if (summary.phase === 'review') {
    if (summary.mode === 'quick') {
      return `AI 后台运行 \`specrule finish ${id}\` 一步收尾`;
    }
    return `查阅 \`.review-brief.md\` 完成审查（高危路径跑盲探针），再由 AI 执行 \`specrule finish ${id}\` 归档`;
  }
  if (summary.mode === 'quick') {
    return `AI 后台运行 \`specrule finish ${id}\` 完成 quick 归档`;
  }
  return `AI 后台运行 \`specrule archive ${id}\`（或 \`specrule finish ${id}\`）合并主规范并归档`;
}

export function buildProtocolManifest(config: SpecRuleConfig): ProtocolManifest {
  return {
    version: config.version,
    language: config.language,
    defaultMode: config.defaultMode,
    guardMode: config.workflow.guardMode,
    autoPromptFlow: config.workflow.autoPromptFlow,
    languageDirective: renderLanguageProtocol(config.language),
    guardMessage: renderGuardMessage(config.language)
  };
}

export function writeProtocolManifest(
  projectRoot: string,
  config: SpecRuleConfig
): string {
  const manifestPath = path.join(getSpecRuleRoot(projectRoot), PROTOCOL_MANIFEST_FILE);
  assertSafeProjectPath(projectRoot, manifestPath);
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  assertSafeProjectPath(projectRoot, manifestPath);
  const manifest = buildProtocolManifest(config);
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifestPath;
}
