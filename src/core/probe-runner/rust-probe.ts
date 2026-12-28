import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SpecRuleConfig } from '../../types.js';
import { SpecRuleError } from '../errors.js';
import { toPosixPath } from '../paths.js';
import { resolveCargoWorkspaceMemberByDir } from '../red-receipt/cargo-workspace.js';
import { resolveSystemExecutableOutsideRepo } from '../red-receipt/driver-specializers.js';
import {
  buildCompiledProbeRunnerHint,
  cleanupMountedArtifacts,
  computeMountedFileName,
  copyProbeExclusively,
  extractProbeDirDirective,
  hasRustPackageManifest,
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
  return 'cargo';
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
  const explicitOrCfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config, customCmd);
  const tempFiles: string[] = [];
  const createdDirs: string[] = [];
  const stems: string[] = [];
  let mountedInRootTests = true;
  let workspaceMemberPkg: string | null = null;
  let workspaceMemberConsistent = true;
  const canonicalRootForCargo = (() => {
    try {
      return fs.realpathSync.native(path.resolve(projectRoot));
    } catch {
      return path.resolve(projectRoot);
    }
  })();

  try {
    for (const rel of rsProbes) {
      const abs = path.join(projectRoot, ...rel.split('/'));
      const raw = fs.readFileSync(abs, 'utf8');
      const directive = extractProbeDirDirective(raw);
      let targetDir: string | null = null;
      let isRootTests = false;

      if (directive.present) {
        const resolved = resolveContainedProbeTargetDir(projectRoot, directive.value, {
          allowCreate: false
        });
        targetDir = resolved.absDir;
        isRootTests = isTestsDirName(toPosixPath(path.relative(projectRoot, targetDir)));
      } else if (config.verification.probeTargetDir?.trim()) {
        const resolved = resolveContainedProbeTargetDir(
          projectRoot,
          config.verification.probeTargetDir.trim(),
          { allowCreate: false }
        );
        targetDir = resolved.absDir;
        isRootTests = isTestsDirName(toPosixPath(path.relative(projectRoot, targetDir)));
      } else if (hasRustPackageManifest(projectRoot)) {
        const resolved = resolveContainedProbeTargetDir(projectRoot, 'tests', {
          allowCreate: true
        });
        targetDir = resolved.absDir;
        createdDirs.push(...resolved.createdDirs);
        isRootTests = true;
      }

      if (!targetDir) {
        if (explicitOrCfgCmd) {
          mountedInRootTests = false;
          workspaceMemberConsistent = false;
          continue;
        }
        throw new SpecRuleError('PROBE_RUNNER_REQUIRED', buildCompiledProbeRunnerHint(changeId, rel, projectRoot));
      }

      if (!isRootTests) {
        mountedInRootTests = false;
        const memberInfo = isTestsDirName(path.basename(targetDir))
          ? resolveCargoWorkspaceMemberByDir(projectRoot, canonicalRootForCargo, path.dirname(targetDir))
          : null;
        if (memberInfo) {
          if (workspaceMemberPkg === null) {
            workspaceMemberPkg = memberInfo.pkgName;
          } else if (workspaceMemberPkg !== memberInfo.pkgName) {
            workspaceMemberConsistent = false;
          }
        } else {
          workspaceMemberConsistent = false;
          if (!explicitOrCfgCmd) {
            throw new SpecRuleError('PROBE_RUNNER_REQUIRED', buildCompiledProbeRunnerHint(changeId, rel, projectRoot));
          }
        }
      } else {
        workspaceMemberConsistent = false;
      }

      const randHex = crypto.randomBytes(3).toString('hex');
      const fileName = computeMountedFileName('.rs', raw, randHex);
      const tmpAbs = copyProbeExclusively(projectRoot, abs, targetDir, fileName);
      tempFiles.push(tmpAbs);
      stems.push(path.basename(fileName, '.rs'));
    }
  } catch (err) {
    cleanupMountedArtifacts(tempFiles, createdDirs);
    throw err;
  }

  if (explicitOrCfgCmd) {
    assertProbeCommandNotReusingOrdinaryTestCmd(
      config,
      explicitOrCfgCmd.command,
      rsProbes,
      tempFiles.length
    );
    return {
      command: explicitOrCfgCmd.command,
      runnerKind: explicitOrCfgCmd.runnerKind,
      tempFiles,
      createdDirs
    };
  }
  if (stems.length > 0 && mountedInRootTests) {
    const cargoBin = resolveSafeCargoExecutable(projectRoot, canonicalRootForCargo);
    const cargoArgs = ['test', ...stems.flatMap((s) => ['--test', s])];
    return {
      command: `cargo ${cargoArgs.join(' ')}`,
      runnerKind: 'native',
      argv: { bin: cargoBin, args: cargoArgs },
      tempFiles,
      createdDirs
    };
  }
  if (stems.length > 0 && workspaceMemberConsistent && workspaceMemberPkg) {
    const cargoBin = resolveSafeCargoExecutable(projectRoot, canonicalRootForCargo);
    const cargoArgs = ['test', '-p', workspaceMemberPkg, ...stems.flatMap((s) => ['--test', s])];
    return {
      command: `cargo ${cargoArgs.join(' ')}`,
      runnerKind: 'native',
      argv: { bin: cargoBin, args: cargoArgs },
      tempFiles,
      createdDirs
    };
  }
  cleanupMountedArtifacts(tempFiles, createdDirs);
  throw new SpecRuleError('PROBE_RUNNER_REQUIRED', buildCompiledProbeRunnerHint(changeId, rsProbes[0]!, projectRoot));
}
