import fs from 'node:fs';
import path from 'node:path';
import { resolveGitProjectContext } from '../git-commits.js';
import { toPosixPath } from '../paths.js';
import { resolveCargoWorkspaceMemberByDir } from './cargo-workspace.js';
import {
  consumeAllowedPytestReadOnlyFlag,
  isBareSourceOrTestFileToken,
  parsePytestBaseTokens,
  resolveCargoWorkspacePackageDir,
  resolveTrustedPackageManagerTestScript,
  SAFE_CARGO_PKG_NAME_RE
} from './base-unwrap.js';
import {
  hasAnyShellMeta,
  hasExactBasePrefix,
  resolveSystemExecutableOutsideRepo,
  SAFE_TEST_NAME_PATTERN_RE,
  sanitizeTokenForDiag,
  verifyInRepoNonSymlinkTestFile,
  type RedCommandSpecializationContext,
  type RedDriverAttemptResult
} from './specializer-helpers.js';
import { isPathContainedOs, parsePythonUnittestDiscoverArgs } from './python-discover.js';
import { isContainedInRoot, resolvePythonUnittestDottedTestFile } from './test-discovery.js';

export {
  consumeAllowedPytestReadOnlyFlag,
  isBareSourceOrTestFileToken,
  parsePytestBaseTokens,
  resolveCargoWorkspacePackageDir,
  resolveTrustedPackageManagerTestScript,
  SAFE_CARGO_PKG_NAME_RE
};

const DISALLOWED_NODE_TEST_FLAG_RE =
  /^(?:-e|--eval|-p|--print|-r|--require|--import|--loader|--experimental-loader|--test-force-exit|--watch|--input-type|--conditions|-C|--env-file|--env-file-if-exists|--node-options|--v8-options|--inspect.*|--experimental-.*)$/i;
const SAFE_RUST_BARE_FILE_RE = /^tests\/([A-Za-z_][A-Za-z0-9_-]{0,120})(?:\/main)?\.rs$/;
const SAFE_RUST_WORKSPACE_BARE_FILE_RE =
  /^([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+){0,4})\/tests\/([A-Za-z_][A-Za-z0-9_-]{0,120})(?:\/main)?\.rs$/;

function isPythonExeName(token: string): boolean {
  return /^(?:python|python3|py)(?:\.exe)?$/i.test(token);
}

function isNodeExeName(token: string): boolean {
  return /^(?:node|node\.exe)$/i.test(token);
}

function resolveGitBoundaryRoot(projectRoot: string, canonicalRoot: string): string {
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit) return canonicalRoot;
  try {
    const repoReal = fs.realpathSync.native(path.resolve(gitCtx.repoRoot));
    if (isContainedInRoot(canonicalRoot, repoReal)) return repoReal;
  } catch {
    // Keep canonicalRoot boundary
  }
  return canonicalRoot;
}

