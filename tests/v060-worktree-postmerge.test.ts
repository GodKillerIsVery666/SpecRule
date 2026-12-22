import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { getPackageRoot } from '../src/core/paths.js';
import { buildReviewBrief, computeReviewPlan } from '../src/core/review-planner.js';
import { updateSpecIndex } from '../src/core/spec-index.js';
import { computeDiffToTestAudit } from '../src/core/traceability.js';
import { readChangeMetadata } from '../src/core/validator.js';
import { copyCachedSpecRuleInit, fastCommitAll, fastInitGit } from './helpers/fast-git.js';

const tmpDirs: string[] = [];
const pkgRoot = getPackageRoot();
const cliBin = path.join(pkgRoot, 'bin', 'specrule.js');

function runBin(
  args: string[],
  cwd: string
): Promise<{ status: number; stdout: string; stderr: string; combined: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cliBin, ...args], {
    cwd,
    env: { ...process.env, NO_COLOR: '1' }
  });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr?.on('data', (chunk) => { stderr += String(chunk); });
    child.on('close', (code) => {
      resolve({ status: code ?? 1, stdout, stderr, combined: `${stdout}\n${stderr}` });
    });
  });
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
}

function initGitRepo(files: Record<string, string> = { 'README.md': '# demo\n' }): string {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-postmerge-'));
  tmpDirs.push(parent);
  const repo = path.join(parent, 'repo');
  fastInitGit(repo);
  writeFiles(repo, files);
  fastCommitAll(repo, 'init');
  return repo;
}

afterAll(() => {
  for (const dir of tmpDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup on Windows
    }
  }
});

