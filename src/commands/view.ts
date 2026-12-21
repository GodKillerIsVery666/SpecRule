import fs from 'node:fs';
import path from 'node:path';
import type { ChangeSummary, ResolvedLanguage, ValidationResult } from '../types.js';
import { ansi } from '../core/ansi.js';
import {
  getChangeSummary,
  listActiveChangeIds,
  listArchivedChangeIds,
  listLivingSpecs,
  type LivingSpecSummary
} from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { getSpecRuleRoot, toPosixPath, resolveCommandProjectRoot } from '../core/paths.js';
import {
  auditCompetingPlanDirs,
  findCrossChangeConflicts,
  validateChange,
  type CrossChangeConflict
} from '../core/validator.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface ViewCommandOptions {
  html?: boolean | string;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export interface WorkspaceViewSnapshot {
  generatedAt: string;
  language: string;
  defaultMode: string;
  guardMode: string;
  livingSpecs: LivingSpecSummary[];
  totalRequirements: number;
  totalScenarios: number;
  activeChanges: Array<{
    summary: ChangeSummary;
    validation: ValidationResult;
  }>;
  archivedCount: number;
  conflicts: CrossChangeConflict[];
  competingFiles: string[];
}

export function buildWorkspaceViewSnapshot(projectRoot: string): WorkspaceViewSnapshot {
  const config = loadConfig(projectRoot);
  const livingSpecs = listLivingSpecs(projectRoot);
  const totalRequirements = livingSpecs.reduce((s, x) => s + x.requirementCount, 0);
  const totalScenarios = livingSpecs.reduce((s, x) => s + x.scenarioCount, 0);

  const activeIds = listActiveChangeIds(projectRoot);
  const activeChanges = activeIds.map((id) => ({
    summary: getChangeSummary(projectRoot, id),
    validation: validateChange(projectRoot, id)
  }));

  return {
    generatedAt: new Date().toISOString(),
    language: config.language,
    defaultMode: config.defaultMode,
    guardMode: config.workflow.guardMode,
    livingSpecs,
    totalRequirements,
    totalScenarios,
    activeChanges,
    archivedCount: listArchivedChangeIds(projectRoot).length,
    conflicts: findCrossChangeConflicts(projectRoot),
    competingFiles: auditCompetingPlanDirs(projectRoot)
  };
}

