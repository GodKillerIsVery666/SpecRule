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
    return 'Keep CLI/slash commands (`/sr:*`, `specrule ...`) and skill logic in English; conduct ALL dialogue and author specs, proposals, designs, tasks, reviews, and chat flow prompts in **Simplified Chinese (简体中文)**.';
  }
  if (language === 'en') {
    return 'Keep CLI/slash commands (`/sr:*`, `specrule ...`), dialogue, and all documentation in **English**.';
  }
  return 'Keep CLI/slash commands (`/sr:*`, `specrule ...`) and skill logic in English; mirror the user conversation language for dialogue, docs/plans, and chat flow prompts.';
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
    ? '- **Strict TDD (`specrule-tdd`)**: No production code without a failing test first (RED → GREEN → REFACTOR).'
    : '- **Testing**: Write automated tests covering all spec scenarios.';

  const worktreeLine = config.workflow.requireWorktree
    ? '- **Git Worktree (`specrule-worktree`)**: Isolate active feature changes in dedicated worktrees.'
    : '- **Git Worktree (`specrule-worktree`)**: Recommended for parallel or risky refactors.';

  const reviewLine = config.workflow.requireTwoStageReview
    ? '- **Tiered Two-Stage Review (`specrule-review`)**: Run `specrule review <id> --plan --brief` first to get the CLI-computed tier (`light` / `standard` / `strict`), untracked file list, and bounded diff brief; execute Stage 1 before Stage 2 (`quick` mode uses `--tier light --no-stage1 --stage2 pass --notes "..."`), record deferred non-blocking items via `--defer "<item>"`, and record via `specrule review <id> ...`.'
    : '- **Review (`specrule-review`)**: Review against `specrule diff` before archiving.';

  const autoPromptLine = config.workflow.autoPromptFlow
    ? '- **Chat-UI Auto Flow Prompting**: At the end of each phase or milestone turn, run `specrule status <id> --banner` (or mirror its exact 3-line banner) to show current progress and clear natural-language + English command next steps.'
    : '';

  return [
    '## SpecRule Engineering Protocol',
    '',
    'This repository uses **SpecRule** (Spec-Driven Governance × Disciplined Agentic Execution).',
    '',
    `- **Language Protocol**: ${langRule}`,
    '- **Single Source of Truth**: Keep active change artifacts strictly in `specrule/changes/<change-id>/` (`proposal.md`, `design.md`, delta `specs/`, `tasks.md`, `evidence.md`) and durable system behavior in `specrule/specs/`. Do NOT create competing `docs/plans/`, `docs/superplans/`, or `openspec/changes/` directories.',
    '- **Workflow Modes**: Use `full` mode (`specrule-explore` → `specrule-propose` → `specrule-execute` → `specrule-verify` → `specrule-review` → `specrule-archive`), `specrule sync <id>` to promote stable specs mid-flight, or `quick` mode (`specrule new <id> --mode quick`) for small localized fixes.',
    ...(autoPromptLine ? [autoPromptLine] : []),
    tddLine,
    worktreeLine,
    '- **Systematic Debugging (`specrule-debug`)**: Investigate root cause with evidence before applying any fix; escalate after 3 failed attempts.',
    '- **Verification Before Completion (`specrule-verify`)**: Never claim done without running `specrule verify <change-id>` after your final edit and obtaining a fresh passing fingerprint in `evidence.md`.',
    reviewLine,
    '- **Single-Screen Phase Card & Skills**: Run `specrule phase [id] --brief` for an instant `<=30`-line phase card (guardrails + batch file paths + next commands), and load detailed skills or subagent templates on demand from `.agents/skills/specrule-*/`.'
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

function buildChineseNextHint(summary: ChangeSummary): string {
  const id = summary.id;
  if (summary.phase === 'propose') {
    return `补全提案/设计/Delta Specs 与微任务清单，或运行 \`/sr:propose ${id}\` 与 \`specrule validate ${id} --strict\``;
  }
  if (summary.phase === 'execute') {
    return `回复「开始执行」或运行 \`/sr:execute ${id}\` 按 TDD 完成剩余 ${summary.tasks.pending} 项任务`;
  }
  if (summary.phase === 'verify') {
    if (summary.evidenceStatus === 'failed') {
      return `修复失败项后重新运行 \`specrule verify ${id}\` 获取最新通过取证`;
    }
    if (summary.evidenceStatus === 'stale') {
      return `上次验证后代码已修改，请重新运行 \`specrule verify ${id}\` 刷新指纹取证`;
    }
    return `运行 \`specrule verify ${id}\` 执行确定性命令取证并写入 \`evidence.md\``;
  }
  if (summary.phase === 'review') {
    if (summary.mode === 'quick') {
      return `完成轻档 Stage 2 自查，并运行 \`specrule review ${id} --tier light --no-stage1 --stage2 pass --notes "简述核查结论"\``;
    }
    return `先运行 \`specrule review ${id} --plan --brief\` 查看分档、未跟踪文件与摘要包，完成 \`/sr:review ${id}\` 后通过 \`specrule review ${id} --stage1 pass --stage2 pass\` 记录结论`;
  }
  if (summary.mode === 'quick') {
    return `运行 \`specrule archive ${id} --skip-specs\` 完成 quick 变更归档`;
  }
  return `运行 \`specrule diff ${id}\` 预览主规范变动，确认后执行 \`specrule archive ${id}\` 完成归档（长周期可先 \`specrule sync ${id}\`）`;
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
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  const manifest = buildProtocolManifest(config);
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifestPath;
}
