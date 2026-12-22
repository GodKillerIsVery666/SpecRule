import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getPackageRoot } from '../../src/core/paths.js';

const workerTemplates = new Map<string, string>();
let cleanupRegistered = false;

function registerCleanup(): void {
  if (cleanupRegistered) return;
  cleanupRegistered = true;
  process.on('exit', () => {
    for (const dir of workerTemplates.values()) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup on worker exit
      }
    }
    workerTemplates.clear();
  });
}

function getBlankGitTemplate(branch = 'main'): string {
  const key = `git-blank:${branch}`;
  const existing = workerTemplates.get(key);
  if (existing && fs.existsSync(path.join(existing, '.git', 'config'))) {
    return existing;
  }
  registerCleanup();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-tpl-git-'));
  execFileSync('git', ['init', '-q', '-b', branch], { cwd: dir, stdio: 'ignore' });
  const cfgPath = path.join(dir, '.git', 'config');
  fs.appendFileSync(
    cfgPath,
    '\n[user]\n\tname = Test User\n\temail = test@specrule.dev\n[core]\n\tautocrlf = false\n[gc]\n\tauto = 0\n',
    'utf8'
  );
  workerTemplates.set(key, dir);
  return dir;
}

/**
 * Initializes a genuine Git repository in `dir` by copying a per-worker cached blank `.git`
 * template (1 real `git init` per worker instead of 4 `git.exe` spawns per test).
 */
export function fastInitGit(dir: string, branch = 'main'): void {
  fs.mkdirSync(dir, { recursive: true });
  const tpl = getBlankGitTemplate(branch);
  const dstGit = path.join(dir, '.git');
  try {
    fs.cpSync(path.join(tpl, '.git'), dstGit, { recursive: true });
  } catch {
    // Fall back below if cpSync hits locale/path quirks on Windows
  }
  if (!fs.existsSync(path.join(dstGit, 'config'))) {
    execFileSync('git', ['init', '-q', '-b', branch], { cwd: dir, stdio: 'ignore' });
    fs.appendFileSync(
      path.join(dstGit, 'config'),
      '\n[user]\n\tname = Test User\n\temail = test@specrule.dev\n[core]\n\tautocrlf = false\n[gc]\n\tauto = 0\n',
      'utf8'
    );
  }
}

/**
 * Stages and commits all files in `dir` with `gc.auto=0` and `--no-verify` for fast deterministic tests.
 */
export function fastCommitAll(dir: string, message: string): void {
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['-c', 'gc.auto=0', 'commit', '-q', '--no-verify', '-m', message], {
    cwd: dir,
    stdio: 'ignore'
  });
}

/**
 * Copies a per-worker cached SpecRule-initialized workspace snapshot (created once via the real
 * CLI `bin/specrule.js init ...`) into `targetDir`, avoiding redundant `node bin/specrule.js init`
 * spawns in boilerplate test setup while keeping 100% genuine CLI artifacts.
 */
export function copyCachedSpecRuleInit(
  targetDir: string,
  initArgs: string[] = ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'],
  options: { withGit?: boolean; branch?: string } = {}
): void {
  const withGit = options.withGit ?? true;
  const branch = options.branch ?? 'main';
  const key = `sr-init:${withGit ? branch : 'nogit'}:${initArgs.join('\0')}`;
  let tpl = workerTemplates.get(key);
  if (!tpl || !fs.existsSync(tpl)) {
    registerCleanup();
    tpl = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-tpl-init-'));
    if (withGit) {
      fastInitGit(tpl, branch);
    }
    const cliBin = path.join(getPackageRoot(), 'bin', 'specrule.js');
    const res = spawnSync(process.execPath, [cliBin, ...initArgs], {
      cwd: tpl,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' }
    });
    if (res.status !== 0) {
      throw new Error(
        `copyCachedSpecRuleInit failed (exit ${res.status}): ${res.stdout ?? ''}\n${res.stderr ?? ''}`
      );
    }
    workerTemplates.set(key, tpl);
  }
  fs.mkdirSync(targetDir, { recursive: true });
  fs.cpSync(tpl, targetDir, { recursive: true, force: true });
}
