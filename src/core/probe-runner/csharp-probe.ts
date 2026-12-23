import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SpecRuleError } from '../errors.js';
import { toPosixPath } from '../paths.js';
import { resolveSystemExecutableOutsideRepo } from '../red-receipt/driver-specializers.js';
import {
  extractCSharpProbeTestClasses,
  extractCSharpTypesWithNamespaces,
  maskCSharpCommentsAndStrings,
  SAFE_CS_FQN_RE,
  type CSharpTypeDecl
} from './csharp-lexer.js';
import {
  cleanupMountedArtifacts,
  computeMountedFileName,
  copyProbeExclusively
} from './mount-helpers.js';
import { type ProbeRunnerPlan } from './types.js';

export {
  extractCSharpProbeTestClasses,
  extractCSharpTypesWithNamespaces,
  maskCSharpCommentsAndStrings,
  type CSharpTypeDecl
};

export interface DiscoveredCSharpTestProject {
  projAbs: string;
  projRel: string;
  targetDir: string;
}

export interface CSharpMountTarget {
  rel: string;
  abs: string;
  raw: string;
  targetDir: string | null;
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'specrule',
  'bin',
  'obj',
  'dist',
  'build',
  'target',
  '.vs',
  '.idea',
  '.vscode',
  'packages'
]);

const PROD_SCAN_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'specrule',
  'bin',
  'obj',
  'dist',
  'build',
  'target',
  '.vs',
  'tests',
  'test',
  '__tests__',
  'docs',
  'scripts'
]);

