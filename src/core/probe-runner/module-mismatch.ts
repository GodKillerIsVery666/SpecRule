import fs from 'node:fs';
import path from 'node:path';
import { SpecRuleError } from '../errors.js';
import { parseShellSubcommands } from './jvm-cmd-inspect.js';

const MVN_VALUE_FLAGS = new Set([
  '-P', '-pl', '-f', '-s', '-gs', '-t', '-l', '-rf', '-T',
  '--file', '--settings', '--global-settings', '--projects',
  '--activate-profiles', '--toolchains', '--log-file', '--resume-from', '--threads'
]);

const GRADLE_VALUE_FLAGS = new Set([
  '-p', '-b', '-I', '-c', '-g', '-x', '-P', '-D',
  '--project-dir', '--build-file', '--init-script',
  '--settings-file', '--gradle-user-home', '--exclude-task', '--tests',
  '--project-prop', '--system-prop', '--include-build',
  '--console', '--warning-mode', '--max-workers', '--priority'
]);

const DOTNET_TEST_VALUE_FLAGS = new Set([
  '-c', '--configuration', '-f', '--framework', '-r', '--runtime',
  '-o', '--output', '--filter', '-l', '--logger', '-s', '--settings',
  '--results-directory', '-v', '--verbosity', '-a', '--test-adapter-path',
  '--arch', '--os', '--artifacts-path', '--blame-hang-timeout',
  '--blame-hang-dumptype', '--blame-crash-dumptype', '--diag', '-d',
  '--environment', '-e', '--roll-forward', '--fx-version', '--runtimeconfig',
  '--depsfile', '--additionalprobingpath', '--additional-deps', '--source',
  '--configfile', '--property', '-p'
]);

const DOTNET_OPTIONAL_TL_FLAGS = new Set(['-tl', '--tl', '--terminal-logger']);
const DOTNET_OPTIONAL_TL_VALUES = new Set(['auto', 'on', 'off']);

const SHELL_WRAPPERS = new Set(['sh', 'bash', 'zsh', 'cmd', 'powershell', 'pwsh']);
const MVN_TEST_GOAL_RE =
  /^(?:test|verify|package|integration-test|surefire:test|failsafe:integration-test|(?:org\.apache\.maven\.plugins:)?maven-(?:surefire|failsafe)-plugin:(?:[^:\s]+:)?(?:test|integration-test))$/i;

function collectUnwrappedSubcommands(command: string, depth = 0): string[][] {
  if (depth > 3) return [];
  const out: string[][] = [];
  for (const tokens of parseShellSubcommands(command)) {
    const exeBase = path.posix
      .basename((tokens[0] ?? '').replace(/\\/g, '/'))
      .replace(/\.(?:exe|cmd|bat|ps1|sh)$/i, '')
      .toLowerCase();
    if (SHELL_WRAPPERS.has(exeBase)) {
      let unwrapped = false;
      for (let i = 1; i < tokens.length; i++) {
        const flag = tokens[i]!.toLowerCase();
        if (flag === '-c' || flag === '-lc' || flag === '/c' || flag === '-command') {
          const inner = tokens.slice(i + 1).join(' ');
          if (inner) {
            out.push(...collectUnwrappedSubcommands(inner, depth + 1));
            unwrapped = true;
          }
          break;
        }
      }
      if (unwrapped) continue;
    }
    out.push(tokens);
  }
  return out;
}

function normalizeRelPrefix(raw: string): string {
  const collapsed = path.posix
    .normalize(raw.trim().replace(/\\/g, '/'))
    .replace(/^(?:\.\/)+/, '')
    .replace(/\/+$/, '');
  const norm = collapsed === '.' ? '' : collapsed;
  return process.platform === 'win32' || process.platform === 'darwin'
    ? norm.toLowerCase()
    : norm;
}

function isRelPathUnderPrefix(relDirPosix: string, prefixPosix: string): boolean {
  const rel = normalizeRelPrefix(relDirPosix);
  const pre = normalizeRelPrefix(prefixPosix);
  if (!pre) return true;
  if (pre === '..' || pre.startsWith('../') || rel === '..' || rel.startsWith('../')) {
    return false;
  }
  return rel === pre || rel.startsWith(`${pre}/`);
}

interface MavenArtifactSelector {
  rootPrefix: string;
  artifact: string;
}

