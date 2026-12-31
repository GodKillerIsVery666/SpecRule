import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(process.cwd());
const cliBin = path.join(repoRoot, 'bin', 'specrule.js');
const tempDirs: string[] = [];

function makeTempRepo(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'README.md'), '# test\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
  return dir;
}

function runCli(cwd: string, args: string[]) {
  return spawnSync(process.execPath, [cliBin, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 45_000
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
});

describe('v0.14.0 specrule handoff --plain alias, flag conflict guard & Antigravity manifest out-protection', () => {
  it('[S1] accepts --plain on specrule handoff with Working Agreements parity and --temp support', () => {
    const dir = makeTempRepo('sr-v0140-ho-s1-');
    expect(runCli(dir, ['init', '--tools', 'antigravity', '--lang', 'zh-CN', '--yes']).status).toBe(0);
    expect(runCli(dir, ['new', 'demo-handoff', '--mode', 'quick']).status).toBe(0);

    fs.writeFileSync(
      path.join(dir, 'specrule', 'local-rules.md'),
      '# Local Rules\n\n## Working Agreements\n- Keep single-shot cccli requests strictly capped at max-turns 1.\n',
      'utf8'
    );

    const defRes = runCli(dir, ['handoff']);
    const plainRes = runCli(dir, ['handoff', '--plain']);
    expect(defRes.status, defRes.stderr).toBe(0);
    expect(plainRes.status, plainRes.stderr).toBe(0);
    expect(plainRes.stdout).toContain('Keep single-shot cccli requests strictly capped at max-turns 1.');
    expect(plainRes.stdout).toContain('demo-handoff');
    // Normalize generatedAt line when comparing default vs --plain equivalence
    const stripTs = (s: string) => s.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z/g, '<TS>');
    expect(stripTs(plainRes.stdout)).toBe(stripTs(defRes.stdout));

    const tempRes = runCli(dir, ['handoff', '--plain', '--temp']);
    expect(tempRes.status, tempRes.stderr).toBe(0);
    expect(tempRes.stdout).toContain('specrule-handoff');
    expect(tempRes.stdout).toContain('demo-handoff.md');
    expect(tempRes.stdout).not.toMatch(/\u001b\[/);
  });

  it('[S2] fails closed on --plain --json with zero writes and blocks --out targeting Antigravity plugin.json or hooks.json', () => {
    const dir = makeTempRepo('sr-v0140-ho-s2-');
    expect(runCli(dir, ['init', '--tools', 'antigravity', '--lang', 'zh-CN', '--yes']).status).toBe(0);

    const outNotCreated = path.join(dir, 'handoff-should-not-exist.md');
    const conflictRes = runCli(dir, ['handoff', '--plain', '--json', '--out', outNotCreated]);
    expect(conflictRes.status).not.toBe(0);
    expect(`${conflictRes.stderr}\n${conflictRes.stdout}`).toContain('HANDOFF_CONFLICTING_FLAGS');
    expect(fs.existsSync(outNotCreated)).toBe(false);

    const pluginJsonPath = path.join(dir, '.agents', 'plugins', 'specrule', 'plugin.json');
    const hooksJsonPath = path.join(dir, '.agents', 'plugins', 'specrule', 'hooks.json');
    const pluginBefore = fs.readFileSync(pluginJsonPath, 'utf8');
    const hooksBefore = fs.readFileSync(hooksJsonPath, 'utf8');

    const badPluginOut = runCli(dir, ['handoff', '--out', '.agents/plugins/specrule/plugin.json']);
    const badHooksOut = runCli(dir, ['handoff', '--out', '.agents/plugins/specrule/hooks.json']);
    expect(badPluginOut.status).not.toBe(0);
    expect(badHooksOut.status).not.toBe(0);
    expect(fs.readFileSync(pluginJsonPath, 'utf8')).toBe(pluginBefore);
    expect(fs.readFileSync(hooksJsonPath, 'utf8')).toBe(hooksBefore);
  });
});
