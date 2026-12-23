import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SpecRuleConfig } from '../../types.js';
import { SpecRuleError } from '../errors.js';
import { getChangeDir, toPosixPath } from '../paths.js';
import { terminateProcessTree } from '../process-monitor.js';
import { buildJvmEnvStripOverlay } from '../red-receipt/jvm-launcher.js';
import {
  assertNoCSharpClassCollision,
  DOTNET_EN_LOCALE_ENV,
  extractCSharpProbeTestClasses,
  planNativeCSharpProbe
} from './csharp-probe.js';
import {
  clearStaleGradleProbeXml,
  planNativeGradleProbe
} from './gradle-probe.js';
import {
  assertNoJvmClassCollision,
  extractJvmProbeTestClasses,
  extractJvmTypesWithPackage,
  inspectConfiguredJvmCommand,
  planNativeMavenProbe
} from './jvm-probe.js';
import {
  buildCompiledProbeRunnerHint,
  cleanupMountedArtifacts,
  computeMountedFileName,
  copyProbeExclusively,
  detectPythonBinary,
  extractJavaPackage,
  extractProbeDirDirective,
  hasRustPackageManifest,
  isExecutableWorking,
  resolveContainedProbeTargetDir,
  resolveGoProbeTargetDir,
  resolveTrustedProbeCommand
} from './mount-helpers.js';
import {
  assertProbeCommandNotReusingOrdinaryTestCmd,
  assertProbeStackMatchesRepo
} from './static-audit.js';
import { PROBES_DIR_NAME, type ProbeRunnerPlan } from './types.js';

const PY_UNITTEST_LOADER = [
  'import importlib.util, os, sys, traceback, unittest',
  'paths = sys.argv[1:]',
  'loader = unittest.TestLoader()',
  'suite = unittest.TestSuite()',
  'for idx, raw_path in enumerate(paths):',
  '    abs_path = os.path.abspath(raw_path)',
  '    mod_name = f"sr_probe_{idx}"',
  '    try:',
  '        spec = importlib.util.spec_from_file_location(mod_name, abs_path)',
  '        if spec is None or spec.loader is None:',
  '            raise ImportError(f"Cannot load probe module: {abs_path}")',
  '        mod = importlib.util.module_from_spec(spec)',
  '        sys.modules[mod_name] = mod',
  '        spec.loader.exec_module(mod)',
  '        suite.addTests(loader.loadTestsFromModule(mod))',
  '    except BaseException:',
  '        traceback.print_exc()',
  '        sys.exit(2)',
  'res = unittest.TextTestRunner(verbosity=2).run(suite)',
  'if res.testsRun == 0:',
  '    sys.stderr.write("PROBE_INVALID: unittest discovered 0 tests (use unittest.TestCase subclasses or install pytest).\\n")',
  '    sys.exit(5)',
  'sys.exit(0 if res.wasSuccessful() else 1)'
].join('\n');