function renderProgressBar(completed: number, total: number, width = 12): string {
  if (total <= 0) return `[${'░'.repeat(width)}] 0/0`;
  const ratio = Math.min(1, Math.max(0, completed / total));
  const filled = Math.round(ratio * width);
  const pct = Math.round(ratio * 100);
  return `[${'█'.repeat(filled)}${'░'.repeat(width - filled)}] ${completed}/${total} (${pct}%)`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderViewHtml(
  snap: WorkspaceViewSnapshot,
  lang: ResolvedLanguage
): string {
  const title = lang === 'zh-CN' ? 'SpecRule 全局工程视图' : 'SpecRule Workspace Overview';
  const phases = ['explore', 'propose', 'execute', 'verify', 'review', 'archive'];

  const changeCards =
    snap.activeChanges.length === 0
      ? `<p class="muted">${escapeHtml(lang === 'zh-CN' ? '暂无进行中的活跃变更。' : 'No active changes under specrule/changes/.')}</p>`
      : snap.activeChanges
          .map(({ summary, validation }) => {
            const pct =
              summary.tasks.total > 0
                ? Math.round((summary.tasks.completed / summary.tasks.total) * 100)
                : 0;
            const currentIdx = phases.indexOf(summary.phase);
            const pills = phases
              .map((p, idx) => {
                const cls =
                  idx < currentIdx ? 'done' : idx === currentIdx ? 'active' : 'pending';
                return `<span class="pill ${cls}">${escapeHtml(p)}</span>`;
              })
              .join('');
            const evClass =
              summary.evidenceStatus === 'valid'
                ? 'ok'
                : summary.evidenceStatus === 'failed'
                  ? 'err'
                  : 'warn';
            const errCount = validation.issues.filter((i) => i.severity === 'error').length;
            return `<article class="card">
  <div class="card-head">
    <h3>${escapeHtml(summary.id)} <span class="badge">${escapeHtml(summary.mode)}</span></h3>
    <span class="badge ${evClass}">verify: ${escapeHtml(summary.evidenceStatus)}</span>
    <span class="badge ${summary.reviewPassed ? 'ok' : 'warn'}">review: ${summary.reviewPassed ? 'pass' : 'pending'}</span>
    <span class="badge ${errCount === 0 ? 'ok' : 'err'}">errors: ${errCount}</span>
  </div>
  <p class="subtitle">${escapeHtml(summary.title)}</p>
  <div class="flow">${pills}</div>
  <div class="bar-wrap"><div class="bar" style="width:${pct}%"></div></div>
  <div class="meta">Tasks: ${summary.tasks.completed}/${summary.tasks.total} (${pct}%) &middot; Next: <code>${escapeHtml(summary.recommendedNext)}</code></div>
</article>`;
          })
          .join('\n');

  const specRows =
    snap.livingSpecs.length === 0
      ? `<tr><td colspan="3" class="muted">${escapeHtml(lang === 'zh-CN' ? '暂无主规范文档。' : 'No living specs yet.')}</td></tr>`
      : snap.livingSpecs
          .map(
            (s) =>
              `<tr><td><code>${escapeHtml(s.capability)}</code></td><td>${s.requirementCount}</td><td>${s.scenarioCount}</td></tr>`
          )
          .join('\n');

  const alerts: string[] = [];
  for (const c of snap.conflicts) {
    alerts.push(
      `<li><strong>CONFLICT</strong> <code>${escapeHtml(c.capability)}::${escapeHtml(c.requirement)}</code> — ${escapeHtml(c.changeIds.join(', '))}</li>`
    );
  }
  if (snap.competingFiles.length > 0) {
    alerts.push(
      `<li><strong>COMPETING PLANS</strong> ${escapeHtml(snap.competingFiles.slice(0, 5).join(', '))}</li>`
    );
  }
  const alertSection =
    alerts.length > 0
      ? `<section class="alert"><h2>${escapeHtml(lang === 'zh-CN' ? '告警与冲突' : 'Alerts & Conflicts')}</h2><ul>${alerts.join('')}</ul></section>`
      : '';

  return `<!doctype html>
<html lang="${lang === 'zh-CN' ? 'zh-CN' : 'en'}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light dark; --bg: #0f172a; --card: #1e293b; --text: #e2e8f0; --muted: #94a3b8; --border: #334155; --ok: #22c55e; --warn: #eab308; --err: #ef4444; --accent: #38bdf8; }
  @media (prefers-color-scheme: light) { :root { --bg: #f8fafc; --card: #ffffff; --text: #0f172a; --muted: #64748b; --border: #e2e8f0; } }
  body { font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); margin: 0; padding: 24px; line-height: 1.5; }
  .wrap { max-width: 960px; margin: 0 auto; }
  header { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; border-bottom: 1px solid var(--border); padding-bottom: 12px; margin-bottom: 20px; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 24px; }
  .stat { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 14px; }
  .stat .num { font-size: 24px; font-weight: 700; color: var(--accent); }
  .stat .lbl { font-size: 12px; color: var(--muted); }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 16px; margin-bottom: 14px; }
  .card-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .card-head h3 { margin: 0 auto 0 0; font-size: 16px; }
  .subtitle { margin: 4px 0 10px; color: var(--muted); font-size: 14px; }
  .badge { font-size: 12px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border); }
  .badge.ok { border-color: var(--ok); color: var(--ok); }
  .badge.warn { border-color: var(--warn); color: var(--warn); }
  .badge.err { border-color: var(--err); color: var(--err); }
  .flow { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0 10px; }
  .pill { font-size: 12px; padding: 2px 8px; border-radius: 6px; border: 1px solid var(--border); color: var(--muted); }
  .pill.done { color: var(--ok); border-color: var(--ok); }
  .pill.active { color: var(--accent); border-color: var(--accent); font-weight: 600; }
  .bar-wrap { height: 8px; background: var(--border); border-radius: 999px; overflow: hidden; margin: 8px 0; }
  .bar { height: 100%; background: var(--accent); }
  .meta { font-size: 13px; color: var(--muted); }
  table { width: 100%; border-collapse: collapse; background: var(--card); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); font-size: 14px; }
  .alert { border: 1px solid var(--warn); border-radius: 10px; padding: 14px; margin-bottom: 20px; }
  .muted { color: var(--muted); }
  code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>${escapeHtml(title)}</h1>
    <span class="muted">lang=${escapeHtml(snap.language)} &middot; mode=${escapeHtml(snap.defaultMode)} &middot; guard=${escapeHtml(snap.guardMode)} &middot; ${escapeHtml(snap.generatedAt)}</span>
  </header>
  <section class="stats">
    <div class="stat"><div class="num">${snap.activeChanges.length}</div><div class="lbl">${escapeHtml(lang === 'zh-CN' ? '活跃变更' : 'Active Changes')}</div></div>
    <div class="stat"><div class="num">${snap.livingSpecs.length}</div><div class="lbl">${escapeHtml(lang === 'zh-CN' ? '主规范域' : 'Living Specs')}</div></div>
    <div class="stat"><div class="num">${snap.totalRequirements} / ${snap.totalScenarios}</div><div class="lbl">${escapeHtml(lang === 'zh-CN' ? '需求 / 场景数' : 'Requirements / Scenarios')}</div></div>
    <div class="stat"><div class="num">${snap.archivedCount}</div><div class="lbl">${escapeHtml(lang === 'zh-CN' ? '已归档变更' : 'Archived Changes')}</div></div>
  </section>
  ${alertSection}
  <section>
    <h2>${escapeHtml(lang === 'zh-CN' ? '进行中的变更' : 'Active Changes')}</h2>
    ${changeCards}
  </section>
  <section>
    <h2>${escapeHtml(lang === 'zh-CN' ? '主规范库（Living Specs）' : 'Living Specs Library')}</h2>
    <table>
      <thead><tr><th>Capability</th><th>Requirements</th><th>Scenarios</th></tr></thead>
      <tbody>${specRows}</tbody>
    </table>
  </section>
</div>
</body>
</html>
`;
}

export function runViewCommand(options: ViewCommandOptions): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const snap = buildWorkspaceViewSnapshot(projectRoot);

  if (options.json) {
    console.log(JSON.stringify(snap, null, 2));
    return;
  }

  if (options.html) {
    const outPath =
      typeof options.html === 'string' && options.html.trim()
        ? path.resolve(projectRoot, options.html.trim())
        : path.join(getSpecRuleRoot(projectRoot), '.view.html');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, renderViewHtml(snap, lang), 'utf8');
    console.log(
      ansi.green(
        `✔ ${t(lang, 'viewHtmlWritten')}: ${toPosixPath(path.relative(projectRoot, outPath))}`
      )
    );
    return;
  }

  // Terminal Dashboard
  console.log(`\n${ansi.bold(ansi.cyan(t(lang, 'viewTitle')))}`);
  console.log(
    ansi.dim(
      `  lang=${snap.language} | mode=${snap.defaultMode} | guard=${snap.guardMode} | specs=${snap.livingSpecs.length} (${snap.totalRequirements} req / ${snap.totalScenarios} scen) | active=${snap.activeChanges.length} | archived=${snap.archivedCount}\n`
    )
  );

  if (snap.conflicts.length > 0) {
    console.log(ansi.yellow(`  ! Cross-change conflicts (${snap.conflicts.length}):`));
    for (const c of snap.conflicts) {
      console.log(
        ansi.yellow(
          `    - ${c.capability}::${c.requirement} (${c.changeIds.join(' vs ')})`
        )
      );
    }
    console.log('');
  }

  if (snap.competingFiles.length > 0) {
    console.log(
      ansi.yellow(
        `  ! Competing plan/change files: ${snap.competingFiles.slice(0, 5).join(', ')}\n`
      )
    );
  }

  console.log(ansi.bold(t(lang, 'activeChangesTitle')));
  if (snap.activeChanges.length === 0) {
    console.log(ansi.dim(`  ${t(lang, 'noActiveChanges')}`));
  } else {
    for (const { summary } of snap.activeChanges) {
      const bar = renderProgressBar(summary.tasks.completed, summary.tasks.total);
      const evColor =
        summary.evidenceStatus === 'valid'
          ? ansi.green(summary.evidenceStatus)
          : summary.evidenceStatus === 'failed'
            ? ansi.red(summary.evidenceStatus)
            : ansi.yellow(summary.evidenceStatus);
      const revColor = summary.reviewPassed ? ansi.green('pass') : ansi.yellow('pending');
      console.log(
        `  - ${ansi.bold(ansi.cyan(summary.id))} [${summary.mode}] ${ansi.magenta(summary.phase.padEnd(7))} ${bar}  verify:${evColor}  review:${revColor}`
      );
    }
  }

  console.log(`\n${ansi.bold(t(lang, 'livingSpecsTitle'))}`);
  if (snap.livingSpecs.length === 0) {
    console.log(ansi.dim(`  ${t(lang, 'noLivingSpecs')}`));
  } else {
    for (const spec of snap.livingSpecs) {
      console.log(
        `  - ${ansi.cyan(spec.capability.padEnd(20))} ${spec.requirementCount} req(s), ${spec.scenarioCount} scenario(s)`
      );
    }
  }
  console.log('');
}
