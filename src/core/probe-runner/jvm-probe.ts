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
  extractJvmProbeTestClasses,
  extractJvmTypesWithPackage,
  maskJvmCommentsAndStrings,
  SAFE_JVM_FQN_RE,
  type JvmTypeDecl
} from './jvm-lexer.js';
import {
  cleanupMountedArtifacts,
  computeMountedFileName,
  copyProbeExclusively,
  resolveContainedProbeTargetDir
} from './mount-helpers.js';
import { type ProbeRunnerPlan } from './types.js';

export {
  extractJvmProbeTestClasses,
  extractJvmTypesWithPackage,
  maskJvmCommentsAndStrings,
  type JvmTypeDecl
};

export interface DiscoveredMavenProject {
  pomAbs: string;
  testSourceRelDir: string;
  testSourceAbsDir: string;
}

export interface JvmMountTarget {
  rel: string;
  abs: string;
  raw: string;
  ext: string;
  targetDir: string | null;
}

const JVM_ALWAYS_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'specrule',
  '.gradle',
  '.mvn',
  '.idea',
  '.vscode'
]);

const JVM_ROOT_ONLY_SKIP_DIRS = new Set(['target', 'build', 'out', 'dist']);

const UNTRUSTED_MVN_CONFIG_FILES = ['extensions.xml', 'maven.config', 'jvm.config'];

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

function normalizeXmlForPomCheck(pomRaw: string): string {
  // 1. Strip XML comments with empty string (never space) so `p<!--x-->om` collapses to `pom`.
  let normalized = pomRaw.replace(/<!--[\s\S]*?-->/g, '');
  // 2. Unwrap `<![CDATA[...]]>` sections so `<packaging><![CDATA[pom]]></packaging>` is inspected.
  normalized = normalized.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  // 3. Decode numeric XML character references (`&#116;`, `&#x70;`) so entity obfuscation cannot bypass.
  normalized = normalized.replace(/&#(?:x([0-9a-fA-F]+)|([0-9]+));/g, (_, hex?: string, dec?: string) => {
    const code = hex ? parseInt(hex, 16) : parseInt(dec!, 10);
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '';
    try {
      return String.fromCodePoint(code);
    } catch {
      return '';
    }
  });
  return normalized;
}

export function isSingleModuleMavenPom(pomRaw: string): boolean {
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(pomRaw)) return false;
  const xml = normalizeXmlForPomCheck(pomRaw);
  const NS = '(?:[A-Za-z_][\\w.-]*:)?';
  if (!new RegExp(`<${NS}project\\b`, 'i').test(xml)) return false;
  if (new RegExp(`<${NS}modules\\b`, 'i').test(xml)) return false;
  if (new RegExp(`<${NS}relativePath\\b[^>]*>[^<]*\\.\\.[^<]*<\\/${NS}relativePath\\s*>`, 'i').test(xml)) {
    return false;
  }
  if (new RegExp(`<${NS}packaging\\b[^>]*>\\s*pom\\s*<\\/${NS}packaging\\s*>`, 'i').test(xml)) {
    return false;
  }
  if (
    new RegExp(
      `<${NS}(?:skipTests|skip|maven\\.test\\.skip|maven\\.test\\.skip\\.exec|testFailureIgnore)\\b[^>]*>\\s*(?:true|\\$\\{[^}]*\\})\\s*<\\/${NS}(?:skipTests|skip|maven\\.test\\.skip|maven\\.test\\.skip\\.exec|testFailureIgnore)\\s*>`,
      'i'
    ).test(xml)
  ) {
    return false;
  }
  if (new RegExp(`<${NS}testSourceDirectory\\b`, 'i').test(xml)) return false;
  return true;
}

function hasUntrustedDotMvnFiles(projectRoot: string): boolean {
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

    const dotMvn = path.join(cur, '.mvn');
    try {
      const lst = fs.lstatSync(dotMvn);
      if (lst.isSymbolicLink() || !lst.isDirectory()) return true;
      for (const name of UNTRUSTED_MVN_CONFIG_FILES) {
        try {
          fs.lstatSync(path.join(dotMvn, name));
          return true;
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') return true;
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') return true;
    }

    if (stopBoundary && curKey === stopBoundary) break;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
    if (!stopBoundary && depth >= 1) break;
  }
  return false;
}

function hasNestedChildPom(projectRoot: string, rootReal: string): boolean {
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
      if (entry.isSymbolicLink()) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const lowerDir = entry.name.toLowerCase();
        if (
          entry.name.startsWith('.') ||
          JVM_ALWAYS_SKIP_DIRS.has(lowerDir) ||
          (depth === 0 && JVM_ROOT_ONLY_SKIP_DIRS.has(lowerDir))
        ) {
          continue;
        }
        if (!isInsideRealRoot(rootReal, abs)) continue;
        stack.push({ dir: abs, depth: depth + 1 });
      } else if (depth >= 1 && entry.isFile() && entry.name.toLowerCase() === 'pom.xml') {
        return true;
      }
    }
  }
  return false;
}

