import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { resolveGitProjectContext } from '../git-commits.js';
import { toPosixPath } from '../paths.js';
import { isTestSourcePath } from '../review-planner.js';
import {
  isContainedInRoot,
  PYTHON_UNITTEST_SAFE_FLAGS,
  resolvePythonUnittestDottedTestFile,
  tokenizeCommandLine,
  unwrapStrictQuotedValue
} from './test-discovery.js';
import { RED_SHELL_METACHAR_RE } from './types.js';

const RED_EVAL_FLAG_RE = /^(?:-e|--eval|-p|--print|-c|-r|--require|--import|--loader|--experimental-loader)$/;
const SAFE_TEST_NAME_PATTERN_RE = /^[A-Za-z0-9_.\s\-\[\]:/]+$/;

function resolveSystemExecutableOutsideRepo(
  bareName: string,
  projectRoot: string
): string | null {
  let rootReal = path.resolve(projectRoot);
  try {
    rootReal = fs.realpathSync.native(rootReal);
  } catch {
    // Keep resolved root
  }
  const pathEnv = process.env.PATH || process.env.Path || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts =
    process.platform === 'win32'
      ? ['.exe']
      : [''];
  for (const rawDir of dirs) {
    const dir = rawDir.replace(/^"+|"+$/g, '').trim();
    if (!dir || dir === '.') continue;
    let dirReal = path.resolve(dir);
    try {
      dirReal = fs.realpathSync.native(dirReal);
    } catch {
      continue;
    }
    // Never resolve executables from inside the repository (blocks CWD / node_modules/.bin hijack)
    if (isContainedInRoot(dirReal, rootReal)) continue;
    for (const ext of exts) {
      const candidate = path.join(dirReal, bareName.endsWith(ext) ? bareName : `${bareName}${ext}`);
      try {
        const st = fs.statSync(candidate);
        if (st.isFile()) return candidate;
      } catch {
        // Not in this PATH dir
      }
    }
  }
  return null;
}

/**
 * Strictly parses & authorizes single-file targeted `--red --test <cmd>` invocations WITHOUT
 * requiring `--trust` ONLY for built-in zero-config runners (`node --test <files>` and
 * `python[3] [-B] -m unittest <files>`), returning an explicit `{ exe, args }` tuple to run
 * with `shell: false` so cmd.exe `%VAR%` expansion, CWD hijacking, and untrusted repo configs
 * (`vitest.config.*`, `conftest.py`, `.\evil\pytest.cmd`) are 100% impossible.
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

  // Match exact process.execPath or bare `node` (never relative/arbitrary paths!)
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
          continue;
        }
        return null;
      }
      if (arg.startsWith('--test-name-pattern=')) {
        const pat = arg.slice('--test-name-pattern='.length);
        if (!pat || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) return null;
        continue;
      }
      return null;
    }

    if (verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, arg)) {
      verifiedFileCount++;
      continue;
    }
    if (
      runnerKind === 'python-unittest' &&
      resolvePythonUnittestDottedTestFile(projectRoot, canonicalRoot, arg) !== null
    ) {
      verifiedFileCount++;
      continue;
    }
    return null;
  }

  if (verifiedFileCount === 0) return null;
  return { exe: resolvedExe, args: tokens.slice(1) };
}

const SAFE_RUST_OR_TEST_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_:-]{0,120}$/;

export function verifyInRepoNonSymlinkTestFile(
  projectRoot: string,
  canonicalRoot: string,
  rawArg: string
): boolean {
  if (!rawArg || path.isAbsolute(rawArg) || /^[A-Za-z]:/.test(rawArg)) return false;
  const norm = path.posix.normalize(toPosixPath(rawArg).replace(/\\/g, '/')).replace(/^\.\//, '');
  if (!norm || norm === '.' || norm === '..' || norm.startsWith('../') || !isTestSourcePath(norm)) {
    return false;
  }
  const parts = norm.split('/');
  // Verify every parent directory segment is a real non-symlink directory inside canonicalRoot
  // (blocks in-repo symlink/junction `tests/ -> src/` pointing at non-test production files!)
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
 * Authorizes a strict, shell-free single-file or single-target `--red --test <scopedCmd>`
 * specialization ONLY when `trustedConfigTestCmd` is ALREADY verified as trusted in the
 * machine trust store. Returns an explicit `{ exe, args }` tuple executed via `shell: false`
 * (resolving Vitest directly to `node <node_modules/vitest/vitest.mjs> run ...` so Windows
 * never spawns `npx.cmd` via a shell!).
 */
