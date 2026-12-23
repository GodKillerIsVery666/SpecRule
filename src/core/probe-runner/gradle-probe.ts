import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SpecRuleConfig } from '../../types.js';
import { SpecRuleError } from '../errors.js';
import { resolveGitProjectContext } from '../git-commits.js';
import { toPosixPath } from '../paths.js';
import {
  buildJvmEnvStripOverlay,
  resolveSystemJvmToolOutsideRepo
} from '../red-receipt/jvm-launcher.js';
import {
  DANGEROUS_GRADLE_PROP_RE,
  isSafeSingleModuleGradleBuild,
  isSingleModuleGradleSettings,
  maskGradleDsl,
  parseJavaPropertiesLogicalLines,
  stripGradleComments
} from './gradle-dsl.js';
import {
  extractJvmProbeTestClasses,
  extractJvmTypesWithPackage,
  SAFE_JVM_FQN_RE,
  type JvmTypeDecl
} from './jvm-lexer.js';
import type { JvmMountTarget } from './jvm-probe.js';
import {
  cleanupMountedArtifacts,
  computeMountedFileName,
  copyProbeExclusively,
  resolveContainedProbeTargetDir
} from './mount-helpers.js';
import type { ProbeRunnerPlan } from './types.js';

export {
  isSafeSingleModuleGradleBuild,
  isSingleModuleGradleSettings,
  maskGradleDsl,
  stripGradleComments
};

export interface DiscoveredGradleProject {
  buildFileAbs: string;
  isKotlinDsl: boolean;
  testSourceRelDir: string;
  testSourceAbsDir: string;
}

export interface GradleXmlVerificationResult {
  ok: boolean;
  reason?: string;
}

const GRADLE_ALWAYS_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'specrule',
  '.gradle',
  '.mvn',
  '.idea',
  '.vscode'
]);

const GRADLE_ROOT_ONLY_SKIP_DIRS = new Set(['target', 'build', 'out', 'dist']);

function normalizeForCmp(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved;
}

function isInsideRealRoot(rootReal: string, candidateAbs: string): boolean {
  try {
    const candReal = fs.realpathSync.native(candidateAbs);
    const cmpRoot = normalizeForCmp(rootReal);
    const cmpCand = normalizeForCmp(candReal);
    if (cmpCand === cmpRoot) return true;
    return cmpRoot.endsWith(path.sep)
      ? cmpCand.startsWith(cmpRoot)
      : cmpCand.startsWith(cmpRoot + path.sep);
  } catch {
    return false;
  }
}

function lstatSafe(target: string): { exists: boolean; stats: fs.Stats | null; error: boolean } {
  try {
    return { exists: true, stats: fs.lstatSync(target), error: false };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { exists: false, stats: null, error: false };
    }
    return { exists: true, stats: null, error: true };
  }
}

function hasUntrustedGradleRepoFiles(projectRoot: string): boolean {
  for (const name of ['buildSrc', 'init.gradle', 'init.gradle.kts']) {
    const st = lstatSafe(path.join(projectRoot, name));
    if (st.exists || st.error) return true;
  }

  let stopBoundary: string | null = null;
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (gitCtx.isGit) {
    try {
      stopBoundary = normalizeForCmp(fs.realpathSync.native(path.resolve(gitCtx.repoRoot)));
    } catch {
      stopBoundary = null;
    }
  }

  let cur = path.resolve(projectRoot);
  const visited = new Set<string>();
  for (let depth = 0; depth < 16; depth++) {
    let curReal: string;
    try {
      curReal = fs.realpathSync.native(cur);
    } catch {
      return true;
    }
    const curKey = normalizeForCmp(curReal);
    if (visited.has(curKey)) return true;
    visited.add(curKey);

    if (depth >= 1) {
      for (const sName of ['settings.gradle', 'settings.gradle.kts']) {
        const sSt = lstatSafe(path.join(cur, sName));
        if (sSt.exists || sSt.error) return true;
      }
    }

    const propsPath = path.join(cur, 'gradle.properties');
    const propSt = lstatSafe(propsPath);
    if (propSt.error) return true;
    if (propSt.exists) {
      if (!propSt.stats || propSt.stats.isSymbolicLink() || !propSt.stats.isFile()) return true;
      try {
        const lines = parseJavaPropertiesLogicalLines(fs.readFileSync(propsPath, 'utf8'));
        for (const line of lines) {
          if (DANGEROUS_GRADLE_PROP_RE.test(line)) return true;
        }
      } catch {
        return true;
      }
    }

    if (stopBoundary && curKey === stopBoundary) break;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
    if (!stopBoundary && depth >= 1) break;
  }
  return false;
}

