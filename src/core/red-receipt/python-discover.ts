import fs from 'node:fs';
import path from 'node:path';
import { toPosixPath } from '../paths.js';
import { isTestSourcePath } from '../review-planner.js';
import { SKIP_DIRS } from './types.js';

const PYTHON_DISCOVER_PATTERN_RE = /^(?:test[A-Za-z0-9_?*]*|[A-Za-z0-9_?*]*_test)\.py$/i;
const PYTHON_DISCOVER_SKIP_DIRS = new Set([
  ...SKIP_DIRS,
  'venv',
  '.venv',
  'env',
  'site-packages'
]);
const HARD_DISCOVER_DIR_BAD_CHARS_RE = /[|&;<>`%\x00-\x1f\x7f-\x9f]|\$\(|\$\{/;

export function isPathContainedOs(absPath: string, resolvedRoot: string): boolean {
  const strip = (p: string) => (process.platform === 'win32' && p.startsWith('\\\\?\\') ? p.slice(4) : p);
  const normFile = strip(path.resolve(absPath));
  const normRoot = strip(path.resolve(resolvedRoot));
  const cmpFile = process.platform === 'win32' || process.platform === 'darwin' ? normFile.toLowerCase() : normFile;
  const cmpRoot = process.platform === 'win32' || process.platform === 'darwin' ? normRoot.toLowerCase() : normRoot;
  return cmpFile === cmpRoot || cmpFile.startsWith(cmpRoot + path.sep);
}

export function verifyInRepoNonSymlinkDir(
  projectRoot: string,
  canonicalRoot: string,
  rawDir: string
): { relDir: string; realDir: string } | null {
  if (
    !rawDir ||
    rawDir.startsWith('-') ||
    rawDir.includes(':') ||
    HARD_DISCOVER_DIR_BAD_CHARS_RE.test(rawDir) ||
    path.isAbsolute(rawDir)
  ) {
    return null;
  }
  // Reject raw `..` traversal segments BEFORE normalization (defense in depth vs `symlink/../safe`)
  if (rawDir.split(/[\\/]/).some((s) => s === '..')) return null;

  const slashNorm = toPosixPath(rawDir).replace(/\\/g, '/').replace(/\/+$/, '');
  const rel = path.posix.normalize(slashNorm).replace(/^\.\//, '');
  if (!rel || rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) return null;
  const segs = rel === '.' ? [] : rel.split('/').filter(Boolean);
  if (segs.some((s) => s === '.' || s === '..')) return null;

  let cur = path.resolve(projectRoot);
  for (const seg of segs) {
    cur = path.join(cur, seg);
    if (!isPathContainedOs(cur, projectRoot)) return null;
    try {
      const lst = fs.lstatSync(cur);
      if (lst.isSymbolicLink() || !lst.isDirectory()) return null;
      const realCur = fs.realpathSync.native(cur);
      if (!isPathContainedOs(realCur, canonicalRoot)) return null;
    } catch {
      return null;
    }
  }
  try {
    const finalLst = fs.lstatSync(cur);
    if (finalLst.isSymbolicLink() || !finalLst.isDirectory()) return null;
    const realDir = fs.realpathSync.native(cur);
    if (!isPathContainedOs(realDir, canonicalRoot)) return null;
    return { relDir: rel, realDir };
  } catch {
    return null;
  }
}

function compileSimplePythonFilenameGlob(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
  return new RegExp(`^${escaped}$`, process.platform === 'win32' ? 'i' : '');
}

interface CollectDiscoverResult {
  files: string[];
  symlinkBlocked?: string;
  nonTestFileMatched?: string;
}

function collectPythonDiscoverTestFiles(
  canonicalRoot: string,
  startRealDir: string,
  pattern: string
): CollectDiscoverResult {
  const nameRe = compileSimplePythonFilenameGlob(pattern);
  const found: string[] = [];
  let symlinkBlocked: string | undefined;
  let nonTestFileMatched: string | undefined;

  const walk = (dir: string, depth: number): void => {
    if (symlinkBlocked || nonTestFileMatched || depth > 16 || found.length >= 256) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (symlinkBlocked || nonTestFileMatched) return;
      if (ent.name.startsWith('.') || PYTHON_DISCOVER_SKIP_DIRS.has(ent.name.toLowerCase())) continue;
      const abs = path.join(dir, ent.name);
      let lst: fs.Stats;
      try {
        lst = fs.lstatSync(abs);
      } catch {
        continue;
      }
      // Fail closed on ANY symlinked subdirectory or file inside `-s` (including dotted subdirs)
      // because `python -m unittest discover` would follow symlinks outside SpecRule's RED snapshot!
      if (lst.isSymbolicLink()) {
        symlinkBlocked = toPosixPath(path.relative(canonicalRoot, abs));
        return;
      }
      let realAbs: string;
      try {
        realAbs = fs.realpathSync.native(abs);
      } catch {
        continue;
      }
      if (!isPathContainedOs(realAbs, canonicalRoot)) {
        symlinkBlocked = toPosixPath(path.relative(canonicalRoot, abs));
        return;
      }
      if (lst.isDirectory()) {
        walk(realAbs, depth + 1);
      } else if (lst.isFile() && nameRe.test(ent.name)) {
        const rel = toPosixPath(path.relative(canonicalRoot, realAbs));
        if (!rel || rel.startsWith('..') || !isTestSourcePath(rel)) {
          nonTestFileMatched = rel || ent.name;
          return;
        }
        found.push(rel);
      }
    }
  };
  walk(startRealDir, 0);
  return { files: found.sort(), symlinkBlocked, nonTestFileMatched };
}

export type PythonDiscoverParseResult =
  | {
      ok: true;
      safeArgs: string[];
      matchedTestFiles: string[];
      startRealDir: string;
      topRealDir: string | null;
    }
  | {
      ok: false;
      reasonCode: 'DISALLOWED_FLAG' | 'INVALID_TEST_TARGET' | 'MISSING_FILTER_TARGET';
      reason: string;
    };

/**
 * Strictly validates and resolves `python -m unittest discover [-s <dir>] [-t <dir>] [-p <pat>] [-v|-f]`:
 * - `discover` must be the first argument after `-m unittest` with zero positional args;
 * - Supports both `--flag val` and `--flag=val` forms for `-s`/`--start-directory`, `-t`/`--top-level-directory`, `-p`/`--pattern`;
 * - `-s` and `-t` must be verified non-symlink in-repo directories (`-t` must be ancestor/equal to `-s`);
 * - `-p` must match a safe single-star valid Python test filename pattern (`test_*.py` / `*_test.py`, no hyphens);
 * - Fails closed on ANY symlinked subdir/test inside `-s` or any matched `.py` file failing `isTestSourcePath`,
 *   and requires >= 1 verified in-repo Python test file.
 */
export function parsePythonUnittestDiscoverArgs(
  projectRoot: string,
  canonicalRoot: string,
  restTokens: readonly string[]
): PythonDiscoverParseResult {
  if (restTokens[0] !== 'discover') {
    return { ok: false, reasonCode: 'INVALID_TEST_TARGET', reason: 'Expected discover subcommand.' };
  }
  const safeArgs: string[] = ['discover'];
  let startRaw: string | null = null;
  let topRaw: string | null = null;
  let pattern = 'test*.py';
  let seenStart = false;
  let seenTop = false;
  let seenPattern = false;

  const consumeOption = (
    token: string,
    longKey: string,
    shortKey: string,
    idx: number
  ): { matched: boolean; flag: string; val: string | null; nextIdx: number } => {
    if (token === shortKey || token === longKey) {
      return {
        matched: true,
        flag: token,
        val: idx + 1 < restTokens.length ? restTokens[idx + 1]! : null,
        nextIdx: idx + 1
      };
    }
    if (token.startsWith(`${longKey}=`)) {
      return { matched: true, flag: longKey, val: token.slice(longKey.length + 1), nextIdx: idx };
    }
    return { matched: false, flag: '', val: null, nextIdx: idx };
  };

  for (let i = 1; i < restTokens.length; i++) {
    const arg = restTokens[i]!;
    if (arg === '-v' || arg === '-q' || arg === '--verbose' || arg === '-f' || arg === '--failfast') {
      safeArgs.push(arg);
      continue;
    }
    const startOpt = consumeOption(arg, '--start-directory', '-s', i);
    if (startOpt.matched) {
      if (seenStart || !startOpt.val) {
        return { ok: false, reasonCode: 'DISALLOWED_FLAG', reason: 'Invalid or duplicate -s/--start-directory flag.' };
      }
      startRaw = startOpt.val;
      seenStart = true;
      i = startOpt.nextIdx;
      const verified = verifyInRepoNonSymlinkDir(projectRoot, canonicalRoot, startRaw);
      if (!verified) {
        return { ok: false, reasonCode: 'INVALID_TEST_TARGET', reason: 'unittest discover -s directory is invalid, symlinked, or outside repository.' };
      }
      safeArgs.push(startOpt.flag, verified.relDir);
      continue;
    }
    const topOpt = consumeOption(arg, '--top-level-directory', '-t', i);
    if (topOpt.matched) {
      if (seenTop || !topOpt.val) {
        return { ok: false, reasonCode: 'DISALLOWED_FLAG', reason: 'Invalid or duplicate -t/--top-level-directory flag.' };
      }
      topRaw = topOpt.val;
      seenTop = true;
      i = topOpt.nextIdx;
      const verified = verifyInRepoNonSymlinkDir(projectRoot, canonicalRoot, topRaw);
      if (!verified) {
        return { ok: false, reasonCode: 'INVALID_TEST_TARGET', reason: 'unittest discover -t directory is invalid, symlinked, or outside repository.' };
      }
      safeArgs.push(topOpt.flag, verified.relDir);
      continue;
    }
    const patOpt = consumeOption(arg, '--pattern', '-p', i);
    if (patOpt.matched) {
      if (seenPattern || !patOpt.val) {
        return { ok: false, reasonCode: 'DISALLOWED_FLAG', reason: 'Invalid or duplicate -p/--pattern flag.' };
      }
      const pat = patOpt.val;
      seenPattern = true;
      i = patOpt.nextIdx;
      const starCount = (pat.match(/\*/g) ?? []).length;
      if (!PYTHON_DISCOVER_PATTERN_RE.test(pat) || starCount > 1) {
        return { ok: false, reasonCode: 'DISALLOWED_FLAG', reason: 'unittest discover -p pattern must be a safe single-star test filename pattern (e.g. test_*.py).' };
      }
      pattern = pat;
      safeArgs.push(patOpt.flag, pat);
      continue;
    }
    return {
      ok: false,
      reasonCode: arg.startsWith('-') ? 'DISALLOWED_FLAG' : 'INVALID_TEST_TARGET',
      reason: `Disallowed python unittest discover argument "${arg.slice(0, 64)}".`
    };
  }

  const startVerified = verifyInRepoNonSymlinkDir(projectRoot, canonicalRoot, startRaw ?? '.');
  if (!startVerified) {
    return { ok: false, reasonCode: 'INVALID_TEST_TARGET', reason: 'unittest discover start directory is invalid.' };
  }
  let topRealDir: string | null = null;
  if (topRaw !== null) {
    const topVerified = verifyInRepoNonSymlinkDir(projectRoot, canonicalRoot, topRaw);
    if (!topVerified || !isPathContainedOs(startVerified.realDir, topVerified.realDir)) {
      return {
        ok: false,
        reasonCode: 'INVALID_TEST_TARGET',
        reason: 'unittest discover -t directory must be an ancestor of or equal to -s directory.'
      };
    }
    topRealDir = topVerified.realDir;
  }

  const discovered = collectPythonDiscoverTestFiles(canonicalRoot, startVerified.realDir, pattern);
  if (discovered.symlinkBlocked) {
    return {
      ok: false,
      reasonCode: 'INVALID_TEST_TARGET',
      reason: `unittest discover blocked on symlinked entry "${discovered.symlinkBlocked}" inside start directory.`
    };
  }
  if (discovered.nonTestFileMatched) {
    return {
      ok: false,
      reasonCode: 'INVALID_TEST_TARGET',
      reason: `unittest discover pattern matched non-test file "${discovered.nonTestFileMatched}" outside SpecRule test scope.`
    };
  }
  if (discovered.files.length === 0) {
    return {
      ok: false,
      reasonCode: 'MISSING_FILTER_TARGET',
      reason: 'unittest discover matched 0 verified in-repo Python test files.'
    };
  }
  return {
    ok: true,
    safeArgs,
    matchedTestFiles: discovered.files,
    startRealDir: startVerified.realDir,
    topRealDir
  };
}