export function discoverSingleModuleMavenProject(
  projectRoot: string,
  isKotlin = false
): DiscoveredMavenProject | null {
  let rootReal: string;
  try {
    rootReal = fs.realpathSync.native(projectRoot);
  } catch {
    return null;
  }

  // Hybrid Maven + Gradle root is ambiguous -> fail closed symmetrically with Gradle discovery
  for (const gradleManifest of ['build.gradle', 'build.gradle.kts']) {
    try {
      fs.lstatSync(path.join(projectRoot, gradleManifest));
      return null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') return null;
    }
  }

  const pomAbs = path.join(projectRoot, 'pom.xml');
  try {
    const lst = fs.lstatSync(pomAbs);
    if (lst.isSymbolicLink() || !lst.isFile()) return null;
    if (!isInsideRealRoot(rootReal, pomAbs)) return null;
    const raw = fs.readFileSync(pomAbs, 'utf8');
    if (!isSingleModuleMavenPom(raw)) return null;
  } catch {
    return null;
  }

  if (hasUntrustedDotMvnFiles(projectRoot)) return null;
  if (hasNestedChildPom(projectRoot, rootReal)) return null;

  const testSourceRelDir = isKotlin ? 'src/test/kotlin' : 'src/test/java';
  try {
    const resolved = resolveContainedProbeTargetDir(projectRoot, testSourceRelDir, {
      allowCreate: false
    });
    return {
      pomAbs,
      testSourceRelDir,
      testSourceAbsDir: resolved.absDir
    };
  } catch {
    return null;
  }
}

export function assertNoJvmClassCollision(
  projectRoot: string,
  probeClasses: readonly JvmTypeDecl[]
): void {
  let rootReal: string;
  try {
    rootReal = fs.realpathSync.native(projectRoot);
  } catch {
    return;
  }
  const existingTypes: JvmTypeDecl[] = [];
  const visited = new Set<string>();
  const stack: Array<{ dir: string; depth: number }> = [{ dir: projectRoot, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop()!;
    if (depth > 18) continue;
    let realDir: string;
    try {
      realDir = fs.realpathSync.native(dir);
    } catch {
      continue;
    }
    const key = normalizeForCmp(realDir);
    if (visited.has(key)) continue;
    visited.add(key);

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const lowerDir = entry.name.toLowerCase();
        if (
          entry.name.startsWith('.') ||
          JVM_ALWAYS_SKIP_DIRS.has(lowerDir) ||
          (depth === 0 && JVM_ROOT_ONLY_SKIP_DIRS.has(lowerDir))
        ) {
          continue;
        }
        if (!isInsideRealRoot(rootReal, abs)) continue;
        stack.push({ dir: abs, depth: depth + 1 });
      } else if (entry.isFile() && /\.(?:java|kt)$/i.test(entry.name)) {
        if (!isInsideRealRoot(rootReal, abs)) continue;
        try {
          const raw = fs.readFileSync(abs, 'utf8');
          const isKt = entry.name.toLowerCase().endsWith('.kt');
          existingTypes.push(...extractJvmTypesWithPackage(raw, isKt).types);
        } catch {
          // Ignore unreadable sibling file
        }
      }
    }
  }

  for (const pc of probeClasses) {
    const pcNameLower = pc.name.toLowerCase();
    const pcFqnLower = pc.fqn.toLowerCase();
    for (const ex of existingTypes) {
      const exNameLower = ex.name.toLowerCase();
      const exFqnLower = ex.fqn.toLowerCase();
      if (
        exNameLower === pcNameLower ||
        exFqnLower === pcFqnLower ||
        exFqnLower.endsWith(`.${pcFqnLower}`)
      ) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: JVM probe class "${pc.fqn}" collides with existing type "${ex.fqn}" in repository. Rename your probe class (e.g. SrProbeAdversarialTest) so test filters cannot target implementer tests.`
        );
      }
    }
  }
}

export function buildMavenDtestFilter(probeClasses: readonly JvmTypeDecl[]): string {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const cls of probeClasses) {
    if (!SAFE_JVM_FQN_RE.test(cls.fqn)) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Invalid Maven -Dtest class "${cls.fqn}".`
      );
    }
    if (seen.has(cls.fqn)) continue;
    seen.add(cls.fqn);
    names.push(cls.fqn);
  }
  return names.join(',');
}

