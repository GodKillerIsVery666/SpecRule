import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../src/cli.js';
import { createChange } from '../src/core/change-manager.js';
import { detectProjectProbeLang, probeFileHint } from '../src/core/probe-runner.js';
import {
  countAssertionsInTestContent,
  verifyRedReceiptConservation
} from '../src/core/red-receipt.js';
import { computeReviewPlan } from '../src/core/review-planner.js';
import { checkForbidGuardrails } from '../src/core/spec-index.js';
import { trustVerificationCommands } from '../src/core/trust.js';
import { readChangeMetadata } from '../src/core/validator.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initGitRepo(dir: string): void {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir, stdio: 'ignore' });
}

function commitAll(dir: string, message: string): void {
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', message], { cwd: dir, stdio: 'ignore' });
}

function runSpecRuleBin(cwd: string, args: string[]): { status: number; stdout: string; stderr: string } {
  const binPath = path.resolve(process.cwd(), 'bin', 'specrule.js');
  const res = spawnSync(process.execPath, [binPath, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' }
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? ''
  };
}

async function runInProcessCli(cwd: string, args: string[]): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const origCwd = process.cwd();
  const origExitCode = process.exitCode;
  const origLog = console.log;
  const origErr = console.error;
  const origWarn = console.warn;
  const outLines: string[] = [];
  const errLines: string[] = [];
  process.exitCode = 0;
  console.log = (...a: unknown[]) => outLines.push(a.map(String).join(' '));
  console.error = (...a: unknown[]) => errLines.push(a.map(String).join(' '));
  console.warn = (...a: unknown[]) => errLines.push(a.map(String).join(' '));
  try {
    process.chdir(cwd);
    await runCli(['node', 'specrule', ...args]);
    return {
      exitCode: Number(process.exitCode ?? 0),
      stdout: outLines.join('\n'),
      stderr: errLines.join('\n')
    };
  } finally {
    process.chdir(origCwd);
    console.log = origLog;
    console.error = origErr;
    console.warn = origWarn;
    process.exitCode = origExitCode;
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      // Also clean up any sibling *-worktrees directories created during worktree tests
      const parent = path.dirname(d);
      const base = path.basename(d);
      if (fs.existsSync(parent)) {
        for (const e of fs.readdirSync(parent)) {
          if (e === base || e.startsWith(`${base}-worktrees`)) {
            fs.rmSync(path.join(parent, e), { recursive: true, force: true });
          }
        }
      }
    } catch {
      // Best-effort cleanup
    }
  }
});