/** Node.js built-in test runner (`node --test ...`) safe specialization */
export function specializeNodeTestRed(
  ctx: RedCommandSpecializationContext
): RedDriverAttemptResult {
  const { projectRoot, canonicalRoot, scopedTokens, baseHead, scopedHead } = ctx;
  const isBaseNodeTest =
    baseHead.length >= 2 && isNodeExeName(baseHead[0]!) && baseHead[1] === '--test';
  const isScopedNodeTest =
    scopedHead.length >= 2 && isNodeExeName(scopedHead[0]!) && scopedHead[1] === '--test';
  if (!isBaseNodeTest || !isScopedNodeTest) return { applicable: false };
  if (hasAnyShellMeta(scopedTokens)) {
    return {
      applicable: true,
      matched: false,
      reasonCode: 'INVALID_SHELL_SYNTAX',
      reason: 'Disallowed shell metacharacter in node --test command.'
    };
  }
  const rest = scopedTokens.slice(2);
  if (rest.length === 0) {
    return {
      applicable: true,
      matched: false,
      reasonCode: 'MISSING_FILTER_TARGET',
      reason: 'node --test specialization requires at least one verified in-repo test file.'
    };
  }
  let fileCount = 0;
  const safeRest: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    const flagKey = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg;
    if (DISALLOWED_NODE_TEST_FLAG_RE.test(flagKey)) {
      return {
        applicable: true,
        matched: false,
        reasonCode: 'DISALLOWED_FLAG',
        reason: `Disallowed Node flag "${sanitizeTokenForDiag(flagKey)}".`
      };
    }
    if (arg === '--test-name-pattern' && i + 1 < rest.length) {
      const pat = rest[i + 1]!;
      if (!pat || pat.startsWith('-') || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) {
        return {
          applicable: true,
          matched: false,
          reasonCode: 'DISALLOWED_FLAG',
          reason: 'Invalid node --test-name-pattern value.'
        };
      }
      safeRest.push(arg, pat);
      i++;
      continue;
    }
    if (arg.startsWith('--test-name-pattern=')) {
      const pat = arg.slice('--test-name-pattern='.length);
      if (!pat || pat.startsWith('-') || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) {
        return {
          applicable: true,
          matched: false,
          reasonCode: 'DISALLOWED_FLAG',
          reason: 'Invalid node --test-name-pattern value.'
        };
      }
      safeRest.push(arg);
      continue;
    }
    if (arg.startsWith('-')) {
      return {
        applicable: true,
        matched: false,
        reasonCode: 'DISALLOWED_FLAG',
        reason: `Disallowed node --test flag "${sanitizeTokenForDiag(arg)}".`
      };
    }
    if (!verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, arg)) {
      return {
        applicable: true,
        matched: false,
        reasonCode: 'INVALID_TEST_TARGET',
        reason: `Target "${sanitizeTokenForDiag(arg)}" is not a verified in-repo test file.`
      };
    }
    safeRest.push(path.posix.normalize(toPosixPath(arg).replace(/\\/g, '/')).replace(/^\.\//, ''));
    fileCount++;
  }
  if (fileCount === 0) {
    return {
      applicable: true,
      matched: false,
      reasonCode: 'MISSING_FILTER_TARGET',
      reason: 'node --test specialization requires at least one verified in-repo test file.'
    };
  }
  return {
    applicable: true,
    matched: true,
    result: { exe: process.execPath, args: ['--test', ...safeRest] }
  };
}

