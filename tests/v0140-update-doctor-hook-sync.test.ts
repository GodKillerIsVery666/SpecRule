import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(process.cwd());
const cliBin = path.join(repoRoot, 'bin', 'specrule.js');
const bundledSessionStart = path.join(repoRoot, 'hooks', 'session-start.mjs');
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

function sha256Norm(text: string): string {
  return crypto.createHash('sha256').update(text.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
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

describe('v0.14.0 update mtime ordering, Antigravity doctor hook inspection & dry-run hook planning', () => {
  it('[S1] keeps protocol.json mtime >= config.yaml mtime after update with no stale notice and preserves config.yaml on symlink failure', () => {
    const dir = makeTempRepo('sr-v0140-hook-s1-');
    expect(runCli(dir, ['init', '--tools', 'claude,antigravity', '--lang', 'zh-CN', '--yes']).status).toBe(0);

    const upd = runCli(dir, ['update', '--json']);
    expect(upd.status, upd.stderr || upd.stdout).toBe(0);
    const updJson = JSON.parse(upd.stdout) as { writtenFiles: string[] };
    expect(updJson.writtenFiles.filter((f) => f === 'specrule/protocol.json')).toHaveLength(1);

    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    const protoPath = path.join(dir, 'specrule', 'protocol.json');
    expect(fs.statSync(protoPath).mtimeMs).toBeGreaterThanOrEqual(fs.statSync(cfgPath).mtimeMs);

    const hookRes = spawnSync(
      process.execPath,
      [path.join(dir, '.agents', 'plugins', 'specrule', 'hooks', 'session-start.mjs'), '--plain'],
      { cwd: dir, encoding: 'utf8', timeout: 15_000 }
    );
    expect(hookRes.status).toBe(0);
    expect(hookRes.stdout).not.toContain('edited after `protocol.json`');

    // Negative: symlink escape on .claude/hooks MUST fail closed without mutating config.yaml
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-v0140-out-s1-'));
    tempDirs.push(outside);
    const cfgBefore = fs.readFileSync(cfgPath, 'utf8');
    const claudeHooksDir = path.join(dir, '.claude', 'hooks');
    fs.rmSync(claudeHooksDir, { recursive: true, force: true });
    fs.symlinkSync(outside, claudeHooksDir, process.platform === 'win32' ? 'junction' : 'dir');

    const failedUpd = runCli(dir, ['update', '--lang', 'en']);
    expect(failedUpd.status).not.toBe(0);
    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(cfgBefore);
  });

  it('[S2] detects Antigravity hook/manifest drift and residual guard hooks in doctor, repairs with --fix, and skips tracked files in --local mode', () => {
    const dir = makeTempRepo('sr-v0140-hook-s2-');
    expect(runCli(dir, ['init', '--tools', 'antigravity', '--lang', 'zh-CN', '--yes']).status).toBe(0);

    const agSession = path.join(dir, '.agents', 'plugins', 'specrule', 'hooks', 'session-start.mjs');
    const agHooksJson = path.join(dir, '.agents', 'plugins', 'specrule', 'hooks.json');
    const agGuard = path.join(dir, '.agents', 'plugins', 'specrule', 'hooks', 'pre-tool-guard.mjs');

    // Tamper session-start.mjs and break hooks.json
    fs.writeFileSync(agSession, '// drifted antigravity session-start\n', 'utf8');
    fs.writeFileSync(agHooksJson, '{}\n', 'utf8');

    const doc1 = runCli(dir, ['doctor', '--json']);
    const data1 = JSON.parse(doc1.stdout) as {
      checks: Array<{ name: string; status: string; detail: string }>;
    };
    const agCheck1 = data1.checks.find((c) => c.name === 'Adapter: Antigravity');
    expect(agCheck1?.status).toBe('warn');
    expect(agCheck1?.detail).toContain('.agents/plugins/specrule/hooks/session-start.mjs (drifted)');
    expect(agCheck1?.detail).toContain('.agents/plugins/specrule/hooks.json');
    // Read-only guarantee
    expect(fs.readFileSync(agSession, 'utf8')).toBe('// drifted antigravity session-start\n');

    // Repair via doctor --fix
    const fix = runCli(dir, ['doctor', '--fix', '--json']);
    expect(fix.status, fix.stderr || fix.stdout).toBe(0);
    const fixData = JSON.parse(fix.stdout) as {
      healthy: boolean;
      fixed: boolean;
      checks: Array<{ name: string; status: string; detail: string }>;
    };
    expect(fixData.healthy).toBe(true);
    expect(fixData.fixed).toBe(true);
    expect(fixData.checks.find((c) => c.name === 'Adapter: Antigravity')?.status).toBe('ok');
    expect(sha256Norm(fs.readFileSync(agSession, 'utf8'))).toBe(
      sha256Norm(fs.readFileSync(bundledSessionStart, 'utf8'))
    );

    // Negative: guardMode: off with residual pre-tool-guard.mjs MUST be flagged
    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace(/guardMode:\s*\w+/, 'guardMode: off'),
      'utf8'
    );
    expect(fs.existsSync(agGuard)).toBe(true);
    const docOff = runCli(dir, ['doctor', '--json']);
    const offCheck = (
      JSON.parse(docOff.stdout) as { checks: Array<{ name: string; status: string; detail: string }> }
    ).checks.find((c) => c.name === 'Adapter: Antigravity');
    expect(offCheck?.status).toBe('warn');
    expect(offCheck?.detail).toContain('.agents/plugins/specrule/hooks/pre-tool-guard.mjs (residual while guardMode=off)');

    // --local mode: Git-tracked Antigravity hook MUST be skipped without false drift warning
    const localDir = makeTempRepo('sr-v0140-hook-s2-local-');
    const trackedHook = path.join(localDir, '.agents', 'plugins', 'specrule', 'hooks', 'session-start.mjs');
    fs.mkdirSync(path.dirname(trackedHook), { recursive: true });
    fs.writeFileSync(trackedHook, '// team-tracked custom hook\n', 'utf8');
    execFileSync('git', ['add', '.agents/plugins/specrule/hooks/session-start.mjs'], { cwd: localDir });
    execFileSync('git', ['commit', '-q', '-m', 'track hook'], { cwd: localDir });
    expect(runCli(localDir, ['init', '--tools', 'antigravity', '--local', '--yes']).status).toBe(0);
    const docLocal = runCli(localDir, ['doctor', '--json']);
    const localAg = (
      JSON.parse(docLocal.stdout) as { checks: Array<{ name: string; status: string; detail: string }> }
    ).checks.find((c) => c.name === 'Adapter: Antigravity');
    expect(localAg?.status).toBe('ok');
    expect(fs.readFileSync(trackedHook, 'utf8')).toBe('// team-tracked custom hook\n');
  });

  it('[S3] reports drifted/missing/residual Claude & Antigravity hooks in update --dry-run with zero writes and fails closed on symlinked hooks', () => {
    const dir = makeTempRepo('sr-v0140-hook-s3-');
    expect(runCli(dir, ['init', '--tools', 'claude,antigravity', '--lang', 'zh-CN', '--yes']).status).toBe(0);

    const claudeSession = path.join(dir, '.claude', 'hooks', 'specrule-session-start.mjs');
    const agSession = path.join(dir, '.agents', 'plugins', 'specrule', 'hooks', 'session-start.mjs');
    const agGuard = path.join(dir, '.agents', 'plugins', 'specrule', 'hooks', 'pre-tool-guard.mjs');

    fs.writeFileSync(claudeSession, '// old claude hook\n', 'utf8');
    fs.writeFileSync(agSession, '// old antigravity hook\n', 'utf8');
    fs.rmSync(agGuard, { force: true });

    const dry = runCli(dir, ['update', '--dry-run', '--json']);
    expect(dry.status, dry.stderr || dry.stdout).toBe(0);
    const dryJson = JSON.parse(dry.stdout) as {
      dryRun: boolean;
      created: string[];
      updated: string[];
      unchanged: string[];
      pruned: string[];
    };
    expect(dryJson.dryRun).toBe(true);
    expect(dryJson.updated).toContain('.claude/hooks/specrule-session-start.mjs');
    expect(dryJson.updated).toContain('.agents/plugins/specrule/hooks/session-start.mjs');
    expect(dryJson.created).toContain('.agents/plugins/specrule/hooks/pre-tool-guard.mjs');

    // Strictly zero writes during --dry-run
    expect(fs.readFileSync(claudeSession, 'utf8')).toBe('// old claude hook\n');
    expect(fs.readFileSync(agSession, 'utf8')).toBe('// old antigravity hook\n');
    expect(fs.existsSync(agGuard)).toBe(false);

    // Residual guard under guardMode: off MUST appear in dry-run pruned without deleting it
    fs.writeFileSync(agGuard, '// residual guard\n', 'utf8');
    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace(/guardMode:\s*\w+/, 'guardMode: off'),
      'utf8'
    );
    const dryOff = runCli(dir, ['update', '--dry-run', '--json']);
    expect(dryOff.status, dryOff.stderr || dryOff.stdout).toBe(0);
    const dryOffJson = JSON.parse(dryOff.stdout) as { pruned: string[] };
    expect(dryOffJson.pruned).toContain('.agents/plugins/specrule/hooks/pre-tool-guard.mjs');
    expect(dryOffJson.pruned).toContain('.claude/hooks/specrule-pre-tool-guard.mjs');
    expect(fs.existsSync(agGuard)).toBe(true);

    // Negative: symlinked leaf hook escaping repo MUST fail closed in --dry-run
    const outsideFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-v0140-out-s3-')), 'evil.mjs');
    tempDirs.push(path.dirname(outsideFile));
    fs.writeFileSync(outsideFile, '// evil\n', 'utf8');
    fs.rmSync(agSession, { force: true });
    try {
      fs.symlinkSync(outsideFile, agSession, 'file');
    } catch {
      // On Windows without Developer Mode file symlinks may fail; fall back to directory junction on hooks dir
      const agHooksDir = path.dirname(agSession);
      fs.rmSync(agHooksDir, { recursive: true, force: true });
      fs.symlinkSync(path.dirname(outsideFile), agHooksDir, 'junction');
    }
    const badDry = runCli(dir, ['update', '--dry-run', '--json']);
    expect(badDry.status).not.toBe(0);
  });
});
