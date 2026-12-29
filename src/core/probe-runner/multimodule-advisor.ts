import fs from 'node:fs';
import path from 'node:path';
import { toPosixPath } from '../paths.js';
import { detectCargoVirtualWorkspace } from './cargo-workspace-advisor.js';

export type MultiModuleKind =
  | 'maven-multi-module'
  | 'gradle-multi-project'
  | 'csharp-multi-project'
  | 'csharp-unity'
  | 'cmake-cpp'
  | 'cargo-virtual-workspace';

export interface MultiModuleCandidate {
  label: string;
  probeTargetDir: string;
  probeCommand: string;
}

export interface MultiModuleManualProbeAdvice {
  detected: boolean;
  kind: MultiModuleKind | null;
  sourceFile: string | null;
  candidates: MultiModuleCandidate[];
  yamlSnippet: string;
  summary: string;
}

const MAX_MANIFEST_BYTES = 512 * 1024;
const MAX_CANDIDATES = 8;
const SAFE_SEGMENT_RE = /^[A-Za-z0-9_@+][A-Za-z0-9._@+-]*$/;
export const FORBIDDEN_MODULE_SEGMENTS = new Set([
  '.git',
  '.probes',
  'specrule',
  'node_modules',
  'dist',
  'build',
  'target',
  'bin',
  'obj'
]);
export const WIN_RESERVED_DEVICE_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const FORBIDDEN_SEGMENTS = FORBIDDEN_MODULE_SEGMENTS;
const SCAN_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'specrule',
  'dist',
  'build',
  'target',
  'bin',
  'obj',
  '.vs',
  '.idea',
  '.gradle'
]);

function isContainedCanonical(absPath: string, rootDir: string): boolean {
  const normRoot = path.resolve(rootDir);
  const normTarget = path.resolve(absPath);
  const cmpRoot =
    process.platform === 'win32' || process.platform === 'darwin'
      ? normRoot.toLowerCase()
      : normRoot;
  const cmpTarget =
    process.platform === 'win32' || process.platform === 'darwin'
      ? normTarget.toLowerCase()
      : normTarget;
  if (cmpTarget === cmpRoot) return true;
  return cmpRoot.endsWith(path.sep)
    ? cmpTarget.startsWith(cmpRoot)
    : cmpTarget.startsWith(cmpRoot + path.sep);
}

function hasUnsafeSymlinkOrEscape(projectRoot: string, absTarget: string): boolean {
  const resolvedRoot = path.resolve(projectRoot);
  let canonicalRoot = resolvedRoot;
  try {
    canonicalRoot = fs.realpathSync.native(resolvedRoot);
  } catch {
    // Keep resolvedRoot
  }
  const resolvedTarget = path.resolve(absTarget);
  if (!isContainedCanonical(resolvedTarget, resolvedRoot)) return true;

  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (!rel || rel === '.') return false;
  let cur = resolvedRoot;
  for (const seg of rel.split(path.sep).filter(Boolean)) {
    cur = path.join(cur, seg);
    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(cur);
    } catch {
      return false;
    }
    if (lst.isSymbolicLink()) return true;
    try {
      if (!isContainedCanonical(fs.realpathSync.native(cur), canonicalRoot)) {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
}

function readSafeRootManifest(projectRoot: string, relFile: string): string | null {
  const abs = path.join(projectRoot, ...relFile.split('/'));
  if (!fs.existsSync(abs) || hasUnsafeSymlinkOrEscape(projectRoot, abs)) return null;
  try {
    const stat = fs.statSync(abs);
    if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) return null;
    return fs.readFileSync(abs, 'utf8');
  } catch {
    return null;
  }
}

function sanitizeSafeRelModulePath(projectRoot: string, rawPath: string): string | null {
  const trimmed = rawPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!trimmed || trimmed.includes('\0') || /^[a-zA-Z]:/.test(trimmed)) return null;
  const segments = trimmed.split('/');
  const cleanSegs: string[] = [];
  for (const seg of segments) {
    if (
      !seg ||
      seg === '.' ||
      seg === '..' ||
      seg.startsWith('-') ||
      /[. ]$/.test(seg) ||
      !SAFE_SEGMENT_RE.test(seg) ||
      FORBIDDEN_SEGMENTS.has(seg.toLowerCase()) ||
      WIN_RESERVED_DEVICE_RE.test(seg)
    ) {
      return null;
    }
    cleanSegs.push(seg);
  }
  const normalized = cleanSegs.join('/');
  const abs = path.join(projectRoot, ...cleanSegs);
  if (hasUnsafeSymlinkOrEscape(projectRoot, abs)) return null;
  return normalized;
}

