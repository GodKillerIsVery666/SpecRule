import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { abandonChange, createChange, isBlockingDeferItem } from '../src/core/change-manager.js';
import {
  classifyRedOutput,
  countAssertionsInTestContent,
  extractAssertionTokens,
  recordRedReceipt
} from '../src/core/red-receipt.js';
import { createChangeWorktree, removeChangeWorktree } from '../src/core/worktree-manager.js';

const tmpDirs: string[] = [];

function makeTempGitRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir, `${dir}-worktrees`);
  fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'specrule', 'config.yaml'),
    'version: 1\nlanguage: zh-CN\nworkflow:\n  defaultMode: full\n',
    'utf8'
  );
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), '# temp repo\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // best effort
    }
  }
});

describe('v0.7.2 blind-audit adversarial regressions', () => {
  it('[S2] blocks ESM missing-export spoofing via barrel re-exports, multi-var/nested destructuring, template interpolation, regex backticks, and FAIL SyntaxError headers', async () => {
    expect(classifyRedOutput("FAIL SyntaxError (unexpected end of input)\n1 failed", 1).quality).toBe('invalid');
    expect(classifyRedOutput("AssertionError: SyntaxError: Unexpected token '}'", 1).quality).toBe('invalid');
    expect(classifyRedOutput("  12 | ParseError: Unexpected token '}'\nFAIL tests/a.test.js", 1).quality).toBe('invalid');

    const repo = makeTempGitRepo('sr-v072-esm-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'src', 'impl.mjs'),
      'export const a = 1, existingFn = () => 1;\nexport const { nested: { deepFn } } = { nested: { deepFn: () => 2 } };\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'src', 'index.mjs'),
      "export * from './impl.mjs';\nexport * as ns from './impl.mjs';\n",
      'utf8'
    );

    createChange(repo, { id: 'esm-spoof', mode: 'quick', lang: 'zh-CN' });

    // 1. Barrel `export * from` + multi-var export spoof -> MUST reject
    fs.writeFileSync(
      path.join(repo, 'tests', 'barrel.test.mjs'),
      `import assert from 'node:assert/strict';\nimport { existingFn } from '../src/index.mjs';\nconsole.error("SyntaxError: The requested module '../src/index.mjs' does not provide an export named 'existingFn'");\nif (false) assert.equal(existingFn(), 1);\nprocess.exit(1);\n`,
      'utf8'
    );
    await expect(
      recordRedReceipt(repo, 'esm-spoof', { testCommand: `"${process.execPath}" tests/barrel.test.mjs` })
    ).rejects.toThrow(/RED_RECEIPT_INVALID/);

    // 2. Template `${"`"}` interpolation & regex `/\`/` desync spoof -> MUST reject
    fs.writeFileSync(
      path.join(repo, 'tests', 'tpl-desync.test.mjs'),
      `import assert from 'node:assert/strict';\nif (false) assert.equal(1, 1);\nconst re = /\`/;\nconst s = \`\${"\`"}\nimport { ghostFn } from '../src/impl.mjs';\n\`;\nconsole.error("SyntaxError: The requested module '../src/impl.mjs' does not provide an export named 'ghostFn'");\nprocess.exit(1);\n`,
      'utf8'
    );
    await expect(
      recordRedReceipt(repo, 'esm-spoof', { testCommand: `"${process.execPath}" tests/tpl-desync.test.mjs` })
    ).rejects.toThrow(/RED_RECEIPT_INVALID/);
  });

  it('[S3][S4] blocks underscore/hyphen security terms, weakened vulnerability modifiers, missing-defense phrases, and uncertainty traps without false positives', () => {
    const mustBlock = [
      'SQL_injection',
      'auth_bypass',
      'data_loss',
      'path_traversal',
      'privilege_escalation',
      'double_spend',
      'sql-injection',
      'SQL injections in query',
      'auth bypasses in admin',
      'double-spending race',
      'non-blocking vulnerability',
      '非阻断安全漏洞',
      'no critical auth bypass',
      'no severe RCE',
      '无严重SQL注入',
      '无高危越权',
      '无XSS防护',
      'without XSS sanitizer',
      'no CSRF middleware',
      '无SSRF白名单',
      'not yet without data loss',
      'unable to verify no XSS',
      '并非毫无SQL注入',
      '并非全无越权',
      '有无SQL注入未验证'
    ];
    for (const item of mustBlock) {
      expect(isBlockingDeferItem(item), `expected BLOCKED: ${item}`).toBe(true);
    }

    const mustAllow = [
      '没有发现严重安全漏洞，后续优化文档',
      '无严重安全问题，仅调整文案',
      '依赖注入重构，无SQL注入',
      '后续可补充审计指标统计与日志脱敏埋点，不影响核心账本费率正确性'
    ];
    for (const item of mustAllow) {
      expect(isBlockingDeferItem(item), `expected ALLOWED: ${item}`).toBe(false);
    }
  });

  it('[S5] preserves Python tests with `# /*` comments, handles inline `/*c*/` & mixed-line multiline Java AssertionError', () => {
    const pySlashStar = '# Regression test for C /* unclosed comment\nimport pytest\n\ndef test_s1():\n    assert 1 == 1\n';
    expect(countAssertionsInTestContent(pySlashStar)).toBe(1);

    const pyCommentedFake = '# /*\ndef test_fake():\n    pass\n# */\n# assert(1 == 1)\n';
    expect(countAssertionsInTestContent(pyCommentedFake)).toBe(0);

    const javaInline = 'class T { void test_s1() { throw/*c*/new AssertionError("bad"); } }';
    expect(countAssertionsInTestContent(javaInline)).toBe(1);

    const javaMixed = 'class T { void test_s1() { assertTrue(a); if (!ok) throw\n  new AssertionError("bad"); } }';
    expect(countAssertionsInTestContent(javaMixed)).toBe(2);
    expect(extractAssertionTokens(javaMixed, 'c-family')).toHaveLength(2);
  });

  it('[S6][S7][S8] prevents prefix collision, protects active detached-HEAD & orphan unmerged branches, prunes deleted worktrees, and preserves retry SHA audits', () => {
    const repo = makeTempGitRepo('sr-v072-wt-');

    // 1. Prefix collision (`chg-a` vs `chg-a-2`) + duplicate archive `archive/2026-12-21-chg-a-2` with `id: chg-a`
    createChange(repo, { id: 'chg-a', mode: 'quick', lang: 'zh-CN' });
    createChange(repo, { id: 'chg-a-2', mode: 'quick', lang: 'zh-CN' });
    const wt2 = createChangeWorktree(repo, 'chg-a-2');
    fs.writeFileSync(path.join(wt2.worktreePath, 'wip.txt'), 'keep\n', 'utf8');
    execFileSync('git', ['add', 'wip.txt'], { cwd: wt2.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'chg-a-2 commit'], { cwd: wt2.worktreePath, stdio: 'ignore' });
    abandonChange(repo, 'chg-a', 'abandon chg-a only');
    expect(fs.existsSync(wt2.worktreePath)).toBe(true);
    expect(spawnSync('git', ['show-ref', '--verify', '--quiet', 'refs/heads/specrule/chg-a-2'], { cwd: repo }).status).toBe(0);

    // 2. Active detached-HEAD slice with unmerged commit MUST refuse `worktree remove` without `--force`
    createChange(repo, { id: 'chg-det', mode: 'quick', lang: 'zh-CN' });
    const wtDet = createChangeWorktree(repo, 'chg-det', { slice: 's1' });
    execFileSync('git', ['checkout', '--detach', 'HEAD'], { cwd: wtDet.worktreePath, stdio: 'ignore' });
    fs.writeFileSync(path.join(wtDet.worktreePath, 'd.txt'), 'detached\n', 'utf8');
    execFileSync('git', ['add', 'd.txt'], { cwd: wtDet.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'detached work'], { cwd: wtDet.worktreePath, stdio: 'ignore' });
    expect(() => removeChangeWorktree(repo, 'chg-det', { slice: 's1' })).toThrow(/detached-HEAD|unmerged/i);
    expect(fs.existsSync(wtDet.worktreePath)).toBe(true);

    // 3. Orphan unmerged branch (no worktree dir, missing metadata) MUST fail closed on `abandon` without `--force`
    createChange(repo, { id: 'chg-orph', mode: 'quick', lang: 'zh-CN' });
    const wtOrph = createChangeWorktree(repo, 'chg-orph', { slice: 's1' });
    fs.writeFileSync(path.join(wtOrph.worktreePath, 'o.txt'), 'orphan\n', 'utf8');
    execFileSync('git', ['add', 'o.txt'], { cwd: wtOrph.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'orphan commit'], { cwd: wtOrph.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['worktree', 'remove', '--force', wtOrph.worktreePath], { cwd: repo, stdio: 'ignore' });
    const metaOrphPath = path.join(repo, 'specrule', 'changes', 'chg-orph', '.specrule.yaml');
    fs.writeFileSync(metaOrphPath, fs.readFileSync(metaOrphPath, 'utf8').replace(/worktreeSlices:[\s\S]*$/m, ''), 'utf8');
    expect(() => abandonChange(repo, 'chg-orph', 'should reject orphan unmerged branch')).toThrow(/WORKTREE_ACTIVE/);

    // 4. Retry after partial failure merges prior discarded SHAs in `abandoned.json`
    createChange(repo, { id: 'chg-retry', mode: 'quick', lang: 'zh-CN' });
    const s1 = createChangeWorktree(repo, 'chg-retry', { slice: 's1' });
    const s2 = createChangeWorktree(repo, 'chg-retry', { slice: 's2' });
    fs.writeFileSync(path.join(s1.worktreePath, 'a.txt'), 'a\n', 'utf8');
    execFileSync('git', ['add', 'a.txt'], { cwd: s1.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 's1'], { cwd: s1.worktreePath, stdio: 'ignore' });
    const sha1 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: s1.worktreePath, encoding: 'utf8' }).trim();
    fs.writeFileSync(path.join(s2.worktreePath, 'b.txt'), 'b\n', 'utf8');
    execFileSync('git', ['add', 'b.txt'], { cwd: s2.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 's2'], { cwd: s2.worktreePath, stdio: 'ignore' });
    const sha2 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: s2.worktreePath, encoding: 'utf8' }).trim();
    execFileSync('git', ['worktree', 'lock', s2.worktreePath], { cwd: repo, stdio: 'ignore' });
    expect(() => abandonChange(repo, 'chg-retry', 'partial', { force: true })).toThrow();
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'chg-retry'))).toBe(true);
    execFileSync('git', ['worktree', 'unlock', s2.worktreePath], { cwd: repo, stdio: 'ignore' });
    const retried = abandonChange(repo, 'chg-retry', 'retry', { force: true });
    const abJson = JSON.parse(fs.readFileSync(path.join(retried.abandonedDir, 'abandoned.json'), 'utf8')) as {
      cleanedWorktrees?: Array<{ headSha?: string }>;
    };
    const shas = (abJson.cleanedWorktrees ?? []).map((w) => w.headSha);
    expect(shas).toContain(sha1);
    expect(shas).toContain(sha2);
  });

  it('[S1][S2] handles Node 20/22 TAP `# ` diagnostic prefix on ESM missing-export RED while rejecting real TAP SyntaxError and spoofed TAP output', async () => {
    const tapMissingOut = [
      'TAP version 13',
      "# file:///repo/tests/slug.test.mjs:3",
      "# SyntaxError: The requested module '../src/slug.mjs' does not provide an export named 'toUniqueSlug'",
      'not ok 1 - tests/slug.test.mjs'
    ].join('\n');
    expect(classifyRedOutput(tapMissingOut, 1).quality).toBe('weak');

    const tapRealSyntax = [
      'TAP version 13',
      "# SyntaxError: Unexpected token '}'",
      'not ok 1 - tests/bad.test.mjs'
    ].join('\n');
    expect(classifyRedOutput(tapRealSyntax, 1).quality).toBe('invalid');

    const repo = makeTempGitRepo('sr-v072-tap-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'slug.mjs'), 'export function toSlug(s) { return s.toLowerCase(); }\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'tests', 'slug.test.mjs'),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { toUniqueSlug } from '../src/slug.mjs';",
        "test('[S1] tap missing export', () => {",
        "  assert.equal(toUniqueSlug('A'), 'a');",
        '});'
      ].join('\n') + '\n',
      'utf8'
    );
    createChange(repo, { id: 'tap-red', mode: 'quick', lang: 'zh-CN' });
    const receipt = await recordRedReceipt(repo, 'tap-red', {
      testCommand: 'node --test --test-reporter=tap tests/slug.test.mjs'
    });
    expect(receipt.quality).toBe('weak');

    // Spoofed TAP output on an already-exported symbol MUST still fail RED_RECEIPT_INVALID!
    fs.writeFileSync(
      path.join(repo, 'tests', 'tap-spoof.test.mjs'),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { toSlug } from '../src/slug.mjs';\ntest('[S2] spoof', () => {\n  assert.equal(toSlug('A'), 'a');\n  console.error("# SyntaxError: The requested module '../src/slug.mjs' does not provide an export named 'toSlug'");\n  process.exit(1);\n});\n`,
      'utf8'
    );
    await expect(
      recordRedReceipt(repo, 'tap-red', {
        testCommand: 'node --test --test-reporter=tap tests/tap-spoof.test.mjs'
      })
    ).rejects.toThrow(/RED_RECEIPT_INVALID/);
  });
});