/** Jest (`npx jest` or `jest`) safe specialization with strict in-repo node_modules containment */
export function specializeJestRed(ctx: RedCommandSpecializationContext): RedDriverAttemptResult {
  const { projectRoot, canonicalRoot, baseTokens, scopedTokens, baseHead, scopedHead } = ctx;
  const isBaseNpxJest = baseHead.length === 2 && baseHead[0] === 'npx' && baseHead[1] === 'jest';
  const isBaseJest = baseHead.length === 1 && baseHead[0] === 'jest';
  const isScopedNpxJest = scopedHead.length >= 2 && scopedHead[0] === 'npx' && scopedHead[1] === 'jest';
  const isScopedJest = scopedHead.length >= 1 && scopedHead[0] === 'jest';
  const matchesBase = (isBaseNpxJest || isBaseJest) && (isScopedNpxJest || isScopedJest);
  if (!matchesBase) return { applicable: false };
  if (hasAnyShellMeta(scopedTokens)) {
    return {
      applicable: true,
      matched: false,
      reasonCode: 'INVALID_SHELL_SYNTAX',
      reason: 'Disallowed shell metacharacter in Jest command.'
    };
  }
  const appended = scopedTokens.slice(isScopedNpxJest ? 2 : 1);
  let fileCount = 0;
  for (let i = 0; i < appended.length; i++) {
    const arg = appended[i]!;
    if ((arg === '-t' || arg === '--testNamePattern') && i + 1 < appended.length) {
      const pat = appended[i + 1]!;
      if (!pat || pat.startsWith('-') || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) {
        return {
          applicable: true,
          matched: false,
          reasonCode: 'DISALLOWED_FLAG',
          reason: 'Invalid Jest test name pattern.'
        };
      }
      i++;
      continue;
    }
    if (arg.startsWith('--testNamePattern=')) {
      const pat = arg.slice('--testNamePattern='.length);
      if (!pat || pat.startsWith('-') || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) {
        return {
          applicable: true,
          matched: false,
          reasonCode: 'DISALLOWED_FLAG',
          reason: 'Invalid Jest --testNamePattern value.'
        };
      }
      continue;
    }
    if (arg.startsWith('-')) {
      return {
        applicable: true,
        matched: false,
        reasonCode: 'DISALLOWED_FLAG',
        reason: `Disallowed Jest flag "${sanitizeTokenForDiag(arg)}".`
      };
    }
    if (!verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, arg)) {
      return {
        applicable: true,
        matched: false,
        reasonCode: 'INVALID_TEST_TARGET',
        reason: `Target "${sanitizeTokenForDiag(arg)}" is not a verified in-repo test file.`
      };
    }
    fileCount++;
  }
  if (fileCount === 0) {
    return {
      applicable: true,
      matched: false,
      reasonCode: 'MISSING_FILTER_TARGET',
      reason: 'Jest specialization requires at least one verified in-repo test file.'
    };
  }

  const boundaryRoot = resolveGitBoundaryRoot(projectRoot, canonicalRoot);
  const sameDirOs = (a: string, b: string): boolean =>
    process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  const verifyContainedNodePath = (p: string, expectDir: boolean): string | null => {
    const lst = fs.lstatSync(p);
    if (lst.isSymbolicLink()) {
      const real = fs.realpathSync.native(p);
      if (!isContainedInRoot(real, boundaryRoot)) return null;
      const st = fs.statSync(real);
      return (expectDir ? st.isDirectory() : st.isFile()) ? real : null;
    }
    if (expectDir ? !lst.isDirectory() : !lst.isFile()) return null;
    const real = fs.realpathSync.native(p);
    return isContainedInRoot(real, boundaryRoot) ? real : null;
  };

  let searchDir = canonicalRoot;
  for (let depth = 0; depth < 32; depth++) {
    if (!isContainedInRoot(searchDir, boundaryRoot)) break;
    const nmDir = path.join(searchDir, 'node_modules');
    if (fs.existsSync(nmDir) || (() => { try { fs.lstatSync(nmDir); return true; } catch { return false; } })()) {
      try {
        if (!verifyContainedNodePath(nmDir, true)) {
          return {
            applicable: true,
            matched: false,
            reasonCode: 'EXTERNAL_SYMLINK_BLOCKED',
            reason: 'node_modules symlink points outside repository boundary.'
          };
        }
      } catch {
        return {
          applicable: true,
          matched: false,
          reasonCode: 'EXTERNAL_SYMLINK_BLOCKED',
          reason: 'Cannot safely inspect node_modules.'
        };
      }
      const jestDir = path.join(nmDir, 'jest');
      if (fs.existsSync(jestDir) || (() => { try { fs.lstatSync(jestDir); return true; } catch { return false; } })()) {
        try {
          const jestDirReal = verifyContainedNodePath(jestDir, true);
          if (!jestDirReal) {
            return {
              applicable: true,
              matched: false,
              reasonCode: 'EXTERNAL_SYMLINK_BLOCKED',
              reason: 'node_modules/jest symlink points outside repository boundary.'
            };
          }
          const pkgPath = path.join(jestDirReal, 'package.json');
          const pkgReal = verifyContainedNodePath(pkgPath, false);
          if (!pkgReal) {
            return {
              applicable: true,
              matched: false,
              reasonCode: 'EXTERNAL_SYMLINK_BLOCKED',
              reason: 'Invalid or out-of-repo jest package.json.'
            };
          }
          const pkg = JSON.parse(fs.readFileSync(pkgReal, 'utf8')) as {
            name?: unknown;
            bin?: string | Record<string, string>;
          };
          if (pkg.name !== 'jest') {
            return {
              applicable: true,
              matched: false,
              reasonCode: 'EXTERNAL_SYMLINK_BLOCKED',
              reason: 'Spoofed jest package name rejected.'
            };
          }
          const binRel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.jest ?? 'bin/jest.js';
          const binAbs = path.resolve(jestDirReal, binRel);
          const binReal = verifyContainedNodePath(binAbs, false);
          const binParentReal = verifyContainedNodePath(path.dirname(binAbs), true);
          if (
            !binReal ||
            !binParentReal ||
            !isContainedInRoot(binReal, jestDirReal) ||
            !isContainedInRoot(binParentReal, jestDirReal)
          ) {
            return {
              applicable: true,
              matched: false,
              reasonCode: 'EXTERNAL_SYMLINK_BLOCKED',
              reason: 'Jest executable resolves outside node_modules/jest package boundary.'
            };
          }
          const safeAppended = appended.map((tok) =>
            !tok.startsWith('-') && verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, tok)
              ? path.posix.normalize(toPosixPath(tok).replace(/\\/g, '/')).replace(/^\.\//, '')
              : tok
          );
          return {
            applicable: true,
            matched: true,
            result: { exe: process.execPath, args: [binReal, ...safeAppended] }
          };
        } catch {
          return {
            applicable: true,
            matched: false,
            reasonCode: 'EXTERNAL_SYMLINK_BLOCKED',
            reason: 'Failed to verify in-repo jest installation.'
          };
        }
      }
    }
    if (sameDirOs(searchDir, boundaryRoot)) break;
    const parent = path.dirname(searchDir);
    if (parent === searchDir) break;
    searchDir = parent;
  }
  return {
    applicable: true,
    matched: false,
    reasonCode: 'BINARY_NOT_FOUND',
    reason: 'Local in-repo node_modules/jest executable not found.'
  };
}