const CS_TEST_PACKAGE_RE =
  /<PackageReference\b[^>]*\bInclude\s*=\s*["'](?:Microsoft\.NET\.Test\.Sdk|xunit(?:\.v3)?|NUnit|MSTest(?:\.TestFramework)?|TUnit)["']/i;
const DISABLED_DEFAULT_ITEMS_RE =
  /<EnableDefault(?:Compile)?Items\b[^>]*>\s*false\s*<\/EnableDefault(?:Compile)?Items\s*>/i;
const COMPILE_REMOVE_CS_RE = /<Compile\b[^>]*\bRemove\s*=\s*["'][^"']*\.cs[^"']*["']/i;

export const DOTNET_EN_LOCALE_ENV: NodeJS.ProcessEnv = {
  DOTNET_CLI_UI_LANGUAGE: 'en',
  VSLANG: '1033'
};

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

export function isSdkStyleTestCsproj(csprojRaw: string): boolean {
  const noXmlComments = csprojRaw.replace(/<!--[\s\S]*?-->/g, ' ');
  if (!/<Project\b[^>]*\bSdk\s*=\s*["'][^"']+["']/i.test(noXmlComments)) {
    return false;
  }
  if (DISABLED_DEFAULT_ITEMS_RE.test(noXmlComments)) {
    return false;
  }
  if (COMPILE_REMOVE_CS_RE.test(noXmlComments)) {
    return false;
  }
  if (/<IsTestProject\b[^>]*>\s*false\s*<\/IsTestProject\s*>/i.test(noXmlComments)) {
    return false;
  }
  return (
    /<IsTestProject\b[^>]*>\s*true\s*<\/IsTestProject\s*>/i.test(noXmlComments) ||
    CS_TEST_PACKAGE_RE.test(noXmlComments)
  );
}

function hasDisablingDirectoryBuildProps(rootReal: string, projDir: string): boolean {
  let cur = path.resolve(projDir);
  const normRoot = normalizeForCmp(rootReal);
  const visited = new Set<string>();
  for (let depth = 0; depth < 16; depth++) {
    if (!isInsideRealRoot(rootReal, cur)) break;
    let curReal: string;
    try {
      curReal = fs.realpathSync.native(cur);
    } catch {
      return true;
    }
    const curKey = normalizeForCmp(curReal);
    if (visited.has(curKey)) return true; // Cycle guard
    visited.add(curKey);
    const propsPath = path.join(cur, 'Directory.Build.props');
    try {
      const lst = fs.lstatSync(propsPath);
      if (lst.isSymbolicLink() || !lst.isFile()) return true;
      if (!isInsideRealRoot(rootReal, propsPath)) return true;
      const raw = fs.readFileSync(propsPath, 'utf8').replace(/<!--[\s\S]*?-->/g, ' ');
      if (DISABLED_DEFAULT_ITEMS_RE.test(raw) || COMPILE_REMOVE_CS_RE.test(raw)) {
        return true;
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') return true;
    }
    if (curKey === normRoot) break;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return false;
}

function hasUnsafeDotnetProjectPathSegment(relPosix: string): boolean {
  if (!relPosix || relPosix.startsWith('/') || relPosix.includes('..')) return true;
  return relPosix.split('/').some((seg) => !seg || seg.startsWith('-') || seg.startsWith('@'));
}

export function discoverSingleCSharpTestProject(
  projectRoot: string,
  explicitTargetDir: string | null
): DiscoveredCSharpTestProject | null {
  let rootReal: string;
  try {
    rootReal = fs.realpathSync.native(projectRoot);
  } catch {
    return null;
  }

  const checkCsproj = (absPath: string): DiscoveredCSharpTestProject | null => {
    try {
      const lst = fs.lstatSync(absPath);
      if (lst.isSymbolicLink() || !lst.isFile()) return null;
      if (!isInsideRealRoot(rootReal, absPath)) return null;
      const projRel = toPosixPath(path.relative(projectRoot, absPath));
      if (hasUnsafeDotnetProjectPathSegment(projRel)) return null;
      const raw = fs.readFileSync(absPath, 'utf8');
      if (!isSdkStyleTestCsproj(raw)) return null;
      const targetDir = path.dirname(absPath);
      if (hasDisablingDirectoryBuildProps(rootReal, targetDir)) return null;
      return { projAbs: absPath, projRel, targetDir };
    } catch {
      return null;
    }
  };

  if (explicitTargetDir) {
    try {
      const dirLst = fs.lstatSync(explicitTargetDir);
      if (dirLst.isSymbolicLink() || !dirLst.isDirectory()) return null;
    } catch {
      return null;
    }
    if (!isInsideRealRoot(rootReal, explicitTargetDir)) return null;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(explicitTargetDir, { withFileTypes: true });
    } catch {
      return null;
    }
    const matches: DiscoveredCSharpTestProject[] = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isFile() || !entry.name.toLowerCase().endsWith('.csproj')) {
        continue;
      }
      const hit = checkCsproj(path.join(explicitTargetDir, entry.name));
      if (hit) matches.push(hit);
    }
    return matches.length === 1 ? matches[0]! : null;
  }

  const matches: DiscoveredCSharpTestProject[] = [];
  const stack: Array<{ dir: string; depth: number }> = [{ dir: projectRoot, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop()!;
    if (depth > 5) continue;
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
        if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name.toLowerCase())) continue;
        if (!isInsideRealRoot(rootReal, abs)) continue;
        stack.push({ dir: abs, depth: depth + 1 });
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.csproj')) {
        const hit = checkCsproj(abs);
        if (hit) {
          matches.push(hit);
          if (matches.length > 1) return null; // Fail-closed immediately on ambiguity
        }
      }
    }
  }
  return matches.length === 1 ? matches[0]! : null;
}

export function assertNoCSharpClassCollision(
  projectRoot: string,
  targetDir: string,
  probeClasses: readonly CSharpTypeDecl[]
): void {
  let rootReal: string;
  try {
    rootReal = fs.realpathSync.native(projectRoot);
  } catch {
    return;
  }
  const existingTypes: CSharpTypeDecl[] = [];
  const visited = new Set<string>();
  const scanRoots = [targetDir, projectRoot];
  for (const startDir of scanRoots) {
    if (!startDir || !fs.existsSync(startDir) || !isInsideRealRoot(rootReal, startDir)) continue;
    const stack: Array<{ dir: string; depth: number }> = [{ dir: startDir, depth: 0 }];
    while (stack.length > 0) {
      const { dir, depth } = stack.pop()!;
      if (depth > 8) continue;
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
          if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name.toLowerCase())) continue;
          if (!isInsideRealRoot(rootReal, abs)) continue;
          stack.push({ dir: abs, depth: depth + 1 });
        } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.cs')) {
          if (!isInsideRealRoot(rootReal, abs)) continue;
          try {
            const raw = fs.readFileSync(abs, 'utf8');
            existingTypes.push(...extractCSharpTypesWithNamespaces(raw).types);
          } catch {
            // Ignore unreadable sibling file
          }
        }
      }
    }
  }

  const relDir = toPosixPath(path.relative(projectRoot, targetDir)) || '.';
  for (const pc of probeClasses) {
    const pcNameLower = pc.name.toLowerCase();
    const pcFqnLower = pc.fqn.toLowerCase();
    for (const ex of existingTypes) {
      const exNameLower = ex.name.toLowerCase();
      const exFqnLower = ex.fqn.toLowerCase();
      if (
        exNameLower === pcNameLower ||
        exNameLower.endsWith(pcNameLower) ||
        exFqnLower === pcFqnLower ||
        exFqnLower.endsWith(`.${pcFqnLower}`) ||
        exFqnLower.includes(pcFqnLower)
      ) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: C# probe class "${pc.fqn}" collides with existing type "${ex.fqn}" in "${relDir}". Use a distinct probe class name (e.g. SrProbeAdversarialTests) so the --filter cannot match implementer tests.`
        );
      }
    }
  }
}

