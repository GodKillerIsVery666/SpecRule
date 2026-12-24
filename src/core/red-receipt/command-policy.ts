import fs from 'node:fs';
import path from 'node:path';
import { resolveGitProjectContext } from '../git-commits.js';
import {
  resolveSystemExecutableOutsideRepo,
  SAFE_TEST_NAME_PATTERN_RE,
  verifyInRepoNonSymlinkTestFile,
  type RedCommandSpecializationResult,
  type RedSpecializationFailureCode
} from './driver-specializers.js';
import {
  isBareSourceOrTestFileToken,
  resolveTrustedPackageManagerTestScript,
  synthesizeBareTestFileRedTokens
} from './js-python-specializers.js';
import { getAllLanguageDrivers, type LanguageId } from './language-drivers.js';
import {
  isContainedInRoot,
  resolvePythonUnittestDottedTestFile,
  tokenizeCommandLine,
  unwrapStrictQuotedValue
} from './test-discovery.js';
import { RED_SHELL_METACHAR_RE } from './types.js';

export { isBareSourceOrTestFileToken, verifyInRepoNonSymlinkTestFile };

const RED_EVAL_FLAG_RE = /^(?:-e|--eval|-p|--print|-c|-r|--require|--import|--loader|--experimental-loader)$/;
const HARD_SHELL_DISALLOWED_RE = /[|&;<>`%\x00-\x1f\x7f-\x9f]|\$\(|\$\{/;

export interface RedSpecializationDiagnostic {
  matched: boolean;
  driverId?: LanguageId;
  result?: RedCommandSpecializationResult;
  reasonCode?: RedSpecializationFailureCode;
  reason?: string;
}

/**
 * Strictly parses & authorizes single-file targeted `--red --test <cmd>` invocations WITHOUT
 * requiring `--trust` ONLY for built-in zero-config runners (`node --test <files>` and
 * `python[3] [-B] -m unittest <files>`), returning an explicit `{ exe, args }` tuple to run
 * with `shell: false`.
 */
export function parseSafeTargetedRedCommand(
  projectRoot: string,
  command: string
): { exe: string; args: string[] } | null {
  const trimmed = command.trim();
  if (!trimmed || RED_SHELL_METACHAR_RE.test(trimmed)) return null;
  const rawTokens = tokenizeCommandLine(trimmed);
  if (rawTokens.length < 3 || rawTokens.some((t) => t.unclosedQuote)) return null;

  const tokens: string[] = [];
  for (const tok of rawTokens) {
    const val = unwrapStrictQuotedValue(tok.raw);
    if (!val) return null;
    tokens.push(val);
  }

  for (const tok of tokens.slice(1)) {
    const flagKey = tok.includes('=') ? tok.slice(0, tok.indexOf('=')) : tok;
    if (RED_EVAL_FLAG_RE.test(flagKey)) return null;
  }

  const rawExe = tokens[0]!;
  let resolvedExe: string | null = null;
  let runnerKind: 'node' | 'python-unittest' | null = null;
  let argStartIdx = -1;

  const hasPathSep = rawExe.includes('/') || rawExe.includes('\\') || rawExe.includes(':');
  const isCurrentNodeExe = (() => {
    try {
      const a = fs.realpathSync.native(path.resolve(rawExe));
      const b = fs.realpathSync.native(path.resolve(process.execPath));
      return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
    } catch {
      return false;
    }
  })();

  if (isCurrentNodeExe || (!hasPathSep && /^(?:node|node\.exe)$/i.test(rawExe))) {
    if (tokens[1] === '--test') {
      resolvedExe = process.execPath;
      runnerKind = 'node';
      argStartIdx = 2;
    }
  } else if (!hasPathSep && /^(?:python|python3|py)(?:\.exe)?$/i.test(rawExe)) {
    let idx = 1;
    if (tokens[idx] === '-B') idx++;
    if (tokens[idx] === '-m' && tokens[idx + 1] === 'unittest') {
      const bare = rawExe.toLowerCase().replace(/\.exe$/, '');
      resolvedExe = resolveSystemExecutableOutsideRepo(bare, projectRoot);
      runnerKind = 'python-unittest';
      argStartIdx = idx + 2;
    }
  }

  if (!resolvedExe || !runnerKind || argStartIdx === -1 || argStartIdx >= tokens.length) return null;

  let canonicalRoot = path.resolve(projectRoot);
  try {
    canonicalRoot = fs.realpathSync.native(canonicalRoot);
  } catch {
    // Keep resolved root
  }

  let verifiedFileCount = 0;
  const safeArgs = tokens.slice(1, argStartIdx);
  for (let i = argStartIdx; i < tokens.length; i++) {
    const arg = tokens[i]!;
    if (arg.startsWith('-')) {
      if (runnerKind === 'python-unittest') {
        if (
          arg === '-v' ||
          arg === '-q' ||
          arg === '--verbose' ||
          arg === '-f' ||
          arg === '--failfast'
        ) {
          safeArgs.push(arg);
          continue;
        }
        return null;
      }
      if (arg === '--test-name-pattern' && i + 1 < tokens.length) {
        const pat = tokens[i + 1]!;
        if (!pat || pat.startsWith('-') || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) return null;
        safeArgs.push(arg, pat);
        i++;
        continue;
      }
      if (arg.startsWith('--test-name-pattern=')) {
        const pat = arg.slice('--test-name-pattern='.length);
        if (!pat || pat.startsWith('-') || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) return null;
        safeArgs.push(arg);
        continue;
      }
      return null;
    }

    if (verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, arg)) {
      safeArgs.push(path.posix.normalize(arg.replace(/\\/g, '/')).replace(/^\.\//, ''));
      verifiedFileCount++;
      continue;
    }
    if (
      runnerKind === 'python-unittest' &&
      resolvePythonUnittestDottedTestFile(projectRoot, canonicalRoot, arg) !== null
    ) {
      safeArgs.push(arg);
      verifiedFileCount++;
      continue;
    }
    return null;
  }

  if (verifiedFileCount === 0) return null;
  return { exe: resolvedExe, args: safeArgs };
}

export function parseStrictArgvTokens(command: string): string[] | null {
  const trimmed = command.trim();
  if (!trimmed || RED_SHELL_METACHAR_RE.test(trimmed)) return null;
  const rawTokens = tokenizeCommandLine(trimmed);
  if (rawTokens.length === 0 || rawTokens.some((t) => t.unclosedQuote)) return null;
  const tokens: string[] = [];
  for (const tok of rawTokens) {
    const val = unwrapStrictQuotedValue(tok.raw);
    if (!val || RED_SHELL_METACHAR_RE.test(val)) return null;
    tokens.push(val);
  }
  return tokens;
}

/**
 * Tokenizes a specialization command while unconditionally rejecting dangerous shell operators
 * (`|`, `&`, `;`, `<`, `>`, `` ` ``, `%`, `$(`, `${`, control chars), delegating runner-specific
 * safe regex anchors (e.g. CTest `-R ^Test$`) to the matched `LanguageDriver`.
 */
