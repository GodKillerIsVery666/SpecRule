import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { getPackageRoot } from '../src/core/paths.js';
import { fastCommitAll, fastInitGit } from './helpers/fast-git.js';

const tmpDirs: string[] = [];
const cliBin = path.join(getPackageRoot(), 'bin', 'specrule.js');

function runCli(args: string[], cwd: string): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cliBin, ...args], { cwd, env: { ...process.env, NO_COLOR: '1' } });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (c) => { stdout += String(c); });
    child.stderr?.on('data', (c) => { stderr += String(c); });
    child.on('close', (code) => resolve({ status: code ?? 1, stdout, stderr }));
  });
}

function createGitRepo(extraFiles: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-local-'));
  tmpDirs.push(dir);
  fastInitGit(dir);
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\ndist/\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'README.md'), '# Team Repo\n', 'utf8');
  for (const [rel, content] of Object.entries(extraFiles)) {
    const abs = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  fastCommitAll(dir, 'init team repo');
  return dir;
}

function gitStatusPorcelain(dir: string): string {
  return execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }).trim();
}

afterAll(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe.concurrent('v0.5.6: Personal Zero-Footprint Local Stealth Mode (--local)', () => {
  it('[L1] keeps git status 100% clean and .gitignore untouched under specrule init --local', async () => {
    const dir = createGitRepo();
    const gitignoreBefore = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');

    const res = await runCli(
      ['init', '--yes', '--local', '--tools', 'claude,codex,antigravity,dsh,pi', '--lang', 'zh-CN'],
      dir
    );
    expect(res.status).toBe(0);

    // Zero dirty or untracked files in git status, and .gitignore byte-for-byte identical
    expect(gitStatusPorcelain(dir)).toBe('');
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toBe(gitignoreBefore);

    // Managed exclude block exists in .git/info/exclude
    const excludePath = path.join(dir, '.git', 'info', 'exclude');
    const excludeRaw = fs.readFileSync(excludePath, 'utf8');
    expect(excludeRaw).toContain('# SPECRULE:LOCAL:START');
    expect(excludeRaw).toContain('specrule/');
    expect(excludeRaw).toContain('.dsh/skills/specrule-*/');
    expect(excludeRaw).toContain('.pi/skills/specrule-*/');
    expect(excludeRaw).toContain('.claude/settings.local.json');

    // Claude hooks live in .claude/settings.local.json (NOT .claude/settings.json)
    expect(fs.existsSync(path.join(dir, '.claude', 'settings.local.json'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.claude', 'settings.json'))).toBe(false);
    const localSettings = fs.readFileSync(path.join(dir, '.claude', 'settings.local.json'), 'utf8');
    expect(localSettings).toContain('specrule-session-start.mjs');
  });

  it('[L2] never modifies Git-tracked AGENTS.md, CLAUDE.md, or .claude/settings.json and routes Claude to CLAUDE.local.md', async () => {
    const teamAgents = '# Team AGENTS Rules\nDo not modify.\n';
    const teamClaude = '# Team CLAUDE Rules\nStrictly owned by team.\n';
    const teamSettings = JSON.stringify({ permissions: { allow: ['Bash(npm test)'] } }, null, 2) + '\n';

    const dir = createGitRepo({
      'AGENTS.md': teamAgents,
      'CLAUDE.md': teamClaude,
      '.claude/settings.json': teamSettings
    });

    const res = await runCli(
      ['init', '--yes', '--local', '--tools', 'claude,codex,universal', '--lang', 'zh-CN'],
      dir
    );
    expect(res.status).toBe(0);

    // Tracked files MUST be byte-for-byte untouched and git status MUST be completely empty!
    expect(gitStatusPorcelain(dir)).toBe('');
    expect(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8')).toBe(teamAgents);
    expect(fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8')).toBe(teamClaude);
    expect(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8')).toBe(teamSettings);

    // Claude instructions routed cleanly to CLAUDE.local.md and hooks to .claude/settings.local.json
    const claudeLocal = fs.readFileSync(path.join(dir, 'CLAUDE.local.md'), 'utf8');
    expect(claudeLocal).toContain('<!-- SPECRULE:START -->');
    expect(claudeLocal).toContain('Zero-Command Natural Dialogue');
    expect(fs.existsSync(path.join(dir, '.claude', 'settings.local.json'))).toBe(true);
  });

  it('[L3] preserves localOnly across specrule update and passes specrule doctor without false warnings', async () => {
    const dir = createGitRepo({
      'AGENTS.md': '# Team AGENTS\n',
      'CLAUDE.md': '# Team CLAUDE\n'
    });

    const initRes = await runCli(
      ['init', '--yes', '--local', '--tools', 'claude,codex,universal', '--lang', 'zh-CN'],
      dir
    );
    expect(initRes.status).toBe(0);

    const updRes = await runCli(['update'], dir);
    expect(updRes.status).toBe(0);
    expect(gitStatusPorcelain(dir)).toBe('');

    const docRes = await runCli(['doctor', '--json'], dir);
    expect(docRes.status).toBe(0);
    const docJson = JSON.parse(docRes.stdout) as {
      checks: Array<{ name: string; status: string; detail: string }>;
    };
    const warnOrFail = docJson.checks.filter((c) => c.status !== 'ok');
    expect(warnOrFail).toEqual([]);
    expect(docJson.checks.some((c) => /local/i.test(c.name) && c.status === 'ok')).toBe(true);
  });

  it('[L4] removes managed local exclude block, CLAUDE.local.md, and local settings hooks on uninstall while keeping user exclude entries', async () => {
    const dir = createGitRepo({
      'CLAUDE.md': '# Team CLAUDE\n'
    });
    const excludePath = path.join(dir, '.git', 'info', 'exclude');
    fs.mkdirSync(path.dirname(excludePath), { recursive: true });
    fs.appendFileSync(excludePath, '\n# Custom personal rule\nmy-secret.tmp\n', 'utf8');

    expect(
      (await runCli(['init', '--yes', '--local', '--tools', 'claude,universal', '--lang', 'zh-CN'], dir)).status
    ).toBe(0);
    expect(fs.existsSync(path.join(dir, 'CLAUDE.local.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.claude', 'settings.local.json'))).toBe(true);

    const unRes = await runCli(['uninstall', '--purge-specs'], dir);
    expect(unRes.status).toBe(0);

    expect(fs.existsSync(path.join(dir, 'CLAUDE.local.md'))).toBe(false);
    expect(fs.existsSync(path.join(dir, '.claude', 'settings.local.json'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'specrule'))).toBe(false);

    const excludeAfter = fs.readFileSync(excludePath, 'utf8');
    expect(excludeAfter).not.toContain('# SPECRULE:LOCAL:START');
    expect(excludeAfter).toContain('my-secret.tmp');
    expect(gitStatusPorcelain(dir)).toBe('');
  });

  it('[L5] warns gracefully when --local is used in a non-Git directory without crashing', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-nongit-local-'));
    tmpDirs.push(dir);

    const res = await runCli(['init', '--yes', '--local', '--tools', 'claude,universal', '--lang', 'en'], dir);
    expect(res.status).toBe(0);
    expect(`${res.stdout}\n${res.stderr}`).toMatch(/git|exclude/i);
  });

  it('[L4] preserves Git-tracked team rule files and custom settings.local.json keys across local install and uninstall', async () => {
    const teamRule = '---\ndescription: Team Cursor Rule\n---\nKeep untouched.\n';
    const dir = createGitRepo({
      '.cursor/rules/specrule.mdc': teamRule
    });
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.claude', 'settings.local.json'),
      JSON.stringify({ permissions: { allow: ['Bash(npm test:*)'] } }, null, 2) + '\n',
      'utf8'
    );

    const initRes = await runCli(
      ['init', '--yes', '--local', '--tools', 'claude,cursor', '--lang', 'zh-CN'],
      dir
    );
    expect(initRes.status).toBe(0);
    expect(gitStatusPorcelain(dir)).toBe('');
    expect(fs.readFileSync(path.join(dir, '.cursor', 'rules', 'specrule.mdc'), 'utf8')).toBe(teamRule);

    const unRes = await runCli(['uninstall', '--purge-specs'], dir);
    expect(unRes.status).toBe(0);
    expect(fs.readFileSync(path.join(dir, '.cursor', 'rules', 'specrule.mdc'), 'utf8')).toBe(teamRule);
    const localSettingsAfter = fs.readFileSync(path.join(dir, '.claude', 'settings.local.json'), 'utf8');
    expect(localSettingsAfter).toContain('Bash(npm test:*)');
    expect(localSettingsAfter).not.toContain('specrule-');
  });
});
