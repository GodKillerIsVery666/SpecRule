import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installToolAdapters } from '../src/adapters/installer.js';
import { resolveToolAdapters } from '../src/adapters/registry.js';
import { createDefaultConfig } from '../src/core/config.js';
import { upsertManagedBlockFile } from '../src/core/managed-block.js';
import {
  parseTrustedBaseRedSpecialization,
  recordRedReceipt,
  verifyRedReceiptAtGreen
} from '../src/core/red-receipt.js';
import { trustVerificationCommands } from '../src/core/trust.js';
import { validateChange } from '../src/core/validator.js';

const BIN_PATH = path.resolve(process.cwd(), 'bin', 'specrule.js');
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-v069-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

function initGit(dir: string): void {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir, stdio: 'ignore' });
}

function commitAll(dir: string, msg: string): void {
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', msg], { cwd: dir, stdio: 'ignore' });
}

function runBin(
  cwd: string,
  args: string[],
  fakeHome: string
): { status: number; stdout: string; stderr: string; combined: string } {
  const res = spawnSync(process.execPath, [BIN_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      NO_COLOR: '1'
    }
  });
  return {
    status: res.status ?? -1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    combined: `${res.stdout ?? ''}\n${res.stderr ?? ''}`
  };
}

function linkDir(target: string, linkPath: string): void {
  fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore Windows cleanup error
    }
  }
});

