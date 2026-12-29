import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import type { ResolvedLanguage } from '../types.js';
import { ansi } from '../core/ansi.js';
import { configExists, loadConfigSafe } from '../core/config.js';
import { isSpecRuleError } from '../core/errors.js';
import { canPromptInteractive } from '../core/interactive-tty.js';
import { getConfigPath, getSpecRuleRoot } from '../core/paths.js';
import {
  detectMultiModuleManualProbeAdvice,
  type MultiModuleCandidate,
  type MultiModuleKind
} from '../core/probe-runner/multimodule-advisor.js';
import { assertSafeProjectPath } from '../core/safe-path.js';
import { trustAdditionalVerificationCommands } from '../core/trust.js';
import {
  applyMultiModuleProbeToConfigYaml,
  inspectMultiModuleProbeConfigState,
  type MultiModuleProbeConfigState
} from './doctor-probe-setup-yaml.js';

export {
  applyMultiModuleProbeToConfigYaml,
  inspectMultiModuleProbeConfigState,
  type MultiModuleProbeConfigState
};

export type ProbeSetupPromptFn = (question: string) => Promise<string>;

export interface ProbeSetupOptions {
  module?: string;
  json?: boolean;
  yes?: boolean;
  lang?: ResolvedLanguage;
  /** Deterministic interactive prompt seam for unit tests without spawning a PTY. */
  promptFn?: ProbeSetupPromptFn;
  /** Deterministic interactive TTY flag paired with `promptFn` in unit tests (still respects `--json` and `--yes`). */
  interactive?: boolean;
  /** Isolated trust store path seam for hermetic tests. */
  trustStorePath?: string;
  /** Invoked inside interactive `specrule init` (preserves existing probe config silently). */
  fromInit?: boolean;
}

export interface ProbeSetupResult {
  ok: boolean;
  detected: boolean;
  kind: MultiModuleKind | null;
  sourceFile: string | null;
  candidates: MultiModuleCandidate[];
  selected: MultiModuleCandidate | null;
  configured: boolean;
  trusted: boolean;
  cancelled: boolean;
  alreadyConfigured: boolean;
  errorCode?: string;
  message: string;
}

export interface DoctorProbeSetupCliOptions {
  fix?: boolean;
  setupProbe?: boolean;
  module?: string;
  json?: boolean;
  lang?: ResolvedLanguage;
}

function makeBaseResult(
  partial: Partial<ProbeSetupResult> & Pick<ProbeSetupResult, 'ok' | 'message'>
): ProbeSetupResult {
  return {
    detected: false,
    kind: null,
    sourceFile: null,
    candidates: [],
    selected: null,
    configured: false,
    trusted: false,
    cancelled: false,
    alreadyConfigured: false,
    ...partial
  };
}

async function askSafe(
  ask: ProbeSetupPromptFn,
  question: string
): Promise<{ ok: true; answer: string } | { ok: false }> {
  try {
    const answer = await ask(question);
    return { ok: true, answer };
  } catch {
    return { ok: false };
  }
}

