import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { ansi } from '../../core/ansi.js';
import type { loadConfig } from '../../core/config.js';
import {
  isCommandSetTrusted,
  trustAdditionalVerificationCommands
} from '../../core/trust.js';
import { t, type resolveLanguage } from '../../i18n/index.js';
import { canPromptInteractive } from '../../core/interactive-tty.js';
import type { ChangeReviewRecord, ReviewTier } from '../../types.js';

export interface FinishCommandOptions {
  notes?: string;
  strict?: boolean;
  test?: string;
  lint?: string;
  build?: string;
  trust?: boolean;
  allowNoRed?: string;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export const REVIEW_TIER_RANK: Record<ReviewTier, number> = {
  light: 0,
  standard: 1,
  strict: 2
};

export function normalizeReviewNoteKey(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function mergeReviewNotesMonotonic(
  existingNotes: string | undefined,
  extraNotes: string | undefined
): string {
  const prev = (existingNotes ?? '').trim();
  const next = (extraNotes ?? '').trim();
  if (!next) return prev;
  if (!prev) return next;
  const prevParts = prev
    .split(/\s*\|\s*|\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const seen = new Set(prevParts.map(normalizeReviewNoteKey));
  const nextParts = next
    .split(/\s*\|\s*|\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const appended: string[] = [];
  for (const part of nextParts) {
    const key = normalizeReviewNoteKey(part);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    appended.push(part);
  }
  if (appended.length === 0) return prev;
  return `${prev} | ${appended.join(' | ')}`;
}

export function canReuseValidReview(
  review: ChangeReviewRecord | undefined,
  currentCodeFp: string,
  currentArtifactsFp: string,
  requiredTier: ReviewTier,
  requireSubagent: boolean
): review is ChangeReviewRecord {
  if (!review) return false;
  if (review.stage1 !== 'pass' || review.stage2 !== 'pass') return false;
  if (review.fingerprint !== currentCodeFp) return false;
  if (review.artifactsFingerprint !== currentArtifactsFp) return false;
  const rank = review.tier ? REVIEW_TIER_RANK[review.tier] : undefined;
  const reqRank = REVIEW_TIER_RANK[requiredTier];
  if (rank === undefined || reqRank === undefined || rank < reqRank) return false;
  if (!review.reviewer || !review.notes?.trim()) return false;
  if (requireSubagent && review.reviewer !== 'subagent') return false;
  if (Array.isArray(review.deferred) && review.deferred.length > 0 && !review.deferApproved) {
    return false;
  }
  return true;
}

/**
 * Enforces Hard Override Lock and Unified Trust Gate for `specrule finish`.
 * Returns `true` when verification commands are authorized to execute; otherwise
 * prints diagnostics, sets `process.exitCode`, and returns `false`.
 */
export async function authorizeFinishCommands(
  projectRoot: string,
  changeId: string,
  config: ReturnType<typeof loadConfig>,
  lang: ReturnType<typeof resolveLanguage>,
  options: FinishCommandOptions
): Promise<boolean> {
  // Hard Override Lock (runs BEFORE Trust Gate): forbid empty/blank overrides or replacing configured repo commands via CLI
  const normCmd = (c?: string): string => (c ?? '').trim().replace(/\s+/g, ' ');
  const overrideViolations: string[] = [];
  if (options.test !== undefined) {
    if (!options.test.trim()) {
      overrideViolations.push(`--test cannot be empty or whitespace`);
    } else if (
      config.verification.testCommand?.trim() &&
      normCmd(options.test) !== normCmd(config.verification.testCommand)
    ) {
      overrideViolations.push(`--test cannot override configured verification.testCommand`);
    }
  }
  if (options.lint !== undefined) {
    if (!options.lint.trim()) {
      overrideViolations.push(`--lint cannot be empty or whitespace`);
    } else if (
      config.verification.lintCommand?.trim() &&
      normCmd(options.lint) !== normCmd(config.verification.lintCommand)
    ) {
      overrideViolations.push(`--lint cannot override configured verification.lintCommand`);
    }
  }
  if (options.build !== undefined) {
    if (!options.build.trim()) {
      overrideViolations.push(`--build cannot be empty or whitespace`);
    } else if (
      config.verification.buildCommand?.trim() &&
      normCmd(options.build) !== normCmd(config.verification.buildCommand)
    ) {
      overrideViolations.push(`--build cannot override configured verification.buildCommand`);
    }
  }
  if (overrideViolations.length > 0) {
    const msg = `VERIFY_OVERRIDE_DENIED: ${overrideViolations.join('; ')}. Update specrule/config.yaml if the project verification command changed.`;
    if (options.json) {
      console.log(
        JSON.stringify(
          { finished: false, error: { code: 'VERIFY_OVERRIDE_DENIED', message: msg } },
          null,
          2
        )
      );
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
    return false;
  }

  // Unified Trust Gate for ALL verification commands about to execute (both configured and ad-hoc CLI overrides)
  const configCommands = [
    options.test ? '' : config.verification.testCommand ?? '',
    options.lint ? '' : config.verification.lintCommand ?? '',
    options.build ? '' : config.verification.buildCommand ?? ''
  ]
    .map((c) => c.trim())
    .filter(Boolean);
  const allCommandsToExecute = [
    options.test?.trim() || config.verification.testCommand?.trim() || '',
    options.lint?.trim() || config.verification.lintCommand?.trim() || '',
    options.build?.trim() || config.verification.buildCommand?.trim() || ''
  ].filter(Boolean);
  const commandsToTrust = [
    ...configCommands,
    // Never silently auto-trust config.yaml#probeCommand during non-dual-TTY `finish --trust`
    ...(canPromptInteractive({ json: options.json }) && config.verification.probeCommand?.trim()
      ? [config.verification.probeCommand.trim()]
      : [])
  ];

  if (options.trust) {
    if (commandsToTrust.length > 0) {
      try {
        trustAdditionalVerificationCommands(projectRoot, commandsToTrust);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (options.json) {
          console.log(
            JSON.stringify({ error: { code: 'TRUST_STORE_ERROR', message: errMsg } }, null, 2)
          );
        } else {
          console.error(ansi.red(`✖ ${errMsg}`));
        }
        process.exitCode = 3;
        return false;
      }
    }
  } else if (
    allCommandsToExecute.length > 0 &&
    !isCommandSetTrusted(projectRoot, allCommandsToExecute)
  ) {
    if (canPromptInteractive({ json: options.json })) {
      console.log(ansi.yellow(`\n! ${t(lang, 'verifyUntrustedTitle')}`));
      for (const cmd of allCommandsToExecute) {
        console.log(`    $ ${ansi.cyan(cmd)}`);
      }
      const rl = readline.createInterface({ input, output });
      try {
        const answer = (
          await rl.question(`\n${t(lang, 'verifyTrustPrompt')} [y/N]: `)
        )
          .trim()
          .toLowerCase();
        if (answer !== 'y' && answer !== 'yes') {
          console.error(ansi.red(t(lang, 'verifyTrustDeclined')));
          process.exitCode = 3;
          return false;
        }
        if (configCommands.length > 0) {
          trustAdditionalVerificationCommands(projectRoot, configCommands);
        }
      } catch (err) {
        console.error(ansi.red(err instanceof Error ? err.message : String(err)));
        process.exitCode = 3;
        return false;
      } finally {
        rl.close();
      }
    } else {
      const fixCmd = `specrule finish ${changeId} --trust`;
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              error: {
                code: 'VERIFY_COMMANDS_UNTRUSTED',
                message: t(lang, 'verifyUntrustedNonTty'),
                commands: allCommandsToExecute,
                fix: fixCmd
              }
            },
            null,
            2
          )
        );
      } else {
        console.error(
          ansi.red(`✖ [VERIFY_COMMANDS_UNTRUSTED] ${t(lang, 'verifyUntrustedNonTty')}`)
        );
        for (const cmd of allCommandsToExecute) {
          console.error(`    $ ${cmd}`);
        }
        console.error(ansi.yellow(`  Fix: ${fixCmd}`));
      }
      process.exitCode = 3;
      return false;
    }
  }

  return true;
}
