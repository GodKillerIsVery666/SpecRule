import path from 'node:path';
import type { ReviewStageStatus } from '../types.js';
import { ansi } from '../core/ansi.js';
import { recordChangeReview } from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { toPosixPath } from '../core/paths.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface ReviewCommandOptions {
  stage1?: string;
  stage2?: string;
  notes?: string;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

function parseStageStatus(raw?: string): ReviewStageStatus | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'pass' || normalized === 'passed' || normalized === 'approved') {
    return 'pass';
  }
  if (normalized === 'fail' || normalized === 'failed' || normalized === 'rejected') {
    return 'fail';
  }
  throw new Error(`Invalid review stage value "${raw}". Use "pass" or "fail".`);
}

export function runReviewCommand(
  changeId: string,
  options: ReviewCommandOptions
): void {
  const projectRoot = options.cwd ?? process.cwd();
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  try {
    const stage1 = parseStageStatus(options.stage1);
    const stage2 = parseStageStatus(options.stage2);
    if (!stage1 && !stage2) {
      throw new Error(
        'Provide at least one review stage verdict: --stage1 <pass|fail> and/or --stage2 <pass|fail>.'
      );
    }

    const result = recordChangeReview(projectRoot, changeId, {
      stage1,
      stage2,
      notes: options.notes
    });

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    const s1 = result.review.stage1 ? result.review.stage1.toUpperCase() : 'PENDING';
    const s2 = result.review.stage2 ? result.review.stage2.toUpperCase() : 'PENDING';
    console.log(ansi.green(`✔ ${t(lang, 'reviewRecorded')} — ${changeId}`));
    console.log(`  Stage 1 (Spec Compliance): ${s1}`);
    console.log(`  Stage 2 (Code Quality):    ${s2}`);
    console.log(
      `  ${ansi.dim(`Fingerprint: ${result.review.fingerprint ?? 'n/a'} | Evidence: ${toPosixPath(path.relative(projectRoot, result.evidencePath))}`)}`
    );
  } catch (err) {
    console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