export async function runProbeSetupWizard(
  projectRoot: string,
  options: ProbeSetupOptions = {}
): Promise<ProbeSetupResult> {
  const lang = options.lang ?? 'en';
  const explicitModule = options.module !== undefined;

  try {
    assertSafeProjectPath(projectRoot, getSpecRuleRoot(projectRoot));
    assertSafeProjectPath(projectRoot, getConfigPath(projectRoot));
  } catch (err) {
    return makeBaseResult({
      ok: false,
      errorCode: isSpecRuleError(err) ? err.code : 'ADAPTER_SYMLINK_ESCAPE',
      message: err instanceof Error ? err.message : String(err)
    });
  }

  if (!configExists(projectRoot)) {
    return makeBaseResult({
      ok: false,
      errorCode: 'NOT_INITIALIZED',
      message: 'specrule/config.yaml is missing — run `specrule init` first.'
    });
  }

  const loaded = loadConfigSafe(projectRoot);
  if (loaded.parseError || loaded.configErrors.length > 0) {
    return makeBaseResult({
      ok: false,
      errorCode: 'INVALID_CONFIG',
      message: loaded.parseError
        ? `Invalid YAML syntax in specrule/config.yaml: ${loaded.parseError}`
        : `INVALID_CONFIG: ${loaded.configErrors.join('; ')}`
    });
  }

  const existingVer = loaded.config.verification;
  const cfgState = inspectMultiModuleProbeConfigState(existingVer);
  const alreadyConfigured = cfgState.state !== 'empty';

  const advice = detectMultiModuleManualProbeAdvice(projectRoot);
  if (!advice.detected || advice.candidates.length === 0) {
    if (explicitModule) {
      return makeBaseResult({
        ok: false,
        alreadyConfigured,
        errorCode: 'NO_MULTIMODULE_DETECTED',
        message: 'No multi-module or compiled manual-cmd project detected in this repository.'
      });
    }
    return makeBaseResult({
      ok: true,
      alreadyConfigured,
      message:
        lang === 'zh-CN'
          ? '未检测到多模块或需手动命令的编译型工程结构（原生零配置探针已适用）。'
          : 'No multi-module or compiled manual-cmd layout detected — native zero-config probes already apply.'
    });
  }

  const baseDetected = {
    detected: true,
    kind: advice.kind,
    sourceFile: advice.sourceFile,
    candidates: advice.candidates,
    alreadyConfigured
  };

  // Path A: Scriptable explicit `--module <label>` — strict exact match, NEVER auto-trusts
  if (explicitModule) {
    const requested = options.module ?? '';
    const match = requested
      ? advice.candidates.find((c) => c.label === requested)
      : undefined;
    if (!match) {
      const validLabels = advice.candidates.map((c) => c.label).join(', ');
      return makeBaseResult({
        ...baseDetected,
        ok: false,
        errorCode: 'INVALID_MODULE',
        message: `Unknown module "${requested}". Valid candidate(s): ${validLabels}`
      });
    }
    try {
      applyMultiModuleProbeToConfigYaml(projectRoot, match);
    } catch (err) {
      return makeBaseResult({
        ...baseDetected,
        ok: false,
        errorCode: isSpecRuleError(err) ? err.code : 'INVALID_CONFIG',
        message: err instanceof Error ? err.message : String(err)
      });
    }
    return makeBaseResult({
      ...baseDetected,
      ok: true,
      selected: match,
      configured: true,
      trusted: false,
      message:
        lang === 'zh-CN'
          ? `已写入多模块探针配置（${match.label}）：probeTargetDir="${match.probeTargetDir}"，probeCommand="${match.probeCommand}"。未自动授信，请稍后在交互终端执行 \`specrule probe <change-id> --trust\`。`
          : `Configured multi-module probe (${match.label}): probeTargetDir="${match.probeTargetDir}", probeCommand="${match.probeCommand}". Not auto-trusted — run \`specrule probe <change-id> --trust\` in an interactive terminal.`
    });
  }

  // Path B: Non-interactive / --json / --yes without `--module` — strictly read-only preview
  const isInteractive =
    options.interactive !== undefined
      ? Boolean(options.interactive && !options.json && !options.yes)
      : canPromptInteractive({ json: options.json, yes: options.yes });
  if (!isInteractive) {
    const validLabels = advice.candidates.map((c) => c.label).join(', ');
    return makeBaseResult({
      ...baseDetected,
      ok: true,
      configured: false,
      trusted: false,
      message:
        lang === 'zh-CN'
          ? `当前为非交互终端（未修改任何文件）。请运行 \`specrule doctor --setup-probe --module <label>\`（可选：${validLabels}）或在交互终端运行 \`specrule doctor --setup-probe\`。`
          : `Non-interactive terminal detected (no files modified). Run \`specrule doctor --setup-probe --module <label>\` (valid: ${validLabels}) or run \`specrule doctor --setup-probe\` in an interactive terminal.`
    });
  }

  // Path C: Interactive TTY menu with explicit cancel, overwrite guard, EOF/Ctrl+C safety, and [y/N] trust opt-in
  if (options.fromInit && alreadyConfigured) {
    return makeBaseResult({
      ...baseDetected,
      ok: true,
      cancelled: true,
      message:
        lang === 'zh-CN'
          ? '已保留现有多模块探针配置。'
          : 'Existing multi-module probe configuration preserved.'
    });
  }

  const rl = options.promptFn ? null : readline.createInterface({ input, output });
  const ask: ProbeSetupPromptFn = options.promptFn
    ? options.promptFn
    : (q: string) => rl!.question(q);

  try {
    if (!options.fromInit && alreadyConfigured) {
      console.log(
        ansi.yellow(
          lang === 'zh-CN'
            ? `\n! 当前已配置多模块探针：probeTargetDir="${existingVer.probeTargetDir ?? ''}", probeCommand="${existingVer.probeCommand ?? ''}"`
            : `\n! Existing multi-module probe config: probeTargetDir="${existingVer.probeTargetDir ?? ''}", probeCommand="${existingVer.probeCommand ?? ''}"`
        )
      );
      const overwriteReply = await askSafe(
        ask,
        lang === 'zh-CN'
          ? '是否覆盖现有探针配置？[y/N]: '
          : 'Overwrite existing multi-module probe config? [y/N]: '
      );
      if (!overwriteReply.ok) {
        return makeBaseResult({
          ...baseDetected,
          ok: true,
          cancelled: true,
          message:
            lang === 'zh-CN'
              ? '输入已中断，安全取消（保持既有探针配置不变）。'
              : 'Input interrupted — cancelled safely (existing probe configuration kept unchanged).'
        });
      }
      const overwriteAns = overwriteReply.answer.trim().toLowerCase();
      if (overwriteAns !== 'y' && overwriteAns !== 'yes') {
        return makeBaseResult({
          ...baseDetected,
          ok: true,
          cancelled: true,
          message:
            lang === 'zh-CN'
              ? '已取消：保持既有探针配置不变。'
              : 'Cancelled — existing probe configuration kept unchanged.'
        });
      }
    }

    console.log(
      `\n${ansi.bold(
        lang === 'zh-CN'
          ? `检测到多模块/编译型项目（${advice.kind}，来源 ${advice.sourceFile}）：`
          : `Detected multi-module / compiled layout (${advice.kind} via ${advice.sourceFile}):`
      )}`
    );
    advice.candidates.forEach((cand, idx) => {
      console.log(
        `  ${ansi.cyan(`${idx + 1})`)} ${ansi.bold(cand.label)}  ${ansi.dim(`dir=${cand.probeTargetDir} | cmd=${cand.probeCommand}`)}`
      );
    });
    console.log(
      `  ${ansi.dim(lang === 'zh-CN' ? '0) 跳过/取消（不写入任何文件）' : '0) Skip / cancel (no files modified)')}`
    );

    const choiceReply = await askSafe(
      ask,
      lang === 'zh-CN'
        ? `请选择要配置盲探针的模块 [1-${advice.candidates.length}，0/回车跳过]: `
        : `Select module for manual-cmd probes [1-${advice.candidates.length}, 0/Enter to skip]: `
    );
    if (!choiceReply.ok) {
      return makeBaseResult({
        ...baseDetected,
        ok: true,
        cancelled: true,
        message:
          lang === 'zh-CN'
            ? '输入已中断，安全取消（未修改任何文件）。'
            : 'Input interrupted — cancelled safely (no files modified).'
      });
    }

    const choiceRaw = choiceReply.answer.trim();
    if (!choiceRaw || choiceRaw === '0') {
      return makeBaseResult({
        ...baseDetected,
        ok: true,
        cancelled: true,
        message:
          lang === 'zh-CN'
            ? '已跳过多模块探针配置（未修改任何文件）。'
            : 'Skipped multi-module probe setup (no files modified).'
      });
    }

    if (!/^[1-9]\d*$/.test(choiceRaw)) {
      return makeBaseResult({
        ...baseDetected,
        ok: true,
        cancelled: true,
        message:
          lang === 'zh-CN'
            ? `输入 "${choiceRaw}" 无效，已安全取消（未修改任何文件）。`
            : `Invalid selection "${choiceRaw}" — cancelled safely (no files modified).`
      });
    }

    const idx = Number(choiceRaw);
    if (!Number.isInteger(idx) || idx < 1 || idx > advice.candidates.length) {
      return makeBaseResult({
        ...baseDetected,
        ok: true,
        cancelled: true,
        message:
          lang === 'zh-CN'
            ? `编号 ${choiceRaw} 超出范围（1-${advice.candidates.length}），已安全取消（未修改任何文件）。`
            : `Selection ${choiceRaw} is out of range (1-${advice.candidates.length}) — cancelled safely (no files modified).`
      });
    }

    const chosen = advice.candidates[idx - 1]!;
    try {
      applyMultiModuleProbeToConfigYaml(projectRoot, chosen);
    } catch (err) {
      return makeBaseResult({
        ...baseDetected,
        ok: false,
        errorCode: isSpecRuleError(err) ? err.code : 'INVALID_CONFIG',
        message: err instanceof Error ? err.message : String(err)
      });
    }

    console.log(
      ansi.yellow(
        lang === 'zh-CN'
          ? `\n! 已写入 specrule/config.yaml，以下探针命令尚未在本机授信：\n    $ ${chosen.probeCommand}`
          : `\n! Updated specrule/config.yaml. The following probe command is not yet trusted on this machine:\n    $ ${chosen.probeCommand}`
      )
    );
    const trustReply = await askSafe(
      ask,
      lang === 'zh-CN'
        ? '是否立即在本机信任该探针命令？[y/N]: '
        : 'Trust this probe command on this machine now? [y/N]: '
    );
    if (!trustReply.ok) {
      return makeBaseResult({
        ...baseDetected,
        ok: true,
        selected: chosen,
        configured: true,
        trusted: false,
        cancelled: true,
        message:
          lang === 'zh-CN'
            ? `已写入模块 "${chosen.label}" 的盲探针配置，但授信确认被中断（未授信；执行前请运行 \`specrule probe <change-id> --trust\`）。`
            : `Configured manual-cmd probe for "${chosen.label}", but trust confirmation was interrupted (not trusted; run \`specrule probe <change-id> --trust\` before probing).`
      });
    }

    const trustAns = trustReply.answer.trim().toLowerCase();
    let trusted = false;
    let trustError: string | null = null;
    if (trustAns === 'y' || trustAns === 'yes') {
      try {
        trustAdditionalVerificationCommands(
          projectRoot,
          [chosen.probeCommand],
          options.trustStorePath
        );
        trusted = true;
      } catch (err) {
        trusted = false;
        trustError = err instanceof Error ? err.message : String(err);
        console.warn(
          ansi.yellow(
            lang === 'zh-CN'
              ? `  ! 本机信任库写入失败（配置已保存，但尚未授信）：${trustError}`
              : `  ! Failed to update local trust store (config saved, command NOT trusted): ${trustError}`
          )
        );
      }
    }

    return makeBaseResult({
      ...baseDetected,
      ok: true,
      selected: chosen,
      configured: true,
      trusted,
      message: trusted
        ? lang === 'zh-CN'
          ? `已配置并本机信任模块 "${chosen.label}" 的盲探针命令。`
          : `Configured and locally trusted manual-cmd probe for "${chosen.label}".`
        : trustError
          ? lang === 'zh-CN'
            ? `已配置模块 "${chosen.label}" 的盲探针，但本机授信写入失败（${trustError}）；请稍后运行 \`specrule probe <change-id> --trust\`。`
            : `Configured manual-cmd probe for "${chosen.label}", but saving local trust failed (${trustError}); run \`specrule probe <change-id> --trust\` later.`
          : lang === 'zh-CN'
            ? `已配置模块 "${chosen.label}" 的盲探针（未授信；执行探针前请运行 \`specrule probe <change-id> --trust\`）。`
            : `Configured manual-cmd probe for "${chosen.label}" (not yet trusted; run \`specrule probe <change-id> --trust\` before probing).`
    });
  } finally {
    rl?.close();
  }
}

