import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseGitStatusPorcelainZ, resolveGitProjectContext, toProjectRelPath } from '../git-commits.js';
import { toPosixPath } from '../paths.js';
import { terminateProcessTree } from '../process-monitor.js';
import { isTestSourcePath } from '../review-planner.js';
import { parsePythonUnittestDiscoverArgs } from './python-discover.js';
import { RED_SHELL_METACHAR_RE, SKIP_DIRS } from './types.js';

const EXPLICIT_TEST_FLAG_KEYS = new Set(['--test', '--test-file', '--tests', '--file', '-t']);

export function stripWinLongPathPrefix(p: string): string {
  return process.platform === 'win32' && p.startsWith('\\\\?\\') ? p.slice(4) : p;
}

export function isContainedInRoot(absFile: string, resolvedRoot: string): boolean {
  const normFile = stripWinLongPathPrefix(path.resolve(absFile));
  const normRoot = stripWinLongPathPrefix(path.resolve(resolvedRoot));
  const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
  const cmpFile = caseInsensitive ? normFile.toLowerCase() : normFile;
  const cmpRoot = caseInsensitive ? normRoot.toLowerCase() : normRoot;
  return cmpFile === cmpRoot || cmpFile.startsWith(cmpRoot + path.sep);
}

export function tokenizeCommandLine(command: string): Array<{ raw: string; unclosedQuote: boolean }> {
  const tokens: Array<{ raw: string; unclosedQuote: boolean }> = [];
  let i = 0;
  const len = command.length;
  while (i < len) {
    while (i < len && /\s/.test(command[i]!)) i++;
    if (i >= len) break;
    let raw = '';
    let quote: '"' | "'" | null = null;
    while (i < len) {
      const ch = command[i]!;
      if (quote) {
        if (ch === quote) quote = null;
        raw += ch;
        i++;
      } else if (/\s/.test(ch)) {
        break;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        raw += ch;
        i++;
      } else {
        raw += ch;
        i++;
      }
    }
    if (raw) tokens.push({ raw, unclosedQuote: quote !== null });
  }
  return tokens;
}

export function unwrapStrictQuotedValue(val: string): string | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    const q = trimmed[0]!;
    if (trimmed.length < 2 || !trimmed.endsWith(q)) return null;
    const inner = trimmed.slice(1, -1);
    // Reject trailing garbage or unescaped embedded matching quotes like `"junit"tests/foo.ts`
    if (inner.includes(q)) return null;
    return inner.trim() || null;
  }
  // Reject partially quoted garbage tokens like `foo"bar"`
  if (trimmed.includes('"') || trimmed.includes("'")) return null;
  return trimmed;
}

