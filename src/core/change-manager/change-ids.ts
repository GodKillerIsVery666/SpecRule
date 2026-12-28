import fs from 'node:fs';
import { getArchiveDir, getChangesDir } from '../paths.js';

export function hasValidIsoDatePrefix(changeId: string): boolean {
  const m = changeId.match(/^(\d{4})-(\d{2})-(\d{2})-/);
  if (!m) return false;
  const year = Number.parseInt(m[1]!, 10);
  const month = Number.parseInt(m[2]!, 10);
  const day = Number.parseInt(m[3]!, 10);
  return year >= 1970 && month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

export function listActiveChangeIds(projectRoot: string): string[] {
  const dir = getChangesDir(projectRoot);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'archive' && entry.name !== 'abandoned')
    .map((entry) => entry.name)
    .sort();
}

export function listArchivedChangeIds(projectRoot: string): string[] {
  const dir = getArchiveDir(projectRoot);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .reverse();
}
