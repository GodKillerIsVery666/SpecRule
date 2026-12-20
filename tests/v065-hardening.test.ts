import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installToolAdapters, uninstallToolAdapters } from '../src/adapters/installer.js';
import { getToolById } from '../src/adapters/registry.js';
import * as changeManagerMod from '../src/core/change-manager.js';
import {
  createChange,
  upgradeChangeMode
} from '../src/core/change-manager.js';
import { loadConfig } from '../src/core/config.js';
import { isSpecRuleError } from '../src/core/errors.js';
import * as pathsMod from '../src/core/paths.js';
import { computeReviewPlan, writeReviewBriefFile } from '../src/core/review-planner.js';
import { scanScenarioTraceability } from '../src/core/traceability.js';
import { trustVerificationCommands } from '../src/core/trust.js';
import { readChangeMetadata, validateChange } from '../src/core/validator.js';
import { listChangeWorktrees as listWorktrees } from '../src/core/worktree-manager.js';

const tempDirs: string[] = [];
const binPath = path.resolve(process.cwd(), 'bin', 'specrule.js');

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initGitRepo(dir: string, quotepath = false): void {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir, stdio: 'ignore' });
  if (quotepath) {
    execFileSync('git', ['config', 'core.quotepath', 'true'], { cwd: dir, stdio: 'ignore' });
  }
}

function commitAll(dir: string, msg: string): void {
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', msg], { cwd: dir, stdio: 'ignore' });
}

function writeSpecRuleConfig(dir: string, testCommand = 'node -e "process.exit(0)"'): void {
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'specrule', 'config.yaml'),
    `language: zh-CN\ntools:\n  - claude\nworkflow:\n  defaultMode: full\nverification:\n  testCommand: ${JSON.stringify(testCommand)}\n`,
    'utf8'
  );
  trustVerificationCommands(dir, [testCommand]);
}

function runBin(cwd: string, args: string[]) {
  return spawnSync(process.execPath, [binPath, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' }
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore Windows transient handle
    }
  }
});