function parseSpecializationArgvTokens(command: string): string[] | null {
  const trimmed = command.trim();
  if (!trimmed || HARD_SHELL_DISALLOWED_RE.test(trimmed)) return null;
  const rawTokens = tokenizeCommandLine(trimmed);
  if (rawTokens.length === 0 || rawTokens.some((t) => t.unclosedQuote)) return null;
  const tokens: string[] = [];
  for (const tok of rawTokens) {
    const val = unwrapStrictQuotedValue(tok.raw);
    if (!val || HARD_SHELL_DISALLOWED_RE.test(val)) return null;
    tokens.push(val);
  }
  return tokens;
}

/**
 * Table-driven dispatcher over `getAllLanguageDrivers()` returning a structured diagnostic result
 * (`matched`, `driverId`, `result` or `reasonCode` + human-readable `reason`) instead of silent `null`.
 */
export function diagnoseTrustedBaseRedSpecialization(
  projectRoot: string,
  scopedCmd: string,
  trustedConfigTestCmd: string
): RedSpecializationDiagnostic {
  const scopedTokens = parseSpecializationArgvTokens(scopedCmd);
  const baseTokens = parseSpecializationArgvTokens(trustedConfigTestCmd);
  if (!scopedTokens || !baseTokens) {
    return {
      matched: false,
      reasonCode: 'INVALID_SHELL_SYNTAX',
      reason: 'Command contains disallowed shell syntax or unclosed quotes.'
    };
  }
  let canonicalRoot = path.resolve(projectRoot);
  try {
    canonicalRoot = fs.realpathSync.native(canonicalRoot);
  } catch {
    // Keep resolved root
  }

  let effectiveScopedTokens = scopedTokens;
  const rawBaseHead = baseTokens.map((t) => t.toLowerCase());
  const unwrappedBase = resolveTrustedPackageManagerTestScript(projectRoot, canonicalRoot, rawBaseHead);
  const effectiveBaseTokens = unwrappedBase ?? baseTokens;
  const baseHead = effectiveBaseTokens.map((t) => t.toLowerCase());

  // Safely expand bare verified in-repo test file path (`--test tests/foo.test.mjs`) against trusted base command
  if (
    scopedTokens.length === 1 &&
    !RED_SHELL_METACHAR_RE.test(scopedTokens[0]!) &&
    verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, scopedTokens[0]!)
  ) {
    const synthesized = synthesizeBareTestFileRedTokens(
      projectRoot,
      canonicalRoot,
      scopedTokens[0]!,
      effectiveBaseTokens,
      baseHead
    );
    if (synthesized) {
      effectiveScopedTokens = synthesized;
    }
  }

  const rawExe = effectiveScopedTokens[0]!;
  if (rawExe.includes('/') || rawExe.includes('\\') || rawExe.includes(':')) {
    return {
      matched: false,
      reasonCode: 'INVALID_SHELL_SYNTAX',
      reason: 'Executable token cannot contain path separators.'
    };
  }

  const ctx = {
    projectRoot,
    canonicalRoot,
    scopedTokens: effectiveScopedTokens,
    baseTokens: effectiveBaseTokens,
    baseHead,
    scopedHead: effectiveScopedTokens.map((t) => t.toLowerCase())
  };

  for (const driver of getAllLanguageDrivers()) {
    const attempt = driver.specializeRedCommand(ctx);
    if (!attempt.applicable) continue;
    if (attempt.matched) {
      return {
        matched: true,
        driverId: driver.id,
        result: attempt.result
      };
    }
    return {
      matched: false,
      driverId: driver.id,
      reasonCode: attempt.reasonCode,
      reason: attempt.reason
    };
  }

  return {
    matched: false,
    reasonCode: 'UNSUPPORTED_RUNNER',
    reason: 'No built-in LanguageDriver matched this trusted base test command.'
  };
}

