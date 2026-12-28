import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { toPosixPath } from './paths.js';

export const STORES_CACHE_DIR_NAME = '.stores';

export function stripWinLongPrefix(p: string): string {
  return process.platform === 'win32' && p.startsWith('\\\\?\\') ? p.slice(4) : p;
}

export function isRealNonSymlinkContained(
  absTarget: string,
  expectedType: 'dir' | 'file',
  canonicalBase: string
): boolean {
  let lst: fs.Stats;
  try {
    lst = fs.lstatSync(absTarget);
  } catch {
    return false;
  }
  if (lst.isSymbolicLink()) return false;
  if (expectedType === 'dir' && !lst.isDirectory()) return false;
  if (expectedType === 'file' && !lst.isFile()) return false;
  try {
    const normBase = stripWinLongPrefix(path.resolve(canonicalBase));
    const normTarget = stripWinLongPrefix(path.resolve(fs.realpathSync.native(absTarget)));
    const cmpBase =
      process.platform === 'win32' || process.platform === 'darwin'
        ? normBase.toLowerCase()
        : normBase;
    const cmpTarget =
      process.platform === 'win32' || process.platform === 'darwin'
        ? normTarget.toLowerCase()
        : normTarget;
    return cmpTarget === cmpBase || cmpTarget.startsWith(cmpBase + path.sep);
  } catch {
    return false;
  }
}

export function collectMarkdownFiles(
  rootDir: string,
  curDir: string,
  acc: string[],
  escapes?: string[],
  canonicalRootParam?: string
): void {
  if (!fs.existsSync(curDir)) return;
  let canonicalRoot = canonicalRootParam;
  if (!canonicalRoot) {
    try {
      canonicalRoot = stripWinLongPrefix(fs.realpathSync.native(rootDir));
    } catch {
      return;
    }
  }
  for (const entry of fs.readdirSync(curDir, { withFileTypes: true })) {
    const abs = path.join(curDir, entry.name);
    if (entry.isSymbolicLink()) {
      escapes?.push(toPosixPath(path.relative(rootDir, abs)));
      continue;
    }
    if (
      entry.name === '.git' ||
      entry.name === 'node_modules' ||
      entry.name === STORES_CACHE_DIR_NAME
    ) {
      continue;
    }
    if (entry.isDirectory()) {
      if (!isRealNonSymlinkContained(abs, 'dir', canonicalRoot)) {
        escapes?.push(toPosixPath(path.relative(rootDir, abs)));
        continue;
      }
      collectMarkdownFiles(rootDir, abs, acc, escapes, canonicalRoot);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      if (!isRealNonSymlinkContained(abs, 'file', canonicalRoot)) {
        escapes?.push(toPosixPath(path.relative(rootDir, abs)));
        continue;
      }
      acc.push(toPosixPath(path.relative(rootDir, abs)));
    }
  }
}

export function computeMarkdownTreeContentSha(
  rootDir: string,
  escapes?: string[]
): string {
  const relFiles: string[] = [];
  collectMarkdownFiles(rootDir, rootDir, relFiles, escapes);
  relFiles.sort();
  const hash = crypto.createHash('sha256');
  for (const rel of relFiles) {
    const abs = path.join(rootDir, ...rel.split('/'));
    const content = fs.readFileSync(abs, 'utf8');
    hash.update(`S:${rel}:${content.replace(/\r\n/g, '\n')}\0`);
  }
  return hash.digest('hex').slice(0, 12);
}

export function copyMarkdownTreeAndHash(
  srcRoot: string,
  destRoot: string
): { sha: string; fileCount: number } {
  const relFiles: string[] = [];
  collectMarkdownFiles(srcRoot, srcRoot, relFiles);
  relFiles.sort();

  fs.mkdirSync(destRoot, { recursive: true });
  const hash = crypto.createHash('sha256');
  for (const rel of relFiles) {
    const srcAbs = path.join(srcRoot, ...rel.split('/'));
    const destAbs = path.join(destRoot, ...rel.split('/'));
    const content = fs.readFileSync(srcAbs, 'utf8');
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.writeFileSync(destAbs, content, 'utf8');
    hash.update(`S:${rel}:${content.replace(/\r\n/g, '\n')}\0`);
  }
  return {
    sha: hash.digest('hex').slice(0, 12),
    fileCount: relFiles.length
  };
}

export function replaceDirectoryCleanly(tempDir: string, finalDir: string): void {
  fs.mkdirSync(path.dirname(finalDir), { recursive: true });
  const backupDir = `${finalDir}.bak-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
  let movedOld = false;
  try {
    if (fs.existsSync(finalDir)) {
      fs.renameSync(finalDir, backupDir);
      movedOld = true;
    }
    fs.renameSync(tempDir, finalDir);
    if (movedOld) {
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
  } catch (err) {
    if (movedOld && !fs.existsSync(finalDir) && fs.existsSync(backupDir)) {
      try {
        fs.renameSync(backupDir, finalDir);
      } catch {
        // Best-effort rollback
      }
    }
    throw err;
  }
}
