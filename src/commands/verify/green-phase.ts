import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { ansi } from '../../core/ansi.js';
import { writeFileAtomically } from '../../core/atomic-fs.js';
import {
  findArchivedChangeDir,
  getChangeSummary,
  refreshReviewAfterImportantFix
} from '../../core/change-manager.js';
import { configExists, loadConfigSafe } from '../../core/config.js';
import { isSpecRuleError } from '../../core/errors.js';
import {
  CHANGE_META_FILE,
  getChangeDir,
  resolveCommandProjectRoot,
  toPosixPath
} from '../../core/paths.js';
import { detectProjectProbeLang, probeFileHint } from '../../core/probe-runner.js';
import { renderArchivedFlowBanner, renderFlowBanner } from '../../core/protocol.js';
import { verifyRedReceiptAtGreen } from '../../core/red-receipt.js';
import { computeReviewPlan, writeReviewBriefFile } from '../../core/review-planner.js';
import {
  checkForbidGuardrails,
  checkLivingContractIntegrity,
  findUncoveredSpecWarnings,
  renderTopInvariantsBanner
} from '../../core/spec-index.js';
import { formatUncoveredSpecWarningsForCli } from '../../core/spec-index/context-and-integrity.js';
import {
  computeDiffToTestAudit,
  scanScenarioTraceability
} from '../../core/traceability.js';
import { readChangeMetadata } from '../../core/validator.js';
import { formatEvidenceEntry, verifyChange } from '../../core/verifier.js';
import { resolveLanguage, t } from '../../i18n/index.js';
import { runVerifyClosePhase } from './close-phase.js';
import { authorizeVerifyCommands } from './command-auth.js';
import { printVerifyHeaderAndGates, type VerifyCommandOptions } from './helpers.js';
import { runVerifyRedPhase } from './red-phase.js';