/**
 * Authorizes a strict, shell-free single-file or single-target `--red --test <scopedCmd>`
 * specialization ONLY when `trustedConfigTestCmd` is ALREADY verified as trusted in the
 * machine trust store. Delegates to the table-driven `diagnoseTrustedBaseRedSpecialization`.
 */
export function parseTrustedBaseRedSpecialization(
  projectRoot: string,
  scopedCmd: string,
  trustedConfigTestCmd: string
): { exe: string; args: string[]; env?: NodeJS.ProcessEnv } | null {
  const diag = diagnoseTrustedBaseRedSpecialization(projectRoot, scopedCmd, trustedConfigTestCmd);
  return diag.matched && diag.result ? diag.result : null;
}

export function isSafeTargetedRedTestCommand(projectRoot: string, command: string): boolean {
  return parseSafeTargetedRedCommand(projectRoot, command) !== null;
}

/**
 * Diagnostics helper ONLY (never authorizes execution): returns `true` strictly when
 * `scopedCmd` is a syntactically safe, shell-metacharacter-free, allowed-flag-only Vitest
 * specialization of already-trusted `trustedConfigTestCmd` whose ONLY reason for failing
 * `parseTrustedBaseRedSpecialization` is an external/dangling symlink/junction on
 * `node_modules`, `node_modules/vitest`, or the resolved vitest entry/bin target outside
 * the Git repository boundary (`boundaryRoot`).
 */
