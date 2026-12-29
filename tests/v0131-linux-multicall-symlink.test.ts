import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveSystemExecutableOutsideRepo } from '../src/core/red-receipt/specializer-helpers.js';

const tmpDirs: string[] = [];

function makeDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('resolveSystemExecutableOutsideRepo multi-call symlink preservation', () => {
  it('[S1] [S2] preserves symlink argv[0] for external multi-call binaries (e.g. cargo -> rustup) while blocking symlinks pointing into repo', () => {
    const repoDir = makeDir('sr-mc-repo-');
    const extBin = makeDir('sr-mc-bin-');
    const ext = process.platform === 'win32' ? '.exe' : '';

    const rustupTarget = path.join(extBin, `rustup${ext}`);
    fs.writeFileSync(rustupTarget, 'stub', 'utf8');
    const cargoLink = path.join(extBin, `cargo${ext}`);

    const repoPoison = path.join(repoDir, `evil_target${ext}`);
    fs.writeFileSync(repoPoison, 'evil', 'utf8');
    const poisonLink = path.join(extBin, `poison_tool${ext}`);

    let symlinkSupported = true;
    try {
      fs.symlinkSync(rustupTarget, cargoLink, 'file');
      fs.symlinkSync(repoPoison, poisonLink, 'file');
    } catch {
      symlinkSupported = false;
    }

    const origPath = process.env.PATH;
    process.env.PATH = `${extBin}${path.delimiter}${origPath ?? ''}`;
    try {
      if (symlinkSupported) {
        const resolvedCargo = resolveSystemExecutableOutsideRepo('cargo', repoDir);
        expect(resolvedCargo).not.toBeNull();
        expect(path.basename(resolvedCargo!).toLowerCase()).toBe(`cargo${ext}`);

        const resolvedPoison = resolveSystemExecutableOutsideRepo('poison_tool', repoDir);
        expect(resolvedPoison).toBeNull();
      } else {
        // Fallback when Windows lacks symlink privilege: plain external binary resolves with exact basename
        const resolvedRustup = resolveSystemExecutableOutsideRepo('rustup', repoDir);
        expect(resolvedRustup).not.toBeNull();
        expect(path.basename(resolvedRustup!).toLowerCase()).toBe(`rustup${ext}`);
      }
    } finally {
      if (origPath === undefined) delete process.env.PATH;
      else process.env.PATH = origPath;
    }
  });
});
