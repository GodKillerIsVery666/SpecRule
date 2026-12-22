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
import { parseTrustedBaseRedSpecialization, recordRedReceipt } from '../src/core/red-receipt.js';
import { parseDeltaSpec, parseLivingSpec } from '../src/core/spec-parser.js';
import {
  getDefaultTrustStorePath,
  isCommandSetTrusted,
  trustVerificationCommands
} from '../src/core/trust.js';
import { readChangeMetadata, validateChange } from '../src/core/validator.js';
import {
  createChangeWorktree,
  mergeChangeWorktree,
  removeChangeWorktree
} from '../src/core/worktree-manager.js';

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function initGitRepo(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
}

function commitAll(dir: string, msg: string): void {
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', msg], { cwd: dir, stdio: 'ignore' });
}

function initSpecRuleRepo(
  prefix: string,
  opts: { testCommand?: string; mode?: 'full' | 'quick'; lang?: 'zh-CN' | 'en' } = {}
): string {
  const repo = makeTempDir(prefix);
  initGitRepo(repo);
  fs.mkdirSync(path.join(repo, 'specrule', 'specs'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'specrule', 'changes'), { recursive: true });
  const cfg = createDefaultConfig({
    language: opts.lang ?? 'zh-CN',
    defaultMode: opts.mode ?? 'full',
    tools: ['claude-code']
  });
  cfg.verification.testCommand = opts.testCommand ?? 'node --test';
  saveConfig(repo, cfg);
  return repo;
}

function captureCliOutput() {
  const logs: string[] = [];
  const errs: string[] = [];
  const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  });
  const errSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errs.push(args.map(String).join(' '));
  });
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    errs.push(args.map(String).join(' '));
  });
  return {
    logs,
    errs,
    combined: () => `${logs.join('\n')}\n${errs.join('\n')}`,
    restore: () => {
      logSpy.mockRestore();
      errSpy.mockRestore();
      warnSpy.mockRestore();
    }
  };
}