const PYTHON_DOTTED_SEGMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PYTHON_PEP420_SAFE_TOPLEVEL_RE = /^(?:tests|test_[A-Za-z0-9_]+)$/;
const PYTHON_ROOT_TEST_MODULE_RE = /^test_[A-Za-z0-9_]+$/;
export const PYTHON_RESERVED_TOPLEVEL_MODULES = new Set([
  // Built-ins, interpreter-startup / unittest-loaded & Python 3.x stdlib top-level modules
  // that shadow sys.path[0] or expose stdlib side effects (checked case-insensitively).
  'sys', 'builtins', 'os', 'io', 'abc', 're', 'stat', 'nt', 'posix', 'posixpath', 'ntpath',
  'genericpath', 'site', 'sitecustomize', 'usercustomize', 'encodings', 'conftest', '_pytest',
  'pluggy', 'contextvars', 'selectors', 'tomllib', 'graphlib', '_collections_abc', '__future__',
  '_sitebuiltins', 'importlib', 'types', 'warnings', 'linecache', 'tokenize', 'token',
  'codecs', 'collections', 'functools', 'itertools', 'operator', 'keyword', 'reprlib', 'enum',
  'sre_compile', 'sre_parse', 'sre_constants', 'traceback', 'unittest', 'argparse', 'gettext',
  'locale', 'shutil', 'fnmatch', 'signal', 'difflib', 'pprint', 'inspect', 'dis', 'opcode',
  'ast', 'contextlib', 'dataclasses', 'pathlib', 'typing', 'subprocess', 'http', 'urllib',
  'socket', 'ssl', 'ctypes', 'pickle', 'antigravity', 'webbrowser', 'runpy', 'pip', 'venv',
  'ensurepip', 'pdb', 'code', 'pydoc', 'doctest', 'test', 'json', 'logging', 'time', 'datetime',
  'math', 'cmath', 'random', 'hashlib', 'hmac', 'base64', 'threading', 'multiprocessing',
  'asyncio', 'concurrent', 'marshal', 'gc', 'atexit', 'errno', 'winreg', 'msvcrt', 'array',
  'mmap', 'select', 'faulthandler', 'zlib', 'binascii', 'pytest', 'email', 'xml', 'html',
  'tarfile', 'zipfile', 'sqlite3', 'tempfile', 'csv', 'configparser', 'copy', 'decimal',
  'fractions', 'glob', 'gzip', 'bz2', 'lzma', 'heapq', 'bisect', 'queue', 'sched', 'secrets',
  'string', 'struct', 'textwrap', 'unicodedata', 'uuid', 'weakref', 'zoneinfo', 'calendar',
  'cmd', 'compileall', 'curses', 'dbm', 'filecmp', 'fileinput', 'ftplib', 'getopt', 'getpass',
  'grp', 'pwd', 'imaplib', 'ipaddress', 'mailbox', 'mimetypes', 'netrc', 'numbers', 'optparse',
  'pkgutil', 'platform', 'plistlib', 'poplib', 'profile', 'cprofile', 'pstats', 'quopri',
  'rlcompleter', 'shelve', 'shlex', 'smtplib', 'statistics', 'sysconfig', 'tabnanny',
  'telnetlib', 'timeit', 'tkinter', 'trace', 'tracemalloc', 'tty', 'turtle', 'wave', 'wsgiref',
  'xmlrpc', 'zipapp', 'zipimport', '_thread', '_io', '_abc', '_codecs', '_collections',
  '_functools', '_imp', '_operator', '_signal', '_sre', '_stat', '_string', '_symtable',
  '_tracemalloc', '_warnings', '_weakref'
]);

export const PYTHON_UNITTEST_SAFE_FLAGS = new Set(['-v', '-q', '--verbose', '-f', '--failfast']);

/**
 * Resolves a Python `unittest` dotted target (e.g. `tests.test_auth`, `tests.test_auth.TestAuth`,
 * `tests.test_auth.TestAuth.test_s1`) strictly to an existing, in-repo, non-symlink `.py` test
 * file passing `isTestSourcePath`, blocking stdlib/built-in shadowing (case-insensitively),
 * on-disk case mismatches, dunder segments, symlink/junction escapes & collisions, production
 * modules, and `.py` suffix confusion.
 *
 * Security trust boundary: in-repo `<pkg>/__init__.py` files share the same repository trust
 * boundary as `tests/test_*.py` (all verified non-symlink and strictly inside `canonicalRoot`).
 */