function hasNestedChildGradleBuild(projectRoot: string, rootReal: string): boolean {
  const stack: Array<{ dir: string; depth: number }> = [{ dir: projectRoot, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop()!;
    if (depth > 6) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const lowerName = entry.name.toLowerCase();
      if (
        entry.name.startsWith('.') ||
        GRADLE_ALWAYS_SKIP_DIRS.has(lowerName) ||
        (depth === 0 && GRADLE_ROOT_ONLY_SKIP_DIRS.has(lowerName))
      ) {
        continue;
      }
      if (entry.isSymbolicLink()) return true;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!isInsideRealRoot(rootReal, abs)) return true;
        stack.push({ dir: abs, depth: depth + 1 });
      } else if (
        depth >= 1 &&
        entry.isFile() &&
        /^(?:build|settings)\.gradle(?:\.kts)?$/i.test(entry.name)
      ) {
        return true;
      }
    }
  }
  return false;
}

export function discoverSingleModuleGradleProject(
  projectRoot: string,
  isKotlin = false
): DiscoveredGradleProject | null {
  let rootReal: string;
  try {
    rootReal = fs.realpathSync.native(projectRoot);
  } catch {
    return null;
  }

  const pomSt = lstatSafe(path.join(projectRoot, 'pom.xml'));
  if (pomSt.exists || pomSt.error) return null;

  const groovyBuild = path.join(projectRoot, 'build.gradle');
  const ktsBuild = path.join(projectRoot, 'build.gradle.kts');
  const groovyBuildSt = lstatSafe(groovyBuild);
  const ktsBuildSt = lstatSafe(ktsBuild);
  if (groovyBuildSt.error || ktsBuildSt.error) return null;
  if (groovyBuildSt.exists === ktsBuildSt.exists) return null;

  const isKotlinDsl = ktsBuildSt.exists;
  const buildFileAbs = isKotlinDsl ? ktsBuild : groovyBuild;
  const buildSt = isKotlinDsl ? ktsBuildSt.stats : groovyBuildSt.stats;
  if (!buildSt || buildSt.isSymbolicLink() || !buildSt.isFile()) return null;
  if (!isInsideRealRoot(rootReal, buildFileAbs)) return null;
  try {
    const raw = fs.readFileSync(buildFileAbs, 'utf8');
    if (!isSafeSingleModuleGradleBuild(raw, isKotlinDsl)) return null;
  } catch {
    return null;
  }

  const groovySettings = path.join(projectRoot, 'settings.gradle');
  const ktsSettings = path.join(projectRoot, 'settings.gradle.kts');
  const groovySetSt = lstatSafe(groovySettings);
  const ktsSetSt = lstatSafe(ktsSettings);
  if (groovySetSt.error || ktsSetSt.error) return null;
  if (groovySetSt.exists && ktsSetSt.exists) return null;
  if (groovySetSt.exists || ktsSetSt.exists) {
    const isKtsSet = ktsSetSt.exists;
    const settingsAbs = isKtsSet ? ktsSettings : groovySettings;
    const setSt = isKtsSet ? ktsSetSt.stats : groovySetSt.stats;
    if (!setSt || setSt.isSymbolicLink() || !setSt.isFile()) return null;
    if (!isInsideRealRoot(rootReal, settingsAbs)) return null;
    try {
      const raw = fs.readFileSync(settingsAbs, 'utf8');
      if (!isSingleModuleGradleSettings(raw, isKtsSet)) return null;
    } catch {
      return null;
    }
  }

  if (hasUntrustedGradleRepoFiles(projectRoot)) return null;
  if (hasNestedChildGradleBuild(projectRoot, rootReal)) return null;

  const testSourceRelDir = isKotlin ? 'src/test/kotlin' : 'src/test/java';
  try {
    const resolved = resolveContainedProbeTargetDir(projectRoot, testSourceRelDir, {
      allowCreate: false
    });
    return {
      buildFileAbs,
      isKotlinDsl,
      testSourceRelDir,
      testSourceAbsDir: resolved.absDir
    };
  } catch {
    return null;
  }
}

