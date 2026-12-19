import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPackageRoot } from '../src/core/paths.js';
import {
  isCommandSetTrusted,
  trustVerificationCommands
} from '../src/core/trust.js';
import * as trustMod from '../src/core/trust.js';

const tmpDirs: string[] = [];
const pkgRoot = getPackageRoot();
const cliBin = path.join(pkgRoot, 'bin', 'specrule.js');

function runBin(
  args: string[],
  cwd: string
): { status: number; stdout: string; stderr: string; combined: string } {
  const res = spawnSync(process.execPath, [cliBin, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' }
  });
  const stdout = res.stdout ?? '';
  const stderr = res.stderr ?? '';
  return {
    status: res.status ?? 1,
    stdout,
    stderr,
    combined: `${stdout}\n${stderr}`
  };
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
}

function initGitRepo(files: Record<string, string>, repoName = 'repo'): string {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v062-'));
  tmpDirs.push(parent);
  const repo = path.join(parent, repoName);
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: repo, stdio: 'ignore' });
  writeFiles(repo, files);
  execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });
  return repo;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tmpDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  }
});

describe('v0.6.2 Hardening: Slice Worktree Realpath RED Guard & Native Realpath Trust Key', () => {
  it('[H1] blocks RED recording inside registered slice worktrees (including detached HEAD & monorepo subdir) while allowing primary & ordinary developer worktrees', () => {
    const repo = initGitRepo({
      'packages/api/src/a.mjs': 'export function a() { return 0; }\n',
      'packages/api/tests/a.test.mjs':
        'import test from "node:test"; import assert from "node:assert"; import { a } from "../src/a.mjs"; test("[S1] a", () => { assert.equal(a(), 1); });\n'
    });
    const apiRoot = path.join(repo, 'packages', 'api');
    expect(runBin(['init', '--yes', '--tools', 'claude'], apiRoot).status).toBe(0);
    expect(runBin(['new', 'slice-guard', '--mode', 'full', '--no-tasks', '-c', 'core'], apiRoot).status).toBe(0);
    writeFiles(apiRoot, {
      'specrule/changes/slice-guard/specs/core/spec.md': [
        '## ADDED Requirements',
        '### Requirement: A',
        '#### Scenario [S1]: returns 1',
        '- **GIVEN** a',
        '- **WHEN** called',
        '- **THEN** returns 1',
        '#### Scenario [S2]: rejects bad',
        '- **GIVEN** bad',
        '- **WHEN** called',
        '- **THEN** rejects',
        '### Invariant: never crashes'
      ].join('\n') + '\n'
    });
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'spec'], { cwd: repo, stdio: 'ignore' });

    const wtRes = runBin(
      ['worktree', 'create', 'slice-guard', '--slice', 'mod-a', '--touch', 'packages/api/src/a.mjs', '--json'],
      apiRoot
    );
    expect(wtRes.status).toBe(0);
    const sliceRoot = (JSON.parse(wtRes.stdout) as { worktreePath: string }).worktreePath;
    const sliceApiRoot = path.join(sliceRoot, 'packages', 'api');
    const redTestCmd = `"${process.execPath}" --test tests/a.test.mjs`;

    // 1. Named slice branch inside monorepo subdir -> MUST block with RED_RECEIPT_INVALID
    const onBranch = runBin(['verify', 'slice-guard', '--red', '--test', redTestCmd], sliceApiRoot);
    expect(onBranch.status).not.toBe(0);
    expect(onBranch.combined).toContain('RED_RECEIPT_INVALID');

    // 2. Detached HEAD inside registered slice worktree -> MUST STILL block with RED_RECEIPT_INVALID!
    execFileSync('git', ['checkout', '--detach'], { cwd: sliceRoot, stdio: 'ignore' });
    const detached = runBin(['verify', 'slice-guard', '--red', '--test', redTestCmd], sliceApiRoot);
    expect(detached.status).not.toBe(0);
    expect(detached.combined).toContain('RED_RECEIPT_INVALID');

    // 3. Ordinary developer linked worktree -> MUST be allowed
    const devWt = path.join(path.dirname(repo), 'dev-checkout');
    execFileSync('git', ['worktree', 'add', '-b', 'feature/dev-v062', devWt], { cwd: repo, stdio: 'ignore' });
    const devRed = runBin(
      ['verify', 'slice-guard', '--red', '--test', redTestCmd],
      path.join(devWt, 'packages', 'api')
    );
    expect(devRed.status).toBe(0);

    // 4. Primary repo on a similarly-prefixed branch (`specrule/slice-guard-manual`) -> MUST NOT be falsely blocked
    execFileSync('git', ['checkout', '-b', 'specrule/slice-guard-manual'], { cwd: repo, stdio: 'ignore' });
    const primaryRed = runBin(['verify', 'slice-guard', '--red', '--test', redTestCmd], apiRoot);
    expect(primaryRed.status).toBe(0);
  });

  it('[H2] canonicalizes trust repo keys via fs.realpathSync.native without blindly lowercasing POSIX case-sensitive paths', () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v062-trust-'));
    tmpDirs.push(parent);
    const realRepo = path.join(parent, 'MixedCaseRepo');
    fs.mkdirSync(realRepo, { recursive: true });
    const storePath = path.join(parent, 'trusted-commands.json');

    const nativeSpy = vi.spyOn(fs.realpathSync, 'native');
    const normalizeFn = (trustMod as { normalizeRepoKey?: (p: string) => string }).normalizeRepoKey;
    expect(typeof normalizeFn).toBe('function');

    const keyFromReal = normalizeFn!(realRepo);
    expect(nativeSpy).toHaveBeenCalled();

    // Symlink / junction pointing to MixedCaseRepo MUST resolve to the identical trust key
    const linkRepo = path.join(parent, 'symlink-repo');
    fs.symlinkSync(realRepo, linkRepo, process.platform === 'win32' ? 'junction' : 'dir');
    trustVerificationCommands(linkRepo, ['echo ok'], storePath);
    expect(normalizeFn!(linkRepo)).toBe(keyFromReal);
    expect(isCommandSetTrusted(realRepo, ['echo ok'], storePath)).toBe(true);

    // Case-insensitive volume (Windows & default macOS APFS) vs case-sensitive volume (Linux & case-sensitive macOS APFS)
    const lowerAlias = path.join(parent, 'mixedcaserepo');
    if (fs.existsSync(lowerAlias)) {
      expect(normalizeFn!(lowerAlias)).toBe(keyFromReal);
      expect(isCommandSetTrusted(lowerAlias, ['echo ok'], storePath)).toBe(true);
      if (process.platform !== 'win32') {
        expect(keyFromReal).toBe(fs.realpathSync.native(realRepo));
        expect(keyFromReal).toContain('MixedCaseRepo');
      }
    } else {
      fs.mkdirSync(lowerAlias, { recursive: true });
      expect(normalizeFn!(lowerAlias)).not.toBe(keyFromReal);
      expect(isCommandSetTrusted(lowerAlias, ['echo ok'], storePath)).toBe(false);
    }
  });
});
