import { resolveCommandProjectRoot } from '../core/paths.js';
import { ansi } from '../core/ansi.js';
import { getChangeSummary, listActiveChangeIds } from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { renderFlowBanner } from '../core/protocol.js';
import { validateChange } from '../core/validator.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface StatusCommandOptions {
  banner?: boolean;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runStatusCommand(
  changeId: string | undefined,
  options: StatusCommandOptions
): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const targetIds = changeId ? [changeId] : listActiveChangeIds(projectRoot);

  if (targetIds.length === 0) {
    if (options.json) {
      console.log(JSON.stringify({ changes: [] }, null, 2));
    } else {
      console.log(ansi.dim(t(lang, 'noActiveChanges')));
    }
    return;
  }

  if (options.banner) {
    for (const id of targetIds) {
      try {
        const summary = getChangeSummary(projectRoot, id);
        console.log(renderFlowBanner(summary, lang));
      } catch (err) {
        console.error(ansi.red(err instanceof Error ? err.message : String(err)));
        process.exitCode = 1;
        return;
      }
    }
    return;
  }

  const reports = [];
  for (const id of targetIds) {
    try {
      const summary = getChangeSummary(projectRoot, id);
      const validation = validateChange(projectRoot, id);
      reports.push({ summary, validation });
    } catch (err) {
      console.error(ansi.red(err instanceof Error ? err.message : String(err)));
      process.exitCode = 1;
      return;
    }
  }

  if (options.json) {
    console.log(JSON.stringify({ changes: reports }, null, 2));
    return;
  }

  for (const { summary, validation } of reports) {
    const errors = validation.issues.filter((i) => i.severity === 'error').length;
    const warnings = validation.issues.filter((i) => i.severity === 'warning').length;
    const artifactMarks = [
      mark('proposal.md', summary.artifacts.proposal),
      mark('design.md', summary.artifacts.design),
      mark('tasks.md', summary.artifacts.tasks),
      mark('evidence.md', summary.artifacts.evidence),
      `specs(${summary.artifacts.deltaSpecs.length})`
    ].join('  ');

    const flowSteps = ['explore', 'propose', 'execute', 'verify', 'review', 'archive'];
    const currentIdx = flowSteps.indexOf(summary.phase);
    const flowBar = flowSteps
      .map((step, idx) => {
        const label = step.charAt(0).toUpperCase() + step.slice(1);
        if (idx < currentIdx) return ansi.green(`${label} ✔`);
        if (idx === currentIdx) return ansi.bold(ansi.magenta(`[${label}]`));
        return ansi.dim(label);
      })
      .join(ansi.dim(' → '));

    const evidenceDisplay =
      summary.evidenceStatus === 'valid'
        ? ansi.green('PASS (fresh)')
        : summary.evidenceStatus === 'stale'
          ? ansi.yellow('STALE (code modified after verify)')
          : summary.evidenceStatus === 'failed'
            ? ansi.red('FAIL (re-run verify)')
            : summary.evidenceStatus === 'unverified'
              ? ansi.yellow('UNVERIFIED (manual log without verify fingerprint)')
              : ansi.yellow('pending');

    const reviewDisplay = summary.reviewPassed
      ? summary.reviewDegraded
        ? ansi.yellow('PASS (degraded: single-context)')
        : ansi.green('PASS')
      : ansi.yellow('pending');

    console.log(`\n${ansi.bold(ansi.cyan(summary.id))} — ${summary.title}`);
    console.log(
      `  ${ansi.bold(t(lang, 'modeLabel'))}: ${summary.mode}   ${ansi.bold(t(lang, 'phaseLabel'))}: ${ansi.magenta(summary.phase)}`
    );
    console.log(`  ${ansi.bold(t(lang, 'flowLabel'))}: ${flowBar}`);
    console.log(`  ${ansi.bold(t(lang, 'artifactsLabel'))}: ${artifactMarks}`);
    console.log(
      `  ${ansi.bold(t(lang, 'tasksLabel'))}: ${summary.tasks.completed}/${summary.tasks.total}   ${ansi.bold(t(lang, 'evidenceLabel'))}: ${evidenceDisplay}   ${ansi.bold('Review')}: ${reviewDisplay}`
    );
    console.log(
      `  ${ansi.bold('Validation')}: ${errors === 0 ? ansi.green('PASS') : ansi.red(`${errors} error(s)`)} ${warnings > 0 ? ansi.yellow(`(${warnings} warning(s))`) : ''}`
    );
    console.log(
      `  ${ansi.bold(t(lang, 'nextActionLabel'))}: ${ansi.cyan(summary.recommendedNext)}`
    );
  }
  console.log('');
}

function mark(label: string, present: boolean): string {
  return present ? ansi.green(`✔ ${label}`) : ansi.dim(`○ ${label}`);
}
