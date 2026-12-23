import fs from 'node:fs';
import path from 'node:path';
import { resolveGitProjectContext } from '../git-commits.js';
import { toPosixPath } from '../paths.js';
import { isTestSourcePath } from '../review-planner.js';
import { isContainedInRoot } from './test-discovery.js';
import { RED_SHELL_METACHAR_RE } from './types.js';

export const SAFE_TEST_NAME_PATTERN_RE = /^[A-Za-z0-9_.\s\-\[\]:/]+$/;
const SAFE_RUST_OR_TEST_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_:-]{0,120}$/;
const SAFE_BARE_EXE_NAME_RE = /^[A-Za-z0-9._-]+$/;

import {
  specializeJestRed,
  specializeNodeTestRed,
  specializeUnittestRed
} from './js-python-specializers.js';

export {
  specializeCppRed,
  specializeDotnetRed,
  specializeJvmRed,
  specializeKotlinRed
} from './compiled-specializers.js';

export type RedSpecializationFailureCode =
  | 'INVALID_SHELL_SYNTAX'
  | 'UNSUPPORTED_RUNNER'
  | 'PREFIX_MISMATCH'
  | 'DISALLOWED_FLAG'
  | 'MISSING_FILTER_TARGET'
  | 'INVALID_TEST_TARGET'
  | 'EXTERNAL_SYMLINK_BLOCKED'
  | 'BINARY_NOT_FOUND';

export interface RedCommandSpecializationResult {
  exe: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}

export interface RedCommandSpecializationContext {
  projectRoot: string;
  canonicalRoot: string;
  scopedTokens: string[];
  baseTokens: string[];
  baseHead: string[];
  scopedHead: string[];
}

export type RedDriverAttemptResult =
  | { applicable: false }
  | { applicable: true; matched: true; result: RedCommandSpecializationResult }
  | {
      applicable: true;
      matched: false;
      reasonCode: RedSpecializationFailureCode;
      reason: string;
    };

export function resolveSystemExecutableOutsideRepo(
  bareName: string,
  projectRoot: string
): string | null {
  const cleanName = bareName.trim();
  if (!cleanName || cleanName.includes('..') || !SAFE_BARE_EXE_NAME_RE.test(cleanName)) {
    return null;
  }
  let rootReal = path.resolve(projectRoot);
  try {
    rootReal = fs.realpathSync.native(rootReal);
  } catch {
    // Keep resolved root
  }
  let boundaryRoot = rootReal;
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (gitCtx.isGit) {
    try {
      const repoReal = fs.realpathSync.native(path.resolve(gitCtx.repoRoot));
      if (isContainedInRoot(rootReal, repoReal)) boundaryRoot = repoReal;
    } catch {
      // Keep rootReal boundary
    }
  }
  const pathEnv = process.env.PATH || process.env.Path || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  // On Windows, only resolve `.exe` (never `.cmd`/`.bat`, which cannot run safely with `shell: false`).
  const exts = process.platform === 'win32' ? ['.exe'] : [''];
  for (const rawDir of dirs) {
    const dir = rawDir.replace(/^"+|"+$/g, '').trim();
    if (!dir || dir === '.' || !path.isAbsolute(dir)) continue;
    let dirReal = path.resolve(dir);
    try {
      dirReal = fs.realpathSync.native(dirReal);
    } catch {
      continue;
    }
    if (isContainedInRoot(dirReal, rootReal) || isContainedInRoot(dirReal, boundaryRoot)) continue;
    for (const ext of exts) {
      const candidate = path.join(dirReal, cleanName.endsWith(ext) ? cleanName : `${cleanName}${ext}`);
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        // Re-verify canonical realpath of the resolved file itself to block symlinks pointing back inside repo!
        const candidateReal = fs.realpathSync.native(candidate);
        if (isContainedInRoot(candidateReal, rootReal) || isContainedInRoot(candidateReal, boundaryRoot)) {
          continue;
        }
        return candidateReal;
      } catch {
        // Not in this PATH dir
      }
    }
  }
  return null;
}