export async function runVerifyCommand(
  changeId: string,
  options: VerifyCommandOptions
): Promise<void> {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const { config, parseError, configErrors } = loadConfigSafe(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  if (parseError || configErrors.length > 0) {
    const msg = `INVALID_CONFIG: ${parseError ?? configErrors.join('; ')}`;
    if (options.json) {
      console.log(JSON.stringify({ error: { code: 'INVALID_CONFIG', message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
    return;
  }

  const changeDir = getChangeDir(projectRoot, changeId);

  // 0. TDD RED receipt mode (`specrule verify <id> --red`)
  if (options.red) {
    await runVerifyRedPhase(projectRoot, changeId, config, lang, options);
    return;
  }

  // Idempotency guard for `--close`: if already archived cleanly, exit 0 without error
  if (options.close && !fs.existsSync(changeDir)) {
    const existingArchive = findArchivedChangeDir(projectRoot, changeId);
    if (existingArchive) {
      const relArch = toPosixPath(path.relative(projectRoot, existingArchive));
      if (options.json) {
        console.log(
          JSON.stringify(
            { changeId, alreadyArchived: true, closed: true, archiveDir: relArch },
            null,
            2
          )
        );
      } else {
        console.log(ansi.green(`✔ Change "${changeId}" is already archived -> ${relArch}`));
        if (config.workflow.autoPromptFlow) {
          console.log(`\n${renderArchivedFlowBanner(changeId, 'quick', lang, relArch)}\n`);
        }
      }
      return;
    }
  }

  // Pre-flight validation for `--close`
  if (options.close) {
    if (options.refreshReview) {
      const msg = 'Cannot combine --close and --refresh-review in the same verify invocation.';
      if (options.json) {
        console.log(JSON.stringify({ error: { code: 'INVALID_OPTIONS', message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }
    if (!fs.existsSync(changeDir)) {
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
    if (meta.mode !== 'quick') {
      const msg = `Cannot use --close on full-mode change "${changeId}". Run \`specrule finish ${changeId}\` (or \`verify\` -> \`review\` -> \`archive\`).`;
      if (options.json) {
        console.log(JSON.stringify({ error: { code: 'CLOSE_QUICK_ONLY', message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }
  }

  // Pre-flight validation for `--refresh-review` (zero-side-effect hard rejections)
  if (options.refreshReview) {
    if (options.allowNoRed !== undefined) {
      const msg =
        'REVIEW_REFRESH_DENIED: Cannot combine --refresh-review with --allow-no-red. Re-run full review instead.';
      if (options.json) {
        console.log(JSON.stringify({ error: { code: 'REVIEW_REFRESH_DENIED', message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }
    if (options.test !== undefined || options.lint !== undefined || options.build !== undefined) {
      const msg =
        'REVIEW_REFRESH_DENIED: Cannot combine --refresh-review with --test/--lint/--build command overrides. Re-run using the trusted repository verification commands.';
      if (options.json) {
        console.log(JSON.stringify({ error: { code: 'REVIEW_REFRESH_DENIED', message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }
    try {
      refreshReviewAfterImportantFix(projectRoot, changeId, '', { dryRun: true });
    } catch (err) {
      const code = isSpecRuleError(err) ? err.code : 'REVIEW_REFRESH_DENIED';
      const msg = err instanceof Error ? err.message : String(err);
      if (options.json) console.log(JSON.stringify({ error: { code, message: msg } }, null, 2));
      else console.error(ansi.red(`✖ ${msg}`));
      process.exitCode = 1;
      return;
    }
  }

  if (!(await authorizeVerifyCommands(projectRoot, changeId, config, lang, options))) {
    return;
  }

  // Pre-flight RED conservation gate: when a RED receipt exists and was tampered (and not waived),
  // hard-fail BEFORE running commands or writing `evidence.md` / `lastVerifiedFingerprint` (zero side effects).
  const preCleanAllowNoRed =
    options.allowNoRed !== undefined
      ? options.allowNoRed.replace(/[\x00-\x1f\x7f\u200b-\u200d\ufeff]/g, '').trim()
      : undefined;
  const preBlankWaiver = preCleanAllowNoRed !== undefined && !preCleanAllowNoRed;
  if (preBlankWaiver) {
    const msg =
      '`--allow-no-red` requires a non-empty audit reason (blank/whitespace reasons are rejected).';
    if (options.json) {
      console.log(
        JSON.stringify(
          { error: { code: 'RED_RECEIPT_REQUIRED', message: msg } },
          null,
          2
        )
      );
    } else {
      console.error(ansi.red(`\n✖ [RED_RECEIPT_REQUIRED] ${msg}\n`));
    }
    process.exitCode = 2;
    return;
  }
  const requireTddVerify = config.workflow.requireTdd !== false;
  let preRedTamperedOrInvalid = false;
  if (fs.existsSync(changeDir) && requireTddVerify && !options.refreshReview) {
    const preMeta = readChangeMetadata(changeDir, changeId);
    const existingPreWaiver = preMeta.redEvidence?.allowNoRedReason?.trim() || '';
    const hasPreWaiver = !preBlankWaiver && Boolean(preCleanAllowNoRed || existingPreWaiver);
    const preRedCheck = verifyRedReceiptAtGreen(projectRoot, changeId);
    if (preRedCheck.present && !preRedCheck.valid && !hasPreWaiver) {
      preRedTamperedOrInvalid = true;
      if (preRedCheck.tamperedFiles.length > 0) {
        const msg = `${preRedCheck.reason} Restore RED assertions or pass \`specrule verify ${changeId} --allow-no-red "<reason>"\` to waive explicitly.`;
        if (options.json) {
          console.log(
            JSON.stringify(
              {
                error: {
                  code: 'RED_RECEIPT_INVALID',
                  message: msg,
                  tamperedFiles: preRedCheck.tamperedFiles,
                  droppedBlocks: preRedCheck.droppedBlocks
                }
              },
              null,
              2
            )
          );
        } else {
          console.error(ansi.red(`\n✖ [RED_RECEIPT_INVALID] ${msg}\n`));
        }
        process.exitCode = 2;
        return;
      }
    }
  }

  try {
    const parseNonNegativeMs = (raw?: string): number | undefined => {
      if (raw === undefined || raw === '') return undefined;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };
    const parsedIdleTimeout = parseNonNegativeMs(options.idleTimeout);
    const parsedMaxTimeout = parseNonNegativeMs(options.maxTimeout);
    const parsedLegacyTimeout = parseNonNegativeMs(options.timeout);

    const result = await verifyChange(projectRoot, changeId, {
      strict: Boolean(options.strict),
      testCommand: options.test,
      lintCommand: options.lint,
      buildCommand: options.build,
      idleTimeoutMs: parsedIdleTimeout,
      maxTimeoutMs: parsedMaxTimeout,
      timeoutMs: parsedLegacyTimeout,
      onHeartbeat: options.json
        ? undefined
        : (msg) => {
            console.error(ansi.yellow(msg));
          },
      writeEvidence:
        options.refreshReview || preRedTamperedOrInvalid ? false : options.write !== false,
      writeMeta: !options.refreshReview && !preRedTamperedOrInvalid
    });

    const resolveExitCode = (): number => {
      if (result.allPassed) return 0;
      if (result.commands.some((c) => c.hangReason === 'idle_timeout')) return 124;
      if (result.commands.some((c) => c.hangReason === 'max_timeout')) return 125;
      return 1;
    };

    if (!result.allPassed) {
      if (options.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
        console.error(ansi.red(`\n✖ ${t(lang, 'verifyFailed')}\n`));
      }
      process.exitCode = resolveExitCode();
      return;
    }

    // Deterministic SDD + TDD Quality X-Ray signals
    const metaForAudit = readChangeMetadata(changeDir, changeId);
    const plan = computeReviewPlan(projectRoot, changeId);
    const diffAudit = computeDiffToTestAudit(projectRoot, {
      changeId,
      baseSha: metaForAudit.baseSha,
      baseTree: metaForAudit.baseTree,
      mergedCommits: metaForAudit.mergedCommits
    });
    const traceability = scanScenarioTraceability(projectRoot, changeId);
    const redCheck = verifyRedReceiptAtGreen(projectRoot, changeId);
    const contractIntegrity = checkLivingContractIntegrity(projectRoot, plan.productionFiles, {
      changeId
    });
    const guardrailCheck = checkForbidGuardrails(projectRoot, plan.productionFiles, {
      changeId,
      baseSha: metaForAudit.baseSha,
      baseTree: metaForAudit.baseTree,
      mergedCommits: metaForAudit.mergedCommits
    });
    const uncoveredSpecWarnings = findUncoveredSpecWarnings(
      projectRoot,
      changeId,
      plan.productionFiles
    );
    const invariantBannerLines = renderTopInvariantsBanner(
      projectRoot,
      plan.productionFiles,
      lang,
      8
    );

    // Reject empty/whitespace/invisible-only explicit `--allow-no-red` reason
    const cleanAllowNoRed =
      options.allowNoRed !== undefined
        ? options.allowNoRed.replace(/[\x00-\x1f\x7f\u200b-\u200d\ufeff]/g, '').trim()
        : undefined;
    if (cleanAllowNoRed !== undefined && !cleanAllowNoRed) {
      const msg = '`--allow-no-red` requires a non-empty audit reason (blank/whitespace reasons are rejected).';
      if (options.json) {
        console.log(
          JSON.stringify(
            { ...result, error: { code: 'RED_RECEIPT_REQUIRED', message: msg } },
            null,
            2
          )
        );
      } else {
        printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
        console.error(ansi.red(`\n✖ [RED_RECEIPT_REQUIRED] ${msg}\n`));
      }
      process.exitCode = 2;
      return;
    }

    // Record explicit `--allow-no-red` waiver into metadata + evidence.md if provided
    if (cleanAllowNoRed) {
      const meta = readChangeMetadata(changeDir, changeId);
      const nowIso = new Date().toISOString();
      meta.updatedAt = nowIso;
      meta.redEvidence = {
        quality: 'weak',
        recordedAt: nowIso,
        prodFingerprintAtRed: 'WAIVED',
        testFiles: [],
        failedCount: 0,
        allowNoRedReason: cleanAllowNoRed
      };
      writeFileAtomically(
        path.join(changeDir, CHANGE_META_FILE),
        YAML.stringify(meta, { indent: 2 })
      );
    }

    // Hard Gate: Existing RED receipt MUST stay valid at GREEN (unless explicitly waived via --allow-no-red,
    // or running --refresh-review which delegates to refreshReviewAfterImportantFix for unified REVIEW_REFRESH_DENIED reporting)
    const activeWaiver =
      cleanAllowNoRed ||
      (options.allowNoRed === undefined &&
        Boolean(metaForAudit.redEvidence?.allowNoRedReason?.trim()));
    if (
      requireTddVerify &&
      !options.refreshReview &&
      redCheck.present &&
      !redCheck.valid &&
      !activeWaiver
    ) {
      const msg = `${redCheck.reason} Restore RED assertions or pass \`specrule verify ${changeId} --allow-no-red "<reason>"\` to waive explicitly.`;
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ...result,
              error: {
                code: 'RED_RECEIPT_INVALID',
                message: msg,
                tamperedFiles: redCheck.tamperedFiles,
                droppedBlocks: redCheck.droppedBlocks
              }
            },
            null,
            2
          )
        );
      } else {
        printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
        console.error(ansi.red(`\n✖ [RED_RECEIPT_INVALID] ${msg}\n`));
      }
      process.exitCode = 2;
      return;
    }

    // Hard Gate: Living-spec bound contract tests MUST NOT be deleted or shrunk
    if (!contractIntegrity.ok) {
      const detail = contractIntegrity.violations.map((v) => v.message).join(' | ');
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ...result,
              error: { code: 'CONTRACT_TEST_SHRINK', message: detail, violations: contractIntegrity.violations }
            },
            null,
            2
          )
        );
      } else {
        printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
        console.error(ansi.red('\n✖ [CONTRACT_TEST_SHRINK] Living-spec contract test protection failed:'));
        for (const v of contractIntegrity.violations) {
          console.error(ansi.red(`  - ${v.message}`));
        }
        console.error('');
      }
      process.exitCode = 1;
      return;
    }

    // Hard Gate: Read-only store & baseline living-spec `specrule-forbid` guardrails
    if (!guardrailCheck.ok) {
      const primaryCode = guardrailCheck.violations[0]?.code ?? 'GUARDRAIL_VIOLATION';
      const detail = guardrailCheck.violations.map((v) => v.message).join(' | ');
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              ...result,
              error: { code: primaryCode, message: detail, violations: guardrailCheck.violations }
            },
            null,
            2
          )
        );
      } else {
        printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
        console.error(ansi.red(`\n✖ [${primaryCode}] Read-only guardrail check failed:`));
        for (const v of guardrailCheck.violations) {
          console.error(ansi.red(`  - ${v.message}`));
        }
        console.error('');
      }
      process.exitCode = 1;
      return;
    }

    const isQuickMode = plan.mode === 'quick';
    // Build high-signal extra lines embedded into `.review-brief.md`
    const briefExtraLines: string[] = [
      ...diffAudit.summaryLines,
      `TDD RED Receipt: ${isQuickMode && !redCheck.present ? 'skipped (quick mode)' : redCheck.valid ? `VALID (${redCheck.quality})` : redCheck.present ? `WARNING (${redCheck.reason})` : 'not recorded'}`,
      ...(traceability.explicitIds.length > 0
        ? [
            `Scenario Traceability: ${traceability.explicitIds.length - traceability.unmappedIds.length - traceability.skippedIds.length}/${traceability.explicitIds.length} mapped${traceability.unmappedIds.length > 0 ? ` | UNMAPPED: ${traceability.unmappedIds.join(', ')}` : ''}${traceability.skippedIds.length > 0 ? ` | SKIPPED: ${traceability.skippedIds.join(', ')}` : ''}`
          ]
        : []),
      ...contractIntegrity.matchedInvariants.slice(0, 6).map((inv) => `Invariant: ${inv}`)
    ];

    // 1. `--close` single-command closure for `quick` + `light`
    if (options.close) {
      runVerifyClosePhase({
        projectRoot,
        changeId,
        changeDir,
        config,
        lang,
        options,
        result,
        plan,
        diffAudit,
        traceability,
        redCheck,
        uncoveredSpecWarnings,
        briefExtraLines
      });
      return;
    }

    // 2. `--refresh-review` bounded post-review IMPORTANT fix re-bind
    if (options.refreshReview) {
      try {
        const evidenceEntry =
          options.write !== false && result.commands.length > 0
            ? formatEvidenceEntry(
                result.timestamp,
                result.validation,
                result.commands,
                result.fingerprint,
                result.tasksSnapshot
              )
            : undefined;
        const refreshed = refreshReviewAfterImportantFix(
          projectRoot,
          changeId,
          result.fingerprint,
          {
            timestamp: result.timestamp,
            tasksSnapshot: result.tasksSnapshot,
            evidenceEntry
          }
        );
        if (options.json) {
          console.log(
            JSON.stringify(
              { ...result, refreshedReview: refreshed, uncoveredSpecWarnings },
              null,
              2
            )
          );
          return;
        }
        printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
        console.log(
          ansi.green(
            `\n✔ ${t(lang, 'verifyPassed')} & post-review fix refreshed (${refreshed.changedProdFiles.length} prod file(s), ${refreshed.changedProdLines} line(s), refresh ${refreshed.refreshCount}/1)`
          )
        );
        console.log(`  ${ansi.cyan('Next')}: specrule archive ${changeId}`);
        if (config.workflow.autoPromptFlow) {
          const summary = getChangeSummary(projectRoot, changeId);
          console.log(`\n${renderFlowBanner(summary, lang)}\n`);
        }
        return;
      } catch (err) {
        const code = isSpecRuleError(err) ? err.code : 'REVIEW_REFRESH_DENIED';
        const message = err instanceof Error ? err.message : String(err);
        if (options.json) {
          console.log(JSON.stringify({ ...result, error: { code, message } }, null, 2));
        } else {
          printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
          console.error(ansi.red(`\n✖ ${message}\n`));
        }
        process.exitCode = 1;
        return;
      }
    }

    // 3. Standard passing `verify`: auto-write `.review-brief.md` + emit tier, X-Ray, invariants & inline banner
    let relBrief: string | null = null;
    try {
      const { briefPath } = writeReviewBriefFile(projectRoot, changeId, {
        extraContextLines: briefExtraLines
      });
      relBrief = toPosixPath(path.relative(projectRoot, briefPath));
    } catch {
      // Non-fatal brief write
    }

    if (options.json) {
      console.log(
        JSON.stringify(
          {
            ...result,
            ...(relBrief ? { reviewBriefPath: relBrief } : {}),
            diffAudit,
            traceability,
            redCheck,
            ...(uncoveredSpecWarnings.length > 0 ? { uncoveredSpecWarnings } : {})
          },
          null,
          2
        )
      );
      return;
    }

    printVerifyHeaderAndGates(projectRoot, changeId, result, lang);
    console.log(ansi.green(`\n✔ ${t(lang, 'verifyPassed')}`));
    console.log(
      `  ${ansi.bold('Next Review Tier')}: ${ansi.magenta(plan.computedTier.toUpperCase())} (${plan.recommendedExecution}, budget <=${plan.outputBudgetLines} lines | ${plan.productionFiles.length} prod file(s), ${plan.changedProductionLines} line(s))`
    );
    if (relBrief) {
      console.log(`  ${ansi.bold('Review Brief')}: ${ansi.cyan(relBrief)} (pre-written; no --plan --brief needed)`);
    }
    // Diff-to-Test 3-line X-Ray
    for (const line of diffAudit.summaryLines) {
      console.log(`  ${ansi.dim(line)}`);
    }
    // TDD RED receipt & Scenario traceability signals
    if (redCheck.present) {
      const redColor = redCheck.valid ? ansi.green : ansi.yellow;
      console.log(`  ${redColor(`TDD RED Receipt: ${redCheck.reason}`)}`);
    } else if (plan.computedTier === 'strict' || plan.computedTier === 'standard') {
      console.log(
        ansi.yellow(
          `  ! TDD RED Receipt: not recorded yet (recommended: \`specrule verify ${changeId} --red --test "<targeted>"\` before coding).`
        )
      );
    }
    if (traceability.explicitIds.length > 0) {
      const mappedOk =
        traceability.explicitIds.length -
        traceability.unmappedIds.length -
        traceability.skippedIds.length;
      const traceColor =
        traceability.unmappedIds.length === 0 && traceability.skippedIds.length === 0
          ? ansi.green
          : ansi.yellow;
      console.log(
        `  ${traceColor(`Scenario Traceability: ${mappedOk}/${traceability.explicitIds.length} mapped`)}${traceability.unmappedIds.length > 0 ? ansi.yellow(` | UNMAPPED: ${traceability.unmappedIds.join(', ')}`) : ''}`
      );
    }
    if (plan.untrackedFiles.length > 0) {
      console.log(
        `  ${ansi.yellow('Untracked (MUST inspect)')}: ${plan.untrackedFiles.join(', ')}`
      );
    }
    for (const invLine of invariantBannerLines) {
      console.log(`  ${ansi.cyan(invLine)}`);
    }
    for (const warn of formatUncoveredSpecWarningsForCli(uncoveredSpecWarnings)) {
      console.warn(ansi.yellow(`  ! ${warn}`));
    }
    for (const warn of plan.quickScopeWarnings) {
      console.warn(ansi.yellow(`  ! ${warn}`));
    }
    const reviewerFlag = plan.computedTier === 'strict' ? 'subagent' : 'host';
    const probeHint = probeFileHint(detectProjectProbeLang(projectRoot), changeId);
    const nextReviewCmd =
      plan.mode === 'quick' && plan.computedTier === 'light'
        ? `specrule verify ${changeId} --close --notes "<verified boundaries>"`
        : plan.computedTier === 'strict'
          ? `1) blind subagent writes ${probeHint} & runs \`specrule probe ${changeId}\`  2) specrule review ${changeId} --stage1 pass --stage2 pass --tier strict --reviewer subagent --notes "<summary>"`
          : `specrule review ${changeId} --stage1 pass --stage2 pass --tier ${plan.computedTier} --reviewer ${reviewerFlag} --notes "<summary>"`;
    console.log(`  ${ansi.cyan('Next')}: ${nextReviewCmd}`);
    if (!config.verification.testCommand?.trim() && options.test?.trim()) {
      console.log(
        ansi.dim(
          `  Tip: Persist \`verification.testCommand: ${JSON.stringify(options.test.trim())}\` in specrule/config.yaml so future runs don't need \`--test\`.`
        )
      );
    }

    if (config.workflow.autoPromptFlow) {
      try {
        const summary = getChangeSummary(projectRoot, changeId);
        console.log(`\n${renderFlowBanner(summary, lang)}\n`);
      } catch {
        console.log('');
      }
    } else {
      console.log('');
    }
  } catch (err) {
    console.error(ansi.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
