import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { SpecRuleConfig } from '../../types.js';
import { SpecRuleError } from '../errors.js';
import { stripCommentsPreservingLiterals } from '../lexer.js';
import { toPosixPath } from '../paths.js';
import { stripTomlComments } from '../red-receipt/cargo-workspace.js';
import { isCommandSetTrusted } from '../trust.js';
import { extractJvmTypesWithPackage } from './jvm-lexer.js';
import {
  detectMultiModuleManualProbeAdvice,
  formatMultiModuleAdviceBlock
} from './multimodule-advisor.js';
import { FORBIDDEN_MOUNT_SEGMENTS, WIN_RESERVED_DEVICE_RE } from './types.js';

export function isExecutableWorking(bin: string, args: string[] = ['--version']): boolean {
  try {
    const res = spawnSync(bin, args, {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 5_000
    });
    return !res.error && res.status === 0;
  } catch {
    return false;
  }
}

export function detectPythonBinary(): string {
  const candidates = process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'];
  for (const bin of candidates) {
    if (isExecutableWorking(bin, ['--version'])) return bin;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

export function hasRustPackageManifest(projectRoot: string): boolean {
  const cargoPath = path.join(projectRoot, 'Cargo.toml');
  try {
    const lst = fs.lstatSync(cargoPath);
    if (lst.isSymbolicLink() || !lst.isFile()) return false;
    const cleaned = stripTomlComments(fs.readFileSync(cargoPath, 'utf8'));
    if (/(?:^|\n)[ \t]*\[package\][ \t]*(?:\n|$)/.test(cleaned)) return true;
    // Dotted `package.name =` is only valid in the TOML root preamble before the first `[section]` header
    const firstSectionIdx = cleaned.search(/(?:^|\n)[ \t]*\[/);
    const rootPreamble = firstSectionIdx === -1 ? cleaned : cleaned.slice(0, firstSectionIdx);
    return /(?:^|\n)[ \t]*package\.name[ \t]*=/.test(rootPreamble);
  } catch {
    return false;
  }
}

/**
 * Scans ONLY the leading blank/comment header at the top of a probe file for
 * `// specrule-probe-dir: <rel-dir>` (or `# specrule-probe-dir: <rel-dir>`).
 * Stops at the first non-comment code line so strings/body text never trigger directives.
 */
export function extractProbeDirDirective(raw: string): { present: boolean; value: string } {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let inBlockComment = false;
  for (const rawLine of lines) {
    let line = rawLine.trim();
    while (line) {
      if (inBlockComment) {
        const endIdx = line.indexOf('*/');
        if (endIdx === -1) {
          line = '';
          break;
        }
        inBlockComment = false;
        line = line.slice(endIdx + 2).trim();
        continue;
      }
      if (line.startsWith('/*')) {
        const endIdx = line.indexOf('*/', 2);
        if (endIdx === -1) {
          inBlockComment = true;
          line = '';
          break;
        }
        line = line.slice(endIdx + 2).trim();
        continue;
      }
      if (line.startsWith('//') || line.startsWith('#')) {
        const m = line.match(/^(?:\/\/|#)\s*specrule-probe-dir\s*:(.*)$/i);
        if (m) {
          return { present: true, value: (m[1] ?? '').trim() };
        }
        line = '';
        break;
      }
      // First non-comment code token reached -> stop scanning header
      return { present: false, value: '' };
    }
  }
  return { present: false, value: '' };
}

export function stripStringLiteralsForScan(source: string): string {
  return source
    .replace(/"""[\s\S]*?"""/g, '""')
    .replace(/"(?:\\.|[^"\\\r\n])*"/g, '""')
    .replace(/'(?:\\.|[^'\\\r\n])*'/g, "''");
}

export function extractJavaPackage(rawContent: string): string | null {
  return extractJvmTypesWithPackage(rawContent, false).pkg;
}

export function cleanupMountedArtifacts(tempFiles: string[], createdDirs: string[]): void {
  for (const tmpPath of tempFiles) {
    try {
      if (tmpPath && fs.existsSync(tmpPath)) {
        fs.rmSync(tmpPath, { force: true });
      }
    } catch {
      // Best-effort cleanup
    }
  }
  for (const dirPath of [...createdDirs].reverse()) {
    try {
      if (dirPath && fs.existsSync(dirPath) && fs.readdirSync(dirPath).length === 0) {
        fs.rmdirSync(dirPath);
      }
    } catch {
      // Best-effort cleanup (never delete non-empty dirs)
    }
  }
}

export function resolveContainedProbeTargetDir(
  projectRoot: string,
  rawRelDir: string,
  options: { allowCreate?: boolean } = {}
): { absDir: string; createdDirs: string[] } {
  const trimmed = rawRelDir.trim();
  if (
    !trimmed ||
    trimmed.includes('\0') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    /^[a-zA-Z]:/.test(trimmed)
  ) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Invalid probeTargetDir "${rawRelDir}". Must be a safe repository-relative directory.`
    );
  }

  const normalized = trimmed.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalized) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Invalid probeTargetDir "${rawRelDir}". Must target a subdirectory inside the repository.`
    );
  }

  const segments = normalized.split('/');
  for (const seg of segments) {
    const strippedWinSuffix = seg.replace(/[. ]+$/, '').toLowerCase();
    if (
      !seg ||
      seg === '.' ||
      seg === '..' ||
      /[. ]$/.test(seg) ||
      FORBIDDEN_MOUNT_SEGMENTS.has(seg.toLowerCase()) ||
      FORBIDDEN_MOUNT_SEGMENTS.has(strippedWinSuffix)
    ) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Refused unsafe probeTargetDir "${rawRelDir}" (path traversal or forbidden directory "${seg}").`
      );
    }
  }

  const rootReal = fs.realpathSync(projectRoot);
  let cur = projectRoot;
  const pendingCreate: string[] = [];

  for (const seg of segments) {
    cur = path.join(cur, seg);
    if (pendingCreate.length > 0) {
      pendingCreate.push(cur);
      continue;
    }
    let lst: fs.Stats | null = null;
    try {
      lst = fs.lstatSync(cur);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Cannot inspect probeTargetDir "${rawRelDir}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
    if (lst) {
      if (lst.isSymbolicLink()) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Refusing symlink segment in probeTargetDir "${rawRelDir}".`
        );
      }
      if (!lst.isDirectory()) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: probeTargetDir "${rawRelDir}" points to a non-directory path.`
        );
      }
    } else {
      if (!options.allowCreate) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: probeTargetDir "${rawRelDir}" does not exist inside the repository.`
        );
      }
      pendingCreate.push(cur);
    }
  }

  const createdDirs: string[] = [];
  try {
    for (const dirToMake of pendingCreate) {
      fs.mkdirSync(dirToMake);
      createdDirs.push(dirToMake);
    }
    const targetReal = fs.realpathSync(cur);
    const relFromRoot = path.relative(rootReal, targetReal);
    if (!relFromRoot || relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Resolved probeTargetDir "${rawRelDir}" escapes repository root.`
      );
    }
    return { absDir: cur, createdDirs };
  } catch (err) {
    cleanupMountedArtifacts([], createdDirs);
    throw err;
  }
}

export function resolveTrustedProbeCommand(
  projectRoot: string,
  changeId: string,
  config: SpecRuleConfig,
  customCmd?: string
): { command: string; runnerKind: 'configured' | 'custom' } | null {
  const trimmedCustom = customCmd?.trim();
  if (trimmedCustom) {
    if (!isCommandSetTrusted(projectRoot, [trimmedCustom])) {
      throw new SpecRuleError(
        'VERIFY_COMMANDS_UNTRUSTED',
        `VERIFY_COMMANDS_UNTRUSTED: Probe command passed via --cmd is not trusted on this machine: "${trimmedCustom}". Configure verification.probeCommand in specrule/config.yaml and trust it in an interactive terminal (\`specrule probe ${changeId} --trust\`) — non-interactive sessions cannot self-trust ad-hoc --cmd commands.`
      );
    }
    return { command: trimmedCustom, runnerKind: 'custom' };
  }
  const cfgProbeCmd = config.verification.probeCommand?.trim();
  if (!cfgProbeCmd) {
    return null;
  }
  if (!isCommandSetTrusted(projectRoot, [cfgProbeCmd])) {
    throw new SpecRuleError(
      'VERIFY_COMMANDS_UNTRUSTED',
      `VERIFY_COMMANDS_UNTRUSTED: Configured verification.probeCommand in specrule/config.yaml is not trusted on this machine: "${cfgProbeCmd}". Trust it via \`specrule verify ${changeId} --trust\` / \`specrule probe ${changeId} --trust\`.`
    );
  }
  return { command: cfgProbeCmd, runnerKind: 'configured' };
}