export function detectProbeRunnerCommand(
  projectRoot: string,
  changeId: string,
  probeRelPaths: string[],
  config: SpecRuleConfig,
  customCmd?: string
): ProbeRunnerPlan {
  // Reject fake compiled/Go probes dropped into pure JS/TS/Python repos to evade native runners
  assertProbeStackMatchesRepo(projectRoot, probeRelPaths);

  // 1. Python probes (.py): native `python -B -m pytest` / stdlib `unittest` (CLI `--cmd` forbidden to prevent bypass)
  const pyProbes = probeRelPaths.filter((p) => p.toLowerCase().endsWith('.py'));
  if (pyProbes.length > 0) {
    if (customCmd?.trim()) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: CLI --cmd is forbidden for Python probes because SpecRule provides a deterministic native runner. Remove --cmd so SpecRule executes .probes/ directly (or configure a trusted verification.probeCommand in specrule/config.yaml).`
      );
    }
    const existingPyPath = process.env.PYTHONPATH;
    const pyEnv: NodeJS.ProcessEnv = {
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONPATH: existingPyPath ? `${projectRoot}${path.delimiter}${existingPyPath}` : projectRoot
    };
    const cfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config);
    if (cfgCmd) {
      assertProbeCommandNotReusingOrdinaryTestCmd(config, cfgCmd.command, pyProbes, 0);
      return {
        command: cfgCmd.command,
        runnerKind: cfgCmd.runnerKind,
        tempFiles: [],
        createdDirs: [],
        env: pyEnv
      };
    }
    const pythonBin = detectPythonBinary();
    const prefersUnittest = /\bunittest\b/i.test(config.verification.testCommand ?? '');
    const hasPytest =
      !prefersUnittest && isExecutableWorking(pythonBin, ['-m', 'pytest', '--version']);
    if (hasPytest) {
      const args = ['-B', '-m', 'pytest', '-p', 'no:cacheprovider', ...pyProbes];
      return {
        command: `${pythonBin} ${args.join(' ')}`,
        runnerKind: 'native',
        argv: { bin: pythonBin, args },
        tempFiles: [],
        createdDirs: [],
        env: pyEnv
      };
    }
    const absPyProbes = pyProbes.map((p) => path.resolve(projectRoot, ...p.split('/')));
    const args = ['-B', '-c', PY_UNITTEST_LOADER, ...absPyProbes];
    return {
      command: `${pythonBin} -B -c "<specrule-unittest-loader>" ${pyProbes.join(' ')}`,
      runnerKind: 'native',
      argv: { bin: pythonBin, args },
      tempFiles: [],
      createdDirs: [],
      env: pyEnv,
      isUnittestFallback: true
    };
  }

  // 2. Rust probes (.rs): zero-config temp integration test mounting under `tests/sr_probe_exec_<rand>.rs` (only when root Cargo.toml has [package]; never edits Cargo.toml)
  const rsProbes = probeRelPaths.filter((p) => p.toLowerCase().endsWith('.rs'));
  if (rsProbes.length > 0) {
    const explicitOrCfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config, customCmd);
    const tempFiles: string[] = [];
    const createdDirs: string[] = [];
    const stems: string[] = [];
    let mountedInRootTests = true;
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
          isRootTests = toPosixPath(path.relative(projectRoot, targetDir)) === 'tests';
        } else if (config.verification.probeTargetDir?.trim()) {
          const resolved = resolveContainedProbeTargetDir(
            projectRoot,
            config.verification.probeTargetDir.trim(),
            { allowCreate: false }
          );
          targetDir = resolved.absDir;
          isRootTests = toPosixPath(path.relative(projectRoot, targetDir)) === 'tests';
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
            continue;
          }
          throw new SpecRuleError('PROBE_RUNNER_REQUIRED', buildCompiledProbeRunnerHint(changeId, rel, projectRoot));
        }

        if (!isRootTests) {
          mountedInRootTests = false;
          if (!explicitOrCfgCmd) {
            throw new SpecRuleError('PROBE_RUNNER_REQUIRED', buildCompiledProbeRunnerHint(changeId, rel, projectRoot));
          }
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
    if (!mountedInRootTests || stems.length === 0) {
      cleanupMountedArtifacts(tempFiles, createdDirs);
      throw new SpecRuleError('PROBE_RUNNER_REQUIRED', buildCompiledProbeRunnerHint(changeId, rsProbes[0]!, projectRoot));
    }
    const cargoArgs = ['test', ...stems.flatMap((s) => ['--test', s])];
    return {
      command: `cargo ${cargoArgs.join(' ')}`,
      runnerKind: 'native',
      argv: { bin: 'cargo', args: cargoArgs },
      tempFiles,
      createdDirs
    };
  }

  // 3. Go probes (.go): safe mounting into matching package directory
  const goProbes = probeRelPaths.filter((p) => p.toLowerCase().endsWith('.go'));
  if (goProbes.length > 0) {
    if (
      customCmd?.trim() &&
      isExecutableWorking('go', ['version']) &&
      goProbes.every((rel) =>
        Boolean(
          resolveGoProbeTargetDir(
            projectRoot,
            path.join(projectRoot, ...rel.split('/')),
            config.verification.probeTargetDir
          )
        )
      )
    ) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: CLI --cmd is forbidden for Go probes when the native \`go test\` runner can resolve the target package. Remove --cmd.`
      );
    }
    const explicitOrCfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config, customCmd);
    const hasExplicitMount =
      Boolean(config.verification.probeTargetDir?.trim()) ||
      goProbes.some((rel) =>
        extractProbeDirDirective(fs.readFileSync(path.join(projectRoot, ...rel.split('/')), 'utf8'))
          .present
      );
    const cmdTargetsProbesDirectly =
      Boolean(explicitOrCfgCmd) &&
      (explicitOrCfgCmd!.command.includes('.probes') ||
        goProbes.some((p) => explicitOrCfgCmd!.command.includes(path.basename(p))));
    if (explicitOrCfgCmd && !hasExplicitMount && cmdTargetsProbesDirectly) {
      assertProbeCommandNotReusingOrdinaryTestCmd(config, explicitOrCfgCmd.command, goProbes, 0);
      return {
        command: explicitOrCfgCmd.command,
        runnerKind: explicitOrCfgCmd.runnerKind,
        tempFiles: [],
        createdDirs: []
      };
    }

    const tempFiles: string[] = [];
    const pkgTargets = new Set<string>();
    try {
      for (const rel of goProbes) {
        const abs = path.join(projectRoot, ...rel.split('/'));
        const targetDir = resolveGoProbeTargetDir(
          projectRoot,
          abs,
          config.verification.probeTargetDir
        );
        if (!targetDir) {
          throw new SpecRuleError(
            'PROBE_RUNNER_REQUIRED',
            `PROBE_RUNNER_REQUIRED: Cannot resolve target Go package directory for "${rel}". Add \`// specrule-probe-dir: <pkg-dir>\` at the top of the probe file (with go.mod present), pass \`specrule probe ${changeId} --cmd "go test ..."\`, or downgrade via \`specrule review ${changeId} --stage1 pass --stage2 pass --tier standard --override-tier "<reason>" --reviewer host --notes "<summary>"\`.`
          );
        }
        const randHex = crypto.randomBytes(3).toString('hex');
        const tmpName = computeMountedFileName('.go', '', randHex);
        const tmpAbs = copyProbeExclusively(projectRoot, abs, targetDir, tmpName);
        tempFiles.push(tmpAbs);
        const relPkg = toPosixPath(path.relative(projectRoot, targetDir));
        pkgTargets.add(relPkg ? `./${relPkg}` : '.');
      }
    } catch (err) {
      cleanupMountedArtifacts(tempFiles, []);
      throw err;
    }
    if (explicitOrCfgCmd) {
      return {
        command: explicitOrCfgCmd.command,
        runnerKind: explicitOrCfgCmd.runnerKind,
        tempFiles,
        createdDirs: []
      };
    }
    const goArgs = ['test', '-run', 'TestSRProbe', '-v', ...Array.from(pkgTargets)];
    return {
      command: `go ${goArgs.join(' ')}`,
      runnerKind: 'native',
      argv: { bin: 'go', args: goArgs },
      tempFiles,
      createdDirs: []
    };
  }

  // 4. General compiled-language probes (C# / Java / Kotlin / C / C++)
  const compiledProbes = probeRelPaths.filter((p) => /\.(?:cs|c|cc|cpp|cxx|java|kt)$/i.test(p));
  if (compiledProbes.length > 0) {
    // Always validate explicit mount target directives/config FIRST (fail-closed on traversal/symlink/.git)
    const mountTargets: Array<{
      rel: string;
      abs: string;
      raw: string;
      ext: string;
      targetDir: string | null;
      relTargetDir: string | null;
    }> = [];
    for (const rel of compiledProbes) {
      const abs = path.join(projectRoot, ...rel.split('/'));
      const raw = fs.readFileSync(abs, 'utf8');
      const ext = path.extname(rel).toLowerCase();
      const directive = extractProbeDirDirective(raw);
      let targetDir: string | null = null;
      let relTargetDir: string | null = null;
      if (directive.present) {
        targetDir = resolveContainedProbeTargetDir(projectRoot, directive.value, {
          allowCreate: false
        }).absDir;
        relTargetDir = toPosixPath(path.relative(projectRoot, targetDir));
      } else if (config.verification.probeTargetDir?.trim()) {
        targetDir = resolveContainedProbeTargetDir(
          projectRoot,
          config.verification.probeTargetDir.trim(),
          { allowCreate: false }
        ).absDir;
        relTargetDir = toPosixPath(path.relative(projectRoot, targetDir));
      }
      mountTargets.push({ rel, abs, raw, ext, targetDir, relTargetDir });
    }

    // Check trust gate / runner command BEFORE writing any temporary mounted file
    const explicitOrCfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config, customCmd);
    if (!explicitOrCfgCmd) {
      if (compiledProbes.every((p) => p.toLowerCase().endsWith('.cs'))) {
        const nativeCSharpPlan = planNativeCSharpProbe(projectRoot, mountTargets);
        if (nativeCSharpPlan) {
          return nativeCSharpPlan;
        }
      }
      if (compiledProbes.every((p) => /\.(?:java|kt)$/i.test(p))) {
        const nativeMavenPlan = planNativeMavenProbe(projectRoot, mountTargets, config);
        if (nativeMavenPlan) {
          return nativeMavenPlan;
        }
        const nativeGradlePlan = planNativeGradleProbe(
          projectRoot,
          mountTargets,
          config,
          assertNoJvmClassCollision
        );
        if (nativeGradlePlan) {
          return nativeGradlePlan;
        }
      }
      throw new SpecRuleError(
        'PROBE_RUNNER_REQUIRED',
        buildCompiledProbeRunnerHint(changeId, compiledProbes[0]!, projectRoot)
      );
    }

    // When configured/custom command explicitly invokes `dotnet test` on C# probes,
    // enforce the same anti-partial / anti-collision / zero-test / English-locale guards.
    const isConfiguredDotnetTest =
      compiledProbes.every((p) => p.toLowerCase().endsWith('.cs')) &&
      /^\s*dotnet(?:\.exe)?\s+test\b/i.test(explicitOrCfgCmd.command);
    if (isConfiguredDotnetTest) {
      for (const item of mountTargets) {
        const probeClasses = extractCSharpProbeTestClasses(item.raw);
        assertNoCSharpClassCollision(projectRoot, item.targetDir ?? projectRoot, probeClasses);
      }
    }

    // Shell-aware configured Maven & Gradle test command guards (handles intra-word quoting,
    // compound commands, env assignments, lifecycle tasks like `check`/`build`/`*Test`, blocks
    // `-q/--quiet`/`-Dorg.gradle.logging.level=quiet`/`-x test`, enforces collision/unicode/env-strip).
    const allJvmProbes = compiledProbes.every((p) => /\.(?:java|kt)$/i.test(p));
    const jvmCmdInfo = allJvmProbes
      ? inspectConfiguredJvmCommand(explicitOrCfgCmd.command)
      : {
          isMavenTest: false,
          mavenQuiet: false,
          isGradleTest: false,
          hasRootGradleTest: false,
          gradleQuiet: false,
          gradleExcludedTest: false,
          gradleDryRun: false
        };
    const isConfiguredMavenTest = jvmCmdInfo.isMavenTest;
    const isConfiguredGradleTest = jvmCmdInfo.isGradleTest;
    const hasRootGradleTestTask = jvmCmdInfo.hasRootGradleTest;
    let configuredGradleFqns: string[] = [];

    if (isConfiguredMavenTest) {
      if (jvmCmdInfo.mavenQuiet) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          'PROBE_INVALID: Maven probeCommand cannot use -q/--quiet because SpecRule requires Surefire Results output to verify non-zero test execution. Remove -q/--quiet.'
        );
      }
      for (const item of mountTargets) {
        const probeClasses = extractJvmProbeTestClasses(item.raw, item.ext === '.kt');
        assertNoJvmClassCollision(projectRoot, probeClasses);
      }
    }
    if (isConfiguredGradleTest) {
      if (jvmCmdInfo.gradleQuiet) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          'PROBE_INVALID: Gradle probeCommand cannot use -q/--quiet or quiet logging because SpecRule requires Gradle task status output to verify fresh test execution.'
        );
      }
      if (jvmCmdInfo.gradleExcludedTest) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          'PROBE_INVALID: Gradle probeCommand cannot exclude the test task (-x test / --exclude-task test).'
        );
      }
      if (jvmCmdInfo.gradleDryRun) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          'PROBE_INVALID: Gradle probeCommand cannot use -m/--dry-run because tests would not execute.'
        );
      }
      const allGradleClasses = [];
      for (const item of mountTargets) {
        const probeClasses = extractJvmProbeTestClasses(item.raw, item.ext === '.kt');
        assertNoJvmClassCollision(projectRoot, probeClasses);
        allGradleClasses.push(...probeClasses);
      }
      configuredGradleFqns = Array.from(new Set(allGradleClasses.map((c) => c.fqn)));
    }

    const tempFiles: string[] = [];
    const createdDirs: string[] = [];
    try {
      for (const item of mountTargets) {
        if (!item.targetDir || !item.relTargetDir) continue;
        let mountDir = item.targetDir;
        if (item.ext === '.java' || item.ext === '.kt') {
          const jvmPkg =
            item.ext === '.java'
              ? extractJavaPackage(item.raw)
              : extractJvmTypesWithPackage(item.raw, true).pkg;
          if (jvmPkg) {
            const pkgSubdir = jvmPkg.replace(/\./g, '/');
            const normTarget = item.relTargetDir.replace(/\/+$/, '');
            if (normTarget !== pkgSubdir && !normTarget.endsWith(`/${pkgSubdir}`)) {
              const nested = resolveContainedProbeTargetDir(
                projectRoot,
                `${normTarget}/${pkgSubdir}`,
                { allowCreate: true }
              );
              mountDir = nested.absDir;
              createdDirs.push(...nested.createdDirs);
            }
          }
        }
        const randHex = crypto.randomBytes(3).toString('hex');
        const fileName = computeMountedFileName(item.ext, item.raw, randHex);
        const tmpAbs = copyProbeExclusively(projectRoot, item.abs, mountDir, fileName);
        tempFiles.push(tmpAbs);
      }
      if (isConfiguredGradleTest && hasRootGradleTestTask && configuredGradleFqns.length > 0) {
        clearStaleGradleProbeXml(projectRoot, configuredGradleFqns);
      }
    } catch (err) {
      cleanupMountedArtifacts(tempFiles, createdDirs);
      throw err;
    }

    assertProbeCommandNotReusingOrdinaryTestCmd(
      config,
      explicitOrCfgCmd.command,
      compiledProbes,
      tempFiles.length
    );

    return {
      command: explicitOrCfgCmd.command,
      runnerKind: explicitOrCfgCmd.runnerKind,
      tempFiles,
      createdDirs,
      ...(isConfiguredDotnetTest ? { env: DOTNET_EN_LOCALE_ENV, isDotnetNative: true } : {}),
      ...(isConfiguredMavenTest ? { env: buildJvmEnvStripOverlay(), isMavenNative: true } : {}),
      ...(isConfiguredGradleTest
        ? {
            env: buildJvmEnvStripOverlay(),
            ...(hasRootGradleTestTask && configuredGradleFqns.length > 0
              ? { isGradleNative: true, gradleExpectedFqns: configuredGradleFqns }
              : { isGradleStdoutGuard: true })
          }
        : {})
    };
  }

  // 5. JS / TS probes: CLI `--cmd` forbidden (must execute via native Vitest/Node runner or trusted config.yaml probeCommand)
  if (customCmd?.trim()) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: CLI --cmd is forbidden for JS/TS probes because SpecRule provides a deterministic native runner (Vitest / Node test runner). Remove --cmd so SpecRule executes .probes/ directly (or configure a trusted verification.probeCommand in specrule/config.yaml).`
    );
  }
  const cfgCmd = resolveTrustedProbeCommand(projectRoot, changeId, config);
  if (cfgCmd) {
    assertProbeCommandNotReusingOrdinaryTestCmd(config, cfgCmd.command, probeRelPaths, 0);
    return {
      command: cfgCmd.command,
      runnerKind: cfgCmd.runnerKind,
      tempFiles: [],
      createdDirs: []
    };
  }

  // Detect Vitest in package.json (write an ephemeral probe-only vitest config so user include=['tests/**'] never blocks .probes/)
  const pkgPath = path.join(projectRoot, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        scripts?: Record<string, string>;
        devDependencies?: Record<string, string>;
        dependencies?: Record<string, string>;
      };
      const usesVitest =
        Boolean(pkg.devDependencies?.vitest) ||
        Boolean(pkg.dependencies?.vitest) ||
        /vitest/i.test(pkg.scripts?.test ?? '');
      if (usesVitest) {
        const probesDir = path.join(getChangeDir(projectRoot, changeId), PROBES_DIR_NAME);
        const tempConfigPath = path.join(probesDir, '.vitest.probe.config.mjs');
        try {
          const cfgLst = fs.lstatSync(tempConfigPath);
          if (cfgLst.isSymbolicLink() || !cfgLst.isFile()) {
            throw new SpecRuleError(
              'PROBE_INVALID',
              `PROBE_INVALID: Refusing symlink or non-file "${toPosixPath(path.relative(projectRoot, tempConfigPath))}" in .probes/.`
            );
          }
          fs.rmSync(tempConfigPath, { force: true });
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
        }
        const probeGlob = `specrule/changes/${changeId}/${PROBES_DIR_NAME}/**/*.{test,spec}.{ts,tsx,js,mjs,cjs}`;
        fs.writeFileSync(
          tempConfigPath,
          `export default { test: { testTimeout: 30000, include: [${JSON.stringify(probeGlob)}] } };\n`,
          { encoding: 'utf8', flag: 'wx' }
        );
        const relCfg = toPosixPath(path.relative(projectRoot, tempConfigPath));
        return {
          command: `npx vitest run --config "${relCfg}"`,
          runnerKind: 'native',
          tempFiles: [tempConfigPath],
          createdDirs: []
        };
      }
    } catch {}
  }

  // Fallback: Node built-in test runner (JS/TS only, argv + shell:false)
  const nodeArgs = ['--test', ...probeRelPaths];
  return {
    command: `"${process.execPath}" --test ${probeRelPaths.map((p) => `"${p}"`).join(' ')}`,
    runnerKind: 'native',
    argv: { bin: process.execPath, args: nodeArgs },
    tempFiles: [],
    createdDirs: []
  };
}

export function execCommandWithTimeout(
  command: string,
  cwd: string,
  timeoutMs: number,
  extraEnv?: NodeJS.ProcessEnv,
  argv?: { bin: string; args: string[] }
): Promise<{ exitCode: number; timedOut: boolean; durationMs: number; output: string }> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    let childEnv: NodeJS.ProcessEnv = process.env;
    if (extraEnv) {
      const merged: NodeJS.ProcessEnv = { ...process.env };
      for (const [k, v] of Object.entries(extraEnv)) {
        if (v === undefined) {
          delete merged[k];
          if (process.platform === 'win32') {
            const lower = k.toLowerCase();
            for (const mk of Object.keys(merged)) {
              if (mk.toLowerCase() === lower) delete merged[mk];
            }
          }
        } else {
          merged[k] = v;
        }
      }
      childEnv = merged;
    }
    const spawnOpts = {
      cwd,
      detached: process.platform !== 'win32',
      windowsHide: true,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe']
    };
    const child = argv
      ? spawn(argv.bin, argv.args, { ...spawnOpts, shell: false })
      : spawn(command, { ...spawnOpts, shell: true });
    let output = '';
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(async () => {
      if (settled) return;
      timedOut = true;
      await terminateProcessTree(child.pid, 1500);
      if (!settled) {
        settled = true;
        resolve({ exitCode: 124, timedOut: true, durationMs: Date.now() - t0, output });
      }
    }, timeoutMs);
    timer.unref?.();

    const onData = (c: Buffer | string) => {
      output += typeof c === 'string' ? c : c.toString('utf8');
      if (output.length > 128 * 1024) output = output.slice(-64 * 1024);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: 1,
        timedOut: false,
        durationMs: Date.now() - t0,
        output: `${output}\n${err.message}`
      });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: code ?? 1,
        timedOut,
        durationMs: Date.now() - t0,
        output
      });
    });
  });
}