export function verifyInRepoNonSymlinkTestFile(
  projectRoot: string,
  canonicalRoot: string,
  rawArg: string
): boolean {
  if (
    !rawArg ||
    rawArg.startsWith('/') ||
    rawArg.startsWith('\\') ||
    path.isAbsolute(rawArg) ||
    /^[A-Za-z]:/.test(rawArg)
  ) {
    return false;
  }
  const rawPosix = toPosixPath(rawArg).replace(/\\/g, '/');
  const rawSegments = rawPosix.split('/');
  // Reject ANY raw `..` segment BEFORE lexical normalization so `symlink/../tests/foo.ts`
  // can NEVER fold past an intermediate symlink check!
  if (rawSegments.some((seg, idx) => seg === '..' || (seg === '' && idx > 0))) {
    return false;
  }
  const norm = path.posix.normalize(rawPosix).replace(/^\.\//, '');
  if (
    !norm ||
    norm === '.' ||
    norm === '..' ||
    norm.startsWith('/') ||
    norm.startsWith('../') ||
    !isTestSourcePath(norm)
  ) {
    return false;
  }
  const parts = norm.split('/');
  let curDir = path.resolve(projectRoot);
  for (let i = 0; i < parts.length - 1; i++) {
    curDir = path.join(curDir, parts[i]!);
    if (!isContainedInRoot(curDir, projectRoot)) return false;
    try {
      const dirLst = fs.lstatSync(curDir);
      if (dirLst.isSymbolicLink() || !dirLst.isDirectory()) return false;
      if (!isContainedInRoot(fs.realpathSync.native(curDir), canonicalRoot)) return false;
    } catch {
      return false;
    }
  }
  const abs = path.resolve(projectRoot, ...parts);
  if (!isContainedInRoot(abs, projectRoot)) return false;
  try {
    const lst = fs.lstatSync(abs);
    if (lst.isSymbolicLink() || !lst.isFile()) return false;
    const realAbs = fs.realpathSync.native(abs);
    if (!isContainedInRoot(realAbs, canonicalRoot)) return false;
    const canonicalRel = toPosixPath(path.relative(canonicalRoot, realAbs));
    return Boolean(canonicalRel && !canonicalRel.startsWith('..') && isTestSourcePath(canonicalRel));
  } catch {
    return false;
  }
}

export function sanitizeTokenForDiag(token: string): string {
  return token.replace(/[\x00-\x1f\x7f-\x9f|&;<>`$%^!()]/g, '').slice(0, 64);
}

export function hasAnyShellMeta(tokens: readonly string[]): boolean {
  return tokens.some((tok) => RED_SHELL_METACHAR_RE.test(tok));
}

export function hasExactBasePrefix(baseTokens: readonly string[], scopedTokens: readonly string[]): boolean {
  return (
    scopedTokens.length > baseTokens.length &&
    baseTokens.every((tok, idx) => scopedTokens[idx] === tok)
  );
}

/** 1. JS / TS (`npx vitest run`, `vitest run`, `npx jest`, `jest`, or `node --test`) */
export function specializeJsRed(ctx: RedCommandSpecializationContext): RedDriverAttemptResult {
  const nodeAttempt = specializeNodeTestRed(ctx);
  if (nodeAttempt.applicable) return nodeAttempt;
  const jestAttempt = specializeJestRed(ctx);
  if (jestAttempt.applicable) return jestAttempt;

  const { projectRoot, canonicalRoot, baseTokens, scopedTokens, baseHead, scopedHead } = ctx;
  const isBaseNpxVitest =
    baseHead.length === 3 && baseHead[0] === 'npx' && baseHead[1] === 'vitest' && baseHead[2] === 'run';
  const isBaseVitest = baseHead.length === 2 && baseHead[0] === 'vitest' && baseHead[1] === 'run';
  const matchesBase =
    (isBaseNpxVitest &&
      scopedHead[0] === 'npx' &&
      scopedHead[1] === 'vitest' &&
      scopedHead[2] === 'run') ||
    (isBaseVitest && scopedHead[0] === 'vitest' && scopedHead[1] === 'run');
  if (!matchesBase) return { applicable: false };
  if (hasAnyShellMeta(scopedTokens)) {
    return { applicable: true, matched: false, reasonCode: 'INVALID_SHELL_SYNTAX', reason: 'Disallowed shell metacharacter in Vitest command.' };
  }
  const appended = scopedTokens.slice(baseTokens.length);
  if (appended.length === 0) {
    return { applicable: true, matched: false, reasonCode: 'MISSING_FILTER_TARGET', reason: 'Vitest specialization requires at least one in-repo test file.' };
  }
  let fileCount = 0;
  for (let i = 0; i < appended.length; i++) {
    const arg = appended[i]!;
    if (arg === '-t' && i + 1 < appended.length) {
      const pat = appended[i + 1]!;
      if (pat.startsWith('-') || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) {
        return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: 'Invalid Vitest -t test name pattern.' };
      }
      i++;
      continue;
    }
    if (arg.startsWith('--testNamePattern=')) {
      const pat = arg.slice('--testNamePattern='.length);
      if (!pat || pat.startsWith('-') || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) {
        return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: 'Invalid Vitest --testNamePattern value.' };
      }
      continue;
    }
    if (arg.startsWith('-')) {
      return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Disallowed Vitest flag "${sanitizeTokenForDiag(arg)}".` };
    }
    if (!verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, arg)) {
      return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Target "${sanitizeTokenForDiag(arg)}" is not a verified in-repo test file.` };
    }
    fileCount++;
  }
  if (fileCount === 0) {
    return { applicable: true, matched: false, reasonCode: 'MISSING_FILTER_TARGET', reason: 'Vitest specialization requires at least one verified test file.' };
  }

  const gitCtx = resolveGitProjectContext(projectRoot);
  let boundaryRoot = canonicalRoot;
  if (gitCtx.isGit) {
    try {
      const canonicalRepoRoot = fs.realpathSync.native(path.resolve(gitCtx.repoRoot));
      if (isContainedInRoot(canonicalRoot, canonicalRepoRoot)) boundaryRoot = canonicalRepoRoot;
    } catch {
      // Keep canonicalRoot boundary
    }
  }
  const sameDirOs = (a: string, b: string): boolean =>
    process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

  let searchDir = canonicalRoot;
  for (let depth = 0; depth < 32; depth++) {
    if (!isContainedInRoot(searchDir, boundaryRoot)) break;
    const nmDir = path.join(searchDir, 'node_modules');
    let nmLst: fs.Stats | null = null;
    try {
      nmLst = fs.lstatSync(nmDir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'Cannot safely inspect node_modules.' };
      }
    }
    if (nmLst) {
      if (nmLst.isSymbolicLink()) {
        try {
          if (!isContainedInRoot(fs.realpathSync.native(nmDir), boundaryRoot)) {
            return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'node_modules symlink points outside repository boundary.' };
          }
        } catch {
          return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'Dangling node_modules symlink blocked.' };
        }
      } else if (!nmLst.isDirectory()) {
        return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'node_modules is not a directory.' };
      }

      const vitestDir = path.join(nmDir, 'vitest');
      let vdLst: fs.Stats | null = null;
      try {
        vdLst = fs.lstatSync(vitestDir);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
          return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'Cannot safely inspect node_modules/vitest.' };
        }
      }
      if (vdLst) {
        if (vdLst.isSymbolicLink()) {
          try {
            if (!isContainedInRoot(fs.realpathSync.native(vitestDir), boundaryRoot)) {
              return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'node_modules/vitest symlink points outside repository boundary.' };
            }
          } catch {
            return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'Dangling node_modules/vitest symlink blocked.' };
          }
        } else if (!vdLst.isDirectory()) {
          return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'node_modules/vitest is not a directory.' };
        }
        const vitestEntry = path.join(vitestDir, 'vitest.mjs');
        let entryPresent = false;
        try {
          fs.lstatSync(vitestEntry);
          entryPresent = true;
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
            return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'Cannot inspect vitest.mjs.' };
          }
        }
        if (entryPresent) {
          try {
            if (!fs.statSync(vitestEntry).isFile()) {
              return { applicable: true, matched: false, reasonCode: 'BINARY_NOT_FOUND', reason: 'vitest.mjs is not a file.' };
            }
            const vitestReal = fs.realpathSync.native(vitestEntry);
            if (!isContainedInRoot(vitestReal, boundaryRoot)) {
              return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'vitest.mjs resolves outside repository boundary.' };
            }
            const pkgJsonPath = path.join(path.dirname(vitestReal), 'package.json');
            let pkgPresent = false;
            try {
              fs.lstatSync(pkgJsonPath);
              pkgPresent = true;
            } catch (err) {
              if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
                return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'Cannot inspect vitest package.json.' };
              }
            }
            if (pkgPresent) {
              if (!fs.statSync(pkgJsonPath).isFile()) {
                return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'Invalid vitest package.json.' };
              }
              const pkgReal = fs.realpathSync.native(pkgJsonPath);
              if (!isContainedInRoot(pkgReal, boundaryRoot)) {
                return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'vitest package.json resolves outside repository boundary.' };
              }
              const pkg = JSON.parse(fs.readFileSync(pkgReal, 'utf8')) as { name?: unknown };
              if (pkg.name !== 'vitest') {
                return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'Spoofed vitest package name rejected.' };
              }
            } else if (depth > 0) {
              return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'Hoisted vitest missing package.json.' };
            }
            return { applicable: true, matched: true, result: { exe: process.execPath, args: [vitestReal, 'run', ...appended] } };
          } catch {
            return { applicable: true, matched: false, reasonCode: 'EXTERNAL_SYMLINK_BLOCKED', reason: 'Failed to verify vitest installation.' };
          }
        }
      }
    }
    if (sameDirOs(searchDir, boundaryRoot)) break;
    const parent = path.dirname(searchDir);
    if (parent === searchDir) break;
    searchDir = parent;
  }
  return { applicable: true, matched: false, reasonCode: 'BINARY_NOT_FOUND', reason: 'Local in-repo node_modules/vitest/vitest.mjs not found.' };
}

/** 2. Rust (`cargo test`) */
export function specializeRustRed(ctx: RedCommandSpecializationContext): RedDriverAttemptResult {
  const { projectRoot, canonicalRoot, baseTokens, scopedTokens, baseHead, scopedHead } = ctx;
  if (!(baseHead.length >= 2 && baseHead[0] === 'cargo' && baseHead[1] === 'test')) {
    return { applicable: false };
  }
  if (scopedHead[0] !== 'cargo' || scopedHead[1] !== 'test') return { applicable: false };
  if (hasAnyShellMeta(scopedTokens)) {
    return { applicable: true, matched: false, reasonCode: 'INVALID_SHELL_SYNTAX', reason: 'Disallowed shell metacharacter in cargo test command.' };
  }
  let appended: string[];
  let seenDoubleDash = baseTokens.includes('--');
  if (hasExactBasePrefix(baseTokens, scopedTokens)) {
    appended = scopedTokens.slice(baseTokens.length);
  } else {
    const baseDdIdx = baseTokens.indexOf('--');
    const scopedDdIdx = scopedTokens.indexOf('--');
    const baseSuffix = baseDdIdx !== -1 ? baseTokens.slice(baseDdIdx) : [];
    const matchesPreAndPost =
      baseDdIdx !== -1 &&
      scopedDdIdx > baseDdIdx &&
      scopedTokens.length > baseTokens.length &&
      baseTokens.slice(0, baseDdIdx).every((tok, idx) => scopedTokens[idx] === tok) &&
      scopedTokens.length - scopedDdIdx === baseSuffix.length &&
      baseSuffix.every((tok, idx) => scopedTokens[scopedDdIdx + idx] === tok);
    if (!matchesPreAndPost) {
      return { applicable: true, matched: false, reasonCode: 'PREFIX_MISMATCH', reason: 'cargo test specialization must extend the trusted base command verbatim.' };
    }
    appended = scopedTokens.slice(baseDdIdx, scopedDdIdx);
    seenDoubleDash = false;
  }
  let targetCount = 0;
  for (let i = 0; i < appended.length; i++) {
    const arg = appended[i]!;
    if (arg === '--') {
      if (seenDoubleDash) {
        return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: 'Duplicate "--" separator in cargo test.' };
      }
      seenDoubleDash = true;
      continue;
    }
    if (!seenDoubleDash) {
      if (arg === '--test' && i + 1 < appended.length) {
        const targetName = appended[i + 1]!;
        if (!SAFE_RUST_OR_TEST_IDENT_RE.test(targetName)) {
          return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Invalid cargo --test target "${sanitizeTokenForDiag(targetName)}".` };
        }
        const checkFileInRepo = (p: string): boolean => {
          try {
            const lst = fs.lstatSync(p);
            if (lst.isSymbolicLink() || !lst.isFile()) return false;
            return isContainedInRoot(fs.realpathSync.native(p), canonicalRoot);
          } catch {
            return false;
          }
        };
        if (
          !checkFileInRepo(path.join(projectRoot, 'tests', `${targetName}.rs`)) &&
          !checkFileInRepo(path.join(projectRoot, 'tests', targetName, 'main.rs'))
        ) {
          return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Rust integration test "${sanitizeTokenForDiag(targetName)}" not found in tests/.` };
        }
        targetCount++;
        i++;
        continue;
      }
      if (arg === '--lib' || arg === '--bins') {
        targetCount++;
        continue;
      }
      if (!arg.startsWith('-') && SAFE_RUST_OR_TEST_IDENT_RE.test(arg)) {
        targetCount++;
        continue;
      }
      return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Disallowed cargo test flag "${sanitizeTokenForDiag(arg)}".` };
    } else {
      if (arg === '--exact' || arg === '--nocapture') continue;
      if (!arg.startsWith('-') && SAFE_RUST_OR_TEST_IDENT_RE.test(arg)) {
        if (baseTokens.includes('--')) targetCount++;
        continue;
      }
      return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Disallowed cargo test harness arg "${sanitizeTokenForDiag(arg)}".` };
    }
  }
  if (targetCount === 0) {
    return { applicable: true, matched: false, reasonCode: 'MISSING_FILTER_TARGET', reason: 'cargo test specialization requires at least one test target.' };
  }
  const cargoExe = resolveSystemExecutableOutsideRepo('cargo', projectRoot);
  if (!cargoExe) {
    return { applicable: true, matched: false, reasonCode: 'BINARY_NOT_FOUND', reason: 'System cargo executable not found outside repository.' };
  }
  return { applicable: true, matched: true, result: { exe: cargoExe, args: scopedTokens.slice(1) } };
}

/** 3. Python (`pytest`, `python[3] [-B] -m pytest`, or `python[3] [-B] -m unittest`) */
export function specializePythonRed(ctx: RedCommandSpecializationContext): RedDriverAttemptResult {
  const unittestAttempt = specializeUnittestRed(ctx);
  if (unittestAttempt.applicable) return unittestAttempt;

  const { projectRoot, canonicalRoot, baseTokens, scopedTokens, baseHead, scopedHead } = ctx;
  const isBasePytest =
    (baseHead.length === 1 && baseHead[0] === 'pytest') ||
    (/^(?:python|python3|py)(?:\.exe)?$/i.test(baseTokens[0]!) &&
      ((baseTokens[1] === '-m' && baseTokens[2] === 'pytest' && baseTokens.length === 3) ||
        (baseTokens[1] === '-B' && baseTokens[2] === '-m' && baseTokens[3] === 'pytest' && baseTokens.length === 4)));
  if (!isBasePytest || scopedHead[0] !== baseHead[0]) return { applicable: false };
  if (hasAnyShellMeta(scopedTokens)) {
    return { applicable: true, matched: false, reasonCode: 'INVALID_SHELL_SYNTAX', reason: 'Disallowed shell metacharacter in pytest command.' };
  }
  if (!hasExactBasePrefix(baseTokens, scopedTokens)) {
    return { applicable: true, matched: false, reasonCode: 'PREFIX_MISMATCH', reason: 'pytest specialization must extend the trusted base command verbatim.' };
  }
  const appended = scopedTokens.slice(baseTokens.length);
  let fileCount = 0;
  for (let i = 0; i < appended.length; i++) {
    const arg = appended[i]!;
    if (arg === '-v' || arg === '-q' || arg === '-x') continue;
    if (arg === '-k' && i + 1 < appended.length) {
      const pat = appended[i + 1]!;
      if (pat.startsWith('-') || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) {
        return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: 'Invalid pytest -k filter pattern.' };
      }
      i++;
      continue;
    }
    if (arg.startsWith('-')) {
      return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Disallowed pytest flag "${sanitizeTokenForDiag(arg)}".` };
    }
    const filePart = arg.includes('::') ? arg.slice(0, arg.indexOf('::')) : arg;
    const nodePart = arg.includes('::') ? arg.slice(arg.indexOf('::') + 2) : '';
    if (nodePart && !/^[A-Za-z0-9_:.[\]-]+$/.test(nodePart)) {
      return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Invalid pytest node id "${sanitizeTokenForDiag(nodePart)}".` };
    }
    if (!verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, filePart)) {
      return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Target "${sanitizeTokenForDiag(filePart)}" is not a verified in-repo test file.` };
    }
    fileCount++;
  }
  if (fileCount === 0) {
    return { applicable: true, matched: false, reasonCode: 'MISSING_FILTER_TARGET', reason: 'pytest specialization requires at least one verified test file.' };
  }
  const bare = scopedTokens[0]!.toLowerCase().replace(/\.exe$/, '');
  const exe = resolveSystemExecutableOutsideRepo(bare, projectRoot);
  if (!exe) {
    return { applicable: true, matched: false, reasonCode: 'BINARY_NOT_FOUND', reason: `System executable "${bare}" not found outside repository.` };
  }
  return { applicable: true, matched: true, result: { exe, args: scopedTokens.slice(1) } };
}