export function buildCompiledProbeRunnerHint(
  changeId: string,
  relPath: string,
  projectRoot?: string
): string {
  const ext = path.extname(relPath).toLowerCase();
  const cmdHint =
    ext === '.rs'
      ? 'cargo test sr_probe'
      : ext === '.cs'
        ? 'dotnet test --filter SrProbe'
        : ext === '.java' || ext === '.kt'
          ? 'mvn test -Dtest=SrProbe*'
          : 'ctest --test-dir build --output-on-failure';
  const dirExample =
    ext === '.cs'
      ? 'MyApp.Tests'
      : ext === '.java' || ext === '.kt'
        ? 'src/test/java'
        : ext === '.rs'
          ? 'tests'
          : 'tests';
  const baseHint =
    `PROBE_RUNNER_REQUIRED: Native runner required for "${relPath}" (never falls back to node --test).\n` +
    `  Option 1 (Run probe): configure \`verification.probeTargetDir: "${dirExample}"\` (or add \`// specrule-probe-dir: ${dirExample}\` in probe) and run \`specrule probe ${changeId} --cmd "${cmdHint}"\` (or set trusted \`verification.probeCommand\`).\n` +
    `  Option 2 (Explicit audit downgrade): \`specrule review ${changeId} --stage1 pass --stage2 pass --tier standard --override-tier "No local compiled probe runner" --reviewer host --notes "<summary>"\``;
  if (projectRoot) {
    const advice = detectMultiModuleManualProbeAdvice(projectRoot);
    if (advice.detected) {
      return `${baseHint}\n${formatMultiModuleAdviceBlock(advice)}`;
    }
  }
  return baseHint;
}