function matchesArtifactSelector(relDirPosix: string, selector: MavenArtifactSelector): boolean {
  const rel = normalizeRelPrefix(relDirPosix);
  const root = normalizeRelPrefix(selector.rootPrefix);
  const art = normalizeRelPrefix(selector.artifact);
  if (!art) return false;
  let scopedRel = rel;
  if (root) {
    if (!isRelPathUnderPrefix(rel, root)) return false;
    scopedRel = rel === root ? '' : rel.slice(root.length + 1);
  }
  if (isRelPathUnderPrefix(scopedRel, art)) return true;
  const segs = scopedRel.split('/').filter(Boolean);
  const nonModuleLeaf = new Set(['src', 'test', 'tests', 'java', 'kotlin', 'main']);
  for (let idx = 0; idx < segs.length; idx++) {
    const seg = segs[idx]!;
    if (seg === art) return true;
    if (nonModuleLeaf.has(seg)) break;
  }
  return false;
}

function extractMavenScopedPrefixes(tokens: readonly string[]): {
  isMavenTest: boolean;
  unscoped: boolean;
  prefixes: string[];
  artifactSelectors: MavenArtifactSelector[];
  excludedPrefixes: string[];
  excludedArtifactSelectors: MavenArtifactSelector[];
} {
  let isMavenTest = false;
  let hasAlsoMake = false;
  let pomFileDir = '';
  const rawProjects: string[] = [];

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok === '-am' || tok === '--also-make' || tok === '-amd' || tok === '--also-make-dependents') {
      hasAlsoMake = true;
      continue;
    }
    if ((tok === '-pl' || tok === '--projects') && i + 1 < tokens.length) {
      rawProjects.push(tokens[++i]!);
      continue;
    }
    if (/^(?:-pl|--projects)=/.test(tok)) {
      rawProjects.push(tok.replace(/^(?:-pl|--projects)=/, ''));
      continue;
    }
    if ((tok === '-f' || tok === '--file') && i + 1 < tokens.length) {
      const fVal = tokens[++i]!.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
      const dir = /\.xml$/i.test(fVal) ? path.posix.dirname(fVal) : fVal;
      const normDir = normalizeRelPrefix(dir);
      if (normDir) pomFileDir = normDir;
      continue;
    }
    if (/^(?:-f|--file)=/.test(tok)) {
      const fVal = tok.replace(/^(?:-f|--file)=/, '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
      const dir = /\.xml$/i.test(fVal) ? path.posix.dirname(fVal) : fVal;
      const normDir = normalizeRelPrefix(dir);
      if (normDir) pomFileDir = normDir;
      continue;
    }
    if (MVN_VALUE_FLAGS.has(tok)) {
      i++;
      continue;
    }
    if (tok.startsWith('-')) continue;
    if (MVN_TEST_GOAL_RE.test(tok)) {
      isMavenTest = true;
    }
  }

  if (!isMavenTest) {
    return {
      isMavenTest: false,
      unscoped: false,
      prefixes: [],
      artifactSelectors: [],
      excludedPrefixes: [],
      excludedArtifactSelectors: []
    };
  }
  if (hasAlsoMake) {
    return {
      isMavenTest: true,
      unscoped: true,
      prefixes: [],
      artifactSelectors: [],
      excludedPrefixes: [],
      excludedArtifactSelectors: []
    };
  }
  if (rawProjects.length === 0) {
    return pomFileDir
      ? {
          isMavenTest: true,
          unscoped: false,
          prefixes: [pomFileDir],
          artifactSelectors: [],
          excludedPrefixes: [],
          excludedArtifactSelectors: []
        }
      : {
          isMavenTest: true,
          unscoped: true,
          prefixes: [],
          artifactSelectors: [],
          excludedPrefixes: [],
          excludedArtifactSelectors: []
        };
  }

  const prefixes: string[] = [];
  const artifactSelectors: MavenArtifactSelector[] = [];
  const excludedPrefixes: string[] = [];
  const excludedArtifactSelectors: MavenArtifactSelector[] = [];
  let hasRelaxedGav = false;

  for (const list of rawProjects) {
    for (const part of list.split(',')) {
      const item = part.trim();
      if (!item) continue;
      if (item.startsWith('!') || item.startsWith('^')) {
        const ex = item.slice(1).trim();
        if (!ex) continue;
        if (ex.startsWith(':') && !ex.slice(1).includes(':')) {
          const art = normalizeRelPrefix(ex.slice(1));
          if (art) excludedArtifactSelectors.push({ rootPrefix: pomFileDir, artifact: art });
        } else if (!ex.includes(':')) {
          const normEx = normalizeRelPrefix(ex);
          if (normEx) excludedPrefixes.push(pomFileDir ? `${pomFileDir}/${normEx}` : normEx);
        }
        continue;
      }
      if (item.startsWith(':') && !item.slice(1).includes(':')) {
        const art = normalizeRelPrefix(item.slice(1));
        if (art) artifactSelectors.push({ rootPrefix: pomFileDir, artifact: art });
        continue;
      }
      if (item.includes(':')) {
        hasRelaxedGav = true;
        continue;
      }
      const clean = normalizeRelPrefix(item);
      if (!clean) {
        return {
          isMavenTest: true,
          unscoped: true,
          prefixes: [],
          artifactSelectors: [],
          excludedPrefixes,
          excludedArtifactSelectors
        };
      }
      prefixes.push(pomFileDir ? `${pomFileDir}/${clean}` : clean);
    }
  }

  if (hasRelaxedGav || (prefixes.length === 0 && artifactSelectors.length === 0)) {
    return {
      isMavenTest: true,
      unscoped: true,
      prefixes: [],
      artifactSelectors: [],
      excludedPrefixes,
      excludedArtifactSelectors
    };
  }
  return {
    isMavenTest: true,
    unscoped: false,
    prefixes,
    artifactSelectors,
    excludedPrefixes,
    excludedArtifactSelectors
  };
}