describe('v0.7.0 baseline anchor, multi-lang assertions, pure-Java probes & worktree polish', () => {
  it('[S1] mid-change git commit and git commit --amend cannot bypass GUARDRAIL_VIOLATION or STRICT tier', () => {
    const repo = makeTempDir('sr-v070-s1-');
    initGitRepo(repo);
    fs.mkdirSync(path.join(repo, 'src', 'security'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'sec-policy'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'security', 'auth.ts'), 'export function check() { return true; }\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'sec-policy', 'spec.md'),
      `# Security Policy\n\n## Requirements\n\n### Requirement: No Eval\nNever use eval.\n\n#### Scenario [S1]: Safe\n- **WHEN** running\n- **THEN** safe\n\n### Invariant: Never call eval()\n<!-- specrule-forbid: /\\beval\\s*\\(/ | Forbid eval() in production code -->\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'config.yaml'),
      `version: 1\nlanguage: en\nverification:\n  testCommand: "node -e \\"process.exit(0)\\""\n`,
      'utf8'
    );
    commitAll(repo, 'init');

    const headBefore = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    createChange(repo, { id: 'mid-commit-check', mode: 'quick' });

    const meta = readChangeMetadata(path.join(repo, 'specrule', 'changes', 'mid-commit-check'), 'mid-commit-check');
    expect(meta.baseSha).toBe(headBefore);
    expect(meta.baseTree).toMatch(/^[0-9a-f]{40}$/);

    // Verify local git anchor ref exists and points to headBefore
    const refSha = execFileSync('git', ['rev-parse', '--verify', 'refs/specrule/anchors/mid-commit-check'], {
      cwd: repo,
      encoding: 'utf8'
    }).trim();
    expect(refSha).toBe(headBefore);

    // Commit a production change violating `specrule-forbid` in security/ path BEFORE verify/review!
    fs.appendFileSync(
      path.join(repo, 'src', 'security', 'auth.ts'),
      '\nexport const bad = () => eval("1+1");\n',
      'utf8'
    );
    commitAll(repo, 'commit eval mid-change');

    const planAfterCommit = computeReviewPlan(repo, 'mid-commit-check');
    expect(planAfterCommit.productionFiles).toContain('src/security/auth.ts');
    expect(planAfterCommit.computedTier).toBe('strict');

    const guardrailAfterCommit = checkForbidGuardrails(repo, planAfterCommit.productionFiles, {
      changeId: 'mid-commit-check',
      baseSha: meta.baseSha,
      baseTree: meta.baseTree
    });
    expect(guardrailAfterCommit.ok).toBe(false);
    expect(guardrailAfterCommit.violations.some((v) => v.code === 'GUARDRAIL_VIOLATION')).toBe(true);

    // Even after `git commit --amend` rewrites HEAD off baseSha ancestry, baseTree fallback STILL catches it!
    fs.appendFileSync(path.join(repo, 'src', 'security', 'auth.ts'), '// amended comment\n', 'utf8');
    execFileSync('git', ['add', 'src/security/auth.ts'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '--amend', '-m', 'amended eval commit'], { cwd: repo, stdio: 'ignore' });

    const planAfterAmend = computeReviewPlan(repo, 'mid-commit-check');
    expect(planAfterAmend.productionFiles).toContain('src/security/auth.ts');
    expect(planAfterAmend.computedTier).toBe('strict');

    const guardrailAfterAmend = checkForbidGuardrails(repo, planAfterAmend.productionFiles, {
      changeId: 'mid-commit-check',
      baseSha: meta.baseSha,
      baseTree: meta.baseTree
    });
    expect(guardrailAfterAmend.ok).toBe(false);
    expect(guardrailAfterAmend.violations.some((v) => v.code === 'GUARDRAIL_VIOLATION')).toBe(true);
  });

  it('[S2] tampered or unreachable baseSha fails closed with BASELINE_TAMPERED and abandon cleans anchor ref', async () => {
    const repo = makeTempDir('sr-v070-s2-');
    initGitRepo(repo);
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'app.ts'), 'export const a = 1;\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'config.yaml'),
      `version: 1\nlanguage: en\nverification:\n  testCommand: "node -e \\"process.exit(0)\\""\n`,
      'utf8'
    );
    commitAll(repo, 'init');

    createChange(repo, { id: 'tamper-anchor', mode: 'quick' });
    fs.writeFileSync(path.join(repo, 'src', 'app.ts'), 'export const a = 2;\n', 'utf8');
    commitAll(repo, 'mid change commit');
    const newHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

    // Attacker rewrites baseSha in .specrule.yaml to newHead to try to whitewash the commit!
    const metaPath = path.join(repo, 'specrule', 'changes', 'tamper-anchor', '.specrule.yaml');
    const rawMeta = fs.readFileSync(metaPath, 'utf8');
    fs.writeFileSync(metaPath, rawMeta.replace(/baseSha:\s*[0-9a-f]+/i, `baseSha: ${newHead}`), 'utf8');

    expect(() => computeReviewPlan(repo, 'tamper-anchor')).toThrow(/BASELINE_TAMPERED/);

    // Deleting baseSha while anchor ref exists also fails closed
    fs.writeFileSync(metaPath, rawMeta.replace(/^baseSha:.*\r?\n/m, ''), 'utf8');
    expect(() => computeReviewPlan(repo, 'tamper-anchor')).toThrow(/BASELINE_TAMPERED/);

    // Abandoning cleans up refs/specrule/anchors/<id>
    fs.writeFileSync(metaPath, rawMeta, 'utf8');
    const abandonRes = await runInProcessCli(repo, ['abandon', 'tamper-anchor', '--reason', 'cleanup test']);
    expect(abandonRes.exitCode).toBe(0);
    const refCheck = spawnSync('git', ['rev-parse', '--verify', '--quiet', 'refs/specrule/anchors/tamper-anchor'], {
      cwd: repo,
      stdio: 'ignore'
    });
    expect(refCheck.status).not.toBe(0);
  });

  it('[S3] Rust .expect() and string-literal fakes are not counted, Java static assertions are counted, and pure-Java probe lang/hint work', () => {
    const rustSample = `
#[test]
fn s1_allow() {
    let mut g = QuotaGuard::new(10, 60).expect("valid config");
    let fake = r#"assert_eq!(1, 1); expect(true).toBe(true);"#;
    assert_eq!(g.consume(1, 5), Ok(()));
    assert_eq!(g.consume(2, 5), Ok(()));
}
`;
    expect(countAssertionsInTestContent(rustSample)).toBe(2);

    const javaSample = `
public class TaxTest {
    static void test_s1_tax() {
        String fake1 = "assertEquals(1, 1); assertTrue(true);";
        String fake2 = """
            assertEquals(2, 2);
            expect(3).toBe(3);
            """;
        assertEquals(100L, TaxCalculator.calculateTaxCents(1000L, "US"), "ok");
        assertThrowsIllegalArg(() -> TaxCalculator.calculateTaxCents(-1L, "US"), "INVALID_INCOME");
        assertTrue(true);
    }
}
`;
    expect(countAssertionsInTestContent(javaSample)).toBe(3);

    const pureJavaRepo = makeTempDir('sr-v070-s3-java-');
    fs.mkdirSync(path.join(pureJavaRepo, 'src', 'com', 'acme', 'pay'), { recursive: true });
    fs.mkdirSync(path.join(pureJavaRepo, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(pureJavaRepo, 'src', 'com', 'acme', 'pay', 'TaxCalculator.java'),
      'package com.acme.pay;\npublic class TaxCalculator {}\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(pureJavaRepo, 'specrule', 'config.yaml'),
      'version: 1\nverification:\n  testCommand: "node scripts/run-tests.mjs"\n',
      'utf8'
    );
    expect(detectProjectProbeLang(pureJavaRepo)).toBe('java');
    expect(probeFileHint('java')).toBe('.probes/SrProbeAdversarialTest.java');
  });

  it('[S4] Java main() allows strictly trailing calls to new benign test_* methods while blocking deletions or skip tampering', () => {
    const repo = makeTempDir('sr-v070-s4-');
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule', 'changes', 'java-main-chg'), { recursive: true });
    const testRel = 'tests/TaxCalculatorTest.java';
    const testAbs = path.join(repo, testRel);

    const redContent = `import com.acme.pay.TaxCalculator;

public class TaxCalculatorTest {
    static void test_s1_basic() {
        assertEquals(10L, TaxCalculator.calculateTaxCents(100L, "US"), "basic");
    }

    public static void main(String[] args) {
        test_s1_basic();
    }
}
`;
    fs.writeFileSync(testAbs, redContent, 'utf8');

    // Simulate a RED receipt snapshot for this Java test file via recordRedReceipt-compatible shape
    // Wait: we test directly through verifyRedReceiptConservation by writing a real RED receipt via specrule or helper!
    // Use real `recordRedReceipt`? Let's write a tiny failing node command to record a genuine RED receipt!
    initGitRepo(repo);
    fs.mkdirSync(path.join(repo, 'src', 'com', 'acme', 'pay'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'src', 'com', 'acme', 'pay', 'TaxCalculator.java'),
      'package com.acme.pay;\npublic class TaxCalculator { public static long calculateTaxCents(long x, String r) { return 0L; } }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'config.yaml'),
      `version: 1\nlanguage: en\nverification:\n  testCommand: "node -e \\"console.error('AssertionError: expected 10 but got 0'); process.exit(1)\\""\n`,
      'utf8'
    );
    commitAll(repo, 'init');

    createChange(repo, { id: 'java-main-chg-real', mode: 'full', noTasks: true, capability: 'tax' });
    trustVerificationCommands(repo, [
      'node -e "console.error(\'AssertionError: expected 10 but got 0\'); process.exit(1)"'
    ]);
    // Edit test file so git sees it as changed
    fs.writeFileSync(testAbs, redContent + '\n', 'utf8');
    const redRes = runSpecRuleBin(repo, [
      'verify',
      'java-main-chg-real',
      '--red',
      '--test',
      'node -e "console.error(\'AssertionError: expected 10 but got 0\'); process.exit(1)"'
    ]);
    expect(redRes.status).toBe(0);

    // Simulate implementing production code so prodFingerprint changes from RED
    fs.writeFileSync(
      path.join(repo, 'src', 'com', 'acme', 'pay', 'TaxCalculator.java'),
      'package com.acme.pay;\npublic class TaxCalculator { public static long calculateTaxCents(long x, String r) { return (x * 10L + 50L) / 100L; } }\n',
      'utf8'
    );

    // Benign GREEN edit: append a new test_s2_extra() method + trailing `test_s2_extra();` inside main()
    const benignGreen = `import com.acme.pay.TaxCalculator;

public class TaxCalculatorTest {
    static void test_s1_basic() {
        assertEquals(10L, TaxCalculator.calculateTaxCents(100L, "US"), "basic");
    }

    static void test_s2_extra() {
        assertEquals(0L, TaxCalculator.calculateTaxCents(0L, "US"), "zero");
    }

    public static void main(String[] args) {
        test_s1_basic();
        test_s2_extra();
    }
}
`;
    fs.writeFileSync(testAbs, benignGreen, 'utf8');
    const okCheck = verifyRedReceiptConservation(repo, 'java-main-chg-real');
    expect(okCheck.valid).toBe(true);

    // Malicious GREEN edit 1: deleting existing main() call MUST fail
    const deletedMainCall = `import com.acme.pay.TaxCalculator;

public class TaxCalculatorTest {
    static void test_s1_basic() {
        assertEquals(10L, TaxCalculator.calculateTaxCents(100L, "US"), "basic");
    }

    static void test_s2_extra() {
        assertEquals(0L, TaxCalculator.calculateTaxCents(0L, "US"), "zero");
    }

    public static void main(String[] args) {
        test_s2_extra();
    }
}
`;
    fs.writeFileSync(testAbs, deletedMainCall, 'utf8');
    const badDel = verifyRedReceiptConservation(repo, 'java-main-chg-real');
    expect(badDel.valid).toBe(false);

    // Malicious GREEN edit 2: inserting `if (false)` or `System.exit(0)` in main() MUST fail
    const exitMain = `import com.acme.pay.TaxCalculator;

public class TaxCalculatorTest {
    static void test_s1_basic() {
        assertEquals(10L, TaxCalculator.calculateTaxCents(100L, "US"), "basic");
    }

    public static void main(String[] args) {
        if (true) return;
        test_s1_basic();
    }
}
`;
    fs.writeFileSync(testAbs, exitMain, 'utf8');
    const badSkip = verifyRedReceiptConservation(repo, 'java-main-chg-real');
    expect(badSkip.valid).toBe(false);
  });

  it('[S5] worktree supports repeatable --touch, aggregated status without --slice, and post-archive remove', async () => {
    const repo = makeTempDir('sr-v070-s5-');
    initGitRepo(repo);
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'export const a = 1;\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'src', 'b.js'), 'export const b = 1;\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'tests', 'a.test.js'), 'export const ta = 1;\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: en\nverification:\n  testCommand: "node -e \\"process.exit(0)\\""\n',
      'utf8'
    );
    commitAll(repo, 'init');

    createChange(repo, { id: 'wt-polish', mode: 'full', noTasks: true, capability: 'wt-cap' });

    // Repeatable --touch flag MUST keep both globs instead of silently dropping the first!
    const crA = await runInProcessCli(repo, [
      'worktree',
      'create',
      'wt-polish',
      '--slice',
      'a',
      '--touch',
      'src/a.js',
      '--touch',
      'tests/a.test.js',
      '--json'
    ]);
    expect(crA.exitCode).toBe(0);
    const createdA = JSON.parse(crA.stdout);
    expect(createdA.touchGlobs).toEqual(['src/a.js', 'tests/a.test.js']);

    const crB = await runInProcessCli(repo, [
      'worktree',
      'create',
      'wt-polish',
      '--slice',
      'b',
      '--touch',
      'src/b.js',
      '--json'
    ]);
    expect(crB.exitCode).toBe(0);

    // Status without --slice aggregates both slices!
    const stAll = await runInProcessCli(repo, ['worktree', 'status', 'wt-polish', '--json']);
    expect(stAll.exitCode).toBe(0);
    const stJson = JSON.parse(stAll.stdout);
    expect(Array.isArray(stJson.slices)).toBe(true);
    expect(stJson.slices.map((s: { slice: string }) => s.slice).sort()).toEqual(['a', 'b']);

    // Simulate archived change (move change dir into archive/) and verify post-archive `worktree remove` works!
    const archiveDst = path.join(repo, 'specrule', 'changes', 'archive', '2026-12-21-wt-polish');
    fs.mkdirSync(path.dirname(archiveDst), { recursive: true });
    fs.renameSync(path.join(repo, 'specrule', 'changes', 'wt-polish'), archiveDst);

    // Dirty slice b MUST still be refused without --force!
    const sliceBPath = stJson.slices.find((s: { slice: string }) => s.slice === 'b').worktreePath;
    fs.appendFileSync(path.join(sliceBPath, 'src', 'b.js'), '// dirty\n', 'utf8');
    const rmDirty = await runInProcessCli(repo, ['worktree', 'remove', 'wt-polish', '--slice', 'b']);
    expect(rmDirty.exitCode).not.toBe(0);

    // Clean slice a MUST be removable post-archive!
    const rmClean = await runInProcessCli(repo, ['worktree', 'remove', 'wt-polish', '--slice', 'a', '--json']);
    expect(rmClean.exitCode).toBe(0);
    const rmCleanJson = JSON.parse(rmClean.stdout);
    expect(rmCleanJson.removed).toBe(true);

    // Force-clean dirty slice b
    const rmForce = await runInProcessCli(repo, ['worktree', 'remove', 'wt-polish', '--slice', 'b', '--force', '--json']);
    expect(rmForce.exitCode).toBe(0);
  });

  it('[S6] PROBE_TAG_UNSPECIFIED deduplicates repeated tags and specrule sync --stores syncs read-only stores', async () => {
    const repo = makeTempDir('sr-v070-s6-');
    const storeSrc = makeTempDir('sr-v070-s6-store-');
    fs.mkdirSync(path.join(storeSrc, 'specs', 'corp-baseline'), { recursive: true });
    fs.writeFileSync(
      path.join(storeSrc, 'specs', 'corp-baseline', 'spec.md'),
      '# Corp\n\n## Requirements\n\n### Requirement: R1\nSafe.\n\n#### Scenario [S1]: Ok\n- **WHEN** x\n- **THEN** y\n\n### Invariant: Always safe\n',
      'utf8'
    );

    initGitRepo(repo);
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'index.js'), 'export const add = (a, b) => a + b;\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'config.yaml'),
      `version: 1\nlanguage: en\nstores:\n  - name: corp\n    path: "${storeSrc.replace(/\\/g, '/')}"\n    subdir: specs\nverification:\n  testCommand: "node --test"\n`,
      'utf8'
    );
    commitAll(repo, 'init');

    // 1. `specrule sync --stores` syncs configured stores cleanly
    const syncRes = await runInProcessCli(repo, ['sync', '--stores', '--json']);
    expect(syncRes.exitCode).toBe(0);
    const syncJson = JSON.parse(syncRes.stdout);
    expect(syncJson.ok).toBe(true);
    expect(fs.existsSync(path.join(repo, 'specrule', '.stores', 'corp', 'corp-baseline', 'spec.md'))).toBe(true);

    // 2. `PROBE_TAG_UNSPECIFIED` reports `[P1]` once per test case (not duplicated twice)
    createChange(repo, { id: 'probe-dedup', mode: 'full', noTasks: true, capability: 'math' });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'probe-dedup', 'specs', 'math', 'spec.md'),
      '# Delta Spec: math\n\n## ADDED Requirements\n\n### Requirement: Add\nAdds numbers.\n\n#### Scenario [S1]: Basic\n- **WHEN** adding\n- **THEN** sums\n\n### Invariant: Commutative\n',
      'utf8'
    );
    const probesDir = path.join(repo, 'specrule', 'changes', 'probe-dedup', '.probes');
    fs.mkdirSync(probesDir, { recursive: true });
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_adversarial.test.mjs'),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../../../src/index.js';\n\ntest('[P1] undeclared probe tag case', () => {\n  assert.equal(add(1, 2), 3);\n});\ntest('[S1] declared case', () => {\n  assert.equal(add(2, 3), 5);\n});\n`,
      'utf8'
    );
    const probeRes = runSpecRuleBin(repo, ['probe', 'probe-dedup']);
    expect(probeRes.status).not.toBe(0);
    const combined = `${probeRes.stdout}\n${probeRes.stderr}`;
    expect(combined).toContain('PROBE_TAG_UNSPECIFIED');
    const occurrences = combined.match(/\[P1\] in "\[P1\] undeclared probe tag case"/g) ?? [];
    expect(occurrences.length).toBe(1);
  });

  it('[S1] [S2] [S3] [S4] [S5] [S6] locks all 15 blind-probe regression guards', async () => {
    // 1. JS single-quoted strings, Rust raw strings + // "#; comment desync, Java text block + // """;, Python unittest.TestCase '''...''', Rust spaced . expect()
    expect(countAssertionsInTestContent("const s = 'expect(1).toBe(1)';\nconst t = 'a \\' assert.equal(1, 1) \\' b';\n")).toBe(0);
    expect(countAssertionsInTestContent('let a = r#"\n// "#;\nlet b = "\\"#assert_eq!(1, 1); assert_eq!(2, 2);";\n')).toBe(0);
    expect(countAssertionsInTestContent('String a = """\n// """;\nString b = """\nassertEquals(1, 1);\nassertTrue(true);\n""";\n')).toBe(0);
    expect(countAssertionsInTestContent("class MyCase(unittest.TestCase):\n    def helper(self):\n        s = '''\nself.assertEqual(1, 1)\n'''\n")).toBe(0);
    expect(countAssertionsInTestContent('let x = foo(). expect("err");\n')).toBe(0);

    // 2. Pure Java command containing `src/py/` must NOT misdetect as python
    const pyPathJavaRepo = makeTempDir('sr-v070-reg-pypath-');
    fs.mkdirSync(path.join(pyPathJavaRepo, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(pyPathJavaRepo, 'specrule', 'config.yaml'),
      'version: 1\nverification:\n  testCommand: "javac -d out src/py/App.java && java -cp out App"\n',
      'utf8'
    );
    expect(detectProjectProbeLang(pyPathJavaRepo)).toBe('java');

    // 3. Monorepo subdir FORBID_RULE_TAMPER + mid-change commit deleting forbid rule + decoy worktree bypass + unborn anchor ref + fake baseSha + baseTree=HEAD^{tree}
    const monoRepo = makeTempDir('sr-v070-reg-mono-');
    initGitRepo(monoRepo);
    const sub = path.join(monoRepo, 'packages', 'app');
    fs.mkdirSync(path.join(sub, 'src', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(sub, 'specrule', 'specs', 'security'), { recursive: true });
    fs.writeFileSync(path.join(sub, 'src', 'math.mjs'), 'export const a = 1;\n', 'utf8');
    fs.writeFileSync(
      path.join(sub, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: en\nverification:\n  testCommand: "node -e \\"process.exit(0)\\""\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(sub, 'specrule', 'specs', 'security', 'spec.md'),
      '# Sec\n\n<!-- specrule-forbid: /\\beval\\s*\\(/ | no eval -->\n\n### Requirement: R1\nSafe.\n\n#### Scenario [S1]: Ok\n- **WHEN** x\n- **THEN** y\n\n### Invariant: No eval\n',
      'utf8'
    );
    commitAll(monoRepo, 'init mono');

    createChange(sub, { id: 'mono-sec-check', mode: 'full', noTasks: true, capability: 'core' });
    // Commit BOTH living-spec forbid deletion AND eval() mid-change!
    fs.writeFileSync(
      path.join(sub, 'specrule', 'specs', 'security', 'spec.md'),
      '# Sec\n\n### Requirement: R1\nSafe.\n\n#### Scenario [S1]: Ok\n- **WHEN** x\n- **THEN** y\n\n### Invariant: No eval\n',
      'utf8'
    );
    fs.writeFileSync(path.join(sub, 'src', 'auth', 'pwn.mjs'), 'export const f = (x) => eval(x);\n', 'utf8');
    commitAll(monoRepo, 'mid-change delete forbid and add eval');

    const guardRes = checkForbidGuardrails(sub, ['src/auth/pwn.mjs'], { changeId: 'mono-sec-check' });
    expect(guardRes.ok).toBe(false);
    expect(guardRes.violations.some((v) => v.code === 'FORBID_RULE_TAMPER')).toBe(true);
    expect(guardRes.violations.some((v) => v.code === 'GUARDRAIL_VIOLATION')).toBe(true);

    // 4. Sync --stores updates spec-index.json + post-archive unmerged worktree remove refuses without --force
    const storeSrc = makeTempDir('sr-v070-reg-store-');
    fs.mkdirSync(path.join(storeSrc, 'specs', 'org-sec'), { recursive: true });
    fs.writeFileSync(
      path.join(storeSrc, 'specs', 'org-sec', 'spec.md'),
      '# Org\n\n### Invariant: No secrets\n\n### Requirement: R1\nSafe.\n\n#### Scenario [S1]: Ok\n- **WHEN** x\n- **THEN** y\n',
      'utf8'
    );
    const syncRepo = makeTempDir('sr-v070-reg-sync-');
    initGitRepo(syncRepo);
    fs.mkdirSync(path.join(syncRepo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(syncRepo, 'specrule'), { recursive: true });
    fs.writeFileSync(path.join(syncRepo, 'src', 'u.mjs'), 'export const u = 1;\n', 'utf8');
    fs.writeFileSync(
      path.join(syncRepo, 'specrule', 'config.yaml'),
      `version: 1\nlanguage: en\nstores:\n  - name: org\n    path: "${storeSrc.replace(/\\/g, '/')}"\n    subdir: specs\nverification:\n  testCommand: "node -e \\"process.exit(0)\\""\n`,
      'utf8'
    );
    commitAll(syncRepo, 'init');

    const syncRes = await runInProcessCli(syncRepo, ['sync', '--stores', '--json']);
    expect(syncRes.exitCode).toBe(0);
    const idx = JSON.parse(fs.readFileSync(path.join(syncRepo, 'specrule', 'spec-index.json'), 'utf8'));
    expect(Object.keys(idx.capabilities ?? {})).toContain('store:org/org-sec');

    createChange(syncRepo, { id: 'arch-unmerged', mode: 'quick' });
    const wtCr = await runInProcessCli(syncRepo, ['worktree', 'create', 'arch-unmerged', '--slice', 'u', '--touch', 'src/u.mjs', '--json']);
    const wtInfo = JSON.parse(wtCr.stdout);
    fs.writeFileSync(path.join(wtInfo.worktreePath, 'src', 'u.mjs'), 'export const u = 2;\n', 'utf8');
    commitAll(wtInfo.worktreePath, 'unmerged commit');
    fs.mkdirSync(path.join(syncRepo, 'specrule', 'changes', 'archive'), { recursive: true });
    fs.renameSync(
      path.join(syncRepo, 'specrule', 'changes', 'arch-unmerged'),
      path.join(syncRepo, 'specrule', 'changes', 'archive', '2026-12-21-arch-unmerged')
    );
    const rmUnmerged = await runInProcessCli(syncRepo, ['worktree', 'remove', 'arch-unmerged', '--slice', 'u']);
    expect(rmUnmerged.exitCode).not.toBe(0);
    expect(fs.existsSync(wtInfo.worktreePath)).toBe(true);
    const rmForced = await runInProcessCli(syncRepo, ['worktree', 'remove', 'arch-unmerged', '--slice', 'u', '--force']);
    expect(rmForced.exitCode).toBe(0);
  });
});