function isSafeExistingDir(projectRoot: string, relDir: string): boolean {
  const abs = path.join(projectRoot, ...relDir.split('/'));
  if (hasUnsafeSymlinkOrEscape(projectRoot, abs)) return false;
  try {
    return fs.statSync(abs).isDirectory();
  } catch {
    return false;
  }
}

function stripGradleComments(source: string): string {
  const src = source.replace(/\r\n/g, '\n');
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    const next = src[i + 1] ?? '';
    // Blank triple-quoted Kotlin/Groovy raw string interiors so embedded `include(...)` never false-triggers
    if ((ch === '"' || ch === "'") && src.slice(i, i + 3) === ch.repeat(3)) {
      const delim = ch.repeat(3);
      out += delim;
      let j = i + 3;
      while (j < src.length) {
        if (src.slice(j, j + 3) === delim) {
          out += delim;
          j += 3;
          break;
        }
        out += src[j] === '\n' ? '\n' : ' ';
        j++;
      }
      i = j - 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      out += ch;
      let j = i + 1;
      while (j < src.length && src[j] !== '\n') {
        if (src[j] === '\\' && j + 1 < src.length) {
          out += src[j]! + src[j + 1]!;
          j += 2;
          continue;
        }
        out += src[j]!;
        if (src[j] === ch) break;
        j++;
      }
      i = j;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      if (i < src.length) out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      let j = i + 2;
      while (j < src.length) {
        if (src[j] === '*' && src[j + 1] === '/') {
          j += 2;
          break;
        }
        if (src[j] === '\n') out += '\n';
        j++;
      }
      i = j - 1;
      continue;
    }
    out += ch;
  }
  return out;
}

function buildYamlSnippet(candidates: MultiModuleCandidate[], kind: MultiModuleKind): string {
  const lines: string[] = [
    `# Multi-module (${kind}) manual-cmd template — pick ONE candidate for specrule/config.yaml:`,
    'verification:'
  ];
  candidates.forEach((cand, idx) => {
    const commentPrefix = idx === 0 ? '  ' : '  # ';
    lines.push(`  # Candidate ${idx + 1} (${cand.label}):`);
    lines.push(`${commentPrefix}probeTargetDir: ${JSON.stringify(cand.probeTargetDir)}`);
    lines.push(`${commentPrefix}probeCommand: ${JSON.stringify(cand.probeCommand)}`);
  });
  return lines.join('\n');
}

function makeEmptyAdvice(): MultiModuleManualProbeAdvice {
  return {
    detected: false,
    kind: null,
    sourceFile: null,
    candidates: [],
    yamlSnippet: '',
    summary: ''
  };
}