export function resolvePythonUnittestDottedTestFile(
  projectRoot: string,
  canonicalRoot: string,
  rawTarget: string
): string | null {
  if (
    !rawTarget ||
    rawTarget.startsWith('-') ||
    rawTarget.includes('/') ||
    rawTarget.includes('\\') ||
    rawTarget.includes(':') ||
    /\s/.test(rawTarget) ||
    RED_SHELL_METACHAR_RE.test(rawTarget)
  ) {
    return null;
  }

  const segs = rawTarget.split('.');
  if (segs.length < 1 || segs.length > 6) return null;
  for (const seg of segs) {
    if (!seg || seg.startsWith('__') || !PYTHON_DOTTED_SEGMENT_RE.test(seg)) {
      return null;
    }
  }

  const firstSeg = segs[0]!;
  if (PYTHON_RESERVED_TOPLEVEL_MODULES.has(firstSeg.toLowerCase())) {
    return null;
  }

  // Try resolving longest matching `.py` module prefix with at most 2 trailing Class/method segments
  const minK = Math.max(0, segs.length - 3);
  for (let k = segs.length - 1; k >= minK; k--) {
    // Reject accidental `.py` filename suffix written in dotted notation (`tests.test_a.py`)
    if (k < segs.length - 1 && segs[segs.length - 1]!.toLowerCase() === 'py') {
      continue;
    }
    if (k === 0 && !PYTHON_ROOT_TEST_MODULE_RE.test(firstSeg)) {
      continue;
    }

    // Verify all parent directory segments exist, are non-symlink directories inside canonicalRoot
    let parentsValid = true;
    let allParentsHaveInit = true;
    for (let i = 0; i < k; i++) {
      const curDir = path.resolve(projectRoot, ...segs.slice(0, i + 1));
      if (!isContainedInRoot(curDir, projectRoot)) {
        parentsValid = false;
        break;
      }
      try {
        const lst = fs.lstatSync(curDir);
        if (lst.isSymbolicLink() || !lst.isDirectory()) {
          parentsValid = false;
          break;
        }
        const realDir = fs.realpathSync.native(curDir);
        if (!isContainedInRoot(realDir, canonicalRoot)) {
          parentsValid = false;
          break;
        }
      } catch {
        parentsValid = false;
        break;
      }

      // Check optional `__init__.py`; if present, it must also be a regular non-symlink file in repo
      const initPy = path.join(curDir, '__init__.py');
      try {
        const initLst = fs.lstatSync(initPy);
        if (initLst.isSymbolicLink() || !initLst.isFile()) {
          parentsValid = false;
          break;
        }
        const realInit = fs.realpathSync.native(initPy);
        if (!isContainedInRoot(realInit, canonicalRoot)) {
          parentsValid = false;
          break;
        }
      } catch {
        allParentsHaveInit = false;
      }
    }

    if (!parentsValid) continue;

    // PEP 420 namespace package (missing `__init__.py` in any parent dir):
    // strictly restrict top-level directory to `tests` or `test_*` (blocks `test`/arbitrary dirs)
    if (k >= 1 && !allParentsHaveInit && !PYTHON_PEP420_SAFE_TOPLEVEL_RE.test(firstSeg)) {
      continue;
    }

    // Reject package/module name collision where a same-named directory OR symlink/NTFS junction
    // shadows `<mod>.py` (lstatSync.isDirectory() is false for symlinks/junctions!)
    const sameNameDir = path.resolve(projectRoot, ...segs.slice(0, k + 1));
    try {
      const colLst = fs.lstatSync(sameNameDir);
      if (colLst.isDirectory() || colLst.isSymbolicLink()) {
        continue;
      }
    } catch {
      // No colliding entry — expected
    }

    const relPy = `${segs.slice(0, k + 1).join('/')}.py`;
    if (!isTestSourcePath(relPy)) continue;

    const absPy = path.resolve(projectRoot, ...relPy.split('/'));
    if (!isContainedInRoot(absPy, projectRoot)) continue;

    try {
      const lst = fs.lstatSync(absPy);
      if (lst.isSymbolicLink() || !lst.isFile()) continue;
      const realPy = fs.realpathSync.native(absPy);
      if (!isContainedInRoot(realPy, canonicalRoot)) continue;
      const canonicalRel = toPosixPath(path.relative(canonicalRoot, realPy));
      if (!canonicalRel || canonicalRel.startsWith('..') || !isTestSourcePath(canonicalRel)) {
        continue;
      }
      // Enforce exact on-disk casing for every module/dir segment (blocks Windows/macOS
      // case-insensitive mismatches like `OS.test_x` -> `os/test_x.py` or `TESTS.test_a`)
      const diskSegs = canonicalRel.replace(/\.py$/i, '').split('/');
      if (diskSegs.length !== k + 1 || !diskSegs.every((d, idx) => d === segs[idx])) {
        continue;
      }
      return canonicalRel;
    } catch {
      continue;
    }
  }

  return null;
}