/** Python stdlib unittest (`python[3]/py [-B] -m unittest [discover ...]`) safe specialization */
export function specializeUnittestRed(
  ctx: RedCommandSpecializationContext
): RedDriverAttemptResult {
  const { projectRoot, canonicalRoot, scopedTokens, baseTokens, baseHead, scopedHead } = ctx;
  const parseUnittestHead = (tokens: readonly string[]): { exeIdx: number; afterModuleIdx: number } | null => {
    if (tokens.length < 3 || !isPythonExeName(tokens[0]!)) return null;
    let idx = 1;
    if (tokens[idx] === '-B') idx++;
    if (tokens[idx] === '-m' && tokens[idx + 1] === 'unittest') {
      return { exeIdx: 0, afterModuleIdx: idx + 2 };
    }
    return null;
  };
  const baseMatch = parseUnittestHead(baseTokens);
  const scopedMatch = parseUnittestHead(scopedTokens);
  if (!baseMatch || !scopedMatch || baseHead[0] !== scopedHead[0]) return { applicable: false };
  if (hasAnyShellMeta(scopedTokens)) {
    return {
      applicable: true,
      matched: false,
      reasonCode: 'INVALID_SHELL_SYNTAX',
      reason: 'Disallowed shell metacharacter in python unittest command.'
    };
  }
  const rest = scopedTokens.slice(scopedMatch.afterModuleIdx);
  if (rest.length === 0) {
    return {
      applicable: true,
      matched: false,
      reasonCode: 'MISSING_FILTER_TARGET',
      reason: 'python unittest specialization requires at least one verified test target.'
    };
  }
  const safeRest: string[] = [];
  if (rest[0] === 'discover') {
    const baseRest = baseTokens.slice(baseMatch.afterModuleIdx);
    if (baseRest[0] !== 'discover') {
      return {
        applicable: true,
        matched: false,
        reasonCode: 'INVALID_TEST_TARGET',
        reason: 'Cannot widen a non-discover trusted unittest base command into `unittest discover`.'
      };
    }
    const baseDiscover = parsePythonUnittestDiscoverArgs(projectRoot, canonicalRoot, baseRest);
    if (!baseDiscover.ok) {
      return {
        applicable: true,
        matched: false,
        reasonCode: baseDiscover.reasonCode,
        reason: `Trusted base unittest discover command is outside safe bounds: ${baseDiscover.reason}`
      };
    }
    const parsedDiscover = parsePythonUnittestDiscoverArgs(projectRoot, canonicalRoot, rest);
    if (!parsedDiscover.ok) {
      return {
        applicable: true,
        matched: false,
        reasonCode: parsedDiscover.reasonCode,
        reason: parsedDiscover.reason
      };
    }
    // Enforce monotonic narrowing: scoped `-s` (and `-t` if constrained) and every discovered file
    // MUST stay strictly within the trusted base `discover` scope.
    const baseFileSet = new Set(baseDiscover.matchedTestFiles);
    const widened =
      !isPathContainedOs(parsedDiscover.startRealDir, baseDiscover.startRealDir) ||
      (baseDiscover.topRealDir !== null &&
        parsedDiscover.topRealDir !== null &&
        !isPathContainedOs(parsedDiscover.topRealDir, baseDiscover.topRealDir)) ||
      parsedDiscover.matchedTestFiles.some((f) => !baseFileSet.has(f));
    if (widened) {
      return {
        applicable: true,
        matched: false,
        reasonCode: 'INVALID_TEST_TARGET',
        reason: 'Scoped unittest discover command widens beyond trusted base testCommand scope.'
      };
    }
    safeRest.push(...parsedDiscover.safeArgs);
  } else {
    let targetCount = 0;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i]!;
      if (arg === 'discover') {
        return {
          applicable: true,
          matched: false,
          reasonCode: 'INVALID_TEST_TARGET',
          reason: 'python unittest discover subcommand must appear first and cannot mix with positional targets.'
        };
      }
      if (arg === '-v' || arg === '-q' || arg === '--verbose' || arg === '-f' || arg === '--failfast') {
        safeRest.push(arg);
        continue;
      }
      if (arg === '-k' && i + 1 < rest.length) {
        const pat = rest[i + 1]!;
        if (!pat || pat.startsWith('-') || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) {
          return {
            applicable: true,
            matched: false,
            reasonCode: 'DISALLOWED_FLAG',
            reason: 'Invalid python unittest -k pattern.'
          };
        }
        safeRest.push(arg, pat);
        i++;
        continue;
      }
      if (arg.startsWith('-')) {
        return {
          applicable: true,
          matched: false,
          reasonCode: 'DISALLOWED_FLAG',
          reason: `Disallowed python unittest flag "${sanitizeTokenForDiag(arg)}".`
        };
      }
      const isFile = verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, arg);
      const isDotted = !isFile && resolvePythonUnittestDottedTestFile(projectRoot, canonicalRoot, arg) !== null;
      if (!isFile && !isDotted) {
        return {
          applicable: true,
          matched: false,
          reasonCode: 'INVALID_TEST_TARGET',
          reason: `Target "${sanitizeTokenForDiag(arg)}" is not a verified in-repo Python test file or module.`
        };
      }
      safeRest.push(
        isFile ? path.posix.normalize(toPosixPath(arg).replace(/\\/g, '/')).replace(/^\.\//, '') : arg
      );
      targetCount++;
    }
    if (targetCount === 0) {
      return {
        applicable: true,
        matched: false,
        reasonCode: 'MISSING_FILTER_TARGET',
        reason: 'python unittest specialization requires at least one verified test target.'
      };
    }
  }
  const bare = scopedTokens[0]!.toLowerCase().replace(/\.exe$/, '');
  const exe = resolveSystemExecutableOutsideRepo(bare, projectRoot);
  if (!exe) {
    return {
      applicable: true,
      matched: false,
      reasonCode: 'BINARY_NOT_FOUND',
      reason: `System executable "${bare}" not found outside repository.`
    };
  }
  return {
    applicable: true,
    matched: true,
    result: { exe, args: [...scopedTokens.slice(1, scopedMatch.afterModuleIdx), ...safeRest] }
  };
}

