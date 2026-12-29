import fs from 'node:fs';
import path from 'node:path';
import { stripCommentsAndStrings } from '../lexer.js';
import { toPosixPath } from '../paths.js';
import {
  isContainedInRoot,
  PYTHON_RESERVED_TOPLEVEL_MODULES
} from '../red-receipt/test-discovery.js';

const PY_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PY_IMPORTABLE_FILE_RE = /^([A-Za-z_][A-Za-z0-9_]*)(?:\.[^.]+)?\.(?:py|pyw|pyc|pyo|pyd|so)$/i;
const MONOREPO_CONTAINER_DIRS = [
  'services',
  'packages',
  'apps',
  'modules',
  'libs',
  'backend',
  'workers',
  'crates'
];
const FLAT_PYTHON_SRC_DIRS = ['src', 'lib', 'python'];
const MAX_PYTHONPATH_ROOTS = 8;

export interface ResolvedPythonImportSpec {
  pythonPathRoot: string;
  dottedModule: string;
}

function samePathOs(a: string, b: string): boolean {
  const na = path.resolve(a);
  const nb = path.resolve(b);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? na.toLowerCase() === nb.toLowerCase()
    : na === nb;
}

function resolveCanonicalRoot(projectRoot: string): string {
  try {
    return fs.realpathSync.native(path.resolve(projectRoot));
  } catch {
    return path.resolve(projectRoot);
  }
}

function verifyNonSymlinkContainedPath(
  canonicalRoot: string,
  absPath: string,
  expectDir: boolean
): string | null {
  const resolved = path.resolve(absPath);
  if (!isContainedInRoot(resolved, canonicalRoot)) return null;

  const rel = path.relative(canonicalRoot, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const parts = rel ? rel.split(path.sep).filter(Boolean) : [];
  let cur = canonicalRoot;
  for (let i = 0; i < parts.length; i++) {
    cur = path.join(cur, parts[i]!);
    const isLeaf = i === parts.length - 1;
    try {
      const lst = fs.lstatSync(cur);
      if (lst.isSymbolicLink()) return null;
      if (isLeaf) {
        if (expectDir ? !lst.isDirectory() : !lst.isFile()) return null;
      } else if (!lst.isDirectory()) {
        return null;
      }
      const realCur = fs.realpathSync.native(cur);
      if (!isContainedInRoot(realCur, canonicalRoot)) return null;
    } catch {
      return null;
    }
  }
  try {
    const finalReal = fs.realpathSync.native(resolved);
    if (!isContainedInRoot(finalReal, canonicalRoot)) return null;
    const finalLst = fs.lstatSync(finalReal);
    if (finalLst.isSymbolicLink()) return null;
    if (expectDir ? !finalLst.isDirectory() : !finalLst.isFile()) return null;
    return finalReal;
  } catch {
    return null;
  }
}

/**
 * Checks that `absDir` is a verified non-symlink directory strictly inside `canonicalRoot`
 * containing ZERO top-level symlinks for importable Python modules/packages and ZERO
 * top-level modules/extensions/directories shadowing Python stdlib, built-ins, or startup hooks
 * (`.py`/`.pyw`/`.pyc`/`.pyo`/`.pyd`/`.so`, `sitecustomize`, `usercustomize`, `json/`, etc.).
 */
export function isSafePythonPathRootDir(canonicalRoot: string, absDir: string): boolean {
  const realDir = verifyNonSymlinkContainedPath(canonicalRoot, absDir, true);
  if (!realDir) return false;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(realDir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const ent of entries) {
    if (ent.name.startsWith('.')) continue;
    const childAbs = path.join(realDir, ent.name);
    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(childAbs);
    } catch {
      return false;
    }
    const fileMatch = ent.name.match(PY_IMPORTABLE_FILE_RE);
    if (fileMatch) {
      if (lst.isSymbolicLink()) return false;
      if (PYTHON_RESERVED_TOPLEVEL_MODULES.has(fileMatch[1]!.toLowerCase())) return false;
      continue;
    }
    if (PY_IDENT_RE.test(ent.name)) {
      if (lst.isSymbolicLink()) return false;
      if (lst.isDirectory() && PYTHON_RESERVED_TOPLEVEL_MODULES.has(ent.name.toLowerCase())) {
        return false;
      }
    }
  }
  return true;
}