export function extractExplicitTestFilesFromCommand(
  projectRoot: string,
  testCommand?: string
): string[] {
  if (!testCommand?.trim()) return [];
  const found = new Set<string>();
  let canonicalRoot = path.resolve(projectRoot);
  try {
    canonicalRoot = fs.realpathSync.native(canonicalRoot);
  } catch {
    // Keep resolved root
  }

  const rawTokens = tokenizeCommandLine(testCommand);
  const unwrapped = rawTokens.map((tok) =>
    tok.unclosedQuote ? null : unwrapStrictQuotedValue(tok.raw)
  );
  // Detect `python|python3|py [-B] -m unittest` prefix so dotted module targets are resolved
  // ONLY for verified Python unittest positional arguments (never arbitrary commands/flags).
  let pythonUnittestArgStart = -1;
  if (unwrapped.length >= 4 && unwrapped[0]) {
    const exeBase = unwrapped[0];
    if (
      !exeBase.includes('/') &&
      !exeBase.includes('\\') &&
      !exeBase.includes(':') &&
      /^(?:python|python3|py)(?:\.exe)?$/i.test(exeBase)
    ) {
      let idx = 1;
      if (unwrapped[idx] === '-B') idx++;
      if (unwrapped[idx] === '-m' && unwrapped[idx + 1] === 'unittest') {
        pythonUnittestArgStart = idx + 2;
      }
    }
  }

  // Enforce strict unittest security boundaries in explicit file extraction as well:
  // reject shell metacharacters, unclosed quotes, and non-whitelisted flags (e.g. `-k`, `-c`, `--test-name-pattern=`),
  // while supporting verified `discover [-s <dir>] [-t <dir>] [-p <pat>]`.
  if (pythonUnittestArgStart !== -1) {
    if (RED_SHELL_METACHAR_RE.test(testCommand) || rawTokens.some((t) => t.unclosedQuote)) {
      return [];
    }
    const restUnwrapped: string[] = [];
    for (let i = pythonUnittestArgStart; i < unwrapped.length; i++) {
      const val = unwrapped[i];
      if (!val) return [];
      restUnwrapped.push(val);
    }
    if (restUnwrapped[0] === 'discover') {
      const parsed = parsePythonUnittestDiscoverArgs(projectRoot, canonicalRoot, restUnwrapped);
      return parsed.ok ? parsed.matchedTestFiles : [];
    }
    for (const val of restUnwrapped) {
      if (val.startsWith('-') && !PYTHON_UNITTEST_SAFE_FLAGS.has(val)) {
        return [];
      }
    }
  }

  for (let tokIdx = 0; tokIdx < rawTokens.length; tokIdx++) {
    const tok = rawTokens[tokIdx]!;
    if (tok.unclosedQuote) continue;
    let candidate: string | null = null;
    const isFlagToken = tok.raw.startsWith('-');
    if (isFlagToken) {
      const eqIdx = tok.raw.indexOf('=');
      if (eqIdx === -1) continue;
      const key = tok.raw.slice(0, eqIdx);
      // Strict exact-key whitelist (rejects `--test-timeout=...`, `-Dtest=...`, `--reporter=...`, `-test=...`)
      if (!EXPLICIT_TEST_FLAG_KEYS.has(key)) continue;
      candidate = unwrapStrictQuotedValue(tok.raw.slice(eqIdx + 1));
    } else {
      candidate = unwrapStrictQuotedValue(tok.raw);
      if (candidate && candidate.startsWith('-')) continue;
    }

    if (!candidate) continue;
    if (path.isAbsolute(candidate) || /^[A-Za-z]:/.test(candidate)) continue;
    const slashNorm = toPosixPath(candidate).replace(/\\/g, '/');
    const rel = path.posix.normalize(slashNorm).replace(/^\.\//, '');
    if (
      !rel ||
      rel === '.' ||
      rel === '..' ||
      rel.startsWith('../') ||
      path.isAbsolute(rel) ||
      !isTestSourcePath(rel)
    ) {
      if (
        !isFlagToken &&
        pythonUnittestArgStart !== -1 &&
        tokIdx >= pythonUnittestArgStart
      ) {
        const dottedRel = resolvePythonUnittestDottedTestFile(projectRoot, canonicalRoot, candidate);
        if (dottedRel) found.add(dottedRel);
      }
      continue;
    }
    const abs = path.resolve(projectRoot, ...rel.split('/'));
    if (!isContainedInRoot(abs, projectRoot)) continue;
    try {
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
      const realAbs = fs.realpathSync.native(abs);
      if (!isContainedInRoot(realAbs, canonicalRoot)) continue;
      const canonicalRel = toPosixPath(path.relative(canonicalRoot, realAbs));
      if (!canonicalRel || canonicalRel.startsWith('..') || !isTestSourcePath(canonicalRel)) {
        continue;
      }
      found.add(canonicalRel);
    } catch {
      // Ignore inaccessible or escaping symlink token
    }
  }
  return Array.from(found).sort();
}

export function listTargetTestFiles(projectRoot: string, testCommand?: string): string[] {
  // 1. Prefer dirty/untracked test files within projectRoot from git
  const gitTests = new Set<string>();
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (gitCtx.isGit) {
    try {
      const status = execFileSync(
        'git',
        ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall', '-z'],
        { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
      for (const entry of parseGitStatusPorcelainZ(status)) {
        if (entry.xy.includes('D')) continue;
        const rel = toProjectRelPath(entry.path, gitCtx.relPrefix);
        if (!rel) continue;
        if (isTestSourcePath(rel) && fs.existsSync(path.join(projectRoot, ...rel.split('/')))) {
          gitTests.add(rel);
        }
      }
    } catch {
      // Fall back below
    }
  }

  if (gitTests.size > 0) {
    return Array.from(gitTests).sort();
  }

  // 2. For already-committed RED tests, prefer explicit existing test files referenced in `--test`
  const explicitTests = extractExplicitTestFilesFromCommand(projectRoot, testCommand);
  if (explicitTests.length > 0) {
    return explicitTests;
  }

  // 3. Final fallback: scan all test files in projectRoot

  const allTests: string[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        walk(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        const abs = path.join(dir, entry.name);
        const rel = toPosixPath(path.relative(projectRoot, abs));
        if (isTestSourcePath(rel)) allTests.push(rel);
      }
    }
  };
  walk(projectRoot);
  return allTests.sort();
}

export function runRedCommand(
  command: string,
  cwd: string,
  timeoutMs = 60_000,
  safeDirectExec?: { exe: string; args: string[]; env?: NodeJS.ProcessEnv }
): Promise<{ exitCode: number; timedOut: boolean; output: string }> {
  return new Promise((resolve) => {
    const child = safeDirectExec
      ? spawn(safeDirectExec.exe, safeDirectExec.args, {
          cwd,
          shell: false,
          detached: process.platform !== 'win32',
          windowsHide: true,
          ...(safeDirectExec.env ? { env: safeDirectExec.env } : {}),
          stdio: ['ignore', 'pipe', 'pipe']
        })
      : spawn(command, {
          cwd,
          shell: true,
          detached: process.platform !== 'win32',
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        });
    let output = '';
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(async () => {
      if (settled) return;
      timedOut = true;
      await terminateProcessTree(child.pid, 1500);
      if (!settled) {
        settled = true;
        resolve({ exitCode: 124, timedOut: true, output });
      }
    }, timeoutMs);
    timer.unref?.();

    const onData = (chunk: Buffer | string) => {
      output += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (output.length > 128 * 1024) output = output.slice(-64 * 1024);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: 1, timedOut: false, output: `${output}\n${err.message}` });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: code ?? 1, timedOut, output });
    });
  });
}

export function resolveRedCommand(projectRoot: string, rawCmd: string): string {
  const trimmed = rawCmd.trim();
  if (!trimmed) return '';
  // Allow passing a bare test file path directly (e.g. `tests/foo.test.ts`)
  if (!/\s/.test(trimmed) && /\.(?:test|spec)\.[a-z0-9]+$|^test_.*\.py$|_test\.go$/i.test(trimmed)) {
    if (trimmed.endsWith('.py')) return `pytest "${trimmed}"`;
    if (trimmed.endsWith('.go')) return `go test "./${path.dirname(trimmed)}"`;
    const pkgPath = path.join(projectRoot, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const pkgRaw = fs.readFileSync(pkgPath, 'utf8');
        if (/vitest/i.test(pkgRaw)) return `npx vitest run "${trimmed}"`;
        if (/jest/i.test(pkgRaw)) return `npx jest "${trimmed}"`;
      } catch {}
    }
    return `"${process.execPath}" --test "${trimmed}"`;
  }
  return trimmed;
}
