import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { archiveChange, createChange } from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { toProjectRelPath } from '../src/core/git-commits.js';
import { CHANGE_META_FILE, getChangeDir } from '../src/core/paths.js';
import { recordRedReceipt } from '../src/core/red-receipt.js';
import { buildReviewBrief, computeReviewPlan } from '../src/core/review-planner.js';
import {
  checkLivingContractIntegrity,
  getSpecIndexPath,
  loadSpecIndex,
  updateSpecIndex
} from '../src/core/spec-index.js';
import { computeDiffToTestAudit } from '../src/core/traceability.js';
import { readChangeMetadata } from '../src/core/validator.js';
import {
  createChangeWorktree,
  getChangeWorktreeStatus,
  mergeChangeWorktree,
  pruneDeadWorktreeSlices
} from '../src/core/worktree-manager.js';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  let dir = raw;
  try {
    dir = fs.realpathSync.native(raw);
  } catch {
    // Keep raw path
  }
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
}

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

interface MonorepoFixture {
  repoRoot: string;
  pkgRoot: string;
  otherRoot: string;
}

function setupMonorepoFixture(): MonorepoFixture {
  const parent = createTempDir('specrule-monorepo-v062-');
  const repoRoot = path.join(parent, 'mono-repo');
  const pkgRoot = path.join(repoRoot, 'packages', 'ledger');
  const otherRoot = path.join(repoRoot, 'packages', 'other');

  fs.mkdirSync(pkgRoot, { recursive: true });
  fs.mkdirSync(otherRoot, { recursive: true });

  git(repoRoot, ['init', '-b', 'main']);
  git(repoRoot, ['config', 'user.email', 'test@specrule.dev']);
  git(repoRoot, ['config', 'user.name', 'SpecRule Test']);

  writeFile(
    path.join(repoRoot, 'package.json'),
    JSON.stringify({ name: 'mono-root', private: true }, null, 2)
  );
  writeFile(
    path.join(pkgRoot, 'package.json'),
    JSON.stringify(
      {
        name: '@mono/ledger',
        type: 'module',
        scripts: { test: 'node --test' }
      },
      null,
      2
    )
  );
  writeFile(
    path.join(pkgRoot, 'src', 'settlement.mjs'),
    'export function settle(amount) { return amount; }\n'
  );
  writeFile(
    path.join(pkgRoot, 'tests', 'settlement.test.mjs'),
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { settle } from '../src/settlement.mjs';",
      '',
      "test('existing settlement test', () => {",
      '  assert.equal(settle(100), 100);',
      '});',
      ''
    ].join('\n')
  );
  writeFile(
    path.join(otherRoot, 'src', 'helper.mjs'),
    'export function ping() { return "pong"; }\n'
  );

  fs.mkdirSync(path.join(pkgRoot, 'specrule', 'specs'), { recursive: true });
  fs.mkdirSync(path.join(pkgRoot, 'specrule', 'changes'), { recursive: true });
  saveConfig(pkgRoot, createDefaultConfig({ tools: ['universal'], language: 'zh-CN' }));

  git(repoRoot, ['add', '-A']);
  git(repoRoot, ['commit', '-m', 'chore: initial monorepo fixture']);

  return { repoRoot, pkgRoot, otherRoot };
}

