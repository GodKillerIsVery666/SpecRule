import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { ansi } from '../core/ansi.js';
import {
  archiveChange,
  findArchivedChangeDir,
  recordChangeReview
} from '../core/change-manager.js';
import { configExists, loadConfig } from '../core/config.js';
import { getChangeDir, toPosixPath } from '../core/paths.js';
import { renderArchivedFlowBanner } from '../core/protocol.js';
import { verifyRedReceiptAtGreen } from '../core/red-receipt.js';
import { computeReviewPlan, writeReviewBriefFile } from '../core/review-planner.js';
import {
  checkLivingContractIntegrity,
  findUncoveredSpecWarnings
} from '../core/spec-index.js';
import {
  computeDiffToTestAudit,
  scanScenarioTraceability
} from '../core/traceability.js';
import {
  isVerificationTrusted,
  trustVerificationCommands
} from '../core/trust.js';
import { readChangeMetadata } from '../core/validator.js';
import { verifyChange } from '../core/verifier.js';
import { resolveLanguage, t } from '../i18n/index.js';
import { runVerifyCommand } from './verify.js';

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

/**
 * Single-command compound closure (`specrule finish <change-id>`):
 * - `quick` mode: delegates directly to `verify --close` (auto-notes, 2-rule exit-2, exit-4 escalation);
 * - `full` mode (`light` or `standard`): runs `verify` + checks traceability / living contracts / RED conservation;
 *   when 0 blocking findings & non-strict, records `host` Stage1+Stage2 PASS (`SECOND_PASS: skipped (0 findings)`)
 *   and archives in ONE shot!
 * - `strict` or any blocking gap: stops cleanly at the first failure point, writes `.review-brief.md`,
 *   and prints the exact next command without ever bypassing security review.
 */
