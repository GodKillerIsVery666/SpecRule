import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SpecRuleConfig } from '../../types.js';
import { SpecRuleError } from '../errors.js';
import { toPosixPath } from '../paths.js';
import { resolveCargoWorkspaceMemberByDir, stripTomlComments } from '../red-receipt/cargo-workspace.js';
import { resolveSystemExecutableOutsideRepo } from '../red-receipt/driver-specializers.js';
import { isCommandSetTrusted } from '../trust.js';
import { parseShellSubcommands } from './jvm-cmd-inspect.js';
import {
  buildCompiledProbeRunnerHint,
  cleanupMountedArtifacts,
  computeMountedFileName,
  copyProbeExclusively,
  extractProbeDirDirective,
  hasRustPackageManifest,
  isProbeCommandCompatibleWithStack,
  resolveContainedProbeTargetDir,
  resolveTrustedProbeCommand
} from './mount-helpers.js';
import { assertProbeCommandNotReusingOrdinaryTestCmd } from './static-audit.js';
import type { ProbeRunnerPlan } from './types.js';

function isTestsDirName(name: string): boolean {
  return process.platform === 'win32' || process.platform === 'darwin'
    ? name.toLowerCase() === 'tests'
    : name === 'tests';
}

function resolveSafeCargoExecutable(projectRoot: string, canonicalRoot: string): string {
  const outsideBin = resolveSystemExecutableOutsideRepo('cargo', canonicalRoot);
  if (outsideBin) return outsideBin;
  // Fail closed if an in-repo cargo shim/binary could be hijacked via Windows cwd lookup
  for (const name of ['cargo', 'cargo.exe', 'cargo.bat', 'cargo.cmd']) {
    try {
      fs.lstatSync(path.join(projectRoot, name));
      throw new SpecRuleError(
        'PROBE_RUNNER_REQUIRED',
        'PROBE_RUNNER_REQUIRED: Refusing to execute repository-local cargo binary. Ensure system cargo is available on PATH.'
      );
    } catch (err) {
      if (err instanceof SpecRuleError) throw err;
    }
  }
  throw new SpecRuleError(
    'PROBE_RUNNER_REQUIRED',
    'PROBE_RUNNER_REQUIRED: System cargo executable was not found outside the repository on PATH. Install Rust/Cargo on PATH before running native Rust probes.'
  );
}

const SHELL_WRAPPERS = new Set(['sh', 'bash', 'zsh', 'cmd', 'powershell', 'pwsh']);
const CARGO_GLOBAL_VALUE_FLAGS = new Set([
  '--color',
  '--config',
  '-C',
  '-Z',
  '--explain',
  '--manifest-path',
  '--target-dir'
]);

interface CargoTestInvocation {
  allArgs: string[];
  subArgs: string[];
}

function unwrapCommandPrefixTokens(tokens: readonly string[]): string[] {
  let idx = 0;
  while (idx < tokens.length) {
    const rawTok = tokens[idx] ?? '';
    const exeBase = path.posix
      .basename(rawTok.replace(/\\/g, '/'))
      .replace(/\.(?:exe|cmd|bat|ps1|sh)$/i, '')
      .toLowerCase();
    const isStrippedEnvFlag =
      idx === 0 &&
      (/^-[uSCi]$/.test(rawTok) ||
        /^--(?:unset|chdir|split-string)(?:=|$)/.test(rawTok) ||
        rawTok === '--' ||
        /^[A-Za-z_][A-Za-z0-9_]*=/.test(rawTok));
    if (exeBase === 'env' || exeBase === 'cross-env' || isStrippedEnvFlag) {
      if (exeBase === 'env' || exeBase === 'cross-env') idx++;
      while (idx < tokens.length) {
        const tok = tokens[idx]!;
        if (tok === '--') {
          idx++;
          break;
        }
        if (/^-[uSC]$/.test(tok) && idx + 1 < tokens.length) {
          idx += 2;
          continue;
        }
        if (tok.startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
          idx++;
          continue;
        }
        break;
      }
      continue;
    }
    if (exeBase === 'rustup' && tokens[idx + 1] === 'run' && idx + 2 < tokens.length) {
      idx += 3;
      continue;
    }
    break;
  }
  return tokens.slice(idx);
}

