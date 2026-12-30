import fs from 'node:fs';
import path from 'node:path';
import { resolveGitProjectContext } from '../git-commits.js';
import { listSafeCargoWorkspaceMembers } from './cargo-workspace.js';
import { isContainedInRoot } from './test-discovery.js';
import {
  consumeAllowedPytestReadOnlyFlag,
  parsePytestBaseTokens,
  resolveCargoWorkspacePackageDir,
  SAFE_CARGO_PKG_NAME_RE,
  specializeJestRed,
  specializeNodeTestRed,
  specializeUnittestRed
} from './js-python-specializers.js';
import {
  hasAnyShellMeta,
  hasExactBasePrefix,
  resolveSystemExecutableOutsideRepo,
  SAFE_TEST_NAME_PATTERN_RE,
  sanitizeTokenForDiag,
  verifyInRepoNonSymlinkTestFile,
  type RedCommandSpecializationContext,
  type RedCommandSpecializationResult,
  type RedDriverAttemptResult,
  type RedSpecializationFailureCode
} from './specializer-helpers.js';

export {
  hasAnyShellMeta,
  hasExactBasePrefix,
  resolveSystemExecutableOutsideRepo,
  SAFE_TEST_NAME_PATTERN_RE,
  sanitizeTokenForDiag,
  verifyInRepoNonSymlinkTestFile,
  type RedCommandSpecializationContext,
  type RedCommandSpecializationResult,
  type RedDriverAttemptResult,
  type RedSpecializationFailureCode
};

export {
  specializeCppRed,
  specializeDotnetRed,
  specializeJvmRed,
  specializeKotlinRed
} from './compiled-specializers.js';

const SAFE_RUST_OR_TEST_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_:-]{0,120}$/;
const SAFE_RUST_TEST_TARGET_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,120}$/;

function checkRustIntegrationTestInDir(
  baseDir: string,
  canonicalRoot: string,
  targetName: string
): boolean {
  const testsDir = path.join(baseDir, 'tests');
  try {
    const testsLst = fs.lstatSync(testsDir);
    if (testsLst.isSymbolicLink() || !testsLst.isDirectory()) return false;
    if (!isContainedInRoot(fs.realpathSync.native(testsDir), canonicalRoot)) return false;
  } catch {
    return false;
  }
  const checkFile = (p: string): boolean => {
    try {
      const lst = fs.lstatSync(p);
      if (lst.isSymbolicLink() || !lst.isFile()) return false;
      return isContainedInRoot(fs.realpathSync.native(p), canonicalRoot);
    } catch {
      return false;
    }
  };
  if (checkFile(path.join(testsDir, `${targetName}.rs`))) return true;
  const subDir = path.join(testsDir, targetName);
  try {
    const subLst = fs.lstatSync(subDir);
    if (subLst.isSymbolicLink() || !subLst.isDirectory()) return false;
    if (!isContainedInRoot(fs.realpathSync.native(subDir), canonicalRoot)) return false;
  } catch {
    return false;
  }
  return checkFile(path.join(subDir, 'main.rs'));
}

