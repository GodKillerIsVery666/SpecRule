import fs from 'node:fs';
import type { ChangeMetadata } from '../../types.js';
import { getChangeDir, getChangesDir, toPosixPath } from '../paths.js';
import { matchesSimpleGlob } from '../review-planner.js';
import { readChangeMetadata } from '../validator.js';
import { SAFE_TOKEN_REGEX, type ChangeTouchConflict, type TaskFileSlice, type WriteSetSliceConflict } from './types.js';

export function isSafeWorktreeToken(token: string): boolean {
  return typeof token === 'string' && SAFE_TOKEN_REGEX.test(token.trim());
}

export function isSafeBranchRef(branch: string): boolean {
  if (typeof branch !== 'string') return false;
  const b = branch.trim();
  if (!b || b.startsWith('-') || b.includes('..') || b.includes('//') || b.endsWith('/')) {
    return false;
  }
  return /^[a-z0-9._/-]+$/i.test(b);
}

export function normalizeGlob(raw: string): string {
  const cleaned = toPosixPath(raw.trim()).replace(/\/{2,}/g, '/').replace(/^\/+/, '');
  if (!cleaned) return '';
  const resolved: string[] = [];
  for (const seg of cleaned.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      const prev = resolved[resolved.length - 1];
      if (prev && prev !== '..' && !/[*?]/.test(prev)) {
        resolved.pop();
      } else {
        resolved.push('..');
      }
      continue;
    }
    resolved.push(seg);
  }
  return resolved.join('/');
}

function singleSegmentsCanOverlap(segA: string, segB: string): boolean {
  const wA = /[*?]/.test(segA);
  const wB = /[*?]/.test(segB);
  if (!wA && !wB) return segA === segB;
  if (!wA && wB) return matchesSimpleGlob(segA, segB);
  if (wA && !wB) return matchesSimpleGlob(segB, segA);
  // Exact O(m*n) NFA/DP character intersection of two single-segment globs (`*` and `?`)
  const m = segA.length;
  const n = segB.length;
  const memo = new Int8Array((m + 1) * (n + 1));
  const dfs = (i: number, j: number): boolean => {
    if (i === m && j === n) return true;
    const key = i * (n + 1) + j;
    if (memo[key] !== 0) return memo[key] === 1;
    let ok = false;
    const ca = i < m ? segA[i] : '';
    const cb = j < n ? segB[j] : '';
    if (ca === '*') {
      ok = dfs(i + 1, j) || (j < n && (cb === '*' ? dfs(i, j + 1) : dfs(i, j + 1)));
    } else if (cb === '*') {
      ok = dfs(i, j + 1) || (i < m && dfs(i + 1, j));
    } else if (i < m && j < n && (ca === '?' || cb === '?' || ca === cb)) {
      ok = dfs(i + 1, j + 1);
    }
    memo[key] = ok ? 1 : -1;
    return ok;
  };
  return dfs(0, 0);
}

function globSegmentsCanOverlap(segsA: readonly string[], segsB: readonly string[]): boolean {
  const m = segsA.length;
  const n = segsB.length;
  const memo = new Int8Array((m + 1) * (n + 1));
  const dfs = (i: number, j: number): boolean => {
    if (i === m && j === n) return true;
    const key = i * (n + 1) + j;
    if (memo[key] !== 0) return memo[key] === 1;
    let ok = false;
    const sa = i < m ? segsA[i]! : '';
    const sb = j < n ? segsB[j]! : '';
    if (sa === '**') {
      ok = dfs(i + 1, j) || (j < n && dfs(i, j + 1));
    } else if (sb === '**') {
      ok = dfs(i, j + 1) || (i < m && dfs(i + 1, j));
    } else if (i < m && j < n && singleSegmentsCanOverlap(sa, sb)) {
      ok = dfs(i + 1, j + 1);
    }
    memo[key] = ok ? 1 : -1;
    return ok;
  };
  return dfs(0, 0);
}