export function computeMountedFileName(ext: string, rawContent: string, randHex: string): string {
  switch (ext) {
    case '.rs':
      return `sr_probe_exec_${randHex}.rs`;
    case '.go':
      return `sr_probe_exec_${randHex}_test.go`;
    case '.cs':
      return `SrProbeExec_${randHex}.cs`;
    case '.java': {
      const { types } = extractJvmTypesWithPackage(rawContent, false);
      const pubType = types.find(
        (t) =>
          !t.isNested &&
          t.modifiers.includes('public') &&
          (t.kind === 'class' || t.kind === 'interface' || t.kind === 'enum' || t.kind === 'record')
      );
      if (pubType) {
        const cls = pubType.name;
        if (WIN_RESERVED_DEVICE_RE.test(cls)) {
          throw new SpecRuleError(
            'PROBE_INVALID',
            `PROBE_INVALID: Refusing Windows reserved device name "${cls}" as Java public probe class.`
          );
        }
        return `${cls}.java`;
      }
      return `SrProbeExec_${randHex}Test.java`;
    }
    case '.kt':
      return `SrProbeExec_${randHex}Test.kt`;
    default:
      return `sr_probe_exec_${randHex}_test${ext}`;
  }
}

export function copyProbeExclusively(
  projectRoot: string,
  srcAbs: string,
  targetDir: string,
  fileName: string
): string {
  const tmpAbs = path.join(targetDir, fileName);
  try {
    fs.copyFileSync(srcAbs, tmpAbs, fs.constants.COPYFILE_EXCL);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EEXIST') {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Refusing to overwrite existing file "${toPosixPath(path.relative(projectRoot, tmpAbs))}" while mounting adversarial probe.`
      );
    }
    throw err;
  }
  return tmpAbs;
}