function isSupportedFlatPythonRoot(canonicalRoot: string, dirAbs: string): boolean {
  if (samePathOs(dirAbs, canonicalRoot)) return true;
  const rel = toPosixPath(path.relative(canonicalRoot, dirAbs));
  const segs = rel.split('/').filter(Boolean);
  if (segs.length === 1 && FLAT_PYTHON_SRC_DIRS.includes(segs[0]!.toLowerCase())) return true;
  if (segs.length === 2 && MONOREPO_CONTAINER_DIRS.includes(segs[0]!.toLowerCase())) return true;
  if (
    segs.length === 3 &&
    MONOREPO_CONTAINER_DIRS.includes(segs[0]!.toLowerCase()) &&
    segs[2]!.toLowerCase() === 'src'
  ) {
    return true;
  }
  return false;
}

/**
 * Resolves a repository-relative Python production file (e.g. `services/recon-api/recon_api/journal.py`
 * or `src/my_pkg/__init__.py`) to its safe package root and valid dotted import path, walking strictly
 * across non-symlink `__init__.py` packages inside `projectRoot` and rejecting stdlib-shadowing or
 * non-identifier module segments.
 */
export function resolvePythonImportSpec(
  projectRoot: string,
  prodRelPath: string
): ResolvedPythonImportSpec | null {
  const cleanRel = toPosixPath(prodRelPath).replace(/\\/g, '/').replace(/^\.\//, '');
  if (
    !cleanRel ||
    !cleanRel.toLowerCase().endsWith('.py') ||
    cleanRel.split('/').some((s) => s === '..') ||
    path.isAbsolute(cleanRel)
  ) {
    return null;
  }
  const canonicalRoot = resolveCanonicalRoot(projectRoot);
  const absFile = path.resolve(canonicalRoot, ...cleanRel.split('/'));

  // Synthetic fallback when file does not exist on disk yet (preserves hint compatibility for
  // pure identifier paths like `src/b.PY` while still rejecting hyphenated/reserved segments).
  let existsOnDisk = false;
  try {
    fs.lstatSync(absFile);
    existsOnDisk = true;
  } catch {
    existsOnDisk = false;
  }
  if (!existsOnDisk) {
    const segs = cleanRel.replace(/\.py$/i, '').split('/').filter(Boolean);
    if (segs.length > 0 && segs[segs.length - 1] === '__init__') segs.pop();
    if (
      segs.length === 0 ||
      !segs.every((s) => PY_IDENT_RE.test(s)) ||
      PYTHON_RESERVED_TOPLEVEL_MODULES.has(segs[0]!.toLowerCase())
    ) {
      return null;
    }
    return { pythonPathRoot: canonicalRoot, dottedModule: segs.join('.') };
  }

  const realFile = verifyNonSymlinkContainedPath(canonicalRoot, absFile, false);
  if (!realFile) return null;

  const rawStem = path.basename(realFile, path.extname(realFile));
  const isInitFile = rawStem === '__init__';
  if (!isInitFile && !PY_IDENT_RE.test(rawStem)) return null;

  const pkgSegments: string[] = isInitFile ? [] : [rawStem];
  let curDir = path.dirname(realFile);
  let walkedInitPkg = false;

  while (!samePathOs(curDir, canonicalRoot) && isContainedInRoot(curDir, canonicalRoot)) {
    const dirName = path.basename(curDir);
    if (!PY_IDENT_RE.test(dirName)) break;
    const initFile = path.join(curDir, '__init__.py');
    if (!verifyNonSymlinkContainedPath(canonicalRoot, initFile, false)) break;
    pkgSegments.unshift(dirName);
    walkedInitPkg = true;
    const parent = path.dirname(curDir);
    if (parent === curDir) break;
    curDir = parent;
  }

  if (pkgSegments.length === 0) return null;
  if (!pkgSegments.every((seg) => PY_IDENT_RE.test(seg))) return null;
  if (PYTHON_RESERVED_TOPLEVEL_MODULES.has(pkgSegments[0]!.toLowerCase())) return null;

  const verifiedRoot = verifyNonSymlinkContainedPath(canonicalRoot, curDir, true);
  if (!verifiedRoot) return null;
  // Require consistency with runtime PYTHONPATH safety & discovery roots
  if (!isSafePythonPathRootDir(canonicalRoot, verifiedRoot)) return null;
  if (!walkedInitPkg && !isSupportedFlatPythonRoot(canonicalRoot, verifiedRoot)) return null;

  return {
    pythonPathRoot: verifiedRoot,
    dottedModule: pkgSegments.join('.')
  };
}

function extractImportedTopLevelPackages(probeAbsPaths: readonly string[]): string[] {
  const pkgs = new Set<string>();
  for (const abs of probeAbsPaths) {
    let raw = '';
    try {
      raw = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    // Strip Python comments & all string/docstring literals and fold explicit `\` continuations
    const codeOnly = stripCommentsAndStrings(raw.replace(/\r\n/g, '\n'), 'python').replace(/\\\n/g, ' ');
    for (const line of codeOnly.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const fromM = trimmed.match(/^from\s+([A-Za-z_][A-Za-z0-9_]*)(?:\.[A-Za-z_][A-Za-z0-9_]*)*\s+import\b/);
      if (fromM?.[1]) {
        const name = fromM[1];
        const lower = name.toLowerCase();
        if (!PYTHON_RESERVED_TOPLEVEL_MODULES.has(lower) && lower !== 'tests') {
          pkgs.add(name);
        }
        continue;
      }
      const impM = trimmed.match(/^import\s+([A-Za-z_][A-Za-z0-9_.,\s]+)/);
      if (impM?.[1]) {
        for (const item of impM[1].split(',')) {
          const head = item.trim().split(/\s+as\s+/i)[0]?.trim().split('.')[0]?.trim();
          const lower = head?.toLowerCase() ?? '';
          if (
            head &&
            PY_IDENT_RE.test(head) &&
            !PYTHON_RESERVED_TOPLEVEL_MODULES.has(lower) &&
            lower !== 'tests'
          ) {
            pkgs.add(head);
          }
        }
      }
    }
  }
  return Array.from(pkgs).sort();
}

function dirContainsTopLevelPythonTarget(canonicalRoot: string, dirAbs: string, pkgName: string): boolean {
  const pkgInit = path.join(dirAbs, pkgName, '__init__.py');
  if (verifyNonSymlinkContainedPath(canonicalRoot, pkgInit, false)) return true;
  const flatMod = path.join(dirAbs, `${pkgName}.py`);
  if (verifyNonSymlinkContainedPath(canonicalRoot, flatMod, false)) return true;
  return false;
}

/**
 * Collects verified, non-symlink, stdlib-collision-free `PYTHONPATH` roots needed by the given
 * Python probe file(s) without blind-scanning arbitrary repository subtrees.
 */
export function collectPythonProbePathRoots(
  projectRoot: string,
  probeAbsPaths: readonly string[]
): { roots: string[]; rootSafe: boolean } {
  const canonicalRoot = resolveCanonicalRoot(projectRoot);
  const importedPkgs = extractImportedTopLevelPackages(probeAbsPaths);
  const roots: string[] = [];
  const seen = new Set<string>();

  const tryAddRoot = (candidateDir: string): boolean => {
    if (roots.length >= MAX_PYTHONPATH_ROOTS) return false;
    if (!isSafePythonPathRootDir(canonicalRoot, candidateDir)) return false;
    const realDir = fs.realpathSync.native(candidateDir);
    const key = process.platform === 'win32' || process.platform === 'darwin' ? realDir.toLowerCase() : realDir;
    if (seen.has(key)) return true;
    seen.add(key);
    roots.push(realDir);
    return true;
  };

  if (importedPkgs.length > 0) {
    const candidateDirs: string[] = [];
    for (const sub of FLAT_PYTHON_SRC_DIRS) {
      const abs = path.join(canonicalRoot, sub);
      if (verifyNonSymlinkContainedPath(canonicalRoot, abs, true)) candidateDirs.push(abs);
    }
    for (const container of MONOREPO_CONTAINER_DIRS) {
      const containerAbs = path.join(canonicalRoot, container);
      if (!verifyNonSymlinkContainedPath(canonicalRoot, containerAbs, true)) continue;
      let children: fs.Dirent[];
      try {
        children = fs.readdirSync(containerAbs, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const child of children.sort((a, b) => a.name.localeCompare(b.name))) {
        if (!child.isDirectory() || child.isSymbolicLink() || child.name.startsWith('.')) continue;
        const childAbs = path.join(containerAbs, child.name);
        if (!verifyNonSymlinkContainedPath(canonicalRoot, childAbs, true)) continue;
        candidateDirs.push(childAbs);
        const childSrc = path.join(childAbs, 'src');
        if (verifyNonSymlinkContainedPath(canonicalRoot, childSrc, true)) {
          candidateDirs.push(childSrc);
        }
      }
    }

    for (const pkg of importedPkgs) {
      for (const cand of candidateDirs) {
        if (dirContainsTopLevelPythonTarget(canonicalRoot, cand, pkg)) {
          tryAddRoot(cand);
        }
      }
    }
  }

  const rootSafe = isSafePythonPathRootDir(canonicalRoot, canonicalRoot);
  if (rootSafe) {
    tryAddRoot(canonicalRoot);
  }
  return { roots, rootSafe };
}