function detectMavenMultiModule(projectRoot: string): MultiModuleManualProbeAdvice | null {
  const raw = readSafeRootManifest(projectRoot, 'pom.xml');
  if (!raw) return null;
  const cleaned = raw.replace(/<!--[\s\S]*?-->/g, '');
  const modules: string[] = [];
  const seen = new Set<string>();
  for (const blockMatch of cleaned.matchAll(/<modules\b[^>]*>([\s\S]*?)<\/modules>/gi)) {
    for (const modMatch of blockMatch[1]!.matchAll(/<module\b[^>]*>([\s\S]*?)<\/module>/gi)) {
      const safeRel = sanitizeSafeRelModulePath(projectRoot, modMatch[1] ?? '');
      if (!safeRel || seen.has(safeRel)) continue;
      seen.add(safeRel);
      modules.push(safeRel);
    }
  }
  if (modules.length === 0) return null;

  const candidates: MultiModuleCandidate[] = modules.slice(0, MAX_CANDIDATES).map((modRel) => {
    const ktDir = `${modRel}/src/test/kotlin`;
    const javaDir = `${modRel}/src/test/java`;
    const probeTargetDir =
      !isSafeExistingDir(projectRoot, javaDir) && isSafeExistingDir(projectRoot, ktDir)
        ? ktDir
        : javaDir;
    return {
      label: modRel,
      probeTargetDir,
      probeCommand: `mvn -pl ${modRel} test -Dtest=SrProbe*`
    };
  });
  return {
    detected: true,
    kind: 'maven-multi-module',
    sourceFile: 'pom.xml',
    candidates,
    yamlSnippet: buildYamlSnippet(candidates, 'maven-multi-module'),
    summary: `Multi-module Maven repo detected in pom.xml (${modules.length} module(s); read-only manual-cmd snippet)`
  };
}

