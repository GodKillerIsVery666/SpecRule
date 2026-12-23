import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultConfig } from '../src/core/config.js';

const repoRoot = path.resolve(process.cwd());
const cliBin = path.join(repoRoot, 'bin', 'specrule.js');
const hookPath = path.join(repoRoot, 'hooks', 'pre-tool-guard.mjs');
const tempDirs: string[] = [];

function makeTempGitRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: dir });
  return dir;
}

function runCli(cwd: string, args: string[]) {
  return spawnSync(process.execPath, [cliBin, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000
  });
}

function runPreToolGuard(cwd: string, payload: unknown, plain = false) {
  const args = plain ? [hookPath, '--plain'] : [hookPath];
  return spawnSync(process.execPath, args, {
    cwd,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 15_000
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('v0.11.0 Step B: zero-pollution specrule handoff, opt-in L1 git-guard & destructive git guardrail', () => {
  it('[S1] emits read-only handoff JSON to stdout and writes --temp strictly under os.tmpdir() with zero repo pollution', () => {
    const dir = makeTempGitRepo('sr-v0110b-s1-');
    expect(runCli(dir, ['init', '--tools', 'universal', '--lang', 'zh-CN', '--yes']).status).toBe(0);
    expect(runCli(dir, ['new', 'demo-handoff', '--mode', 'full', '--no-tasks', '-c', 'billing']).status).toBe(0);
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });

    const beforeStatus = execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });

    const jsonRes = runCli(dir, ['handoff', 'demo-handoff', '--json']);
    expect(jsonRes.status, jsonRes.stderr).toBe(0);
    const data = JSON.parse(jsonRes.stdout) as {
      changeId: string;
      phase: string;
      verificationFreshness: string;
      specHash: string;
      invariants: string[];
      nextStep: string;
    };
    expect(data.changeId).toBe('demo-handoff');
    expect(data.phase).toBeTruthy();
    expect(data.verificationFreshness).toBeTruthy();
    expect(data.specHash).toMatch(/^[0-9a-f]{16}$/);
    expect(Array.isArray(data.invariants)).toBe(true);
    expect(data.nextStep).toBeTruthy();

    const tempRes = runCli(dir, ['handoff', 'demo-handoff', '--temp']);
    expect(tempRes.status, tempRes.stderr).toBe(0);
    const outPathMatch = tempRes.stdout.match(/(?:Saved|已写入)[^:\n]*:\s*(.+)/i);
    expect(outPathMatch?.[1]?.trim()).toBeTruthy();
    const outPath = outPathMatch![1]!.trim();
    expect(fs.existsSync(outPath)).toBe(true);
    const realTmp = fs.realpathSync.native(os.tmpdir()).toLowerCase();
    const realOut = fs.realpathSync.native(outPath).toLowerCase();
    expect(realOut.startsWith(realTmp)).toBe(true);
    try {
      fs.unlinkSync(outPath);
    } catch {}

    const afterStatus = execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
    expect(afterStatus).toBe(beforeStatus);
  });

  it('[S2] refuses writing handoff into protected repo paths and errors cleanly on missing changeId', () => {
    const dir = makeTempGitRepo('sr-v0110b-s2-');
    expect(runCli(dir, ['init', '--tools', 'universal', '--yes']).status).toBe(0);
    expect(runCli(dir, ['new', 'demo-s2', '--mode', 'quick']).status).toBe(0);

    const badStore = runCli(dir, ['handoff', 'demo-s2', '--out', 'specrule/.stores/leak.md']);
    expect(badStore.status).not.toBe(0);
    expect(fs.existsSync(path.join(dir, 'specrule', '.stores', 'leak.md'))).toBe(false);

    const badGit = runCli(dir, ['handoff', 'demo-s2', '--out', '.git/leak.md']);
    expect(badGit.status).not.toBe(0);
    expect(fs.existsSync(path.join(dir, '.git', 'leak.md'))).toBe(false);

    const missing = runCli(dir, ['handoff', 'does-not-exist']);
    expect(missing.status).not.toBe(0);
  });

  it('[S3] installs L1 pre-commit git-guard preserving existing user sh hook, blocks .probes and docs/plans commits, allows normal commits, and uninstalls cleanly', () => {
    const dir = makeTempGitRepo('sr-v0110b-s3-');
    const hookFile = path.join(dir, '.git', 'hooks', 'pre-commit');
    const userHook = '#!/bin/sh\necho "USER_HOOK_ALIVE" > .user-hook-ran\n';
    fs.writeFileSync(hookFile, userHook, { mode: 0o755 });

    const installRes = runCli(dir, ['git-guard', 'install', '--json']);
    expect(installRes.status, installRes.stderr).toBe(0);
    const installJson = JSON.parse(installRes.stdout) as { status: string; installed: boolean };
    expect(installJson.status).toBe('installed');
    expect(installJson.installed).toBe(true);

    // 1. Negative: staging `.probes/` MUST be rejected by pre-commit
    fs.mkdirSync(path.join(dir, 'specrule', 'changes', 'c1', '.probes'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'specrule', 'changes', 'c1', '.probes', 'p.test.ts'), 'export const x = 1;\n');
    execFileSync('git', ['add', 'specrule/changes/c1/.probes/p.test.ts'], { cwd: dir });
    const badProbeCommit = spawnSync('git', ['commit', '-m', 'leak probe'], { cwd: dir, encoding: 'utf8' });
    expect(badProbeCommit.status).not.toBe(0);
    execFileSync('git', ['reset', '-q', 'HEAD', '--', 'specrule/changes/c1/.probes/p.test.ts'], { cwd: dir });

    // 2. Negative: staging `docs/plans/` MUST be rejected by pre-commit
    fs.mkdirSync(path.join(dir, 'docs', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'plans', 'rogue.md'), '# rogue\n');
    execFileSync('git', ['add', 'docs/plans/rogue.md'], { cwd: dir });
    const badPlanCommit = spawnSync('git', ['commit', '-m', 'rogue plan'], { cwd: dir, encoding: 'utf8' });
    expect(badPlanCommit.status).not.toBe(0);
    execFileSync('git', ['reset', '-q', 'HEAD', '--', 'docs/plans/rogue.md'], { cwd: dir });

    // 3. Positive: normal src/ commit passes AND preserves original user hook execution
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'ok.ts'), 'export const ok = 1;\n');
    execFileSync('git', ['add', 'src/ok.ts'], { cwd: dir });
    const okCommit = spawnSync('git', ['commit', '-m', 'clean src'], { cwd: dir, encoding: 'utf8' });
    expect(okCommit.status, okCommit.stderr).toBe(0);
    expect(fs.existsSync(path.join(dir, '.user-hook-ran'))).toBe(true);

    // 4. Uninstall strips managed block and restores original user hook verbatim
    const unRes = runCli(dir, ['git-guard', 'uninstall', '--json']);
    expect(unRes.status, unRes.stderr).toBe(0);
    expect(fs.readFileSync(hookFile, 'utf8')).toBe(userHook);
  });

  it('[S4] skips git-guard installation without overwriting when Husky, custom core.hooksPath, or non-shell pre-commit exists', () => {
    // 1. Custom core.hooksPath (e.g. .husky)
    const dirHusky = makeTempGitRepo('sr-v0110b-s4-husky-');
    fs.mkdirSync(path.join(dirHusky, '.husky'), { recursive: true });
    const huskyHook = path.join(dirHusky, '.husky', 'pre-commit');
    fs.writeFileSync(huskyHook, '#!/bin/sh\nnpm test\n', 'utf8');
    execFileSync('git', ['config', 'core.hooksPath', '.husky'], { cwd: dirHusky });

    const resHusky = runCli(dirHusky, ['git-guard', 'install', '--json']);
    expect(resHusky.status, resHusky.stderr).toBe(0);
    const jHusky = JSON.parse(resHusky.stdout) as { status: string; installed: boolean };
    expect(jHusky.status).toBe('skipped-custom-hooks-path');
    expect(jHusky.installed).toBe(false);
    expect(fs.readFileSync(huskyHook, 'utf8')).toBe('#!/bin/sh\nnpm test\n');

    // 2. Non-shell Python pre-commit hook
    const dirPy = makeTempGitRepo('sr-v0110b-s4-py-');
    const pyHook = path.join(dirPy, '.git', 'hooks', 'pre-commit');
    const pyBody = '#!/usr/bin/env python3\nprint("keep me")\n';
    fs.writeFileSync(pyHook, pyBody, 'utf8');

    const resPy = runCli(dirPy, ['git-guard', 'install', '--json']);
    expect(resPy.status, resPy.stderr).toBe(0);
    const jPy = JSON.parse(resPy.stdout) as { status: string; installed: boolean };
    expect(jPy.status).toBe('skipped-non-shell-hook');
    expect(jPy.installed).toBe(false);
    expect(fs.readFileSync(pyHook, 'utf8')).toBe(pyBody);
  });

  it('[S5] enforces opt-in workflow.guardDestructiveGit in pre-tool-guard while allowing safe git variants and keeping default off', () => {
    const cfgDefault = createDefaultConfig();
    expect((cfgDefault.workflow as { guardDestructiveGit?: boolean }).guardDestructiveGit).toBe(false);
    const cfgOn = createDefaultConfig({ workflow: { guardDestructiveGit: true } as never });
    expect((cfgOn.workflow as { guardDestructiveGit?: boolean }).guardDestructiveGit).toBe(true);

    const dir = makeTempGitRepo('sr-v0110b-s5-');
    fs.mkdirSync(path.join(dir, 'specrule'), { recursive: true });

    // 1. Default OFF: git reset --hard is NOT blocked
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: zh-CN\ndefaultMode: full\ntools: [claude]\nworkflow:\n  guardMode: block\n',
      'utf8'
    );
    const offRes = runPreToolGuard(dir, { tool_name: 'bash', tool_input: { command: 'git reset --hard HEAD' } });
    expect(offRes.stdout).not.toContain('deny');

    // 2. Opt-in ON: blocks destructive git commands, allows safe variants
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: zh-CN\ndefaultMode: full\ntools: [claude]\nworkflow:\n  guardMode: block\n  guardDestructiveGit: true\n',
      'utf8'
    );
    for (const badCmd of [
      'git reset --hard HEAD',
      'git clean -fd',
      'git push --force origin main',
      'git -C sub push -f origin main',
      'git branch -D feat/x'
    ]) {
      const r = runPreToolGuard(dir, { tool_name: 'bash', tool_input: { command: badCmd } });
      expect(r.stdout, `expected deny for: ${badCmd}`).toContain('"permissionDecision":"deny"');
      const rp = runPreToolGuard(dir, { tool_name: 'bash', tool_input: { command: badCmd } }, true);
      expect(rp.status, `expected plain exit 2 for: ${badCmd}`).toBe(2);
    }

    for (const safeCmd of [
      'git clean -nd',
      'git push --force-with-lease origin feat/x',
      'git reset --soft HEAD~1',
      'git status'
    ]) {
      const r = runPreToolGuard(dir, { tool_name: 'bash', tool_input: { command: safeCmd } });
      expect(r.stdout, `expected allow for: ${safeCmd}`).not.toContain('deny');
    }
  });
});