describe.concurrent('v0.6.0 post-merge worktree review baseline & stale slice pruning', () => {
  it('[M1] retains STRICT review tier and production diff after merging high-risk src/auth/ worktree with --clean', async () => {
    const repo = initGitRepo({ 'src/app.ts': 'export const app = 1;\n' });
    copyCachedSpecRuleInit(repo, ['init', '--yes', '--tools', 'claude'], { withGit: false });
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init specrule'], { cwd: repo, stdio: 'ignore' });

    expect(
      (await runBin(['new', 'auth-wt', '--mode', 'full', '--no-tasks', '-c', 'auth', '--touch', 'src/auth/**,tests/**'], repo))
        .status
    ).toBe(0);
    const created = JSON.parse((await runBin(['worktree', 'create', 'auth-wt', '--json'], repo)).stdout) as {
      worktreePath: string;
    };

    writeFiles(created.worktreePath, {
      'src/auth/jwt.ts': [
        'export function verifyToken(token: string): boolean {',
        '  if (!token) throw new Error("UNAUTHORIZED");',
        '  return token.startsWith("v1.");',
        '}'
      ].join('\n') + '\n',
      'tests/jwt.test.ts': [
        'import { it, expect } from "vitest";',
        'it("[S1] validates token", () => { expect(true).toBe(true); });'
      ].join('\n') + '\n'
    });
    execFileSync('git', ['add', '-A'], { cwd: created.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat(auth): add jwt verifier'], {
      cwd: created.worktreePath,
      stdio: 'ignore'
    });

    const mergeRes = await runBin(['worktree', 'merge', 'auth-wt', '--clean', '--json'], repo);
    expect(mergeRes.status).toBe(0);

    // Primary branch working tree has zero uncommitted src/ diffs now
    const plan = computeReviewPlan(repo, 'auth-wt');
    expect(plan.computedTier).toBe('strict');
    expect(plan.productionFiles).toContain('src/auth/jwt.ts');
    expect(plan.changedProductionLines).toBeGreaterThan(0);

    const brief = buildReviewBrief(repo, 'auth-wt');
    expect(brief.text).toContain('Tier: STRICT');
    expect(brief.text).toContain('src/auth/jwt.ts');
  });

  it('[M2] aggregates multiple merged slices accurately while isolating unrelated main-branch commits and binding spec-index + diff-to-test', async () => {
    const repo = initGitRepo({ 'src/core.ts': 'export const v = 1;\n' });
    copyCachedSpecRuleInit(repo, ['init', '--yes', '--tools', 'claude'], { withGit: false });
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init specrule'], { cwd: repo, stdio: 'ignore' });

    expect((await runBin(['new', 'multi-slice', '--mode', 'full', '--no-tasks', '-c', 'modules'], repo)).status).toBe(0);

    // Slice A
    const sa = JSON.parse(
      (await runBin(
        ['worktree', 'create', 'multi-slice', '--slice', 'a', '--touch', 'src/mod-a/**,tests/a.test.ts', '--json'],
        repo
      )).stdout
    ) as { worktreePath: string };
    writeFiles(sa.worktreePath, {
      'src/mod-a/a.ts': 'export function calcA(x: number): number { if (x < 0) throw new Error("neg"); return x + 1; }\n',
      'tests/a.test.ts': 'import { it, expect } from "vitest";\nimport { calcA } from "../src/mod-a/a.js";\nit("[S1] calcA", () => { expect(calcA(1)).toBe(2); expect(() => calcA(-1)).toThrow(); });\n'
    });
    execFileSync('git', ['add', '-A'], { cwd: sa.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat(a): add mod-a'], { cwd: sa.worktreePath, stdio: 'ignore' });
    expect((await runBin(['worktree', 'merge', 'multi-slice', '--slice', 'a', '--clean'], repo)).status).toBe(0);

    // Unrelated high-risk commit directly on main between slices (MUST NOT bleed into multi-slice!)
    writeFiles(repo, {
      'src/auth/unrelated.ts': 'export function unrelatedAuth(): boolean { return true; }\n'
    });
    execFileSync('git', ['add', 'src/auth/unrelated.ts'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'chore: unrelated auth commit by teammate'], { cwd: repo, stdio: 'ignore' });

    // Slice B
    const sb = JSON.parse(
      (await runBin(
        ['worktree', 'create', 'multi-slice', '--slice', 'b', '--touch', 'src/mod-b/**,tests/b.test.ts', '--json'],
        repo
      )).stdout
    ) as { worktreePath: string };
    writeFiles(sb.worktreePath, {
      'src/mod-b/b.ts': 'export function calcB(x: number): number { return x * 2; }\n',
      'tests/b.test.ts': 'import { it, expect } from "vitest";\nimport { calcB } from "../src/mod-b/b.js";\nit("[S2] calcB", () => { expect(calcB(3)).toBe(6); });\n'
    });
    execFileSync('git', ['add', '-A'], { cwd: sb.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat(b): add mod-b'], { cwd: sb.worktreePath, stdio: 'ignore' });
    expect((await runBin(['worktree', 'merge', 'multi-slice', '--slice', 'b', '--clean'], repo)).status).toBe(0);

    // Verify review plan captures BOTH slices and EXCLUDES unrelated src/auth/unrelated.ts
    const plan = computeReviewPlan(repo, 'multi-slice');
    expect(plan.productionFiles).toContain('src/mod-a/a.ts');
    expect(plan.productionFiles).toContain('src/mod-b/b.ts');
    expect(plan.productionFiles).not.toContain('src/auth/unrelated.ts');
    expect(plan.computedTier).not.toBe('strict');

    // Verify Diff-to-Test captures both merged prod exports & test cases
    const meta = readChangeMetadata(path.join(repo, 'specrule', 'changes', 'multi-slice'), 'multi-slice');
    const diffAudit = computeDiffToTestAudit(repo, meta.mergedCommits);
    expect(diffAudit.changedProdFiles).toContain('src/mod-a/a.ts');
    expect(diffAudit.changedProdFiles).toContain('src/mod-b/b.ts');
    expect(diffAudit.changedProdFiles).not.toContain('src/auth/unrelated.ts');
    expect(diffAudit.addedTestCases).toBeGreaterThanOrEqual(2);

    // Verify updateSpecIndex binds merged paths & contractTests
    writeFiles(repo, {
      'specrule/specs/modules/spec.md': '# Modules\n## Requirements\n### Requirement: Calc\n### Invariant: Keep calc pure\n'
    });
    const idx = updateSpecIndex(repo, {
      changeId: 'multi-slice',
      capabilities: ['modules'],
      summary: 'multi-slice test',
      mergedCommits: meta.mergedCommits
    });
    expect(idx.capabilities['modules']?.paths).toContain('src/mod-a/a.ts');
    expect(idx.capabilities['modules']?.paths).toContain('src/mod-b/b.ts');
    expect(idx.capabilities['modules']?.paths).not.toContain('src/auth/unrelated.ts');
    expect(idx.capabilities['modules']?.contractTests?.map((c) => c.file)).toContain('tests/a.test.ts');
    expect(idx.capabilities['modules']?.contractTests?.map((c) => c.file)).toContain('tests/b.test.ts');
  });

  it('[M3] prunes stale worktreeSlices entries on sequential multi-slice merges even when slice2 branch contains old .specrule.yaml', async () => {
    const repo = initGitRepo({ 'README.md': '# demo\n' });
    copyCachedSpecRuleInit(repo, ['init', '--yes', '--tools', 'claude'], { withGit: false });
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init specrule'], { cwd: repo, stdio: 'ignore' });

    expect((await runBin(['new', 'seq-slices', '--mode', 'full', '--no-tasks', '-c', 'core'], repo)).status).toBe(0);
    const s1 = JSON.parse(
      (await runBin(['worktree', 'create', 'seq-slices', '--slice', 's1', '--touch', 'src/s1/**', '--json'], repo)).stdout
    ) as { worktreePath: string };

    // Commit .specrule.yaml (with worktreeSlices.s1) onto main BEFORE creating slice s2 — exact sense-w-specrule repro!
    execFileSync('git', ['add', 'specrule/changes/seq-slices'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'track slice s1 state'], { cwd: repo, stdio: 'ignore' });

    const s2 = JSON.parse(
      (await runBin(['worktree', 'create', 'seq-slices', '--slice', 's2', '--touch', 'src/s2/**', '--json'], repo)).stdout
    ) as { worktreePath: string };

    writeFiles(s1.worktreePath, { 'src/s1/one.ts': 'export const one = 1;\n' });
    execFileSync('git', ['add', '-A'], { cwd: s1.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat s1'], { cwd: s1.worktreePath, stdio: 'ignore' });
    expect((await runBin(['worktree', 'merge', 'seq-slices', '--slice', 's1', '--clean'], repo)).status).toBe(0);

    writeFiles(s2.worktreePath, { 'src/s2/two.ts': 'export const two = 2;\n' });
    execFileSync('git', ['add', '-A'], { cwd: s2.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat s2'], { cwd: s2.worktreePath, stdio: 'ignore' });
    expect((await runBin(['worktree', 'merge', 'seq-slices', '--slice', 's2', '--clean'], repo)).status).toBe(0);

    const meta = readChangeMetadata(path.join(repo, 'specrule', 'changes', 'seq-slices'), 'seq-slices');
    expect(meta.worktreeSlices).toBeUndefined();
    expect(meta.mergedCommits?.length).toBe(2);
  });

  it('[M4] safely ignores malformed or nonexistent mergedCommits SHAs and documents anti-overhead worktree guidance in skill', async () => {
    const repo = initGitRepo({ 'src/ok.ts': 'export const ok = 1;\n' });
    copyCachedSpecRuleInit(repo, ['init', '--yes', '--tools', 'claude'], { withGit: false });
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init specrule'], { cwd: repo, stdio: 'ignore' });

    expect((await runBin(['new', 'bad-meta', '--mode', 'full', '--no-tasks', '-c', 'core'], repo)).status).toBe(0);
    const metaPath = path.join(repo, 'specrule', 'changes', 'bad-meta', '.specrule.yaml');
    fs.appendFileSync(
      metaPath,
      [
        'mergedCommits:',
        '  - baseSha: "--inject-flag"',
        '    mergeSha: "deadbeef1234"',
        '  - baseSha: "0000000000000000000000000000000000000000"',
        '    mergeSha: "1111111111111111111111111111111111111111"'
      ].join('\n') + '\n',
      'utf8'
    );

    const meta = readChangeMetadata(path.join(repo, 'specrule', 'changes', 'bad-meta'), 'bad-meta');
    // Malformed --inject-flag must be stripped at metadata normalization
    expect((meta.mergedCommits ?? []).every((m) => /^[0-9a-f]{7,40}$/i.test(m.baseSha))).toBe(true);
    // Nonexistent valid-hex commits must not crash review-planner or diff-to-test
    const plan = computeReviewPlan(repo, 'bad-meta');
    expect(plan.productionFiles).toEqual([]);
    const audit = computeDiffToTestAudit(repo, meta.mergedCommits);
    expect(audit.changedProdFiles).toEqual([]);

    const skillText = fs.readFileSync(path.join(pkgRoot, 'skills', 'specrule-worktree', 'SKILL.md'), 'utf8');
    expect(skillText).toMatch(/single-agent|small|overhead/i);
  });

  it('[M1] ignores rolled-back mergedCommits after git reset and preserves STRICT tier via shallow-clone files snapshot fallback', async () => {
    const repo = initGitRepo({ 'src/app.ts': 'export const app = 1;\n' });
    copyCachedSpecRuleInit(repo, ['init', '--yes', '--tools', 'claude'], { withGit: false });
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init specrule'], { cwd: repo, stdio: 'ignore' });

    expect((await runBin(['new', 'reset-test', '--mode', 'full', '--no-tasks', '-c', 'auth'], repo)).status).toBe(0);
    const wt = JSON.parse((await runBin(['worktree', 'create', 'reset-test', '--json'], repo)).stdout) as {
      worktreePath: string;
    };
    writeFiles(wt.worktreePath, { 'src/auth/login.ts': 'export const ok = true;\n' });
    execFileSync('git', ['add', '-A'], { cwd: wt.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat auth'], { cwd: wt.worktreePath, stdio: 'ignore' });
    expect((await runBin(['worktree', 'merge', 'reset-test', '--clean'], repo)).status).toBe(0);

    // Before reset: STRICT detected & files snapshot recorded
    const metaAfterMerge = readChangeMetadata(
      path.join(repo, 'specrule', 'changes', 'reset-test'),
      'reset-test'
    );
    expect(metaAfterMerge.mergedCommits?.[0]?.files).toContain('src/auth/login.ts');
    expect(computeReviewPlan(repo, 'reset-test').computedTier).toBe('strict');

    // Roll back merge commit via git reset --hard HEAD~1 -> non-ancestor commit must NOT be counted
    execFileSync('git', ['reset', '--hard', 'HEAD~1'], { cwd: repo, stdio: 'ignore' });
    expect(computeReviewPlan(repo, 'reset-test').productionFiles).not.toContain('src/auth/login.ts');

    // Shallow-clone fallback: missing git object WITH merge-time files snapshot still triggers STRICT
    const metaPath = path.join(repo, 'specrule', 'changes', 'reset-test', '.specrule.yaml');
    fs.writeFileSync(
      metaPath,
      [
        'id: reset-test',
        'title: Reset Test',
        'mode: full',
        'phase: propose',
        'createdAt: 2026-12-19T00:00:00.000Z',
        'updatedAt: 2026-12-19T00:00:00.000Z',
        'mergedCommits:',
        '  - baseSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        '    mergeSha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"',
        '    files:',
        '      - src/auth/shallow.ts'
      ].join('\n') + '\n',
      'utf8'
    );
    const shallowPlan = computeReviewPlan(repo, 'reset-test');
    expect(shallowPlan.computedTier).toBe('strict');
    expect(shallowPlan.productionFiles).toContain('src/auth/shallow.ts');
  });

  it('[M2] detects renamed test file shrinkage after worktree merge without false bypass', async () => {
    const repo = initGitRepo({
      'src/calc.ts': 'export const c = 1;\n',
      'tests/orig.test.ts': [
        'import { it, expect } from "vitest";',
        'it("t1", () => { expect(1).toBe(1); });',
        'it("t2", () => { expect(2).toBe(2); });',
        'it("t3", () => { expect(3).toBe(3); });'
      ].join('\n') + '\n'
    });
    copyCachedSpecRuleInit(repo, ['init', '--yes', '--tools', 'claude'], { withGit: false });
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init specrule'], { cwd: repo, stdio: 'ignore' });

    expect((await runBin(['new', 'rename-shrink', '--mode', 'full', '--no-tasks', '-c', 'calc'], repo)).status).toBe(0);
    const wt = JSON.parse((await runBin(['worktree', 'create', 'rename-shrink', '--json'], repo)).stdout) as {
      worktreePath: string;
    };
    execFileSync('git', ['mv', 'tests/orig.test.ts', 'tests/renamed.test.ts'], {
      cwd: wt.worktreePath,
      stdio: 'ignore'
    });
    writeFiles(wt.worktreePath, {
      'tests/renamed.test.ts': 'import { it, expect } from "vitest";\nit("t1", () => { expect(1).toBe(1); });\n'
    });
    execFileSync('git', ['add', '-A'], { cwd: wt.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'rename and shrink test'], { cwd: wt.worktreePath, stdio: 'ignore' });
    expect((await runBin(['worktree', 'merge', 'rename-shrink', '--clean'], repo)).status).toBe(0);

    const meta = readChangeMetadata(
      path.join(repo, 'specrule', 'changes', 'rename-shrink'),
      'rename-shrink'
    );
    const audit = computeDiffToTestAudit(repo, meta.mergedCommits);
    expect(audit.shrunkTestFiles.length).toBe(1);
    expect(audit.shrunkTestFiles[0]?.before).toBe(3);
    expect(audit.shrunkTestFiles[0]?.after).toBe(1);
  });
});
