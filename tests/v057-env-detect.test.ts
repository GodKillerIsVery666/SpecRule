import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getPackageRoot } from '../src/core/paths.js';

const tmpDirs: string[] = [];
const cliBin = path.join(getPackageRoot(), 'bin', 'specrule.js');

const AGENT_ENV_KEYS = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'ANTIGRAVITY_AGENT',
  'ANTIGRAVITY_CLI_ALIAS',
  'ANTIGRAVITY_CONVERSATION_ID',
  'CODEX_SANDBOX',
  'CODEX_CI',
  'CODEX_THREAD_ID',
  'OPENAI_CODEX',
  'CURSOR_AGENT',
  'CURSOR_TRACE_ID',
  'WINDSURF_SESSION',
  'WINDSURF_AGENT',
  'OPENCODE',
  'OPENCODE_SESSION',
  'GEMINI_CLI',
  'DSH_SESSION',
  'DSH_PROFILE',
  'PI_CODING_AGENT',
  'AMP_THREAD_ID',
  'AMP_CURRENT_THREAD_ID',
  'CLINE_TASK_ID',
  'DEVIN_SESSION_ID'
];

function cleanAgentEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' };
  for (const key of AGENT_ENV_KEYS) {
    delete env[key];
  }
  return { ...env, ...overrides };
}

function runCli(args: string[], cwd: string, envOverrides: Record<string, string> = {}) {
  return spawnSync(process.execPath, [cliBin, ...args], {
    cwd,
    encoding: 'utf8',
    env: cleanAgentEnv(envOverrides)
  });
}

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.5.7: Active Agent Environment Detection & On-Demand .agents/skills', () => {
  it('[E1] generates ONLY Claude artifacts when running init --yes inside Claude Code env', () => {
    const dir = makeTempDir('specrule-env-claude-');
    const res = runCli(['init', '--yes', '--lang', 'zh-CN'], dir, { CLAUDECODE: '1' });
    expect(res.status).toBe(0);

    const cfg = fs.readFileSync(path.join(dir, 'specrule', 'config.yaml'), 'utf8');
    expect(cfg).toContain('- claude');
    expect(cfg).not.toContain('- codex');
    expect(cfg).not.toContain('- antigravity');
    expect(fs.existsSync(path.join(dir, 'CLAUDE.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.claude', 'skills', 'specrule-using', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.agents'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'AGENTS.md'))).toBe(false);
  });

  it('[E2] generates ONLY workspace-detected tool (.dsh / .cursor) without forcing claude/codex/antigravity', () => {
    const dshDir = makeTempDir('specrule-env-dsh-');
    fs.mkdirSync(path.join(dshDir, '.dsh'), { recursive: true });
    const dshRes = runCli(['init', '--yes', '--lang', 'zh-CN'], dshDir);
    expect(dshRes.status).toBe(0);

    const dshCfg = fs.readFileSync(path.join(dshDir, 'specrule', 'config.yaml'), 'utf8');
    expect(dshCfg).toContain('- dsh');
    expect(dshCfg).not.toContain('- claude');
    expect(dshCfg).not.toContain('- antigravity');
    expect(fs.existsSync(path.join(dshDir, '.dsh', 'skills', 'specrule-using', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(dshDir, 'AGENTS.md'))).toBe(true);
    expect(fs.existsSync(path.join(dshDir, '.claude'))).toBe(false);
    expect(fs.existsSync(path.join(dshDir, '.agents'))).toBe(false);

    const cursorDir = makeTempDir('specrule-env-cursor-');
    fs.mkdirSync(path.join(cursorDir, '.cursor'), { recursive: true });
    const curRes = runCli(['init', '--yes', '--lang', 'en'], cursorDir);
    expect(curRes.status).toBe(0);
    expect(fs.existsSync(path.join(cursorDir, '.cursor', 'rules', 'specrule.mdc'))).toBe(true);
    expect(fs.existsSync(path.join(cursorDir, '.claude'))).toBe(false);
    expect(fs.existsSync(path.join(cursorDir, '.agents'))).toBe(false);
    expect(fs.existsSync(path.join(cursorDir, 'AGENTS.md'))).toBe(false);
  });

  it('[E3] falls back strictly to universal in a blank workspace with plain terminal env', () => {
    const dir = makeTempDir('specrule-env-blank-');
    const res = runCli(['init', '--yes', '--lang', 'en'], dir);
    expect(res.status).toBe(0);

    const cfg = fs.readFileSync(path.join(dir, 'specrule', 'config.yaml'), 'utf8');
    expect(cfg).toContain('- universal');
    expect(cfg).not.toContain('- claude');
    expect(cfg).not.toContain('- codex');
    expect(cfg).not.toContain('- antigravity');
    expect(fs.existsSync(path.join(dir, 'AGENTS.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.agents', 'skills', 'specrule-using', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.claude'))).toBe(false);
    expect(fs.existsSync(path.join(dir, '.agents', 'plugins'))).toBe(false);
  });

  it('[E4] passes specrule doctor cleanly for dedicated-skills single tool without .agents/skills', () => {
    const dir = makeTempDir('specrule-env-doc-');
    const initRes = runCli(['init', '--yes', '--tools', 'claude', '--lang', 'en'], dir);
    expect(initRes.status).toBe(0);
    expect(fs.existsSync(path.join(dir, '.agents', 'skills'))).toBe(false);

    const docRes = runCli(['doctor', '--json'], dir);
    expect(docRes.status).toBe(0);
    const docJson = JSON.parse(docRes.stdout) as {
      checks: Array<{ name: string; status: string; detail: string }>;
    };
    const nonOk = docJson.checks.filter((c) => c.status !== 'ok' && c.name !== 'Git repository');
    expect(nonOk).toEqual([]);
  });

  it('[E5] preserves explicit --tools flagship and claude,codex behavior with .agents/skills generated when needed', () => {
    const dir = makeTempDir('specrule-env-flagship-');
    const res = runCli(['init', '--yes', '--tools', 'flagship', '--lang', 'zh-CN'], dir);
    expect(res.status).toBe(0);
    expect(fs.existsSync(path.join(dir, '.claude', 'skills', 'specrule-using', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.agents', 'skills', 'specrule-using', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.agents', 'plugins', 'specrule', 'plugin.json'))).toBe(true);
  });
});
