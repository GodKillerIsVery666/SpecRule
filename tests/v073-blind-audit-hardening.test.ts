import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import YAML from 'yaml';
import { runFinishCommand } from '../src/commands/finish.js';
import { runVerifyCommand } from '../src/commands/verify.js';
import { createChange, recordChangeReview } from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { mergeDeltaSpec } from '../src/core/delta-merger.js';
import { parseDeltaSpec, parseLivingSpec } from '../src/core/spec-parser.js';
import { trustVerificationCommands } from '../src/core/trust.js';
import { verifyChange } from '../src/core/verifier.js';
import {
  createChangeWorktree,
  mergeChangeWorktree,
  removeChangeWorktree
} from '../src/core/worktree-manager.js';

const tmpDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function initGit(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'audit@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Audit'], { cwd: dir, stdio: 'ignore' });
}

function commitAll(dir: string, msg: string): void {
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', msg], { cwd: dir, stdio: 'ignore' });
}

function initRepo(prefix: string, testCommand = 'node --test', requireTdd = true): string {
  const repo = mkTmp(prefix);
  initGit(repo);
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'specrule', 'specs'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'specrule', 'changes'), { recursive: true });
  const cfg = createDefaultConfig({ language: 'en', defaultMode: 'full', tools: ['claude-code'] });
  cfg.verification.testCommand = testCommand;
  cfg.workflow.requireTdd = requireTdd;
  saveConfig(repo, cfg);
  return repo;
}

async function captureJson(fn: () => Promise<void>): Promise<{ exitCode: number; payload: any }> {
  const logs: string[] = [];
  const logSpy = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => logs.push(a.map(String).join(' ')));
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const prev = process.exitCode;
  process.exitCode = 0;
  try {
    await fn();
    return { exitCode: Number(process.exitCode ?? 0), payload: JSON.parse(logs.join('\n')) };
  } finally {
    logSpy.mockRestore();
    errSpy.mockRestore();
    warnSpy.mockRestore();
    process.exitCode = prev;
  }
}

afterEach(() => {
  process.exitCode = undefined;
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(`${dir}-worktrees`, { recursive: true, force: true }); } catch {}
  }
});

