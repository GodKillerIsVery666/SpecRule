import fs from 'node:fs';
import type { ChangeMetadata } from '../../types.js';
import { listActiveChangeIds } from '../change-manager.js';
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
  return toPosixPath(raw.trim()).replace(/^\.\//, '').replace(/^\/+/, '');
}

function staticPrefixOfGlob(glob: string): string {
  const wildcardIdx = glob.search(/[*?]/);
  return wildcardIdx === -1 ? glob : glob.slice(0, wildcardIdx);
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
    return cmpA === cmpB;
  }
  if (!hasWildA && hasWildB) {
    return matchesSimpleGlob(cmpA, cmpB);
  }
  if (hasWildA && !hasWildB) {
    return matchesSimpleGlob(cmpB, cmpA);
  }

  // Both contain wildcards: compare concrete samples + static prefixes
  const sampleA = cmpA.replace(/\*\*/g, 'a/b').replace(/\*/g, 'x').replace(/\?/g, 'x');
  const sampleB = cmpB.replace(/\*\*/g, 'a/b').replace(/\*/g, 'x').replace(/\?/g, 'x');
  if (matchesSimpleGlob(sampleA, cmpB) || matchesSimpleGlob(sampleB, cmpA)) {
    return true;
  }

  // Both contain wildcards without `**`: compare segment-by-segment (exact segment count)
  if (!cmpA.includes('**') && !cmpB.includes('**')) {
    const segsA = cmpA.split('/');
    const segsB = cmpB.split('/');
    if (segsA.length !== segsB.length) return false;
    for (let i = 0; i < segsA.length; i++) {
      const sa = segsA[i]!;
      const sb = segsB[i]!;
      const wA = /[*?]/.test(sa);
      const wB = /[*?]/.test(sb);
      if (!wA && !wB) {
        if (sa !== sb) return false;
      } else if (!wA && wB) {
        if (!matchesSimpleGlob(sa, sb)) return false;
      } else if (wA && !wB) {
        if (!matchesSimpleGlob(sb, sa)) return false;
      }
    }
    return true;
  }

  const prefA = staticPrefixOfGlob(cmpA);
  const prefB = staticPrefixOfGlob(cmpB);
  if (!prefA || !prefB) return true;
  return prefA.startsWith(prefB) || prefB.startsWith(prefA);
}

/**
 * Parses optional `[files: src/a.ts, src/b/**]` annotations on checkbox items in `tasks.md`.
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
    const filesMatch = text.match(/\[files\s*:\s*([^\]]+)\]/i);
    if (!filesMatch) continue;
    const files = filesMatch[1]!
      .split(/[,\s]+/)
      .map((s) => normalizeGlob(s))
      .filter(Boolean);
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