function detectGradleMultiProject(projectRoot: string): MultiModuleManualProbeAdvice | null {
  const sourceFile = fs.existsSync(path.join(projectRoot, 'settings.gradle.kts'))
    ? 'settings.gradle.kts'
    : fs.existsSync(path.join(projectRoot, 'settings.gradle'))
      ? 'settings.gradle'
      : null;
  if (!sourceFile) return null;
  const raw = readSafeRootManifest(projectRoot, sourceFile);
  if (!raw) return null;
  const cleaned = stripGradleComments(raw);

  const subprojects: Array<{ taskPath: string; relDir: string }> = [];
  const seen = new Set<string>();
  // Strictly match standalone Gradle `include(...)` / Groovy `include ':a', ':b'` statements
  // (never `includeGroup`, `includeBuild`, `includeModule`, or out-of-repo `includeFlat`).
  const includeRe =
    /(?:^|[;{\n])[ \t]*include(?:\s*\(([^)]*)\)|[ \t]+((?:['"][^'"\r\n]+['"](?:\s*,\s*(?:\n[ \t]*)?['"][^'"\r\n]+['"])*)))/g;
  for (const m of cleaned.matchAll(includeRe)) {
    const argText = m[1] ?? m[2] ?? '';
    for (const qm of argText.matchAll(/(['"])([^'"\r\n]+)\1/g)) {
      const rawSpec = (qm[2] ?? '').trim();
      const withoutLeadingColon = rawSpec.replace(/^:+/, '');
      if (!withoutLeadingColon) continue;
      const relCandidate = withoutLeadingColon.replace(/:/g, '/');
      const safeRel = sanitizeSafeRelModulePath(projectRoot, relCandidate);
      if (!safeRel || seen.has(safeRel)) continue;
      seen.add(safeRel);
      const taskPath = `:${safeRel.replace(/\//g, ':')}`;
      subprojects.push({ taskPath, relDir: safeRel });
    }
  }
  if (subprojects.length === 0) return null;

  const hasPosixWrapper = fs.existsSync(path.join(projectRoot, 'gradlew'));
  const hasWinWrapper = fs.existsSync(path.join(projectRoot, 'gradlew.bat'));
  const runner =
    process.platform === 'win32' && hasWinWrapper
      ? 'gradlew.bat'
      : hasPosixWrapper
        ? './gradlew'
        : hasWinWrapper
          ? 'gradlew.bat'
          : 'gradle';

  const candidates: MultiModuleCandidate[] = subprojects
    .slice(0, MAX_CANDIDATES)
    .map(({ taskPath, relDir }) => {
      const ktDir = `${relDir}/src/test/kotlin`;
      const javaDir = `${relDir}/src/test/java`;
      const probeTargetDir =
        !isSafeExistingDir(projectRoot, javaDir) && isSafeExistingDir(projectRoot, ktDir)
          ? ktDir
          : javaDir;
      return {
        label: taskPath,
        probeTargetDir,
        probeCommand: `${runner} ${taskPath}:test --tests "SrProbe*" --rerun-tasks`
      };
    });
  return {
    detected: true,
    kind: 'gradle-multi-project',
    sourceFile,
    candidates,
    yamlSnippet: buildYamlSnippet(candidates, 'gradle-multi-project'),
    summary: `Multi-project Gradle repo detected in ${sourceFile} (${subprojects.length} subproject(s); read-only manual-cmd snippet)`
  };
}

function isCSharpTestProject(relCsproj: string, content: string): boolean {
  const noXmlComments = content.replace(/<!--[\s\S]*?-->/g, ' ');
  if (/<IsTestProject\b[^>]*>\s*false\s*<\/IsTestProject\s*>/i.test(noXmlComments)) {
    return false;
  }
  const hasExplicitTestEvidence =
    /<IsTestProject\b[^>]*>\s*true\s*<\/IsTestProject\s*>/i.test(noXmlComments) ||
    /<Project\b[^>]*\bSdk\s*=\s*["']MSTest\.Sdk(?:\/[^"']*)?["']/i.test(noXmlComments) ||
    /<PackageReference\b[^>]*\bInclude\s*=\s*["'](?:Microsoft\.NET\.Test\.Sdk|xunit(?:\.[A-Za-z0-9._-]+)?|NUnit(?:\.[A-Za-z0-9._-]+)?|MSTest(?:\.[A-Za-z0-9._-]+)?|TUnit(?:\.[A-Za-z0-9._-]+)?)["']/i.test(
      noXmlComments
    );
  if (hasExplicitTestEvidence) {
    return true;
  }
  if (/BenchmarkDotNet/i.test(noXmlComments)) {
    return false;
  }
  const stem = relCsproj.replace(/\.csproj$/i, '');
  if (/(?:^|[./_-])benchmarks?(?:$|[./_-])/i.test(stem)) {
    return false;
  }
  return (
    /(?:^|[./_-])tests?(?:$|[./_-])/i.test(stem) ||
    /[A-Za-z0-9]Tests?$/.test(path.posix.basename(stem))
  );
}

function detectCSharpMultiProject(projectRoot: string): MultiModuleManualProbeAdvice | null {
  if (
    isSafeExistingDir(projectRoot, 'Assets/Scripts') &&
    isSafeExistingDir(projectRoot, 'ProjectSettings')
  ) {
    const probeTargetDir = isSafeExistingDir(projectRoot, 'Assets/Tests')
      ? 'Assets/Tests'
      : 'Assets/Scripts';
    const candidates: MultiModuleCandidate[] = [
      {
        label: 'Unity',
        probeTargetDir,
        probeCommand: 'dotnet test --filter FullyQualifiedName~SrProbe'
      }
    ];
    return {
      detected: true,
      kind: 'csharp-unity',
      sourceFile: 'ProjectSettings',
      candidates,
      yamlSnippet: buildYamlSnippet(candidates, 'csharp-unity'),
      summary: 'Unity C# workspace detected (Assets/Scripts + ProjectSettings; read-only manual-cmd snippet)'
    };
  }

  let rootSln: string | null = null;
  try {
    const entries = fs.readdirSync(projectRoot, { withFileTypes: true });
    for (const e of entries) {
      if (
        e.isFile() &&
        !e.isSymbolicLink() &&
        e.name.toLowerCase().endsWith('.sln') &&
        !hasUnsafeSymlinkOrEscape(projectRoot, path.join(projectRoot, e.name))
      ) {
        rootSln = e.name;
        break;
      }
    }
  } catch {
    // Ignore unreadable root
  }

  const csprojFiles: Array<{ relFile: string; relDir: string; isTest: boolean }> = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 3) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const abs = path.join(dir, entry.name);
      if (hasUnsafeSymlinkOrEscape(projectRoot, abs)) continue;
      if (entry.isDirectory()) {
        if (SCAN_SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        walk(abs, depth + 1);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.csproj')) {
        const relFile = toPosixPath(path.relative(projectRoot, abs));
        const relDir = toPosixPath(path.relative(projectRoot, path.dirname(abs)));
        if (!relDir || relDir === '.') continue;
        const safeDir = sanitizeSafeRelModulePath(projectRoot, relDir);
        const safeFile = sanitizeSafeRelModulePath(projectRoot, relFile);
        if (!safeDir || !safeFile) continue;
        let content = '';
        try {
          const st = fs.statSync(abs);
          if (st.size <= MAX_MANIFEST_BYTES) content = fs.readFileSync(abs, 'utf8');
        } catch {
          // Non-fatal
        }
        csprojFiles.push({ relFile: safeFile, relDir: safeDir, isTest: isCSharpTestProject(safeFile, content) });
      }
    }
  };
  walk(projectRoot, 0);
  csprojFiles.sort((a, b) => a.relFile.localeCompare(b.relFile));

  const testProjects = csprojFiles.filter((p) => p.isTest);
  // Single test .csproj (even alongside an app .csproj) already works via native auto-probe!
  const chosen =
    testProjects.length >= 2
      ? testProjects
      : testProjects.length === 0 && Boolean(rootSln) && csprojFiles.length >= 2
        ? csprojFiles
        : [];
  if (chosen.length === 0) return null;

  const candidates: MultiModuleCandidate[] = chosen.slice(0, MAX_CANDIDATES).map((p) => ({
    label: p.relDir,
    probeTargetDir: p.relDir,
    probeCommand: `dotnet test ${p.relFile} --filter FullyQualifiedName~SrProbe`
  }));
  return {
    detected: true,
    kind: 'csharp-multi-project',
    sourceFile: rootSln ?? chosen[0]!.relFile,
    candidates,
    yamlSnippet: buildYamlSnippet(candidates, 'csharp-multi-project'),
    summary: `Multi-project C# solution detected (${chosen.length} candidate project(s); read-only manual-cmd snippet)`
  };
}

function detectCMakeCpp(projectRoot: string): MultiModuleManualProbeAdvice | null {
  const raw = readSafeRootManifest(projectRoot, 'CMakeLists.txt');
  if (!raw) return null;
  const probeTargetDir = isSafeExistingDir(projectRoot, 'tests')
    ? 'tests'
    : isSafeExistingDir(projectRoot, 'test')
      ? 'test'
      : 'tests';
  const candidates: MultiModuleCandidate[] = [
    {
      label: 'CMake / CTest',
      probeTargetDir,
      probeCommand: 'ctest --test-dir build --output-on-failure -R sr_probe'
    }
  ];
  return {
    detected: true,
    kind: 'cmake-cpp',
    sourceFile: 'CMakeLists.txt',
    candidates,
    yamlSnippet: buildYamlSnippet(candidates, 'cmake-cpp'),
    summary: 'CMake C/C++ project detected in CMakeLists.txt (read-only manual-cmd snippet)'
  };
}

/**
 * Read-only multi-module / compiled manual-cmd probe advisor.
 * Never mutates `specrule/config.yaml`, never guesses a single module silently,
 * ignores single-module repos and empty `<modules>`, and rejects unsafe paths/symlinks.
 */
export function detectMultiModuleManualProbeAdvice(
  projectRoot: string
): MultiModuleManualProbeAdvice {
  return (
    detectMavenMultiModule(projectRoot) ??
    detectGradleMultiProject(projectRoot) ??
    detectCSharpMultiProject(projectRoot) ??
    detectCMakeCpp(projectRoot) ??
    detectCargoVirtualWorkspace(projectRoot, {
      maxCandidates: MAX_CANDIDATES,
      scanSkipDirs: SCAN_SKIP_DIRS,
      readSafeRootManifest,
      sanitizeSafeRelModulePath,
      isSafeExistingDir,
      buildYamlSnippet
    }) ??
    makeEmptyAdvice()
  );
}

export function formatMultiModuleAdviceBlock(advice: MultiModuleManualProbeAdvice): string {
  if (!advice.detected || !advice.yamlSnippet) return '';
  return `  Detected: ${advice.summary}\n${advice.yamlSnippet
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n')}\n  Quick setup: run \`specrule doctor --setup-probe\` to configure interactively.`;
}