afterEach(() => {
  process.exitCode = undefined;
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
    try {
      fs.rmSync(`${dir}-worktrees`, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  }
});

describe('v0.7.3 cross-model hardening', () => {
  // ---------------------------------------------------------------------------
  // Fix 1: First-class Invariant preservation + flexible deterministic RENAMED
  // ---------------------------------------------------------------------------
  it('[S1] preserves single-line & multi-line Invariants across REMOVED/MODIFIED last requirement and parses flexible RENAMED + ## Invariants', () => {
    const baseLiving = `# Living Spec: cart

## Requirements

### Requirement: 购物车加购校验
系统 MUST 校验单品加购数量不超过上限 5。

#### Scenario: [C1] 合法数量
- **WHEN** 数量为 1..5
- **THEN** 返回原数量

### Requirement: 优惠券折扣计算
系统 MUST 支持 0..50 整数百分比折扣。

#### Scenario: [C3] 合法折扣
- **WHEN** 折扣为 10%
- **THEN** 返回 900

### Requirement: 废弃积分抵扣
旧版积分按 1:1 抵扣。

#### Scenario: [C4] 旧版积分
- **WHEN** 传入积分 100
- **THEN** 扣减 100

### Invariant: 购物车总价（整数分）恒满足 totalCents >= 0 且单品数量始终为正整数。

### Invariant:
- 任何商品折扣不得产生负总价
- 所有金额字段恒为整数分
`;

    // parseLivingSpec MUST NOT swallow trailing ### Invariant: blocks into last requirement body
    const parsedLiving = parseLivingSpec(baseLiving);
    expect(parsedLiving.requirements).toHaveLength(3);
    const lastReq = parsedLiving.requirements[2]!;
    expect(lastReq.name).toBe('废弃积分抵扣');
    expect(lastReq.body).not.toContain('### Invariant:');

    // Delta removes the last requirement, renames using bold/asterisk/bare forms, modifies renamed target, and adds ## Invariants
    const delta = `# Delta Spec: cart

## RENAMED Requirements

- **FROM**: \`### Requirement: 优惠券折扣计算\`
* **TO**：\`### Requirement: 促销折扣计算\`

## MODIFIED Requirements

### Requirement: 购物车加购校验
系统 MUST 校验单品加购数量不超过上限 3。

#### Scenario: [S1] 上限收紧为 3
- **WHEN** 数量为 4
- **THEN** 抛出 \`QTY_LIMIT_EXCEEDED\`

### Requirement: 促销折扣计算
系统 MUST 支持 0..60 整数百分比折扣。

#### Scenario: [S2] 折扣上限扩展至 60
- **WHEN** 折扣为 60%
- **THEN** 返回 400

## REMOVED Requirements

### Requirement: 废弃积分抵扣
**Reason**: 已由统一促销折扣体系取代。
**Migration**: 改用 \`applyCouponDiscount\`。

## Invariants

### Invariant: 购物车总价（整数分）恒满足 totalCents >= 0 且单品数量始终为正整数。
### Invariant: 促销折扣百分比严格落在整数区间 [0, 60]。
`;

    const merged = mergeDeltaSpec(baseLiving, delta, 'cart');
    expect(merged.errors).toEqual([]);
    expect(merged.warnings.filter((w) => /unrecognized H2/i.test(w))).toEqual([]);
    expect(merged.stats.renamed).toBe(1);
    expect(merged.stats.removed).toBe(1);
    expect(merged.stats.modified).toBe(2);

    // ALL baseline invariants survive REMOVED of the last requirement, original text kept, NFKC deduplicated
    expect(merged.mergedMarkdown).toContain('### Requirement: 促销折扣计算');
    expect(merged.mergedMarkdown).not.toContain('### Requirement: 优惠券折扣计算');
    expect(merged.mergedMarkdown).not.toContain('### Requirement: 废弃积分抵扣');
    expect(merged.mergedMarkdown).toContain(
      '### Invariant: 购物车总价（整数分）恒满足 totalCents >= 0 且单品数量始终为正整数。'
    );
    expect(merged.mergedMarkdown).toContain('- 任何商品折扣不得产生负总价');
    expect(merged.mergedMarkdown).toContain('- 所有金额字段恒为整数分');
    expect(merged.mergedMarkdown).toContain('### Invariant: 促销折扣百分比严格落在整数区间 [0, 60]。');
    // Duplicate invariant from delta MUST NOT appear twice
    const dupMatches = merged.mergedMarkdown.match(/购物车总价（整数分）恒满足 totalCents >= 0/g) ?? [];
    expect(dupMatches).toHaveLength(1);

    // Also verify bare FROM:/TO: without leading bullet works deterministically
    const bareDelta = `## RENAMED Requirements\n\nFROM: "购物车加购校验"\nTO: "加购数量上限校验"\n`;
    const bareParsed = parseDeltaSpec(bareDelta);
    expect(bareParsed.renamed).toHaveLength(1);
    expect(bareParsed.renamed[0]!.from).toBe('购物车加购校验');
    expect(bareParsed.renamed[0]!.to).toBe('加购数量上限校验');
  });

  it('[S2] keeps fenced/indented pseudo-Invariant inside requirement body and fails explicitly on malformed/unparseable RENAMED', () => {
    const fencedAndIndented = `# Living Spec: docs

## Requirements

### Requirement: 文档示例渲染
系统 MUST 原样保留代码块示例。

\`\`\`markdown
### Invariant: 围栏内伪不变量不得截断正文
\`\`\`

~~~md
### 不变量: 波浪围栏内伪不变量不得截断正文
~~~

    ### Invariant: 4空格缩进代码块内伪不变量不得截断正文

#### Scenario: [D1] 代码块保留
- **WHEN** 渲染含代码块的需求正文
- **THEN** 围栏与缩进代码均保持在正文内

### Invariant: 真实顶层不变量必须独立保留。
`;

    const parsed = parseLivingSpec(fencedAndIndented);
    expect(parsed.requirements).toHaveLength(1);
    const req = parsed.requirements[0]!;
    expect(req.body).toContain('### Invariant: 围栏内伪不变量不得截断正文');
    expect(req.body).toContain('### 不变量: 波浪围栏内伪不变量不得截断正文');
    expect(req.body).toContain('    ### Invariant: 4空格缩进代码块内伪不变量不得截断正文');
    expect(req.body).not.toContain('真实顶层不变量必须独立保留');
    expect(req.scenarios).toHaveLength(1);

    // 1. Dangling FROM without matching TO MUST produce explicit error with line number
    const danglingRename = `## RENAMED Requirements\n\n- FROM: 旧名称\n`;
    const danglingRes = mergeDeltaSpec(fencedAndIndented, danglingRename, 'docs');
    expect(danglingRes.errors.length).toBeGreaterThan(0);
    expect(danglingRes.errors.join('\n')).toMatch(/FROM.*TO|RENAMED|line\s*\d+/i);

    // 2. Non-empty RENAMED section that parses to 0 pairs MUST NOT silently return 0 renamed
    const unparseableRename = `## RENAMED Requirements\n\n- 把 旧名称 改为 新名称\n`;
    const unparseableRes = mergeDeltaSpec(fencedAndIndented, unparseableRename, 'docs');
    expect(unparseableRes.errors.length).toBeGreaterThan(0);
    expect(unparseableRes.errors.join('\n')).toMatch(/RENAMED|line\s*\d+/i);

    // 3. validateChange MUST block on malformed RENAMED delta
    const repo = initSpecRuleRepo('sr-v073-s2-');
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'docs'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'specrule', 'specs', 'docs', 'spec.md'), fencedAndIndented, 'utf8');
    createChange(repo, { id: 'bad-rename', mode: 'full', capability: 'docs', noTasks: true, lang: 'zh-CN' });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'bad-rename', 'proposal.md'),
      '# Proposal: bad-rename\n\n## Why\nTest rename error.\n\n## What Changes\n- Rename test.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'bad-rename', 'specs', 'docs', 'spec.md'),
      `# Delta Spec: docs\n\n## RENAMED Requirements\n\n- 畸形重命名行没有配对格式\n`,
      'utf8'
    );
    const val = validateChange(repo, 'bad-rename');
    expect(val.valid).toBe(false);
    expect(val.issues.some((i) => i.severity === 'error' && /RENAMED|FROM/i.test(i.message))).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // Fix 2: Windows long-path (>260 chars) worktree create/merge/remove + 5-guard safety + stash warning
  // ---------------------------------------------------------------------------
  it('[S3] creates, merges (--clean), removes worktrees over >260-char deep paths and supports idempotent merge --clean retry', () => {
    const outer = makeTempDir('sr-v073-s3-');
    // Pad parent dirs dynamically so initial `repo` stays <248 chars on Windows while linked
    // worktree deepest file ALWAYS exceeds 260 chars across Windows, macOS, and Ubuntu `/tmp`.
    const padBudget = Math.max(0, 165 - outer.length);
    const segA = 'p'.repeat(Math.min(90, Math.ceil(padBudget / 2)));
    const segB = 'q'.repeat(Math.min(90, Math.floor(padBudget / 2)));
    const deepParent = segA && segB ? path.join(outer, segA, segB) : segA ? path.join(outer, segA) : outer;
    const repo = path.join(deepParent, 'longpath-repo');
    initGitRepo(repo);
    fs.mkdirSync(path.join(repo, 'specrule', 'specs'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule', 'changes'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.claude', 'skills', 'specrule-execute', 'references'), {
      recursive: true
    });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, '.claude', 'skills', 'specrule-execute', 'references', 'implementer-prompt.md'),
      '# deep nested adapter prompt\n',
      'utf8'
    );
    fs.writeFileSync(path.join(repo, 'src', 'tax.ts'), 'export const tax = 0;\n', 'utf8');
    const cfg = createDefaultConfig({ language: 'zh-CN', defaultMode: 'full', tools: ['claude-code'] });
    saveConfig(repo, cfg);
    commitAll(repo, 'init deep path repo');

    createChange(repo, { id: 'lp-chg', mode: 'full', capability: 'pricing', noTasks: true, lang: 'zh-CN' });
    const created = createChangeWorktree(repo, 'lp-chg', {
      slice: 'tax',
      touchGlobs: ['src/tax.ts']
    });
    const deepestWtFile = path.join(
      created.worktreePath,
      '.claude',
      'skills',
      'specrule-execute',
      'references',
      'implementer-prompt.md'
    );
    expect(deepestWtFile.length).toBeGreaterThan(260);
    expect(fs.existsSync(deepestWtFile)).toBe(true);

    // Edit & commit strictly inside slice worktree
    fs.writeFileSync(path.join(created.worktreePath, 'src', 'tax.ts'), 'export const tax = 42;\n', 'utf8');
    commitAll(created.worktreePath, 'feat(tax): set tax=42');

    const merged = mergeChangeWorktree(repo, 'lp-chg', { slice: 'tax', clean: true });
    expect(merged.merged).toBe(true);
    expect(merged.cleaned).toBe(true);
    expect(fs.existsSync(created.worktreePath)).toBe(false);
    expect(fs.readFileSync(path.join(repo, 'src', 'tax.ts'), 'utf8')).toContain('42');

    // Idempotent retry: create slice 2, manually merge branch into main while worktree remains, then re-run merge --clean!
    const created2 = createChangeWorktree(repo, 'lp-chg', {
      slice: 'disc',
      touchGlobs: ['src/tax.ts']
    });
    fs.writeFileSync(path.join(created2.worktreePath, 'src', 'tax.ts'), 'export const tax = 99;\n', 'utf8');
    commitAll(created2.worktreePath, 'feat(disc): set tax=99');
    // Simulate prior merge that succeeded before cleanup failed
    execFileSync('git', ['merge', '--no-ff', created2.branch, '-m', 'pre-merged'], {
      cwd: repo,
      stdio: 'ignore'
    });
    const retryMerged = mergeChangeWorktree(repo, 'lp-chg', { slice: 'disc', clean: true });
    expect(retryMerged.merged).toBe(true);
    expect(retryMerged.cleaned).toBe(true);
    expect(fs.existsSync(created2.worktreePath)).toBe(false);
  });

  it('[S4] refuses unsafe worktree removals (dirty/external-symlink) and warns against `git stash -u` on dirty primary worktree', () => {
    const repo = initSpecRuleRepo('sr-v073-s4-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'tax.ts'), 'export const a = 1;\n', 'utf8');
    commitAll(repo, 'init');

    createChange(repo, { id: 'guard-wt', mode: 'full', capability: 'pricing', noTasks: true, lang: 'zh-CN' });
    const wt = createChangeWorktree(repo, 'guard-wt', { slice: 'tax', touchGlobs: ['src/tax.ts'] });
    fs.writeFileSync(path.join(wt.worktreePath, 'src', 'tax.ts'), 'export const a = 2;\n', 'utf8');
    commitAll(wt.worktreePath, 'slice commit');

    // 1. Primary worktree dirty file MUST trigger safe warning forbidding `git stash -u` and suggesting `git stash push --`
    fs.writeFileSync(path.join(repo, 'Cargo.lock'), '# lock\n', 'utf8');
    let dirtyErr = '';
    try {
      mergeChangeWorktree(repo, 'guard-wt', { slice: 'tax', clean: true });
    } catch (err) {
      dirtyErr = err instanceof Error ? err.message : String(err);
    }
    expect(dirtyErr).toContain('Cargo.lock');
    expect(dirtyErr).toMatch(/git stash push --/i);
    expect(dirtyErr).toMatch(/git stash -u/i);
    fs.unlinkSync(path.join(repo, 'Cargo.lock'));

    // 2. Dirty slice worktree MUST be refused without --force
    fs.writeFileSync(path.join(wt.worktreePath, 'src', 'tax.ts'), 'export const a = 3;\n', 'utf8');
    expect(() => removeChangeWorktree(repo, 'guard-wt', { slice: 'tax' })).toThrow(/dirty worktree/i);

    // 3. External symlink hijacking recorded worktree path MUST NEVER be deleted even with --force
    const victimDir = makeTempDir('sr-v073-victim-');
    fs.writeFileSync(path.join(victimDir, 'precious.txt'), 'DO_NOT_DELETE\n', 'utf8');
    // Remove legit worktree first, then replace with symlink pointing to victimDir
    removeChangeWorktree(repo, 'guard-wt', { slice: 'tax', force: true });
    const siblingBase = path.join(path.dirname(repo), `${path.basename(repo)}-worktrees`);
    fs.mkdirSync(siblingBase, { recursive: true });
    const spoofPath = path.join(siblingBase, 'guard-wt-spoof');
    fs.symlinkSync(victimDir, spoofPath, process.platform === 'win32' ? 'junction' : 'dir');
    const metaPath = path.join(repo, 'specrule', 'changes', 'guard-wt', '.specrule.yaml');
    const meta = readChangeMetadata(path.join(repo, 'specrule', 'changes', 'guard-wt'), 'guard-wt');
    meta.worktreeSlices = {
      spoof: { worktree: spoofPath, branch: 'specrule/guard-wt-spoof' }
    };
    fs.writeFileSync(metaPath, YAML.stringify(meta, { indent: 2 }), 'utf8');
    expect(() => removeChangeWorktree(repo, 'guard-wt', { slice: 'spoof', force: true })).toThrow();
    expect(fs.existsSync(path.join(victimDir, 'precious.txt'))).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // Fix 3: Keep v0.7.1 external node_modules containment + 3-state actionable Fix diagnostics
  // ---------------------------------------------------------------------------
  it('[S5] preserves strict external node_modules rejection and outputs 3-state actionable Fix with --test preserved', async () => {
    const outer = makeTempDir('sr-v073-s5-');
    const extNm = path.join(outer, 'external-nm');
    fs.mkdirSync(path.join(extNm, 'vitest'), { recursive: true });
    fs.writeFileSync(path.join(extNm, 'vitest', 'package.json'), JSON.stringify({ name: 'vitest' }), 'utf8');
    fs.writeFileSync(path.join(extNm, 'vitest', 'vitest.mjs'), 'console.log("fake");\n', 'utf8');

    const repo = initSpecRuleRepo('sr-v073-s5-repo-', { testCommand: 'npx vitest run' });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'tests', 'cart.test.ts'), 'export {};\n', 'utf8');
    fs.symlinkSync(extNm, path.join(repo, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    commitAll(repo, 'init');

    createChange(repo, { id: 'diag-red', mode: 'full', capability: 'cart', noTasks: true, lang: 'zh-CN' });

    // State 1: config itself NOT yet trusted
    const cap1 = captureCliOutput();
    try {
      await runVerifyCommand('diag-red', {
        cwd: repo,
        red: true,
        test: 'npx vitest run tests/cart.test.ts'
      });
    } finally {
      cap1.restore();
    }
    expect(process.exitCode).toBe(3);
    expect(cap1.combined()).toContain('VERIFY_COMMANDS_UNTRUSTED');
    expect(cap1.combined()).toContain('--test "npx vitest run tests/cart.test.ts"');

    // Now trust configured `npx vitest run`!
    trustVerificationCommands(repo, ['npx vitest run']);
    // Security baseline from v0.7.1 MUST stay 100% intact (external junction MUST return null!)
    expect(
      parseTrustedBaseRedSpecialization(repo, 'npx vitest run tests/cart.test.ts', 'npx vitest run')
    ).toBeNull();

    // State 2: config IS trusted, but external-symlink node_modules blocked safe specialization
    process.exitCode = undefined;
    const cap2 = captureCliOutput();
    try {
      await runVerifyCommand('diag-red', {
        cwd: repo,
        red: true,
        test: 'npx vitest run tests/cart.test.ts'
      });
    } finally {
      cap2.restore();
    }
    expect(process.exitCode).toBe(3);
    const out2 = cap2.combined();
    expect(out2).toContain('VERIFY_COMMANDS_UNTRUSTED');
    expect(out2).toMatch(/symlink|junction|node_modules/i);
    expect(out2).toContain('--test "npx vitest run tests/cart.test.ts"');

    // State 3: config IS trusted, custom CLI --test override (non-vitest arbitrary command)
    process.exitCode = undefined;
    const cap3 = captureCliOutput();
    try {
      await runVerifyCommand('diag-red', {
        cwd: repo,
        red: true,
        test: 'custom-runner tests/cart.test.ts',
        json: true
      });
    } finally {
      cap3.restore();
    }
    expect(process.exitCode).toBe(3);
    const parsed3 = JSON.parse(cap3.logs.join('\n')) as {
      error: { code: string; fix: string; reason?: string };
    };
    expect(parsed3.error.code).toBe('VERIFY_COMMANDS_UNTRUSTED');
    expect(parsed3.error.fix).toContain('--test "custom-runner tests/cart.test.ts"');
    expect(parsed3.error.reason).toBe('cli_override_untrusted');
  });

  it('[S6] rejects injected/flag-bypass --red --test without --trust and never persists one-shot CLI --test overrides', async () => {
    const repo = initSpecRuleRepo('sr-v073-s6-', { testCommand: 'node --test' });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'a.mjs'), 'export const val = 0;\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'tests', 'a.test.mjs'),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { val } from '../src/a.mjs';\ntest('[S1] fails first', () => { assert.equal(val, 1); });\n`,
      'utf8'
    );
    commitAll(repo, 'init');
    trustVerificationCommands(repo, ['node --test']);
    createChange(repo, { id: 'trust-no-persist', mode: 'full', capability: 'core', noTasks: true, lang: 'zh-CN' });

    // Shell metachar injection MUST be rejected without --trust
    const capInj = captureCliOutput();
    try {
      await runVerifyCommand('trust-no-persist', {
        cwd: repo,
        red: true,
        test: 'node --test tests/a.test.mjs && echo pwned'
      });
    } finally {
      capInj.restore();
    }
    expect(process.exitCode).toBe(3);

    // One-shot `--red --trust --test` MUST NOT persist the ad-hoc command to trusted-commands.json
    const adHocCmd = `${process.execPath} --test --test-reporter=spec tests/a.test.mjs`;
    process.exitCode = undefined;
    const capOneShot = captureCliOutput();
    try {
      await runVerifyCommand('trust-no-persist', {
        cwd: repo,
        red: true,
        trust: true,
        test: adHocCmd
      });
    } finally {
      capOneShot.restore();
    }
    expect(process.exitCode).toBeUndefined();
    expect(isCommandSetTrusted(repo, [adHocCmd], getDefaultTrustStorePath())).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // Fix 4: Non-destructive `finish` review reuse + deduped append of `--notes`
  // ---------------------------------------------------------------------------
  it('[S7] preserves existing passing same-fingerprint review notes in `finish` and dedup-appends explicit --notes', async () => {
    const repo = initSpecRuleRepo('sr-v073-s7-', { testCommand: 'node --test' });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'calc.mjs'), 'export function add(a, b) { return 0; }\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'tests', 'calc.test.mjs'),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/calc.mjs';\ntest('[S1] adds numbers', () => { assert.equal(add(2, 3), 5); });\ntest('[S2] handles negative', () => { assert.equal(add(-2, 1), -1); });\n`,
      'utf8'
    );
    commitAll(repo, 'init');
    trustVerificationCommands(repo, ['node --test']);

    // Case A: Preserve rich review notes without --notes
    createChange(repo, { id: 'keep-notes', mode: 'full', capability: 'calc', noTasks: true, lang: 'zh-CN' });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'keep-notes', 'proposal.md'),
      '# Proposal: keep-notes\n\n## Why\nPreserve detailed review notes.\n\n## What Changes\n- Implement add().\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'keep-notes', 'specs', 'calc', 'spec.md'),
      `# Delta Spec: calc\n\n## ADDED Requirements\n\n### Requirement: 加法运算\n系统 MUST 返回两数之和。\n\n#### Scenario: [S1] 正数相加\n- **WHEN** 传入 2 与 3\n- **THEN** 返回 5\n\n#### Scenario: [S2] 负数边界\n- **WHEN** 传入 -2 与 1\n- **THEN** 返回 -1\n\n### Invariant: 纯函数无副作用。\n`,
      'utf8'
    );
    await recordRedReceipt(repo, 'keep-notes', { testCommand: 'node --test tests/calc.test.mjs' });
    fs.writeFileSync(path.join(repo, 'src', 'calc.mjs'), 'export function add(a, b) { return a + b; }\n', 'utf8');

    const richNotes = 'Stage1 规范全匹配；Stage2 边界与溢出核验通过，保留详细审查结论。';
    const capV = captureCliOutput();
    try {
      await runVerifyCommand('keep-notes', { cwd: repo });
    } finally {
      capV.restore();
    }
    expect(process.exitCode).toBeUndefined();
    recordChangeReview(repo, 'keep-notes', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'standard',
      reviewer: 'host',
      notes: richNotes
    });

    const capF = captureCliOutput();
    try {
      await runFinishCommand('keep-notes', { cwd: repo, json: true });
    } finally {
      capF.restore();
    }
    expect(process.exitCode).toBeUndefined();
    const resA = JSON.parse(capF.logs.join('\n')) as {
      finished: boolean;
      review: { notes?: string; tier?: string; reviewer?: string };
      archiveDir: string;
    };
    expect(resA.finished).toBe(true);
    expect(resA.review.notes).toBe(richNotes);
    expect(resA.review.notes).not.toContain('SECOND_PASS: skipped');
    const archivedMeta = readChangeMetadata(path.join(repo, resA.archiveDir), 'keep-notes');
    expect(archivedMeta.review?.notes).toBe(richNotes);

    // Case B: Explicit --notes appends monotonically (deduping identical note text)
    createChange(repo, { id: 'append-notes', mode: 'full', capability: 'calc', noTasks: true, lang: 'zh-CN' });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'append-notes', 'proposal.md'),
      '# Proposal: append-notes\n\n## Why\nVerify monotonic append.\n\n## What Changes\n- Add sub().\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'append-notes', 'specs', 'calc', 'spec.md'),
      `# Delta Spec: calc\n\n## ADDED Requirements\n\n### Requirement: 减法运算\n系统 MUST 返回两数之差。\n\n#### Scenario: [S1] 正数相减\n- **WHEN** 传入 5 与 3\n- **THEN** 返回 2\n\n#### Scenario: [S2] 负数结果\n- **WHEN** 传入 1 与 4\n- **THEN** 返回 -3\n\n### Invariant: 纯函数无副作用。\n`,
      'utf8'
    );
    fs.appendFileSync(
      path.join(repo, 'tests', 'calc.test.mjs'),
      `test('[S1] subtracts', () => { assert.equal(add(5, -3), 2); });\ntest('[S2] neg diff', () => { assert.equal(add(1, -4), -3); });\n`,
      'utf8'
    );
    const capV2 = captureCliOutput();
    try {
      await runVerifyCommand('append-notes', { cwd: repo, allowNoRed: 'pure test extension for notes append' });
    } finally {
      capV2.restore();
    }
    expect(process.exitCode).toBeUndefined();
    const baseNote = '初审详细记录：边界全部核验';
    recordChangeReview(repo, 'append-notes', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'light',
      reviewer: 'host',
      notes: baseNote
    });

    const capF2 = captureCliOutput();
    try {
      await runFinishCommand('append-notes', {
        cwd: repo,
        notes: '追加复核：性能无回归',
        json: true
      });
    } finally {
      capF2.restore();
    }
    expect(process.exitCode).toBeUndefined();
    const resB = JSON.parse(capF2.logs.join('\n')) as {
      finished: boolean;
      review: { notes?: string };
    };
    expect(resB.finished).toBe(true);
    expect(resB.review.notes).toContain(baseNote);
    expect(resB.review.notes).toContain('追加复核：性能无回归');
    expect((resB.review.notes ?? '').length).toBeGreaterThanOrEqual(baseNote.length);
  });

  it('[S8] refuses to reuse stale-artifact, lower-tier, or unprobed strict review in `finish`', async () => {
    const repo = initSpecRuleRepo('sr-v073-s8-', { testCommand: 'node --test' });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'util.mjs'), 'export const x = 1;\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'tests', 'util.test.mjs'),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { x } from '../src/util.mjs';\ntest('[S1] x ok', () => { assert.equal(x, 1); });\ntest('[S2] x non-zero', () => { assert.notEqual(x, 0); });\n`,
      'utf8'
    );
    commitAll(repo, 'init');
    trustVerificationCommands(repo, ['node --test']);

    createChange(repo, { id: 'stale-art', mode: 'full', capability: 'util', noTasks: true, lang: 'zh-CN' });
    const propPath = path.join(repo, 'specrule', 'changes', 'stale-art', 'proposal.md');
    fs.writeFileSync(propPath, '# Proposal: stale-art\n\n## Why\nTest stale artifact.\n\n## What Changes\n- v1.\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'stale-art', 'specs', 'util', 'spec.md'),
      `# Delta Spec: util\n\n## ADDED Requirements\n\n### Requirement: 工具常量\n系统 MUST 导出非零常量。\n\n#### Scenario: [S1] 常量为 1\n- **WHEN** 读取 x\n- **THEN** 返回 1\n\n#### Scenario: [S2] 拒绝 0\n- **WHEN** 比较 x 与 0\n- **THEN** 不相等\n\n### Invariant: x !== 0。\n`,
      'utf8'
    );
    const capV = captureCliOutput();
    try {
      await runVerifyCommand('stale-art', { cwd: repo, allowNoRed: 'testing stale review detection' });
    } finally {
      capV.restore();
    }
    const staleNote = 'STALE_OLD_REVIEW_NOTE_MUST_NOT_BE_REUSED';
    recordChangeReview(repo, 'stale-art', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'light',
      reviewer: 'host',
      notes: staleNote
    });

    // Mutate proposal.md AFTER review -> artifactsFingerprint changes -> old review MUST NOT be reused!
    fs.writeFileSync(
      propPath,
      '# Proposal: stale-art\n\n## Why\nTest stale artifact (edited post-review).\n\n## What Changes\n- v2.\n',
      'utf8'
    );
    const capF = captureCliOutput();
    try {
      await runFinishCommand('stale-art', { cwd: repo, json: true });
    } finally {
      capF.restore();
    }
    expect(process.exitCode).toBeUndefined();
    const res = JSON.parse(capF.logs.join('\n')) as {
      finished: boolean;
      review: { notes?: string };
    };
    expect(res.finished).toBe(true);
    expect(res.review.notes).not.toBe(staleNote);
    expect(res.review.notes).toContain('SECOND_PASS: skipped');

    // Also test strict tier: forged/stale strict review WITHOUT valid probe MUST still block with PROBE_EVIDENCE_REQUIRED!
    fs.mkdirSync(path.join(repo, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'src', 'auth', 'token.mjs'),
      'export async function verifyJwt(t) { return Boolean(t); }\n',
      'utf8'
    );
    createChange(repo, { id: 'strict-no-probe', mode: 'full', capability: 'auth', noTasks: true, lang: 'zh-CN' });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'strict-no-probe', 'proposal.md'),
      '# Proposal: strict-no-probe\n\n## Why\nAuth check.\n\n## What Changes\n- verifyJwt.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'strict-no-probe', 'specs', 'auth', 'spec.md'),
      `# Delta Spec: auth\n\n## ADDED Requirements\n\n### Requirement: 鉴权校验\n系统 MUST 校验令牌。\n\n#### Scenario: [S1] 合法令牌通过\n- **WHEN** 传入非空令牌\n- **THEN** 返回 true\n\n#### Scenario: [S2] 空令牌拒绝\n- **WHEN** 传入空串\n- **THEN** 返回 false\n\n### Invariant: 令牌校验绝不放行空串。\n`,
      'utf8'
    );
    const capVs = captureCliOutput();
    try {
      await runVerifyCommand('strict-no-probe', { cwd: repo, allowNoRed: 'testing strict gate' });
    } finally {
      capVs.restore();
    }
    const capFs = captureCliOutput();
    try {
      await runFinishCommand('strict-no-probe', { cwd: repo, json: true });
    } finally {
      capFs.restore();
    }
    expect(process.exitCode).toBe(2);
    const resStrict = JSON.parse(capFs.logs.join('\n')) as {
      finished: boolean;
      strictProbeRequired?: boolean;
    };
    expect(resStrict.finished).toBe(false);
    expect(resStrict.strictProbeRequired).toBe(true);
  });
});
