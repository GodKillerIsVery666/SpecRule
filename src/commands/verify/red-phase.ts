import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { ansi } from '../../core/ansi.js';
import type { loadConfig } from '../../core/config.js';
import { isSpecRuleError } from '../../core/errors.js';
import {
  diagnoseTrustedBaseRedSpecialization,
  findRegisteredSliceWorktreeMatchForRed,
  parseSafeTargetedRedCommand,
  recordRedReceipt,
  type RedSpecializationDiagnostic
} from '../../core/red-receipt.js';
import { isBareSourceOrTestFileToken } from '../../core/red-receipt/base-unwrap.js';
import {
  isCommandSetTrusted,
  trustAdditionalVerificationCommands
} from '../../core/trust.js';
import { t, type resolveLanguage } from '../../i18n/index.js';
import { canPromptInteractive } from '../../core/interactive-tty.js';
import {
  diagnoseRedUntrustedReason,
  formatSafeRedFixCommand,
  UNSAFE_FIX_SHELL_META_RE,
  type VerifyCommandOptions
} from './helpers.js';

export async function runVerifyRedPhase(
  projectRoot: string,
  changeId: string,
  config: ReturnType<typeof loadConfig>,
  lang: ReturnType<typeof resolveLanguage>,
  options: VerifyCommandOptions
): Promise<void> {
  // Check registered slice-worktree guard BEFORE trust gate so slice errors stay explicit
  try {
    const sliceMatch = findRegisteredSliceWorktreeMatchForRed(projectRoot, changeId);
    if (sliceMatch) {
      const msg = `RED_RECEIPT_INVALID: Cannot record TDD RED inside registered slice worktree "${sliceMatch.slice}" (${sliceMatch.branch}). Record 1 TDD RED receipt on the primary worktree branch BEFORE creating slice worktrees, then implement GREEN strictly inside each slice worktree.`;
      if (options.json) {
        console.log(JSON.stringify({ error: { code: 'RED_RECEIPT_INVALID', message: msg } }, null, 2));
      } else {
        console.error(ansi.red(`✖ ${msg}`));
      }
      process.exitCode = 1;
      return;
    }
  } catch (err) {
    const code = isSpecRuleError(err) ? err.code : 'RED_RECEIPT_INVALID';
    const msg = err instanceof Error ? err.message : String(err);
    if (options.json) {
      console.log(JSON.stringify({ error: { code, message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
    return;
  }

  // Unified trust gate for RED test command BEFORE spawning any child process
  if (options.test !== undefined && !options.test.trim()) {
    const msg = 'VERIFY_OVERRIDE_DENIED: --test cannot be empty or whitespace.';
    if (options.json) {
      console.log(JSON.stringify({ error: { code: 'VERIFY_OVERRIDE_DENIED', message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
    return;
  }
  const redRawCmd = (options.test ?? config.verification.testCommand ?? '').trim();
  const isCliRedOverride = Boolean(options.test?.trim());
  const configTestCmd = (config.verification.testCommand ?? '').trim();
  const configTestTrusted = Boolean(configTestCmd && isCommandSetTrusted(projectRoot, [configTestCmd]));
  let parsedSafeRed =
    isCliRedOverride && redRawCmd
      ? parseSafeTargetedRedCommand(projectRoot, redRawCmd)
      : null;
  let specializationDiag: RedSpecializationDiagnostic | null = null;
  if (!parsedSafeRed && isCliRedOverride && redRawCmd && configTestTrusted) {
    specializationDiag = diagnoseTrustedBaseRedSpecialization(projectRoot, redRawCmd, configTestCmd);
    if (specializationDiag.matched && specializationDiag.result) {
      parsedSafeRed = specializationDiag.result;
    }
  }
  // Hard ban: never allow `--trust` or misleading `Fix:` hints to execute a bare source/test file path as a shell command
  if (!parsedSafeRed && isCliRedOverride && redRawCmd && isBareSourceOrTestFileToken(redRawCmd)) {
    const fixCmd = formatSafeRedFixCommand(changeId, redRawCmd, true);
    const msg =
      lang === 'zh-CN'
        ? `RED_RECEIPT_INVALID: \`--test\` 需要传入可执行的定向测试命令（例如 \`npx vitest run <file>\`、\`pytest <file>\`、\`cargo test -p <pkg> --test <name>\`），不能直接执行裸源码/测试文件路径 ("${redRawCmd}")，即使传 \`--trust\` 也会被拦截。`
        : `RED_RECEIPT_INVALID: \`--test\` requires a runnable targeted test command (e.g. \`npx vitest run <file>\`, \`pytest <file>\`, \`cargo test -p <pkg> --test <name>\`), not a bare source/test file path ("${redRawCmd}"), even with \`--trust\`.`;
    if (options.json) {
      console.log(
        JSON.stringify(
          { error: { code: 'RED_RECEIPT_INVALID', message: msg, fix: fixCmd } },
          null,
          2
        )
      );
    } else {
      console.error(ansi.red(`✖ ${msg}`));
      console.error(ansi.yellow(`  Fix: ${fixCmd}`));
    }
    process.exitCode = 1;
    return;
  }
  if (redRawCmd) {
    const alreadyTrusted = isCommandSetTrusted(projectRoot, [redRawCmd]);
    const safeScopedRed = Boolean(parsedSafeRed);
    if (!alreadyTrusted && !safeScopedRed) {
      if (options.trust) {
        // Persist ONLY repository-configured commands to trust store; ad-hoc CLI overrides are one-shot
        if (!isCliRedOverride) {
          try {
            trustAdditionalVerificationCommands(projectRoot, [redRawCmd]);
          } catch (err) {
            console.error(ansi.red(err instanceof Error ? err.message : String(err)));
            process.exitCode = 3;
            return;
          }
        }
      } else if (canPromptInteractive({ json: options.json })) {
        console.log(ansi.yellow(`\n! ${t(lang, 'verifyUntrustedTitle')}`));
        console.log(`    $ ${ansi.cyan(redRawCmd)}`);
        const rl = readline.createInterface({ input, output });
        try {
          const answer = (await rl.question(`\n${t(lang, 'verifyTrustPrompt')} [y/N]: `))
            .trim()
            .toLowerCase();
          if (answer !== 'y' && answer !== 'yes') {
            console.error(ansi.red(t(lang, 'verifyTrustDeclined')));
            process.exitCode = 3;
            return;
          }
          if (!isCliRedOverride) {
            trustAdditionalVerificationCommands(projectRoot, [redRawCmd]);
          }
        } catch (err) {
          console.error(ansi.red(err instanceof Error ? err.message : String(err)));
          process.exitCode = 3;
          return;
        } finally {
          rl.close();
        }
      } else {
        const reason = diagnoseRedUntrustedReason(
          projectRoot,
          redRawCmd,
          configTestCmd,
          isCliRedOverride,
          configTestTrusted
        );
        const fixCmd = formatSafeRedFixCommand(changeId, redRawCmd, isCliRedOverride);
        const detailMsg =
          reason === 'external_node_modules_symlink'
            ? lang === 'zh-CN'
              ? `配置命令已受信任，但检测到 node_modules / node_modules/vitest 为指向仓库外的 symlink/junction，安全守卫已拦截自动特化。请单次显式传 --trust 执行，或直接运行 \`specrule verify ${changeId} --red\` 使用配置命令。`
              : `Configured testCommand is trusted, but node_modules / node_modules/vitest is an external symlink/junction outside repository boundary so automatic --test specialization was blocked. Pass one-shot --trust or run \`specrule verify ${changeId} --red\`.`
            : reason === 'cli_override_untrusted'
              ? lang === 'zh-CN'
                ? `配置命令已受信任，但本次 CLI \`--test\` 覆写命令不在免审自动特化白名单内。请单次显式传 --trust 执行（不会写入持久化信任库）。`
                : `Configured testCommand is trusted, but this ad-hoc CLI --test override is outside the safe auto-specialization allowlist. Pass one-shot --trust (never persisted to trust store).`
              : t(lang, 'verifyUntrustedNonTty');
        const specializationDetail =
          specializationDiag && !specializationDiag.matched
            ? { driverId: specializationDiag.driverId, reasonCode: specializationDiag.reasonCode, reason: specializationDiag.reason }
            : undefined;
        if (options.json) {
          console.log(JSON.stringify({ error: { code: 'VERIFY_COMMANDS_UNTRUSTED', reason, message: detailMsg, commands: [redRawCmd], fix: fixCmd, ...(specializationDetail ? { specializationDetail } : {}) } }, null, 2));
        } else {
          console.error(ansi.red(`✖ [VERIFY_COMMANDS_UNTRUSTED] ${detailMsg}`));
          if (specializationDetail?.reason) {
            console.error(ansi.dim(`  Detail: ${specializationDetail.driverId ? `[${specializationDetail.driverId}] ` : ''}${specializationDetail.reason}`));
          }
          console.error(`    $ ${UNSAFE_FIX_SHELL_META_RE.test(redRawCmd) ? '<redacted: disallowed shell or control characters>' : redRawCmd}`);
          console.error(ansi.yellow(`  Fix: ${fixCmd}`));
        }
        process.exitCode = 3;
        return;
      }
    }
  }

  try {
    const receipt = await recordRedReceipt(projectRoot, changeId, {
      testCommand: options.test,
      safeDirectExec: parsedSafeRed ?? undefined
    });
    if (options.json) {
      console.log(JSON.stringify(receipt, null, 2));
      return;
    }
    console.log(
      ansi.green(
        `\n✔ Recorded TDD RED receipt (${receipt.quality.toUpperCase()}) — ${changeId}`
      )
    );
    console.log(`  Reason: ${receipt.classificationReason}`);
    console.log(
      `  Test files snapshotted (${receipt.testFiles.length}): ${receipt.testFiles.map((f) => `${f.relPath}(${f.blocks.length} cases)`).join(', ')}`
    );
    console.log(
      `  Prod FP at RED: ${receipt.prodFingerprintAtRed} | Next: implement production code WITHOUT deleting/weakening RED tests, then run \`specrule verify ${changeId}\`.\n`
    );
    return;
  } catch (err) {
    const code = isSpecRuleError(err) ? err.code : 'RED_RECEIPT_INVALID';
    const msg = err instanceof Error ? err.message : String(err);
    if (options.json) {
      console.log(JSON.stringify({ error: { code, message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = 1;
    return;
  }
}