function isDirectoryLikePath(raw: string, normalized: string): boolean {
  const trimmed = raw.trim().replace(/\\/g, '/');
  if (trimmed.endsWith('/')) return true;
  const lastSeg = normalized.split('/').pop() ?? '';
  // Dotted version/package dirs (e.g. `src/auth.v2`, `pkg.01`) stay directory-capable; only pure alphabetic/known file extensions are concrete files
  return !/\.(?:[a-z]{1,6}|[a-z][a-z0-9]*proj|sqlite3|h5)$/i.test(lastSeg);
}

/**
 * Conservatively determines whether two file paths or simple globs can match a common file.
 * Prevents two parallel worktrees or subagent slices from colliding on the same file.
 */
export function globsPotentiallyOverlap(rawA: string, rawB: string): boolean {
  const a = normalizeGlob(rawA);
  const b = normalizeGlob(rawB);
  if (!a || !b) return false;

  const cmpA = process.platform === 'win32' || process.platform === 'darwin' ? a.toLowerCase() : a;
  const cmpB = process.platform === 'win32' || process.platform === 'darwin' ? b.toLowerCase() : b;
  if (cmpA === cmpB) return true;

  const hasWildA = /[*?]/.test(cmpA);
  const hasWildB = /[*?]/.test(cmpB);

  if (!hasWildA && !hasWildB) {
    return cmpA === cmpB || cmpA.startsWith(`${cmpB}/`) || cmpB.startsWith(`${cmpA}/`);
  }
  const segsA = cmpA.split('/');
  const segsB = cmpB.split('/');
  if (!hasWildA && hasWildB) {
    if (globSegmentsCanOverlap(segsA, segsB) || cmpB.startsWith(`${cmpA}/`)) return true;
    return isDirectoryLikePath(rawA, cmpA) && globSegmentsCanOverlap([...segsA, '**'], segsB);
  }
  if (hasWildA && !hasWildB) {
    if (globSegmentsCanOverlap(segsA, segsB) || cmpA.startsWith(`${cmpB}/`)) return true;
    return isDirectoryLikePath(rawB, cmpB) && globSegmentsCanOverlap(segsA, [...segsB, '**']);
  }

  return globSegmentsCanOverlap(segsA, segsB);
}

function stripInlineBacktickSpans(line: string): string {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] === '\\' && i + 1 < line.length && (line[i + 1] === '\\' || line[i + 1] === '`')) {
      out += line.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (line[i] === '`') {
      let tickLen = 0;
      while (i + tickLen < line.length && line[i + tickLen] === '`') tickLen++;
      const delim = '`'.repeat(tickLen);
      let search = i + tickLen;
      let closeIdx = -1;
      while (search < line.length) {
        const hit = line.indexOf(delim, search);
        if (hit === -1) break;
        const prevTick = hit > 0 && line[hit - 1] === '`';
        const nextTick = hit + tickLen < line.length && line[hit + tickLen] === '`';
        if (!prevTick && !nextTick) {
          closeIdx = hit;
          break;
        }
        search = hit + 1;
      }
      if (closeIdx !== -1) {
        out += ' '.repeat(closeIdx + tickLen - i);
        i = closeIdx + tickLen;
        continue;
      }
      out += delim;
      i += tickLen;
      continue;
    }
    out += line[i]!;
    i++;
  }
  return out;
}

/**
 * Parses optional `[files: src/a.ts, src/b/**]` annotations on checkbox items in `tasks.md`.
 * Ignores `[files: ...]` inside inline backtick code spans and collects all occurrences on a line.
 */
