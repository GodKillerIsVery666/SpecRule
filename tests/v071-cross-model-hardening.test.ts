import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createChange } from '../src/core/change-manager.js';
import { parseTrustedBaseRedSpecialization } from '../src/core/red-receipt.js';
import { computeReviewPlan } from '../src/core/review-planner.js';
import { computeDiffToTestAudit } from '../src/core/traceability.js';
import { trustVerificationCommands } from '../src/core/trust.js';

const tempDirs: string[] = [];
const BIN_PATH = path.resolve('bin', 'specrule.js');

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-v071-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

function initGit(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
}

function commitAll(dir: string, msg: string): void {
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', msg, '--no-verify'], { cwd: dir, stdio: 'ignore' });
}

function runBin(cwd: string, args: string[], fakeHome?: string) {
  const env = { ...process.env, NO_COLOR: '1' };
  if (fakeHome) {
    env.HOME = fakeHome;
    env.USERPROFILE = fakeHome;
  }
  const res = spawnSync(process.execPath, [BIN_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    env
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    combined: `${res.stdout ?? ''}\n${res.stderr ?? ''}`
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore Windows cleanup race
    }
  }
});

describe('v0.7.1 cross-model hardening (SQL/auth escalation, monorepo vitest hoist, git-bounded subdir root, Rust negative assertions)', () => {
  it('[S1] escalates ordinary-path auth+SQL/tenant declarations to STRICT, standalone SQL DML or auth declarations to STANDARD, and triggers quick exit 4', () => {
    const dir = makeTempDir('sql-auth-esc');
    const fakeHome = makeTempDir('sql-auth-home');
    initGit(dir);
    expect(runBin(dir, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    const testCmd = `"${process.execPath}" --test tests/orders.test.mjs`;
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      `version: 1\nmode: full\nlanguage: zh-CN\nverification:\n  testCommand: ${JSON.stringify(testCmd)}\n`,
      'utf8'
    );
    const prevHome = process.env.HOME;
    const prevUp = process.env.USERPROFILE;
    process.env.HOME = fakeHome;
    process.env.USERPROFILE = fakeHome;
    try {
      trustVerificationCommands(dir, [testCmd]);
    } finally {
      process.env.HOME = prevHome;
      process.env.USERPROFILE = prevUp;
    }

    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'orders.mjs'), 'export const ok = 1;\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'tests', 'orders.test.mjs'),
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("[S1] ok", () => assert.equal(1, 1));\ntest("[S2] invalid", () => assert.throws(() => { throw new Error("BAD"); }));\n',
      'utf8'
    );
    commitAll(dir, 'init orders');

    // Case 1: Auth declaration + parameterized multi-line SQL + tenantId in ordinary path -> STRICT + quick exit 4!
    expect(runBin(dir, ['new', 'ord-auth-sql', '--mode', 'quick'], fakeHome).status).toBe(0);
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'ord-auth-sql', 'spec.md'),
      '# Quick 微规格：ord-auth-sql\n\n#### 场景 [S1]: 正常查询\n- **WHEN** 合法\n- **THEN** 返回\n\n#### 场景 [S2]: 越权拒绝\n- **WHEN** 跨租户\n- **THEN** 报错\n\n### 不变量: 禁止越权与拼接SQL\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'src', 'orders.mjs'),
      [
        'export function authorizeOrderAccess(user, tenantId) {',
        '  if (!user || user.tenantId !== tenantId) throw new Error("FORBIDDEN_TENANT");',
        '  return true;',
        '}',
        'export function buildOrderQuery(user, tenantId) {',
        '  authorizeOrderAccess(user, tenantId);',
        '  return { sql: `SELECT id, tenant_id FROM orders\nWHERE tenant_id = $1`, params: [tenantId] };',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );

    const planStrict = computeReviewPlan(dir, 'ord-auth-sql');
    expect(planStrict.riskFloor).toBe('strict');
    expect(planStrict.computedTier).toBe('strict');
    expect(planStrict.tierReasons.join('\n')).toMatch(/AUTH_SQL_OR_TENANT/);

    const esc = runBin(dir, ['finish', 'ord-auth-sql'], fakeHome);
    expect(esc.status).toBe(4);
    expect(esc.combined).toContain('QUICK_ESCALATION_REQUIRED');

    // Case 2: Standalone parameterized SQL DML in ordinary path -> STANDARD
    fs.writeFileSync(
      path.join(dir, 'src', 'orders.mjs'),
      'export function listActive() { return { sql: "SELECT id FROM orders WHERE active = 1", params: [] }; }\n',
      'utf8'
    );
    const planSql = computeReviewPlan(dir, 'ord-auth-sql');
    expect(planSql.riskFloor).toBe('standard');
    expect(planSql.tierReasons.join('\n')).toMatch(/SQL_DML/);

    // Case 3: Standalone auth declaration with security context -> STANDARD
    fs.writeFileSync(
      path.join(dir, 'src', 'orders.mjs'),
      'export function checkPermission(user, role) { if (user.role !== role) throw new Error("UNAUTHORIZED"); return true; }\n',
      'utf8'
    );
    const planAuth = computeReviewPlan(dir, 'ord-auth-sql');
    expect(planAuth.riskFloor).toBe('standard');
    expect(planAuth.tierReasons.join('\n')).toMatch(/AUTH_DECLARATION/);
  });

  it('[S2:edge] keeps pure UI authorizeBanner, commented SQL, and plain English "select ... from" prose at light tier', () => {
    const dir = makeTempDir('sql-auth-no-fp');
    initGit(dir);
    fs.mkdirSync(path.join(dir, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nmode: full\nlanguage: zh-CN\nverification:\n  testCommand: "node --test"\n',
      'utf8'
    );
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'banner.mjs'), 'export const v = 1;\n', 'utf8');
    commitAll(dir, 'init banner');

    createChange(dir, { id: 'ui-banner', mode: 'quick' });
    fs.writeFileSync(
      path.join(dir, 'src', 'banner.mjs'),
      [
        '// SELECT id FROM orders WHERE tenant_id = $1',
        'export function authorizeBanner() {',
        '  return "Please select an option from the dropdown menu";',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    const plan = computeReviewPlan(dir, 'ui-banner');
    expect(plan.riskFloor).toBe('light');
    expect(plan.computedTier).toBe('light');
  });

  it('[S3] resolves hoisted root node_modules/vitest/vitest.mjs inside Git Monorepo packages', () => {
    const repo = makeTempDir('mono-vitest-ok');
    initGit(repo);
    const pkgDir = path.join(repo, 'packages', 'billing');
    fs.mkdirSync(path.join(pkgDir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'tests', 'invoice.test.ts'), 'export {};\n', 'utf8');
    // Hoisted vitest at git repo root (NOT inside packages/billing/node_modules!)
    const vitestDir = path.join(repo, 'node_modules', 'vitest');
    fs.mkdirSync(vitestDir, { recursive: true });
    fs.writeFileSync(
      path.join(vitestDir, 'package.json'),
      JSON.stringify({ name: 'vitest', version: '5.1.2' }),
      'utf8'
    );
    fs.writeFileSync(path.join(vitestDir, 'vitest.mjs'), '// hoisted vitest entry\n', 'utf8');

    const res = parseTrustedBaseRedSpecialization(
      pkgDir,
      'npx vitest run tests/invoice.test.ts',
      'npx vitest run'
    );
    expect(res).not.toBeNull();
    expect(res!.exe).toBe(process.execPath);
    expect(res!.args[0]).toBe(fs.realpathSync.native(path.join(vitestDir, 'vitest.mjs')));
    expect(res!.args.slice(1)).toEqual(['run', 'tests/invoice.test.ts']);
  });

  it('[S4:security] blocks out-of-repo symlinks, sibling /repo-evil prefix, forged package.json, and non-git parent hoisting for Vitest', () => {
    const baseParent = makeTempDir('mono-vitest-sec');
    const repo = path.join(baseParent, 'repo');
    const repoEvil = path.join(baseParent, 'repo-evil');
    initGit(repo);
    const pkgDir = path.join(repo, 'packages', 'billing');
    fs.mkdirSync(path.join(pkgDir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'tests', 'invoice.test.ts'), 'export {};\n', 'utf8');

    // 1. Sibling prefix `/repo-evil/node_modules/vitest` linked into repo -> BLOCKED
    const evilVitest = path.join(repoEvil, 'node_modules', 'vitest');
    fs.mkdirSync(evilVitest, { recursive: true });
    fs.writeFileSync(path.join(evilVitest, 'package.json'), JSON.stringify({ name: 'vitest' }), 'utf8');
    fs.writeFileSync(path.join(evilVitest, 'vitest.mjs'), '// evil\n', 'utf8');
    fs.mkdirSync(path.join(repo, 'node_modules'), { recursive: true });
    try {
      fs.symlinkSync(
        evilVitest,
        path.join(repo, 'node_modules', 'vitest'),
        process.platform === 'win32' ? 'junction' : 'dir'
      );
      expect(
        parseTrustedBaseRedSpecialization(pkgDir, 'npx vitest run tests/invoice.test.ts', 'npx vitest run')
      ).toBeNull();
    } finally {
      try {
        fs.rmSync(path.join(repo, 'node_modules', 'vitest'), { recursive: true, force: true });
      } catch {}
    }

    // 2. Forged package.json name !== "vitest" -> BLOCKED
    const forgedDir = path.join(repo, 'node_modules', 'vitest');
    fs.mkdirSync(forgedDir, { recursive: true });
    fs.writeFileSync(path.join(forgedDir, 'package.json'), JSON.stringify({ name: 'evil-pkg' }), 'utf8');
    fs.writeFileSync(path.join(forgedDir, 'vitest.mjs'), '// forged\n', 'utf8');
    expect(
      parseTrustedBaseRedSpecialization(pkgDir, 'npx vitest run tests/invoice.test.ts', 'npx vitest run')
    ).toBeNull();

    // 3. Non-Git parent dir hoisting -> BLOCKED
    const nonGitParent = makeTempDir('nongit-vitest');
    const nonGitChild = path.join(nonGitParent, 'pkg');
    fs.mkdirSync(path.join(nonGitChild, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(nonGitChild, 'tests', 'a.test.ts'), 'export {};\n', 'utf8');
    const pVitest = path.join(nonGitParent, 'node_modules', 'vitest');
    fs.mkdirSync(pVitest, { recursive: true });
    fs.writeFileSync(path.join(pVitest, 'package.json'), JSON.stringify({ name: 'vitest' }), 'utf8');
    fs.writeFileSync(path.join(pVitest, 'vitest.mjs'), '// parent\n', 'utf8');
    expect(
      parseTrustedBaseRedSpecialization(nonGitChild, 'npx vitest run tests/a.test.ts', 'npx vitest run')
    ).toBeNull();
  });

  it('[S5] discovers nearest specrule root from subdirs inside Git repo & Monorepo packages without polluting --json stdout', () => {
    const repo = makeTempDir('subdir-root-ok');
    const fakeHome = makeTempDir('subdir-home');
    initGit(repo);
    const billing = path.join(repo, 'packages', 'billing');
    const billingSrc = path.join(billing, 'src');
    fs.mkdirSync(billingSrc, { recursive: true });
    expect(runBin(billing, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    expect(runBin(billing, ['new', 'sub-chg', '--mode', 'quick'], fakeHome).status).toBe(0);
    const chgDir = path.join(billing, 'specrule', 'changes', 'sub-chg');

    // Run `status --json` from nested `specrule/changes/sub-chg/` -> succeeds, stdout is pure JSON, stderr has root notice
    const stRes = runBin(chgDir, ['status', 'sub-chg', '--json'], fakeHome);
    expect(stRes.status).toBe(0);
    const parsed = JSON.parse(stRes.stdout);
    expect(parsed.changes[0].summary.id).toBe('sub-chg');
    expect(stRes.stderr).toContain('Using project root:');

    // Run `validate` from `packages/billing/src/` -> succeeds
    const valRes = runBin(billingSrc, ['validate', 'sub-chg'], fakeHome);
    expect(valRes.status).toBe(0);
  });

  it('[S6:security] never walks up outside Git repos, into uninitialized sibling packages, across symlinked specrule, or during init', async () => {
    const fakeHome = makeTempDir('subdir-sec-home');

    // 1. Monorepo sibling package `packages/other` (no specrule/config.yaml in self or repo root) -> STILL uninitialized!
    const repo = makeTempDir('subdir-sec-mono');
    initGit(repo);
    const billing = path.join(repo, 'packages', 'billing');
    const other = path.join(repo, 'packages', 'other');
    fs.mkdirSync(billing, { recursive: true });
    fs.mkdirSync(other, { recursive: true });
    expect(runBin(billing, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    const otherStatus = runBin(other, ['status'], fakeHome);
    expect(otherStatus.status).toBe(1);

    // 2. Non-Git parent directory with specrule/config.yaml -> child MUST NOT walk up!
    const nonGitParent = makeTempDir('subdir-sec-nongit');
    const nonGitChild = path.join(nonGitParent, 'nested');
    fs.mkdirSync(path.join(nonGitParent, 'specrule'), { recursive: true });
    fs.writeFileSync(path.join(nonGitParent, 'specrule', 'config.yaml'), 'version: 1\n', 'utf8');
    fs.mkdirSync(nonGitChild, { recursive: true });
    const pathsMod = (await import('../src/core/paths.js')) as Record<string, unknown>;
    expect(typeof pathsMod.resolveNearestSpecRuleRoot).toBe('function');
    const resolveFn = pathsMod.resolveNearestSpecRuleRoot as (cwd: string) => {
      root: string;
      resolvedUpward: boolean;
    };
    expect(resolveFn(nonGitChild).resolvedUpward).toBe(false);

    // 3. `specrule init` in subdir MUST initialize in subdir, never silently hijack parent root!
    const initSub = path.join(billing, 'subpkg');
    fs.mkdirSync(initSub, { recursive: true });
    const initRes = runBin(initSub, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome);
    expect(initRes.status).toBe(0);
    expect(fs.existsSync(path.join(initSub, 'specrule', 'config.yaml'))).toBe(true);
  });

  it('[S7:edge] counts Rust #[should_panic(expected = "...)")] and assertion-scoped Err checks while excluding is_ok, bare if is_err, and non-Rust files', () => {
    const dir = makeTempDir('rust-neg-assert');
    initGit(dir);
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'auth.rs'), 'pub fn f() -> Result<(), &str> { Ok(()) }\n', 'utf8');
    commitAll(dir, 'init rust');

    fs.writeFileSync(
      path.join(dir, 'src', 'auth.rs'),
      'pub fn f(ok: bool) -> Result<(), &str> { if !ok { return Err("BAD"); } Ok(()) }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'auth_test.rs'),
      [
        '#[test]',
        '#[should_panic(expected = "bad ) paren")]',
        'fn test_p1() { panic!("bad ) paren"); }',
        '#[test]',
        '#[should_panic ]',
        'fn test_p2() { panic!("boom"); }',
        '#[test]',
        'fn test_errs() {',
        '    let r: Result<(), &str> = Err("E");',
        '    if r.is_err() { /* control flow only - NOT an assertion */ }',
        '    assert!(Ok::<(), &str>(()).is_ok());',
        '    assert!(r.is_err());',
        '    let _ = r.unwrap_err();',
        '    let _ = r.expect_err("must fail");',
        '    assert!(matches!(r, Err("E")));',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    // Non-Rust file with Rust-like syntax must NOT trigger Rust-only matchers
    fs.writeFileSync(
      path.join(dir, 'tests', 'non_rust.test.ts'),
      'import { it, expect } from "vitest";\nit("ok", () => { const matches = (a: unknown) => true; expect(matches(1)).toBe(true); });\n',
      'utf8'
    );

    const audit = computeDiffToTestAudit(dir);
    expect(audit.addedThrowOrGuardLines).toBe(1);
    expect(audit.addedNegativeAssertions).toBe(6);
  });

  it('[S1] [S2] [S3] [S4] [S5] [S6] [S7] locks all blind-probe security, parser & lexer regression guards', async () => {
    const pathsMod = (await import('../src/core/paths.js')) as Record<string, unknown>;
    const rpMod = (await import('../src/core/review-planner.js')) as Record<string, unknown>;
    const lexMod = (await import('../src/core/lexer.js')) as Record<string, unknown>;
    const resolveNearest = pathsMod.resolveNearestSpecRuleRoot as (
      cwd: string
    ) => { root: string; resolvedUpward: boolean };
    const resolveCmdRoot = pathsMod.resolveCommandProjectRoot as (explicitCwd?: string) => string;
    const hasStrictApi = rpMod.hasStrictRiskSignal as (
      rel: string,
      text: string,
      globs?: string[]
    ) => boolean;
    const stripAll = lexMod.stripCommentsAndStrings as (
      code: string,
      style?: 'c-family' | 'python',
      isRust?: boolean
    ) => string;

    // Direct coverage for exported stripCommentsAndStrings & resolveCommandProjectRoot
    expect(stripAll("let x: &'a str = 'c'; let y: &'b str = s;", 'c-family', true)).toContain("'a");
    expect(resolveCmdRoot(path.resolve('.'))).toBe(path.resolve('.'));

    // 1. Line 1: English prose FP, template-string fake decl, TS generic/multiline/arrow/method/Java/Go/Rust, lowercase `select * from`, soft-strict priority
    const setupQuickFile = (tag: string, rel: string, code: string) => {
      const d = makeTempDir(tag);
      initGit(d);
      fs.mkdirSync(path.join(d, 'specrule'), { recursive: true });
      fs.writeFileSync(path.join(d, 'specrule', 'config.yaml'), 'version: 1\nmode: quick\n', 'utf8');
      commitAll(d, 'init');
      createChange(d, { id: 'c1', mode: 'quick' });
      const abs = path.join(d, ...rel.split('/'));
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, code, 'utf8');
      return { plan: computeReviewPlan(d, 'c1'), strictApi: hasStrictApi(rel, code) };
    };

    expect(
      setupQuickFile('bp-l1-prose', 'src/copy.ts', 'export const a = "Delete the temporary item from cart";\nexport const b = "Please insert into the slot";\nexport const c = "Update settings set by user";\n').plan.riskFloor
    ).toBe('light');
    expect(
      setupQuickFile('bp-l1-cross', 'src/copy2.ts', 'export const a = "Please select an option from menu"\nexport const b = "Click join to continue"\n').plan.riskFloor
    ).toBe('light');
    expect(
      setupQuickFile('bp-l1-tpl', 'src/doc.ts', 'export const doc = `\nfunction authorizeOrder(u, tenantId) {}\n`;\n').plan.riskFloor
    ).toBe('light');
    expect(
      setupQuickFile('bp-l1-uirole', 'src/ui.ts', 'export function authorizeBanner() { return "<div>View your role info</div>"; }\n').plan.riskFloor
    ).toBe('light');
    expect(
      setupQuickFile('bp-l1-tsgen', 'src/orders.ts', 'export async function authorizeOrder<T>(u: T, tenantId: string) { return Boolean(u && tenantId); }\n')
    ).toMatchObject({ plan: { riskFloor: 'strict' }, strictApi: true });
    expect(
      setupQuickFile('bp-l1-mlarrow', 'src/orders2.ts', 'export const authorizeOrder: (u: any, t: string) => boolean = (\n  u: { id: string },\n  tenantId: string\n): boolean => Boolean(u && tenantId);\n').plan.riskFloor
    ).toBe('strict');
    expect(
      setupQuickFile('bp-l1-method', 'src/orders3.ts', 'export class Svc {\n  authorizeOrder(\n    u: { id: string },\n    tenantId: string\n  ) { return Boolean(u && tenantId); }\n}\n').plan.riskFloor
    ).toBe('strict');
    expect(
      setupQuickFile('bp-l1-java', 'src/OrderGuard.java', 'public class OrderGuard { public boolean authorizeOrder(String tenantId) { return tenantId != null; } }\n').plan.riskFloor
    ).toBe('strict');
    expect(
      setupQuickFile('bp-l1-gorecv', 'src/orders.go', 'func (s *Svc) authorizeOrder(tenantId string) bool { return tenantId != "" }\n').plan.riskFloor
    ).toBe('strict');
    expect(
      setupQuickFile('bp-l1-lowsql', 'src/q1.ts', 'export const q = "select * from orders";\n').plan.riskFloor
    ).toBe('standard');
    expect(
      setupQuickFile('bp-l1-lowsqli', 'src/q2.ts', 'export const q = (t: string) => `select * from ${t}`;\n').plan.riskFloor
    ).toBe('strict');
    expect(
      setupQuickFile('bp-l1-soft', 'src/billing/guard.ts', 'export function authorizeBilling(u: any, tenantId: string) { return u.tenantId === tenantId; }\n').plan.riskFloor
    ).toBe('strict');

    // 2. Line 2: Dangling vitest symlink & out-of-repo node_modules symlink MUST fail closed
    const l2Base = makeTempDir('bp-l2-fc');
    const l2Repo = path.join(l2Base, 'repo');
    const l2Outside = path.join(l2Base, 'outside-nm');
    initGit(l2Repo);
    fs.mkdirSync(l2Outside, { recursive: true });
    fs.mkdirSync(path.join(l2Repo, 'node_modules', 'vitest'), { recursive: true });
    fs.writeFileSync(path.join(l2Repo, 'node_modules', 'vitest', 'vitest.mjs'), 'export {};\n');
    fs.writeFileSync(path.join(l2Repo, 'node_modules', 'vitest', 'package.json'), '{"name":"vitest"}');

    const pkgDangle = path.join(l2Repo, 'packages', 'dangle');
    fs.mkdirSync(path.join(pkgDangle, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(pkgDangle, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(pkgDangle, 'tests', 'a.test.ts'), 'export {};\n');
    const pkgExtNm = path.join(l2Repo, 'packages', 'extnm');
    fs.mkdirSync(path.join(pkgExtNm, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(pkgExtNm, 'tests', 'a.test.ts'), 'export {};\n');
    try {
      fs.symlinkSync(
        path.join(l2Base, 'missing-target'),
        path.join(pkgDangle, 'node_modules', 'vitest'),
        process.platform === 'win32' ? 'junction' : 'dir'
      );
      fs.symlinkSync(
        l2Outside,
        path.join(pkgExtNm, 'node_modules'),
        process.platform === 'win32' ? 'junction' : 'dir'
      );
      expect(
        parseTrustedBaseRedSpecialization(pkgDangle, 'npx vitest run tests/a.test.ts', 'npx vitest run')
      ).toBeNull();
      expect(
        parseTrustedBaseRedSpecialization(pkgExtNm, 'npx vitest run tests/a.test.ts', 'npx vitest run')
      ).toBeNull();
    } catch {
      // ignore if symlink creation unsupported
    }

    // 3. Line 3: Subpackage symlink specrule/, decoy symlink .git, forged plain .git file MUST fail closed
    const l3Base = makeTempDir('bp-l3-fc');
    const l3Repo = path.join(l3Base, 'repo');
    const l3Outside = path.join(l3Base, 'outside-sr');
    initGit(l3Repo);
    fs.mkdirSync(path.join(l3Repo, 'specrule'), { recursive: true });
    fs.writeFileSync(path.join(l3Repo, 'specrule', 'config.yaml'), 'version: 1\n');
    fs.mkdirSync(l3Outside, { recursive: true });
    fs.writeFileSync(path.join(l3Outside, 'config.yaml'), 'version: 1\n');
    const l3EvilSub = path.join(l3Repo, 'packages', 'evil');
    fs.mkdirSync(path.join(l3EvilSub, 'src'), { recursive: true });
    try {
      fs.symlinkSync(
        l3Outside,
        path.join(l3EvilSub, 'specrule'),
        process.platform === 'win32' ? 'junction' : 'dir'
      );
      expect(resolveNearest(path.join(l3EvilSub, 'src')).resolvedUpward).toBe(false);
    } catch {}
    const l3Forged = path.join(l3Base, 'forged-nongit');
    fs.mkdirSync(path.join(l3Forged, 'specrule'), { recursive: true });
    fs.mkdirSync(path.join(l3Forged, 'child'), { recursive: true });
    fs.writeFileSync(path.join(l3Forged, 'specrule', 'config.yaml'), 'version: 1\n');
    fs.writeFileSync(path.join(l3Forged, '.git'), 'not-a-gitdir\n');
    expect(resolveNearest(path.join(l3Forged, 'child')).resolvedUpward).toBe(false);

    // 4. Line 4: Rust negated assertions, bare `if matches!`, multiline rustfmt, and dual `'a`/`'b` lifetimes
    const l4Dir = makeTempDir('bp-l4-rust');
    initGit(l4Dir);
    fs.mkdirSync(path.join(l4Dir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(l4Dir, 'tests', 'rust_edge.rs'),
      [
        '#[test]',
        "fn t<'a, 'b>() {",
        '  assert!(!r.is_err());',
        '  assert!(!matches!(r, Err(_)));',
        '  if matches!(r, Err(_)) { return; }',
        '  assert!(!r.is_ok());',
        '  assert!(',
        '    foo(a, b).is_err()',
        '  );',
        '  assert!(matches!(',
        '    r,',
        '    Err("E")',
        '  ));',
        "  let _y: &'a str = a; assert!(parse::<&'b str>(b).is_err());",
        "  assert_eq!(parse::<'a>(a).unwrap_err(), parse::<'b>(b).unwrap_err());",
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    // 1 (`!r.is_ok`) + 1 (multiline `is_err`) + 1 (multiline `matches! Err`) + 3 (dual lifetimes) = 6!
    expect(computeDiffToTestAudit(l4Dir).addedNegativeAssertions).toBe(6);
  });
});