function extractCargoTestInvocations(command: string, depth = 0): CargoTestInvocation[] {
  if (depth > 3) return [];
  const results: CargoTestInvocation[] = [];
  for (const rawTokens of parseShellSubcommands(command)) {
    const tokens = unwrapCommandPrefixTokens(rawTokens);
    if (tokens.length === 0) continue;
    const exeBase = path.posix
      .basename((tokens[0] ?? '').replace(/\\/g, '/'))
      .replace(/\.(?:exe|cmd|bat|ps1|sh)$/i, '')
      .toLowerCase();
    if (SHELL_WRAPPERS.has(exeBase)) {
      for (let i = 1; i < tokens.length; i++) {
        const flag = tokens[i]!.toLowerCase();
        if (flag === '-c' || flag === '-lc' || flag === '/c' || flag === '-command') {
          const inner = tokens.slice(i + 1).join(' ');
          if (inner) results.push(...extractCargoTestInvocations(inner, depth + 1));
          break;
        }
      }
      continue;
    }
    if (exeBase === 'cargo') {
      for (let i = 1; i < tokens.length; i++) {
        const tok = tokens[i]!;
        if (tok === '--') break;
        if (tok.startsWith('+')) continue;
        if (CARGO_GLOBAL_VALUE_FLAGS.has(tok)) {
          i++;
          continue;
        }
        if (tok.startsWith('-')) continue;
        if (tok === 'test' || tok === 't') {
          results.push({ allArgs: tokens.slice(1), subArgs: tokens.slice(i + 1) });
        }
        break;
      }
    }
  }
  return results;
}

export function isCargoTestCommand(command: string): boolean {
  return extractCargoTestInvocations(command).length > 0;
}

function hasCargoQuietFlag(command: string): boolean {
  const valueFlags = new Set([
    '-p', '--package', '-C', '-Z', '-F', '--features', '-j', '--jobs',
    '--color', '--config', '--explain', '--manifest-path', '--target-dir',
    '--target', '--profile', '--test', '--bin', '--example', '--exclude'
  ]);
  for (const inv of extractCargoTestInvocations(command)) {
    for (let i = 0; i < inv.allArgs.length; i++) {
      const tok = inv.allArgs[i]!;
      if (tok === '--') break;
      if (valueFlags.has(tok)) {
        i++;
        continue;
      }
      if (/^-[pCZFj].+/.test(tok)) continue;
      if (tok === '-q' || tok === '--quiet' || /^-[vfr]*q[vfr]*$/.test(tok)) {
        return true;
      }
    }
  }
  return false;
}

function extractCargoConfiguredPackages(command: string): {
  packages: string[];
  hasWorkspaceFlag: boolean;
} {
  const packages: string[] = [];
  let hasWorkspaceFlag = false;
  for (const inv of extractCargoTestInvocations(command)) {
    for (let i = 0; i < inv.subArgs.length; i++) {
      const tok = inv.subArgs[i]!;
      if (tok === '--') break;
      if (tok === '--workspace' || tok === '--all') {
        hasWorkspaceFlag = true;
        continue;
      }
      if ((tok === '-p' || tok === '--package') && i + 1 < inv.subArgs.length) {
        packages.push(inv.subArgs[++i]!);
        continue;
      }
      if (tok.startsWith('--package=')) {
        packages.push(tok.slice('--package='.length));
        continue;
      }
      if (tok.startsWith('-p=')) {
        packages.push(tok.slice(3));
        continue;
      }
      if (tok.startsWith('-p') && tok.length > 2) {
        packages.push(tok.slice(2));
      }
    }
  }
  return { packages, hasWorkspaceFlag };
}

function hasIncompatibleCargoTargetFilter(command: string, expectedPkg: string | null): boolean {
  const incompatibleFlags = new Set([
    '--lib', '--bins', '--bin', '--doc', '--examples', '--example', '--benches', '--bench', '--test'
  ]);
  for (const inv of extractCargoTestInvocations(command)) {
    for (let i = 0; i < inv.subArgs.length; i++) {
      const tok = inv.subArgs[i]!;
      if (tok === '--') break;
      if (
        incompatibleFlags.has(tok) ||
        /^--(?:bin|example|bench|test)=/.test(tok)
      ) {
        return true;
      }
      if (tok === '--exclude' && i + 1 < inv.subArgs.length) {
        const excluded = inv.subArgs[++i]!;
        if (!expectedPkg || excluded === expectedPkg) return true;
        continue;
      }
      if (tok.startsWith('--exclude=')) {
        const excluded = tok.slice('--exclude='.length);
        if (!expectedPkg || excluded === expectedPkg) return true;
      }
    }
  }
  return false;
}

