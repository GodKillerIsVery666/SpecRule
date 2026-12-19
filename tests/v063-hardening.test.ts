import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { createChange } from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { CHANGE_META_FILE, getChangeDir } from '../src/core/paths.js';
import {
  parseGitWorktreeListPorcelain,
  recordRedReceipt
} from '../src/core/red-receipt.js';
import {
  buildReviewBrief,
  computeReviewPlan,
  hasStrictRiskSignal
} from '../src/core/review-planner.js';
import {
  checkLivingContractIntegrity,
  getSpecIndexPath,
  loadSpecIndex,
  updateSpecIndex
} from '../src/core/spec-index.js';
import { countTestCases, countTestCasesLegacyV1 } from '../src/core/traceability.js';
import { createChangeWorktree } from '../src/core/worktree-manager.js';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  let dir = raw;
  try {
    dir = fs.realpathSync.native(raw);
  } catch {
    // Keep raw
  }
  tempDirs.push(dir);
  return dir;
}

function writeFile(filePath: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (typeof content === 'string') {
    fs.writeFileSync(filePath, content, 'utf8');
  } else {
    fs.writeFileSync(filePath, content);
  }
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
}

function setupSimpleRepo(repoName = 'repo'): { parent: string; repoRoot: string } {
  const parent = createTempDir('specrule-v063-');
  const repoRoot = path.join(parent, repoName);
  fs.mkdirSync(repoRoot, { recursive: true });
  git(repoRoot, ['init', '-b', 'main']);
  git(repoRoot, ['config', 'user.email', 'test@specrule.dev']);
  git(repoRoot, ['config', 'user.name', 'SpecRule Test']);
  fs.mkdirSync(path.join(repoRoot, 'specrule', 'specs'), { recursive: true });
  fs.mkdirSync(path.join(repoRoot, 'specrule', 'changes'), { recursive: true });
  saveConfig(repoRoot, createDefaultConfig({ tools: ['universal'], language: 'zh-CN' }));
  return { parent, repoRoot };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  }
});

