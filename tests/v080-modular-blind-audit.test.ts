import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getLanguageDriverByExt } from '../src/core/red-receipt.js';

const repoRoot = path.resolve(process.cwd());
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('v0.8.0 Phase 1-2 blind-audit regressions', () => {
  it('[S1] handles dotfiles consistently in getLanguageDriverByExt', () => {
    expect(getLanguageDriverByExt('.py')?.id).toBe('python');
    expect(getLanguageDriverByExt('.TS')?.id).toBe('js');
    expect(getLanguageDriverByExt('.eslintrc.js')?.id).toBe('js');
    expect(getLanguageDriverByExt('./.eslintrc.js')?.id).toBe('js');
    expect(getLanguageDriverByExt('dir/.py')).toBeUndefined();
    expect(getLanguageDriverByExt('.gitignore')).toBeUndefined();
  });

  it('[S2] enforces check-file-size from spaced paths and rejects invalid maxLines fail-closed', async () => {
    const mod = await import('../scripts/check-file-size.mjs');
    const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-fsize-audit-')));
    tempDirs.push(tmp);
    const spacedDir = path.join(tmp, 'dir with space');
    const targetRepo = path.join(tmp, 'repo');
    fs.mkdirSync(spacedDir, { recursive: true });
    fs.mkdirSync(path.join(targetRepo, 'src'), { recursive: true });
    const copiedScript = path.join(spacedDir, 'check-file-size.mjs');
    fs.copyFileSync(path.join(repoRoot, 'scripts', 'check-file-size.mjs'), copiedScript);
    fs.writeFileSync(
      path.join(targetRepo, 'src', 'over.ts'),
      Array.from({ length: 801 }, (_, i) => `export const x${i} = ${i};`).join('\n') + '\n',
      'utf8'
    );

    const spacedRun = spawnSync(process.execPath, [copiedScript, '--root', targetRepo], {
      encoding: 'utf8'
    });
    expect(spacedRun.status).toBe(1);
    expect(spacedRun.stderr).toContain('src/over.ts');

    expect(() => mod.checkFileSizes(targetRepo, Number.NaN)).toThrow(RangeError);
    expect(() => mod.checkFileSizes(targetRepo, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => mod.checkFileSizes(targetRepo, 0)).toThrow(RangeError);

    const badFlag = spawnSync(
      process.execPath,
      [copiedScript, '--root', targetRepo, '--max-lines', '10abc'],
      { encoding: 'utf8' }
    );
    expect(badFlag.status).toBe(1);
    expect(badFlag.stderr).toContain('Invalid value for --max-lines');
  });
});
