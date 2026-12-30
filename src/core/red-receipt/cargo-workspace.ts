import fs from 'node:fs';
import path from 'node:path';
import { isContainedInRoot } from './test-discovery.js';

export const SAFE_CARGO_PKG_NAME_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,120}$/;

const CARGO_WORKSPACE_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'specrule'
]);

export interface CargoWorkspaceMemberInfo {
  relDir: string;
  dirReal: string;
  pkgName: string;
  libIdent: string;
}

/**
 * Strips `#` comments and blanks `"""`/`'''` multiline TOML strings across lines
 * so embedded `[package]`/`[workspace]` or `#` inside multiline strings never false-match.
 */
export function stripTomlComments(source: string): string {
  const src = source.replace(/\r\n/g, '\n');
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if ((ch === '"' || ch === "'") && src.slice(i, i + 3) === ch.repeat(3)) {
      const delim = ch.repeat(3);
      out += '   ';
      i += 3;
      while (i < src.length) {
        if (ch === '"' && src[i] === '\\' && i + 1 < src.length) {
          out += src[i + 1] === '\n' ? '\n' : '  ';
          i += 2;
          continue;
        }
        if (src.slice(i, i + 3) === delim) {
          out += '   ';
          i += 3;
          break;
        }
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      out += ch;
      i++;
      while (i < src.length && src[i] !== '\n') {
        if (ch === '"' && src[i] === '\\' && i + 1 < src.length) {
          out += src[i]! + src[i + 1]!;
          i += 2;
          continue;
        }
        out += src[i]!;
        if (src[i] === ch) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '#') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

export function parseTomlStringArrayField(sectionBody: string, fieldName: string): string[] {
  const cleaned = stripTomlComments(sectionBody);
  const escapedField = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headRe = new RegExp(`(?:^|\\n)[ \\t]*${escapedField}[ \\t]*=[ \\t]*\\[`);
  const headMatch = headRe.exec(cleaned);
  if (!headMatch) return [];
  let i = headMatch.index + headMatch[0].length;
  let depth = 1;
  const items: string[] = [];
  while (i < cleaned.length && depth > 0) {
    const ch = cleaned[i]!;
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let val = '';
      i++;
      while (i < cleaned.length && cleaned[i] !== '\n') {
        if (quote === '"' && cleaned[i] === '\\' && i + 1 < cleaned.length) {
          val += cleaned[i + 1]!;
          i += 2;
          continue;
        }
        if (cleaned[i] === quote) {
          i++;
          break;
        }
        val += cleaned[i]!;
        i++;
      }
      if (depth === 1 && val.trim()) items.push(val.trim());
      continue;
    }
    if (ch === '[') depth++;
    else if (ch === ']') depth--;
    i++;
  }
  return items;
}

function matchCargoGlobSegment(pattern: string, text: string): boolean {
  let pi = 0;
  let ti = 0;
  let starIdx = -1;
  let matchIdx = 0;
  while (ti < text.length) {
    if (pi < pattern.length && (pattern[pi] === '?' || pattern[pi] === text[ti])) {
      pi++;
      ti++;
    } else if (pi < pattern.length && pattern[pi] === '*') {
      starIdx = pi;
      matchIdx = ti;
      pi++;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      matchIdx++;
      ti = matchIdx;
    } else {
      return false;
    }
  }
  while (pi < pattern.length && pattern[pi] === '*') pi++;
  return pi === pattern.length;
}

export function matchCargoExcludePattern(rawPattern: string, relDir: string): boolean {
  const norm = (s: string) =>
    (process.platform === 'win32' || process.platform === 'darwin' ? s.toLowerCase() : s)
      .replace(/\\/g, '/')
      .replace(/^(?:\.\/)+|\/+$/g, '');
  const pat = norm(rawPattern);
  const target = norm(relDir);
  if (!pat || pat.includes('..') || target.includes('..')) return false;
  if (!pat.includes('*') && !pat.includes('?')) return target === pat;
  const pSegs = pat.split('/').filter(Boolean);
  const tSegs = target.split('/').filter(Boolean);
  const m = pSegs.length;
  const n = tSegs.length;
  let prev = new Uint8Array(n + 1);
  prev[0] = 1;
  for (let i = 1; i <= m; i++) {
    const curr = new Uint8Array(n + 1);
    const ps = pSegs[i - 1]!;
    if (ps === '**') {
      curr[0] = prev[0]!;
      for (let j = 1; j <= n; j++) {
        curr[j] = prev[j]! || curr[j - 1]! ? 1 : 0;
      }
    } else {
      for (let j = 1; j <= n; j++) {
        if (prev[j - 1] && matchCargoGlobSegment(ps, tSegs[j - 1]!)) {
          curr[j] = 1;
        }
      }
    }
    prev = curr;
  }
  return prev[n] === 1;
}

function resolveContainedNonSymlinkDir(
  projectRoot: string,
  canonicalRoot: string,
  relDirPosix: string
): string | null {
  const segs = relDirPosix.split('/').filter(Boolean);
  if (segs.some((s) => s === '.' || s === '..')) return null;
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
  try {
    const real = fs.realpathSync.native(cur);
    return isContainedInRoot(real, canonicalRoot) ? real : null;
  } catch {
    return null;
  }
}

const TOML_TABLE_HEADER_RE = /^[ \t]*\[(?:\[)?[A-Za-z0-9_."' -]+(?:\])?\][ \t]*$/;

function extractTomlTableSection(cleanedToml: string, tableName: string): string | null {
  const lines = cleanedToml.split('\n');
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (trimmed === `[${tableName}]`) {
      start = i + 1;
      break;
    }
  }
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start; i < lines.length; i++) {
    if (TOML_TABLE_HEADER_RE.test(lines[i]!)) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

function extractTomlRootPreamble(cleanedToml: string): string {
  const lines = cleanedToml.split('\n');
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (TOML_TABLE_HEADER_RE.test(lines[i]!)) {
      end = i;
      break;
    }
  }
  return lines.slice(0, end).join('\n');
}

function parseCargoPackageAndLib(cleanedToml: string): { pkgName: string; libIdent: string } | null {
  const pkgSection = extractTomlTableSection(cleanedToml, 'package');
  const rootPreamble = extractTomlRootPreamble(cleanedToml);
  const nameMatch = pkgSection
    ? pkgSection.match(
        /(?:^|\n)\s*name\s*=\s*(?:"([A-Za-z_][A-Za-z0-9_-]*)"|'([A-Za-z_][A-Za-z0-9_-]*)')/
      )
    : rootPreamble.match(
        /(?:^|\n)\s*package\.name\s*=\s*(?:"([A-Za-z_][A-Za-z0-9_-]*)"|'([A-Za-z_][A-Za-z0-9_-]*)')/
      );
  const pkgName = (nameMatch?.[1] ?? nameMatch?.[2] ?? '').trim();
  if (!pkgName || !SAFE_CARGO_PKG_NAME_RE.test(pkgName)) return null;

  let libName = '';
  const libSection = extractTomlTableSection(cleanedToml, 'lib');
  const libNameMatch = libSection
    ? libSection.match(
        /(?:^|\n)\s*name\s*=\s*(?:"([A-Za-z_][A-Za-z0-9_-]*)"|'([A-Za-z_][A-Za-z0-9_-]*)')/
      )
    : rootPreamble.match(
        /(?:^|\n)\s*lib\.name\s*=\s*(?:"([A-Za-z_][A-Za-z0-9_-]*)"|'([A-Za-z_][A-Za-z0-9_-]*)')/
      );
  if (libNameMatch) {
    libName = (libNameMatch[1] ?? libNameMatch[2] ?? '').trim();
  }
  const libIdent = (libName || pkgName).replace(/-/g, '_');
  return { pkgName, libIdent };
}

export function readSafeCargoManifestInfo(
  projectRoot: string,
  canonicalRoot: string,
  relDirPosix: string
): CargoWorkspaceMemberInfo | null {
  const dirReal = resolveContainedNonSymlinkDir(projectRoot, canonicalRoot, relDirPosix);
  if (!dirReal) return null;
  const manifestPath = path.join(dirReal, 'Cargo.toml');
  try {
    const lst = fs.lstatSync(manifestPath);
    if (lst.isSymbolicLink() || !lst.isFile()) return null;
    const realManifest = fs.realpathSync.native(manifestPath);
    if (!isContainedInRoot(realManifest, canonicalRoot)) return null;
    const cleaned = stripTomlComments(fs.readFileSync(realManifest, 'utf8'));
    const parsed = parseCargoPackageAndLib(cleaned);
    if (!parsed) return null;
    return {
      relDir: relDirPosix,
      dirReal,
      pkgName: parsed.pkgName,
      libIdent: parsed.libIdent
    };
  } catch {
    return null;
  }
}

/**
 * Safely enumerates root `[package]` and verified in-repo non-symlink Cargo `[workspace]` members
 * (expanding bounded single-level `dir/*` globs, honoring `exclude` patterns, and stripping TOML
 * comments & multiline strings).
 */
export function listSafeCargoWorkspaceMembers(
  projectRoot: string,
  canonicalRoot: string
): CargoWorkspaceMemberInfo[] {
  const results: CargoWorkspaceMemberInfo[] = [];
  const seenDirs = new Set<string>();
  const normKey = (p: string) =>
    process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p;

  const rootManifestPath = path.join(projectRoot, 'Cargo.toml');
  let rootCleaned = '';
  try {
    const lst = fs.lstatSync(rootManifestPath);
    if (lst.isSymbolicLink() || !lst.isFile()) return results;
    const realRootManifest = fs.realpathSync.native(rootManifestPath);
    if (!isContainedInRoot(realRootManifest, canonicalRoot)) return results;
    rootCleaned = stripTomlComments(fs.readFileSync(realRootManifest, 'utf8'));
  } catch {
    return results;
  }

  const rootPkg = parseCargoPackageAndLib(rootCleaned);
  if (rootPkg) {
    seenDirs.add(normKey(canonicalRoot));
    results.push({
      relDir: '',
      dirReal: canonicalRoot,
      pkgName: rootPkg.pkgName,
      libIdent: rootPkg.libIdent
    });
  }

  const wsSection = extractTomlTableSection(rootCleaned, 'workspace');
  const rootPreamble = extractTomlRootPreamble(rootCleaned);
  const rawMembers = wsSection
    ? parseTomlStringArrayField(wsSection, 'members')
    : parseTomlStringArrayField(rootPreamble, 'workspace.members');
  if (rawMembers.length === 0) return results;

  const excludePatterns = wsSection
    ? parseTomlStringArrayField(wsSection, 'exclude')
    : parseTomlStringArrayField(rootPreamble, 'workspace.exclude');
  const isExcluded = (relDir: string): boolean =>
    excludePatterns.some((pat) => matchCargoExcludePattern(pat, relDir));

  const candidateRelDirs = new Set<string>();
  for (const rawEntry of rawMembers) {
    const posix = rawEntry.replace(/\\/g, '/').replace(/^(?:\.\/)+|^\/+|\/+$/g, '');
    if (!posix || posix.includes('..') || posix.includes('**') || posix.includes('?')) continue;
    if (posix.endsWith('/*')) {
      const parentRaw = posix.slice(0, -2);
      if (!parentRaw || parentRaw.includes('*')) continue;
      const parentReal = resolveContainedNonSymlinkDir(projectRoot, canonicalRoot, parentRaw);
      if (!parentReal) continue;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(parentReal, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
        if (CARGO_WORKSPACE_SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        const childRel = `${parentRaw}/${entry.name}`;
        if (!isExcluded(childRel)) candidateRelDirs.add(childRel);
      }
      continue;
    }
    if (posix.includes('*')) continue;
    if (!isExcluded(posix)) candidateRelDirs.add(posix);
  }

  for (const relDir of Array.from(candidateRelDirs).sort()) {
    const info = readSafeCargoManifestInfo(projectRoot, canonicalRoot, relDir);
    if (!info) continue;
    const key = normKey(info.dirReal);
    if (seenDirs.has(key)) continue;
    seenDirs.add(key);
    results.push(info);
  }

  return results;
}

export function resolveCargoWorkspaceMemberByDir(
  projectRoot: string,
  canonicalRoot: string,
  memberDirAbs: string
): CargoWorkspaceMemberInfo | null {
  let targetReal: string;
  try {
    const lst = fs.lstatSync(memberDirAbs);
    if (lst.isSymbolicLink() || !lst.isDirectory()) return null;
    targetReal = fs.realpathSync.native(memberDirAbs);
    if (!isContainedInRoot(targetReal, canonicalRoot)) return null;
  } catch {
    return null;
  }
  const same = (a: string, b: string) =>
    process.platform === 'win32' || process.platform === 'darwin'
      ? a.toLowerCase() === b.toLowerCase()
      : a === b;
  const members = listSafeCargoWorkspaceMembers(projectRoot, canonicalRoot);
  return members.find((m) => same(m.dirReal, targetReal)) ?? null;
}