function removeDirWithGitWorktreeCleanup(dir: string): void {
  const mono = path.join(dir, 'mono-repo');
  if (fs.existsSync(mono)) {
    try {
      const list = git(mono, ['worktree', 'list', '--porcelain']);
      for (const line of list.split(/\r?\n/)) {
        if (line.startsWith('worktree ')) {
          const wtPath = line.slice('worktree '.length).trim();
          if (path.resolve(wtPath) !== path.resolve(mono)) {
            try {
              git(mono, ['worktree', 'remove', '--force', wtPath]);
            } catch {
              // ignore
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    removeDirWithGitWorktreeCleanup(dir);
  }
});

describe('v0.6.2 Monorepo subdirectory unified Git path normalization (M1-M5)', () => {
  it('[M1] merges sequential slices cleanly without intermediate commits and enforces out-of-bounds guards', () => {
    const { repoRoot, pkgRoot } = setupMonorepoFixture();
    const changeId = 'mono-dual-slice';
    createChange(pkgRoot, { id: changeId, mode: 'full', capability: 'ledger', lang: 'zh-CN' });
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'chore: scaffold change']);

    const s1 = createChangeWorktree(pkgRoot, changeId, {
      slice: 's1',
      touchGlobs: ['src/fee-engine.mjs', 'tests/fee-engine.test.mjs']
    });
    const s2 = createChangeWorktree(pkgRoot, changeId, {
      slice: 's2',
      touchGlobs: ['src/idempotency.mjs', 'tests/idempotency.test.mjs']
    });

    // Slice 1 edits inside its own touchGlobs + touches own change dir metadata (allowed)
    writeFile(
      path.join(s1.worktreePath, 'packages', 'ledger', 'src', 'fee-engine.mjs'),
      'export function calcFee(cents) { if (cents < 0) throw new RangeError("neg"); return Math.round(cents * 0.02); }\n'
    );
    writeFile(
      path.join(s1.worktreePath, 'packages', 'ledger', 'tests', 'fee-engine.test.mjs'),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { calcFee } from '../src/fee-engine.mjs';",
        "test('[S1] calculates fee', () => { assert.equal(calcFee(1000), 20); });",
        "test('[S2] rejects negative fee', () => { assert.throws(() => calcFee(-1), RangeError); });",
        ''
      ].join('\n')
    );
    git(s1.worktreePath, ['add', '-A']);
    git(s1.worktreePath, ['commit', '-m', 'feat(s1): fee engine']);

    // Slice 2 edits inside its own touchGlobs
    writeFile(
      path.join(s2.worktreePath, 'packages', 'ledger', 'src', 'idempotency.mjs'),
      'export function dedupeKey(k) { if (!k) throw new Error("empty"); return k.trim(); }\n'
    );
    writeFile(
      path.join(s2.worktreePath, 'packages', 'ledger', 'tests', 'idempotency.test.mjs'),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { dedupeKey } from '../src/idempotency.mjs';",
        "test('[S3] trims key', () => { assert.equal(dedupeKey(' k1 '), 'k1'); });",
        ''
      ].join('\n')
    );
    git(s2.worktreePath, ['add', '-A']);
    git(s2.worktreePath, ['commit', '-m', 'feat(s2): idempotency']);

    // Check status reports 0 out-of-bounds for both slices
    const st1 = getChangeWorktreeStatus(pkgRoot, changeId, { slice: 's1' });
    expect(st1.outOfBoundsFiles).toEqual([]);

    // Merge s1 -> modifies packages/ledger/specrule/changes/<id>/.specrule.yaml in primary worktree
    const m1 = mergeChangeWorktree(pkgRoot, changeId, { slice: 's1', clean: true });
    expect(m1.merged).toBe(true);
    expect(m1.cleaned).toBe(true);

    // Immediately merge s2 WITHOUT committing .specrule.yaml -> MUST succeed!
    const m2 = mergeChangeWorktree(pkgRoot, changeId, { slice: 's2', clean: true });
    expect(m2.merged).toBe(true);
    expect(m2.cleaned).toBe(true);

    // Negative boundary: out-of-bounds edit inside slice 3 (touching frozen settlement.mjs + sibling pkg) MUST be blocked
    const s3 = createChangeWorktree(pkgRoot, changeId, {
      slice: 's3',
      touchGlobs: ['src/only-this.mjs']
    });
    writeFile(
      path.join(s3.worktreePath, 'packages', 'ledger', 'src', 'settlement.mjs'),
      'export function settle(amount) { return amount + 1; }\n'
    );
    writeFile(
      path.join(s3.worktreePath, 'packages', 'other', 'src', 'helper.mjs'),
      'export function ping() { return "tampered"; }\n'
    );
    git(s3.worktreePath, ['add', '-A']);
    git(s3.worktreePath, ['commit', '-m', 'chore: out of bounds edit']);

    const st3 = getChangeWorktreeStatus(pkgRoot, changeId, { slice: 's3' });
    expect(st3.outOfBoundsFiles.length).toBe(2);
    expect(() => mergeChangeWorktree(pkgRoot, changeId, { slice: 's3', clean: true })).toThrow(
      /WORKTREE_WRITE_SET_CONFLICT/
    );
  });

  it('[M2] excludes subdir specrule & dist from review brief while keeping src/dist and auditing sibling-package strict risk', () => {
    const { repoRoot, pkgRoot, otherRoot } = setupMonorepoFixture();
    const changeId = 'mono-review-scope';
    createChange(pkgRoot, { id: changeId, mode: 'full', capability: 'ledger', lang: 'zh-CN' });
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'chore: scaffold review change']);

    // Legitimate src/dist/helper.mjs + build artifact dist/bundle.js + dirty .specrule.yaml
    writeFile(
      path.join(pkgRoot, 'src', 'dist', 'helper.mjs'),
      'export function distribute(a, b) { return a + b; }\n'
    );
    writeFile(path.join(pkgRoot, 'dist', 'bundle.js'), 'console.log("compiled");\n');
    // Touch tracked .specrule.yaml so it appears in git diff HEAD
    const metaPath = path.join(getChangeDir(pkgRoot, changeId), CHANGE_META_FILE);
    const meta = readChangeMetadata(getChangeDir(pkgRoot, changeId), changeId);
    meta.updatedAt = new Date(Date.now() + 1000).toISOString();
    writeFile(metaPath, YAML.stringify(meta, { indent: 2 }));

    // Stage them so they show up via git diff HEAD (repo-root paths!)
    git(repoRoot, ['add', 'packages/ledger/src/dist/helper.mjs', 'packages/ledger/dist/bundle.js']);

    const planLocal = computeReviewPlan(pkgRoot, changeId);
    expect(planLocal.productionFiles).toContain('src/dist/helper.mjs');
    expect(planLocal.productionFiles.some((f) => f.includes('.specrule.yaml'))).toBe(false);
    expect(planLocal.productionFiles.some((f) => f.includes('specrule/'))).toBe(false);
    expect(planLocal.productionFiles.some((f) => f.includes('dist/bundle.js'))).toBe(false);

    const briefLocal = buildReviewBrief(pkgRoot, changeId);
    expect(briefLocal.text).not.toContain('.specrule.yaml');
    expect(briefLocal.text).toContain('src/dist/helper.mjs');

    // Negative / cross-package risk boundary: editing a sibling package auth file MUST still trigger STRICT
    writeFile(
      path.join(otherRoot, 'src', 'auth.mjs'),
      'export function verifyToken(t) { return Boolean(t); }\n'
    );
    git(repoRoot, ['add', 'packages/other/src/auth.mjs']);

    const planWithSibling = computeReviewPlan(pkgRoot, changeId);
    expect(planWithSibling.productionFiles).toContain('packages/other/src/auth.mjs');
    expect(planWithSibling.computedTier).toBe('strict');
  });

  it('[M3] computes Diff-to-Test accurately for merged, uncommitted, renamed, and non-ASCII test files without false DELETED', () => {
    const { repoRoot, pkgRoot } = setupMonorepoFixture();
    const changeId = 'mono-trace-audit';
    createChange(pkgRoot, { id: changeId, mode: 'full', capability: 'ledger', lang: 'zh-CN' });
    writeFile(
      path.join(pkgRoot, 'tests', 'legacy.test.mjs'),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "test('case 1', () => { assert.equal(1, 1); });",
        "test('case 2', () => { assert.equal(2, 2); });",
        "test('case 3', () => { assert.equal(3, 3); });",
        ''
      ].join('\n')
    );
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'chore: add legacy test baseline']);

    // 1. Merge a slice adding a brand-new test file + prod file
    const s1 = createChangeWorktree(pkgRoot, changeId, {
      slice: 's1',
      touchGlobs: ['src/fee-engine.mjs', 'tests/fee-engine.test.mjs']
    });
    writeFile(
      path.join(s1.worktreePath, 'packages', 'ledger', 'src', 'fee-engine.mjs'),
      'export function computeFee(x) { if (x < 0) throw new RangeError("bad"); return x; }\n'
    );
    writeFile(
      path.join(s1.worktreePath, 'packages', 'ledger', 'tests', 'fee-engine.test.mjs'),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { computeFee } from '../src/fee-engine.mjs';",
        "test('[S1] computes fee', () => { assert.equal(computeFee(10), 10); });",
        "test('[S2] throws on negative', () => { assert.throws(() => computeFee(-1), RangeError); });",
        ''
      ].join('\n')
    );
    git(s1.worktreePath, ['add', '-A']);
    git(s1.worktreePath, ['commit', '-m', 'feat: add fee engine']);
    mergeChangeWorktree(pkgRoot, changeId, { slice: 's1', clean: true });

    // 2. Add a non-ASCII test file in working tree
    writeFile(
      path.join(pkgRoot, 'tests', '计费边界.test.mjs'),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "test('[S3] non-ascii path test', () => { assert.equal(2 + 2, 4); });",
        ''
      ].join('\n')
    );

    const meta = readChangeMetadata(getChangeDir(pkgRoot, changeId), changeId);
    const auditOk = computeDiffToTestAudit(pkgRoot, meta.mergedCommits);
    expect(auditOk.deletedTestFiles).toEqual([]);
    expect(auditOk.changedTestFiles).toContain('tests/fee-engine.test.mjs');
    expect(auditOk.changedTestFiles).toContain('tests/计费边界.test.mjs');
    expect(auditOk.addedTestCases).toBeGreaterThanOrEqual(3);
    expect(auditOk.shrunkTestFiles).toEqual([]);

    // 3. Negative boundary: rename legacy.test.mjs -> legacy-renamed.test.mjs while shrinking 3 -> 1 test cases
    const oldPath = path.join(pkgRoot, 'tests', 'legacy.test.mjs');
    const newPath = path.join(pkgRoot, 'tests', 'legacy-renamed.test.mjs');
    fs.unlinkSync(oldPath);
    writeFile(
      newPath,
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "test('case 1', () => { assert.equal(1, 1); });",
        ''
      ].join('\n')
    );
    git(repoRoot, ['add', 'packages/ledger/tests/legacy.test.mjs', 'packages/ledger/tests/legacy-renamed.test.mjs']);

    const auditShrunk = computeDiffToTestAudit(pkgRoot, meta.mergedCommits);
    expect(auditShrunk.deletedTestFiles).toEqual([]);
    expect(auditShrunk.shrunkTestFiles.some((s) => s.file === 'tests/legacy-renamed.test.mjs' && s.before === 3 && s.after === 1)).toBe(true);
  });

  it('[M4] snapshots only dirty subdir tests at RED and fails closed on relative slice path or corrupt primary metadata', async () => {
    const { repoRoot, pkgRoot } = setupMonorepoFixture();
    const changeId = 'mono-red-scope';
    createChange(pkgRoot, { id: changeId, mode: 'full', capability: 'ledger', lang: 'zh-CN' });
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'chore: commit change before red']);

    // Add dirty failing test file while tests/settlement.test.mjs remains untouched
    writeFile(
      path.join(pkgRoot, 'tests', 'fee-red.test.mjs'),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "test('[S1] failing red assertion', () => { assert.equal(1, 2); });",
        ''
      ].join('\n')
    );

    const receipt = await recordRedReceipt(pkgRoot, changeId, {
      testCommand: `"${process.execPath}" --test tests/fee-red.test.mjs`
    });
    expect(receipt.quality).toBe('strong');
    expect(receipt.testFiles.map((t) => t.relPath)).toEqual(['tests/fee-red.test.mjs']);
    expect(receipt.testFiles.map((t) => t.relPath)).not.toContain('tests/settlement.test.mjs');

    // Create a linked slice worktree and rewrite primary metadata with a RELATIVE worktree path
    const slice = createChangeWorktree(pkgRoot, changeId, {
      slice: 's1',
      touchGlobs: ['src/fee.mjs']
    });
    const slicePkgRoot = path.join(slice.worktreePath, 'packages', 'ledger');
    const primaryMetaPath = path.join(getChangeDir(pkgRoot, changeId), CHANGE_META_FILE);
    const primaryMeta = readChangeMetadata(getChangeDir(pkgRoot, changeId), changeId);
    const relWorktree = path.relative(repoRoot, slice.worktreePath);
    primaryMeta.worktreeSlices!.s1!.worktree = relWorktree;
    writeFile(primaryMetaPath, YAML.stringify(primaryMeta, { indent: 2 }));

    await expect(
      recordRedReceipt(slicePkgRoot, changeId, {
        testCommand: `"${process.execPath}" --test tests/fee-red.test.mjs`
      })
    ).rejects.toThrow(/RED_RECEIPT_INVALID/);

    // Negative boundary: corrupt primary .specrule.yaml MUST fail closed inside linked worktree (never fail-open!)
    writeFile(primaryMetaPath, ':::not-valid-yaml: [\n');
    await expect(
      recordRedReceipt(slicePkgRoot, changeId, {
        testCommand: `"${process.execPath}" --test tests/fee-red.test.mjs`
      })
    ).rejects.toThrow(/RED_RECEIPT_INVALID/);
  });

  it('[M5] binds contractTests cleanly on archive, prunes dead worktreeSlices, and preserves legacy prefixed contract compatibility', () => {
    const { repoRoot, pkgRoot } = setupMonorepoFixture();
    const changeId = 'mono-index-archive';
    createChange(pkgRoot, { id: changeId, mode: 'full', capability: 'ledger', lang: 'zh-CN' });

    const changeDir = getChangeDir(pkgRoot, changeId);
    writeFile(
      path.join(changeDir, 'specs', 'ledger', 'spec.md'),
      [
        '# ledger Delta Spec',
        '',
        '## ADDED Requirements',
        '',
        '### Requirement: Ledger Fee Calculation',
        '系统 MUST 按精确规则计算手续费。',
        '',
        '#### Scenario [S1]: 正常计算',
        '- **GIVEN** 合法金额',
        '- **WHEN** 调用计算',
        '- **THEN** 返回预期手续费',
        '',
        '#### Scenario [S2]: 非法负金额拒绝',
        '- **GIVEN** 负金额输入',
        '- **WHEN** 调用计算',
        '- **THEN** 抛出 RangeError',
        '',
        '### Invariant: 严禁静默接收负数金额。',
        ''
      ].join('\n')
    );
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'chore: add delta spec']);

    const s1 = createChangeWorktree(pkgRoot, changeId, {
      slice: 's1',
      touchGlobs: ['src/fee-calc.mjs', 'tests/fee-calc.test.mjs']
    });
    writeFile(
      path.join(s1.worktreePath, 'packages', 'ledger', 'src', 'fee-calc.mjs'),
      'export function feeCalc(n) { if (n < 0) throw new RangeError("neg"); return n; }\n'
    );
    writeFile(
      path.join(s1.worktreePath, 'packages', 'ledger', 'tests', 'fee-calc.test.mjs'),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { feeCalc } from '../src/fee-calc.mjs';",
        "test('[S1] calc', () => { assert.equal(feeCalc(10), 10); });",
        "test('[S2] neg', () => { assert.throws(() => feeCalc(-1), RangeError); });",
        ''
      ].join('\n')
    );
    git(s1.worktreePath, ['add', '-A']);
    git(s1.worktreePath, ['commit', '-m', 'feat: fee calc']);
    mergeChangeWorktree(pkgRoot, changeId, { slice: 's1', clean: true });

    // Inject one dead slice (nonexistent dir + nonexistent branch) into metadata before archive
    const metaPath = path.join(changeDir, CHANGE_META_FILE);
    const meta = readChangeMetadata(changeDir, changeId);
    meta.worktreeSlices = {
      deadSlice: {
        worktree: path.join(repoRoot, '..', 'nonexistent-dead-wt'),
        branch: 'specrule/nonexistent-dead-branch'
      }
    };
    writeFile(metaPath, YAML.stringify(meta, { indent: 2 }));

    // Archive with --force (skipping full CLI verify harness here to focus directly on archive + spec-index)
    const archived = archiveChange(pkgRoot, changeId, { force: true });
    const archivedMeta = readChangeMetadata(archived.archiveDir, changeId);
    expect(archivedMeta.worktreeSlices).toBeUndefined();

    // Verify spec-index.json populated clean projectRoot-relative paths & non-empty contractTests
    const idx = loadSpecIndex(pkgRoot);
    const ledgerEntry = idx.capabilities['ledger'];
    expect(ledgerEntry).toBeDefined();
    expect(ledgerEntry!.paths).toContain('src/fee-calc.mjs');
    expect(ledgerEntry!.paths.some((p) => p.includes('specrule/'))).toBe(false);
    expect(ledgerEntry!.contractTests).toEqual([
      { file: 'tests/fee-calc.test.mjs', baselineTestCount: 2, counterVersion: 2 }
    ]);

    // Backward compatibility: legacy prefixed entry `packages/ledger/tests/fee-calc.test.mjs` still resolves & guards shrink
    ledgerEntry!.contractTests = [
      { file: 'packages/ledger/tests/fee-calc.test.mjs', baselineTestCount: 2 }
    ];
    writeFile(getSpecIndexPath(pkgRoot), `${JSON.stringify(idx, null, 2)}\n`);

    const checkPass = checkLivingContractIntegrity(pkgRoot, ['src/fee-calc.mjs']);
    expect(checkPass.ok).toBe(true);
    expect(checkPass.checkedContracts).toBe(1);

    // Negative boundary: shrinking the test file 2 -> 1 MUST trigger CONTRACT_TEST_SHRINK even with legacy prefixed entry
    writeFile(
      path.join(pkgRoot, 'tests', 'fee-calc.test.mjs'),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { feeCalc } from '../src/fee-calc.mjs';",
        "test('[S1] calc', () => { assert.equal(feeCalc(10), 10); });",
        ''
      ].join('\n')
    );
    const checkFail = checkLivingContractIntegrity(pkgRoot, ['src/fee-calc.mjs']);
    expect(checkFail.ok).toBe(false);
    expect(checkFail.violations[0]?.code).toBe('CONTRACT_TEST_SHRINK');

    // Direct updateSpecIndex check for empty sibling leakage
    updateSpecIndex(pkgRoot, {
      changeId,
      capabilities: ['ledger'],
      summary: 're-index test',
      mergedCommits: archivedMeta.mergedCommits
    });
    const idx2 = loadSpecIndex(pkgRoot);
    expect(idx2.capabilities['ledger']!.paths.some((p) => p.includes('packages/other/'))).toBe(false);
  });

  it('[M1] [M2] [M3] [M5] locks blind-probe regression guards (leading wildcard sibling block, untracked sibling risk, post-merge rename, relPrefix/dot-slice polish)', () => {
    const { repoRoot, pkgRoot, otherRoot } = setupMonorepoFixture();
    const changeId = 'mono-blind-regressions';
    createChange(pkgRoot, { id: changeId, mode: 'full', capability: 'ledger', lang: 'zh-CN' });
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'chore: scaffold blind regression change']);

    // 1. [M1] Leading wildcard `**/helper.mjs` MUST NOT authorize editing sibling packages/other/src/helper.mjs
    const wt = createChangeWorktree(pkgRoot, changeId, {
      slice: 'wild',
      touchGlobs: ['**/helper.mjs']
    });
    writeFile(
      path.join(wt.worktreePath, 'packages', 'other', 'src', 'helper.mjs'),
      'export function ping() { return "bypass"; }\n'
    );
    git(wt.worktreePath, ['add', '-A']);
    git(wt.worktreePath, ['commit', '-m', 'chore: sibling edit under leading wildcard']);
    const wtStatus = getChangeWorktreeStatus(pkgRoot, changeId, { slice: 'wild' });
    expect(wtStatus.outOfBoundsFiles).toContain('packages/other/src/helper.mjs');
    expect(() => mergeChangeWorktree(pkgRoot, changeId, { slice: 'wild', clean: true })).toThrow(
      /WORKTREE_WRITE_SET_CONFLICT/
    );

    // 2. [M2] Untracked sibling-package high-risk file MUST trigger STRICT while nested same-prefix file is not double-stripped
    writeFile(
      path.join(pkgRoot, 'packages', 'ledger', 'src', 'nested.mjs'),
      'export const nested = 1;\n'
    );
    writeFile(
      path.join(otherRoot, 'src', 'auth.mjs'),
      'export function checkAuth(tok) { return Boolean(tok); }\n'
    );
    const plan = computeReviewPlan(pkgRoot, changeId);
    expect(plan.productionFiles).toContain('packages/ledger/src/nested.mjs');
    expect(plan.productionFiles).toContain('packages/other/src/auth.mjs');
    expect(plan.computedTier).toBe('strict');

    // 3. [M3] Post-merge `git mv` of newly added test file to non-ASCII/space path preserves +2 cases with 0 DELETED
    const wt2 = createChangeWorktree(pkgRoot, changeId, {
      slice: 'rename',
      touchGlobs: ['tests/merged-fee.test.mjs']
    });
    writeFile(
      path.join(wt2.worktreePath, 'packages', 'ledger', 'tests', 'merged-fee.test.mjs'),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "test('fee case A', () => { assert.equal(1, 1); });",
        "test('fee case B', () => { assert.equal(2, 2); });",
        ''
      ].join('\n')
    );
    git(wt2.worktreePath, ['add', '-A']);
    git(wt2.worktreePath, ['commit', '-m', 'test: add merged fee tests']);
    // Remove untracked sibling auth file temporarily? No — mergeChangeWorktree only checks primary dirty!
    // Clean up our untracked files before merge so primary worktree is clean
    fs.rmSync(path.join(pkgRoot, 'packages'), { recursive: true, force: true });
    fs.unlinkSync(path.join(otherRoot, 'src', 'auth.mjs'));
    mergeChangeWorktree(pkgRoot, changeId, { slice: 'rename', clean: true });

    git(repoRoot, [
      'mv',
      'packages/ledger/tests/merged-fee.test.mjs',
      'packages/ledger/tests/中文 费用.test.mjs'
    ]);
    const meta = readChangeMetadata(getChangeDir(pkgRoot, changeId), changeId);
    const audit = computeDiffToTestAudit(pkgRoot, meta.mergedCommits);
    expect(audit.deletedTestFiles).toEqual([]);
    expect(audit.addedTestCases).toBe(2);

    // 4. [M5] Helper edge polish: toProjectRelPath normalizes relPrefix & pruneDeadWorktreeSlices rejects '.'
    expect(toProjectRelPath('packages/ledger/src/a.ts', './packages\\ledger')).toBe('src/a.ts');
    const pruned = pruneDeadWorktreeSlices(repoRoot, {
      dotDead: { worktree: '.', branch: 'specrule/nonexistent-dot' },
      spaceDead: { worktree: '   ', branch: 'specrule/nonexistent-space' }
    });
    expect(pruned).toBeUndefined();
  });

  it('[R1] [R2] [R3] prevents long-path stat .specrule.yaml leaks, binds trace-mapped contractTests after committed-RED slice merge, and scopes committed RED snapshots', async () => {
    const { repoRoot, pkgRoot } = setupMonorepoFixture();
    const changeId = 'very-long-monorepo-fee-idempotency-change';
    createChange(pkgRoot, { id: changeId, mode: 'full', capability: 'ledger', lang: 'zh-CN' });
    const changeDir = getChangeDir(pkgRoot, changeId);
    writeFile(
      path.join(changeDir, 'specs', 'ledger', 'spec.md'),
      [
        '# ledger Delta Spec',
        '',
        '## ADDED Requirements',
        '',
        '### Requirement: Committed RED Slice Fee',
        '系统 MUST 精确计算并返回手续费。',
        '',
        '#### Scenario [S1]: 合法金额计算',
        '- **GIVEN** 正整数分金额',
        '- **WHEN** 调用计算函数',
        '- **THEN** 返回预期手续费',
        '',
        '#### Scenario [S2]: 负数输入拒绝',
        '- **GIVEN** 负数金额',
        '- **WHEN** 调用计算函数',
        '- **THEN** 抛出 RangeError',
        '',
        '### Invariant: 严禁静默接受负数金额。',
        ''
      ].join('\n')
    );
    writeFile(
      path.join(pkgRoot, 'src', 'committed-fee.mjs'),
      'export function committedFee(_n) { throw new Error("Not implemented"); }\n'
    );
    writeFile(
      path.join(pkgRoot, 'tests', 'committed-fee.test.mjs'),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { committedFee } from '../src/committed-fee.mjs';",
        "test('[S1] calculates fee', () => { assert.equal(committedFee(100), 5); });",
        "test('[S2] rejects negative', () => { assert.throws(() => committedFee(-1), RangeError); });",
        ''
      ].join('\n')
    );
    // Commit RED test & spec BEFORE running verify --red (exact 1-Pass Primary-Branch RED workflow!)
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'test: commit RED spec and failing tests before slices']);

    // [R3] Committed RED with explicit test path in command MUST snapshot ONLY targeted test (not unrelated settlement.test.mjs)
    const redReceipt = await recordRedReceipt(pkgRoot, changeId, {
      testCommand: `"${process.execPath}" --test tests/committed-fee.test.mjs`
    });
    expect(redReceipt.quality).toBe('strong');
    expect(redReceipt.testFiles.map((f) => f.relPath)).toEqual(['tests/committed-fee.test.mjs']);
    // Negative boundary: nonexistent path token in command falls back safely without crashing
    const redFallback = await recordRedReceipt(pkgRoot, changeId, {
      testCommand: `"${process.execPath}" --test tests/committed-fee.test.mjs && echo tests/does-not-exist.test.mjs`
    });
    expect(redFallback.testFiles.map((f) => f.relPath)).toEqual(['tests/committed-fee.test.mjs']);

    // Create slice worktree that modifies ONLY src/ (NOT tests/!)
    const wt = createChangeWorktree(pkgRoot, changeId, {
      slice: 'fee-slice',
      touchGlobs: ['src/committed-fee.mjs']
    });
    writeFile(
      path.join(wt.worktreePath, 'packages', 'ledger', 'src', 'committed-fee.mjs'),
      'export function committedFee(n) { if (n < 0) throw new RangeError("neg"); return Math.round(n * 0.05); }\n'
    );
    git(wt.worktreePath, ['add', '-A']);
    git(wt.worktreePath, ['commit', '-m', 'feat: implement committedFee in slice']);
    mergeChangeWorktree(pkgRoot, changeId, { slice: 'fee-slice', clean: true });

    // [R1] Even with deep long change ID where git diff --stat would truncate to `.../changes/.../.specrule.yaml`,
    // .review-brief.md MUST contain ZERO `.specrule.yaml` leakage!
    const brief = buildReviewBrief(pkgRoot, changeId);
    expect(brief.text).not.toContain('.specrule.yaml');
    expect(brief.text).toContain('src/committed-fee.mjs');

    // [R2] Archiving when neither git diff HEAD nor mergedCommits touched tests/ MUST still bind trace-mapped contractTests
    archiveChange(pkgRoot, changeId, { force: true });
    const idx = loadSpecIndex(pkgRoot);
    expect(idx.capabilities['ledger']?.contractTests).toEqual([
      { file: 'tests/committed-fee.test.mjs', baselineTestCount: 2, counterVersion: 2 }
    ]);
  });
});