function readRootCargoPackageName(projectRoot: string): string | null {
  try {
    const raw = stripTomlComments(fs.readFileSync(path.join(projectRoot, 'Cargo.toml'), 'utf8'));
    const pkgSec = raw.match(/(?:^|\n)[ \t]*\[package\][ \t]*(?:\n|$)([\s\S]*?)(?=\n[ \t]*\[|$)/);
    if (!pkgSec) return null;
    const nameMatch = pkgSec[1]!.match(/(?:^|\n)[ \t]*name[ \t]*=[ \t]*["']([^"'\n]+)["']/);
    return nameMatch?.[1]?.trim() ?? null;
  } catch {
    return null;
  }
}

/**
 * Verifies per-target Cargo output sections so another test binary (e.g. `smoke.rs` passing 1 test),
 * spoofed stdout prints, or an empty/ignored probe (`0 passed`) cannot mask an unexecuted probe.
 * Also supports separated `stderr` + `stdout` correlation when OS pipe buffering interleaves streams.
 */
export function verifyCargoProbeExecution(
  output: string,
  expectedStems: readonly string[],
  stderrOutput?: string,
  stdoutOutput?: string
): { ok: boolean; reason?: string } {
  const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '').replace(/\r\n?/g, '\n');
  const clean = stripAnsi(output);
  const cleanStderr = stderrOutput !== undefined ? stripAnsi(stderrOutput) : null;
  const cleanStdout = stdoutOutput !== undefined ? stripAnsi(stdoutOutput) : null;
  if (/^test result:\s*FAILED\./m.test(clean) || (cleanStdout !== null && /^test result:\s*FAILED\./m.test(cleanStdout))) {
    return {
      ok: false,
      reason: 'Cargo reported at least one FAILED test result.'
    };
  }

  const sections: Array<{ header: string; body: string }> = [];
  let current: { header: string; bodyLines: string[] } | null = null;
  for (const line of clean.split('\n')) {
    if (/^[ \t]*(?:Running(?:\s+unittests)?\s+|Doc-tests\s+)/.test(line)) {
      if (current) sections.push({ header: current.header, body: current.bodyLines.join('\n') });
      current = { header: line, bodyLines: [] };
    } else if (current) {
      current.bodyLines.push(line);
    }
  }
  if (current) sections.push({ header: current.header, body: current.bodyLines.join('\n') });

  // Pre-parse separated stderr Running targets & stdout libtest summary blocks for interleaving immunity
  const stderrTargets =
    cleanStderr !== null
      ? cleanStderr
          .split('\n')
          .filter((l) => /^[ \t]*(?:Running(?:\s+unittests)?\s+|Doc-tests\s+)/.test(l))
      : null;
  const stdoutBlocks: Array<{ running: number; passed: number; failed: number; isStdoutDocTest: boolean }> = [];
  if (cleanStdout !== null) {
    let pendingRunning: number | null = null;
    let pendingDocTest = false;
    for (const line of cleanStdout.split('\n')) {
      if (pendingRunning === null && /^[ \t]*Doc-tests\s+/.test(line)) {
        pendingDocTest = true;
        continue;
      }
      if (pendingRunning === null && /^[ \t]*Running(?:\s+unittests)?\s+/.test(line)) {
        pendingDocTest = false;
        continue;
      }
      const rm = line.match(/^running\s+(\d+)\s+tests?\b/);
      if (rm) {
        pendingRunning = Number.parseInt(rm[1]!, 10);
        continue;
      }
      const tm = line.match(
        /^test result:\s*ok\.\s*(\d+)\s+passed;\s*(\d+)\s+failed;\s*\d+\s+ignored;\s*\d+\s+measured;\s*\d+\s+filtered out\b/
      );
      if (tm && pendingRunning !== null) {
        stdoutBlocks.push({
          running: pendingRunning,
          passed: Number.parseInt(tm[1]!, 10),
          failed: Number.parseInt(tm[2]!, 10),
          isStdoutDocTest: pendingDocTest
        });
        pendingRunning = null;
        pendingDocTest = false;
      }
    }
  }

  for (const stem of expectedStems) {
    const escapedStem = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const headerRe = new RegExp(
      `^[ \\t]*Running\\s+"?(?:[^\\r\\n]*[/\\\\])?tests[/\\\\]${escapedStem}\\.rs"?\\s+\\(`
    );
    if (cleanStderr !== null && !new RegExp(headerRe.source, 'm').test(cleanStderr)) {
      return {
        ok: false,
        reason: `Cargo stderr did not report Running tests/${stem}.rs (possible stdout spoofing or cross-module probeCommand mismatch).`
      };
    }
    const matchingSections = sections.filter((sec) => headerRe.test(sec.header));
    const verifiedInline =
      matchingSections.length > 0 &&
      matchingSections.every((sec) => {
        if (/^test result:\s*FAILED\./m.test(sec.body)) return false;
        const runningMatch = sec.body.match(/^running\s+([1-9]\d*)\s+tests?\b/m);
        if (!runningMatch) return false;
        const resMatch = sec.body.match(
          /^test result:\s*ok\.\s*([1-9]\d*)\s+passed;\s*0\s+failed;\s*\d+\s+ignored;\s*\d+\s+measured;\s*\d+\s+filtered out\b/m
        );
        return Boolean(resMatch);
      });
    if (verifiedInline) continue;

    // Fallback when OS pipe buffering interleaved stderr/stdout: require strict 1:1 target-to-block alignment
    // (popping ONLY strictly trailing zero-test `Doc-tests` surplus blocks when stderr omits Doc-tests headers)
    const alignedStdoutBlocks = (() => {
      if (stderrTargets === null) return null;
      if (stderrTargets.length === stdoutBlocks.length) return stdoutBlocks;
      const stderrHasDocTests = stderrTargets.some((l) => /^[ \t]*Doc-tests\s+/.test(l));
      if (!stderrHasDocTests && stdoutBlocks.length > stderrTargets.length) {
        const aligned = [...stdoutBlocks];
        while (aligned.length > stderrTargets.length) {
          const tail = aligned[aligned.length - 1]!;
          if (tail.isStdoutDocTest && tail.running === 0 && tail.passed === 0 && tail.failed === 0) {
            aligned.pop();
          } else {
            break;
          }
        }
        if (aligned.length === stderrTargets.length) return aligned;
      }
      return null;
    })();
    const verifiedSeparated =
      stderrTargets !== null &&
      cleanStdout !== null &&
      stderrTargets.length > 0 &&
      alignedStdoutBlocks !== null &&
      (() => {
        const matchedIndices = stderrTargets
          .map((hdr, idx) => (headerRe.test(hdr) ? idx : -1))
          .filter((idx) => idx >= 0);
        return (
          matchedIndices.length > 0 &&
          matchedIndices.every((idx) => {
            const blk = alignedStdoutBlocks[idx]!;
            return blk.running >= 1 && blk.passed >= 1 && blk.failed === 0;
          })
        );
      })();
    if (!verifiedSeparated) {
      return {
        ok: false,
        reason: `Cargo did not execute mounted probe "${stem}.rs" with >=1 passing test (possible cross-module probeCommand mismatch or 0-test probe).`
      };
    }
  }

  return { ok: true };
}