export function buildDotnetProbeFilter(probeClasses: readonly CSharpTypeDecl[]): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const cls of probeClasses) {
    if (!SAFE_CS_FQN_RE.test(cls.fqn)) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Invalid C# probe filter class "${cls.fqn}".`
      );
    }
    if (seen.has(cls.fqn)) continue;
    seen.add(cls.fqn);
    parts.push(`FullyQualifiedName~${cls.fqn}.`);
  }
  return parts.join('|');
}

/**
 * Strictly parses anchored official `dotnet test` / VSTest / Microsoft.Testing.Platform
 * summary lines so `#warning Passed: 1` compiler warnings and skipped-only runs (`Total tests: 2`
 * + `Skipped: 2` or `Skipped! - Failed: 0, Passed: 0, Skipped: 2`) can NEVER spoof a pass.
 */
export function isDotnetZeroTestOutput(output: string): boolean {
  const lines = output.replace(/\r\n/g, '\n').split('\n');
  let sawValidPassSummary = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/No test matches the given testcase filter/i.test(line)) return true;
    if (/^Total tests:\s*0$/i.test(line)) return true;
    if (/^Failed!\s*-\s*Failed:\s*\d+,\s*Passed:\s*\d+/i.test(line)) return true;
    if (/^Skipped!\s*-\s*Failed:\s*\d+,\s*Passed:\s*0,\s*Skipped:\s*\d+/i.test(line)) return true;
    if (/^Test run summary:\s*Failed!/i.test(line)) return true;
    if (/^Failed:\s*[1-9]\d*$/i.test(line)) return true;
    if (/^Passed:\s*0$/i.test(line)) return true;

    if (
      /^Passed!\s*-\s*Failed:\s*0,\s*Passed:\s*[1-9]\d*,\s*Skipped:\s*\d+,\s*Total:\s*[1-9]\d*(?:\b|,|$)/i.test(
        line
      )
    ) {
      sawValidPassSummary = true;
      continue;
    }

    if (/^Passed:\s*[1-9]\d*$/i.test(line)) {
      sawValidPassSummary = true;
      continue;
    }

    if (
      /^Test run summary:\s*Passed!\s*-\s*total:\s*[1-9]\d*,\s*failed:\s*0,\s*succeeded:\s*[1-9]\d*\b/i.test(
        line
      )
    ) {
      sawValidPassSummary = true;
      continue;
    }
  }

  return !sawValidPassSummary;
}