/**
 * Strictly parses anchored official Maven Surefire `[INFO]`/`[WARNING]` Results-section
 * summary lines so `System.out.println("[INFO] Results:\n[INFO] Tests run: 1, ...")`,
 * Surefire 3.x `[WARNING] Tests run: N, Failures: 0, Errors: 0, Skipped: N` all-skipped runs,
 * `[INFO] Tests are skipped.`, and `No tests were executed!` can NEVER spoof a probe pass.
 */
export function isMavenSurefireZeroTestOutput(output: string): boolean {
  // Strip ANSI escape sequences so colored Maven output (when `-B` is omitted in custom probeCommand) parses cleanly
  const clean = output.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r\n/g, '\n');
  const lines = clean.split('\n');
  let sawBuildSuccess = false;
  let inResultsSection = false;
  let lastResultsSummary: { run: number; failures: number; errors: number; skipped: number } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/No tests were executed!/i.test(line)) return true;
    if (/^\[INFO\]\s+(?:Tests are skipped\.|No tests to run\.)\s*$/i.test(line)) return true;
    if (/^\[INFO\]\s+BUILD FAILURE\b/i.test(line)) return true;
    if (/^\[ERROR\]\s+.*(?:Tests run:|Failed to execute goal|COMPILATION ERROR)/i.test(line)) {
      return true;
    }
    // New Maven plugin execution header resets any prior plugin's stdout Results spoof
    if (/^\[INFO\]\s+---\s+\S+/.test(line)) {
      inResultsSection = false;
      lastResultsSummary = null;
      continue;
    }
    // Each `[INFO] Results:` header starts a fresh summary section, wiping earlier stdout spoofs
    if (/^\[INFO\]\s+Results:\s*$/i.test(line)) {
      inResultsSection = true;
      lastResultsSummary = null;
      continue;
    }
    if (/^\[INFO\]\s+BUILD SUCCESS\b/i.test(line)) {
      sawBuildSuccess = true;
      continue;
    }

    if (inResultsSection) {
      const m = line.match(
        /^\[(?:INFO|WARNING)\]\s+Tests run:\s*(\d+),\s*Failures:\s*(\d+),\s*Errors:\s*(\d+),\s*Skipped:\s*(\d+)\s*$/
      );
      if (m) {
        lastResultsSummary = {
          run: Number(m[1]),
          failures: Number(m[2]),
          errors: Number(m[3]),
          skipped: Number(m[4])
        };
      }
    }
  }

  if (!sawBuildSuccess || !lastResultsSummary) return true;
  if (lastResultsSummary.failures > 0 || lastResultsSummary.errors > 0) return true;
  return lastResultsSummary.run - lastResultsSummary.skipped < 1;
}

export function planNativeMavenProbe(
  projectRoot: string,
  mountTargets: readonly JvmMountTarget[],
  config: SpecRuleConfig
): ProbeRunnerPlan | null {
  if (mountTargets.length === 0) return null;
  if (!mountTargets.every((m) => m.ext === '.java' || m.ext === '.kt')) return null;

  const isKotlin = mountTargets.every((m) => m.ext === '.kt');
  if (!isKotlin && mountTargets.some((m) => m.ext === '.kt')) return null; // No mixed .java/.kt

  // 1. Require unambiguous single-module root `pom.xml` (no explicit custom dir overrides)
  const explicitDirs = new Set(
    mountTargets.map((m) => m.targetDir).filter((d): d is string => Boolean(d))
  );
  if (explicitDirs.size > 0) return null;

  const discovered = discoverSingleModuleMavenProject(projectRoot, isKotlin);
  if (!discovered) return null;

  // 2. Validate probe classes & Java ASCII unicode escapes BEFORE checking host `mvn` binary
  const allClasses: JvmTypeDecl[] = [];
  for (const item of mountTargets) {
    allClasses.push(...extractJvmProbeTestClasses(item.raw, item.ext === '.kt'));
  }

  // 3. Block repo-wide class collisions BEFORE checking host `mvn` binary
  assertNoJvmClassCollision(projectRoot, allClasses);

  // 4. Resolve system Maven outside repository (`shell: false`, direct `java.exe` on Windows)
  const mvnTool = resolveSystemJvmToolOutsideRepo('mvn', projectRoot);
  if (!mvnTool) return null;

  const dtestExpr = buildMavenDtestFilter(allClasses);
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
  } catch (err) {
    cleanupMountedArtifacts(tempFiles, createdDirs);
    throw err;
  }

  const mvnArgs = ['-B', '-Duser.language=en', '-Duser.country=US'];
  if (/(?:^|\s)(?:-o|--offline)(?:\s|$)/.test(config.verification.testCommand ?? '')) {
    mvnArgs.push('-o');
  }
  mvnArgs.push('test', `-Dtest=${dtestExpr}`, '-DfailIfNoTests=true');

  return {
    command: `mvn ${mvnArgs.join(' ')}`,
    runnerKind: 'native',
    argv: { bin: mvnTool.exe, args: [...mvnTool.prefixArgs, ...mvnArgs] },
    tempFiles,
    createdDirs,
    env: buildJvmEnvStripOverlay(),
    isMavenNative: true
  };
}

