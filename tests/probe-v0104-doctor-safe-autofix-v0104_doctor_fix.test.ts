import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installToolAdapters } from '../src/adapters/installer.js';
import { resolveToolSelection } from '../src/adapters/registry.js';
import { inspectSpecIndexHealth, runDoctorAutoFix } from '../src/commands/doctor-fix.js';
import { runDoctorChecks } from '../src/commands/doctor.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import type { SpecRuleConfig } from '../src/types.js';

const tempDirs: string[] = [];
const makeTempDir = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
const makeDirLink = (target: string, linkPath: string): void =>
  fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

function initWorkspace(root: string, overrides?: Partial<SpecRuleConfig>): SpecRuleConfig {
  const cfg = createDefaultConfig({ language: 'en', ...overrides });
  saveConfig(root, cfg);
  const { tools } = resolveToolSelection(cfg.tools);
  if (tools.length > 0) {
    installToolAdapters({
      projectRoot: root, config: cfg, tools, useSymlink: false,
      gitignoreAdapters: Boolean(cfg.workflow.gitignoreAdapters), localOnly: Boolean(cfg.workflow.localOnly)
    });
  }
  return cfg;
}

function writeSpecIndex(
  root: string, cap: string, invariants: string[],
  contractTests: Array<{ file: string; baselineTestCount: number; counterVersion: number }>
): void {
  const entry = {
    capability: cap, specPath: `specrule/specs/${cap}/spec.md`, paths: [], dirPrefixes: [],
    aliases: [], invariants, keywords: [cap], contractTests, recentDecisions: [], updatedAt: '2026-01-01T00:00:00.000Z'
  };
  fs.writeFileSync(
    path.join(root, 'specrule', 'spec-index.json'),
    JSON.stringify({ version: 1, updatedAt: '2026-01-01T00:00:00.000Z', capabilities: { [cap]: entry } }),
    'utf8'
  );
}

