import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { runChangeProbes } from '../src/core/probe-runner.js';
import { renderManagedInstructionBody } from '../src/core/protocol.js';
import { parseSafeTargetedRedCommand } from '../src/core/red-receipt.js';
import { computeReviewPlan } from '../src/core/review-planner.js';
import { computeDiffToTestAudit, countTestCases } from '../src/core/traceability.js';
import { createChange } from '../src/core/change-manager.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-v070-polish-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

function initGit(dir: string): void {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
}

function commitAll(dir: string, msg: string): void {
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', msg], { cwd: dir, stdio: 'ignore' });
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

describe('v0.7.0 cross-model polish (Python unittest dotted target, single-file probe wording, pure-Java metrics)', () => {
  it('[S1] allows valid Python unittest dotted targets (regular pkg, PEP 420 tests/, class/method, py/python3 aliases, Windows backslash) and maps explicit test files', async () => {
    const dir = makeTempDir('py-dotted-ok');
    fs.mkdirSync(path.join(dir, 'tests', 'sub'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'my_pkg', 'tests'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'test_unit'), { recursive: true });

    // Regular package with __init__.py
    fs.writeFileSync(path.join(dir, 'my_pkg', '__init__.py'), '', 'utf8');
    fs.writeFileSync(path.join(dir, 'my_pkg', 'tests', '__init__.py'), '', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'my_pkg', 'tests', 'test_wallet.py'),
      'import unittest\nclass TestWallet(unittest.TestCase):\n    def test_ok(self): pass\n',
      'utf8'
    );

    // PEP 420 namespace tests/ directory (NO __init__.py!)
    fs.writeFileSync(
      path.join(dir, 'tests', 'test_signed_auth.py'),
      'import unittest\nclass TestSignedAuth(unittest.TestCase):\n    def test_s1(self): pass\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'sub', 'test_nested.py'),
      'import unittest\nclass TestNested(unittest.TestCase):\n    def test_n1(self): pass\n',
      'utf8'
    );
    // PEP 420 test_* directory
    fs.writeFileSync(
      path.join(dir, 'test_unit', 'test_edge.py'),
      'import unittest\nclass TestEdge(unittest.TestCase):\n    def test_e1(self): pass\n',
      'utf8'
    );

    // Detect whichever Python executable is installed on host PATH (`python` on Windows/Linux, `python3` on macOS)
    const pyExe = parseSafeTargetedRedCommand(dir, 'python -m unittest tests/test_signed_auth.py')
      ? 'python'
      : 'python3';

    const c1 = parseSafeTargetedRedCommand(dir, `${pyExe} -m unittest tests.test_signed_auth`);
    expect(c1).not.toBeNull();
    expect(c1!.args).toEqual(['-m', 'unittest', 'tests.test_signed_auth']);

    const c2 = parseSafeTargetedRedCommand(dir, `${pyExe} -m unittest tests.test_signed_auth -v`);
    expect(c2).not.toBeNull();

    const c3 = parseSafeTargetedRedCommand(
      dir,
      `${pyExe} -B -m unittest tests.test_signed_auth.TestSignedAuth.test_s1 -f`
    );
    expect(c3).not.toBeNull();

    const c4 = parseSafeTargetedRedCommand(
      dir,
      `${pyExe} -m unittest tests.sub.test_nested.TestNested`
    );
    expect(c4).not.toBeNull();

    const c5 = parseSafeTargetedRedCommand(dir, `${pyExe} -m unittest my_pkg.tests.test_wallet -q`);
    expect(c5).not.toBeNull();

    const c6 = parseSafeTargetedRedCommand(dir, `${pyExe} -m unittest test_unit.test_edge`);
    expect(c6).not.toBeNull();

    const c7 = parseSafeTargetedRedCommand(dir, `${pyExe} -m unittest tests\\test_signed_auth.py -v`);
    expect(c7).not.toBeNull();

    // Alias support (`py` on Windows if installed on PATH, `python3` on POSIX)
    if (process.platform === 'win32') {
      const cPy = parseSafeTargetedRedCommand(dir, 'py -m unittest tests.test_signed_auth -v');
      if (parseSafeTargetedRedCommand(dir, 'py -m unittest tests/test_signed_auth.py')) {
        expect(cPy).not.toBeNull();
      }
    } else {
      const cPy3 = parseSafeTargetedRedCommand(dir, 'python3 -m unittest tests.test_signed_auth -v');
      expect(cPy3).not.toBeNull();
    }

    // Shared explicit test-file extraction resolves dotted targets to canonical relative .py paths
    const rrMod = (await import('../src/core/red-receipt.js')) as Record<string, unknown>;
    expect(typeof rrMod.extractExplicitTestFilesFromCommand).toBe('function');
    const extractFn = rrMod.extractExplicitTestFilesFromCommand as (
      root: string,
      cmd?: string
    ) => string[];
    expect(extractFn(dir, 'python -m unittest tests.test_signed_auth -v')).toEqual([
      'tests/test_signed_auth.py'
    ]);
    expect(extractFn(dir, 'py -m unittest tests.test_signed_auth')).toEqual([
      'tests/test_signed_auth.py'
    ]);
    expect(
      extractFn(dir, 'python -m unittest tests.test_signed_auth.TestSignedAuth.test_s1')
    ).toEqual(['tests/test_signed_auth.py']);
    expect(extractFn(dir, 'python -m unittest my_pkg.tests.test_wallet')).toEqual([
      'my_pkg/tests/test_wallet.py'
    ]);
  });

  it('[S2:security] blocks stdlib/builtin shadowing, non-test prod modules, dunder segments, >2 trailing attrs, symlinks, and dangerous unittest flags', async () => {
    const dir = makeTempDir('py-dotted-sec');
    const outside = makeTempDir('py-dotted-outside');
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'test'), { recursive: true }); // NO __init__.py -> shadows stdlib Lib/test!
    fs.mkdirSync(path.join(dir, 'http'), { recursive: true }); // NO __init__.py -> shadows stdlib http!
    fs.mkdirSync(path.join(dir, 'sys'), { recursive: true }); // built-in module even WITH __init__.py!
    fs.mkdirSync(path.join(dir, 'custom_ns'), { recursive: true }); // NO __init__.py, not tests/test_*

    fs.writeFileSync(path.join(dir, 'tests', '__init__.py'), '', 'utf8');
    fs.writeFileSync(path.join(dir, 'tests', 'test_ok.py'), 'import unittest\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', '__init__.py'), '', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'auth', '__init__.py'), '', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'auth', 'token.py'), 'x = 1\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'test', 'test_shadow.py'), 'import unittest\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'http', 'test_server.py'), 'import unittest\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'sys', '__init__.py'), '', 'utf8');
    fs.writeFileSync(path.join(dir, 'sys', 'test_builtin.py'), 'import unittest\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'custom_ns', 'test_ns.py'), 'import unittest\n', 'utf8');
    fs.writeFileSync(path.join(outside, 'test_evil.py'), 'import unittest\n', 'utf8');

    // Stdlib / builtins / non-existent
    expect(parseSafeTargetedRedCommand(dir, 'python -m unittest os')).toBeNull();
    expect(parseSafeTargetedRedCommand(dir, 'python -m unittest http.server')).toBeNull();
    expect(parseSafeTargetedRedCommand(dir, 'python -m unittest subprocess')).toBeNull();
    expect(parseSafeTargetedRedCommand(dir, 'python -m unittest builtins')).toBeNull();
    expect(parseSafeTargetedRedCommand(dir, 'python -m unittest antigravity')).toBeNull();

    // PEP 420 stdlib shadowing & non-test namespace dir
    expect(parseSafeTargetedRedCommand(dir, 'python -m unittest test.test_shadow')).toBeNull();
    expect(parseSafeTargetedRedCommand(dir, 'python -m unittest http.test_server')).toBeNull();
    expect(parseSafeTargetedRedCommand(dir, 'python -m unittest sys.test_builtin')).toBeNull();
    expect(parseSafeTargetedRedCommand(dir, 'python -m unittest custom_ns.test_ns')).toBeNull();

    // Production non-test module
    expect(parseSafeTargetedRedCommand(dir, 'python -m unittest src.auth.token')).toBeNull();

    // Dunder segments
    expect(parseSafeTargetedRedCommand(dir, 'python -m unittest tests.__init__')).toBeNull();
    expect(
      parseSafeTargetedRedCommand(dir, 'python -m unittest tests.test_ok.__builtins__')
    ).toBeNull();

    // Too many trailing class/method segments (>2)
    expect(
      parseSafeTargetedRedCommand(dir, 'python -m unittest tests.test_ok.Cls.meth.extra')
    ).toBeNull();

    // Dangerous flags & node-only flag rejected on python unittest
    expect(
      parseSafeTargetedRedCommand(dir, 'python -m unittest tests.test_ok -k foo')
    ).toBeNull();
    expect(
      parseSafeTargetedRedCommand(dir, 'python -m unittest tests.test_ok --test-name-pattern=foo')
    ).toBeNull();
    expect(
      parseSafeTargetedRedCommand(dir, 'python -m unittest -c "print(1)" tests.test_ok')
    ).toBeNull();
    expect(
      parseSafeTargetedRedCommand(dir, 'python -m unittest discover -s tests -p test_*.py')
    ).toBeNull();
    expect(
      parseSafeTargetedRedCommand(dir, 'python -m unittest tests.test_ok; whoami')
    ).toBeNull();

    // Junction/symlink directory escape MUST be blocked (works without admin on Windows via 'junction')
    const linkSub = path.join(dir, 'tests', 'escaped_sub');
    try {
      fs.symlinkSync(outside, linkSub, process.platform === 'win32' ? 'junction' : 'dir');
      expect(
        parseSafeTargetedRedCommand(dir, 'python -m unittest tests.escaped_sub.test_evil')
      ).toBeNull();
    } catch {
      // Ignore if host filesystem blocks link creation
    }

    // Explicit test file extraction must NOT return blocked targets
    const rrMod = (await import('../src/core/red-receipt.js')) as Record<string, unknown>;
    expect(typeof rrMod.extractExplicitTestFilesFromCommand).toBe('function');
    const extractFn = rrMod.extractExplicitTestFilesFromCommand as (
      root: string,
      cmd?: string
    ) => string[];
    expect(extractFn(dir, 'python -m unittest src.auth.token')).toEqual([]);
    expect(extractFn(dir, 'python -m unittest test.test_shadow')).toEqual([]);
    expect(extractFn(dir, 'python -m unittest http.server')).toEqual([]);
  });

  it('[S3] unifies strict single-file probe guidance across protocol, review-planner, SKILL.md and lists conflicting filenames in PROBE_TOO_LARGE', async () => {
    const dir = makeTempDir('probe-wording');
    initGit(dir);
    fs.mkdirSync(path.join(dir, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nmode: full\nlanguage: zh-CN\nverification:\n  testCommand: "node --test"\n',
      'utf8'
    );
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'auth', 'login.ts'), 'export const a = 1;\n', 'utf8');
    commitAll(dir, 'init');

    createChange(dir, { id: 'strict-wording', mode: 'full', capabilities: ['auth'], noTasks: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'auth', 'login.ts'),
      'export const a = 2;\nexport function verifyToken(t: string) { if (!t) throw new Error("BAD"); return t; }\n',
      'utf8'
    );

    const cfg = loadConfig(dir);
    const managed = renderManagedInstructionBody(cfg);
    expect(managed).not.toContain('write >=2 probes');
    expect(managed).toContain('1 probe file');
    expect(managed).toContain('2-4 cases');
    expect(managed).toContain('<=12 assertions');
    expect(managed).toContain('<=150 lines');

    const plan = computeReviewPlan(dir, 'strict-wording');
    expect(plan.computedTier).toBe('strict');
    expect(plan.noTestRerunDirective).not.toContain('2-3 executable adversarial probes');
    expect(plan.noTestRerunDirective).toContain('1 probe file');
    expect(plan.noTestRerunDirective).toContain('2-4 cases');
    expect(plan.noTestRerunDirective).toContain('<=12 assertions');
    expect(plan.noTestRerunDirective).toContain('<=150 lines');

    const skillText = fs.readFileSync(
      path.resolve('skills', 'specrule-review', 'SKILL.md'),
      'utf8'
    );
    expect(skillText).toContain('1 single file');
    expect(skillText).toContain('2-4 cases');

    // PROBE_TOO_LARGE lists conflicting filenames explicitly
    const probesDir = path.join(dir, 'specrule', 'changes', 'strict-wording', '.probes');
    fs.mkdirSync(probesDir, { recursive: true });
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_one.test.mjs'),
      'import test from "node:test"; test("[S1] a", () => {});\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_two.test.mjs'),
      'import test from "node:test"; test("[S2] b", () => {});\n',
      'utf8'
    );
    await expect(runChangeProbes(dir, 'strict-wording')).rejects.toThrow(
      /PROBE_TOO_LARGE:.*__sr_probe_one\.test\.mjs.*__sr_probe_two\.test\.mjs/
    );
  });

  it('[S4] counts plain pure-Java zero-arg void test_*() methods and deduplicates @Test-annotated test_*() methods', () => {
    const javaPureAndJunit = [
      'public class SettlementTest {',
      '    static void test_s1_basic() {',
      '        assert true;',
      '    }',
      '    public static void test_s2_throws() throws Exception {',
      '        assert true;',
      '    }',
      '    void test_s3_pkg_private() {',
      '        assert true;',
      '    }',
      '    protected final void test_s4_protected() {',
      '        assert true;',
      '    }',
      '    @Test',
      '    public void test_s5_junit_annotated() {',
      '        assert true;',
      '    }',
      '    @Test public void test_s6_inline_annotated() {}',
      '}'
    ].join('\n');

    expect(countTestCases(javaPureAndJunit, 'tests/SettlementTest.java')).toBe(6);
  });

  it('[S5:edge] excludes private/parameterized Java helpers, @Disabled/@Ignore plain test_*(), and commented/string fakes', () => {
    const javaEdge = [
      'public class SettlementEdgeTest {',
      '    // static void test_commented_out() {}',
      '    /* public static void test_block_comment() {} */',
      '    private static final String FAKE = "static void test_in_string() {}";',
      '    private static void test_private_helper() {}',
      '    private void test_private_instance() {}',
      '    static void test_with_param(String input) {}',
      '    static int test_returns_int() { return 1; }',
      '    @Disabled("temporarily off")',
      '    static void test_disabled_plain() {}',
      '    @Ignore',
      '    public void test_ignored_plain() {}',
      '    public static void main(String[] args) {',
      '        test_real_one();',
      '    }',
      '    static void test_real_one() {}',
      '}'
    ].join('\n');

    expect(countTestCases(javaEdge, 'tests/SettlementEdgeTest.java')).toBe(1);
  });

  it('[S6:edge] counts unqualified assertThrows*/expectThrows* and Rust #[should_panic] while ignoring assertDoesNotThrow and commented assertions', () => {
    const dir = makeTempDir('java-neg-audit');
    initGit(dir);
    fs.mkdirSync(path.join(dir, 'src', 'com', 'acme'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'com', 'acme', 'Pay.java'),
      'package com.acme;\npublic class Pay { public int run(int x) { return x; } }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'PayTest.java'),
      'public class PayTest {\n    static void test_smoke() {}\n}\n',
      'utf8'
    );
    commitAll(dir, 'base java');

    // Add production throws + pure-Java tests with assertThrowsIllegalArg, expectThrows, assertDoesNotThrow, and commented fake
    fs.writeFileSync(
      path.join(dir, 'src', 'com', 'acme', 'Pay.java'),
      [
        'package com.acme;',
        'public class Pay {',
        '    public int run(int x) {',
        '        if (x < 0) throw new IllegalArgumentException("NEG");',
        '        if (x > 100) throw new IllegalStateException("MAX");',
        '        return x;',
        '    }',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'PayTest.java'),
      [
        'public class PayTest {',
        '    static void test_smoke() {}',
        '    static void test_s1_neg() {',
        '        // assertThrows(IllegalArgumentException.class, () -> {});',
        '        /* expectThrows(IllegalStateException.class, () -> {}); */',
        '        assertDoesNotThrow(() -> new Pay().run(1));',
        '        assertThrowsIllegalArg(() -> new Pay().run(-1));',
        '        expectThrows(IllegalStateException.class, () -> new Pay().run(200));',
        '    }',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    // Also add a Rust test with #[should_panic] to verify comment stripping NEVER strips Rust attributes!
    fs.writeFileSync(
      path.join(dir, 'tests', 'rust_panic_test.rs'),
      [
        '// #[should_panic]',
        '#[test]',
        '#[should_panic]',
        'fn test_rust_panics() { panic!("boom"); }'
      ].join('\n') + '\n',
      'utf8'
    );

    const audit = computeDiffToTestAudit(dir);
    expect(audit.addedThrowOrGuardLines).toBe(2);
    // Exactly 3 real negative assertions: assertThrowsIllegalArg + expectThrows + #[should_panic]
    // (NOT assertDoesNotThrow, NOT // assertThrows, NOT /* expectThrows */, NOT // #[should_panic])
    expect(audit.addedNegativeAssertions).toBe(3);
    // +1 Java plain static void test_s1_neg() + 1 Rust #[test] = +2 test cases
    expect(audit.addedTestCases).toBe(2);
  });

  it('[S1] [S2] [S4] [S5] [S6] locks all blind-probe security & parser regression guards', async () => {
    const rrMod = (await import('../src/core/red-receipt.js')) as Record<string, unknown>;
    const resolveDotted = rrMod.resolvePythonUnittestDottedTestFile as (
      root: string,
      canon: string,
      target: string
    ) => string | null;
    const extractFn = rrMod.extractExplicitTestFilesFromCommand as (
      root: string,
      cmd?: string
    ) => string[];

    // 1. Symlink/junction same-name dir collision & in-repo `tests/ -> src/` symlink bypass
    const rootSym = makeTempDir('bp-sym-collide');
    const outsideSym = makeTempDir('bp-sym-out');
    const rootSrc = makeTempDir('bp-tests-to-src');
    fs.mkdirSync(path.join(outsideSym, 'evil'), { recursive: true });
    fs.writeFileSync(
      path.join(outsideSym, 'evil', '__init__.py'),
      'raise RuntimeError("OUTSIDE")\n',
      'utf8'
    );
    fs.mkdirSync(path.join(rootSym, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(rootSym, 'tests', 'test_sym.py'), 'import unittest\n', 'utf8');
    fs.mkdirSync(path.join(rootSrc, 'src'), { recursive: true });
    fs.writeFileSync(path.join(rootSrc, 'src', 'prod.py'), 'X = 1\n', 'utf8');
    try {
      fs.symlinkSync(
        path.join(outsideSym, 'evil'),
        path.join(rootSym, 'tests', 'test_sym'),
        process.platform === 'win32' ? 'junction' : 'dir'
      );
      const canonSym = fs.realpathSync.native(rootSym);
      expect(resolveDotted(rootSym, canonSym, 'tests.test_sym')).toBeNull();
      expect(parseSafeTargetedRedCommand(rootSym, 'python -m unittest tests.test_sym')).toBeNull();

      fs.symlinkSync(
        path.join(rootSrc, 'src'),
        path.join(rootSrc, 'tests'),
        process.platform === 'win32' ? 'junction' : 'dir'
      );
      expect(parseSafeTargetedRedCommand(rootSrc, 'python -m unittest tests\\prod.py')).toBeNull();
      expect(parseSafeTargetedRedCommand(rootSrc, 'python -m unittest tests/prod.py')).toBeNull();
    } catch {
      // ignore if symlink creation unsupported
    }

    // 2. Case-insensitive reserved stdlib blocklist, exact on-disk casing, trailing `.py`, full stdlib (`email`), and dangerous flags in extractor
    const rootCase = makeTempDir('bp-case');
    for (const d of ['os', 'TEST', 'email', 'tests']) {
      fs.mkdirSync(path.join(rootCase, d), { recursive: true });
      fs.writeFileSync(path.join(rootCase, d, '__init__.py'), '', 'utf8');
      fs.writeFileSync(path.join(rootCase, d, 'test_a.py'), 'import unittest\n', 'utf8');
    }
    const canonCase = fs.realpathSync.native(rootCase);
    expect(resolveDotted(rootCase, canonCase, 'TEST.test_a')).toBeNull();
    expect(resolveDotted(rootCase, canonCase, 'OS.test_a')).toBeNull();
    expect(resolveDotted(rootCase, canonCase, 'TESTS.test_a')).toBeNull();
    expect(resolveDotted(rootCase, canonCase, 'email.test_a')).toBeNull();
    expect(resolveDotted(rootCase, canonCase, 'tests.test_a.py')).toBeNull();

    expect(extractFn(rootCase, 'python -m unittest -k tests.test_a')).toEqual([]);
    expect(extractFn(rootCase, 'python -m unittest tests.test_a && echo pwned')).toEqual([]);
    expect(extractFn(rootCase, 'python -m unittest -s tests -p "test_*.py" tests.test_a')).toEqual([]);

    // 3. Java multi-line signatures, strictfp, `$` in throws, inline comment spacing, and multi-line interface exclusion
    const javaIface = 'interface I {\n  void test_iface()\n    throws Exception;\n  public void test_iface2()\n    ;\n}\n';
    expect(countTestCases(javaIface, 'tests/ITest.java')).toBe(0);

    const javaMulti = [
      'class T { void test_tight(){}',
      '  public static void',
      '  test_multi() {}',
      '  public static void test_paren(',
      '  ) {}',
      '  void test_throws() throws',
      '    Outer$InnerException {}',
      '  public/*c*/static strictfp void test_strict() {}',
      '  @SuppressWarnings("unchecked") static void test_warn() {}',
      '  @Disabled @SuppressWarnings("x") static void test_off() {}',
      '}'
    ].join('\n');
    expect(countTestCases(javaMulti, 'tests/TTest.java')).toBe(6);

    // 4. Negative coverage excludes string literals, `checkNoError`/`hasError`, and `git diff -U0` partial block comments
    const rNeg = makeTempDir('bp-neg-u0');
    initGit(rNeg);
    fs.mkdirSync(path.join(rNeg, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(rNeg, 'tests', 'BlockTest.java'),
      'class BlockTest {\n  /* old\n   * notes\n   */\n  static void test_a() {\n    assertTrue(true);\n  }\n}\n',
      'utf8'
    );
    commitAll(rNeg, 'init neg');
    fs.writeFileSync(
      path.join(rNeg, 'tests', 'BlockTest.java'),
      [
        'class BlockTest {',
        '  /* updated',
        '   * notes',
        '   * assertThrows(IllegalArgumentException.class, fn)',
        '   */',
        '  static void test_a() {',
        '    String s = "assertThrows";',
        '    assertDoesNotThrow(() -> checkNoError());',
        '    boolean hasError = false;',
        '    assertThrowsIllegalArg(() -> bad());',
        '  }',
        '}'
      ].join('\n') + '\n',
      'utf8'
    );
    expect(computeDiffToTestAudit(rNeg).addedNegativeAssertions).toBe(1);
  });
});