export function resolveMavenPromoteDirRel(
  projectRoot: string,
  probeRelPath: string
): string | null {
  const lower = probeRelPath.toLowerCase();
  if (!lower.endsWith('.java') && !lower.endsWith('.kt')) return null;
  const isKotlin = lower.endsWith('.kt');
  const discovered = discoverSingleModuleMavenProject(projectRoot, isKotlin);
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

export interface ConfiguredJvmCommandInspection {
  isMavenTest: boolean;
  mavenQuiet: boolean;
  isGradleTest: boolean;
  hasRootGradleTest: boolean;
  gradleQuiet: boolean;
  gradleExcludedTest: boolean;
  gradleDryRun: boolean;
}

/**
 * Shell-aware subcommand tokenizer that concatenates intra-word quotes (`test""` -> `test`,
 * `-q""` -> `-q`, `gr"a"dle` -> `gradle`), splits compound commands on unquoted `&&`/`||`/`;`/`|`,
 * and strips leading `KEY=VAL` environment assignments so configured Maven/Gradle guards
 * cannot be bypassed by shell quoting or command chaining.
 */
export function parseShellSubcommands(command: string): string[][] {
  const subcommands: string[][] = [];
  let curTokens: string[] = [];
  let curTok = '';
  let hasTok = false;
  let inSingle = false;
  let inDouble = false;

  const flushToken = () => {
    if (hasTok) {
      curTokens.push(curTok);
      curTok = '';
      hasTok = false;
    }
  };
  const flushCmd = () => {
    flushToken();
    if (curTokens.length > 0) {
      subcommands.push(curTokens);
      curTokens = [];
    }
  };

  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    const next = command[i + 1] ?? '';
    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        curTok += ch;
      }
      hasTok = true;
      continue;
    }
    if (inDouble) {
      if (ch === '\\' && (next === '"' || next === '\\' || next === '$' || next === '`')) {
        curTok += next;
        i++;
      } else if (ch === '"') {
        inDouble = false;
      } else {
        curTok += ch;
      }
      hasTok = true;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      hasTok = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      hasTok = true;
      continue;
    }
    if (ch === '\\' && i + 1 < command.length && /[\s'"\\&|;]/.test(next)) {
      curTok += next;
      hasTok = true;
      i++;
      continue;
    }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      flushCmd();
      i++;
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '\n' || ch === '\r') {
      flushCmd();
      continue;
    }
    if (/\s/.test(ch)) {
      flushToken();
      continue;
    }
    curTok += ch;
    hasTok = true;
  }
  flushCmd();

  return subcommands
    .map((tokens) => {
      let idx = 0;
      if (tokens[idx]?.toLowerCase() === 'env') idx++;
      while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx]!)) idx++;
      return tokens.slice(idx);
    })
    .filter((t) => t.length > 0);
}

const MVN_VALUE_FLAGS_CFG = new Set([
  '-P', '-pl', '-f', '-s', '-gs', '-t', '-l', '-rf', '-T',
  '--file', '--settings', '--global-settings', '--projects',
  '--activate-profiles', '--toolchains', '--log-file', '--resume-from', '--threads'
]);

const GRADLE_VALUE_FLAGS_CFG = new Set([
  '-p', '-b', '-I', '-c', '-g', '-x', '-P', '-D',
  '--project-dir', '--build-file', '--init-script',
  '--settings-file', '--gradle-user-home', '--exclude-task', '--tests',
  '--project-prop', '--system-prop', '--include-build',
  '--console', '--warning-mode', '--max-workers', '--priority'
]);