/**
 * Plans isolated Rust (`.rs`) probe mounting and execution for either root `[package]` (`tests/`)
 * or verified Cargo `[workspace]` member `<member>/tests/` via `cargo test -p <pkg> --test <stem>`
 * (`shell: false`, never mutating `Cargo.toml`, cleaning mounted temp files in `finally`).
 */
export function planRustProbeRunner(
  projectRoot: string,
  changeId: string,
  rsProbes: string[],
  config: SpecRuleConfig,
  customCmd?: string
): ProbeRunnerPlan {
  const explicitCustomCmd = customCmd?.trim()
    ? resolveTrustedProbeCommand(projectRoot, changeId, config, customCmd)
    : null;
  if (explicitCustomCmd && isCargoTestCommand(explicitCustomCmd.command) && hasCargoQuietFlag(explicitCustomCmd.command)) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      'PROBE_INVALID: cargo test --cmd cannot use -q/--quiet because SpecRule requires Cargo Running/test result output to verify non-zero test execution. Remove -q/--quiet.'
    );
  }

  const cfgProbeRaw = config.verification.probeCommand?.trim() ?? '';
  const hasCompatibleCfgProbe = Boolean(
    !explicitCustomCmd && cfgProbeRaw && isProbeCommandCompatibleWithStack(cfgProbeRaw, 'rust')
  );
  const hasFallbackCmd = Boolean(explicitCustomCmd) || hasCompatibleCfgProbe;

  const canonicalRootForCargo = (() => {
    try {
      return fs.realpathSync.native(path.resolve(projectRoot));
    } catch {
      return path.resolve(projectRoot);
    }
  })();

  // Pre-flight probe mount targets WITHOUT creating directories or temp files before trust/runner validation
  let mountedInRootTests = true;
  let workspaceMemberPkg: string | null = null;
  let workspaceMemberConsistent = true;
  const resolvedSpecs: Array<{ rel: string; abs: string; raw: string; targetDirRel: string | null; targetDirAbs: string | null; needsCreateRootTests: boolean }> = [];

  for (const rel of rsProbes) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    const raw = fs.readFileSync(abs, 'utf8');
    const directive = extractProbeDirDirective(raw);
    let targetDirAbs: string | null = null;
    let targetDirRel: string | null = null;
    let isRootTests = false;
    let needsCreateRootTests = false;

    if (directive.present) {
      targetDirAbs = resolveContainedProbeTargetDir(projectRoot, directive.value, { allowCreate: false }).absDir;
      isRootTests = isTestsDirName(toPosixPath(path.relative(projectRoot, targetDirAbs)));
    } else if (config.verification.probeTargetDir?.trim()) {
      targetDirAbs = resolveContainedProbeTargetDir(projectRoot, config.verification.probeTargetDir.trim(), { allowCreate: false }).absDir;
      isRootTests = isTestsDirName(toPosixPath(path.relative(projectRoot, targetDirAbs)));
    } else if (hasRustPackageManifest(projectRoot)) {
      targetDirRel = 'tests';
      isRootTests = true;
      needsCreateRootTests = !fs.existsSync(path.join(projectRoot, 'tests'));
      if (!needsCreateRootTests) {
        targetDirAbs = resolveContainedProbeTargetDir(projectRoot, 'tests', { allowCreate: false }).absDir;
      }
    }

    if (!targetDirAbs && !needsCreateRootTests) {
      if (hasFallbackCmd) {
        mountedInRootTests = false;
        workspaceMemberConsistent = false;
        resolvedSpecs.push({ rel, abs, raw, targetDirRel: null, targetDirAbs: null, needsCreateRootTests: false });
        continue;
      }
      throw new SpecRuleError('PROBE_RUNNER_REQUIRED', buildCompiledProbeRunnerHint(changeId, rel, projectRoot));
    }

    if (!isRootTests && targetDirAbs) {
      mountedInRootTests = false;
      const memberInfo = isTestsDirName(path.basename(targetDirAbs))
        ? resolveCargoWorkspaceMemberByDir(projectRoot, canonicalRootForCargo, path.dirname(targetDirAbs))
        : null;
      if (memberInfo) {
        if (workspaceMemberPkg === null) workspaceMemberPkg = memberInfo.pkgName;
        else if (workspaceMemberPkg !== memberInfo.pkgName) workspaceMemberConsistent = false;
      } else {
        workspaceMemberConsistent = false;
        if (!hasFallbackCmd) {
          throw new SpecRuleError('PROBE_RUNNER_REQUIRED', buildCompiledProbeRunnerHint(changeId, rel, projectRoot));
        }
      }
    } else {
      workspaceMemberConsistent = false;
    }

    resolvedSpecs.push({ rel, abs, raw, targetDirRel, targetDirAbs, needsCreateRootTests });
  }

  const mountCount = resolvedSpecs.filter((s) => Boolean(s.targetDirAbs || s.needsCreateRootTests)).length;
  const canRunNative =
    mountCount > 0 && (mountedInRootTests || (workspaceMemberConsistent && Boolean(workspaceMemberPkg)));

  // Determine whether a trusted compatible `config.yaml` probeCommand should be preserved (e.g. same-crate `--features extra`)
  let selectedTrustedCfg: { command: string; runnerKind: 'configured' } | null = null;
  if (!explicitCustomCmd && hasCompatibleCfgProbe) {
    const isTrustedCfg = isCommandSetTrusted(projectRoot, [cfgProbeRaw]);
    if (!isTrustedCfg) {
      if (!canRunNative) {
        // Fails closed with VERIFY_COMMANDS_UNTRUSTED before any temp file or directory is written
        resolveTrustedProbeCommand(projectRoot, changeId, config);
      }
    } else if (isCargoTestCommand(cfgProbeRaw)) {
      const { packages, hasWorkspaceFlag } = extractCargoConfiguredPackages(cfgProbeRaw);
      const expectedPkg = mountedInRootTests ? readRootCargoPackageName(projectRoot) : workspaceMemberPkg;
      const pointsToDifferentCrate =
        canRunNative &&
        (hasWorkspaceFlag || packages.some((p) => !expectedPkg || p !== expectedPkg));
      const incompatibleFilter =
        canRunNative && hasIncompatibleCargoTargetFilter(cfgProbeRaw, expectedPkg);
      if (!pointsToDifferentCrate && !incompatibleFilter) {
        if (hasCargoQuietFlag(cfgProbeRaw)) {
          throw new SpecRuleError(
            'PROBE_INVALID',
            'PROBE_INVALID: cargo test probeCommand cannot use -q/--quiet because SpecRule requires Cargo Running/test result output to verify non-zero test execution. Remove -q/--quiet.'
          );
        }
        selectedTrustedCfg = { command: cfgProbeRaw, runnerKind: 'configured' };
      }
    } else if (!canRunNative) {
      selectedTrustedCfg = { command: cfgProbeRaw, runnerKind: 'configured' };
    }
  }

  if (!explicitCustomCmd && !canRunNative && !selectedTrustedCfg) {
    throw new SpecRuleError('PROBE_RUNNER_REQUIRED', buildCompiledProbeRunnerHint(changeId, rsProbes[0]!, projectRoot));
  }

  const tempFiles: string[] = [];
  const createdDirs: string[] = [];
  const stems: string[] = [];

  try {
    for (const spec of resolvedSpecs) {
      let targetDir = spec.targetDirAbs;
      if (!targetDir && spec.needsCreateRootTests && spec.targetDirRel) {
        const resolved = resolveContainedProbeTargetDir(projectRoot, spec.targetDirRel, { allowCreate: true });
        targetDir = resolved.absDir;
        createdDirs.push(...resolved.createdDirs);
      }
      if (!targetDir) continue;
      const randHex = crypto.randomBytes(3).toString('hex');
      const fileName = computeMountedFileName('.rs', spec.raw, randHex);
      const tmpAbs = copyProbeExclusively(projectRoot, spec.abs, targetDir, fileName);
      tempFiles.push(tmpAbs);
      stems.push(path.basename(fileName, '.rs'));
    }

    const activeOverride = explicitCustomCmd ?? selectedTrustedCfg;
    if (activeOverride) {
      assertProbeCommandNotReusingOrdinaryTestCmd(config, activeOverride.command, rsProbes, tempFiles.length, changeId);
      const expectCargo = tempFiles.length > 0 && isCargoTestCommand(activeOverride.command);
      return {
        command: activeOverride.command,
        runnerKind: activeOverride.runnerKind,
        tempFiles,
        createdDirs,
        ...(expectCargo ? { rustExpectedStems: stems } : {})
      };
    }

    const cargoBin = resolveSafeCargoExecutable(projectRoot, canonicalRootForCargo);
    const cargoArgs = mountedInRootTests
      ? ['test', ...stems.flatMap((s) => ['--test', s])]
      : ['test', '-p', workspaceMemberPkg!, ...stems.flatMap((s) => ['--test', s])];
    return {
      command: `cargo ${cargoArgs.join(' ')}`,
      runnerKind: 'native',
      argv: { bin: cargoBin, args: cargoArgs },
      tempFiles,
      createdDirs,
      rustExpectedStems: stems
    };
  } catch (err) {
    cleanupMountedArtifacts(tempFiles, createdDirs);
    throw err;
  }
}
