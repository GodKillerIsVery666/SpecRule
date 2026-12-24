import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(process.cwd());
const binPath = path.join(repoRoot, 'bin', 'specrule.js');
const tempDirs: string[] = [];

function createGitRepo(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), '# test repo\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function runCli(cwd: string, args: string[]) {
  return spawnSync(process.execPath, [binPath, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 60_000
  });
}

function parseJsonStdout<T>(res: ReturnType<typeof runCli>, context: string): T {
  const raw = (res.stdout ?? '').trim();
  expect(raw, `${context}: expected JSON stdout (stderr: ${res.stderr})`).toMatch(/^\{/);
  return JSON.parse(raw) as T;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('v0.10.4 specrule doctor --fix safe whitelisted auto-repair', () => {
  it('[S1] diagnoses drifted adapter skills, drifted Claude hook, and missing/corrupt spec-index.json in read-only dry-run mode by default', () => {
    const dir = createGitRepo('sr-docfix-s1-');
    expect(runCli(dir, ['init', '--tools', 'claude,universal', '--yes']).status).toBe(0);

    // Add a living spec and corrupt spec-index.json
    const specDir = path.join(dir, 'specrule', 'specs', 'auth');
    fs.mkdirSync(specDir, { recursive: true });
    fs.writeFileSync(
      path.join(specDir, 'spec.md'),
      '# Spec: auth\n\n## Requirements\n\n### Requirement: Token expiry\nMust reject expired tokens.\n\n#### Scenario [S1]: Reject expired\n- **WHEN** expired\n- **THEN** reject\n\n### Invariant:\n- Expired tokens MUST never authenticate.\n',
      'utf8'
    );
    const indexPath = path.join(dir, 'specrule', 'spec-index.json');
    fs.writeFileSync(indexPath, '{corrupt json', 'utf8');

    // Tamper 1 skill file and 1 managed Claude hook
    const skillPath = path.join(dir, '.claude', 'skills', 'specrule-tdd', 'SKILL.md');
    fs.writeFileSync(skillPath, '# tampered skill\n', 'utf8');
    const hookPath = path.join(dir, '.claude', 'hooks', 'specrule-pre-tool-guard.mjs');
    fs.writeFileSync(hookPath, '// tampered hook\n', 'utf8');

    const res = runCli(dir, ['doctor', '--json']);
    const data = parseJsonStdout<{
      healthy: boolean;
      checks: Array<{ name: string; status: string; detail: string }>;
    }>(res, 'S1 doctor --json');

    const claudeCheck = data.checks.find((c) => c.name.includes('Claude Code'));
    const indexCheck = data.checks.find((c) => c.name.includes('Spec Index'));
    expect(claudeCheck?.status).toBe('warn');
    expect(claudeCheck?.detail).toContain('specrule-pre-tool-guard.mjs');
    expect(indexCheck?.status).toBe('warn');

    // Default doctor MUST be strictly read-only (zero writes)
    expect(fs.readFileSync(skillPath, 'utf8')).toBe('# tampered skill\n');
    expect(fs.readFileSync(hookPath, 'utf8')).toBe('// tampered hook\n');
    expect(fs.readFileSync(indexPath, 'utf8')).toBe('{corrupt json');
  });

  it('[S2] auto-repairs drifted adapters/hooks and spec-index.json while preserving existing contractTests baselines, and is strictly idempotent', () => {
    const dir = createGitRepo('sr-docfix-s2-');
    expect(runCli(dir, ['init', '--tools', 'claude,universal', '--yes']).status).toBe(0);

    // Living spec with an existing contractTests baseline that MUST NOT shrink or vanish
    const specDir = path.join(dir, 'specrule', 'specs', 'ledger');
    fs.mkdirSync(specDir, { recursive: true });
    fs.writeFileSync(
      path.join(specDir, 'spec.md'),
      '# Spec: ledger\n\n## Requirements\n\n### Requirement: Atomic balance\nBalance never goes negative.\n\n#### Scenario [S1]: Reject overdraw\n- **WHEN** overdraw\n- **THEN** throw\n\n### Invariant:\n- Balance MUST stay >= 0 at all times.\n',
      'utf8'
    );
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'tests', 'ledger.test.ts'),
      "import { it, expect } from 'vitest';\nit('[S1] a', () => expect(1).toBe(1));\nit('[S2] b', () => expect(2).toBe(2));\n",
      'utf8'
    );
    const indexPath = path.join(dir, 'specrule', 'spec-index.json');
    fs.writeFileSync(
      indexPath,
      JSON.stringify(
        {
          version: 1,
          updatedAt: '2026-01-01T00:00:00.000Z',
          capabilities: {
            ledger: {
              capability: 'ledger',
              specPath: 'specrule/specs/ledger/spec.md',
              paths: ['src/ledger.ts'],
              dirPrefixes: ['src/'],
              aliases: [],
              invariants: ['Outdated invariant text'],
              keywords: ['old'],
              contractTests: [
                { file: 'tests/ledger.test.ts', baselineTestCount: 5, counterVersion: 2 }
              ],
              recentDecisions: [
                { changeId: 'init-ledger', summary: 'Initial baseline', updatedAt: '2026-01-01T00:00:00.000Z' }
              ],
              updatedAt: '2026-01-01T00:00:00.000Z'
            },
            ghost: {
              capability: 'ghost',
              specPath: 'specrule/specs/ghost/spec.md',
              paths: [],
              dirPrefixes: [],
              aliases: [],
              invariants: ['Deleted cap'],
              keywords: [],
              contractTests: [],
              recentDecisions: [],
              updatedAt: '2026-01-01T00:00:00.000Z'
            }
          }
        },
        null,
        2
      ),
      'utf8'
    );

    // Drift adapter skill + hook
    const skillPath = path.join(dir, '.claude', 'skills', 'specrule-tdd', 'SKILL.md');
    fs.writeFileSync(skillPath, '# stale\n', 'utf8');
    const hookPath = path.join(dir, '.claude', 'hooks', 'specrule-pre-tool-guard.mjs');
    fs.writeFileSync(hookPath, '// stale\n', 'utf8');

    // First --fix repairs both allowlisted categories cleanly
    const fix1 = runCli(dir, ['doctor', '--fix', '--json']);
    expect(fix1.status, fix1.stderr || fix1.stdout).toBe(0);
    const out1 = parseJsonStdout<{
      healthy: boolean;
      fixed: boolean;
      applied: Array<{ id: string; before: string; after: string; files: string[] }>;
      checks: Array<{ name: string; status: string }>;
    }>(fix1, 'S2 first doctor --fix');
    expect(out1.healthy).toBe(true);
    expect(out1.fixed).toBe(true);
    expect(out1.applied.map((a) => a.id).sort()).toEqual(['adapters-and-hooks', 'spec-index']);
    expect(out1.checks.every((c) => c.status === 'ok')).toBe(true);

    // Existing contractTests baseline (5) & recentDecisions MUST be preserved (never lowered to 2 or dropped!)
    const rebuiltIndex = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as {
      capabilities: Record<
        string,
        {
          invariants: string[];
          contractTests: Array<{ file: string; baselineTestCount: number }>;
          recentDecisions: Array<{ changeId: string }>;
        }
      >;
    };
    expect(rebuiltIndex.capabilities.ghost).toBeUndefined();
    expect(rebuiltIndex.capabilities.ledger.invariants[0]).toContain('Balance MUST stay >= 0');
    expect(rebuiltIndex.capabilities.ledger.contractTests).toEqual([
      expect.objectContaining({ file: 'tests/ledger.test.ts', baselineTestCount: 5 })
    ]);
    expect(rebuiltIndex.capabilities.ledger.recentDecisions[0]?.changeId).toBe('init-ledger');

    // Second --fix MUST be strictly idempotent (zero writes, applied: [])
    const mtimeBefore = fs.statSync(indexPath).mtimeMs;
    const fix2 = runCli(dir, ['doctor', '--fix', '--json']);
    expect(fix2.status).toBe(0);
    const out2 = parseJsonStdout<{ healthy: boolean; fixed: boolean; applied: unknown[] }>(
      fix2,
      'S2 second doctor --fix'
    );
    expect(out2.healthy).toBe(true);
    expect(out2.fixed).toBe(false);
    expect(out2.applied).toEqual([]);
    expect(fs.statSync(indexPath).mtimeMs).toBe(mtimeBefore);
  });

  it('[S3] preserves --local stealth invariant (zero .gitignore or Git-tracked writes) and fails closed if config.yaml is tracked under localOnly', () => {
    const dir = createGitRepo('sr-docfix-s3-');
    const gitignoreContent = 'node_modules/\n# user-owned\n';
    const agentsContent = '# Team AGENTS.md (tracked)\n';
    fs.writeFileSync(path.join(dir, '.gitignore'), gitignoreContent, 'utf8');
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), agentsContent, 'utf8');
    execFileSync('git', ['add', '.gitignore', 'AGENTS.md'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'add tracked team files'], { cwd: dir, stdio: 'ignore' });

    expect(runCli(dir, ['init', '--tools', 'claude,universal', '--local', '--yes']).status).toBe(0);

    // Break .git/info/exclude and tamper an untracked local skill
    const excludePath = path.join(dir, '.git', 'info', 'exclude');
    fs.writeFileSync(excludePath, '# cleared\n', 'utf8');
    const localSkill = path.join(dir, '.claude', 'skills', 'specrule-tdd', 'SKILL.md');
    fs.writeFileSync(localSkill, '# drifted\n', 'utf8');

    const fixRes = runCli(dir, ['doctor', '--fix', '--json']);
    expect(fixRes.status, fixRes.stderr || fixRes.stdout).toBe(0);
    const fixOut = parseJsonStdout<{ healthy: boolean; fixed: boolean }>(
      fixRes,
      'S3 local doctor --fix'
    );
    expect(fixOut.healthy).toBe(true);
    expect(fixOut.fixed).toBe(true);

    // Tracked files MUST be byte-identical and git status MUST remain completely clean
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toBe(gitignoreContent);
    expect(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8')).toBe(agentsContent);
    const gitStatus = execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }).trim();
    expect(gitStatus).toBe('');

    // Fail-closed negative check: if specrule/config.yaml is force-tracked while localOnly: true, doctor --fix MUST refuse
    execFileSync('git', ['add', '-f', 'specrule/config.yaml'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'accidentally track config'], { cwd: dir, stdio: 'ignore' });
    fs.writeFileSync(localSkill, '# drifted again\n', 'utf8');
    const blocked = runCli(dir, ['doctor', '--fix', '--json']);
    expect(blocked.status).not.toBe(0);
    expect(fs.readFileSync(localSkill, 'utf8')).toBe('# drifted again\n');
  });

  it('[S4] never mutates blacklisted paths (competing docs/plans, stale active changes, src/) and keeps non-zero exit when manual failures remain', () => {
    const dir = createGitRepo('sr-docfix-s4-');
    expect(runCli(dir, ['init', '--tools', 'universal', '--yes']).status).toBe(0);

    // Competing plan dir under explicit guardMode: block -> fail, MUST NOT be deleted by --fix
    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    const cfgRaw = fs.readFileSync(cfgPath, 'utf8');
    fs.writeFileSync(
      cfgPath,
      cfgRaw.replace(/^(\s*)guardMode:\s*\S+/m, '$1guardMode: block'),
      'utf8'
    );
    const roguePath = path.join(dir, 'docs', 'plans', 'rogue.md');
    fs.mkdirSync(path.dirname(roguePath), { recursive: true });
    fs.writeFileSync(roguePath, '# do not auto-delete\n', 'utf8');

    // Business source file -> MUST NOT be touched
    const srcPath = path.join(dir, 'src', 'app.ts');
    fs.mkdirSync(path.dirname(srcPath), { recursive: true });
    fs.writeFileSync(srcPath, 'export const x = 1;\n', 'utf8');

    // Stale active change (40 days old) -> advisory warn ONLY, MUST NOT be deleted or abandoned
    expect(runCli(dir, ['new', 'old-stale-chg', '--mode', 'quick']).status).toBe(0);
    const staleMetaPath = path.join(dir, 'specrule', 'changes', 'old-stale-chg', '.specrule.yaml');
    const oldDate = new Date(Date.now() - 40 * 86_400_000).toISOString();
    const updatedMeta = fs
      .readFileSync(staleMetaPath, 'utf8')
      .replace(/updatedAt:.*$/m, `updatedAt: ${oldDate}`)
      .replace(/createdAt:.*$/m, `createdAt: ${oldDate}`);
    fs.writeFileSync(staleMetaPath, updatedMeta, 'utf8');

    const fixRes = runCli(dir, ['doctor', '--fix', '--json']);
    expect(fixRes.status).not.toBe(0);
    const out = parseJsonStdout<{
      healthy: boolean;
      skippedManual: Array<{ name: string; reason: string }>;
      checks: Array<{ name: string; status: string; detail: string }>;
    }>(fixRes, 'S4 doctor --fix with manual failures');
    expect(out.healthy).toBe(false);
    expect(fs.existsSync(roguePath)).toBe(true);
    expect(fs.readFileSync(srcPath, 'utf8')).toBe('export const x = 1;\n');
    expect(fs.existsSync(staleMetaPath)).toBe(true);
    expect(out.checks.some((c) => c.name.includes('Stale active changes') && c.status === 'warn')).toBe(true);
    expect(out.skippedManual.some((s) => s.name.includes('Single Source of Truth'))).toBe(true);
  });

  it('[S5] fails closed with zero writes on uninitialized or corrupt config.yaml and locks v0.10.4 metadata', () => {
    // 1. Uninitialized directory
    const emptyDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-docfix-empty-')));
    tempDirs.push(emptyDir);
    const uninit = runCli(emptyDir, ['doctor', '--fix', '--json']);
    expect(uninit.status).not.toBe(0);
    expect(fs.existsSync(path.join(emptyDir, 'specrule'))).toBe(false);

    // 2. Corrupt YAML config
    const badDir = createGitRepo('sr-docfix-badcfg-');
    fs.mkdirSync(path.join(badDir, 'specrule'), { recursive: true });
    const badYaml = 'version: [broken\n';
    fs.writeFileSync(path.join(badDir, 'specrule', 'config.yaml'), badYaml, 'utf8');
    const badRes = runCli(badDir, ['doctor', '--fix', '--json']);
    expect(badRes.status).not.toBe(0);
    expect(fs.readFileSync(path.join(badDir, 'specrule', 'config.yaml'), 'utf8')).toBe(badYaml);

    // 3. v0.10.4 version metadata & CHANGELOG lock
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version: string;
    };
    const plugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const market = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'marketplace.json'), 'utf8')
    ) as { metadata: { version: string }; plugins: Array<{ version: string }> };

    expect(pkg.version).toMatch(/^0\.(?:10\.(?:[4-9]|\d{2,})|(?:1[1-9]|[2-9]\d)\.\d+)$/);
    expect(plugin.version).toBe(pkg.version);
    expect(market.metadata.version).toBe(pkg.version);
    expect(market.plugins[0]?.version).toBe(pkg.version);

    const changelog = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain('## [0.10.4]');
  });
});
