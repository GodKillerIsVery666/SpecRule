import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installGitGuard, uninstallGitGuard } from '../src/core/git-guard.js';
import { writeHandoffFileSafely } from '../src/core/handoff.js';

const repoRoot = path.resolve(process.cwd());
const hookPath = path.join(repoRoot, 'hooks', 'pre-tool-guard.mjs');
const tempDirs: string[] = [];

function makeTempGitRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  return dir;
}

function runGuard(cwd: string, command: string) {
  return spawnSync(process.execPath, [hookPath], {
    cwd,
    input: JSON.stringify({ tool_name: 'bash', tool_input: { command } }),
    encoding: 'utf8',
    timeout: 15_000
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('v0.11.0 Step B blind adversarial probe (Helium independent audit)', () => {
  it('[S5][Invariant] blocks +refspec force-push, branch --delete --force, sh -ec, env -i, and $() command substitution bypasses', () => {
    const dir = makeTempGitRepo('sr-probe-v0110b-1-');
    fs.mkdirSync(path.join(dir, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: zh-CN\ndefaultMode: full\ntools: [claude]\nworkflow:\n  guardMode: block\n  guardDestructiveGit: true\n',
      'utf8'
    );
    expect(runGuard(dir, 'git push origin +main').stdout).toContain('deny');
    expect(runGuard(dir, 'git branch --delete --force feat/x').stdout).toContain('deny');
    expect(runGuard(dir, 'sh -ec "git reset --hard HEAD"').stdout).toContain('deny');
    expect(runGuard(dir, 'env -i git reset --hard HEAD').stdout).toContain('deny');
    expect(runGuard(dir, 'env -S "git reset --hard HEAD"').stdout).toContain('deny');
    expect(runGuard(dir, 'echo $(git reset --hard HEAD)').stdout).toContain('deny');
  });

  it('[S5][S2] honors -- delimiter without false positives and rejects conflicting handoff --temp + --out', () => {
    const dir = makeTempGitRepo('sr-probe-v0110b-2-');
    fs.mkdirSync(path.join(dir, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: zh-CN\ndefaultMode: full\ntools: [claude]\nworkflow:\n  guardMode: block\n  guardDestructiveGit: true\n',
      'utf8'
    );
    expect(runGuard(dir, 'git reset -- --hard').stdout).not.toContain('deny');
    expect(runGuard(dir, 'git clean -- -f').stdout).not.toContain('deny');
    expect(() => writeHandoffFileSafely(dir, '# x\n', { temp: true, out: 'out.md' })).toThrow();
  });

  it('[S3][S4][Invariant] skips BOM non-shell & root .husky dir hooks and preserves CRLF sh hooks byte-for-byte', () => {
    const dirBom = makeTempGitRepo('sr-probe-v0110b-bom-');
    const bomHook = path.join(dirBom, '.git', 'hooks', 'pre-commit');
    const bomBody = '\uFEFF#!/usr/bin/env python3\nprint("keep")\n';
    fs.writeFileSync(bomHook, bomBody, 'utf8');
    const rBom = installGitGuard(dirBom);
    expect({ status: rBom.status, body: fs.readFileSync(bomHook, 'utf8') }).toEqual({
      status: 'skipped-non-shell-hook',
      body: bomBody
    });

    const dirCrlf = makeTempGitRepo('sr-probe-v0110b-crlf-');
    const crlfHook = path.join(dirCrlf, '.git', 'hooks', 'pre-commit');
    const crlfBody = '#!/bin/sh\r\necho hi\r\n';
    fs.writeFileSync(crlfHook, crlfBody, 'utf8');
    expect({
      installed: installGitGuard(dirCrlf).installed,
      uninstalled: uninstallGitGuard(dirCrlf).status,
      body: fs.readFileSync(crlfHook, 'utf8')
    }).toEqual({ installed: true, uninstalled: 'uninstalled', body: crlfBody });

    const dirHusky = makeTempGitRepo('sr-probe-v0110b-husky-');
    fs.mkdirSync(path.join(dirHusky, '.husky'), { recursive: true });
    expect(installGitGuard(dirHusky).status).toBe('skipped-custom-hooks-path');
  });
});