describe('v0.6.5 hardening — escalation, Unicode capabilities, Python docstrings, clean uninstall & stale hints', () => {
  it('[S1] quick->full exit 4 migrates micro spec without empty tasks.md, fixes contradictory hint, records escalation audit, and rejects blank --allow-no-red', () => {
    const dir = makeTempDir('sr-v065-s1-');
    initGitRepo(dir);
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'auth', 'tokenCache.ts'), 'export const ttl = 1;\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'tests', 'tokenCache.test.ts'),
      `// [S1] ttl check\n// [S2] boundary check\nit('[S1] rejects bad ttl', () => {});\nit('[S2] expires at boundary', () => {});\n`,
      'utf8'
    );
    writeSpecRuleConfig(dir);
    commitAll(dir, 'init');

    createChange(dir, { id: 'fix-ttl', mode: 'quick', lang: 'zh-CN' });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'fix-ttl', 'spec.md'),
      `# Quick Spec: fix-ttl

#### Scenario [S1]: 拒绝非正 TTL
- **GIVEN** 初始缓存
- **WHEN** 传入 ttl <= 0
- **THEN** 抛出异常

#### Scenario [S2]: 到期边界立即失效
- **GIVEN** 令牌到期时间 T
- **WHEN** 当前时间等于 T
- **THEN** 拒绝访问并清理

### Invariant: 过期令牌绝不允许通过校验
`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'src', 'auth', 'tokenCache.ts'),
      'export const ttl = 2;\nexport function check(now: number, exp: number) { if (now >= exp) throw new Error("expired"); }\n',
      'utf8'
    );

    const closeRes = runBin(dir, ['verify', 'fix-ttl', '--close', '--notes', '核验 TTL 边界与过期清理']);
    expect(closeRes.status).toBe(4);
    const combined = `${closeRes.stdout}\n${closeRes.stderr}`;
    expect(combined).toContain('QUICK_ESCALATION_REQUIRED');
    // Must NOT print stale/contradictory "specrule mode fix-ttl full" after already auto-upgrading!
    expect(combined).not.toMatch(/specrule mode fix-ttl full/i);
    // Must provide actionable continuation guidance mentioning --red or --allow-no-red
    expect(combined).toMatch(/--red|--allow-no-red/);

    const chgDir = path.join(dir, 'specrule', 'changes', 'fix-ttl');
    // Must NOT create unrequested empty tasks.md!
    expect(fs.existsSync(path.join(chgDir, 'tasks.md'))).toBe(false);
    // Must migrate micro spec scenarios & Invariant into specs/fix-ttl/spec.md without placeholders!
    const migratedSpecPath = path.join(chgDir, 'specs', 'fix-ttl', 'spec.md');
    expect(fs.existsSync(migratedSpecPath)).toBe(true);
    const migratedContent = fs.readFileSync(migratedSpecPath, 'utf8');
    expect(migratedContent).toContain('[S1]');
    expect(migratedContent).toContain('[S2]');
    expect(migratedContent).toContain('过期令牌绝不允许通过校验');
    expect(migratedContent).not.toMatch(/TODO|TBD|\[Requirement/i);

    const meta = readChangeMetadata(chgDir, 'fix-ttl');
    expect(meta.mode).toBe('full');
    expect(meta.escalatedFromQuick).toBe(true);
    expect(typeof meta.escalatedFromQuickAt).toBe('string');

    // Idempotent second upgradeChangeMode call must NOT overwrite edited delta spec
    fs.appendFileSync(migratedSpecPath, '\n<!-- user-edited-marker -->\n', 'utf8');
    upgradeChangeMode(dir, 'fix-ttl', 'full', { lang: 'zh-CN', noTasks: true });
    expect(fs.readFileSync(migratedSpecPath, 'utf8')).toContain('<!-- user-edited-marker -->');

    // .review-brief.md must expose escalation audit note
    const { briefPath } = writeReviewBriefFile(dir, 'fix-ttl');
    expect(fs.readFileSync(briefPath, 'utf8')).toMatch(/Escalated from quick/i);

    // Blank / whitespace-only --allow-no-red MUST be rejected (never silently bypass RED!)
    const blankWaiver = runBin(dir, ['finish', 'fix-ttl', '--allow-no-red', '   ']);
    expect(blankWaiver.status).toBe(2);
    expect(`${blankWaiver.stdout}\n${blankWaiver.stderr}`).toMatch(/RED_RECEIPT_REQUIRED/);
  });

  it('[S2] aligns risk classifier for createHmac/timingSafeEqual/tokenCache while keeping tokenizer.ts LIGHT', () => {
    // Case A: src/cache/tokenCache.ts with createHmac + timingSafeEqual + async -> STRICT
    const dirA = makeTempDir('sr-v065-s2a-');
    initGitRepo(dirA);
    fs.mkdirSync(path.join(dirA, 'src', 'cache'), { recursive: true });
    fs.writeFileSync(path.join(dirA, 'src', 'cache', 'tokenCache.ts'), 'export const x = 1;\n', 'utf8');
    writeSpecRuleConfig(dirA);
    commitAll(dirA, 'init');
    createChange(dirA, { id: 'cache-tok', mode: 'quick', lang: 'zh-CN' });
    fs.writeFileSync(
      path.join(dirA, 'src', 'cache', 'tokenCache.ts'),
      `import crypto from 'node:crypto';\nexport async function verify(a: Buffer, b: Buffer) { const h = crypto.createHmac('sha256', 'k'); return crypto.timingSafeEqual(a, b) && Boolean(h); }\n`,
      'utf8'
    );
    const planA = computeReviewPlan(dirA, 'cache-tok');
    expect(planA.riskFloor).toBe('strict');
    expect(planA.computedTier).toBe('strict');

    // Case B: Python hmac.new / hmac.compare_digest in non-auth path -> STRICT
    const dirB = makeTempDir('sr-v065-s2b-');
    initGitRepo(dirB);
    fs.mkdirSync(path.join(dirB, 'src', 'billing'), { recursive: true });
    fs.writeFileSync(path.join(dirB, 'src', 'billing', 'digest.py'), 'def f(): return ""\n', 'utf8');
    writeSpecRuleConfig(dirB);
    commitAll(dirB, 'init');
    createChange(dirB, { id: 'py-hmac', mode: 'full', noTasks: true, lang: 'zh-CN' });
    fs.writeFileSync(
      path.join(dirB, 'src', 'billing', 'digest.py'),
      'import hmac, hashlib\ndef f(k, m): return hmac.new(k, m, hashlib.sha256).hexdigest()\n',
      'utf8'
    );
    const planB = computeReviewPlan(dirB, 'py-hmac');
    expect(planB.riskFloor).toBe('strict');

    // Case C: Counter-example src/utils/tokenizer.ts (no crypto/auth) -> stays LIGHT (zero false positive!)
    const dirC = makeTempDir('sr-v065-s2c-');
    initGitRepo(dirC);
    fs.mkdirSync(path.join(dirC, 'src', 'utils'), { recursive: true });
    fs.writeFileSync(path.join(dirC, 'src', 'utils', 'tokenizer.ts'), 'export function lex(s: string) { return s.split(" "); }\n', 'utf8');
    writeSpecRuleConfig(dirC);
    commitAll(dirC, 'init');
    createChange(dirC, { id: 'lex-fix', mode: 'quick', lang: 'zh-CN' });
    fs.writeFileSync(
      path.join(dirC, 'src', 'utils', 'tokenizer.ts'),
      'export function lex(s: string) { return s.trim().split(/\\s+/); }\n',
      'utf8'
    );
    const planC = computeReviewPlan(dirC, 'lex-fix');
    expect(planC.riskFloor).toBe('light');
    expect(planC.computedTier).toBe('light');
  });

  it('[S3] sanitizeCapabilityName supports Unicode/CJK capabilities and rejects traversal, reserved Windows names, and empty inputs', () => {
    const sanitizeCapabilityName = (pathsMod as Record<string, unknown>).sanitizeCapabilityName as
      | ((raw: string) => string)
      | undefined;
    expect(typeof sanitizeCapabilityName).toBe('function');
    expect(sanitizeCapabilityName!('计费')).toBe('计费');
    expect(sanitizeCapabilityName!('用户 认证')).toBe('用户-认证');
    expect(sanitizeCapabilityName!('Billing Core')).toBe('billing-core');
    expect(sanitizeCapabilityName!('user_auth-v2')).toBe('user_auth-v2');

    const invalidInputs = [
      '',
      '   ',
      '.',
      '..',
      '.hidden',
      'trailing.',
      'a/b',
      'a\\b',
      'foo:bar',
      'CON',
      'nul.txt',
      'COM1',
      'lpt9.spec',
      '***',
      'bad\u0000name',
      'a'.repeat(81)
    ];
    for (const bad of invalidInputs) {
      let caught: unknown;
      try {
        sanitizeCapabilityName!(bad);
      } catch (err) {
        caught = err;
      }
      expect(isSpecRuleError(caught) && caught.code === 'INVALID_CAPABILITY_NAME', `expected INVALID_CAPABILITY_NAME for ${JSON.stringify(bad)}`).toBe(true);
    }

    // End-to-end createChange with Chinese capability -c 计费 must create specs/计费/spec.md (NOT specs/spec.md!)
    const dir = makeTempDir('sr-v065-s3-');
    writeSpecRuleConfig(dir);
    createChange(dir, {
      id: 'upgrade-billing',
      mode: 'full',
      capability: '计费',
      noTasks: true,
      lang: 'zh-CN'
    });
    expect(
      fs.existsSync(path.join(dir, 'specrule', 'changes', 'upgrade-billing', 'specs', '计费', 'spec.md'))
    ).toBe(true);
    expect(
      fs.existsSync(path.join(dir, 'specrule', 'changes', 'upgrade-billing', 'specs', 'spec.md'))
    ).toBe(false);
  });

  it('[S4] scans Python first-statement docstrings for [Sn]/@spec tags while isolating body strings, f-strings, and multi-decorator skips', () => {
    const dir = makeTempDir('sr-v065-s4-');
    initGitRepo(dir);
    writeSpecRuleConfig(dir);
    createChange(dir, { id: 'py-trace', mode: 'full', capability: 'billing', noTasks: true, lang: 'zh-CN' });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'py-trace', 'specs', 'billing', 'spec.md'),
      `# Delta Spec: billing

## ADDED Requirements

### Requirement: Python Docstring Trace
\`src/a.py\` SHALL work.

#### Scenario [S1]: 标准三引号 docstring
- **GIVEN** a
- **WHEN** b
- **THEN** c

#### Scenario [S2]: 多行签名 async def + raw docstring @spec
- **GIVEN** a
- **WHEN** b
- **THEN** c

#### Scenario [S3]: f-string 不得误计为 docstring
- **GIVEN** a
- **WHEN** b
- **THEN** c

#### Scenario [S4]: 函数体第二条语句普通字符串不得误计
- **GIVEN** a
- **WHEN** b
- **THEN** c

#### Scenario [S5]: 多装饰器跳过测试必须判为 skipped
- **GIVEN** a
- **WHEN** b
- **THEN** c
`,
      'utf8'
    );

    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'tests', 'test_billing.py'),
      `import unittest
import pytest

class BillingTests(unittest.TestCase):
    def test_s1_standard_docstring(self):
        """[S1] 标准三引号 docstring"""
        self.assertTrue(True)

    async def test_s2_multiline_sig(
        self,
        flag: bool = True,
    ) -> None:
        # leading comment inside def before docstring
        r"""
        @spec S2 multi-line raw docstring
        """
        self.assertTrue(flag)

    def test_fstring_not_docstring(self):
        f"[S3] f-string must NOT count as docstring"
        self.assertTrue(True)

    def test_later_body_string_not_docstring(self):
        x = 1
        """[S4] not the first statement in body"""
        self.assertEqual(x, 1)

    @pytest.mark.skip(reason="temporarily disabled")
    @pytest.mark.parametrize("v", [1, 2])
    @unittest.expectedFailure
    def test_s5_multi_decorator_skipped(self, v):
        """[S5] skipped via decorator stack"""
        self.assertEqual(v, v)
`,
      'utf8'
    );

    const trace = scanScenarioTraceability(dir, 'py-trace');
    expect(trace.mapped.map((m) => m.scenarioId)).toContain('S1');
    expect(trace.mapped.map((m) => m.scenarioId)).toContain('S2');
    expect(trace.unmappedIds).toContain('S3');
    expect(trace.unmappedIds).toContain('S4');
    expect(trace.skippedIds).toContain('S5');
  });

  it('[S5] uninstall prunes empty whitelisted parent tool dirs without touching user files, and listWorktrees handles core.quotepath=true Chinese paths', () => {
    // Part A: clean uninstall removes .claude/commands AND .claude when empty
    const dirA = makeTempDir('sr-v065-s5a-');
    initGitRepo(dirA);
    fs.writeFileSync(path.join(dirA, 'README.md'), '# demo\n', 'utf8');
    commitAll(dirA, 'init');

    const cfgA = loadConfig(dirA);
    cfgA.tools = ['claude'];
    cfgA.workflow.localOnly = true;
    fs.mkdirSync(path.join(dirA, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(dirA, 'specrule', 'config.yaml'),
      'language: zh-CN\ntools:\n  - claude\nworkflow:\n  defaultMode: full\n  localOnly: true\n',
      'utf8'
    );
    const claudeTool = getToolById('claude')!;
    installToolAdapters({ projectRoot: dirA, config: cfgA, tools: [claudeTool] });
    expect(fs.existsSync(path.join(dirA, '.claude', 'commands', 'sr'))).toBe(true);

    uninstallToolAdapters(dirA, { purgeSpecs: true });
    expect(fs.existsSync(path.join(dirA, '.claude'))).toBe(false);

    // Part B: preserve user-owned file inside .claude/
    const dirB = makeTempDir('sr-v065-s5b-');
    initGitRepo(dirB);
    fs.writeFileSync(path.join(dirB, 'README.md'), '# demo\n', 'utf8');
    commitAll(dirB, 'init');
    fs.mkdirSync(path.join(dirB, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(dirB, 'specrule', 'config.yaml'),
      'language: zh-CN\ntools:\n  - claude\nworkflow:\n  defaultMode: full\n  localOnly: true\n',
      'utf8'
    );
    installToolAdapters({ projectRoot: dirB, config: cfgA, tools: [claudeTool] });
    fs.writeFileSync(path.join(dirB, '.claude', 'custom-user-note.md'), 'keep me\n', 'utf8');
    uninstallToolAdapters(dirB, { purgeSpecs: true });
    expect(fs.existsSync(path.join(dirB, '.claude', 'commands'))).toBe(false);
    expect(fs.existsSync(path.join(dirB, '.claude', 'custom-user-note.md'))).toBe(true);

    // Part C: listWorktrees with core.quotepath=true in a Chinese parent path
    const baseC = makeTempDir('sr-v065-s5c-');
    const cnRepo = path.join(baseC, '中文仓库');
    fs.mkdirSync(cnRepo, { recursive: true });
    initGitRepo(cnRepo, true);
    fs.writeFileSync(path.join(cnRepo, 'a.txt'), 'hi\n', 'utf8');
    commitAll(cnRepo, 'init');
    const wtTarget = path.join(baseC, '工作树切片');
    execFileSync('git', ['worktree', 'add', '-b', 'feat-cn', wtTarget], { cwd: cnRepo, stdio: 'ignore' });
    const list = listWorktrees(cnRepo);
    expect(list.some((w) => w.worktreePath.includes('工作树切片'))).toBe(true);
    expect(list.some((w) => /\\[0-7]{3}/.test(path.basename(w.worktreePath)))).toBe(false);
    execFileSync('git', ['worktree', 'remove', '--force', wtTarget], { cwd: cnRepo, stdio: 'ignore' });
  });

  it('[S6] annotates stale active changes (>=14d) with [STALE: Xd] and actionable specrule abandon hint without deleting or breaking exit codes', () => {
    const dir = makeTempDir('sr-v065-s6-');
    initGitRepo(dir);
    writeSpecRuleConfig(dir);
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'ledger'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'ledger', 'spec.md'),
      `# ledger\n\n## Requirements\n\n### Requirement: Settle\nSHALL settle.\n\n#### Scenario [S1]: ok\n- **GIVEN** a\n- **WHEN** b\n- **THEN** c\n`,
      'utf8'
    );

    // Stale active change updated 45 days ago
    createChange(dir, { id: 'old-stale', mode: 'full', capability: 'ledger', noTasks: true, lang: 'zh-CN' });
    const oldDate = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
    const oldMetaPath = path.join(dir, 'specrule', 'changes', 'old-stale', '.specrule.yaml');
    fs.writeFileSync(
      oldMetaPath,
      fs
        .readFileSync(oldMetaPath, 'utf8')
        .replace(/updatedAt:.*/, `updatedAt: '${oldDate}'`)
        .replace(/createdAt:.*/, `createdAt: '${oldDate}'`),
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'old-stale', 'specs', 'ledger', 'spec.md'),
      `# Delta Spec: ledger\n\n## MODIFIED Requirements\n\n### Requirement: Settle\nOld wip.\n\n#### Scenario [S1]: old\n- **GIVEN** a\n- **WHEN** b\n- **THEN** c\n`,
      'utf8'
    );

    const getChangeStaleDays = (changeManagerMod as Record<string, unknown>).getChangeStaleDays as
      | ((root: string, id: string) => number)
      | undefined;
    expect(typeof getChangeStaleDays).toBe('function');
    expect(getChangeStaleDays!(dir, 'old-stale')).toBeGreaterThanOrEqual(44);

    // Active new change conflicting with old-stale
    createChange(dir, { id: 'new-ledger', mode: 'full', capability: 'ledger', noTasks: true, lang: 'zh-CN' });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'new-ledger', 'proposal.md'),
      '# Proposal: new-ledger\n\nNew settle.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'new-ledger', 'specs', 'ledger', 'spec.md'),
      `# Delta Spec: ledger\n\n## MODIFIED Requirements\n\n### Requirement: Settle\nNew settle.\n\n#### Scenario [S1]: ok\n- **GIVEN** a\n- **WHEN** b\n- **THEN** c\n`,
      'utf8'
    );

    const val = validateChange(dir, 'new-ledger');
    expect(val.valid).toBe(true); // Non-strict conflict remains advisory warning!
    const conflictIssue = val.issues.find((i) => i.code === 'CROSS_CHANGE_CONFLICT');
    expect(conflictIssue).toBeDefined();
    expect(conflictIssue!.message).toMatch(/\[STALE:\s*\d+d\]/);
    expect(conflictIssue!.message).toContain('specrule abandon old-stale');

    // `specrule list` also surfaces stale badge + abandon hint without deleting old-stale
    const listRes = runBin(dir, ['list']);
    expect(listRes.status).toBe(0);
    expect(listRes.stdout).toMatch(/\[STALE:\s*\d+d\]/);
    expect(listRes.stdout).toContain('specrule abandon old-stale');
    expect(fs.existsSync(path.join(dir, 'specrule', 'changes', 'old-stale'))).toBe(true);

    // Configurable workflow.staleDays: 7 flags a 10-day-old change as stale
    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    fs.writeFileSync(
      cfgPath,
      fs.readFileSync(cfgPath, 'utf8').replace('defaultMode: full', 'defaultMode: full\n  staleDays: 7'),
      'utf8'
    );
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    fs.writeFileSync(
      oldMetaPath,
      fs
        .readFileSync(oldMetaPath, 'utf8')
        .replace(/updatedAt:.*/, `updatedAt: '${tenDaysAgo}'`)
        .replace(/createdAt:.*/, `createdAt: '${tenDaysAgo}'`),
      'utf8'
    );
    const valCustom = validateChange(dir, 'new-ledger');
    const customConflict = valCustom.issues.find((i) => i.code === 'CROSS_CHANGE_CONFLICT');
    expect(customConflict?.message).toMatch(/\[STALE:\s*(?:9|10)d\]/);
  });
});
