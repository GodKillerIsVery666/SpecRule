import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Atomically writes UTF-8 text via sibling temp file + rename to prevent torn reads
 * or half-written state files under concurrent subagent execution.
 */
export function writeFileAtomically(targetPath: string, content: string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.specrule-tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });
    } catch {
      // Ignore temp cleanup failure
    }
    throw err;
  }
}
