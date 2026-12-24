import fs from 'node:fs';
import path from 'node:path';
import {
  isContainedInRoot,
  tokenizeCommandLine,
  unwrapStrictQuotedValue
} from './test-discovery.js';

export const SAFE_CARGO_PKG_NAME_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,120}$/;

const BARE_SOURCE_OR_TEST_EXT_RE =
  /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|py|rs|go|cs|java|kt|kts|cpp|cc|cxx|c|h|hpp|rb|php)$/i;
const ALLOWED_PYTEST_TB_VALUES = new Set(['auto', 'long', 'short', 'line', 'native', 'no']);
const ALLOWED_PYTEST_BOOL_FLAGS = new Set([
  '-q',
  '--quiet',
  '-v',
  '--verbose',
  '-s',
  '-x',
  '--no-header'
]);

function isPythonExe(token: string): boolean {
  return /^(?:python|python3|py)(?:\.exe)?$/i.test(token);
}

function isNodeExe(token: string): boolean {
  return /^(?:node|node\.exe)$/i.test(token);
}

/**
 * Returns true when `rawCommand` is strictly a single token ending in a source/test file
 * extension (e.g. `tests/test_app.py`, `packages/core/test/foo.spec.ts`, `crates/globset/src/lib.rs`)
 * rather than a runnable test command. Used to prevent `--trust` or misleading `Fix:` hints from
 * attempting to execute non-executable source files as shell commands.
 */
export function isBareSourceOrTestFileToken(rawCommand: string): boolean {
  const trimmed = rawCommand.trim();
  if (!trimmed) return false;
  const rawTokens = tokenizeCommandLine(trimmed);
  if (rawTokens.length !== 1 || rawTokens[0]!.unclosedQuote) return false;
  const unquoted = unwrapStrictQuotedValue(rawTokens[0]!.raw);
  if (!unquoted || unquoted.startsWith('-')) return false;
  return BARE_SOURCE_OR_TEST_EXT_RE.test(unquoted);
}

/**
 * Checks whether `tokens[idx]` starts an allowlisted read-only pytest flag (`-q`, `--quiet`,
 * `-v`, `--verbose`, `-s`, `-x`, `--no-header`, `--tb=<enum>`, or `--tb <enum>`).
 * Returns number of consumed tokens (`1` or `2`), or `0` if disallowed.
 */
export function consumeAllowedPytestReadOnlyFlag(
  tokens: readonly string[],
  idx: number
): number {
  const arg = tokens[idx] ?? '';
  if (ALLOWED_PYTEST_BOOL_FLAGS.has(arg)) return 1;
  if (arg.startsWith('--tb=')) {
    const val = arg.slice('--tb='.length);
    return ALLOWED_PYTEST_TB_VALUES.has(val) ? 1 : 0;
  }
  if (arg === '--tb' && idx + 1 < tokens.length) {
    const val = tokens[idx + 1] ?? '';
    return ALLOWED_PYTEST_TB_VALUES.has(val) ? 2 : 0;
  }
  return 0;
}

/**
 * Parses a pytest invocation head (`pytest` or `python[3]/py [-B] -m pytest`) plus any
 * strictly allowlisted read-only flags. Returns `null` if any unknown/unsafe flag appears.
 */
export function parsePytestBaseTokens(
  tokens: readonly string[],
  headLower: readonly string[]
): { exeHead: string[]; headLen: number } | null {
  let headLen = 0;
  if (headLower.length >= 1 && headLower[0] === 'pytest') {
    headLen = 1;
  } else if (
    tokens.length >= 3 &&
    isPythonExe(tokens[0]!) &&
    tokens[1] === '-m' &&
    tokens[2] === 'pytest'
  ) {
    headLen = 3;
  } else if (
    tokens.length >= 4 &&
    isPythonExe(tokens[0]!) &&
    tokens[1] === '-B' &&
    tokens[2] === '-m' &&
    tokens[3] === 'pytest'
  ) {
    headLen = 4;
  } else {
    return null;
  }
  let idx = headLen;
  while (idx < tokens.length) {
    const consumed = consumeAllowedPytestReadOnlyFlag(tokens, idx);
    if (consumed === 0) return null;
    idx += consumed;
  }
  return { exeHead: tokens.slice(0, headLen), headLen };
}

/**
 * Strictly unwraps an already-trusted `npm|pnpm|yarn|bun [run] test` command by reading the
 * in-repo non-symlink `package.json#scripts.test` (already digest-bound in the trust store).
 * Only unwraps exact zero-extra-arg `vitest run`, `npx vitest run`, `jest`, `npx jest`, or
 * `node --test` commands with zero shell metacharacters.
 */