afterEach(() => {
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('v0.10.4 doctor --fix adversarial blind probe', () => {
  it('[S4][Invariant] fails closed on dangling spec-index symlink, symlinked specrule/ dir escape, and symlinked living spec dir', () => {
    const repo1 = makeTempDir('sr-probe-dangling-');
    const cfg1 = initWorkspace(repo1, { tools: ['universal'] });
    const danglingIdx = path.join(repo1, 'specrule', 'spec-index.json');
    try { fs.symlinkSync(path.join(repo1, 'missing.json'), danglingIdx, 'file'); }
    catch { makeDirLink(path.join(repo1, 'missing-dir'), danglingIdx); }
    const h1 = inspectSpecIndexHealth(repo1, cfg1);
    const f1 = runDoctorAutoFix(repo1, runDoctorChecks);
    expect({ status: h1.status, unsafe: h1.unsafeSymlink, healthy: f1.healthy }).toEqual({ status: 'fail', unsafe: true, healthy: false });

    const outside = makeTempDir('sr-probe-outside-');
    const repo2 = makeTempDir('sr-probe-parent-escape-');
    saveConfig(outside, createDefaultConfig({ tools: ['universal'], language: 'en' }));
    fs.mkdirSync(path.join(outside, 'specrule', 'specs', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'specrule', 'specs', 'auth', 'spec.md'), '# auth\n## Requirements\n### Requirement: Token\n### Invariant: Reject expired\n', 'utf8');
    makeDirLink(path.join(outside, 'specrule'), path.join(repo2, 'specrule'));
    const f2 = runDoctorAutoFix(repo2, runDoctorChecks);
    expect({ escapedWrite: fs.existsSync(path.join(outside, 'specrule', 'spec-index.json')), healthy: f2.healthy }).toEqual({ escapedWrite: false, healthy: false });

    const repo3 = makeTempDir('sr-probe-cap-link-');
    initWorkspace(repo3, { tools: ['universal'] });
    const extCap = makeTempDir('sr-probe-ext-cap-');
    fs.writeFileSync(path.join(extCap, 'spec.md'), '# auth\n## Requirements\n### Requirement: Auth\n### Invariant: Keep baseline\n', 'utf8');
    fs.mkdirSync(path.join(repo3, 'specrule', 'specs'), { recursive: true });
    makeDirLink(extCap, path.join(repo3, 'specrule', 'specs', 'auth'));
    writeSpecIndex(repo3, 'auth', ['Keep baseline'], [{ file: 'tests/auth.test.ts', baselineTestCount: 4, counterVersion: 2 }]);
    const f3 = runDoctorAutoFix(repo3, runDoctorChecks);
    const afterIdx = JSON.parse(fs.readFileSync(path.join(repo3, 'specrule', 'spec-index.json'), 'utf8'));
    expect({ healthy: f3.healthy, kept: afterIdx.capabilities.auth?.contractTests?.length ?? 0 }).toEqual({ healthy: false, kept: 1 });
  });

  it('[S1][S2] detects and repairs wiped .claude/settings.json hook entries and cleans stale guardMode:off PreToolUse hook', () => {
    const repo = makeTempDir('sr-probe-claude-hooks-');
    const cfg = initWorkspace(repo, { tools: ['claude'] });
    const settingsPath = path.join(repo, '.claude', 'settings.json');
    fs.writeFileSync(settingsPath, '{}\n', 'utf8');
    const beforeClaude = runDoctorChecks(repo).find((c) => c.name === 'Adapter: Claude Code');
    expect(beforeClaude?.status).toBe('warn');

    runDoctorAutoFix(repo, runDoctorChecks);
    const repaired = fs.readFileSync(settingsPath, 'utf8');
    expect(repaired.includes('specrule-session-start.mjs') && repaired.includes('specrule-pre-tool-guard.mjs')).toBe(true);

    saveConfig(repo, createDefaultConfig({ ...cfg, workflow: { ...cfg.workflow, guardMode: 'off' } }));
    runDoctorAutoFix(repo, runDoctorChecks);
    const offSettings = fs.readFileSync(settingsPath, 'utf8');
    expect({
      guardExists: fs.existsSync(path.join(repo, '.claude', 'hooks', 'specrule-pre-tool-guard.mjs')),
      hasPreTool: offSettings.includes('specrule-pre-tool-guard.mjs')
    }).toEqual({ guardExists: false, hasPreTool: false });
  });

  it('[S2][Invariant] deduplicates case/dot-slash contractTests without baseline shrink and retains deleted contract baseline', () => {
    const repo = makeTempDir('sr-probe-contracts-');
    initWorkspace(repo, { tools: ['universal'] });
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'billing'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'specrule', 'specs', 'billing', 'spec.md'), '# billing\n<!-- specrule-contracts: tests/billing.test.ts -->\n## Requirements\n### Requirement: Charge\n### Invariant: Charge once\n', 'utf8');
    const kw = 'i' + 't';
    fs.writeFileSync(path.join(repo, 'tests', 'billing.test.ts'), `${kw}('a', () => {});\n${kw}('b', () => {});\n`, 'utf8');
    const variant = process.platform === 'win32' || process.platform === 'darwin' ? './Tests/Billing.test.ts' : './tests/billing.test.ts';
    writeSpecIndex(repo, 'billing', ['outdated-inv'], [
      { file: variant, baselineTestCount: 5, counterVersion: 2 },
      { file: 'tests/deleted-legacy.test.ts', baselineTestCount: 4, counterVersion: 2 }
    ]);

    runDoctorAutoFix(repo, runDoctorChecks);
    const rebuilt = JSON.parse(fs.readFileSync(path.join(repo, 'specrule', 'spec-index.json'), 'utf8'));
    const contracts: Array<{ file: string; baselineTestCount: number }> = rebuilt.capabilities.billing?.contractTests ?? [];
    const billingEntries = contracts.filter((c) => c.file.toLowerCase().endsWith('billing.test.ts'));
    const deletedEntry = contracts.find((c) => c.file === 'tests/deleted-legacy.test.ts');
    expect({ count: billingEntries.length, baseline: billingEntries[0]?.baselineTestCount }).toEqual({ count: 1, baseline: 5 });
    expect(deletedEntry?.baselineTestCount).toBe(4);
  });

  it('[S2][S3] keeps unknown tool IDs idempotently and avoids non-idempotent rewrite loop under --local without .git', () => {
    const mixRepo = makeTempDir('sr-probe-unknown-tool-');
    initWorkspace(mixRepo, { tools: ['universal', 'unknown-tool'] });
    fs.writeFileSync(path.join(mixRepo, '.agents', 'skills', 'specrule-tdd', 'SKILL.md'), 'tampered\n', 'utf8');
    const mix1 = runDoctorAutoFix(mixRepo, runDoctorChecks);
    const mix2 = runDoctorAutoFix(mixRepo, runDoctorChecks);
    expect(fs.readFileSync(path.join(mixRepo, 'specrule', 'config.yaml'), 'utf8')).toContain('unknown-tool');
    expect({ first: mix1.applied.length, second: mix2.applied.length }).toEqual({ first: 1, second: 0 });

    const localNoGit = makeTempDir('sr-probe-local-nogit-');
    initWorkspace(localNoGit, { tools: ['universal'], workflow: { ...createDefaultConfig().workflow, localOnly: true } });
    runDoctorAutoFix(localNoGit, runDoctorChecks);
    const localRun2 = runDoctorAutoFix(localNoGit, runDoctorChecks);
    expect(localRun2.applied).toHaveLength(0);
  });
});