export function isExternalVitestNodeModulesBlocked(
  projectRoot: string,
  scopedCmd: string,
  trustedConfigTestCmd: string
): boolean {
  if (parseTrustedBaseRedSpecialization(projectRoot, scopedCmd, trustedConfigTestCmd) !== null) {
    return false;
  }
  const scopedTokens = parseStrictArgvTokens(scopedCmd);
  const baseTokens = parseStrictArgvTokens(trustedConfigTestCmd);
  if (!scopedTokens || !baseTokens || scopedTokens.length <= baseTokens.length) return false;
  const rawExe = scopedTokens[0]!;
  if (rawExe.includes('/') || rawExe.includes('\\') || rawExe.includes(':')) return false;

  const rawBaseHead = baseTokens.map((t) => t.toLowerCase());
  let canonicalRootForCheck = path.resolve(projectRoot);
  try {
    canonicalRootForCheck = fs.realpathSync.native(canonicalRootForCheck);
  } catch {
    // Keep resolved root
  }
  const unwrapped = resolveTrustedPackageManagerTestScript(
    projectRoot,
    canonicalRootForCheck,
    rawBaseHead
  );
  const effectiveBase = unwrapped ?? baseTokens;
  const baseHead = effectiveBase.map((t) => t.toLowerCase());
  const scopedHead = scopedTokens.map((t) => t.toLowerCase());
  const isBaseNpxVitest =
    baseHead.length === 3 && baseHead[0] === 'npx' && baseHead[1] === 'vitest' && baseHead[2] === 'run';
  const isBaseVitest =
    baseHead.length === 2 && baseHead[0] === 'vitest' && baseHead[1] === 'run';
  const isScopedNpxVitest =
    scopedHead.length >= 3 && scopedHead[0] === 'npx' && scopedHead[1] === 'vitest' && scopedHead[2] === 'run';
  const isScopedVitest =
    scopedHead.length >= 2 && scopedHead[0] === 'vitest' && scopedHead[1] === 'run';
  const matchesVitestBase = (isBaseNpxVitest || isBaseVitest) && (isScopedNpxVitest || isScopedVitest);
  if (!matchesVitestBase) return false;

  let canonicalRoot = path.resolve(projectRoot);
  try {
    canonicalRoot = fs.realpathSync.native(canonicalRoot);
  } catch {
    // Keep resolved root
  }

  const appended = scopedTokens.slice(isScopedNpxVitest ? 3 : 2);
  if (appended.length === 0) return false;
  let fileCount = 0;
  for (let i = 0; i < appended.length; i++) {
    const arg = appended[i]!;
    if (arg === '-t' && i + 1 < appended.length) {
      if (!SAFE_TEST_NAME_PATTERN_RE.test(appended[i + 1]!)) return false;
      i++;
      continue;
    }
    if (arg.startsWith('--testNamePattern=')) {
      const pat = arg.slice('--testNamePattern='.length);
      if (!pat || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) return false;
      continue;
    }
    if (arg.startsWith('-')) return false;
    if (!verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, arg)) return false;
    fileCount++;
  }
  if (fileCount === 0) return false;

  const gitCtx = resolveGitProjectContext(projectRoot);
  let boundaryRoot = canonicalRoot;
  if (gitCtx.isGit) {
    try {
      const canonicalRepoRoot = fs.realpathSync.native(path.resolve(gitCtx.repoRoot));
      if (isContainedInRoot(canonicalRoot, canonicalRepoRoot)) {
        boundaryRoot = canonicalRepoRoot;
      }
    } catch {
      // Keep canonicalRoot boundary
    }
  }
  const sameDirOs = (a: string, b: string): boolean =>
    process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  const isOutsideOrDanglingSymlink = (p: string): boolean => {
    try {
      const lst = fs.lstatSync(p);
      if (lst.isSymbolicLink()) {
        try {
          return !isContainedInRoot(fs.realpathSync.native(p), boundaryRoot);
        } catch {
          return true;
        }
      }
      const real = fs.realpathSync.native(p);
      return !isContainedInRoot(real, boundaryRoot);
    } catch {
      return false;
    }
  };

  let searchDir = canonicalRoot;
  for (let depth = 0; depth < 32; depth++) {
    if (!isContainedInRoot(searchDir, boundaryRoot)) break;
    const nmDir = path.join(searchDir, 'node_modules');
    if (fs.existsSync(nmDir) || (() => { try { fs.lstatSync(nmDir); return true; } catch { return false; } })()) {
      if (isOutsideOrDanglingSymlink(nmDir)) return true;
      const vitestDir = path.join(nmDir, 'vitest');
      if (fs.existsSync(vitestDir) || (() => { try { fs.lstatSync(vitestDir); return true; } catch { return false; } })()) {
        if (isOutsideOrDanglingSymlink(vitestDir)) return true;
        const vitestEntry = path.join(vitestDir, 'vitest.mjs');
        if (isOutsideOrDanglingSymlink(vitestEntry)) return true;
        const pkgPath = path.join(vitestDir, 'package.json');
        if (fs.existsSync(pkgPath)) {
          try {
            const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
              bin?: string | Record<string, string>;
            };
            const binRel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.vitest;
            if (typeof binRel === 'string' && binRel.trim()) {
              const binAbs = path.resolve(vitestDir, binRel);
              if (isOutsideOrDanglingSymlink(binAbs)) return true;
              if (isOutsideOrDanglingSymlink(path.dirname(binAbs))) return true;
            }
          } catch {
            // Ignore malformed package.json
          }
        }
      }
    }
    if (sameDirOs(searchDir, boundaryRoot)) break;
    const parent = path.dirname(searchDir);
    if (parent === searchDir) break;
    searchDir = parent;
  }
  return false;
}
