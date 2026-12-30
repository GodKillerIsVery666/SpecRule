import path from 'node:path';
import type { WorkflowMode } from '../types.js';
import { ansi } from '../core/ansi.js';
import { createChange, getChangeSummary } from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { isSpecRuleError } from '../core/errors.js';
import { toPosixPath, resolveCommandProjectRoot } from '../core/paths.js';
import { buildPhaseBrief } from '../core/phase-brief.js';
import { renderFlowBanner } from '../core/protocol.js';
import { renderTopInvariantsBanner } from '../core/spec-index.js';
import { renderWorkingAgreementsBanner } from '../core/working-agreements.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface NewCommandOptions {
  title?: string;
  mode?: string;
  capability?: string;
  noTasks?: boolean;
  touch?: string | string[];
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export function runNewCommand(changeId: string, options: NewCommandOptions): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    if (options.json) {
      console.log(
        JSON.stringify(
          { error: { code: 'NOT_INITIALIZED', message: t(lang, 'notInitialized') } },
          null,
          2
        )
      );
    } else {
      console.error(ansi.red(t(lang, 'notInitialized')));
    }
    process.exitCode = 1;
    return;
  }

  const mode: WorkflowMode =
    options.mode === 'quick' || options.mode === 'full'
      ? options.mode
      : config.defaultMode;

  try {
    const rawTouches = Array.isArray(options.touch)
      ? options.touch
      : options.touch
        ? [options.touch]
        : [];
    const flattenedTouches = Array.from(
      new Set(
        rawTouches
          .flatMap((entry) => entry.split(','))
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
    const touchGlobs = flattenedTouches.length > 0 ? flattenedTouches : undefined;
    const result = createChange(projectRoot, {
      id: changeId,
      title: options.title,
      mode,
      capability: options.capability,
      noTasks: Boolean(options.noTasks),
      touchGlobs,
      lang
    });

    const relCreatedFiles = result.createdFiles.map((f) =>
      toPosixPath(path.relative(projectRoot, f))
    );
    if (options.json) {
      let topInvariants: string[] = [];
      let workingAgreements: string[] = [];
      try {
        topInvariants = renderTopInvariantsBanner(projectRoot, [], lang, 6);
        workingAgreements = renderWorkingAgreementsBanner(projectRoot, lang, 6);
      } catch {}
      console.log(
        JSON.stringify(
          {
            changeId: result.changeId,
            mode,
            createdFiles: relCreatedFiles,
            topInvariants,
            ...(workingAgreements.length > 0 ? { workingAgreements } : {})
          },
          null,
          2
        )
      );
      return;
    }

    console.log(
      ansi.green(
        `✔ ${t(lang, 'changeCreated')}: ${ansi.bold(result.changeId)} (${mode})`
      )
    );
    for (const file of relCreatedFiles) {
      console.log(`  - ${file}`);
    }
    try {
      const waLines = renderWorkingAgreementsBanner(projectRoot, lang, 6);
      if (waLines.length > 0) {
        console.log('');
        for (const l of waLines) {
          console.log(ansi.yellow(l));
        }
      }
      const invLines = renderTopInvariantsBanner(projectRoot, [], lang, 6);
      if (invLines.length > 0) {
        console.log('');
        for (const l of invLines) {
          console.log(ansi.cyan(l));
        }
      }
      if (mode === 'quick') {
        console.log(
          ansi.dim(
            lang === 'zh-CN'
              ? `\n极速闭环（无需打开 SKILL 文件、免 --red）：① 填 spec.md（目标 + [S1] + [S2] 负向/非法边界 + 非占位 Invariant） ② 写带 [S1]/[S2] 标签的测试并实现 ③ 一步收尾：\`specrule finish ${result.changeId}\``
              : `\nQuick flow (skip SKILL files, no --red needed): 1) fill spec.md (Goal + [S1] + [S2] negative/boundary + concrete Invariant) 2) write [S1]/[S2]-tagged tests & implement 3) close in 1 step: \`specrule finish ${result.changeId}\``
          )
        );
      }
      const card = buildPhaseBrief(projectRoot, result.changeId, lang);
      console.log(`\n${card.renderedText}`);
      if (config.workflow.autoPromptFlow) {
        const summary = card.summary ?? getChangeSummary(projectRoot, result.changeId);
        console.log(`\n${renderFlowBanner(summary, lang)}\n`);
      } else {
        console.log('');
      }
    } catch {
      // Best-effort Phase Card & Flow Banner echo
    }
  } catch (err) {
    const code = isSpecRuleError(err) ? err.code : 'NEW_ERROR';
    const message = err instanceof Error ? err.message : String(err);
    if (options.json) {
      console.log(JSON.stringify({ error: { code, message } }, null, 2));
    } else {
      console.error(ansi.red(message));
    }
    process.exitCode = 1;
  }
}