export function inspectConfiguredJvmCommand(command: string): ConfiguredJvmCommandInspection {
  const result: ConfiguredJvmCommandInspection = {
    isMavenTest: false,
    mavenQuiet: false,
    isGradleTest: false,
    hasRootGradleTest: false,
    gradleQuiet: false,
    gradleExcludedTest: false,
    gradleDryRun: false
  };

  for (const tokens of parseShellSubcommands(command)) {
    const exeBase = path.posix.basename((tokens[0] ?? '').replace(/\\/g, '/')).toLowerCase();

    if (/^(?:mvn(?:\.(?:cmd|bat|exe))?|mvnw(?:\.(?:cmd|bat))?)$/.test(exeBase)) {
      let hasGoal = false;
      let hasQuiet = false;
      for (let i = 1; i < tokens.length; i++) {
        const tok = tokens[i]!;
        if (tok === '-q' || tok === '--quiet') {
          hasQuiet = true;
          continue;
        }
        if (MVN_VALUE_FLAGS_CFG.has(tok)) {
          i++;
          continue;
        }
        if (tok.startsWith('-')) continue;
        if (/^(?:test|verify|package|integration-test|surefire:test|failsafe:integration-test)$/i.test(tok)) {
          hasGoal = true;
        }
      }
      if (hasGoal) {
        result.isMavenTest = true;
        if (hasQuiet) result.mavenQuiet = true;
      }
      continue;
    }

    if (/^(?:gradle(?:\.(?:bat|cmd|exe))?|gradlew(?:\.(?:bat|cmd))?)$/.test(exeBase)) {
      let hasTask = false;
      let hasRootTask = false;
      let hasQuiet = false;
      let hasCustomProjectDir = false;
      let excludedTest = false;
      let dryRun = false;
      for (let i = 1; i < tokens.length; i++) {
        const tok = tokens[i]!;
        if (tok === '-q' || tok === '--quiet' || /^-Dorg\.gradle\.logging\.level=quiet$/i.test(tok)) {
          hasQuiet = true;
          continue;
        }
        if (tok === '-m' || tok === '--dry-run') {
          dryRun = true;
          continue;
        }
        if (tok === '-p' || tok === '--project-dir' || tok === '-b' || tok === '--build-file') {
          hasCustomProjectDir = true;
          i++;
          continue;
        }
        if (/^--(?:project-dir|build-file)=/i.test(tok)) {
          hasCustomProjectDir = true;
          continue;
        }
        if (tok === '-x' || tok === '--exclude-task') {
          const excluded = tokens[i + 1] ?? '';
          if (
            /^(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:test|check|build)$/i.test(excluded) ||
            /^(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:[a-z][A-Za-z0-9_]*Test|test[A-Z][A-Za-z0-9_]*)$/.test(
              excluded
            )
          ) {
            excludedTest = true;
          }
          i++;
          continue;
        }
        if (
          /^--exclude-task=(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:test|check|build)$/i.test(tok) ||
          /^--exclude-task=(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:[a-z][A-Za-z0-9_]*Test|test[A-Z][A-Za-z0-9_]*)$/.test(
            tok
          )
        ) {
          excludedTest = true;
          continue;
        }
        if (tok === '-D' || tok === '--system-prop') {
          const prop = tokens[i + 1] ?? '';
          if (/^org\.gradle\.logging\.level=quiet$/i.test(prop)) hasQuiet = true;
          i++;
          continue;
        }
        if (GRADLE_VALUE_FLAGS_CFG.has(tok)) {
          i++;
          continue;
        }
        if (tok.startsWith('-')) continue;
        if (
          /^(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:test|check|build)$/i.test(tok) ||
          /^(?:(?::?[A-Za-z0-9_.-]+:)+|:?)(?:[a-z][A-Za-z0-9_]*Test|test[A-Z][A-Za-z0-9_]*)$/.test(tok)
        ) {
          hasTask = true;
          if (/^:?(?:test|check|build)$/i.test(tok)) hasRootTask = true;
        }
      }
      if (hasTask) {
        result.isGradleTest = true;
        if (hasRootTask && !hasCustomProjectDir) result.hasRootGradleTest = true;
        if (hasQuiet) result.gradleQuiet = true;
        if (excludedTest) result.gradleExcludedTest = true;
        if (dryRun) result.gradleDryRun = true;
      }
    }
  }

  return result;
}