export function parseTaskFileSlices(tasksMarkdown: string): TaskFileSlice[] {
  const lines = tasksMarkdown.replace(/\r\n/g, '\n').split('\n');
  const slices: TaskFileSlice[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const cb = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (!cb) continue;
    const done = cb[1]!.toLowerCase() === 'x';
    const text = cb[2]!.trim();
    const cleaned = stripInlineBacktickSpans(text);
    const seen = new Set<string>();
    const files: string[] = [];
    for (const m of cleaned.matchAll(/\[files\s*:\s*([^\]]+)\]/gi)) {
      for (const rawPart of (m[1] ?? '').split(/[,\s]+/)) {
        const unquoted = rawPart.trim().replace(/^(["'])(.*)\1$/, '$2');
        const norm = normalizeGlob(unquoted);
        if (norm && !seen.has(norm)) {
          seen.add(norm);
          files.push(norm);
        }
      }
    }
    if (files.length > 0) {
      slices.push({ line: i + 1, text, done, files });
    }
  }
  return slices;
}

export function findTaskSliceConflicts(slices: TaskFileSlice[]): WriteSetSliceConflict[] {
  const conflicts: WriteSetSliceConflict[] = [];
  for (let i = 0; i < slices.length; i++) {
    const a = slices[i]!;
    if (a.done) continue;
    for (let j = i + 1; j < slices.length; j++) {
      const b = slices[j]!;
      if (b.done) continue;
      for (const fa of a.files) {
        for (const fb of b.files) {
          if (globsPotentiallyOverlap(fa, fb)) {
            conflicts.push({
              lineA: a.line,
              lineB: b.line,
              fileA: fa,
              fileB: fb,
              reason: `tasks.md line ${a.line} ("${fa}") overlaps with line ${b.line} ("${fb}")`
            });
          }
        }
      }
    }
  }
  return conflicts;
}

export function collectAllMetaTouchGlobs(meta: ChangeMetadata): string[] {
  const acc: string[] = [...(meta.touchGlobs ?? [])];
  if (meta.worktreeSlices) {
    for (const rec of Object.values(meta.worktreeSlices)) {
      if (rec.touchGlobs) acc.push(...rec.touchGlobs);
    }
  }
  return Array.from(new Set(acc.map(normalizeGlob).filter(Boolean)));
}

export function checkChangeTouchGlobsConflict(
  projectRoot: string,
  changeId: string,
  touchGlobs: string[]
): ChangeTouchConflict[] {
  const normalized = touchGlobs.map(normalizeGlob).filter(Boolean);
  if (normalized.length === 0) return [];

  const changesDir = getChangesDir(projectRoot);
  if (!fs.existsSync(changesDir)) return [];

  const conflicts: ChangeTouchConflict[] = [];
  for (const entry of fs.readdirSync(changesDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'archive' || entry.name === 'abandoned') continue;
    if (entry.name === changeId) continue;
    const otherMeta = readChangeMetadata(getChangeDir(projectRoot, entry.name), entry.name);
    const otherGlobs = collectAllMetaTouchGlobs(otherMeta);
    for (const ga of normalized) {
      for (const gb of otherGlobs) {
        if (globsPotentiallyOverlap(ga, gb)) {
          conflicts.push({
            otherChangeId: entry.name,
            globA: ga,
            globB: gb
          });
        }
      }
    }
  }
  return conflicts;
}

export function checkSameChangeSliceTouchConflict(
  meta: ChangeMetadata,
  currentSlice: string,
  touchGlobs: string[]
): ChangeTouchConflict[] {
  const normalized = touchGlobs.map(normalizeGlob).filter(Boolean);
  if (normalized.length === 0 || !meta.worktreeSlices) return [];
  const conflicts: ChangeTouchConflict[] = [];
  for (const [otherSlice, rec] of Object.entries(meta.worktreeSlices)) {
    if (otherSlice === currentSlice) continue;
    const otherGlobs = (rec.touchGlobs ?? []).map(normalizeGlob).filter(Boolean);
    for (const ga of normalized) {
      for (const gb of otherGlobs) {
        if (globsPotentiallyOverlap(ga, gb)) {
          conflicts.push({
            otherChangeId: `${meta.id}#${otherSlice}`,
            globA: ga,
            globB: gb
          });
        }
      }
    }
  }
  return conflicts;
}
