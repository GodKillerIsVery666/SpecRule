import fs from 'node:fs';
import path from 'node:path';
import { resolveGitProjectContext } from '../git-commits.js';
import { toPosixPath } from '../paths.js';
import { isTestSourcePath } from '../review-planner.js';
import { isContainedInRoot } from './test-discovery.js';
import { RED_SHELL_METACHAR_RE } from './types.js';

export const SAFE_TEST_NAME_PATTERN_RE = /^[A-Za-z0-9_.\s\-\[\]:/]+$/;
const SAFE_BARE_EXE_NAME_RE = /^[A-Za-z0-9._-]+$/;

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
        // Return `candidate` (NOT `candidateReal`) so multi-call symlink binaries such as
        // `~/.cargo/bin/cargo -> rustup`, Python venv shims, and pyenv/asdf/mise shims preserve
        // their exact `argv[0]` dispatch name while still enforcing external realpath containment.
        return candidate;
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