export function parseTrustedBaseRedSpecialization(
  projectRoot: string,
  scopedCmd: string,
  trustedConfigTestCmd: string
): { exe: string; args: string[] } | null {
  const scopedTokens = parseStrictArgvTokens(scopedCmd);
  const baseTokens = parseStrictArgvTokens(trustedConfigTestCmd);
  if (!scopedTokens || !baseTokens || scopedTokens.length <= baseTokens.length) {
    // Special case: `go test ./...` -> `go test ./pkg/foo` has equal length
    if (
      !scopedTokens ||
      !baseTokens ||
      !(baseTokens[0] === 'go' && baseTokens[1] === 'test' && scopedTokens.length >= 3)
    ) {
      return null;
    }
  }

  let canonicalRoot = path.resolve(projectRoot);
  try {
    canonicalRoot = fs.realpathSync.native(canonicalRoot);
  } catch {
    // Keep resolved root
  }

  const baseHead = baseTokens.map((t) => t.toLowerCase());
  const scopedHead = scopedTokens.map((t) => t.toLowerCase());

  // Reject any path separator on executable token (prevents `.\evil\pytest` / arbitrary binary swaps)
  const rawExe = scopedTokens[0]!;
  if (rawExe.includes('/') || rawExe.includes('\\') || rawExe.includes(':')) {
    return null;
  }

  // 1. Vitest (`npx vitest run` or `vitest run`) -> run vitest.mjs directly via process.execPath (`shell: false`!)
  const isBaseNpxVitest =
    baseHead.length === 3 && baseHead[0] === 'npx' && baseHead[1] === 'vitest' && baseHead[2] === 'run';
  const isBaseVitest =
    baseHead.length === 2 && baseHead[0] === 'vitest' && baseHead[1] === 'run';
  if (
    (isBaseNpxVitest &&
      scopedHead[0] === 'npx' &&
      scopedHead[1] === 'vitest' &&
      scopedHead[2] === 'run') ||
    (isBaseVitest && scopedHead[0] === 'vitest' && scopedHead[1] === 'run')
  ) {
    const appended = scopedTokens.slice(baseTokens.length);
    if (appended.length === 0) return null;
    let fileCount = 0;
    for (let i = 0; i < appended.length; i++) {
      const arg = appended[i]!;
      if (arg === '-t' && i + 1 < appended.length) {
        if (!SAFE_TEST_NAME_PATTERN_RE.test(appended[i + 1]!)) return null;
        i++;
        continue;
      }
      if (arg.startsWith('--testNamePattern=')) {
        const pat = arg.slice('--testNamePattern='.length);
        if (!pat || !SAFE_TEST_NAME_PATTERN_RE.test(pat)) return null;
        continue;
      }
      if (arg.startsWith('-')) return null; // Reject --config, --root, --setupFiles, etc.
      if (!verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, arg)) return null;
      fileCount++;
    }
    if (fileCount === 0) return null;
    // Resolve `node_modules/vitest/vitest.mjs` from projectRoot, or (in a Git Monorepo) hoisted up to gitCtx.repoRoot.
    // Strictly requires realpath containment within `boundaryRoot` AND sibling `package.json` `name === "vitest"`,
    // blocking out-of-repo symlinks, `/repo-evil` sibling prefixes, and forged non-vitest packages.
    const gitCtx = resolveGitProjectContext(projectRoot);
    let boundaryRoot = canonicalRoot;
    if (gitCtx.isGit) {
      try {
        const canonicalRepoRoot = fs.realpathSync.native(path.resolve(gitCtx.repoRoot));
        if (isContainedInRoot(canonicalRoot, canonicalRepoRoot)) {
          boundaryRoot = canonicalRepoRoot;
        }
      } catch {
        // Keep canonicalRoot boundary on error
      }
    }

    const sameDirOs = (a: string, b: string): boolean =>
      process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

    let searchDir = canonicalRoot;
    for (let depth = 0; depth < 32; depth++) {
      if (!isContainedInRoot(searchDir, boundaryRoot)) break;

      // Fail closed if `node_modules` or `node_modules/vitest` at this level is a symlink/junction
      // pointing outside `boundaryRoot` or dangling (never skip past a malicious/dangling local symlink!)
      const nmDir = path.join(searchDir, 'node_modules');
      let nmLst: fs.Stats | null = null;
      try {
        nmLst = fs.lstatSync(nmDir);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') return null;
      }
      if (nmLst) {
        if (nmLst.isSymbolicLink()) {
          try {
            const nmReal = fs.realpathSync.native(nmDir);
            if (!isContainedInRoot(nmReal, boundaryRoot)) return null;
          } catch {
            return null; // Dangling symlink -> fail closed!
          }
        } else if (!nmLst.isDirectory()) {
          return null;
        }
      }

      if (nmLst) {
        const vitestDir = path.join(nmDir, 'vitest');
        let vdLst: fs.Stats | null = null;
        try {
          vdLst = fs.lstatSync(vitestDir);
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') return null;
        }
        if (vdLst) {
          if (vdLst.isSymbolicLink()) {
            try {
              const vdReal = fs.realpathSync.native(vitestDir);
              if (!isContainedInRoot(vdReal, boundaryRoot)) return null;
            } catch {
              return null; // Dangling symlink -> fail closed!
            }
          } else if (!vdLst.isDirectory()) {
            return null;
          }
        }

        if (vdLst) {
          const vitestEntry = path.join(vitestDir, 'vitest.mjs');
          let entryLstatPresent = false;
          try {
            fs.lstatSync(vitestEntry);
            entryLstatPresent = true;
          } catch (err) {
            if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') return null;
          }
          if (entryLstatPresent) {
            try {
              const st = fs.statSync(vitestEntry);
              if (!st.isFile()) return null;
              const vitestReal = fs.realpathSync.native(vitestEntry);
              if (!isContainedInRoot(vitestReal, boundaryRoot)) return null;

              const pkgJsonPath = path.join(path.dirname(vitestReal), 'package.json');
              let pkgLstatPresent = false;
              try {
                fs.lstatSync(pkgJsonPath);
                pkgLstatPresent = true;
              } catch (err) {
                if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') return null;
              }
              if (pkgLstatPresent) {
                const pkgSt = fs.statSync(pkgJsonPath);
                if (!pkgSt.isFile()) return null;
                const pkgReal = fs.realpathSync.native(pkgJsonPath);
                if (!isContainedInRoot(pkgReal, boundaryRoot)) return null;
                const pkg = JSON.parse(fs.readFileSync(pkgReal, 'utf8')) as { name?: unknown };
                if (pkg.name !== 'vitest') return null;
              } else if (depth > 0) {
                return null;
              }
              return { exe: process.execPath, args: [vitestReal, 'run', ...appended] };
            } catch {
              return null;
            }
          }
        }
      }

      if (sameDirOs(searchDir, boundaryRoot)) break;
      const parent = path.dirname(searchDir);
      if (parent === searchDir) break;
      searchDir = parent;
    }
    return null;
  }

  // 2. Cargo (`cargo test`) -> `cargo test --test <ident> [-- --exact <ident> | --nocapture]`
  if (
    baseHead.length >= 2 &&
    baseHead[0] === 'cargo' &&
    baseHead[1] === 'test' &&
    scopedHead.length > baseTokens.length &&
    baseTokens.every((tok, idx) => scopedTokens[idx] === tok)
  ) {
    const appended = scopedTokens.slice(baseTokens.length);
    let targetCount = 0;
    let seenDoubleDash = baseTokens.includes('--');
    for (let i = 0; i < appended.length; i++) {
      const arg = appended[i]!;
      if (arg === '--') {
        if (seenDoubleDash) return null;
        seenDoubleDash = true;
        continue;
      }
      if (!seenDoubleDash) {
        if (arg === '--test' && i + 1 < appended.length) {
          const targetName = appended[i + 1]!;
          if (!SAFE_RUST_OR_TEST_IDENT_RE.test(targetName)) return null;
          const rsSingle = path.join(projectRoot, 'tests', `${targetName}.rs`);
          const rsDir = path.join(projectRoot, 'tests', targetName, 'main.rs');
          const checkFileInRepo = (p: string): boolean => {
            try {
              const lst = fs.lstatSync(p);
              if (lst.isSymbolicLink() || !lst.isFile()) return false;
              return isContainedInRoot(fs.realpathSync.native(p), canonicalRoot);
            } catch {
              return false;
            }
          };
          if (!checkFileInRepo(rsSingle) && !checkFileInRepo(rsDir)) return null;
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
        return null; // Reject --manifest-path, --target-dir, --features, etc.
      } else {
        if (arg === '--exact' || arg === '--nocapture') continue;
        if (!arg.startsWith('-') && SAFE_RUST_OR_TEST_IDENT_RE.test(arg)) {
          if (baseTokens.includes('--')) targetCount++;
          continue;
        }
        return null;
      }
    }
    if (targetCount === 0) return null;
    const cargoExe = resolveSystemExecutableOutsideRepo('cargo', projectRoot);
    if (!cargoExe) return null;
    return { exe: cargoExe, args: scopedTokens.slice(1) };
  }

  // 3. Pytest (`pytest` or `python[3] [-B] -m pytest`) -> exact base prefix + verified in-repo test file(s)
  const isBasePytest =
    (baseHead.length === 1 && baseHead[0] === 'pytest') ||
    (/^(?:python|python3|py)(?:\.exe)?$/i.test(baseTokens[0]!) &&
      ((baseTokens[1] === '-m' && baseTokens[2] === 'pytest' && baseTokens.length === 3) ||
        (baseTokens[1] === '-B' &&
          baseTokens[2] === '-m' &&
          baseTokens[3] === 'pytest' &&
          baseTokens.length === 4)));
  if (
    isBasePytest &&
    scopedTokens.length > baseTokens.length &&
    baseTokens.every((tok, idx) => scopedTokens[idx] === tok)
  ) {
    const appended = scopedTokens.slice(baseTokens.length);
    let fileCount = 0;
    for (let i = 0; i < appended.length; i++) {
      const arg = appended[i]!;
      if (arg === '-v' || arg === '-q' || arg === '-x') continue;
      if (arg === '-k' && i + 1 < appended.length) {
        if (!SAFE_TEST_NAME_PATTERN_RE.test(appended[i + 1]!)) return null;
        i++;
        continue;
      }
      if (arg.startsWith('-')) return null; // Reject -c, -o, --rootdir, --confcutdir, etc.
      const filePart = arg.includes('::') ? arg.slice(0, arg.indexOf('::')) : arg;
      const nodePart = arg.includes('::') ? arg.slice(arg.indexOf('::') + 2) : '';
      if (nodePart && !/^[A-Za-z0-9_:.[\]-]+$/.test(nodePart)) return null;
      if (!verifyInRepoNonSymlinkTestFile(projectRoot, canonicalRoot, filePart)) return null;
      fileCount++;
    }
    if (fileCount === 0) return null;
    const bare = rawExe.toLowerCase().replace(/\.exe$/, '');
    const exe = resolveSystemExecutableOutsideRepo(bare, projectRoot);
    if (!exe) return null;
    return { exe, args: scopedTokens.slice(1) };
  }

  // 4. Go (`go test ./...`) -> `go test . | ./... | ./<in-repo-pkg>[/...] [-v] [-run <safeIdent>]`
  if (
    baseHead.length >= 2 &&
    baseHead[0] === 'go' &&
    baseHead[1] === 'test' &&
    scopedHead[0] === 'go' &&
    scopedHead[1] === 'test'
  ) {
    const appended = scopedTokens.slice(2);
    let pkgCount = 0;
    for (let i = 0; i < appended.length; i++) {
      const arg = appended[i]!;
      if (arg === '-v') continue;
      if (arg === '-run' && i + 1 < appended.length) {
        if (!SAFE_TEST_NAME_PATTERN_RE.test(appended[i + 1]!)) return null;
        i++;
        continue;
      }
      if (arg.startsWith('-')) return null; // Reject -exec, -toolexec, -modfile, etc.
      if (arg === '.' || arg === './...') {
        pkgCount++;
        continue;
      }
      if (!arg.startsWith('./')) return null;
      // Strip valid trailing `/...` wildcard BEFORE checking for `..` traversal!
      const withoutWildcard = arg.endsWith('/...') ? arg.slice(0, -4) : arg;
      const dirPart = withoutWildcard.replace(/^\.\//, '');
      if (!dirPart || dirPart.split('/').some((seg) => !seg || seg === '.' || seg === '..')) {
        return null;
      }
      // Verify every segment under projectRoot is non-symlink & stays strictly inside canonicalRoot
      let curDir = path.resolve(projectRoot);
      for (const seg of dirPart.split('/')) {
        curDir = path.join(curDir, seg);
        try {
          const lst = fs.lstatSync(curDir);
          if (lst.isSymbolicLink() || !lst.isDirectory()) return null;
          if (!isContainedInRoot(fs.realpathSync.native(curDir), canonicalRoot)) return null;
        } catch {
          return null;
        }
      }
      pkgCount++;
    }
    if (pkgCount === 0) return null;
    const goExe = resolveSystemExecutableOutsideRepo('go', projectRoot);
    if (!goExe) return null;
    return { exe: goExe, args: scopedTokens.slice(1) };
  }

  return null;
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

  const baseHead = baseTokens.map((t) => t.toLowerCase());
  const scopedHead = scopedTokens.map((t) => t.toLowerCase());
  const isBaseNpxVitest =
    baseHead.length === 3 && baseHead[0] === 'npx' && baseHead[1] === 'vitest' && baseHead[2] === 'run';
  const isBaseVitest =
    baseHead.length === 2 && baseHead[0] === 'vitest' && baseHead[1] === 'run';
  const matchesVitestBase =
    (isBaseNpxVitest && scopedHead[0] === 'npx' && scopedHead[1] === 'vitest' && scopedHead[2] === 'run') ||
    (isBaseVitest && scopedHead[0] === 'vitest' && scopedHead[1] === 'run');
  if (!matchesVitestBase) return false;

  let canonicalRoot = path.resolve(projectRoot);
  try {
    canonicalRoot = fs.realpathSync.native(canonicalRoot);
  } catch {
    // Keep resolved root
  }

  const appended = scopedTokens.slice(baseTokens.length);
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
