import path from 'node:path';
import type { WorkflowMode } from '../types.js';
import { ansi } from '../core/ansi.js';
import { createChange, getChangeSummary } from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { toPosixPath } from '../core/paths.js';
import { buildPhaseBrief } from '../core/phase-brief.js';
import { renderFlowBanner } from '../core/protocol.js';
import { renderTopInvariantsBanner } from '../core/spec-index.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface NewCommandOptions {
  title?: string;
  mode?: string;
  capability?: string;
  lang?: string;
  cwd?: string;
}

export function runNewCommand(changeId: string, options: NewCommandOptions): void {
  const projectRoot = options.cwd ?? process.cwd();
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const mode: WorkflowMode =
    options.mode === 'quick' || options.mode === 'full'
      ? options.mode
      : config.defaultMode;

  try {
    const result = createChange(projectRoot, {
      id: changeId,
      title: options.title,
      mode,
      capability: options.capability,
      lang
    });

    console.log(
      ansi.green(
        `✔ ${t(lang, 'changeCreated')}: ${ansi.bold(result.changeId)} (${mode})`
      )
    );
    for (const file of result.createdFiles) {
      console.log(`  - ${toPosixPath(path.relative(projectRoot, file))}`);
    }
    try {
      const invLines = renderTopInvariantsBanner(projectRoot, [], lang, 6);
      if (invLines.length > 0) {
        console.log('');
        for (const l of invLines) {
          console.log(ansi.cyan(l));
        }
      }
      const card = buildPhaseBrief(projectRoot, result.changeId, lang);
      console.log(`\n${card.renderedText}`);
      if (config.workflow.autoPromptFlow) {
        const summary = getChangeSummary(projectRoot, result.changeId);
        console.log(`\n${renderFlowBanner(summary, lang)}\n`);
      } else {
        console.log('');
      }
    } catch {
      // Best-effort Phase Card & Flow Banner echo
    }
  } catch (err) {
    console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
