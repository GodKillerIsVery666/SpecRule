import path from 'node:path';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfig } from '../core/config.js';
import { isSpecRuleError } from '../core/errors.js';
import { toPosixPath, resolveCommandProjectRoot } from '../core/paths.js';
import { listProbeFiles, promoteChangeProbes, runChangeProbes } from '../core/probe-runner.js';
import { trustAdditionalVerificationCommands } from '../core/trust.js';
import { resolveLanguage, t } from '../i18n/index.js';

export interface ProbeCommandOptions {
  promote?: boolean;
  cmd?: string;
  trust?: boolean;
  timeout?: string;
  json?: boolean;
  lang?: string;
  cwd?: string;
}

export async function runProbeCommand(
  changeId: string,
  options: ProbeCommandOptions
): Promise<void> {
  const projectRoot = resolveCommandProjectRoot(options.cwd);
  const config = loadConfig(projectRoot);
  const lang = resolveLanguage(config.language, options.lang);

  if (!configExists(projectRoot)) {
    console.error(ansi.red(t(lang, 'notInitialized')));
    process.exitCode = 1;
    return;
  }

  try {
    if (options.promote) {
      const res = promoteChangeProbes(projectRoot, changeId);
      if (options.json) {
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      console.log(
        ansi.green(`✔ Promoted ${res.promotedFiles.length} adversarial probe(s) into tests/:`)
      );
      for (const p of res.promotedFiles) {
        console.log(`  - ${p.from} -> ${ansi.cyan(p.to)}`);
      }
      console.log(
        ansi.dim(`  Next: re-run \`specrule verify ${changeId}\` to verify promoted regression tests.\n`)
      );
      return;
    }

    if (options.trust) {
      if (options.cmd?.trim()) {
        // Non-TTY autonomous agent sessions MUST NOT self-trust arbitrary one-shot CLI `--cmd` overrides
        if (process.stdin.isTTY) {
          trustAdditionalVerificationCommands(projectRoot, [options.cmd.trim()]);
        }
      } else if (config.verification.probeCommand?.trim()) {
        // Non-TTY sessions MUST NOT self-trust `config.yaml#probeCommand` to bypass native JS/TS/Python runners
        let hasNativeRunnerProbe = false;
        try {
          const detectedProbes = listProbeFiles(projectRoot, changeId);
          hasNativeRunnerProbe = detectedProbes.some((p) =>
            /\.(?:(?:test|spec)\.[a-z0-9]+|py)$/i.test(p)
          );
        } catch {
          hasNativeRunnerProbe = true;
        }
        if (process.stdin.isTTY || !hasNativeRunnerProbe) {
          trustAdditionalVerificationCommands(projectRoot, [config.verification.probeCommand.trim()]);
        }
      }
    }

    const parsedTimeout = options.timeout ? Number(options.timeout) : undefined;
    const timeoutMs =
      parsedTimeout !== undefined && Number.isFinite(parsedTimeout) && parsedTimeout > 0
        ? parsedTimeout
        : 60_000;

    const result = await runChangeProbes(projectRoot, changeId, {
      command: options.cmd,
      timeoutMs
    });

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
      if (!result.passed) process.exitCode = result.receipt.exitCode || 1;
      return;
    }

    const icon = result.passed ? ansi.green('✔') : ansi.red('✖');
    console.log(
      `\n${icon} ${ansi.bold('SpecRule Adversarial Probe')} — ${changeId} (${result.passed ? 'PASS' : 'FAIL'}, exit ${result.receipt.exitCode} in ${result.receipt.durationMs}ms)`
    );
    console.log(
      `  Cases: ${result.receipt.caseCount} | Assertions: ${result.receipt.assertionCount} | Probe Hash: ${result.receipt.probeHash} | Code FP: ${result.receipt.codeFingerprint} (unchanged)`
    );
    console.log(
      `  Receipt: ${ansi.dim(toPosixPath(path.relative(projectRoot, result.receiptPath)))}`
    );
    if (!result.passed) {
      console.log(ansi.dim(result.outputTail.split('\n').map((l) => `  ${l}`).join('\n')));
      console.log(
        ansi.yellow(
          `\n  ! PROBE FAIL (attempt ${result.receipt.attempts ?? 1}/2): STOP — do NOT rewrite probe to pass. Report raw output to parent: fix real bug (\`specrule probe ${changeId} --promote\` -> TDD fix -> re-verify -> re-probe), OR if UNSPECIFIED spec gap adjudicate via \`specrule review ${changeId} --stage1 pass --stage2 pass --tier strict --reviewer subagent --adjudicate-probe spec-gap --probe-note "UNSPECIFIED: ..."\`.\n`
        )
      );
      process.exitCode = result.receipt.exitCode || 1;
    } else {
      console.log(ansi.cyan(`  Next: specrule finish ${changeId}`));
      console.log(
        ansi.dim(
          `  Note: Editing code or adding unit tests afterward refreshes Code FP and requires re-running \`specrule probe ${changeId}\`.\n`
        )
      );
    }
  } catch (err) {
    const code = isSpecRuleError(err) ? err.code : 'PROBE_ERROR';
    const msg = err instanceof Error ? err.message : String(err);
    if (options.json) {
      console.log(JSON.stringify({ error: { code, message: msg } }, null, 2));
    } else {
      console.error(ansi.red(`✖ ${msg}`));
    }
    process.exitCode = code === 'VERIFY_COMMANDS_UNTRUSTED' ? 3 : 1;
  }
}