export async function runFinishCommand(
  changeId: string,
  options: FinishCommandOptions
): Promise<void> {
  const projectRoot = options.cwd ?? process.cwd();
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  const changeDir = getChangeDir(projectRoot, changeId);

  // Idempotent exit 0 if already archived
  if (!fs.existsSync(changeDir)) {
    const existingArchive = findArchivedChangeDir(projectRoot, changeId);
    if (existingArchive) {
      const relArch = toPosixPath(path.relative(projectRoot, existingArchive));
      if (options.json) {
        console.log(
          JSON.stringify(
            { changeId, alreadyArchived: true, finished: true, archiveDir: relArch },
            null,
            2
          )
        );
      } else {
        console.log(ansi.green(`✔ Change "${changeId}" is already archived -> ${relArch}`));
      }
      return;
    }
    const msg = `Change "${changeId}" not found.`;
    if (options.json) {
      console.log(JSON.stringify({ error: { code: 'CHANGE_NOT_FOUND', message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
    return;
  }

  const meta = readChangeMetadata(changeDir, changeId);
  if (meta.mode === 'quick') {
    await runVerifyCommand(changeId, {
      strict: options.strict,
      test: options.test,
      lint: options.lint,
      build: options.build,
      trust: options.trust,
      close: true,
      notes: options.notes,
      json: options.json,
      lang: options.lang,
      cwd: options.cwd
    });
    return;
  }

  // Trust gate identical to verify
  const configCommands = [
    options.test ? '' : config.verification.testCommand ?? '',
    options.lint ? '' : config.verification.lintCommand ?? '',
    options.build ? '' : config.verification.buildCommand ?? ''
  ]
    .map((c) => c.trim())
    .filter(Boolean);

  if (configCommands.length > 0) {
    if (options.trust) {
      trustVerificationCommands(projectRoot, configCommands);
    } else if (!isVerificationTrusted(projectRoot, configCommands)) {
      if (process.stdin.isTTY && !options.json) {
        const rl = readline.createInterface({ input, output });
        try {
          const answer = (
            await rl.question(`\n${t(lang, 'verifyTrustPrompt')} [y/N]: `)
          )
            .trim()
            .toLowerCase();
          if (answer !== 'y' && answer !== 'yes') {
            process.exitCode = 3;
            return;
          }
          trustVerificationCommands(projectRoot, configCommands);
        } finally {
          rl.close();
        }
      } else {
        const msg = `Untrusted verification commands. Re-run with \`specrule finish ${changeId} --trust\`.`;
        if (options.json) {
          console.log(
            JSON.stringify({ error: { code: 'VERIFY_COMMANDS_UNTRUSTED', message: msg } }, null, 2)
          );
        } else {
          console.error(ansi.red(`✖ [VERIFY_COMMANDS_UNTRUSTED] ${msg}`));
        }
        process.exitCode = 3;
        return;
      }
    }
  }

  try {
    const result = await verifyChange(projectRoot, changeId, {
      strict: Boolean(options.strict),
      testCommand: options.test,
      lintCommand: options.lint,
      buildCommand: options.build,
      writeEvidence: true
    });

    if (!result.allPassed) {
      if (options.json) {
        console.log(JSON.stringify({ ...result, finished: false }, null, 2));
      } else {
        console.error(ansi.red(`\n✖ Verification failed for "${changeId}". Fix failing checks and re-run \`specrule finish ${changeId}\`.`));
        for (const issue of result.validation.issues.filter((i) => i.severity === 'error')) {
          console.error(ansi.red(`  - [ERROR] ${issue.code}: ${issue.message}`));
        }
        for (const c of result.commands.filter((x) => !x.passed)) {
          console.error(ansi.red(`  - ${c.label} (${c.command}): exit ${c.exitCode}`));
          console.error(ansi.dim(c.outputTail.split('\n').slice(-10).map((l) => `    ${l}`).join('\n')));
        }
      }
      process.exitCode = 1;
      return;
    }

    const plan = computeReviewPlan(projectRoot, changeId);
    const diffAudit = computeDiffToTestAudit(projectRoot);
    const traceability = scanScenarioTraceability(projectRoot, changeId);
    const redCheck = verifyRedReceiptAtGreen(projectRoot, changeId);
    const contractIntegrity = checkLivingContractIntegrity(projectRoot, plan.productionFiles);
    const uncoveredSpecWarnings = findUncoveredSpecWarnings(
      projectRoot,
      changeId,
      plan.productionFiles
    );

    const briefExtraLines: string[] = [
      ...diffAudit.summaryLines,
      `TDD RED Receipt: ${redCheck.valid ? `VALID (${redCheck.quality})` : redCheck.present ? `WARNING (${redCheck.reason})` : 'not recorded'}`,
      ...(traceability.explicitIds.length > 0
        ? [
            `Scenario Traceability: ${traceability.explicitIds.length - traceability.unmappedIds.length - traceability.skippedIds.length}/${traceability.explicitIds.length} mapped${traceability.unmappedIds.length > 0 ? ` | UNMAPPED: ${traceability.unmappedIds.join(', ')}` : ''}${traceability.skippedIds.length > 0 ? ` | SKIPPED: ${traceability.skippedIds.join(', ')}` : ''}`
          ]
        : []),
      ...contractIntegrity.matchedInvariants.slice(0, 6).map((inv) => `Invariant: ${inv}`)
    ];
    const { briefPath } = writeReviewBriefFile(projectRoot, changeId, {
      extraContextLines: briefExtraLines
    });
    const relBrief = toPosixPath(path.relative(projectRoot, briefPath));

    // Hard stop #1: Contract test shrink
    if (!contractIntegrity.ok) {
      const detail = contractIntegrity.violations.map((v) => v.message).join(' | ');
      if (options.json) {
        console.log(
          JSON.stringify(
            { ...result, finished: false, error: { code: 'CONTRACT_TEST_SHRINK', message: detail } },
            null,
            2
          )
        );
      } else {
        console.error(ansi.red(`\n✖ [CONTRACT_TEST_SHRINK] ${detail}\n`));
      }
      process.exitCode = 1;
      return;
    }

    // Hard stop #2: Unmapped explicit scenarios
    const missingIds = [...traceability.unmappedIds, ...traceability.skippedIds];
    if (traceability.explicitIds.length > 0 && missingIds.length > 0) {
      const msg = `Unmapped/skipped spec scenario(s): ${missingIds.join(', ')}. Tag tests with [Sn] or @spec Sn and re-run \`specrule finish ${changeId}\`.`;
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ...result,
              finished: false,
              error: { code: 'SCENARIO_TRACE_INCOMPLETE', message: msg, missingIds },
              reviewBriefPath: relBrief
            },
            null,
            2
          )
        );
      } else {
        console.error(ansi.yellow(`\n✖ [SCENARIO_TRACE_INCOMPLETE] ${msg}\n`));
      }
      process.exitCode = 2;
      return;
    }

    // Hard stop #3: STRICT tier NEVER auto-archives without blind subagent `specrule probe <id>` receipt
    if (plan.computedTier === 'strict') {
      const latestMeta = readChangeMetadata(changeDir, changeId);
      const probeReady =
        Boolean(latestMeta.probe) &&
        latestMeta.probe?.codeFingerprint === result.fingerprint &&
        latestMeta.probe.exitCode === 0 &&
        latestMeta.probe.caseCount >= 2 &&
        latestMeta.probe.assertionCount >= 2;

      if (!probeReady) {
        const nextCmd = `1) Dispatch 1 blind subagent on ${relBrief} to write 1 probe file (<=4 cases, <=12 expect, <=150 lines) & run \`specrule probe ${changeId}\`  2) \`specrule review ${changeId} --stage1 pass --stage2 pass --tier strict --reviewer subagent --notes "<summary>"\`  3) \`specrule archive ${changeId}\``;
        if (options.json) {
          console.log(
            JSON.stringify(
              {
                ...result,
                finished: false,
                strictProbeRequired: true,
                reviewBriefPath: relBrief,
                plan,
                next: nextCmd
              },
              null,
              2
            )
          );
        } else {
          console.log(ansi.green(`\n✔ Verification PASSED — ${changeId} (Tier: STRICT)`));
          console.log(`  Review Brief: ${ansi.cyan(relBrief)}`);
          for (const l of diffAudit.summaryLines) console.log(`  ${ansi.dim(l)}`);
          console.error(
            ansi.yellow(
              `\n! [PROBE_EVIDENCE_REQUIRED] STRICT changes cannot auto-archive without a blind adversarial probe receipt.`
            )
          );
          console.log(`  ${ansi.cyan('Next')}: ${nextCmd}\n`);
        }
        process.exitCode = 2;
        return;
      }

      // Probe passed on current fingerprint -> complete strict review + archive cleanly!
      const notes =
        options.notes?.trim() ||
        `Verified STRICT change (${plan.productionFiles.length} prod file(s), probe ${latestMeta.probe!.caseCount} cases / ${latestMeta.probe!.assertionCount} assertions PASS).`;
      const rev = recordChangeReview(projectRoot, changeId, {
        stage1: 'pass',
        stage2: 'pass',
        tier: 'strict',
        reviewer: 'subagent',
        notes
      });
      const arch = archiveChange(projectRoot, changeId);
      const relArch = toPosixPath(path.relative(projectRoot, arch.archiveDir));
      if (options.json) {
        console.log(
          JSON.stringify(
            { ...result, finished: true, review: rev.review, archiveDir: relArch },
            null,
            2
          )
        );
      } else {
        console.log(ansi.green(`\n✔ Verified, STRICT-reviewed (probe verified), and archived "${changeId}" -> ${relArch}`));
        if (config.workflow.autoPromptFlow) {
          console.log(`\n${renderArchivedFlowBanner(changeId, 'full', lang, relArch)}\n`);
        }
      }
      return;
    }

    // Light / Standard with 0 blocking findings -> skip redundant SECOND-PASS, record host review + archive in ONE command!
    const autoNotes =
      options.notes?.trim() ||
      `SECOND_PASS: skipped (0 findings); verified ${plan.productionFiles.length} prod file(s), ${traceability.explicitIds.length} scenario(s) mapped, ${diffAudit.addedTestCases} test(s) added.`;

    const rev = recordChangeReview(projectRoot, changeId, {
      stage1: 'pass',
      stage2: 'pass',
      tier: plan.computedTier,
      reviewer: 'host',
      notes: autoNotes
    });
    const arch = archiveChange(projectRoot, changeId);
    const relArch = toPosixPath(path.relative(projectRoot, arch.archiveDir));

    if (options.json) {
      console.log(
        JSON.stringify(
          {
            ...result,
            finished: true,
            secondPassSkipped: true,
            review: rev.review,
            archiveDir: relArch,
            mergedCapabilities: arch.mergedCapabilities.map((m) => m.capability),
            warnings: [...uncoveredSpecWarnings, ...arch.warnings]
          },
          null,
          2
        )
      );
      return;
    }

    console.log(
      ansi.green(
        `\n✔ Verified, reviewed (${plan.computedTier.toUpperCase()} | SECOND_PASS: skipped (0 findings)), and archived "${changeId}" -> ${relArch}`
      )
    );
    for (const l of diffAudit.summaryLines) console.log(`  ${ansi.dim(l)}`);
    if (redCheck.present && !redCheck.valid) {
      console.warn(ansi.yellow(`  ! TDD RED Warning: ${redCheck.reason}`));
    }
    for (const w of [...uncoveredSpecWarnings, ...arch.warnings]) {
      console.warn(ansi.yellow(`  ! ${w}`));
    }
    if (config.workflow.autoPromptFlow) {
      console.log(`\n${renderArchivedFlowBanner(changeId, 'full', lang, relArch)}\n`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (options.json) {
      console.log(JSON.stringify({ error: { message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
  }
}
