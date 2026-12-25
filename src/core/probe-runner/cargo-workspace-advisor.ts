import fs from 'node:fs';
import path from 'node:path';
import type { MultiModuleCandidate, MultiModuleManualProbeAdvice } from './multimodule-advisor.js';

export interface CargoWorkspaceAdvisorHelpers {
  maxCandidates: number;
  scanSkipDirs: ReadonlySet<string>;
  readSafeRootManifest: (projectRoot: string, relFile: string) => string | null;
  sanitizeSafeRelModulePath: (projectRoot: string, rawPath: string) => string | null;
  isSafeExistingDir: (projectRoot: string, relDir: string) => boolean;
  buildYamlSnippet: (
    candidates: MultiModuleCandidate[],
    kind: 'cargo-virtual-workspace'
  ) => string;
}

/**
 * Strips `#` comments and blanks `"""`/`'''` multiline string interiors across lines
 * so embedded `[package]`/`[workspace]` or `#` inside multiline strings never false-match.
 */
function stripTomlComments(source: string): string {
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

function parseTomlStringArrayField(sectionBody: string, fieldName: string): string[] {
  const headRe = new RegExp(`(?:^|\\n)[ \\t]*${fieldName}[ \\t]*=[ \\t]*\\[`);
  const headMatch = headRe.exec(sectionBody);
  if (!headMatch) return [];
  let i = headMatch.index + headMatch[0].length;
  let depth = 1;
  const items: string[] = [];
  while (i < sectionBody.length && depth > 0) {
    const ch = sectionBody[i]!;
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let val = '';
      i++;
      while (i < sectionBody.length && sectionBody[i] !== '\n') {
        if (quote === '"' && sectionBody[i] === '\\' && i + 1 < sectionBody.length) {
          val += sectionBody[i + 1]!;
          i += 2;
          continue;
        }
        if (sectionBody[i] === quote) {
          i++;
          break;
        }
        val += sectionBody[i]!;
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

function matchCargoExcludePattern(rawPattern: string, relDir: string): boolean {
  const norm = (s: string) =>
    (process.platform === 'win32' || process.platform === 'darwin' ? s.toLowerCase() : s)
      .replace(/\\/g, '/')
      .replace(/^(?:\.\/)+|\/+$/g, '');
  const pat = norm(rawPattern);
  const target = norm(relDir);
  if (!pat || pat.includes('..')) return false;
  if (!pat.includes('*')) return target === pat;
  const pSegs = pat.split('/');
  const tSegs = target.split('/');
  if (pSegs.length !== tSegs.length) return false;
  return pSegs.every((ps, idx) => {
    const ts = tSegs[idx]!;
    if (!ps.includes('*')) return ps === ts;
    const escaped = ps.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*');
    return new RegExp(`^${escaped}$`).test(ts);
  });
}

function readSafeCargoPackageName(
  projectRoot: string,
  memberRel: string,
  readSafeRootManifest: (root: string, rel: string) => string | null
): string | null {
  const raw = readSafeRootManifest(projectRoot, `${memberRel}/Cargo.toml`);
  if (!raw) return null;
  const cleaned = stripTomlComments(raw);
  const pkgMatch = cleaned.match(/(?:^|\n)\s*\[package\]\s*(?:\n|$)([\s\S]*?)(?=\n\s*\[|$)/);
  if (!pkgMatch) return null;
  const nameMatch = pkgMatch[1]!.match(
    /(?:^|\n)\s*name\s*=\s*(?:"([A-Za-z0-9_][A-Za-z0-9_-]*)"|'([A-Za-z0-9_][A-Za-z0-9_-]*)')/
  );
  return (nameMatch?.[1] ?? nameMatch?.[2] ?? '').trim() || null;
}

export function detectCargoVirtualWorkspace(
  projectRoot: string,
  helpers: CargoWorkspaceAdvisorHelpers
): MultiModuleManualProbeAdvice | null {
  const raw = helpers.readSafeRootManifest(projectRoot, 'Cargo.toml');
  if (!raw) return null;
  const cleaned = stripTomlComments(raw);
  if (/(?:^|\n)\s*\[package\]\s*(?:\n|$)/.test(cleaned)) return null;
  const wsMatch = cleaned.match(/(?:^|\n)\s*\[workspace\]\s*(?:\n|$)([\s\S]*?)(?=\n\s*\[|$)/);
  if (!wsMatch) return null;

  const rawMembers = parseTomlStringArrayField(wsMatch[1]!, 'members');
  if (rawMembers.length === 0) return null;
  const excludePatterns = parseTomlStringArrayField(wsMatch[1]!, 'exclude');
  const isExcluded = (relDir: string): boolean =>
    excludePatterns.some((pat) => matchCargoExcludePattern(pat, relDir));

  const memberDirs = new Set<string>();
  for (const rawEntry of rawMembers) {
    const posix = rawEntry.replace(/\\/g, '/').replace(/^(?:\.\/)+|^\/+|\/+$/g, '');
    if (!posix || posix.includes('..') || posix.includes('**') || posix.includes('?')) continue;
    if (posix.endsWith('/*')) {
      const parentRaw = posix.slice(0, -2);
      if (!parentRaw || parentRaw.includes('*')) continue;
      const safeParent = helpers.sanitizeSafeRelModulePath(projectRoot, parentRaw);
      if (!safeParent || !helpers.isSafeExistingDir(projectRoot, safeParent)) continue;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(path.join(projectRoot, ...safeParent.split('/')), {
          withFileTypes: true
        });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
        if (helpers.scanSkipDirs.has(entry.name) || entry.name.startsWith('.')) continue;
        const childRel = helpers.sanitizeSafeRelModulePath(projectRoot, `${safeParent}/${entry.name}`);
        if (childRel && helpers.isSafeExistingDir(projectRoot, childRel) && !isExcluded(childRel)) {
          memberDirs.add(childRel);
        }
      }
      continue;
    }
    if (posix.includes('*')) continue;
    const safeMember = helpers.sanitizeSafeRelModulePath(projectRoot, posix);
    if (safeMember && helpers.isSafeExistingDir(projectRoot, safeMember) && !isExcluded(safeMember)) {
      memberDirs.add(safeMember);
    }
  }

  const resolved: Array<{ pkgName: string; relDir: string }> = [];
  for (const relDir of Array.from(memberDirs).sort()) {
    const pkgName = readSafeCargoPackageName(projectRoot, relDir, helpers.readSafeRootManifest);
    if (pkgName) resolved.push({ pkgName, relDir });
  }
  if (resolved.length === 0) return null;
  resolved.sort((a, b) => a.pkgName.localeCompare(b.pkgName));

  const candidates: MultiModuleCandidate[] = resolved
    .slice(0, helpers.maxCandidates)
    .map((m) => ({
      label: m.pkgName,
      probeTargetDir: `${m.relDir}/tests`,
      probeCommand: `cargo test -p ${m.pkgName} --tests`
    }));
  return {
    detected: true,
    kind: 'cargo-virtual-workspace',
    sourceFile: 'Cargo.toml',
    candidates,
    yamlSnippet: helpers.buildYamlSnippet(candidates, 'cargo-virtual-workspace'),
    summary: `Rust virtual [workspace] detected in Cargo.toml (${resolved.length} crate member(s); read-only manual-cmd snippet)`
  };
}