/** 4. Go (`go test ...`) */
export function specializeGoRed(ctx: RedCommandSpecializationContext): RedDriverAttemptResult {
  const { projectRoot, canonicalRoot, scopedTokens, baseHead, scopedHead } = ctx;
  if (!(baseHead.length >= 2 && baseHead[0] === 'go' && baseHead[1] === 'test')) {
    return { applicable: false };
  }
  if (scopedHead[0] !== 'go' || scopedHead[1] !== 'test') return { applicable: false };
  if (hasAnyShellMeta(scopedTokens)) {
    return { applicable: true, matched: false, reasonCode: 'INVALID_SHELL_SYNTAX', reason: 'Disallowed shell metacharacter in go test command.' };
  }
  const appended = scopedTokens.slice(2);
  let pkgCount = 0;
  for (let i = 0; i < appended.length; i++) {
    const arg = appended[i]!;
    if (arg === '-v') continue;
    if (arg === '-run' && i + 1 < appended.length) {
      const pat = appended[i + 1]!;
      if (pat.startsWith('-') || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) {
        return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: 'Invalid go test -run pattern.' };
      }
      i++;
      continue;
    }
    if (arg.startsWith('-')) {
      return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Disallowed go test flag "${sanitizeTokenForDiag(arg)}".` };
    }
    if (arg === '.' || arg === './...') {
      pkgCount++;
      continue;
    }
    if (!arg.startsWith('./')) {
      return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Go package target "${sanitizeTokenForDiag(arg)}" must start with "./".` };
    }
    const withoutWildcard = arg.endsWith('/...') ? arg.slice(0, -4) : arg;
    const dirPart = withoutWildcard.replace(/^\.\//, '');
    if (!dirPart || dirPart.split('/').some((seg) => !seg || seg === '.' || seg === '..')) {
      return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Invalid Go package path "${sanitizeTokenForDiag(arg)}".` };
    }
    let curDir = path.resolve(projectRoot);
    for (const seg of dirPart.split('/')) {
      curDir = path.join(curDir, seg);
      try {
        const lst = fs.lstatSync(curDir);
        if (lst.isSymbolicLink() || !lst.isDirectory()) {
          return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Go package directory "${sanitizeTokenForDiag(arg)}" is missing or a symlink.` };
        }
        if (!isContainedInRoot(fs.realpathSync.native(curDir), canonicalRoot)) {
          return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Go package directory "${sanitizeTokenForDiag(arg)}" escapes repository.` };
        }
      } catch {
        return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Go package directory "${sanitizeTokenForDiag(arg)}" does not exist.` };
      }
    }
    pkgCount++;
  }
  if (pkgCount === 0) {
    return { applicable: true, matched: false, reasonCode: 'MISSING_FILTER_TARGET', reason: 'go test specialization requires at least one verified package target.' };
  }
  const goExe = resolveSystemExecutableOutsideRepo('go', projectRoot);
  if (!goExe) {
    return { applicable: true, matched: false, reasonCode: 'BINARY_NOT_FOUND', reason: 'System go executable not found outside repository.' };
  }
  return { applicable: true, matched: true, result: { exe: goExe, args: scopedTokens.slice(1) } };
}