export function resolveGoProbeTargetDir(
  projectRoot: string,
  probeAbsPath: string,
  configProbeTargetDir?: string
): string | null {
  const raw = fs.readFileSync(probeAbsPath, 'utf8');
  const directive = extractProbeDirDirective(raw);
  if (directive.present) {
    return resolveContainedProbeTargetDir(projectRoot, directive.value, { allowCreate: false }).absDir;
  }
  if (configProbeTargetDir?.trim()) {
    return resolveContainedProbeTargetDir(projectRoot, configProbeTargetDir.trim(), {
      allowCreate: false
    }).absDir;
  }
  const pkgMatch = raw.match(/^\s*package\s+([a-zA-Z0-9_]+)/m);
  const pkgName = pkgMatch?.[1]?.replace(/_test$/, '');
  if (!pkgName || !fs.existsSync(path.join(projectRoot, 'go.mod'))) {
    return null;
  }
  const candidates: string[] = [projectRoot];
  const walk = (dir: string, depth: number) => {
    if (depth > 4) return;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (['.git', 'node_modules', 'vendor', 'specrule', 'dist', 'build'].includes(entry.name)) continue;
        const sub = path.join(dir, entry.name);
        candidates.push(sub);
        walk(sub, depth + 1);
      }
    } catch {
      // Ignore unreadable directory
    }
  };
  walk(projectRoot, 0);
  for (const dir of candidates) {
    try {
      const goFiles = fs.readdirSync(dir).filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'));
      for (const gf of goFiles) {
        const head = fs.readFileSync(path.join(dir, gf), 'utf8').slice(0, 512);
        const m = head.match(/^\s*package\s+([a-zA-Z0-9_]+)/m);
        if (m && m[1] === pkgName) return dir;
      }
    } catch {
      // Ignore unreadable dir
    }
  }
  return null;
}

/**
 * Verifies every segment of a probe file path is non-symlink/non-junction and resolves strictly
 * within both the repository root and `<changeDir>/.probes/`. Returns the verified absolute path.
 */
export function resolveVerifiedProbeFileInProbesDir(
  projectRoot: string,
  changeDir: string,
  rel: string
): string {
  const stripWinLongPrefix = (p: string): string =>
    process.platform === 'win32' && p.startsWith('\\\\?\\') ? p.slice(4) : p;
  const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
  let canonicalRoot: string;
  let canonicalProbesDir: string;
  try {
    canonicalRoot = stripWinLongPrefix(path.resolve(fs.realpathSync.native(path.resolve(projectRoot))));
    canonicalProbesDir = stripWinLongPrefix(path.resolve(fs.realpathSync.native(path.resolve(changeDir, '.probes'))));
  } catch {
    throw new SpecRuleError(
      'PROBE_INVALID',
      'PROBE_INVALID: Cannot resolve canonical repository or .probes/ directory.'
    );
  }
  const cmpRoot = caseInsensitive ? canonicalRoot.toLowerCase() : canonicalRoot;
  const cmpProbes = caseInsensitive ? canonicalProbesDir.toLowerCase() : canonicalProbesDir;

  const cleanRel = rel.replace(/\\/g, '/').replace(/^\.\//, '');
  const segs = cleanRel.split('/').filter(Boolean);
  if (segs.length === 0 || segs.some((s) => s === '.' || s === '..')) {
    throw new SpecRuleError('PROBE_INVALID', `PROBE_INVALID: Unsafe probe path "${rel}".`);
  }
  let cur = path.resolve(projectRoot);
  for (let idx = 0; idx < segs.length; idx++) {
    cur = path.join(cur, segs[idx]!);
    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(cur);
    } catch {
      throw new SpecRuleError('PROBE_INVALID', `PROBE_INVALID: Probe file "${rel}" is missing or unreadable.`);
    }
    if (lst.isSymbolicLink()) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Refusing symlink/junction in probe path "${rel}".`
      );
    }
    const isLeaf = idx === segs.length - 1;
    if (isLeaf ? !lst.isFile() : !lst.isDirectory()) {
      throw new SpecRuleError('PROBE_INVALID', `PROBE_INVALID: Invalid probe path entry "${rel}".`);
    }
    let realCur: string;
    try {
      realCur = stripWinLongPrefix(path.resolve(fs.realpathSync.native(cur)));
    } catch {
      throw new SpecRuleError('PROBE_INVALID', `PROBE_INVALID: Unresolvable probe path "${rel}".`);
    }
    const cmpCur = caseInsensitive ? realCur.toLowerCase() : realCur;
    if (cmpCur !== cmpRoot && !cmpCur.startsWith(cmpRoot + path.sep)) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Probe path "${rel}" escapes repository boundary.`
      );
    }
    if (isLeaf && cmpCur !== cmpProbes && !cmpCur.startsWith(cmpProbes + path.sep)) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Probe file "${rel}" resolves outside change .probes/ directory.`
      );
    }
  }
  return path.join(projectRoot, ...segs);
}