function directoryHasTestCsproj(dir: string, rootReal: string): boolean {
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || !entry.isFile() || !entry.name.toLowerCase().endsWith('.csproj')) {
        continue;
      }
      const abs = path.join(dir, entry.name);
      if (!isInsideRealRoot(rootReal, abs)) continue;
      if (isSdkStyleTestCsproj(fs.readFileSync(abs, 'utf8'))) return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function collectCSharpProdTypeNames(projectRoot: string): string[] {
  let rootReal: string;
  try {
    rootReal = fs.realpathSync.native(projectRoot);
  } catch {
    return [];
  }
  const names = new Set<string>();
  const scanRoots = [
    path.join(projectRoot, 'src'),
    path.join(projectRoot, 'lib'),
    path.join(projectRoot, 'app'),
    path.join(projectRoot, 'Assets', 'Scripts'),
    projectRoot
  ];
  const visited = new Set<string>();

  for (const startDir of scanRoots) {
    if (!fs.existsSync(startDir) || !isInsideRealRoot(rootReal, startDir)) continue;
    const stack: Array<{ dir: string; depth: number }> = [{ dir: startDir, depth: 0 }];
    while (stack.length > 0) {
      const { dir, depth } = stack.pop()!;
      if (depth > 5) continue;
      let realDir: string;
      try {
        realDir = fs.realpathSync.native(dir);
      } catch {
        continue;
      }
      const key = normalizeForCmp(realDir);
      if (visited.has(key)) continue;
      visited.add(key);

      const baseName = path.basename(dir);
      if (dir !== projectRoot && /(?:\.|^)(?:tests?|specs?)$/i.test(baseName)) continue;
      if (dir !== projectRoot && directoryHasTestCsproj(dir, rootReal)) continue;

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
          if (
            entry.name.startsWith('.') ||
            PROD_SCAN_SKIP_DIRS.has(entry.name.toLowerCase()) ||
            /\.(?:tests?|specs?)$/i.test(entry.name)
          ) {
            continue;
          }
          if (!isInsideRealRoot(rootReal, abs)) continue;
          stack.push({ dir: abs, depth: depth + 1 });
        } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.cs')) {
          if (/(?:Tests?|Spec|UnitTest\d*|TestHelper[A-Za-z0-9_]*)\.cs$/i.test(entry.name)) {
            continue;
          }
          if (!isInsideRealRoot(rootReal, abs)) continue;
          try {
            const raw = fs.readFileSync(abs, 'utf8');
            for (const t of extractCSharpTypesWithNamespaces(raw).types) {
              if (t.name.length >= 2) names.add(t.name);
            }
          } catch {
            // Ignore unreadable C# source
          }
        }
      }
    }
  }

  return Array.from(names);
}

export function planNativeCSharpProbe(
  projectRoot: string,
  mountTargets: readonly CSharpMountTarget[]
): ProbeRunnerPlan | null {
  if (mountTargets.length === 0) return null;

  // 1. Resolve unambiguous single SDK-style test `.csproj` first so repos without a test project
  //    or with multi-project ambiguity fail closed to `PROBE_RUNNER_REQUIRED`.
  const explicitDirs = new Set(
    mountTargets.map((m) => m.targetDir).filter((d): d is string => Boolean(d))
  );
  if (explicitDirs.size > 1) return null;
  const explicitDir = explicitDirs.size === 1 ? Array.from(explicitDirs)[0]! : null;
  const discovered = discoverSingleCSharpTestProject(projectRoot, explicitDir);
  if (!discovered) return null;

  // 2. Validate probe classes (fail-closed on partial / missing concrete class regardless of host SDK)
  const allClasses: CSharpTypeDecl[] = [];
  for (const item of mountTargets) {
    allClasses.push(...extractCSharpProbeTestClasses(item.raw));
  }

  // 3. Block class-name / suffix / FQN collisions with existing tests in the target test project
  assertNoCSharpClassCollision(projectRoot, discovered.targetDir, allClasses);

  const dotnetExe = resolveSystemExecutableOutsideRepo('dotnet', projectRoot);
  if (!dotnetExe) return null;

  const filterExpr = buildDotnetProbeFilter(allClasses);
  const tempFiles: string[] = [];
  try {
    for (const item of mountTargets) {
      const randHex = crypto.randomBytes(3).toString('hex');
      const fileName = computeMountedFileName('.cs', item.raw, randHex);
      const tmpAbs = copyProbeExclusively(projectRoot, item.abs, discovered.targetDir, fileName);
      tempFiles.push(tmpAbs);
    }
  } catch (err) {
    cleanupMountedArtifacts(tempFiles, []);
    throw err;
  }

  const safeProjArg = `./${discovered.projRel}`;
  const args = ['test', safeProjArg, '--nologo'];
  if (fs.existsSync(path.join(discovered.targetDir, 'obj', 'project.assets.json'))) {
    args.push('--no-restore');
  }
  args.push('--filter', filterExpr);

  return {
    command: `dotnet ${args.join(' ')}`,
    runnerKind: 'native',
    argv: { bin: dotnetExe, args },
    tempFiles,
    createdDirs: [],
    env: DOTNET_EN_LOCALE_ENV,
    isDotnetNative: true
  };
}