/**
 * Safely expands a verified in-repo bare test file path (`--test tests/foo.test.mjs`) into
 * a full argv tuple matching the already-trusted repository `testCommand`. The synthesized
 * command is subsequently validated through the exact same `LanguageDriver` security policy.
 */
export function synthesizeBareTestFileRedTokens(
  projectRoot: string,
  canonicalRoot: string,
  rawTarget: string,
  baseTokens: readonly string[],
  baseHead: readonly string[]
): string[] | null {
  if (!rawTarget || rawTarget.startsWith('-')) return null;
  if (!verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, rawTarget)) return null;
  const relFile = path.posix.normalize(toPosixPath(rawTarget).replace(/\\/g, '/')).replace(/^\.\//, '');

  // 1. `node --test ...`
  if (baseHead.length >= 2 && isNodeExeName(baseHead[0]!) && baseHead[1] === '--test') {
    return [baseTokens[0]!, '--test', relFile];
  }
  // 2. `npx vitest run` / `vitest run`
  if (
    (baseHead.length === 3 && baseHead[0] === 'npx' && baseHead[1] === 'vitest' && baseHead[2] === 'run') ||
    (baseHead.length === 2 && baseHead[0] === 'vitest' && baseHead[1] === 'run')
  ) {
    return [...baseTokens, relFile];
  }
  // 3. `npx jest` / `jest`
  if (
    (baseHead.length === 2 && baseHead[0] === 'npx' && baseHead[1] === 'jest') ||
    (baseHead.length === 1 && baseHead[0] === 'jest')
  ) {
    return [...baseTokens, relFile];
  }
  // 4. `pytest [readonly-flags]` / `python [-B] -m pytest [readonly-flags]`
  if (parsePytestBaseTokens(baseTokens, baseHead) !== null) {
    return [...baseTokens, relFile];
  }
  // 5. `python[3] [-B] -m unittest [discover ...]`
  if (isPythonExeName(baseTokens[0] ?? '')) {
    if (baseTokens[1] === '-m' && baseTokens[2] === 'unittest') {
      return [baseTokens[0]!, '-m', 'unittest', relFile];
    }
    if (baseTokens[1] === '-B' && baseTokens[2] === '-m' && baseTokens[3] === 'unittest') {
      return [baseTokens[0]!, '-B', '-m', 'unittest', relFile];
    }
  }
  // 6. `cargo test` -> `cargo test [--test <stem>]` or workspace `crates/<pkg>/tests/<stem>.rs`
  if (baseHead.length >= 2 && baseHead[0] === 'cargo' && baseHead[1] === 'test') {
    const insertBeforeDd = (extra: string[]): string[] => {
      const ddIdx = baseTokens.indexOf('--');
      if (ddIdx !== -1) {
        return [...baseTokens.slice(0, ddIdx), ...extra, ...baseTokens.slice(ddIdx)];
      }
      return [...baseTokens, ...extra];
    };
    const rustMatch = relFile.match(SAFE_RUST_BARE_FILE_RE);
    if (rustMatch) {
      return insertBeforeDd(['--test', rustMatch[1]!]);
    }
    const wsMatch = relFile.match(SAFE_RUST_WORKSPACE_BARE_FILE_RE);
    if (wsMatch) {
      const [, memberRelDir, testStem] = wsMatch;
      const memberSegs = memberRelDir!.split('/');
      if (memberSegs.some((s) => !s || s === '.' || s === '..')) return null;
      const memberAbs = path.resolve(projectRoot, ...memberSegs);
      const memberInfo = resolveCargoWorkspaceMemberByDir(projectRoot, canonicalRoot, memberAbs);
      if (memberInfo) {
        const pkgName = memberInfo.pkgName;
        const basePkgs: string[] = [];
        for (let i = 2; i < baseTokens.length; i++) {
          const t = baseTokens[i]!;
          if (t === '--') break;
          if ((t === '-p' || t === '--package') && i + 1 < baseTokens.length) {
            basePkgs.push(baseTokens[i + 1]!);
            i++;
          } else if (t.startsWith('--package=')) {
            basePkgs.push(t.slice('--package='.length));
          } else if (t.startsWith('-p') && t.length > 2) {
            basePkgs.push(t.slice(2));
          }
        }
        if (basePkgs.some((p) => p !== pkgName)) return null;
        return insertBeforeDd(basePkgs.length > 0 ? ['--test', testStem!] : ['-p', pkgName, '--test', testStem!]);
      }
    }
    return null;
  }
  // 7. `go test ...` -> `go test ./<pkg>`
  if (baseHead.length >= 2 && baseHead[0] === 'go' && baseHead[1] === 'test' && relFile.endsWith('_test.go')) {
    const dirPart = path.posix.dirname(relFile);
    return ['go', 'test', dirPart === '.' ? '.' : `./${dirPart}`];
  }
  return null;
}