export function resolveTrustedPackageManagerTestScript(
  projectRoot: string,
  canonicalRoot: string,
  baseHead: readonly string[]
): string[] | null {
  const isPkgMgrTest =
    (baseHead.length === 2 &&
      (baseHead[0] === 'npm' ||
        baseHead[0] === 'pnpm' ||
        baseHead[0] === 'yarn' ||
        baseHead[0] === 'bun') &&
      baseHead[1] === 'test') ||
    (baseHead.length === 3 &&
      (baseHead[0] === 'npm' ||
        baseHead[0] === 'pnpm' ||
        baseHead[0] === 'yarn' ||
        baseHead[0] === 'bun') &&
      baseHead[1] === 'run' &&
      baseHead[2] === 'test');
  if (!isPkgMgrTest) return null;

  const pkgPath = path.join(projectRoot, 'package.json');
  try {
    const lst = fs.lstatSync(pkgPath);
    if (lst.isSymbolicLink() || !lst.isFile()) return null;
    const realPkg = fs.realpathSync.native(pkgPath);
    if (!isContainedInRoot(realPkg, canonicalRoot)) return null;
    const parsed = JSON.parse(fs.readFileSync(realPkg, 'utf8')) as {
      scripts?: Record<string, unknown>;
    };
    const rawTest = typeof parsed.scripts?.test === 'string' ? parsed.scripts.test.trim() : '';
    if (!rawTest) return null;
    if (/[|&;<>`$()'"\\*?[\]{}!\r\n\t\x00-\x1f\x7f-\x9f]/.test(rawTest)) return null;
    const parts = rawTest.split(/ +/).filter(Boolean);
    const lower = parts.map((p) => p.toLowerCase());
    if (lower.length === 2 && lower[0] === 'vitest' && lower[1] === 'run') {
      return ['vitest', 'run'];
    }
    if (lower.length === 3 && lower[0] === 'npx' && lower[1] === 'vitest' && lower[2] === 'run') {
      return ['npx', 'vitest', 'run'];
    }
    if (lower.length === 1 && lower[0] === 'jest') {
      return ['jest'];
    }
    if (lower.length === 2 && lower[0] === 'npx' && lower[1] === 'jest') {
      return ['npx', 'jest'];
    }
    if (lower.length === 2 && isNodeExe(lower[0]!) && lower[1] === '--test') {
      return ['node', '--test'];
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Resolves a Cargo workspace member directory strictly inside `canonicalRoot` without symlinks
 * whose `Cargo.toml` declares `[package] name = "<pkgName>"`.
 */
export function resolveCargoWorkspacePackageDir(
  projectRoot: string,
  canonicalRoot: string,
  pkgName: string
): string | null {
  if (!SAFE_CARGO_PKG_NAME_RE.test(pkgName)) return null;

  const checkMemberDir = (relDirPosix: string): string | null => {
    const segs = relDirPosix.split('/').filter(Boolean);
    if (segs.length === 0 || segs.some((s) => s === '.' || s === '..')) return null;
    let cur = path.resolve(projectRoot);
    for (const seg of segs) {
      cur = path.join(cur, seg);
      try {
        const lst = fs.lstatSync(cur);
        if (lst.isSymbolicLink() || !lst.isDirectory()) return null;
        if (!isContainedInRoot(fs.realpathSync.native(cur), canonicalRoot)) return null;
      } catch {
        return null;
      }
    }
    const manifestPath = path.join(cur, 'Cargo.toml');
    try {
      const lst = fs.lstatSync(manifestPath);
      if (lst.isSymbolicLink() || !lst.isFile()) return null;
      const realManifest = fs.realpathSync.native(manifestPath);
      if (!isContainedInRoot(realManifest, canonicalRoot)) return null;
      const raw = fs.readFileSync(realManifest, 'utf8').replace(/\r\n/g, '\n');
      const pkgHeaderMatch = raw.match(/^\s*\[package\]\s*$/m);
      let section = raw;
      if (pkgHeaderMatch && pkgHeaderMatch.index !== undefined) {
        const afterHeader = raw.slice(pkgHeaderMatch.index + pkgHeaderMatch[0].length);
        const nextSec = afterHeader.search(/^\s*\[/m);
        section = nextSec === -1 ? afterHeader : afterHeader.slice(0, nextSec);
      }
      const nameMatch = section.match(/^\s*name\s*=\s*"([^"]+)"/m);
      if (nameMatch?.[1] === pkgName) {
        return fs.realpathSync.native(cur);
      }
    } catch {
      return null;
    }
    return null;
  };

  const direct = checkMemberDir(`crates/${pkgName}`);
  if (direct) return direct;

  const rootCargo = path.join(projectRoot, 'Cargo.toml');
  try {
    const lst = fs.lstatSync(rootCargo);
    if (lst.isSymbolicLink() || !lst.isFile()) return null;
    const realRootCargo = fs.realpathSync.native(rootCargo);
    if (!isContainedInRoot(realRootCargo, canonicalRoot)) return null;
    const raw = fs.readFileSync(realRootCargo, 'utf8');
    const wsMatch = raw.match(/^\s*\[workspace\][\s\S]*?members\s*=\s*\[([\s\S]*?)\]/m);
    if (!wsMatch) return null;
    for (const m of wsMatch[1]!.matchAll(/"([^"]+)"/g)) {
      const memberRel = m[1]!.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      if (!memberRel || memberRel.includes('*')) continue;
      const found = checkMemberDir(memberRel);
      if (found) return found;
    }
  } catch {
    return null;
  }
  return null;
}
