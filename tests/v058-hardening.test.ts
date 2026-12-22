import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TOOL_ADAPTERS } from '../src/adapters/registry.js';
import {
  detectProjectVerificationCommands,
  loadConfig
} from '../src/core/config.js';
import {
  computeArtifactsFingerprint,
  computeWorkspaceFingerprint
} from '../src/core/fingerprint.js';
import { getPackageRoot } from '../src/core/paths.js';
import { renderFlowBanner } from '../src/core/protocol.js';
import type { ChangeSummary } from '../src/types.js';
import { fastCommitAll, fastInitGit } from './helpers/fast-git.js';

const tmpDirs: string[] = [];
const cliBin = path.join(getPackageRoot(), 'bin', 'specrule.js');
const sessionStartHook = path.join(getPackageRoot(), 'hooks', 'session-start.mjs');

const AGENT_ENV_KEYS = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CODEX_SANDBOX',
  'CODEX_CI',
  'CODEX_THREAD_ID',
  'OPENAI_CODEX',
  'ANTIGRAVITY_AGENT',
  'ANTIGRAVITY_CLI_ALIAS',
  'ANTIGRAVITY_CONVERSATION_ID',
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

function buildCleanEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' };
  for (const k of AGENT_ENV_KEYS) {
    delete env[k];
  }
  return { ...env, ...overrides };
}

function runBin(
  args: string[],
  cwd: string,
  envOverrides: Record<string, string> = {}
): Promise<{ status: number; stdout: string; stderr: string; combined: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cliBin, ...args], { cwd, env: buildCleanEnv(envOverrides) });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (c) => { stdout += String(c); });
    child.stderr?.on('data', (c) => { stderr += String(c); });
    child.on('close', (code) => resolve({ status: code ?? 1, stdout, stderr, combined: `${stdout}\n${stderr}` }));
  });
}

function initGitRepo(files: Record<string, string> = { 'README.md': '# demo\n' }): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v058-'));
  tmpDirs.push(dir);
  fastInitGit(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  fastCommitAll(dir, 'init');
  return dir;
}

function gitStatusPorcelain(dir: string): string {
  return execFileSync('git', ['status', '--porcelain'], {
    cwd: dir,
    encoding: 'utf8'
  }).trim();
}