function extractGradleScopedPrefixes(tokens: readonly string[]): {
  isGradleTest: boolean;
  unscoped: boolean;
  prefixes: string[];
} {
  let isGradleTest = false;
  let hasUnscopedRootTask = false;
  let projectDir = '';
  const taskModules: string[] = [];
  const taskLeafRe = '(?:tests?|check|build|[a-z][A-Za-z0-9_]*Tests?|tests?[A-Z][A-Za-z0-9_]*)';
  const rootTaskRe = new RegExp(`^:?${taskLeafRe}$`);
  const subTaskRe = new RegExp(`^((?::?[A-Za-z0-9_.-]+)+):${taskLeafRe}$`);

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if ((tok === '-p' || tok === '--project-dir') && i + 1 < tokens.length) {
      const dir = normalizeRelPrefix(tokens[++i]!);
      if (dir) projectDir = dir;
      continue;
    }
    if (/^--project-dir=/i.test(tok)) {
      const dir = normalizeRelPrefix(tok.replace(/^--project-dir=/i, ''));
      if (dir) projectDir = dir;
      continue;
    }
    if (GRADLE_VALUE_FLAGS.has(tok)) {
      i++;
      continue;
    }
    if (tok.startsWith('-')) continue;
    if (rootTaskRe.test(tok)) {
      isGradleTest = true;
      if (!projectDir) hasUnscopedRootTask = true;
      continue;
    }
    const subMatch = tok.match(subTaskRe);
    if (subMatch) {
      isGradleTest = true;
      const modRel = normalizeRelPrefix(subMatch[1]!.replace(/^:+/, '').replace(/:/g, '/'));
      if (modRel) {
        taskModules.push(projectDir ? `${projectDir}/${modRel}` : modRel);
      }
    }
  }

  if (!isGradleTest) return { isGradleTest: false, unscoped: false, prefixes: [] };
  if (hasUnscopedRootTask) return { isGradleTest: true, unscoped: true, prefixes: [] };
  if (taskModules.length === 0 && projectDir) {
    return { isGradleTest: true, unscoped: false, prefixes: [projectDir] };
  }
  return taskModules.length > 0
    ? { isGradleTest: true, unscoped: false, prefixes: taskModules }
    : { isGradleTest: true, unscoped: true, prefixes: [] };
}

