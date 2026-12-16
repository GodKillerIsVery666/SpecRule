import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { renderManagedInstructionBody } from '../src/adapters/installer.js';
import { createDefaultConfig } from '../src/core/config.js';
import {
  applyManagedBlock,
  BLOCK_END,
  BLOCK_START,
  hasManagedBlock,
  removeManagedBlockFile,
  stripManagedBlock,
  upsertManagedBlockFile
} from '../src/core/managed-block.js';

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('managed-block', () => {
  it('wraps body cleanly when file is new or empty', () => {
    const out = applyManagedBlock(null, 'Hello SpecRule');
    expect(out).toBe(`${BLOCK_START}\nHello SpecRule\n${BLOCK_END}\n`);
    expect(hasManagedBlock(out)).toBe(true);
  });

  it('appends without modifying existing user instructions and updates idempotently', () => {
    const existing = '# My Project\n\nCustom user rule.\n';
    const first = applyManagedBlock(existing, 'Version 1');
    expect(first).toContain('Custom user rule.');
    expect(first).toContain('Version 1');

    const second = applyManagedBlock(first, 'Version 2');
    expect(second).toContain('Custom user rule.');
    expect(second).not.toContain('Version 1');
    expect(second).toContain('Version 2');
    expect(second.match(/SPECRULE:START/g)).toHaveLength(1);
  });

  it('strips only the managed block while preserving surrounding user content', () => {
    const withUser = `# Header\n\nTop rule.\n\n${BLOCK_START}\nSpecRule Block\n${BLOCK_END}\n\nBottom rule.\n`;
    const stripped = stripManagedBlock(withUser);
    expect(stripped.changed).toBe(true);
    expect(stripped.content).toContain('Top rule.');
    expect(stripped.content).toContain('Bottom rule.');
    expect(stripped.content).not.toContain('SpecRule Block');
    expect(hasManagedBlock(stripped.content)).toBe(false);
  });

  it('handles created -> unchanged -> updated -> removed / deleted-empty on disk', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-block-'));
    tmpDirs.push(dir);
    const target = path.join(dir, 'AGENTS.md');

    expect(upsertManagedBlockFile(target, 'Body A').action).toBe('created');
    expect(upsertManagedBlockFile(target, 'Body A').action).toBe('unchanged');
    expect(upsertManagedBlockFile(target, 'Body B').action).toBe('updated');
    expect(removeManagedBlockFile(target).action).toBe('deleted-empty');
    expect(fs.existsSync(target)).toBe(false);

    fs.writeFileSync(target, '# Team Rules\nKeep me.\n', 'utf8');
    upsertManagedBlockFile(target, 'Managed');
    expect(removeManagedBlockFile(target).action).toBe('removed');
    expect(fs.readFileSync(target, 'utf8')).toContain('Keep me.');
    expect(hasManagedBlock(fs.readFileSync(target, 'utf8'))).toBe(false);
  });

  it('keeps the rendered managed instruction block well below Devin 16 KiB context limit', () => {
    const body = renderManagedInstructionBody(
      createDefaultConfig({ language: 'zh-CN' })
    );
    expect(Buffer.byteLength(body, 'utf8')).toBeLessThan(4096);
    expect(body).toContain('Simplified Chinese');
  });
});
