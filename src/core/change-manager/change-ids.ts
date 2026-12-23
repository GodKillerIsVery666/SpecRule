import fs from 'node:fs';
import { getArchiveDir, getChangesDir } from '../paths.js';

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