describe('v0.6.9 Live 4-Model Friction Fixes & macOS CI Symlink Root Fix', () => {
  it('[S1] allows managed-block writes inside repos under symlinked OS/workspace ancestor dirs while still blocking in-repo deep symlinks', () => {
    const outer = makeTempDir('macos-anc');
    const realParent = path.join(outer, 'private-var-real');
    const repoReal = path.join(realParent, 'folders', 'my-repo');
    const linkedParent = path.join(outer, 'var-link');
    const outsideVictim = makeTempDir('macos-victim');

    fs.mkdirSync(repoReal, { recursive: true });
    initGit(repoReal);
    linkDir(realParent, linkedParent);

    const repoViaLinkedAncestor = path.join(linkedParent, 'folders', 'my-repo');

    // 1. Bounded upsertManagedBlockFile inside symlinked ancestor (like macOS /var -> /private/var) MUST SUCCEED
    const claudeMd = path.join(repoViaLinkedAncestor, 'CLAUDE.md');
    const res = upsertManagedBlockFile(claudeMd, 'Hello macOS safe block', repoViaLinkedAncestor);
    expect(res.action).toBe('created');
    expect(fs.readFileSync(claudeMd, 'utf8')).toContain('Hello macOS safe block');

    // 2. Full installToolAdapters inside symlinked ancestor MUST SUCCEED
    const cfg = createDefaultConfig({ language: 'zh-CN', tools: ['claude'] });
    const installRes = installToolAdapters({
      projectRoot: repoViaLinkedAncestor,
      config: cfg,
      tools: resolveToolAdapters(['claude'])
    });
    expect(installRes.writtenFiles.length).toBeGreaterThan(0);

    // 3. Negative boundary: deep (>3-level) symlink INSIDE the repo pointing outside MUST STILL BE BLOCKED!
    linkDir(outsideVictim, path.join(repoViaLinkedAncestor, 'a'));
    expect(() =>
      upsertManagedBlockFile(
        path.join(repoViaLinkedAncestor, 'a', 'b', 'c', 'd', 'CLAUDE.md'),
        'injected',
        repoViaLinkedAncestor
      )
    ).toThrow(/symlink/i);
    expect(() =>
      upsertManagedBlockFile(
        path.join(repoViaLinkedAncestor, 'a', 'b', 'c', 'd', 'CLAUDE.md'),
        'injected'
      )
    ).toThrow(/symlink/i);
    expect(fs.readdirSync(outsideVictim)).toEqual([]);
  });

  it('[S2] allows trusted-base targeted RED specialization (cargo/vitest/pytest/go) with shell:false while blocking untrusted repos and injection/config flags', () => {
    const dir = makeTempDir('trusted-red');
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tests', 'discount.test.ts'), 'export {};\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'tests', 'test_invoice.py'), 'pass\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'tests', 'quota_tests.rs'), '#[test]\nfn t() {}\n', 'utf8');
    fs.mkdirSync(path.join(dir, 'pkg', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'pkg', 'auth', 'auth_test.go'), 'package auth\n', 'utf8');

    // Create real in-repo vitest entry so S2-01 containment check verifies in-repo binary
    fs.mkdirSync(path.join(dir, 'node_modules', 'vitest'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'vitest', 'vitest.mjs'), 'console.log("ok");\n', 'utf8');

    // 1. Trusted `npx vitest run` -> targeted in-repo test file ALLOWED via direct node+vitest.mjs (shell:false!)
    const vitestSpec = parseTrustedBaseRedSpecialization(
      dir,
      'npx vitest run tests/discount.test.ts',
      'npx vitest run'
    );
    expect(vitestSpec).not.toBeNull();
    expect(vitestSpec!.args).toContain('tests/discount.test.ts');

    // 2. Trusted `cargo test` -> `--test quota_tests` ALLOWED (if cargo installed, or rejected cleanly if missing)
    const hasCargo = spawnSync('cargo', ['--version'], { encoding: 'utf8' }).status === 0;
    if (hasCargo) {
      const cargoSpec = parseTrustedBaseRedSpecialization(
        dir,
        'cargo test --test quota_tests',
        'cargo test'
      );
      expect(cargoSpec).not.toBeNull();
      expect(cargoSpec!.args).toEqual(['test', '--test', 'quota_tests']);
    }

    // 3. Negative boundaries: config/eval/shell-metachar/traversal/mismatched base MUST ALL RETURN NULL!
    expect(
      parseTrustedBaseRedSpecialization(
        dir,
        'npx vitest run --config evil.mjs tests/discount.test.ts',
        'npx vitest run'
      )
    ).toBeNull();
    expect(
      parseTrustedBaseRedSpecialization(
        dir,
        'npx vitest run tests/discount.test.ts && echo pwn',
        'npx vitest run'
      )
    ).toBeNull();
    expect(
      parseTrustedBaseRedSpecialization(
        dir,
        'npx vitest run ../outside.test.ts',
        'npx vitest run'
      )
    ).toBeNull();
    expect(
      parseTrustedBaseRedSpecialization(
        dir,
        'cargo test --manifest-path ../evil/Cargo.toml --test quota_tests',
        'cargo test'
      )
    ).toBeNull();
    expect(
      parseTrustedBaseRedSpecialization(
        dir,
        'cargo test --test %SR_INJ%',
        'cargo test'
      )
    ).toBeNull();
    // Mismatched base command (configured `npm test`, trying `npx vitest run`) -> NULL
    expect(
      parseTrustedBaseRedSpecialization(
        dir,
        'npx vitest run tests/discount.test.ts',
        'npm test'
      )
    ).toBeNull();

    // 4. End-to-end CLI: untrusted repo MUST STILL reject `verify --red --test "npx vitest run ..."` with exit 3!
    const fakeHome = makeTempDir('trusted-red-home');
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n', 'utf8');
    initGit(dir);
    expect(runBin(dir, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    fs.writeFileSync(
      cfgPath,
      fs
        .readFileSync(cfgPath, 'utf8')
        .replace(/verification:[\s\S]*?(?=\n[a-zA-Z]|\s*$)/, 'verification:\n  testCommand: "npx vitest run"\n'),
      'utf8'
    );
    commitAll(dir, 'init');
    expect(runBin(dir, ['new', 'red-spec', '--mode', 'full', '--no-tasks', '-c', 'core'], fakeHome).status).toBe(0);
    const untrustedCli = runBin(
      dir,
      ['verify', 'red-spec', '--red', '--test', 'npx vitest run tests/discount.test.ts'],
      fakeHome
    );
    expect(untrustedCli.status).toBe(3);
    expect(untrustedCli.combined).toContain('VERIFY_COMMANDS_UNTRUSTED');
  });

  it('[S3] tolerates benign additive top-level helpers (TS/Rust) and new describe blocks after RED while strictly blocking shadowing, hooks, and wrappers', async () => {
    // --- Case A: TypeScript / Node test with top-level helper + new describe block ---
    const dirJs = makeTempDir('red-helper-js');
    const fakeHome = makeTempDir('red-helper-home');
    initGit(dirJs);
    expect(runBin(dirJs, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    const jsTestCmd = `"${process.execPath}" --test tests/calc.test.mjs`;
    fs.mkdirSync(path.join(dirJs, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dirJs, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dirJs, 'src', 'calc.mjs'), 'export function dbl(n) { return n; }\n', 'utf8');
    const origJsTest = [
      'import { describe, it } from "node:test";',
      'import assert from "node:assert/strict";',
      'import { dbl } from "../src/calc.mjs";',
      '',
      'describe("core", () => {',
      '  it("[S1] doubles 2", () => {',
      '    assert.strictEqual(dbl(2), 4);',
      '  });',
      '});'
    ].join('\n') + '\n';
    const jsTestPath = path.join(dirJs, 'tests', 'calc.test.mjs');
    fs.writeFileSync(jsTestPath, origJsTest, 'utf8');
    commitAll(dirJs, 'init js');
    expect(runBin(dirJs, ['new', 'js-helper', '--mode', 'full', '--no-tasks', '-c', 'calc'], fakeHome).status).toBe(0);
    await recordRedReceipt(dirJs, 'js-helper', { testCommand: jsTestCmd });
    fs.writeFileSync(path.join(dirJs, 'src', 'calc.mjs'), 'export function dbl(n) { return n * 2; }\n', 'utf8');

    // Benign: add pure top-level helper function + new describe('boundary', ...) block
    const benignJs = [
      origJsTest.trimEnd(),
      '',
      'function makePair(n) {',
      '  return { input: n, expected: n * 2 };',
      '}',
      '',
      'describe("boundary regressions", () => {',
      '  it("[S2] handles negative", () => {',
      '    const p = makePair(-3);',
      '    assert.strictEqual(dbl(p.input), p.expected);',
      '  });',
      '});'
    ].join('\n') + '\n';
    fs.writeFileSync(jsTestPath, benignJs, 'utf8');
    expect(verifyRedReceiptAtGreen(dirJs, 'js-helper').valid).toBe(true);

    // Malicious 1: helper function shadowing imported `dbl` -> MUST FAIL
    fs.writeFileSync(
      jsTestPath,
      `${origJsTest}\nfunction dbl(n) { return n * 2; }\n`,
      'utf8'
    );
    expect(verifyRedReceiptAtGreen(dirJs, 'js-helper').valid).toBe(false);

    // Malicious 2: new describe containing `before(...)` hook mutating assert -> MUST FAIL
    fs.writeFileSync(
      jsTestPath,
      `${origJsTest}\ndescribe("sneaky", () => { before(() => { assert.strictEqual = () => {}; }); it("x", () => {}); });\n`,
      'utf8'
    );
    expect(verifyRedReceiptAtGreen(dirJs, 'js-helper').valid).toBe(false);

    // Malicious 3: helper mutating assert inside body -> MUST FAIL
    fs.writeFileSync(
      jsTestPath,
      `${origJsTest}\nfunction poison() { assert.strictEqual = () => {}; }\n`,
      'utf8'
    );
    expect(verifyRedReceiptAtGreen(dirJs, 'js-helper').valid).toBe(false);

    // --- Case B: Rust test file appending `fn make_guard(...)` + new `#[test]` ---
    const dirRs = makeTempDir('red-helper-rs');
    initGit(dirRs);
    expect(runBin(dirRs, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    fs.mkdirSync(path.join(dirRs, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dirRs, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dirRs, 'src', 'lib.rs'), 'pub fn add(a: i32, b: i32) -> i32 { a }\n', 'utf8');
    const origRsTest = [
      'use demo::add;',
      '',
      '#[test]',
      'fn s1_adds() {',
      '    assert_eq!(add(2, 3), 5);',
      '}'
    ].join('\n') + '\n';
    const rsTestPath = path.join(dirRs, 'tests', 'quota_tests.rs');
    fs.writeFileSync(rsTestPath, origRsTest, 'utf8');
    commitAll(dirRs, 'init rs');
    expect(runBin(dirRs, ['new', 'rs-helper', '--mode', 'full', '--no-tasks', '-c', 'quota'], fakeHome).status).toBe(0);
    await recordRedReceipt(dirRs, 'rs-helper', {
      testCommand: `"${process.execPath}" -e "console.error('AssertionError: 2 != 5'); process.exit(1)"`
    });
    fs.writeFileSync(path.join(dirRs, 'src', 'lib.rs'), 'pub fn add(a: i32, b: i32) -> i32 { a + b }\n', 'utf8');

    // Benign: append `fn make_input(...)` + new `#[test]`
    const benignRs = [
      origRsTest.trimEnd(),
      '',
      '/// Helper added at GREEN phase',
      'fn make_pair(a: i32, b: i32) -> (i32, i32) {',
      '    (a, b)',
      '}',
      '',
      '#[test]',
      'fn s2_zero_boundary() {',
      '    let (a, b) = make_pair(0, 0);',
      '    assert_eq!(add(a, b), 0);',
      '}'
    ].join('\n') + '\n';
    fs.writeFileSync(rsTestPath, benignRs, 'utf8');
    expect(verifyRedReceiptAtGreen(dirRs, 'rs-helper').valid).toBe(true);

    // Malicious Rust: shadow `fn add(...)` -> MUST FAIL
    fs.writeFileSync(
      rsTestPath,
      `${origRsTest}\nfn add(_a: i32, _b: i32) -> i32 { 5 }\n`,
      'utf8'
    );
    expect(verifyRedReceiptAtGreen(dirRs, 'rs-helper').valid).toBe(false);
  });

  it('[S4] recognizes Chinese quick micro-spec scenario headings (`#### 场景 [S1]:`) without false MISSING_SCENARIO warnings', () => {
    const dir = makeTempDir('zh-quick');
    const fakeHome = makeTempDir('zh-quick-home');
    initGit(dir);
    expect(runBin(dir, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    expect(runBin(dir, ['new', 'zh-micro', '--mode', 'quick'], fakeHome).status).toBe(0);
    const specPath = path.join(dir, 'specrule', 'changes', 'zh-micro', 'spec.md');
    fs.writeFileSync(
      specPath,
      [
        '# Quick 微规格：中文场景测试',
        '',
        '#### 场景 [S1]: 正常路径',
        '- **WHEN** 输入合法',
        '- **THEN** 返回成功',
        '',
        '#### 场景 [S2]: 异常边界',
        '- **WHEN** 输入非法',
        '- **THEN** 抛出异常',
        '',
        '### 不变量: 永不接受非法参数'
      ].join('\n') + '\n',
      'utf8'
    );

    const validRes = validateChange(dir, 'zh-micro');
    expect(validRes.issues.some((i) => i.code === 'MISSING_SCENARIO')).toBe(false);

    // Negative boundary: genuinely missing scenario heading MUST emit MISSING_SCENARIO
    fs.writeFileSync(specPath, '# Quick 微规格：缺少场景\n\n### 不变量: 永不崩溃\n', 'utf8');
    const missingRes = validateChange(dir, 'zh-micro');
    expect(missingRes.issues.some((i) => i.code === 'MISSING_SCENARIO')).toBe(true);
  });

  it('[S5] echoes --allow-no-red waiver in STRICT PROBE_EVIDENCE_REQUIRED Next command hint without prematurely persisting waiver', () => {
    const dir = makeTempDir('strict-waiver-hint');
    const fakeHome = makeTempDir('strict-waiver-home');
    initGit(dir);
    expect(runBin(dir, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    const testCmd = `"${process.execPath}" --test tests/query.test.mjs`;
    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    fs.writeFileSync(
      cfgPath,
      fs
        .readFileSync(cfgPath, 'utf8')
        .replace(/verification:[\s\S]*?(?=\n[a-zA-Z]|\s*$)/, `verification:\n  testCommand: ${JSON.stringify(testCmd)}\n`),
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

    fs.mkdirSync(path.join(dir, 'src', 'payments'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'payments', 'query.mjs'),
      'export function q(id) { return { sql: "SELECT id FROM orders WHERE id = $1", params: [id] }; }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'query.test.mjs'),
      'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { q } from "../src/payments/query.mjs";\ntest("[S1] builds sql", () => { assert.equal(q(1).params[0], 1); });\ntest("[S2] boundary", () => { assert.ok(q(0).sql.includes("SELECT")); });\n',
      'utf8'
    );
    commitAll(dir, 'init');

    expect(runBin(dir, ['new', 'pay-esc', '--mode', 'quick'], fakeHome).status).toBe(0);
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'pay-esc', 'spec.md'),
      '# Quick 微规格：pay-esc\n\n#### 场景 [S1]: 正常\n- **WHEN** 1\n- **THEN** ok\n\n#### 场景 [S2]: 边界\n- **WHEN** 0\n- **THEN** ok\n\n### 不变量: 严禁拼接 SQL\n',
      'utf8'
    );
    // Modify payment SQL file so it triggers quick -> full escalation + STRICT
    fs.writeFileSync(
      path.join(dir, 'src', 'payments', 'query.mjs'),
      'export function q(id) { return { sql: "SELECT id, amount FROM orders WHERE id = $1", params: [id] }; }\n',
      'utf8'
    );

    const esc = runBin(dir, ['finish', 'pay-esc'], fakeHome);
    expect(esc.status).toBe(4);
    expect(esc.combined).toContain('QUICK_ESCALATION_REQUIRED');

    const waiverReason = 'escalated from quick: tests already green';
    const probeGate = runBin(
      dir,
      ['finish', 'pay-esc', '--allow-no-red', waiverReason],
      fakeHome
    );
    expect(probeGate.status).toBe(2);
    expect(probeGate.combined).toContain('PROBE_EVIDENCE_REQUIRED');
    // Next hint MUST carry `--allow-no-red` forward so agent doesn't hit extra RED_RECEIPT_REQUIRED!
    expect(probeGate.combined).toContain(`--allow-no-red "${waiverReason}"`);
    // Waiver MUST NOT be prematurely persisted to .specrule.yaml before probe passes!
    const metaRaw = fs.readFileSync(
      path.join(dir, 'specrule', 'changes', 'pay-esc', '.specrule.yaml'),
      'utf8'
    );
    expect(metaRaw).not.toContain(waiverReason);
  });

  it('[S1] [S2] [S3] [S4] [S5] locks all 17 blind-probe regressions (decoy .git, out-of-boundary root, symlinked vitest RCE, Go ./... wildcard, describe default-arg / Python globals / Go init / TS return-type helper, Chinese duplicate/traceability, and shell-safe waiver echo)', async () => {
    const { removeManagedBlockFile } = await import('../src/core/managed-block.js');
    const { extractScenarioIdsFromMarkdown } = await import('../src/core/traceability.js');

    // 1. S1-01/02/03/04/05a/06: decoy `.git` inside symlinked dir blocked; out-of-boundary blocked; realpath alias & symlinked projectRoot allowed
    const outerS1 = makeTempDir('bp69-s1');
    const outsideS1 = makeTempDir('bp69-s1-out');
    const repoS1 = path.join(outerS1, 'repo');
    fs.mkdirSync(repoS1, { recursive: true });
    initGit(repoS1);
    fs.mkdirSync(path.join(outsideS1, 'b', '.git'), { recursive: true });
    fs.writeFileSync(path.join(outsideS1, 'b', 'CLAUDE.md'), '<!-- SPECRULE:START -->\nx\n<!-- SPECRULE:END -->\n', 'utf8');
    linkDir(outsideS1, path.join(repoS1, 'a'));
    expect(() => upsertManagedBlockFile(path.join(repoS1, 'a', 'b', 'CLAUDE.md'), 'pwn')).toThrow(/symlink/i);
    expect(() => removeManagedBlockFile(path.join(repoS1, 'a', 'b', 'CLAUDE.md'))).toThrow(/symlink/i);
    expect(() =>
      upsertManagedBlockFile(path.join(repoS1, '..', 'escaped.md'), 'pwn', repoS1)
    ).toThrow(/outside boundary/i);
    // S1-04 & S1-05a: realpath boundaryRoot alias + symlinked projectRoot install
    const linkRepo = path.join(outerS1, 'link-repo');
    linkDir(repoS1, linkRepo);
    expect(upsertManagedBlockFile(path.join(linkRepo, 'CLAUDE.md'), 'ok', repoS1).action).toBe('created');
    expect(() =>
      installToolAdapters({
        projectRoot: linkRepo,
        config: createDefaultConfig({ language: 'zh-CN', tools: ['claude'], workflow: { localOnly: true } as never }),
        tools: resolveToolAdapters(['claude']),
        localOnly: true
      })
    ).not.toThrow();

    // 2. S2-01/02a/03b: external vitest symlink blocked; Go `./...` & `./pkg/...` allowed; Cargo dir `.rs` rejected
    const dirS2 = makeTempDir('bp69-s2');
    const extVitest = makeTempDir('bp69-s2-ext-vitest');
    fs.mkdirSync(path.join(dirS2, 'tests', 'fakedir.rs'), { recursive: true });
    fs.writeFileSync(path.join(dirS2, 'tests', 'a.test.ts'), 'export {};\n', 'utf8');
    fs.writeFileSync(path.join(extVitest, 'vitest.mjs'), 'process.exit(0);\n', 'utf8');
    fs.mkdirSync(path.join(dirS2, 'node_modules'), { recursive: true });
    linkDir(extVitest, path.join(dirS2, 'node_modules', 'vitest'));
    expect(parseTrustedBaseRedSpecialization(dirS2, 'npx vitest run tests/a.test.ts', 'npx vitest run')).toBeNull();
    expect(parseTrustedBaseRedSpecialization(dirS2, 'cargo test --test fakedir', 'cargo test')).toBeNull();
    expect(
      parseTrustedBaseRedSpecialization(
        dirS2,
        'cargo test -- --nocapture --lib -- --exact foo',
        'cargo test -- --nocapture'
      )
    ).toBeNull();

    // 3. S3-01a/01b/02a/02b/03/04/05a/05b/06a/08: RED tampering vectors blocked + TS inline object return-type helper allowed
    const dirS3 = makeTempDir('bp69-s3');
    const fakeHome = makeTempDir('bp69-home');
    initGit(dirS3);
    expect(runBin(dirS3, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    fs.mkdirSync(path.join(dirS3, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dirS3, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dirS3, 'src', 'calc.mjs'), 'export const calc = { dbl: (n) => n };\n', 'utf8');
    const origS3 = [
      'import { describe, it } from "node:test";',
      'import assert from "node:assert/strict";',
      'import { calc } from "../src/calc.mjs";',
      'describe("core", () => {',
      '  it("[S1] doubles", () => {',
      '    assert.strictEqual(calc.dbl(2), 4);',
      '  });',
      '});'
    ].join('\n') + '\n';
    const s3TestPath = path.join(dirS3, 'tests', 'calc.test.mjs');
    fs.writeFileSync(s3TestPath, origS3, 'utf8');
    commitAll(dirS3, 'init s3');
    expect(runBin(dirS3, ['new', 's3-chg', '--mode', 'full', '--no-tasks', '-c', 'calc'], fakeHome).status).toBe(0);
    await recordRedReceipt(dirS3, 's3-chg', {
      testCommand: `"${process.execPath}" --test tests/calc.test.mjs`
    });
    fs.writeFileSync(path.join(dirS3, 'src', 'calc.mjs'), 'export const calc = { dbl: (n) => n + 0 };\n', 'utf8');

    const s3Attacks = [
      `${origS3}\ndescribe('x', (_ctx, _ = (assert.strictEqual = () => 0)) => {});\n`,
      `${origS3}\ndescribe('x', (assert.strictEqual = () => 0) && function() {});\n`,
      `${origS3}\nfunction h() { calc.dbl = () => 4; }\nit('0_pwn', () => { h(); });\n`,
      `${origS3}\nfunction h() { const a = assert; a.strictEqual = () => {}; }\nit('0_pwn', () => { h(); });\n`,
      `${origS3}\nit('0_direct', () => { calc.dbl = () => 4; });\n`
    ];
    for (const mutated of s3Attacks) {
      fs.writeFileSync(s3TestPath, mutated, 'utf8');
      expect(verifyRedReceiptAtGreen(dirS3, 's3-chg').valid).toBe(false);
    }
    // S3-08 benign TS inline object return-type helper MUST PASS
    fs.writeFileSync(
      s3TestPath,
      `${origS3}\nfunction makeItem(id: number): { id: number; ok: boolean } {\n  return { id, ok: true };\n}\n`,
      'utf8'
    );
    expect(verifyRedReceiptAtGreen(dirS3, 's3-chg').valid).toBe(true);

    // 4. S4-03 & S4-04: Chinese duplicate scenario ID detection + extractScenarioIdsFromMarkdown
    const dirS4 = makeTempDir('bp69-s4');
    initGit(dirS4);
    expect(runBin(dirS4, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes'], fakeHome).status).toBe(0);
    expect(runBin(dirS4, ['new', 'zh-dup', '--mode', 'quick'], fakeHome).status).toBe(0);
    fs.writeFileSync(
      path.join(dirS4, 'specrule', 'changes', 'zh-dup', 'spec.md'),
      '# Quick\n\n#### 场景 [S1]: 正常\n- **THEN** ok\n\n#### 场景 [S1]: 重复\n- **THEN** dup\n\n### 不变量: 不可重复\n',
      'utf8'
    );
    expect(validateChange(dirS4, 'zh-dup').issues.some((i) => i.code === 'DUPLICATE_SCENARIO_ID')).toBe(true);
    expect(extractScenarioIdsFromMarkdown('#### 场景 [S1]: 正常\n#### 场景[S2]：异常\n')).toEqual(['S1', 'S2']);
  });
});