function assertSafeGradleReportSegmentChain(
  projectRoot: string,
  rootReal: string,
  exactFqn: string
): string {
  if (!SAFE_JVM_FQN_RE.test(exactFqn) || exactFqn.includes('..')) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Invalid Gradle probe class FQN "${exactFqn}".`
    );
  }
  const segments = ['build', 'test-results', 'test', `TEST-${exactFqn}.xml`];
  let cur = projectRoot;
  for (let i = 0; i < segments.length; i++) {
    cur = path.join(cur, segments[i]!);
    try {
      const lst = fs.lstatSync(cur);
      if (lst.isSymbolicLink()) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Refusing symlink along Gradle test-results path "${toPosixPath(path.relative(projectRoot, cur))}".`
        );
      }
      const expectDir = i < segments.length - 1;
      if (expectDir && !lst.isDirectory()) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Expected directory at Gradle test-results segment "${toPosixPath(path.relative(projectRoot, cur))}".`
        );
      }
      if (!expectDir && !lst.isFile()) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Expected regular file at Gradle XML report "${toPosixPath(path.relative(projectRoot, cur))}".`
        );
      }
      if (!isInsideRealRoot(rootReal, cur)) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Gradle test-results path escapes repository root.`
        );
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return path.join(projectRoot, 'build', 'test-results', 'test', `TEST-${exactFqn}.xml`);
      }
      throw err;
    }
  }
  return cur;
}

export function clearStaleGradleProbeXml(
  projectRoot: string,
  expectedFqns: readonly string[]
): void {
  const rootReal = fs.realpathSync.native(projectRoot);
  for (const fqn of expectedFqns) {
    const xmlPath = assertSafeGradleReportSegmentChain(projectRoot, rootReal, fqn);
    try {
      const lst = fs.lstatSync(xmlPath);
      if (lst.isSymbolicLink() || !lst.isFile()) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Refusing unsafe Gradle XML report entry "${toPosixPath(path.relative(projectRoot, xmlPath))}".`
        );
      }
      fs.rmSync(xmlPath, { force: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    }
  }
}

function parseXmlTagAttrs(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    attrs[m[1]!] = m[2] ?? m[3] ?? '';
  }
  return attrs;
}

