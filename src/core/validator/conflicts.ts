import fs from 'node:fs';
import path from 'node:path';
import { getChangeDir, getChangesDir, toPosixPath } from '../paths.js';
import { normalizeRequirementKey, parseDeltaSpec } from '../spec-parser.js';
import {
  listDeltaSpecCapabilities,
  type CrossChangeConflict,
  type CrossChangeConflictIndex
} from './metadata.js';

/**
 * Post-hoc audit detecting files written to competing plan/change directories
 * (`docs/plans/`, `docs/superplans/`, or active `openspec/changes/`) that violate
 * SpecRule's Single Source of Truth rule.
 */
export function auditCompetingPlanDirs(projectRoot: string): string[] {
  const candidates = [
    path.join('docs', 'plans'),
    path.join('docs', 'superplans'),
    path.join('openspec', 'changes')
  ];
  const found: string[] = [];

  const scan = (absDir: string, skipArchive: boolean) => {
    if (!fs.existsSync(absDir)) return;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      if (skipArchive && entry.isDirectory() && entry.name === 'archive') continue;
      const abs = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        scan(abs, false);
      } else if (entry.isFile()) {
        found.push(toPosixPath(path.relative(projectRoot, abs)));
      }
    }
  };

  for (const rel of candidates) {
    scan(path.join(projectRoot, rel), rel.includes('openspec'));
  }

  return found.sort();
}

/**
 * Builds an O(N) index of all cross-change requirement conflicts across active changes
 * in a single pass so callers like `validateAll` and `doctor` never rescan O(N^2).
 */
export function buildCrossChangeConflictIndex(
  projectRoot: string
): CrossChangeConflictIndex {
  const byChangeId = new Map<string, CrossChangeConflict[]>();
  const changesDir = getChangesDir(projectRoot);
  if (!fs.existsSync(changesDir)) {
    return { all: [], byChangeId };
  }

  const activeIds = fs
    .readdirSync(changesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== 'archive' && e.name !== 'abandoned')
    .map((e) => e.name)
    .sort();

  if (activeIds.length < 2) {
    return { all: [], byChangeId };
  }

  const touchedMap = new Map<
    string,
    { capability: string; reqName: string; changeIds: string[] }
  >();

  for (const changeId of activeIds) {
    const changeDir = getChangeDir(projectRoot, changeId);
    for (const cap of listDeltaSpecCapabilities(changeDir)) {
      const deltaPath = path.join(changeDir, 'specs', cap, 'spec.md');
      const parsed = parseDeltaSpec(fs.readFileSync(deltaPath, 'utf8'));
      const reqNames = [
        ...parsed.added.map((r) => r.name),
        ...parsed.modified.map((r) => r.name),
        ...parsed.removed.map((r) => r.name),
        ...parsed.renamed.flatMap((r) => [r.from, r.to])
      ];
      const seenInChange = new Set<string>();
      for (const reqName of reqNames) {
        const key = `${cap}::${normalizeRequirementKey(reqName)}`;
        if (seenInChange.has(key)) continue;
        seenInChange.add(key);
        const existing = touchedMap.get(key);
        if (existing) {
          existing.changeIds.push(changeId);
        } else {
          touchedMap.set(key, {
            capability: cap,
            reqName,
            changeIds: [changeId]
          });
        }
      }
    }
  }

  const all: CrossChangeConflict[] = [];
  for (const entry of touchedMap.values()) {
    if (entry.changeIds.length < 2) continue;
    const conflict: CrossChangeConflict = {
      capability: entry.capability,
      requirement: entry.reqName,
      changeIds: entry.changeIds
    };
    all.push(conflict);
    for (const id of entry.changeIds) {
      const list = byChangeId.get(id);
      if (list) {
        list.push(conflict);
      } else {
        byChangeId.set(id, [conflict]);
      }
    }
  }

  return { all, byChangeId };
}

/**
 * Finds cross-change requirement conflicts across all active changes (optionally filtered
 * to conflicts involving `targetChangeId`).
 */
export function findCrossChangeConflicts(
  projectRoot: string,
  targetChangeId?: string
): CrossChangeConflict[] {
  const index = buildCrossChangeConflictIndex(projectRoot);
  if (!targetChangeId) return index.all;
  return index.byChangeId.get(targetChangeId) ?? [];
}
