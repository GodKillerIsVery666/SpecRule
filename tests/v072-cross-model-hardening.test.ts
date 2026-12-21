import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as changeManager from '../src/core/change-manager.js';
import {
  abandonChange,
  createChange,
  recordChangeReview
} from '../src/core/change-manager.js';
import { SpecRuleError } from '../src/core/errors.js';
import {
  classifyRedOutput,
  countAssertionsInTestContent,
  extractAssertionTokens,
  recordRedReceipt
} from '../src/core/red-receipt.js';
import { createChangeWorktree, removeChangeWorktree } from '../src/core/worktree-manager.js';
import { runInitCommand } from '../src/commands/init.js';

const tmpDirs: string[] = [];

function makeTempGitRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), '# temp repo\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  runInitCommand({ cwd: dir, yes: true, tools: 'claude-code', lang: 'zh-CN' });
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'specrule init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    const wtBase = path.join(path.dirname(dir), `${path.basename(dir)}-worktrees`);
    try {
      if (fs.existsSync(wtBase)) {
        fs.rmSync(wtBase, { recursive: true, force: true });
      }
    } catch {
      // best effort
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // best effort
    }
  }
});

const SYN_ERR = `${'Syntax'}Error`;

describe('v0.7.2 cross-model hardening', () => {
  it('[S1] classifies Node/Bun ESM missing named export failure as weak RED and verifies import specifier + original export name', async () => {
    const nodeOut = [
      'file:///repo/tests/slug.test.mjs:1',
      "import { toUniqueSlug } from '../src/slug.mjs';",
      `${SYN_ERR}: The requested module '../src/slug.mjs' does not provide an export named 'toUniqueSlug'`,
      '    at #asyncInstantiate (node:internal/modules/esm/module_job:327:21)'
    ].join('\n');
    const cNode = classifyRedOutput(nodeOut, 1);
    expect(cNode.quality).toBe('weak');

    const bunOut = `${SYN_ERR}: Export named 'computeTax' not found in module '../src/tax.mjs'.`;
    const cBun = classifyRedOutput(bunOut, 1);
    expect(cBun.quality).toBe('weak');

    // Test title & code-frame mentioning SYN_ERR with real AssertionError must classify as strong
    const titleMentionOut = [
      `FAIL tests/parser.test.ts > throws ${SYN_ERR} on invalid JSON`,
      `  63|   "${SYN_ERR}: Unexpected token"`,
      `AssertionError: expected function to throw ${SYN_ERR}`
    ].join('\n');
    expect(classifyRedOutput(titleMentionOut, 1).quality).toBe('strong');

    // Live recordRedReceipt with aliased named import `import { toUniqueSlug as makeUnique }`
    const repo = makeTempGitRepo('sr-v072-s1-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'slug.mjs'), 'export function toSlug(s) { return s.toLowerCase(); }\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'tests', 'slug.test.mjs'),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { toUniqueSlug as makeUnique } from '../src/slug.mjs';",
        "test('[S1] unique slug', () => {",
        "  assert.equal(makeUnique('Hello', []), 'hello');",
        '});'
      ].join('\n') + '\n',
      'utf8'
    );
    createChange(repo, { id: 'esm-red-ok', mode: 'full', capability: 'slug', noTasks: true, lang: 'zh-CN' });
    const receipt = await recordRedReceipt(repo, 'esm-red-ok', {
      testCommand: 'node --test tests/slug.test.mjs'
    });
    expect(receipt.quality).toBe('weak');
    expect(receipt.exitCode).not.toBe(0);
  });

  it('[S2] rejects real syntax failures, mixed errors, console spoof, and mismatched specifier as invalid RED', async () => {
    const realSyn = `${SYN_ERR}: Unexpected token '}'\n    at test.mjs:4`;
    expect(classifyRedOutput(realSyn, 1).quality).toBe('invalid');

    const mixed = [
      `${SYN_ERR}: The requested module '../src/slug.mjs' does not provide an export named 'toUniqueSlug'`,
      `${SYN_ERR}: Unexpected identifier 'oops'`
    ].join('\n');
    expect(classifyRedOutput(mixed, 1).quality).toBe('invalid');

    // Spoof via console.error printing exact ESM message while NOT importing that symbol from that module
    const repo = makeTempGitRepo('sr-v072-s2-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'slug.mjs'), 'export function toSlug(s) { return s; }\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'tests', 'spoof.test.mjs'),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { toSlug } from '../src/slug.mjs';",
        "test('[S2] spoof', () => {",
        '  assert.equal(toSlug("a"), "a");',
        `  console.error("${SYN_ERR}: The requested module '../src/other.mjs' does not provide an export named 'toSlug'");`,
        '  process.exit(1);',
        '});'
      ].join('\n') + '\n',
      'utf8'
    );
    createChange(repo, { id: 'esm-red-spoof', mode: 'full', capability: 'slug', noTasks: true, lang: 'zh-CN' });
    await expect(
      recordRedReceipt(repo, 'esm-red-spoof', {
        testCommand: 'node --test tests/spoof.test.mjs'
      })
    ).rejects.toThrow(/RED_RECEIPT_INVALID/);
  });

  it('[S3] hard-blocks concrete Chinese and English security and data-loss --defer items including mixed clauses and double negations', () => {
    const isBlockingDeferItem = (
      changeManager as unknown as { isBlockingDeferItem?: (raw: string) => boolean }
    ).isBlockingDeferItem;
    expect(typeof isBlockingDeferItem).toBe('function');
    const mustBlock = [
      '未修复鉴权绕过与SQL注入漏洞',
      '无严重问题，但存在SQL注入',
      '无XSS且存在SQL注入',
      '并非没有越权风险',
      'unfixed auth bypass in admin endpoint',
      'SQL injection vulnerability in search query',
      'not without privilege escalation risk',
      'unresolved data loss on crash recovery',
      '遗留路径遍历与远程代码执行问题',
      '并发场景可能发生资金损失与超退'
    ];
    for (const item of mustBlock) {
      expect(isBlockingDeferItem!(item), `expected BLOCKED: ${item}`).toBe(true);
    }

    const repo = makeTempGitRepo('sr-v072-s3-');
    createChange(repo, { id: 'defer-block', mode: 'full', capability: 'ledger', noTasks: true, lang: 'zh-CN' });
    expect(() =>
      recordChangeReview(repo, 'defer-block', {
        stage1: 'pass',
        stage2: 'pass',
        tier: 'standard',
        reviewer: 'host',
        defer: ['未修复鉴权绕过与SQL注入漏洞']
      })
    ).toThrow(/REVIEW_DEFER_BLOCKING/);
  });

  it('[S4] allows benign and explicitly negated --defer items without false positives', () => {
    const isBlockingDeferItem = (
      changeManager as unknown as { isBlockingDeferItem?: (raw: string) => boolean }
    ).isBlockingDeferItem;
    expect(typeof isBlockingDeferItem).toBe('function');
    const mustAllow = [
      '后续可补充审计指标统计与日志脱敏埋点，不影响核心账本费率正确性',
      '依赖注入重构，无SQL注入',
      '未发现SQL注入漏洞，后续补充缓存指标',
      'no XSS vulnerability; follow up with CSS polish',
      'non-blocking refactor for helper naming'
    ];
    for (const item of mustAllow) {
      expect(isBlockingDeferItem!(item), `expected ALLOWED: ${item}`).toBe(false);
    }

    const repo = makeTempGitRepo('sr-v072-s4-');
    createChange(repo, { id: 'defer-ok', mode: 'full', capability: 'ledger', noTasks: true, lang: 'zh-CN' });
    const res = recordChangeReview(repo, 'defer-ok', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'standard',
      reviewer: 'host',
      defer: ['后续可补充审计指标统计与日志脱敏埋点，不影响核心账本费率正确性']
    });
    expect(res.review.deferred).toHaveLength(1);
  });

  it('[S5] counts plain-JDK throw new AssertionError uniformly while ignoring comments, Java text blocks, and custom short aliases', () => {
    const javaCode = `
import com.acme.ledger.LedgerFee;

public class LedgerFeeTest {
    static void test_s1() {
        // throw new AssertionError("commented out");
        String doc = """
            throw new AssertionError("inside text block");
            assertEquals(1, 1);
            """;
        if (LedgerFee.compute(10L) != 1L) throw new AssertionError("mismatch");
        if (LedgerFee.compute(0L) != 0L) {
            throw new java.lang.AssertionError("zero failed");
        }
        try {
            LedgerFee.compute(-1L);
            throw new AssertionError("expected IllegalArgumentException");
        } catch (IllegalArgumentException expected) {
            // ok
        }
    }

    static void test_fake_aliases() {
        assertEq(1, 1);
        assertRejects(() -> {});
    }
}
`;
    expect(countAssertionsInTestContent(javaCode)).toBe(3);
    const tokens = extractAssertionTokens(javaCode, 'c-family');
    expect(tokens).toHaveLength(3);
    expect(tokens.every((t) => /throw new (?:java\.lang\.)?AssertionError\(/.test(t))).toBe(true);
  });

  it('[S6] fails closed on worktree remove without --slice when slices exist and cleans atomically with --all-slices', () => {
    const repo = makeTempGitRepo('sr-v072-s6-');
    createChange(repo, { id: 'multi-slice', mode: 'full', capability: 'pricing', noTasks: true, lang: 'zh-CN' });
    const wtA = createChangeWorktree(repo, 'multi-slice', { slice: 'a', touchGlobs: ['src/a/**'] });
    const wtB = createChangeWorktree(repo, 'multi-slice', { slice: 'b', touchGlobs: ['src/b/**'] });

    // Without --slice or --all-slices -> MUST fail closed (NOT silent exit 0!)
    expect(() => removeChangeWorktree(repo, 'multi-slice')).toThrow(/WORKTREE_ERROR|slice/i);
    expect(fs.existsSync(wtA.worktreePath)).toBe(true);
    expect(fs.existsSync(wtB.worktreePath)).toBe(true);

    // Dirty slice b -> --all-slices without --force MUST pre-flight reject BEFORE removing clean slice a!
    fs.writeFileSync(path.join(wtB.worktreePath, 'untracked.txt'), 'dirty\n', 'utf8');
    expect(() => removeChangeWorktree(repo, 'multi-slice', { allSlices: true })).toThrow(/dirty|uncommitted/i);
    expect(fs.existsSync(wtA.worktreePath)).toBe(true);
    expect(fs.existsSync(wtB.worktreePath)).toBe(true);

    // Clean slice b -> --all-slices removes both cleanly
    fs.unlinkSync(path.join(wtB.worktreePath, 'untracked.txt'));
    const res = removeChangeWorktree(repo, 'multi-slice', { allSlices: true });
    expect(res.removed).toBe(true);
    expect(fs.existsSync(wtA.worktreePath)).toBe(false);
    expect(fs.existsSync(wtB.worktreePath)).toBe(false);
  });

  it('[S7] abandon auto-cleans clean merged slice worktrees and fails closed with WORKTREE_ACTIVE on dirty or unmerged worktrees', () => {
    const repo = makeTempGitRepo('sr-v072-s7-');

    // Case 1: clean, zero unmerged commits -> auto-clean worktree + branch + move to abandoned
    createChange(repo, { id: 'ab-clean', mode: 'full', capability: 'pricing', noTasks: true, lang: 'zh-CN' });
    const wtClean = createChangeWorktree(repo, 'ab-clean', { slice: 'a', touchGlobs: ['src/p/**'] });
    const abRes = abandonChange(repo, 'ab-clean', 'superseded');
    expect(fs.existsSync(abRes.abandonedDir)).toBe(true);
    expect(fs.existsSync(wtClean.worktreePath)).toBe(false);
    const branchCheck = spawnSync('git', ['show-ref', '--verify', '--quiet', 'refs/heads/specrule/ab-clean-a'], {
      cwd: repo
    });
    expect(branchCheck.status).not.toBe(0);

    // Case 2: dirty (untracked file) -> fail closed with WORKTREE_ACTIVE, change dir & anchor untouched!
    createChange(repo, { id: 'ab-dirty', mode: 'full', capability: 'billing', noTasks: true, lang: 'zh-CN' });
    const wtDirty = createChangeWorktree(repo, 'ab-dirty', { slice: 'a', touchGlobs: ['src/b/**'] });
    fs.writeFileSync(path.join(wtDirty.worktreePath, 'wip.txt'), 'untracked\n', 'utf8');
    let caughtDirty: unknown = null;
    try {
      abandonChange(repo, 'ab-dirty', 'try abandon dirty');
    } catch (e) {
      caughtDirty = e;
    }
    expect(caughtDirty).toBeInstanceOf(SpecRuleError);
    expect((caughtDirty as SpecRuleError).code).toBe('WORKTREE_ACTIVE');
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'ab-dirty'))).toBe(true);
    expect(fs.existsSync(wtDirty.worktreePath)).toBe(true);

    // Case 3: committed unmerged work -> fail closed with WORKTREE_ACTIVE!
    execFileSync('git', ['add', 'wip.txt'], { cwd: wtDirty.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'unmerged wip'], { cwd: wtDirty.worktreePath, stdio: 'ignore' });
    let caughtUnmerged: unknown = null;
    try {
      abandonChange(repo, 'ab-dirty', 'try abandon unmerged');
    } catch (e) {
      caughtUnmerged = e;
    }
    expect(caughtUnmerged).toBeInstanceOf(SpecRuleError);
    expect((caughtUnmerged as SpecRuleError).code).toBe('WORKTREE_ACTIVE');
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'ab-dirty'))).toBe(true);
  });

  it('[S8] abandon --force records discarded branch HEAD SHAs in abandoned.json before removal and refuses self-removal inside linked worktree', () => {
    const repo = makeTempGitRepo('sr-v072-s8-');
    createChange(repo, { id: 'ab-force', mode: 'full', capability: 'orders', noTasks: true, lang: 'zh-CN' });
    const wt = createChangeWorktree(repo, 'ab-force', { slice: 's1', touchGlobs: ['src/o/**'] });
    fs.writeFileSync(path.join(wt.worktreePath, 'unmerged.txt'), 'work\n', 'utf8');
    execFileSync('git', ['add', 'unmerged.txt'], { cwd: wt.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'slice work'], { cwd: wt.worktreePath, stdio: 'ignore' });
    const sliceSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: wt.worktreePath, encoding: 'utf8' }).trim();

    // Invoking abandon from inside the worktree being removed -> fail closed!
    expect(() => abandonChange(wt.worktreePath, 'ab-force', 'from inside', { force: true })).toThrow(
      /WORKTREE_ACTIVE|WORKTREE_ERROR|inside/i
    );
    expect(fs.existsSync(wt.worktreePath)).toBe(true);

    // Invoking abandon --force from primary repo -> records SHA in abandoned.json and cleans up
    const res = abandonChange(repo, 'ab-force', 'force discard', { force: true });
    expect(fs.existsSync(wt.worktreePath)).toBe(false);
    const metaJson = JSON.parse(fs.readFileSync(path.join(res.abandonedDir, 'abandoned.json'), 'utf8')) as {
      cleanedWorktrees?: Array<{ branch: string; headSha?: string; forced?: boolean }>;
    };
    expect(metaJson.cleanedWorktrees?.some((w) => w.branch === 'specrule/ab-force-s1' && w.headSha === sliceSha && w.forced === true)).toBe(true);
  });
});