function parseNonNegXmlInt(val: string | undefined): number | null {
  if (val === undefined || !/^\d+$/.test(val)) return null;
  const n = Number(val);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function inspectXmlTestcases(
  xmlClean: string,
  expectedFqn: string
): { executed: number; hasFailureOrError: boolean; badClassname: boolean } {
  let executed = 0;
  let hasFailureOrError = false;
  let badClassname = false;
  const re = /<testcase\b((?:[^>"']|"[^"]*"|'[^']*')*)(\/>|>([\s\S]*?)<\/testcase\s*>)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xmlClean)) !== null) {
    const attrs = parseXmlTagAttrs(m[1] ?? '');
    if (
      attrs.classname &&
      attrs.classname !== expectedFqn &&
      !attrs.classname.startsWith(`${expectedFqn}$`)
    ) {
      badClassname = true;
    }
    const inner = m[3] ?? '';
    if (/<(?:failure|error)\b/i.test(inner)) {
      hasFailureOrError = true;
      continue;
    }
    if (/<skipped\b/i.test(inner)) continue;
    executed++;
  }
  return { executed, hasFailureOrError, badClassname };
}

export function verifyGradleStdoutExecution(
  rawOutput: string,
  requireRootTest = true
): GradleXmlVerificationResult {
  const cleanOut = rawOutput
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  // Match ONLY actual test-execution tasks (case-sensitive, never `:processTestResources`, `:compileTestJava`, or `:testClasses`)
  if (
    /^[ \t]*>\s*Task\s+(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:test|[a-z][A-Za-z0-9_]*Test|test[A-Z](?!Classes\b)[A-Za-z0-9_]*)[ \t]+(?:NO-SOURCE|SKIPPED|UP-TO-DATE|FROM-CACHE|FAILED)\b/m.test(
      cleanOut
    )
  ) {
    return {
      ok: false,
      reason:
        'Gradle test task did not execute fresh tests (NO-SOURCE/SKIPPED/UP-TO-DATE/FROM-CACHE/FAILED; ensure --rerun-tasks is enabled).'
    };
  }
  if (/No tests found for given includes/i.test(cleanOut)) {
    return { ok: false, reason: 'Gradle reported no tests found for probe filter.' };
  }

  const taskHeaderRe = requireRootTest
    ? /^[ \t]*>\s*Task\s+:?test[ \t]*$/gm
    : /^[ \t]*>\s*Task\s+(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:test|[a-z][A-Za-z0-9_]*Test|test[A-Z](?!Classes\b)[A-Za-z0-9_]*)[ \t]*$/gm;
  let lastTestTaskIdx = -1;
  for (const m of cleanOut.matchAll(taskHeaderRe)) {
    lastTestTaskIdx = m.index ?? lastTestTaskIdx;
  }
  if (lastTestTaskIdx < 0) {
    return {
      ok: false,
      reason: requireRootTest
        ? 'Gradle output did not contain an executed `> Task :test` header.'
        : 'Gradle output did not contain an executed test task header.'
    };
  }
  let lastBuildSuccessIdx = -1;
  for (const m of cleanOut.matchAll(/^[ \t]*BUILD SUCCESSFUL\b/gm)) {
    lastBuildSuccessIdx = m.index ?? lastBuildSuccessIdx;
  }
  if (lastBuildSuccessIdx < lastTestTaskIdx) {
    return {
      ok: false,
      reason: 'Gradle output did not report line-anchored BUILD SUCCESSFUL after test task execution.'
    };
  }
  return { ok: true };
}

export function verifyGradleProbeXmlResults(
  projectRoot: string,
  expectedFqns: readonly string[],
  rawOutput: string
): GradleXmlVerificationResult {
  if (expectedFqns.length === 0) {
    return { ok: false, reason: 'Gradle probe expected at least one concrete test class FQN.' };
  }
  const stdoutCheck = verifyGradleStdoutExecution(rawOutput, true);
  if (!stdoutCheck.ok) return stdoutCheck;

  let rootReal: string;
  try {
    rootReal = fs.realpathSync.native(projectRoot);
  } catch {
    return { ok: false, reason: 'Cannot resolve repository root for Gradle XML verification.' };
  }

  for (const fqn of expectedFqns) {
    let xmlPath: string;
    try {
      xmlPath = assertSafeGradleReportSegmentChain(projectRoot, rootReal, fqn);
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
    if (!fs.existsSync(xmlPath)) {
      return {
        ok: false,
        reason: `Missing fresh Gradle JUnit XML report build/test-results/test/TEST-${fqn}.xml.`
      };
    }
    let xmlRaw: string;
    try {
      xmlRaw = fs.readFileSync(xmlPath, 'utf8');
    } catch {
      return { ok: false, reason: `Cannot read Gradle JUnit XML report for "${fqn}".` };
    }
    if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xmlRaw)) {
      return { ok: false, reason: `Rejected unsafe XML DOCTYPE/ENTITY in report for "${fqn}".` };
    }
    const xmlClean = xmlRaw
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
    const suiteMatches = Array.from(
      xmlClean.matchAll(/<testsuite\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)
    );
    if (suiteMatches.length !== 1) {
      return {
        ok: false,
        reason: `Gradle JUnit XML for "${fqn}" must contain exactly 1 <testsuite> (found ${suiteMatches.length}).`
      };
    }
    const attrs = parseXmlTagAttrs(suiteMatches[0]![1] ?? '');
    if (attrs.name !== fqn) {
      return {
        ok: false,
        reason: `Gradle JUnit XML testsuite name "${attrs.name ?? ''}" does not match expected "${fqn}".`
      };
    }
    const tests = parseNonNegXmlInt(attrs.tests);
    const skipped = attrs.skipped === undefined ? 0 : parseNonNegXmlInt(attrs.skipped);
    const failures = parseNonNegXmlInt(attrs.failures);
    const errors = parseNonNegXmlInt(attrs.errors);
    if (tests === null || skipped === null || failures === null || errors === null) {
      return { ok: false, reason: `Invalid or negative counters in Gradle JUnit XML for "${fqn}".` };
    }
    if (failures > 0 || errors > 0) {
      return {
        ok: false,
        reason: `Gradle JUnit XML for "${fqn}" reported failures=${failures}, errors=${errors}.`
      };
    }
    if (tests < 1 || tests - skipped < 1) {
      return {
        ok: false,
        reason: `Gradle JUnit XML for "${fqn}" executed 0 non-skipped tests (tests=${tests}, skipped=${skipped}).`
      };
    }
    const tc = inspectXmlTestcases(xmlClean, fqn);
    if (tc.hasFailureOrError) {
      return { ok: false, reason: `Gradle JUnit XML for "${fqn}" contains failing/error <testcase> elements.` };
    }
    if (tc.badClassname) {
      return { ok: false, reason: `Gradle JUnit XML for "${fqn}" contains <testcase> from mismatched class.` };
    }
    if (tc.executed < 1 || tc.executed !== tests - skipped) {
      return {
        ok: false,
        reason: `Gradle JUnit XML for "${fqn}" passing <testcase> count (${tc.executed}) mismatches expected (${tests - skipped}).`
      };
    }
  }

  return { ok: true };
}

export function planNativeGradleProbe(
  projectRoot: string,
  mountTargets: readonly JvmMountTarget[],
  config: SpecRuleConfig,
  assertNoCollision: (projectRoot: string, probeClasses: readonly JvmTypeDecl[]) => void
): ProbeRunnerPlan | null {
  if (mountTargets.length === 0) return null;
  if (!mountTargets.every((m) => m.ext === '.java' || m.ext === '.kt')) return null;

  const isKotlin = mountTargets.every((m) => m.ext === '.kt');
  if (!isKotlin && mountTargets.some((m) => m.ext === '.kt')) return null;

  const explicitDirs = new Set(
    mountTargets.map((m) => m.targetDir).filter((d): d is string => Boolean(d))
  );
  if (explicitDirs.size > 0) return null;

  const discovered = discoverSingleModuleGradleProject(projectRoot, isKotlin);
  if (!discovered) return null;

  const allClasses: JvmTypeDecl[] = [];
  for (const item of mountTargets) {
    allClasses.push(...extractJvmProbeTestClasses(item.raw, item.ext === '.kt'));
  }

  assertNoCollision(projectRoot, allClasses);

  const gradleTool = resolveSystemJvmToolOutsideRepo('gradle', projectRoot);
  if (!gradleTool) return null;

  const expectedFqns = Array.from(new Set(allClasses.map((c) => c.fqn)));
  for (const fqn of expectedFqns) {
    if (!SAFE_JVM_FQN_RE.test(fqn)) {
      throw new SpecRuleError('PROBE_INVALID', `PROBE_INVALID: Invalid Gradle --tests class "${fqn}".`);
    }
  }

  const tempFiles: string[] = [];
  const createdDirs: string[] = [];
  try {
    for (const item of mountTargets) {
      const parsed = extractJvmTypesWithPackage(item.raw, item.ext === '.kt');
      let mountDir = discovered.testSourceAbsDir;
      if (parsed.pkg) {
        const pkgRel = `${discovered.testSourceRelDir}/${parsed.pkg.replace(/\./g, '/')}`;
        const nested = resolveContainedProbeTargetDir(projectRoot, pkgRel, { allowCreate: true });
        mountDir = nested.absDir;
        createdDirs.push(...nested.createdDirs);
      }
      const randHex = crypto.randomBytes(3).toString('hex');
      const fileName = computeMountedFileName(item.ext, item.raw, randHex);
      const tmpAbs = copyProbeExclusively(projectRoot, item.abs, mountDir, fileName);
      tempFiles.push(tmpAbs);
    }
    clearStaleGradleProbeXml(projectRoot, expectedFqns);
  } catch (err) {
    cleanupMountedArtifacts(tempFiles, createdDirs);
    throw err;
  }

  const gradleArgs = ['--no-daemon', '--rerun-tasks', '--console=plain'];
  if (/(?:^|\s)--offline(?:\s|$)/.test(config.verification.testCommand ?? '')) {
    gradleArgs.push('--offline');
  }
  gradleArgs.push('test', ...expectedFqns.flatMap((fqn) => ['--tests', fqn]));

  return {
    command: `gradle ${gradleArgs.join(' ')}`,
    runnerKind: 'native',
    argv: { bin: gradleTool.exe, args: [...gradleTool.prefixArgs, ...gradleArgs] },
    tempFiles,
    createdDirs,
    env: buildJvmEnvStripOverlay(),
    isGradleNative: true,
    gradleExpectedFqns: expectedFqns
  };
}

export function resolveGradlePromoteDirRel(
  projectRoot: string,
  probeRelPath: string
): string | null {
  const lower = probeRelPath.toLowerCase();
  if (!lower.endsWith('.java') && !lower.endsWith('.kt')) return null;
  const isKotlin = lower.endsWith('.kt');
  const discovered = discoverSingleModuleGradleProject(projectRoot, isKotlin);
  if (!discovered) return null;
  try {
    const raw = fs.readFileSync(path.join(projectRoot, ...probeRelPath.split('/')), 'utf8');
    const parsed = extractJvmTypesWithPackage(raw, isKotlin);
    return parsed.pkg
      ? toPosixPath(`${discovered.testSourceRelDir}/${parsed.pkg.replace(/\./g, '/')}`)
      : discovered.testSourceRelDir;
  } catch {
    return discovered.testSourceRelDir;
  }
}