describe('v0.7.3 blind-audit regression suite (9 findings)', () => {
  it('P0-1 & P0-2 & P2-7: preserves distinct shared-header multi-line invariants, ### Invariants plural, + bullets, blank-separated lists, BOM, and ignores HTML comments & ### InvariantChecking', () => {
    // P0-1: multi-line invariants sharing header keyword included in detail body MUST NOT collide
    const base1 = `# Auth\n\n## Requirements\n\n### Requirement: Login\nLogin.\n\n### Invariant: Auth\n- Auth tokens must expire in 15 minutes\n`;
    const delta1 = `# Delta\n\n## ADDED Requirements\n\n### Requirement: Logout\nLogout.\n\n### Invariant: Auth\n- Auth passwords must use Argon2id\n`;
    const res1 = mergeDeltaSpec(base1, delta1, 'auth');
    expect(res1.errors).toEqual([]);
    expect(res1.mergedMarkdown).toContain('Auth tokens must expire in 15 minutes');
    expect(res1.mergedMarkdown).toContain('Auth passwords must use Argon2id');

    // P0-2: ### Invariants (plural) + blank lines + + bullets preserved; ### InvariantChecking NOT truncated!
    const base2 = `\uFEFF# Spec\n\n## Requirements\n\n### Requirement: R1\nBody\n\n### InvariantChecking\nImportant details.\n\n#### Scenario [S1]: ok\n- **WHEN** run\n- **THEN** ok\n\n### Invariants\n\n- Never lose customer data\n\n+ Always log audit events\n`;
    const parsed2 = parseLivingSpec(base2);
    expect(parsed2.requirements).toHaveLength(1);
    expect(parsed2.requirements[0]!.scenarios).toHaveLength(1);
    expect(parsed2.requirements[0]!.body).toContain('### InvariantChecking');
    expect(parsed2.invariants?.join('\n')).toContain('Never lose customer data');
    expect(parsed2.invariants?.join('\n')).toContain('Always log audit events');

    // P2-7: HTML comments inside RENAMED / Invariants MUST NOT leak fake invariants or bullets, and BOM on Delta works
    const deltaBom = `\uFEFF## RENAMED Requirements\n<!--\n### Invariant: Fake inside HTML comment\n- FROM: Ghost\n- TO: Ghost2\n-->\n- FROM: R1\n- TO: R1New\n\n## Invariants\n<!--\n- Fake bullet in comment\n-->\n- Real invariant rule\n`;
    const parsedDelta = parseDeltaSpec(deltaBom);
    expect(parsedDelta.renameErrors).toBeUndefined();
    expect(parsedDelta.renamed).toHaveLength(1);
    expect(parsedDelta.invariants?.join('\n')).not.toContain('Fake inside HTML comment');
    expect(parsedDelta.invariants?.join('\n')).not.toContain('Fake bullet in comment');
    expect(parsedDelta.invariants?.join('\n')).toContain('Real invariant rule');
  });

  it('P1-3: flags malformed trailing RENAMED lines after valid pairs and parses **FROM:**/**TO:** without stray stars', () => {
    const mixed = `## RENAMED Requirements\n- FROM: Req A\n- TO: Req A2\n- Req C -> Req C2\n- FROM:\n`;
    const parsed = parseDeltaSpec(mixed);
    expect(parsed.renamed).toHaveLength(1);
    expect(parsed.renameErrors?.length ?? 0).toBeGreaterThanOrEqual(2);

    const boldColon = parseDeltaSpec(`## RENAMED Requirements\n- **FROM:** Req A\n- **TO:** Req A2\n`);
    expect(boldColon.renameErrors).toBeUndefined();
    expect(boldColon.renamed).toEqual([{ from: 'Req A', to: 'Req A2', line: 2 }]);
  });

  it('P1-4: never misdiagnoses shell injection/bad flags/monorepo junction as external symlink, detects deep bin symlink, and escapes $/`/newlines in Fix', async () => {
    const outer = mkTmp('sr-p14-');
    const extNm = path.join(outer, 'ext-nm');
    fs.mkdirSync(path.join(extNm, 'vitest'), { recursive: true });
    fs.writeFileSync(path.join(extNm, 'vitest', 'package.json'), JSON.stringify({ name: 'vitest' }));
    fs.writeFileSync(path.join(extNm, 'vitest', 'vitest.mjs'), 'export {};\n');

    const repo = initRepo('sr-p14-repo-', 'npx vitest run');
    fs.writeFileSync(path.join(repo, 'tests', 'a.test.ts'), 'export {};\n');
    fs.symlinkSync(extNm, path.join(repo, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    commitAll(repo, 'init');
    trustVerificationCommands(repo, ['npx vitest run']);
    createChange(repo, { id: 'p14', mode: 'full', capability: 'core', noTasks: true, lang: 'en' });

    // 1. Shell injection MUST be cli_override_untrusted (NEVER external_node_modules_symlink)
    const inj = await captureJson(() =>
      runVerifyCommand('p14', { cwd: repo, red: true, test: 'npx vitest run tests/a.test.ts && echo PWNED', json: true })
    );
    expect(inj.exitCode).toBe(3);
    expect(inj.payload.error.reason).toBe('cli_override_untrusted');

    // 2. Illegal flag --config MUST be cli_override_untrusted
    const badFlag = await captureJson(() =>
      runVerifyCommand('p14', { cwd: repo, red: true, test: 'npx vitest run --config evil.mjs tests/a.test.ts', json: true })
    );
    expect(badFlag.exitCode).toBe(3);
    expect(badFlag.payload.error.reason).toBe('cli_override_untrusted');

    // 3. Shell metachars ($(), backticks, newlines) MUST be escaped/sanitized in Fix
    const meta = await captureJson(() =>
      runVerifyCommand('p14', { cwd: repo, red: true, test: 'npx vitest run -t "$(whoami) `id`"\necho BAD', json: true })
    );
    expect(meta.payload.error.fix).not.toContain('$(whoami)');
    expect(meta.payload.error.fix).not.toContain('`id`');
    expect(meta.payload.error.fix).not.toContain('\n');

    // 4. Deep symlink on node_modules/vitest/bin MUST be detected as external_node_modules_symlink
    const deepRepo = initRepo('sr-p14-deep-', 'npx vitest run');
    fs.writeFileSync(path.join(deepRepo, 'tests', 'a.test.ts'), 'export {};\n');
    fs.mkdirSync(path.join(deepRepo, 'node_modules', 'vitest'), { recursive: true });
    fs.writeFileSync(
      path.join(deepRepo, 'node_modules', 'vitest', 'package.json'),
      JSON.stringify({ name: 'vitest', bin: { vitest: 'bin/vitest.mjs' } })
    );
    const extBin = mkTmp('sr-p14-extbin-');
    fs.writeFileSync(path.join(extBin, 'vitest.mjs'), 'export {};\n');
    fs.symlinkSync(
      extBin,
      path.join(deepRepo, 'node_modules', 'vitest', 'bin'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );
    commitAll(deepRepo, 'init');
    trustVerificationCommands(deepRepo, ['npx vitest run']);
    createChange(deepRepo, { id: 'p14d', mode: 'full', capability: 'core', noTasks: true, lang: 'en' });
    const deepRes = await captureJson(() =>
      runVerifyCommand('p14d', { cwd: deepRepo, red: true, test: 'npx vitest run tests/a.test.ts', json: true })
    );
    expect(deepRes.exitCode).toBe(3);
    expect(deepRes.payload.error.reason).toBe('external_node_modules_symlink');
  });

  it('P1-5 & P1-6 & P2-9: finish avoids substring swallowing, dedups piped --notes, keeps overrideReason + red waiver, and blocks unapproved deferrals', async () => {
    const repo = initRepo('sr-p15-', 'node -e "process.exit(0)"', false);
    fs.writeFileSync(path.join(repo, 'src', 'app.ts'), 'export const v = 1;\n');
    fs.writeFileSync(path.join(repo, 'tests', 'a.test.ts'), 'it("[S1] ok", () => {});\n');
    commitAll(repo, 'init');
    trustVerificationCommands(repo, ['node -e "process.exit(0)"']);

    // Case 1: unapproved deferral MUST block finish with REVIEW_DEFER_APPROVAL_REQUIRED
    createChange(repo, { id: 'defer-chg', mode: 'full', capability: 'core', noTasks: true, lang: 'en' });
    fs.writeFileSync(path.join(repo, 'specrule/changes/defer-chg/proposal.md'), '# P\n\n## Why\nW\n\n## What Changes\n- C\n');
    fs.writeFileSync(
      path.join(repo, 'specrule/changes/defer-chg/specs/core/spec.md'),
      '# Delta\n\n## ADDED Requirements\n\n### Requirement: R\nMust work.\n\n#### Scenario [S1]: ok\n- WHEN x\n- THEN y\n'
    );
    await verifyChange(repo, 'defer-chg', { writeEvidence: true, writeMeta: true });
    recordChangeReview(repo, 'defer-chg', {
      stage1: 'pass', stage2: 'pass', tier: 'standard', reviewer: 'host',
      notes: 'Part Alpha | Part Beta',
      defer: ['follow-up cleanup']
    });
    const unapp = await captureJson(() => runFinishCommand('defer-chg', { cwd: repo, json: true }));
    expect(unapp.exitCode).toBe(1);
    expect(unapp.payload.error.code).toBe('REVIEW_DEFER_APPROVAL_REQUIRED');

    // Case 2: once approved, short --notes + piped --notes dedup properly AND preserve overrideReason
    recordChangeReview(repo, 'defer-chg', {
      stage1: 'pass', stage2: 'pass', tier: 'standard', reviewer: 'host',
      overrideTier: 'audited-override',
      notes: 'Verified authentication boundary | Part Beta',
      defer: ['follow-up cleanup'],
      deferApproved: true
    });
    const fin = await captureJson(() =>
      runFinishCommand('defer-chg', { cwd: repo, json: true, notes: 'Part Beta | auth | Part Gamma' })
    );
    expect(fin.exitCode).toBe(0);
    expect(fin.payload.finished).toBe(true);
    expect(fin.payload.reviewReused).toBe(true);
    expect(fin.payload.review.notes).toBe('Verified authentication boundary | Part Beta | auth | Part Gamma');
    expect(fin.payload.review.overrideReason).toBe('audited-override');
    expect(fin.payload.review.deferApproved).toBe(true);
  });

  it('P2-8: resolves relative meta.worktree against repoRoot regardless of process.cwd() and quotes spaced dirty files', () => {
    const repo = initRepo('sr-p28-');
    fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
    commitAll(repo, 'init');
    createChange(repo, { id: 'rel-wt', mode: 'full', capability: 'core', noTasks: true, lang: 'en' });
    const wt = createChangeWorktree(repo, 'rel-wt', { slice: 's1', touchGlobs: ['src/a.ts'] });
    fs.writeFileSync(path.join(wt.worktreePath, 'src', 'a.ts'), 'export const a = 2;\n');
    commitAll(wt.worktreePath, 'slice edit');

    // Spaced dirty file in primary worktree MUST be quoted in hint
    fs.writeFileSync(path.join(repo, 'my lock file.txt'), 'dirty\n');
    let errMsg = '';
    try {
      mergeChangeWorktree(repo, 'rel-wt', { slice: 's1', clean: true });
    } catch (e) {
      errMsg = e instanceof Error ? e.message : String(e);
    }
    expect(errMsg).toContain('"my lock file.txt"');
    fs.unlinkSync(path.join(repo, 'my lock file.txt'));

    // Rewrite slice record with relative path (relative to canonical repoRoot on macOS `/private/var`) and invoke removeChangeWorktree from a DIFFERENT cwd!
    const metaPath = path.join(repo, 'specrule/changes/rel-wt/.specrule.yaml');
    const meta = YAML.parse(fs.readFileSync(metaPath, 'utf8'));
    meta.worktreeSlices.s1.worktree = path.relative(fs.realpathSync.native(repo), wt.worktreePath);
    fs.writeFileSync(metaPath, YAML.stringify(meta));

    const res = removeChangeWorktree(repo, 'rel-wt', { slice: 's1', force: true });
    expect(res.removed).toBe(true);
    expect(res.branchDeleted).toBe(true);
    expect(fs.existsSync(wt.worktreePath)).toBe(false);
  });
});