describe('v0.6.3 Cross-Language Risk Tokenizing, 8-Language Test Counting & Non-Standard Git Hardening (G1-G5)', () => {
  it('[G1] detects PascalCase/CamelCase risk filenames accurately while preventing false positives on similar words', () => {
    // Hard-strict positive cases (Java/C#/Kotlin/TS PascalCase & acronym + digit suffixes)
    expect(hasStrictRiskSignal('src/AuthController.java', '')).toBe(true);
    expect(hasStrictRiskSignal('src/AuthenticationService.java', '')).toBe(true);
    expect(hasStrictRiskSignal('src/AuthorizationFilter.cs', '')).toBe(true);
    expect(hasStrictRiskSignal('src/SecurityFilter.java', '')).toBe(true);
    expect(hasStrictRiskSignal('src/JWTVerifier.java', '')).toBe(true);
    expect(hasStrictRiskSignal('src/OAuth2Client.java', '')).toBe(true);
    expect(hasStrictRiskSignal('src\\AuthController.java', '')).toBe(true);

    // Soft-strict purity escape on PascalCase PaymentService.cs
    expect(hasStrictRiskSignal('src/PaymentService.cs', 'public int Add(int a, int b) { return a + b; }')).toBe(false);
    expect(hasStrictRiskSignal('src/PaymentService.cs', 'public async Task Charge() { await store.save(); }')).toBe(true);

    // Negative anti-false-positive boundary: MUST NOT trigger strict
    for (const safePath of [
      'src/AuthorService.java',
      'src/authentic.ts',
      'src/ClockService.ts',
      'src/Syntax.ts',
      'src/Restore.ts',
      'src/Tokenizer.ts',
      'src/Secretary.java',
      'src/i18n.ts'
    ]) {
      expect(hasStrictRiskSignal(safePath, '')).toBe(false);
    }

    // Standard tier detection on Java LedgerPager.java + WalletService.ts vs light on safePath
    const { repoRoot } = setupSimpleRepo();
    writeFile(path.join(repoRoot, 'src', 'reconcile', 'LedgerPager.java'), 'public class LedgerPager {}\n');
    writeFile(path.join(repoRoot, 'src', 'AuthorService.java'), 'public class AuthorService {}\n');
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'init']);

    createChange(repoRoot, { id: 'java-ledger-risk', mode: 'full', capability: 'reconcile', lang: 'zh-CN' });
    writeFile(
      path.join(repoRoot, 'src', 'reconcile', 'LedgerPager.java'),
      'public class LedgerPager { int pageSize() { return 10; } }\n'
    );
    const planLedger = computeReviewPlan(repoRoot, 'java-ledger-risk');
    expect(planLedger.computedTier).toBe('standard');

    // Revert LedgerPager and touch only AuthorService.java -> MUST stay light!
    git(repoRoot, ['checkout', '--', 'src/reconcile/LedgerPager.java']);
    writeFile(
      path.join(repoRoot, 'src', 'AuthorService.java'),
      'public class AuthorService { String name() { return "a"; } }\n'
    );
    const planAuthor = computeReviewPlan(repoRoot, 'java-ledger-risk');
    expect(planAuthor.computedTier).toBe('light');
  });

  it('[G2] counts tests uniformly across 8 languages (stripping comments/skips/literals) and migrates legacy v1 spec-index safely', () => {
    // 1. JS/TS: ignores describe, skips, comments, and foreign-language string literals
    const tsCode = [
      "describe('suite', () => {",
      "  // it('commented out', () => {});",
      "  /* test('block comment', () => {}); */",
      "  it('real 1', () => { const s = '@Test def test_fake(): TEST(A, B)'; });",
      "  test.each([1, 2])('param %i', (n) => {});",
      "  it.skip('skipped 1', () => {});",
      "  it.skip.each([1])('skipped param', () => {});",
      "  test.skipIf(true)('skipped cond', () => {});",
      "  xit('skipped xit', () => {});",
      '});'
    ].join('\n');
    expect(countTestCases(tsCode, 'tests/sample.test.ts')).toBe(2);

    // 2. Python: excludes comments & skip decorators
    const pyCode = [
      'import unittest',
      '# def test_commented(self): pass',
      'class MyTest(unittest.TestCase):',
      '    def test_one(self):',
      '        self.assertEqual(1, 1)',
      '    @unittest.skip("wip")',
      '    def test_skipped(self):',
      '        pass',
      '    @pytest.mark.skipif(True, reason="os")',
      '    def test_skipped2(self):',
      '        pass',
      '    async def test_two(self):',
      '        assert True'
    ].join('\n');
    expect(countTestCases(pyCode, 'tests/test_sample.py')).toBe(2);

    // 3. Rust: preserves #[tokio::test] (NEVER strips `#` as comment!), excludes #[ignore] & #[ignore = "..."]
    const rsCode = [
      '// #[test]',
      '#[test]',
      'fn normal_test() { assert_eq!(1, 1); }',
      '#[tokio::test]',
      'async fn async_test() { assert_eq!(2, 2); }',
      '#[test]',
      '#[ignore = "slow"]',
      'fn ignored_below() {}',
      '#[ignore]',
      '#[test]',
      'fn ignored_above() {}'
    ].join('\n');
    expect(countTestCases(rsCode, 'tests/wal.rs')).toBe(2);

    // 4. Java/Kotlin: counts @Test & @ParameterizedTest, excludes @Disabled / @Ignore & comments
    const javaCode = [
      'public class LedgerPagerTest {',
      '    // @Test',
      '    @Test',
      '    public void testOne() {}',
      '    @ParameterizedTest',
      '    public void testParam() {}',
      '    @Disabled("flaky")',
      '    @Test',
      '    public void testDisabledAbove() {}',
      '    @Test',
      '    @Ignore',
      '    public void testIgnoredBelow() {}',
      '}'
    ].join('\n');
    expect(countTestCases(javaCode, 'tests/LedgerPagerTest.java')).toBe(2);

    // 5. C# & C++ & Go
    const csCode = [
      '[Fact] public void A() {}',
      '[Theory] public void B() {}',
      '[Fact(Skip = "later")] public void C() {}',
      '[Ignore]\n[Test] public void D() {}'
    ].join('\n');
    expect(countTestCases(csCode, 'Tests/LedgerTests.cs')).toBe(2);

    const cppCode = [
      'TEST(Ledger, Adds) {}',
      'TEST_F(LedgerFix, DISABLED_Skipped) {}',
      'TEST_CASE("checks") {}'
    ].join('\n');
    expect(countTestCases(cppCode, 'tests/ledger_test.cpp')).toBe(2);

    const goCode = [
      'func TestLedger(t *testing.T) {',
      '  t.Run("sub1", func(t *testing.T) {})',
      '}'
    ].join('\n');
    expect(countTestCases(goCode, 'ledger_test.go')).toBe(2);

    // 6. Spec-index binding for Java + legacy v1 seamless migration vs real shrink detection
    const { repoRoot } = setupSimpleRepo();
    writeFile(path.join(repoRoot, 'src', 'reconcile', 'LedgerPager.java'), 'public class LedgerPager {}\n');
    writeFile(path.join(repoRoot, 'tests', 'LedgerPagerTest.java'), javaCode + '\n');
    writeFile(
      path.join(repoRoot, 'specrule', 'specs', 'reconcile', 'spec.md'),
      '# reconcile\n\n### Invariant: never drop entries.\n'
    );
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'init java']);

    // Edit Java test to appear in git diff
    writeFile(path.join(repoRoot, 'tests', 'LedgerPagerTest.java'), javaCode + '\n// touch\n');
    const idx = updateSpecIndex(repoRoot, {
      changeId: 'java-bind',
      capabilities: ['reconcile'],
      summary: 'bind java contracts',
      explicitPaths: ['src/reconcile/LedgerPager.java']
    });
    expect(idx.capabilities['reconcile']?.contractTests).toEqual([
      { file: 'tests/LedgerPagerTest.java', baselineTestCount: 2, counterVersion: 2 }
    ]);

    // Legacy v1 migration test: TS file with 1 real test + 1 commented test (legacyV1Count=2, v2Count=1)
    const legacyTs = "// it('fake comment', () => {});\nit('real', () => { expect(1).toBe(1); });\n";
    expect(countTestCasesLegacyV1(legacyTs)).toBe(2);
    expect(countTestCases(legacyTs, 'tests/legacy.test.ts')).toBe(1);
    writeFile(path.join(repoRoot, 'tests', 'legacy.test.ts'), legacyTs);
    idx.capabilities['reconcile']!.contractTests = [
      { file: 'tests/legacy.test.ts', baselineTestCount: 2 } // legacy v1 entry (no counterVersion!)
    ];
    writeFile(getSpecIndexPath(repoRoot), `${JSON.stringify(idx, null, 2)}\n`);

    // Unmodified file MUST NOT falsely trigger CONTRACT_TEST_SHRINK during v1 -> v2 upgrade
    const legacyOk = checkLivingContractIntegrity(repoRoot, ['src/reconcile/LedgerPager.java']);
    expect(legacyOk.ok).toBe(true);

    // Real deletion of the test MUST STILL trigger CONTRACT_TEST_SHRINK even on legacy v1 entry!
    writeFile(path.join(repoRoot, 'tests', 'legacy.test.ts'), "// it('fake comment', () => {});\n");
    const legacyShrunk = checkLivingContractIntegrity(repoRoot, ['src/reconcile/LedgerPager.java']);
    expect(legacyShrunk.ok).toBe(false);
    expect(legacyShrunk.violations[0]?.code).toBe('CONTRACT_TEST_SHRINK');
  });

  it('[G3] enforces slice RED guard on --separate-git-dir, bare repos, prunable primary, and old-Git porcelain fallback', async () => {
    // 1. Parser unit check: `-z` format AND legacy non-`-z` format with C-quoted space/UTF-8 path + prunable
    const zRaw =
      'worktree /repo/main\0HEAD aaa\0branch refs/heads/main\0\0' +
      'worktree /repo/wt space\0HEAD bbb\0detached\0prunable gitdir file points to non-existent location\0\0';
    const parsedZ = parseGitWorktreeListPorcelain(zRaw, true);
    expect(parsedZ).toEqual([
      { worktree: '/repo/main', bare: false, prunable: false },
      { worktree: '/repo/wt space', bare: false, prunable: true }
    ]);

    const legacyRaw =
      'worktree /repo/bare.git\nbare\n\n' +
      'worktree "/repo/wt \\"quoted\\" dir"\nHEAD bbb\nbranch refs/heads/feat\n\n';
    const parsedLegacy = parseGitWorktreeListPorcelain(legacyRaw, false);
    expect(parsedLegacy).toEqual([
      { worktree: '/repo/bare.git', bare: true, prunable: false },
      { worktree: '/repo/wt "quoted" dir', bare: false, prunable: false }
    ]);

    // 2. Real `--separate-git-dir` repository: basename(commonDirAbs) !== '.git'!
    const parent = createTempDir('specrule-v063-sep-');
    const sepGitDir = path.join(parent, 'external-git-storage');
    const repoRoot = path.join(parent, 'app-repo');
    fs.mkdirSync(repoRoot, { recursive: true });
    git(repoRoot, ['init', '-b', 'main', `--separate-git-dir=${sepGitDir}`]);
    git(repoRoot, ['config', 'user.email', 'test@specrule.dev']);
    git(repoRoot, ['config', 'user.name', 'SpecRule Test']);
    fs.mkdirSync(path.join(repoRoot, 'specrule', 'specs'), { recursive: true });
    fs.mkdirSync(path.join(repoRoot, 'specrule', 'changes'), { recursive: true });
    saveConfig(repoRoot, createDefaultConfig({ tools: ['universal'], language: 'zh-CN' }));
    writeFile(path.join(repoRoot, 'src', 'a.mjs'), 'export const a = 0;\n');
    writeFile(
      path.join(repoRoot, 'tests', 'a.test.mjs'),
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('[S1] fails', () => { assert.equal(1, 2); });\n"
    );
    createChange(repoRoot, { id: 'sep-change', mode: 'full', capability: 'core', lang: 'zh-CN' });
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'init sep-git-dir']);

    // Primary worktree under --separate-git-dir MUST still allow RED!
    const primaryRed = await recordRedReceipt(repoRoot, 'sep-change', {
      testCommand: `"${process.execPath}" --test tests/a.test.mjs`
    });
    expect(primaryRed.quality).toBe('strong');

    // Registered slice worktree under --separate-git-dir MUST BE BLOCKED!
    const slice = createChangeWorktree(repoRoot, 'sep-change', {
      slice: 's1',
      touchGlobs: ['src/a.mjs']
    });
    try {
      await expect(
        recordRedReceipt(slice.worktreePath, 'sep-change', {
          testCommand: `"${process.execPath}" --test tests/a.test.mjs`
        })
      ).rejects.toThrow(/RED_RECEIPT_INVALID/);

      // Ordinary developer linked worktree under --separate-git-dir MUST still be allowed!
      const devWt = path.join(parent, 'dev-ordinary-wt');
      git(repoRoot, ['worktree', 'add', '-b', 'feat/ordinary', devWt]);
      try {
        const devRed = await recordRedReceipt(devWt, 'sep-change', {
          testCommand: `"${process.execPath}" --test tests/a.test.mjs`
        });
        expect(devRed.quality).toBe('strong');
      } finally {
        git(repoRoot, ['worktree', 'remove', '--force', devWt]);
      }
    } finally {
      git(repoRoot, ['worktree', 'remove', '--force', slice.worktreePath]);
    }

    // 3. Real bare repository + linked worktrees (registered slice blocked, ordinary worktree allowed)
    const bareParent = createTempDir('specrule-v063-bare-');
    const bareDir = path.join(bareParent, 'origin.git');
    git(bareParent, ['clone', '--bare', repoRoot, bareDir]);
    const mainWt = path.join(bareParent, 'wt-main');
    const sliceWt = path.join(bareParent, 'wt-slice');
    git(bareDir, ['worktree', 'add', mainWt, 'main']);
    git(bareDir, ['worktree', 'add', '-b', 'specrule/sep-change-b1', sliceWt, 'main']);
    try {
      // Register sliceWt inside mainWt's .specrule.yaml
      const metaPath = path.join(getChangeDir(mainWt, 'sep-change'), CHANGE_META_FILE);
      const metaRaw = YAML.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>;
      metaRaw.worktreeSlices = {
        b1: { worktree: sliceWt, branch: 'specrule/sep-change-b1' }
      };
      writeFile(metaPath, YAML.stringify(metaRaw, { indent: 2 }));

      // Bare repo's registered slice worktree MUST be blocked!
      await expect(
        recordRedReceipt(sliceWt, 'sep-change', {
          testCommand: `"${process.execPath}" --test tests/a.test.mjs`
        })
      ).rejects.toThrow(/RED_RECEIPT_INVALID/);

      // Bare repo's mainWt (not registered as a slice) MUST still be allowed!
      const bareMainRed = await recordRedReceipt(mainWt, 'sep-change', {
        testCommand: `"${process.execPath}" --test tests/a.test.mjs`
      });
      expect(bareMainRed.quality).toBe('strong');
    } finally {
      try { git(bareDir, ['worktree', 'remove', '--force', sliceWt]); } catch {}
      try { git(bareDir, ['worktree', 'remove', '--force', mainWt]); } catch {}
    }
  });

  it('[G4] scopes committed RED via whitelisted --test= flags (quoted spaces & backslashes) while rejecting unrelated flags & traversal', async () => {
    const { parent, repoRoot } = setupSimpleRepo();
    writeFile(
      path.join(repoRoot, 'tests', 'untouched.test.mjs'),
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('ok', () => { assert.equal(1, 1); });\n"
    );
    writeFile(
      path.join(repoRoot, 'tests', 'committed.test.mjs'),
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('[S1] fail', () => { assert.equal(1, 2); });\n"
    );
    writeFile(
      path.join(repoRoot, 'tests', 'with space.test.mjs'),
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('[S2] space fail', () => { assert.equal(2, 3); });\n"
    );
    writeFile(
      path.join(parent, 'outside.test.mjs'),
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('outside', () => { assert.equal(1, 2); });\n"
    );
    createChange(repoRoot, { id: 'flag-scope', mode: 'full', capability: 'core', lang: 'zh-CN' });
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'commit all tests']);

    // Helper script runner that exits 1 with assertion marker regardless of flags
    const runArg = (extraFlag: string) =>
      `"${process.execPath}" -e "console.error('AssertionError: Expected: 1 Received: 2'); process.exit(1)" ${extraFlag}`;

    // 1. Whitelisted `--test=tests/committed.test.mjs` narrows snapshot (excludes untouched.test.mjs!)
    const r1 = await recordRedReceipt(repoRoot, 'flag-scope', {
      testCommand: runArg('--test=tests/committed.test.mjs')
    });
    expect(r1.testFiles.map((f) => f.relPath)).toEqual(['tests/committed.test.mjs']);

    // 2. Quoted space value `--test="tests/with space.test.mjs"`
    const r2 = await recordRedReceipt(repoRoot, 'flag-scope', {
      testCommand: runArg('--test="tests/with space.test.mjs"')
    });
    expect(r2.testFiles.map((f) => f.relPath)).toEqual(['tests/with space.test.mjs']);

    // 3. Backslash path on POSIX/Windows `--file=tests\\committed.test.mjs`
    const r3 = await recordRedReceipt(repoRoot, 'flag-scope', {
      testCommand: runArg('--file=tests\\committed.test.mjs')
    });
    expect(r3.testFiles.map((f) => f.relPath)).toEqual(['tests/committed.test.mjs']);

    // 4. Negative: non-whitelisted `--reporter=tests/committed.test.mjs`, empty `--test=`, and traversal `--test=../outside.test.mjs` MUST NOT match
    const r4 = await recordRedReceipt(repoRoot, 'flag-scope', {
      testCommand: runArg('--reporter=tests/committed.test.mjs --test= --test=../outside.test.mjs')
    });
    // Rejected -> fell back safely to full repo scan (all 3 repo tests, NEVER outside.test.mjs!)
    expect(r4.testFiles.map((f) => f.relPath)).toEqual([
      'tests/committed.test.mjs',
      'tests/untouched.test.mjs',
      'tests/with space.test.mjs'
    ]);
  });

  it('[G5] builds zero-truncation Tracked Diff Stat from numstat -z excluding ultra-deep specrule paths while keeping docs/spec.md & binary', () => {
    const parent = createTempDir('specrule-v063-deep-');
    const repoRoot = path.join(parent, 'mono');
    // Construct a >180-character deep monorepo subproject path!
    const deepSub = path.join(
      repoRoot,
      'packages',
      'enterprise-financial-core-services',
      'submodules',
      'ledger-settlement-engine-v2',
      'workspace-pkg'
    );
    fs.mkdirSync(deepSub, { recursive: true });
    git(repoRoot, ['init', '-b', 'main']);
    git(repoRoot, ['config', 'core.longpaths', 'true']);
    git(repoRoot, ['config', 'user.email', 'test@specrule.dev']);
    git(repoRoot, ['config', 'user.name', 'SpecRule Test']);
    fs.mkdirSync(path.join(deepSub, 'specrule', 'specs'), { recursive: true });
    fs.mkdirSync(path.join(deepSub, 'specrule', 'changes'), { recursive: true });
    saveConfig(deepSub, createDefaultConfig({ tools: ['universal'], language: 'zh-CN' }));

    const longId = 'very-long-monorepo-change-identifier-exceeding-160-chars-total';
    createChange(deepSub, { id: longId, mode: 'full', capability: 'core', lang: 'zh-CN' });
    writeFile(path.join(deepSub, 'src', 'calc.ts'), 'export const x = 1;\n');
    writeFile(path.join(deepSub, 'docs', 'spec.md'), '# User Docs Spec\n');
    writeFile(path.join(deepSub, 'assets', 'logo.bin'), Buffer.from([0, 1, 2, 3, 255, 0]));
    writeFile(path.join(getChangeDir(deepSub, longId), 'evidence.md'), '# Evidence v1\n');
    git(repoRoot, ['add', '-A']);
    git(repoRoot, ['commit', '-m', 'init deep monorepo']);

    // Modify specrule/ evidence.md & proposal.md & .specrule.yaml (path > 180 chars!), PLUS real files
    writeFile(path.join(getChangeDir(deepSub, longId), 'evidence.md'), '# Evidence v2\nupdated\n');
    writeFile(path.join(getChangeDir(deepSub, longId), 'proposal.md'), '# Proposal updated\n');
    writeFile(path.join(deepSub, 'src', 'calc.ts'), 'export const x = 2;\nexport const y = 3;\n');
    writeFile(path.join(deepSub, 'docs', 'spec.md'), '# User Docs Spec v2\n');
    writeFile(path.join(deepSub, 'assets', 'logo.bin'), Buffer.from([0, 1, 2, 3, 4, 5, 0]));

    const brief = buildReviewBrief(deepSub, longId);
    const statSectionIdx = brief.text.indexOf('Tracked Diff Stat:');
    expect(statSectionIdx).toBeGreaterThan(-1);
    const statSection = brief.text.slice(statSectionIdx, brief.text.indexOf('Production Diff'));
    expect(statSection).not.toContain('evidence.md');
    expect(statSection).not.toContain('proposal.md');
    expect(statSection).not.toContain('.specrule.yaml');
    expect(statSection).toContain('src/calc.ts');
    expect(statSection).toContain('docs/spec.md');
    expect(statSection).toContain('assets/logo.bin');
    expect(statSection).toContain('Bin');
  });

  it('[G1] [G2] [G3] [G4] locks blind-probe regression guards (digit acronyms, v2 contract preservation, multi-line/inline lexing, bad slice marker, surrogate C-quote, token boundaries)', async () => {
    // [G1] Digit-prefixed uppercase acronyms
    expect(hasStrictRiskSignal('src/Http2JWTFilter.java', '')).toBe(true);
    expect(hasStrictRiskSignal('src/S3ACLGuard.java', '')).toBe(true);
    expect(hasStrictRiskSignal('src/Web3RBACPolicy.ts', '')).toBe(true);
    expect(hasStrictRiskSignal('src/Http2Tokenizer.ts', '')).toBe(false);

    // [G2] Multi-line annotations, inline Rust fn, JS regex literal with backtick, escaped Python triple quotes, Kotlin nested block comments, C# verbatim-interpolated strings
    expect(
      countTestCases(
        '#[test] #[ignore = "s"] fn sk() {}\n#[test] fn a() {}\n#[tokio::test(flavor = "multi_thread")] fn b() {}\n',
        'inline_test.rs'
      )
    ).toBe(2);
    expect(
      countTestCases(
        '@pytest.mark.skip(\n  reason="x"\n)\ndef test_sk():\n  assert False\ndef test_ok():\n  assert True\n',
        'test_multi.py'
      )
    ).toBe(1);
    expect(
      countTestCases(
        '@Disabled(\n  "m"\n)\n@Test\nvoid s1() {}\n@Test\n@DisplayName(\n  "x"\n)\n@Disabled("y")\nvoid s2() {}\n@Test\nvoid ok() {}\n',
        'MultiTest.java'
      )
    ).toBe(1);
    expect(
      countTestCases('const re = /`/g;\nit("a", () => {});\nit("b", () => {});\n', 'regex.test.ts')
    ).toBe(2);
    expect(
      countTestCases('DOC = """hi \\"""\ndef test_fake():\n  pass\n"""\n', 'test_esc.py')
    ).toBe(0);
    expect(
      countTestCases('/* a /* b */ @Test fun fake() {} */\n@Test\nfun ok() {}\n', 'NestedTest.kt')
    ).toBe(1);
    expect(
      countTestCases('var s = @$"\n[Fact]\npublic void Fake() {{}}\n";\n[Fact]\npublic void Real() {}\n', 'VerbTests.cs')
    ).toBe(1);

    // [G2] buildEffectiveEntries preserves counterVersion: 2 so commenting out a test triggers CONTRACT_TEST_SHRINK
    const { repoRoot: dir } = setupSimpleRepo('probe-reg');
    writeFile(path.join(dir, 'src', 'auth.ts'), 'export const ok = true;\n');
    writeFile(
      path.join(dir, 'tests', 'auth.test.ts'),
      'it("a", () => {});\nit("b", () => {});\n'
    );
    writeFile(
      path.join(dir, 'specrule', 'specs', 'auth-core', 'spec.md'),
      '# auth-core\n<!-- specrule-contracts: tests/auth.test.ts -->\n### Invariant: keep tests\n### Requirement: Auth\nMust work.\n'
    );
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-m', 'init auth']);
    updateSpecIndex(dir, {
      changeId: 'c1',
      capabilities: ['auth-core'],
      summary: 'init',
      explicitPaths: ['src/auth.ts']
    });
    writeFile(
      path.join(dir, 'tests', 'auth.test.ts'),
      'it("a", () => {});\n// it("b", () => {});\n'
    );
    const shrinkRes = checkLivingContractIntegrity(dir, ['src/auth.ts']);
    expect(shrinkRes.ok).toBe(false);
    expect(shrinkRes.violations[0]?.code).toBe('CONTRACT_TEST_SHRINK');

    // [G3] Surrogate pair in C-quoted legacy git worktree porcelain + fail-closed malformed specrule-slice.json
    const surrogateParsed = parseGitWorktreeListPorcelain(
      'worktree "/repo/\\344\\270\\255 🚀 \\"w\\""\nHEAD abc\nprunable missing\n',
      false
    );
    expect(surrogateParsed).toEqual([{ worktree: '/repo/中 🚀 "w"', bare: false, prunable: true }]);

    const sepBase = createTempDir('sr-v063-bad-marker-');
    const sepRepo = path.join(sepBase, 'app');
    const extGit = path.join(sepBase, 'ext-git');
    fs.mkdirSync(sepRepo, { recursive: true });
    git(sepRepo, ['init', '-b', 'main', '--separate-git-dir', extGit]);
    git(sepRepo, ['config', 'user.email', 'test@specrule.dev']);
    git(sepRepo, ['config', 'user.name', 'SpecRule Test']);
    fs.mkdirSync(path.join(sepRepo, 'specrule', 'specs'), { recursive: true });
    fs.mkdirSync(path.join(sepRepo, 'specrule', 'changes'), { recursive: true });
    saveConfig(sepRepo, createDefaultConfig({ tools: ['universal'], language: 'zh-CN' }));
    createChange(sepRepo, { id: 'bad-marker-chg', mode: 'full', capability: 'core', lang: 'zh-CN' });
    writeFile(path.join(sepRepo, 'src', 'app.mjs'), 'export const x = 1;\n');
    writeFile(path.join(sepRepo, 'tests', 'fail.test.mjs'), 'import assert from "node:assert"; assert.strictEqual(1, 2);\n');
    git(sepRepo, ['add', '-A']);
    git(sepRepo, ['commit', '-m', 'init sep']);
    const sliceWt = createChangeWorktree(sepRepo, 'bad-marker-chg', { slice: 's1' });
    const sliceGitDir = path.resolve(sliceWt.worktreePath, git(sliceWt.worktreePath, ['rev-parse', '--git-dir']).trim());
    writeFile(path.join(sliceGitDir, 'specrule-slice.json'), '[]\n');
    await expect(
      recordRedReceipt(sliceWt.worktreePath, 'bad-marker-chg', {
        testCommand: `"${process.execPath}" tests/fail.test.mjs`
      })
    ).rejects.toThrow(/RED_RECEIPT_INVALID/);

    // [G4] Strict token boundary rejects trailing garbage after closed quote & deduplicates normalized `..`
    const { repoRoot: g4Dir } = setupSimpleRepo('g4-tok');
    createChange(g4Dir, { id: 'g4-tok', mode: 'full', capability: 'core', lang: 'zh-CN' });
    writeFile(path.join(g4Dir, 'src', 'a.mjs'), 'export const a = 1;\n');
    writeFile(path.join(g4Dir, 'tests', 'committed.test.mjs'), 'import assert from "node:assert"; assert.strictEqual(1, 2);\n');
    writeFile(path.join(g4Dir, 'tests', 'unrelated.test.mjs'), 'import assert from "node:assert"; assert.strictEqual(1, 1);\n');
    fs.mkdirSync(path.join(g4Dir, 'tests', 'sub'), { recursive: true });
    git(g4Dir, ['add', '-A']);
    git(g4Dir, ['commit', '-m', 'init g4 tok']);
    const failPrefix = `"${process.execPath}" -e "console.error('AssertionError: fail');process.exit(1)" --`;
    const rTok1 = await recordRedReceipt(g4Dir, 'g4-tok', {
      testCommand: `${failPrefix} --reporter="junit"tests/unrelated.test.mjs --test=tests/committed.test.mjs`
    });
    expect(rTok1.testFiles.map((f) => f.relPath)).toEqual(['tests/committed.test.mjs']);
    const rTok2 = await recordRedReceipt(g4Dir, 'g4-tok', {
      testCommand: `${failPrefix} --test=tests/sub/../committed.test.mjs --test=tests/committed.test.mjs`
    });
    expect(rTok2.testFiles.map((f) => f.relPath)).toEqual(['tests/committed.test.mjs']);
  });
});