function normalizeAbsPosix(raw: string): string {
  let target = raw.trim();
  try {
    if (fs.existsSync(target)) target = fs.realpathSync.native(target);
  } catch {
    // Keep lexical path when non-existent
  }
  let posix = target.replace(/\\/g, '/');
  if (/^\/{1,2}\?\/UNC\//i.test(posix)) {
    posix = `//${posix.replace(/^\/{1,2}\?\/UNC\//i, '')}`;
  } else if (/^\/{1,2}\?\/[A-Za-z]:\//.test(posix)) {
    posix = posix.replace(/^\/{1,2}\?\//, '');
  }
  const norm = path.posix.normalize(posix).replace(/\/+$/, '') || '/';
  return process.platform === 'win32' || process.platform === 'darwin' ? norm.toLowerCase() : norm;
}

function isAbsPrefixMatchingRelDir(absDir: string, relTargetDir: string): boolean {
  const abs = normalizeAbsPosix(absDir);
  const rel = normalizeRelPrefix(relTargetDir);
  if (!rel) return true;
  const relSegs = rel.split('/').filter(Boolean);
  for (let len = 1; len <= relSegs.length; len++) {
    const sub = relSegs.slice(0, len).join('/');
    if (abs.endsWith(`/${sub}`)) return true;
  }
  return false;
}

function extractDotnetScopedPrefixes(
  tokens: readonly string[],
  projectRoot?: string
): {
  isDotnetTest: boolean;
  unscoped: boolean;
  prefixes: string[];
  absPrefixes: string[];
  externalMismatch: boolean;
} {
  let subIdx = 1;
  while (subIdx < tokens.length && tokens[subIdx]!.startsWith('-')) {
    const flag = tokens[subIdx]!.toLowerCase();
    subIdx++;
    if (DOTNET_TEST_VALUE_FLAGS.has(flag) && subIdx < tokens.length) {
      subIdx++;
    } else if (
      DOTNET_OPTIONAL_TL_FLAGS.has(flag) &&
      subIdx < tokens.length &&
      DOTNET_OPTIONAL_TL_VALUES.has(tokens[subIdx]!.toLowerCase())
    ) {
      subIdx++;
    }
  }
  if ((tokens[subIdx] ?? '').toLowerCase() !== 'test') {
    return { isDotnetTest: false, unscoped: false, prefixes: [], absPrefixes: [], externalMismatch: false };
  }
  const prefixes: string[] = [];
  const absPrefixes: string[] = [];
  let externalMismatch = false;
  let hasNonProjectTarget = false;
  const normRoot = projectRoot ? normalizeAbsPosix(projectRoot) : null;

  for (let i = subIdx + 1; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const lowTok = tok.toLowerCase();
    if (DOTNET_TEST_VALUE_FLAGS.has(lowTok)) {
      i++;
      continue;
    }
    if (DOTNET_OPTIONAL_TL_FLAGS.has(lowTok)) {
      if (i + 1 < tokens.length && DOTNET_OPTIONAL_TL_VALUES.has(tokens[i + 1]!.toLowerCase())) {
        i++;
      }
      continue;
    }
    const isPosixFsPath =
      tok.startsWith('/') &&
      (/\.(?:cs|fs|vb)proj$/i.test(tok) ||
        /\.(?:sln|slnx|dll|exe)$/i.test(tok) ||
        (tok.slice(1).includes('/') && !/^\/[^/]*:/.test(tok)));
    const isWinRootOrUnc = tok.startsWith('\\');
    if (tok.startsWith('-') || (tok.startsWith('/') && !isPosixFsPath)) continue;
    const posix = tok.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
    if (/\.(?:sln|slnx|dll|exe)$/i.test(posix)) {
      hasNonProjectTarget = true;
    } else if (isPosixFsPath || isWinRootOrUnc || /^[A-Za-z]:\//.test(posix)) {
      const absDir = normalizeAbsPosix(/\.(?:cs|fs|vb)proj$/i.test(posix) ? path.posix.dirname(posix) : posix);
      if (normRoot) {
        if (absDir === normRoot) {
          hasNonProjectTarget = true;
        } else if (absDir.startsWith(`${normRoot}/`)) {
          prefixes.push(normalizeRelPrefix(absDir.slice(normRoot.length + 1)));
        } else {
          externalMismatch = true;
          absPrefixes.push(absDir);
        }
      } else {
        absPrefixes.push(absDir);
      }
    } else if (/\.(?:cs|fs|vb)proj$/i.test(posix)) {
      const dir = normalizeRelPrefix(path.posix.dirname(posix));
      if (!dir) {
        hasNonProjectTarget = true;
      } else {
        prefixes.push(dir);
      }
    } else {
      const dir = normalizeRelPrefix(posix);
      if (!dir) {
        hasNonProjectTarget = true;
      } else {
        prefixes.push(dir);
      }
    }
  }

  if (hasNonProjectTarget || (prefixes.length === 0 && absPrefixes.length === 0)) {
    return { isDotnetTest: true, unscoped: true, prefixes: [], absPrefixes: [], externalMismatch: false };
  }
  return { isDotnetTest: true, unscoped: false, prefixes, absPrefixes, externalMismatch };
}

/**
 * Fail-closed check when an explicit `// specrule-probe-dir: <dir>` directive is paired with a
 * `configured` multi-module Maven (`-pl`), Gradle (`:<mod>:test`), or C# (`dotnet test <Proj.csproj>`)
 * `probeCommand` targeting a different subproject/module. Unscoped root commands never false-positive.
 */
export function assertProbeDirMatchesConfiguredCommand(
  command: string,
  relTargetDir: string,
  ext: string,
  projectRoot?: string
): void {
  const lowExt = ext.toLowerCase();
  const isJvm = lowExt === '.java' || lowExt === '.kt';
  const isCs = lowExt === '.cs';
  if (!isJvm && !isCs) return;

  const subcommands = collectUnwrappedSubcommands(command);
  const collectedPrefixes: string[] = [];
  const collectedAbsPrefixes: string[] = [];
  const collectedArtifacts: MavenArtifactSelector[] = [];
  const excludedPrefixes: string[] = [];
  const excludedArtifacts: MavenArtifactSelector[] = [];
  let hasUnscopedRunner = false;
  let hasExternalMismatch = false;
  let stackLabel = '';

  for (const tokens of subcommands) {
    const exeBase = path.posix.basename((tokens[0] ?? '').replace(/\\/g, '/')).toLowerCase();
    if (isJvm && /^(?:mvn(?:\.(?:cmd|bat|exe))?|mvnw(?:\.(?:cmd|bat))?)$/.test(exeBase)) {
      const mvn = extractMavenScopedPrefixes(tokens);
      if (mvn.isMavenTest) {
        stackLabel = stackLabel || 'Maven';
        excludedPrefixes.push(...mvn.excludedPrefixes);
        excludedArtifacts.push(...mvn.excludedArtifactSelectors);
        if (mvn.unscoped) hasUnscopedRunner = true;
        else {
          collectedPrefixes.push(...mvn.prefixes);
          collectedArtifacts.push(...mvn.artifactSelectors);
        }
      }
    } else if (isJvm && /^(?:gradle(?:\.(?:bat|cmd|exe))?|gradlew(?:\.(?:bat|cmd))?)$/.test(exeBase)) {
      const gr = extractGradleScopedPrefixes(tokens);
      if (gr.isGradleTest) {
        stackLabel = stackLabel || 'Gradle';
        if (gr.unscoped) hasUnscopedRunner = true;
        else collectedPrefixes.push(...gr.prefixes);
      }
    } else if (isCs && /^dotnet(?:\.exe)?$/.test(exeBase)) {
      const dn = extractDotnetScopedPrefixes(tokens, projectRoot);
      if (dn.isDotnetTest) {
        stackLabel = stackLabel || 'dotnet test';
        if (dn.unscoped) hasUnscopedRunner = true;
        else {
          collectedPrefixes.push(...dn.prefixes);
          collectedAbsPrefixes.push(...dn.absPrefixes);
          if (dn.externalMismatch) hasExternalMismatch = true;
        }
      }
    }
  }

  if (
    excludedPrefixes.some((ex) => isRelPathUnderPrefix(relTargetDir, ex)) ||
    excludedArtifacts.some((art) => matchesArtifactSelector(relTargetDir, art))
  ) {
    const excludedList = [
      ...excludedPrefixes,
      ...excludedArtifacts.map((a) => (a.rootPrefix ? `${a.rootPrefix}/:${a.artifact}` : `:${a.artifact}`))
    ];
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Probe target dir "${relTargetDir}" is explicitly excluded by configured ${stackLabel || 'Maven'} probeCommand (${excludedList.join(', ')}).`
    );
  }
  if (
    hasUnscopedRunner ||
    (collectedPrefixes.length === 0 && collectedAbsPrefixes.length === 0 && collectedArtifacts.length === 0)
  ) {
    return;
  }
  const matchedPrefix = collectedPrefixes.some((prefix) => isRelPathUnderPrefix(relTargetDir, prefix));
  const matchedAbsPrefix =
    !hasExternalMismatch &&
    collectedAbsPrefixes.some((abs) => isAbsPrefixMatchingRelDir(abs, relTargetDir));
  const matchedArtifact = collectedArtifacts.some((art) => matchesArtifactSelector(relTargetDir, art));
  if (!matchedPrefix && !matchedAbsPrefix && !matchedArtifact) {
    const expected = [
      ...collectedPrefixes,
      ...collectedAbsPrefixes,
      ...collectedArtifacts.map((a) => (a.rootPrefix ? `${a.rootPrefix}/:${a.artifact}` : `:${a.artifact}`))
    ];
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Probe target dir "${relTargetDir}" does not match configured ${stackLabel} probeCommand module scope (${expected.join(', ')}). Update // specrule-probe-dir or verification.probeCommand.`
    );
  }
}