afterAll(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe.concurrent('v0.5.8: Adapter Fail-Closed, Local Stealth & Engine Hardening', () => {
  it('[H1] aborts init, update, and uninstall cleanly on malformed specrule/config.yaml without overwriting or deleting tracked files', async () => {
    const brokenYaml = 'version: 1\ntools: [unclosed\n';
    const teamClaude = '# Team Claude Rules\n';
    const dir = initGitRepo({
      'README.md': '# app\n',
      'CLAUDE.md': teamClaude,
      'specrule/config.yaml': brokenYaml
    });

    const rInit = await runBin(['init', '--yes', '--tools', 'claude'], dir);
    expect(rInit.status).not.toBe(0);
    expect(rInit.combined).toMatch(/YAML|config\.yaml/i);
    expect(fs.readFileSync(path.join(dir, 'specrule', 'config.yaml'), 'utf8')).toBe(brokenYaml);

    const rUpdate = await runBin(['update'], dir);
    expect(rUpdate.status).not.toBe(0);
    expect(rUpdate.combined).toMatch(/YAML|config\.yaml/i);
    expect(fs.readFileSync(path.join(dir, 'specrule', 'config.yaml'), 'utf8')).toBe(brokenYaml);

    const rUninstall = await runBin(['uninstall'], dir);
    expect(rUninstall.status).not.toBe(0);
    expect(rUninstall.combined).toMatch(/YAML|config\.yaml/i);
    expect(fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8')).toBe(teamClaude);
    expect(gitStatusPorcelain(dir)).toBe('');
  });

  it('[H2] rejects --local when specrule/config.yaml is Git-tracked and protects tracked skills, commands, and hooks on local install and uninstall', async () => {
    // Part A: Git-tracked specrule/config.yaml must abort --local without modifying it
    const trackedCfg = 'version: 1\nlanguage: zh-CN\ndefaultMode: full\ntools:\n  - claude\n';
    const teamRepo = initGitRepo({
      'README.md': '# team\n',
      'specrule/config.yaml': trackedCfg
    });
    const rLocalInit = await runBin(['init', '--yes', '--local', '--tools', 'claude'], teamRepo);
    expect(rLocalInit.status).not.toBe(0);
    expect(fs.readFileSync(path.join(teamRepo, 'specrule', 'config.yaml'), 'utf8')).toBe(trackedCfg);
    expect(gitStatusPorcelain(teamRepo)).toBe('');

    const rLocalUpdate = await runBin(['update', '--local'], teamRepo);
    expect(rLocalUpdate.status).not.toBe(0);
    expect(fs.readFileSync(path.join(teamRepo, 'specrule', 'config.yaml'), 'utf8')).toBe(trackedCfg);
    expect(gitStatusPorcelain(teamRepo)).toBe('');

    // Part B: Tracked Claude skills/hooks/commands remain byte-identical across --local install & uninstall
    const teamSkill = '# TEAM CUSTOM SPECRULE SKILL\n';
    const teamHook = '// TEAM CUSTOM HOOK\n';
    const teamCmd = '# TEAM CUSTOM PROPOSE CMD\n';
    const repo2 = initGitRepo({
      'README.md': '# repo2\n',
      '.claude/skills/specrule-using/SKILL.md': teamSkill,
      '.claude/hooks/specrule-session-start.mjs': teamHook,
      '.claude/commands/sr/propose.md': teamCmd
    });

    const initRes = await runBin(['init', '--yes', '--local', '--tools', 'claude'], repo2);
    expect(initRes.status).toBe(0);
    expect(fs.readFileSync(path.join(repo2, '.claude', 'skills', 'specrule-using', 'SKILL.md'), 'utf8')).toBe(teamSkill);
    expect(fs.readFileSync(path.join(repo2, '.claude', 'hooks', 'specrule-session-start.mjs'), 'utf8')).toBe(teamHook);
    expect(fs.readFileSync(path.join(repo2, '.claude', 'commands', 'sr', 'propose.md'), 'utf8')).toBe(teamCmd);
    expect(gitStatusPorcelain(repo2)).toBe('');

    const uninstallRes = await runBin(['uninstall'], repo2);
    expect(uninstallRes.status).toBe(0);
    expect(fs.readFileSync(path.join(repo2, '.claude', 'skills', 'specrule-using', 'SKILL.md'), 'utf8')).toBe(teamSkill);
    expect(fs.readFileSync(path.join(repo2, '.claude', 'hooks', 'specrule-session-start.mjs'), 'utf8')).toBe(teamHook);
    expect(fs.readFileSync(path.join(repo2, '.claude', 'commands', 'sr', 'propose.md'), 'utf8')).toBe(teamCmd);
    expect(gitStatusPorcelain(repo2)).toBe('');
  });

  it('[H3] prunes orphaned .agents/skills/specrule-* when switching to a dedicated-skills tool while keeping user skills and zero doctor drift', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v058-h3-'));
    tmpDirs.push(dir);

    expect((await runBin(['init', '--yes', '--tools', 'flagship'], dir)).status).toBe(0);
    expect(fs.existsSync(path.join(dir, '.agents', 'skills', 'specrule-using', 'SKILL.md'))).toBe(true);

    // Add a user-owned skill under .agents/skills
    const customSkillPath = path.join(dir, '.agents', 'skills', 'my-custom-skill', 'SKILL.md');
    fs.mkdirSync(path.dirname(customSkillPath), { recursive: true });
    fs.writeFileSync(customSkillPath, '# My Custom Skill\n', 'utf8');

    // Switch to claude-only (dedicated skillsDir = .claude/skills)
    expect((await runBin(['update', '--tools', 'claude'], dir)).status).toBe(0);
    expect(fs.existsSync(path.join(dir, '.agents', 'skills', 'specrule-using'))).toBe(false);
    expect(fs.readFileSync(customSkillPath, 'utf8')).toBe('# My Custom Skill\n');

    const docRes = await runBin(['doctor', '--json'], dir);
    expect(docRes.status).toBe(0);
    const report = JSON.parse(docRes.stdout) as {
      healthy: boolean;
      checks: Array<{ name: string; status: string }>;
    };
    expect(report.healthy).toBe(true);
    expect(report.checks.find((c) => c.name.includes('.agents/skills'))).toBeUndefined();
    expect(report.checks.filter((c) => c.name !== 'Git repository').every((c) => c.status === 'ok')).toBe(true);
  });

  it('[H4] supports --no-local and --no-gitignore-adapters on update to cleanly exit stealth/gitignore modes and remove managed blocks', async () => {
    const dir = initGitRepo({
      'README.md': '# app\n',
      'CLAUDE.md': '# Team Claude\n',
      '.gitignore': 'node_modules/\n'
    });

    expect((await runBin(['init', '--yes', '--local', '--tools', 'claude'], dir)).status).toBe(0);
    const excludePath = path.join(dir, '.git', 'info', 'exclude');
    expect(fs.readFileSync(excludePath, 'utf8')).toContain('# SPECRULE:LOCAL:START');
    expect(fs.existsSync(path.join(dir, 'CLAUDE.local.md'))).toBe(true);

    // Exit --local via --no-local
    const exitLocal = await runBin(['update', '--no-local'], dir);
    expect(exitLocal.status).toBe(0);
    expect(loadConfig(dir).workflow.localOnly).toBe(false);
    expect(fs.readFileSync(excludePath, 'utf8')).not.toContain('# SPECRULE:LOCAL:START');
    expect(fs.existsSync(path.join(dir, 'CLAUDE.local.md'))).toBe(false);

    // Toggle --gitignore-adapters on then off via --no-gitignore-adapters
    expect((await runBin(['update', '--gitignore-adapters'], dir)).status).toBe(0);
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toContain('# SPECRULE:ADAPTERS:START');
    expect((await runBin(['update', '--no-gitignore-adapters'], dir)).status).toBe(0);
    expect(loadConfig(dir).workflow.gitignoreAdapters).toBe(false);
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).not.toContain('# SPECRULE:ADAPTERS:START');
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toContain('node_modules/');
  });

  it('[H5] prefixes .git/info/exclude entries with git --show-prefix in a monorepo subdirectory so git status stays 100% clean', async () => {
    const root = initGitRepo({
      'README.md': '# monorepo\n',
      'packages/web/package.json': JSON.stringify({ name: 'web' }, null, 2) + '\n'
    });
    const subDir = path.join(root, 'packages', 'web');

    const res = await runBin(['init', '--yes', '--local', '--tools', 'claude'], subDir);
    expect(res.status).toBe(0);

    const excludeContent = fs.readFileSync(path.join(root, '.git', 'info', 'exclude'), 'utf8');
    expect(excludeContent).toContain('packages/web/specrule/');
    expect(excludeContent).toContain('packages/web/.claude/skills/specrule-*/');
    expect(gitStatusPorcelain(root)).toBe('');
  });

  it('[H6] detects ONLY gemini (not antigravity) when workspace contains .gemini or GEMINI.md', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v058-h6-'));
    tmpDirs.push(dir);
    fs.mkdirSync(path.join(dir, '.gemini'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'GEMINI.md'), '# Gemini Rules\n', 'utf8');

    const res = await runBin(['init', '--yes'], dir);
    expect(res.status).toBe(0);
    const cfg = loadConfig(dir);
    expect(cfg.tools).toEqual(['gemini']);
    expect(fs.existsSync(path.join(dir, '.agents', 'plugins', 'specrule'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'AGENTS.md'))).toBe(false);
  });

  it('[H7] warns and skips non-object .claude/settings.json (null or array) without crashing or losing user data', async () => {
    for (const payload of ['null\n', '[]\n']) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v058-h7-'));
      tmpDirs.push(dir);
      fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
      const settingsPath = path.join(dir, '.claude', 'settings.json');
      fs.writeFileSync(settingsPath, payload, 'utf8');

      const res = await runBin(['init', '--yes', '--tools', 'claude'], dir);
      expect(res.status).toBe(0);
      expect(res.combined).toMatch(/settings\.json/i);
      expect(fs.readFileSync(settingsPath, 'utf8')).toBe(payload);
    }
  });

  it('[H8] aborts when explicit --tools resolves to zero valid tools, preserves config.tools, and reports 24 tools in CLI help', async () => {
    const freshDir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v058-h8-'));
    tmpDirs.push(freshDir);

    const badInit = await runBin(['init', '--yes', '--tools', 'nonexistent-agent'], freshDir);
    expect(badInit.status).not.toBe(0);
    expect(fs.existsSync(path.join(freshDir, 'specrule', 'config.yaml'))).toBe(false);

    expect((await runBin(['init', '--yes', '--tools', 'claude'], freshDir)).status).toBe(0);
    const badUpdate = await runBin(['update', '--tools', 'nonexistent-agent'], freshDir);
    expect(badUpdate.status).not.toBe(0);
    expect(loadConfig(freshDir).tools).toEqual(['claude']);

    const helpRes = await runBin(['--help'], freshDir);
    expect(helpRes.status).toBe(0);
    expect(helpRes.stdout).toContain('24');
    expect(helpRes.stdout).not.toContain('all 22');

    for (const id of ['pi', 'dsh', 'zcode']) {
      const adapter = TOOL_ADAPTERS.find((t) => t.id === id);
      expect(adapter?.description).not.toContain('.agents/skills');
      expect(adapter?.descriptionZh).not.toContain('.agents/skills');
    }
  });

  it('[H9] shows untrusted commands in finish (exit 3 on store error), honors requireTdd: false, and propagates timeout exit codes 124/125', async () => {
    const dir = initGitRepo({
      'README.md': '# finish-h9\n',
      'package.json': JSON.stringify({ name: 'h9', scripts: { test: 'node -e "process.exit(0)"' } }) + '\n'
    });
    expect((await runBin(['init', '--yes', '--tools', 'claude'], dir)).status).toBe(0);
    expect((await runBin(['new', 'h9-chg', '--mode', 'full', '--no-tasks', '-c', 'core'], dir)).status).toBe(0);

    // Fill clean spec + passing [S1]/[S2] test
    const specPath = path.join(dir, 'specrule', 'changes', 'h9-chg', 'specs', 'core', 'spec.md');
    fs.writeFileSync(
      specPath,
      [
        '## ADDED Requirements',
        '### Requirement: H9 Core',
        '#### Scenario [S1]: valid input returns ok',
        '- **GIVEN** valid input',
        '- **WHEN** invoked',
        '- **THEN** returns ok',
        '#### Scenario [S2]: invalid input throws error',
        '- **GIVEN** invalid input',
        '- **WHEN** invoked',
        '- **THEN** rejects cleanly',
        '### Invariant: never crash'
      ].join('\n') + '\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'h9-chg', 'proposal.md'),
      '# Proposal\nAdd H9 core behavior.\n',
      'utf8'
    );
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'tests', 'h9.test.ts'),
      "test('[S1] ok', () => { expect(1).toBe(1); });\ntest('[S2] err', () => { expect(() => { throw new Error('x'); }).toThrow(); });\n",
      'utf8'
    );

    // 1. Untrusted non-TTY finish prints exact command(s) and exits 3
    const untrusted = await runBin(['finish', 'h9-chg'], dir);
    expect(untrusted.status).toBe(3);
    expect(untrusted.combined).toContain('npm test');

    // 2. Unwritable trust store (--trust with HOME/USERPROFILE pointing to a file) exits 3 cleanly instead of uncaught crash
    const blockingFile = path.join(dir, 'not-a-dir');
    fs.writeFileSync(blockingFile, 'block', 'utf8');
    const badStore = await runBin(['finish', 'h9-chg', '--trust'], dir, {
      HOME: blockingFile,
      USERPROFILE: blockingFile
    });
    expect(badStore.status).toBe(3);

    // 3. Idle hang timeout returns exit 124 (configured in specrule/config.yaml; CLI --test override is forbidden when testCommand is configured)
    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    const origCfg = fs.readFileSync(cfgPath, 'utf8');
    const idleHangCmd = `"${process.execPath}" -e "setTimeout(() => {}, 10000)"`;
    fs.writeFileSync(
      cfgPath,
      origCfg
        .replace('idleTimeoutMs: 300000', 'idleTimeoutMs: 300')
        .replace(/testCommand:\s*[^\n]+/, `testCommand: ${JSON.stringify(idleHangCmd)}`),
      'utf8'
    );
    const hangIdle = await runBin(['finish', 'h9-chg', '--trust'], dir);
    expect(hangIdle.status).toBe(124);

    // 4. Hard maxTimeoutMs returns exit 125
    const maxHangCmd = `"${process.execPath}" -e "setInterval(() => console.log('tick'), 80)"`;
    fs.writeFileSync(
      cfgPath,
      origCfg
        .replace('idleTimeoutMs: 300000', 'idleTimeoutMs: 0')
        .replace('maxTimeoutMs: 0', 'maxTimeoutMs: 400')
        .replace(/testCommand:\s*[^\n]+/, `testCommand: ${JSON.stringify(maxHangCmd)}`),
      'utf8'
    );
    const hangMax = await runBin(['finish', 'h9-chg', '--trust'], dir);
    expect(hangMax.status).toBe(125);

    // 5. requireTdd: false allows finish to archive cleanly without RED receipt
    fs.writeFileSync(
      cfgPath,
      origCfg.replace('requireTdd: true', 'requireTdd: false'),
      'utf8'
    );
    const noTdd = await runBin(['finish', 'h9-chg', '--trust'], dir);
    expect(noTdd.status).toBe(0);
  });

  it('[H10] does not persist --allow-no-red when a non-RED gate fails and omits [RED waived] when RED is valid', async () => {
    const dir = initGitRepo({
      'README.md': '# finish-h10\n',
      'package.json': JSON.stringify({ name: 'h10', scripts: { test: 'node -e "process.exit(0)"' } }) + '\n'
    });
    expect((await runBin(['init', '--yes', '--tools', 'claude'], dir)).status).toBe(0);
    expect((await runBin(['new', 'h10-chg', '--mode', 'full', '-c', 'core'], dir)).status).toBe(0);

    const chgDir = path.join(dir, 'specrule', 'changes', 'h10-chg');
    fs.writeFileSync(
      path.join(chgDir, 'proposal.md'),
      '# Proposal\nAdd H10 feature.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(chgDir, 'specs', 'core', 'spec.md'),
      [
        '## ADDED Requirements',
        '### Requirement: H10 Core',
        '#### Scenario [S1]: ok',
        '- **GIVEN** ok',
        '- **WHEN** run',
        '- **THEN** pass',
        '#### Scenario [S2]: reject bad',
        '- **GIVEN** bad',
        '- **WHEN** run',
        '- **THEN** fail',
        '### Invariant: strict red waiver hygiene'
      ].join('\n') + '\n',
      'utf8'
    );
    fs.writeFileSync(path.join(chgDir, 'tasks.md'), '# Tasks\n- [ ] finish implementation\n', 'utf8');
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'tests', 'h10.test.ts'),
      "test('[S1] ok', () => { expect(1).toBe(1); });\ntest('[S2] bad', () => { expect(() => { throw new Error('x'); }).toThrow(); });\n",
      'utf8'
    );

    // 1. Fails on TASKS_INCOMPLETE even when --allow-no-red is passed; must NOT persist waiver
    const failedRun = await runBin(['finish', 'h10-chg', '--trust', '--allow-no-red', 'legacy'], dir);
    expect(failedRun.status).toBe(1);
    expect(failedRun.combined).toContain('TASKS_INCOMPLETE');
    expect(fs.readFileSync(path.join(chgDir, '.specrule.yaml'), 'utf8')).not.toContain('allowNoRedReason');

    // 2. Check off tasks.md and run finish WITHOUT --allow-no-red -> MUST still hit RED_RECEIPT_REQUIRED!
    fs.writeFileSync(path.join(chgDir, 'tasks.md'), '# Tasks\n- [x] finish implementation\n', 'utf8');
    const secondRun = await runBin(['finish', 'h10-chg', '--trust'], dir);
    expect(secondRun.status).toBe(2);
    expect(secondRun.combined).toContain('RED_RECEIPT_REQUIRED');
  });

  it('[H11] detects bun run <script> for Bun repositories instead of built-in bun test or bun build', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v058-h11-'));
    tmpDirs.push(dir);
    fs.writeFileSync(path.join(dir, 'bun.lock'), '', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: 'bun-demo',
        scripts: { test: 'vitest run', lint: 'eslint .', build: 'tsc' }
      }),
      'utf8'
    );

    const detected = detectProjectVerificationCommands(dir);
    expect(detected.testCommand).toBe('bun run test');
    expect(detected.lintCommand).toBe('bun run lint');
    expect(detected.buildCommand).toBe('bun run build');
  });

  it('[H12] drops non-array riskGlobs and quickForbiddenPaths from config.yaml instead of leaking strings', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v058-h12-'));
    tmpDirs.push(dir);
    fs.mkdirSync(path.join(dir, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      [
        'version: 1',
        'language: zh-CN',
        'defaultMode: full',
        'tools:',
        '  - claude',
        'workflow:',
        '  riskGlobs: "src/**"',
        '  quickForbiddenPaths: "auth/**"'
      ].join('\n') + '\n',
      'utf8'
    );

    const cfg = loadConfig(dir);
    expect(cfg.workflow.riskGlobs).toBeUndefined();
    expect(cfg.workflow.quickForbiddenPaths).toBeUndefined();
  });

  it('[H13] hashes quick-mode top-level spec.md inside computeArtifactsFingerprint', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v058-h13-'));
    tmpDirs.push(dir);
    const chgDir = path.join(dir, 'specrule', 'changes', 'quick-fp');
    fs.mkdirSync(chgDir, { recursive: true });
    const specPath = path.join(chgDir, 'spec.md');

    fs.writeFileSync(specPath, '# Quick Spec\n- [S1] rule A\n', 'utf8');
    const fp1 = computeArtifactsFingerprint(dir, 'quick-fp');

    fs.writeFileSync(specPath, '# Quick Spec\n- [S1] rule B\n', 'utf8');
    const fp2 = computeArtifactsFingerprint(dir, 'quick-fp');

    expect(fp2).not.toBe(fp1);
  });

  it('[H14] invalidates disk fingerprint cache on same-millisecond same-size edits and preserves space-prefixed filenames', async () => {
    const dir = initGitRepo({
      'src/data.txt': 'aaaa',
      ' leading-space.txt': 'v1'
    });

    const fp1 = computeWorkspaceFingerprint(dir, { useDiskCache: true });
    // Immediate same-length overwrite inside the same millisecond/second
    fs.writeFileSync(path.join(dir, 'src', 'data.txt'), 'bbbb', 'utf8');
    const fp2 = computeWorkspaceFingerprint(dir, { useDiskCache: true });
    expect(fp2).not.toBe(fp1);

    // Space-prefixed filename tracked by git ls-files -z must NOT be truncated by .trim()
    fs.writeFileSync(path.join(dir, ' leading-space.txt'), 'v2-changed', 'utf8');
    const fp3 = computeWorkspaceFingerprint(dir, { useDiskCache: true });
    expect(fp3).not.toBe(fp2);
  });

  it('[H15] detects STALE_CHANGE beyond the 10-change display cap in hooks/session-start.mjs', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v058-h15-'));
    tmpDirs.push(dir);
    fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: zh-CN\ndefaultMode: full\ntools:\n  - claude\n',
      'utf8'
    );

    const freshIso = new Date().toISOString();
    const staleIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

    for (let i = 1; i <= 12; i++) {
      const id = `chg-${String(i).padStart(2, '0')}`;
      const chgDir = path.join(dir, 'specrule', 'changes', id);
      fs.mkdirSync(chgDir, { recursive: true });
      fs.writeFileSync(
        path.join(chgDir, '.specrule.yaml'),
        `id: ${id}\nmode: full\nupdatedAt: "${i === 12 ? staleIso : freshIso}"\n`,
        'utf8'
      );
    }

    const res = spawnSync(process.execPath, [sessionStartHook, '--plain'], {
      cwd: dir,
      encoding: 'utf8'
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('(+2 more)');
    expect(res.stdout).toContain('STALE_CHANGE detected');
    expect(res.stdout).toContain('chg-12(');
  });

  it('[H16] renders Chinese explore-phase Flow Banner guidance without falling through to archive', async () => {
    const exploreSummary: ChangeSummary = {
      id: 'demo-explore',
      title: 'Demo Explore',
      mode: 'full',
      phase: 'explore',
      artifacts: {
        proposal: false,
        design: false,
        tasks: false,
        specsCount: 0,
        evidence: false
      },
      tasks: { total: 0, completed: 0, pending: 0 },
      evidenceStatus: 'missing',
      reviewStatus: 'pending',
      recommendedNext: 'Explore requirements and trade-offs'
    };

    const banner = renderFlowBanner(exploreSummary, 'zh-CN');
    expect(banner).toContain('Explore');
    expect(banner).toMatch(/探索|需求/);
    expect(banner).not.toContain('归档');
    expect(banner).not.toContain('archive');
  });
});
