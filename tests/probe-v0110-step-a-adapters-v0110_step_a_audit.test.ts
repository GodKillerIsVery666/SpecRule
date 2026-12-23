import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectActiveAgentTools } from '../src/adapters/registry.js';

const repoRoot = path.resolve(process.cwd());
const hookPath = path.join(repoRoot, 'hooks', 'pre-tool-guard.mjs');
const sandboxScript = path.join(repoRoot, 'scripts', 'prepare-ide-level2-sandbox.mjs');
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('v0.11.0 Step A blind audit probe (Helium edge cases)', () => {
  it('[S1][Invariant] falls back past empty tool_name and blocks shell-smuggling through read-only or text_editor tool names', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-probe-v0110a-'));
    tempDirs.push(dir);
    fs.mkdirSync(path.join(dir, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: zh-CN\ndefaultMode: full\ntools: [dsh]\nworkflow:\n  guardMode: block\n',
      'utf8'
    );
    const run = (payload: unknown) =>
      spawnSync(process.execPath, [hookPath], { cwd: dir, input: JSON.stringify(payload), encoding: 'utf8' });

    // Empty tool_name falls back to tool: "read" (allowed)
    expect(run({ tool_name: '', tool: 'read', tool_input: { path: 'docs/plans/a.md' } }).stdout).not.toContain('deny');
    // Case-insensitive whitespace `VIEW` allowed
    expect(run({ tool_name: 'str_replace_editor', tool_input: { command: ' VIEW ', path: 'docs/plans/a.md' } }).stdout).not.toContain('deny');
    // Read-only tool name carrying shell command MUST still be blocked
    expect(run({ tool_name: 'find', tool_input: { command: 'rm -rf docs/plans/a.md' } }).stdout).toContain('deny');
    // str_replace_editor carrying non-editor shell command MUST still be blocked
    expect(run({ tool_name: 'str_replace_editor', tool_input: { command: 'rm -rf docs/plans/a.md' } }).stdout).toContain('deny');
  });

  it('[S2] ignores falsy 0/false env flags while detecting genuine multi-host env signals', () => {
    expect(detectActiveAgentTools({ DSH_PROFILE: '0', ZCODE_SESSION_ID: 'false', QODER_PRODUCT_ID: ' ' })).toEqual([]);
    expect(detectActiveAgentTools({ DSH_PROFILE: '0', QODER_PRODUCT_ID: 'qoder', ZCODE_SESSION_ID: 's1' })).toEqual([
      'zcode',
      'qoder'
    ]);
  });

  it('[S4][Invariant] fails closed in sandbox --verify when forbidden workspace hooks dir appears', () => {
    const targetDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-probe-v0110a-sb-')), 'sb');
    tempDirs.push(path.dirname(targetDir));
    const prep = spawnSync(process.execPath, [sandboxScript, '--tool', 'dsh', '--dir', targetDir], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 60_000
    });
    expect(prep.status).toBe(0);
    fs.mkdirSync(path.join(targetDir, '.dsh', 'hooks'), { recursive: true });
    const ver = spawnSync(process.execPath, [sandboxScript, '--verify', targetDir], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 60_000
    });
    expect(ver.status).not.toBe(0);
    expect(JSON.parse(ver.stdout).zeroIntrusionHooksClean).toBe(false);
  });
});
