import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { detectLexOptions, stripCommentsPreservingLiterals } from '../lexer.js';
import { toPosixPath } from '../paths.js';
import { isProductionSourcePath, isTestSourcePath } from '../review-planner.js';
import { isContainedInRoot } from './test-discovery.js';
import { SKIP_DIRS } from './types.js';

export function sha256(text: string): string {
  return crypto.createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
}

export function normalizeCodeForProdHash(content: string, filePath = ''): string {
  // Lexically strip comments while preserving string/URL/regex literals so comment-only edits
  // cannot forge prod changes AND string URLs like `'https://example.com'` are never truncated.
  const detected = filePath ? detectLexOptions(filePath) : undefined;
  const stripped = stripCommentsPreservingLiterals(
    content.replace(/\r\n/g, '\n'),
    detected?.style ?? 'c-family',
    detected
  );
  const lines = stripped
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.join('\n').replace(/\s+/g, ' ');
}

/**
 * Computes a normalized content fingerprint of production source files ONLY.
 * Missing or empty production tree hashes deterministically to `EMPTY_PROD_TREE` (valid pure-TDD RED start).
 */
export function computeProductionTokenFingerprint(projectRoot: string): string {
  const prodPaths: string[] = [];
  let rootReal = path.resolve(projectRoot);
  try {
    rootReal = fs.realpathSync.native(rootReal);
  } catch {
    // Keep resolved root
  }
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      let lst: fs.Stats;
      try {
        lst = fs.lstatSync(abs);
      } catch {
        continue;
      }
      // Never follow symlinks or Windows NTFS Junctions into external or cyclic trees
      if (entry.isSymbolicLink() || lst.isSymbolicLink()) continue;
      if (lst.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        try {
          const dirReal = fs.realpathSync.native(abs);
          if (!isContainedInRoot(dirReal, rootReal)) continue;
        } catch {
          continue;
        }
        walk(abs);
      } else if (lst.isFile()) {
        try {
          const fileReal = fs.realpathSync.native(abs);
          if (!isContainedInRoot(fileReal, rootReal)) continue;
        } catch {
          continue;
        }
        const rel = toPosixPath(path.relative(projectRoot, abs));
        if (isProductionSourcePath(rel)) {
          prodPaths.push(rel);
        }
      }
    }
  };
  walk(projectRoot);
  if (prodPaths.length === 0) return 'EMPTY_PROD_TREE';

  const hash = crypto.createHash('sha256');
  for (const rel of prodPaths.sort()) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    try {
      const stat = fs.lstatSync(abs);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 512 * 1024) continue;
      const norm = normalizeCodeForProdHash(fs.readFileSync(abs, 'utf8'), rel);
      hash.update(`P:${rel}:${sha256(norm)}\0`);
    } catch {
      // Ignore unreadable
    }
  }
  return hash.digest('hex').slice(0, 16);
}