/** 1. JS / TS (`npx vitest run`, `vitest run`, `npx jest`, `jest`, or `node --test`) */
export function specializeJsRed(ctx: RedCommandSpecializationContext): RedDriverAttemptResult {
  const nodeAttempt = specializeNodeTestRed(ctx);
  if (nodeAttempt.applicable) return nodeAttempt;
  const jestAttempt = specializeJestRed(ctx);
  if (jestAttempt.applicable) return jestAttempt;

  const { projectRoot, canonicalRoot, scopedTokens, baseHead, scopedHead } = ctx;
  const isBaseNpxVitest =
    baseHead.length === 3 && baseHead[0] === 'npx' && baseHead[1] === 'vitest' && baseHead[2] === 'run';
  const isBaseVitest = baseHead.length === 2 && baseHead[0] === 'vitest' && baseHead[1] === 'run';
  const isScopedNpxVitest =
    scopedHead.length >= 3 && scopedHead[0] === 'npx' && scopedHead[1] === 'vitest' && scopedHead[2] === 'run';
  const isScopedVitest = scopedHead.length >= 2 && scopedHead[0] === 'vitest' && scopedHead[1] === 'run';
  const matchesBase = (isBaseNpxVitest || isBaseVitest) && (isScopedNpxVitest || isScopedVitest);
  if (!matchesBase) return { applicable: false };
  if (hasAnyShellMeta(scopedTokens)) {
    return { applicable: true, matched: false, reasonCode: 'INVALID_SHELL_SYNTAX', reason: 'Disallowed shell metacharacter in Vitest command.' };
  }
  const appended = scopedTokens.slice(isScopedNpxVitest ? 3 : 2);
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

function parseCargoPackageFlag(
  tokens: readonly string[],
  idx: number
): { matched: true; pkg: string | null; advance: number; flag: string } | { matched: false } {
  const tok = tokens[idx]!;
  if (tok === '-p' || tok === '--package') {
    if (idx + 1 >= tokens.length || tokens[idx + 1] === '--') {
      return { matched: true, pkg: null, advance: 0, flag: tok };
    }
    return { matched: true, pkg: tokens[idx + 1]!, advance: 1, flag: tok };
  }
  if (tok.startsWith('--package=')) {
    return { matched: true, pkg: tok.slice('--package='.length), advance: 0, flag: '--package=' };
  }
  if (tok.startsWith('-p=')) {
    return { matched: true, pkg: tok.slice(3), advance: 0, flag: '-p=' };
  }
  if (tok.startsWith('-p') && tok.length > 2) {
    return { matched: true, pkg: tok.slice(2), advance: 0, flag: '-p' };
  }
  return { matched: false };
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
  let activePkgName: string | null = null;
  for (let bi = 2; bi < baseTokens.length; bi++) {
    const bt = baseTokens[bi]!;
    if (bt === '--') break;
    if (bt === '--test') {
      if (bi + 1 < baseTokens.length && baseTokens[bi + 1] !== '--') bi++;
      continue;
    }
    const parsedBase = parseCargoPackageFlag(baseTokens, bi);
    if (parsedBase.matched) {
      if (parsedBase.pkg === null) {
        return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: 'Missing cargo package name in base command.' };
      }
      bi += parsedBase.advance;
      const basePkg = parsedBase.pkg;
      if (!basePkg || !SAFE_CARGO_PKG_NAME_RE.test(basePkg)) {
        return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Invalid cargo package name "${sanitizeTokenForDiag(basePkg)}".` };
      }
      if (activePkgName && activePkgName !== basePkg) {
        return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Conflicting cargo package filter "${sanitizeTokenForDiag(basePkg)}".` };
      }
      activePkgName = basePkg;
    }
  }
  let activePkgDir: string | null = null;
  if (activePkgName) {
    activePkgDir = resolveCargoWorkspacePackageDir(projectRoot, canonicalRoot, activePkgName);
  }
  // Pre-scan appended args before `--` for `-p`/`--package`/`-p=`/`-p<pkg>` so `--test <stem> -p<pkg>`
  // enforces the exact same strict package boundary and conflict detection as `-p <pkg> --test <stem>`.
  if (!seenDoubleDash) {
    for (let pi = 0; pi < appended.length; pi++) {
      const arg = appended[pi]!;
      if (arg === '--') break;
      if (arg === '--test') {
        if (pi + 1 < appended.length && appended[pi + 1] !== '--') pi++;
        continue;
      }
      const parsedApp = parseCargoPackageFlag(appended, pi);
      if (parsedApp.matched) {
        if (parsedApp.pkg === null) {
          return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Missing value for cargo flag "${parsedApp.flag}".` };
        }
        const pkgName = parsedApp.pkg;
        if (!pkgName || !SAFE_CARGO_PKG_NAME_RE.test(pkgName)) {
          return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Invalid cargo package name "${sanitizeTokenForDiag(pkgName)}".` };
        }
        if (activePkgName && activePkgName !== pkgName) {
          return { applicable: true, matched: false, reasonCode: 'DISALLOWED_FLAG', reason: `Conflicting cargo package filter "${sanitizeTokenForDiag(pkgName)}".` };
        }
        const resolvedMember = resolveCargoWorkspacePackageDir(projectRoot, canonicalRoot, pkgName);
        if (!resolvedMember) {
          return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Cargo workspace package "${sanitizeTokenForDiag(pkgName)}" not found inside repository.` };
        }
        activePkgName = pkgName;
        activePkgDir = resolvedMember;
        pi += parsedApp.advance;
      }
    }
  }
  let workspaceSearchRoots: string[] | null = null;
  const getSearchRoots = (): string[] => {
    if (activePkgName) return activePkgDir ? [activePkgDir] : [];
    if (workspaceSearchRoots) return workspaceSearchRoots;
    const seen = new Set<string>();
    const norm = (p: string) => {
      const stripped = path.resolve(p).replace(/^\\\\\?\\/, '');
      return process.platform === 'win32' || process.platform === 'darwin'
        ? stripped.toLowerCase()
        : stripped;
    };
    const rootManifestPath = path.join(projectRoot, 'Cargo.toml');
    let rootManifestMissing = false;
    try {
      fs.lstatSync(rootManifestPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        rootManifestMissing = true;
      } else {
        workspaceSearchRoots = [];
        return [];
      }
    }
    if (rootManifestMissing) {
      workspaceSearchRoots = [canonicalRoot];
      return workspaceSearchRoots;
    }
    const roots: string[] = [];
    for (const member of listSafeCargoWorkspaceMembers(projectRoot, canonicalRoot)) {
      const k = norm(member.dirReal);
      if (!seen.has(k)) {
        seen.add(k);
        roots.push(member.dirReal);
      }
    }
    workspaceSearchRoots = roots;
    return roots;
  };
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
      const parsedPkg = parseCargoPackageFlag(appended, i);
      if (parsedPkg.matched) {
        i += parsedPkg.advance;
        continue;
      }
      if (arg === '--no-fail-fast') {
        continue;
      }
      if ((arg === '--test' && i + 1 < appended.length && appended[i + 1] !== '--') || arg.startsWith('--test=')) {
        const isEq = arg.startsWith('--test=');
        const targetName = isEq ? arg.slice('--test='.length) : appended[i + 1]!;
        if (!SAFE_RUST_TEST_TARGET_RE.test(targetName)) {
          return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Invalid cargo --test target "${sanitizeTokenForDiag(targetName)}".` };
        }
        const foundTest = getSearchRoots().some((baseDir) =>
          checkRustIntegrationTestInDir(baseDir, canonicalRoot, targetName)
        );
        if (!foundTest) {
          return { applicable: true, matched: false, reasonCode: 'INVALID_TEST_TARGET', reason: `Rust integration test "${sanitizeTokenForDiag(targetName)}" not found in tests/.` };
        }
        targetCount++;
        if (!isEq) i++;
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
  const parsedBase = parsePytestBaseTokens(baseTokens, baseHead);
  if (!parsedBase) return { applicable: false };
  const matchesHead =
    scopedTokens.length >= parsedBase.headLen &&
    parsedBase.exeHead.every((tok, idx) => scopedHead[idx] === tok.toLowerCase());
  if (!matchesHead) return { applicable: false };
  if (hasAnyShellMeta(scopedTokens)) {
    return { applicable: true, matched: false, reasonCode: 'INVALID_SHELL_SYNTAX', reason: 'Disallowed shell metacharacter in pytest command.' };
  }
  const appended = scopedTokens.slice(parsedBase.headLen);
  let fileCount = 0;
  for (let i = 0; i < appended.length; i++) {
    const arg = appended[i]!;
    const consumedRo = consumeAllowedPytestReadOnlyFlag(appended, i);
    if (consumedRo > 0) {
      i += consumedRo - 1;
      continue;
    }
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
