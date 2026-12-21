import path from 'node:path';
import { ansi } from '../core/ansi.js';
import { archiveChange } from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { isSpecRuleError } from '../core/errors.js';
import { getChangeDir, toPosixPath, resolveCommandProjectRoot } from '../core/paths.js';
import { renderArchivedFlowBanner } from '../core/protocol.js';
import { readChangeMetadata } from '../core/validator.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface ArchiveCommandOptions {
  dryRun?: boolean;
  skipSpecs?: boolean;
  force?: boolean;
  lang?: string;
  cwd?: string;
}

export function runArchiveCommand(
  changeId: string,
  options: ArchiveCommandOptions
): void {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  try {
    const changeDir = getChangeDir(projectRoot, changeId);
    const prevMode = readChangeMetadata(changeDir, changeId).mode;
    const result = archiveChange(projectRoot, changeId, {
      dryRun: Boolean(options.dryRun),
      skipSpecs: Boolean(options.skipSpecs),
      force: Boolean(options.force),
      enforceNonTtyStrictSeal: !process.stdin.isTTY
    });

    if (result.dryRun) {
      console.log(ansi.yellow(`ℹ ${t(lang, 'archiveDryRun')}`));
    }

    for (const w of result.warnings) {
      console.warn(ansi.yellow(`! ${w}`));
    }

    if (!result.skippedSpecs && result.mergedCapabilities.length > 0) {
      console.log(ansi.bold(t(lang, 'deltaSummaryLabel')));
      for (const cap of result.mergedCapabilities) {
        const s = cap.stats;
        const unchangedNote = s.unchanged ? `, =${s.unchanged} synced` : '';
        console.log(
          `  - ${ansi.cyan(cap.capability)}: +${s.added} added, ~${s.modified} modified, -${s.removed} removed, ⇄${s.renamed} renamed${unchangedNote}`
        );
        for (const w of cap.warnings) {
          console.warn(ansi.yellow(`    ! ${w}`));
        }
      }
    }

    const relArchive = toPosixPath(path.relative(projectRoot, result.archiveDir));
    if (result.skippedSpecs) {
      console.log(ansi.green(`✔ ${t(lang, 'archiveSkippedSpecs')} -> ${relArchive}`));
    } else {
      console.log(ansi.green(`✔ ${t(lang, 'archiveSuccess')} -> ${relArchive}`));
    }

    if (result.postArchiveValidation && !result.postArchiveValidation.valid) {
      console.error(ansi.red('✖ Post-archive `validate --all` detected living-spec errors:'));
      for (const errLine of result.postArchiveValidation.errors) {
        console.error(ansi.red(`  - ${errLine}`));
      }
      process.exitCode = 1;
    }

    if (!result.dryRun && config.workflow.autoPromptFlow) {
      console.log(`\n${renderArchivedFlowBanner(changeId, prevMode, lang, relArchive)}\n`);
    }
  } catch (err) {
    if (isSpecRuleError(err)) {
      switch (err.code) {
        case 'VALIDATION_BLOCKED':
          console.error(ansi.red(t(lang, 'archiveBlockedValidation')));
          if (err.details) console.error(err.details);
          break;
        case 'TASKS_INCOMPLETE':
          console.error(
            ansi.red(`${t(lang, 'archiveBlockedTasks')} (${err.details ?? ''})`)
          );
          break;
        case 'EVIDENCE_REQUIRED':
          console.error(ansi.red(t(lang, 'archiveBlockedEvidence')));
          break;
        case 'EVIDENCE_FAILED':
          console.error(ansi.red(t(lang, 'archiveBlockedEvidenceFailed')));
          break;
        case 'EVIDENCE_STALE':
          console.error(ansi.red(t(lang, 'archiveBlockedEvidenceStale')));
          break;
        case 'EVIDENCE_UNVERIFIED':
          console.error(ansi.red(t(lang, 'archiveBlockedEvidenceUnverified')));
          break;
        case 'REVIEW_REQUIRED':
          console.error(ansi.red(t(lang, 'archiveBlockedReview')));
          break;
        case 'REVIEW_STALE':
          console.error(ansi.red(t(lang, 'archiveBlockedReviewStale')));
          break;
        case 'CROSS_CHANGE_CONFLICT':
          console.error(ansi.red(t(lang, 'archiveBlockedConflict')));
          if (err.details) console.error(err.details);
          break;
        case 'COMPETING_PLANS_DETECTED':
          console.error(ansi.red(`${t(lang, 'archiveBlockedCompeting')}: ${err.details ?? ''}`));
          break;
        case 'CONTRACT_TEST_SHRINK':
          console.error(ansi.red('Archive blocked: bound living-spec contract test(s) were deleted or shrank below baseline:'));
          if (err.details) console.error(err.details);
          break;
        default:
          console.error(ansi.red(err.message));
      }
    } else {
      console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    }
    process.exitCode = 1;
  }
}