export async function runDoctorProbeSetupCommand(
  projectRoot: string,
  options: DoctorProbeSetupCliOptions
): Promise<void> {
  const lang = options.lang ?? 'en';

  const emitInvalidOption = (message: string) => {
    const payload = makeBaseResult({
      ok: false,
      errorCode: 'INVALID_OPTIONS',
      message
    });
    if (options.json) {
      console.log(JSON.stringify(payload, null, 2));
    } else {
      console.error(ansi.red(`✖ ${message}`));
    }
    process.exitCode = 1;
  };

  if (!options.setupProbe && options.module !== undefined) {
    emitInvalidOption('`--module <label>` requires `--setup-probe`.');
    return;
  }
  if (options.setupProbe && options.fix) {
    emitInvalidOption('`--setup-probe` cannot be combined with `--fix`; run them separately.');
    return;
  }

  const res = await runProbeSetupWizard(projectRoot, {
    module: options.module,
    json: options.json,
    lang
  });

  if (options.json) {
    console.log(JSON.stringify(res, null, 2));
    if (!res.ok) process.exitCode = 1;
    return;
  }

  if (!res.ok) {
    console.error(ansi.red(`\n✖ ${res.message}\n`));
    process.exitCode = 1;
    return;
  }

  if (res.configured && res.selected) {
    console.log(ansi.green(`\n✔ ${res.message}`));
    console.log(`  probeTargetDir: ${ansi.cyan(res.selected.probeTargetDir)}`);
    console.log(`  probeCommand  : ${ansi.cyan(res.selected.probeCommand)}`);
    if (!res.trusted) {
      console.log(
        ansi.dim(
          lang === 'zh-CN'
            ? '  下一步：在交互终端执行 `specrule probe <change-id> --trust` 完成本机授信。\n'
            : '  Next: run `specrule probe <change-id> --trust` in an interactive terminal to trust this command.\n'
        )
      );
    } else {
      console.log('');
    }
    return;
  }

  if (res.detected && !res.cancelled && res.candidates.length > 0) {
    console.log(`\n${ansi.bold(`Multi-module candidates (${res.kind} via ${res.sourceFile}):`)}`);
    res.candidates.forEach((cand, idx) => {
      console.log(
        `  ${idx + 1}) ${ansi.cyan(cand.label)} — dir: ${cand.probeTargetDir} | cmd: ${cand.probeCommand}`
      );
    });
  }
  console.log(`\n${res.cancelled ? ansi.yellow(`! ${res.message}`) : ansi.dim(res.message)}\n`);
}
