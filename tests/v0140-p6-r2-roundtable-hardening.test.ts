import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectLivingSpecsHygiene } from '../src/commands/doctor-spec-index.js';
import { mergeDeltaSpec } from '../src/core/delta-merger.js';
import { verifyCargoProbeExecution } from '../src/core/probe-runner/rust-probe.js';
import { assertProbeCommandNotReusingOrdinaryTestCmd } from '../src/core/probe-runner/static-audit.js';
import {
  countNonRustHttpNegativeAssertions,
  countVerifiedHelperHttpNegativeAssertions
} from '../src/core/traceability/http-neg-assert.js';
import { countRustExtraNegativeAssertions } from '../src/core/traceability/rust-neg-assert.js';
import { scanScenarioTraceability } from '../src/core/traceability/scenario-scan.js';

const CLI_BIN = path.resolve(process.cwd(), 'bin', 'specrule.js');
const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-${prefix}-`));
  tmpDirs.push(dir);
  return fs.realpathSync.native(dir);
}

function makeTempRepo(prefix: string): string {
  const real = makeTempDir(prefix);
  execFileSync('git', ['init'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'p6w3@specrule.local'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'P6W3 Test'], { cwd: real, stdio: 'ignore' });
  fs.writeFileSync(path.join(real, 'package.json'), '{"name":"p6w3-repo","version":"1.0.0"}\n', 'utf8');
  fs.mkdirSync(path.join(real, 'src'), { recursive: true });
  fs.writeFileSync(path.join(real, 'src', 'app.ts'), 'export const app = 1;\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: real, stdio: 'ignore' });
  execFileSync(process.execPath, [CLI_BIN, 'init', '--yes', '--tools', 'universal'], {
    cwd: real,
    stdio: 'ignore'
  });
  execFileSync('git', ['add', '.'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'specrule init'], { cwd: real, stdio: 'ignore' });
  return real;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.shift()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.14.0 P6 Wave 3: Round 2 Roundtable Security & Precision Hardening', () => {
  // @spec S1
  it('[S1] blocks mid-stream Doc-tests interleaving spoof where a 0-test probe is disguised by a passing doc-test', () => {
    const stderrTargets = [
      '     Running tests/smoke.rs (target/debug/deps/smoke-111)',
      '     Running tests/sr_probe_exec_abc.rs (target/debug/deps/sr_probe_exec_abc-222)',
      ''
    ].join('\n');
    const spoofedStdout = [
      'running 1 test',
      'test smoke_ok ... ok',
      'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      '   Doc-tests mypkg',
      'running 0 tests',
      'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      'running 1 test',
      'test doctest_ok ... ok',
      'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      ''
    ].join('\n');

    expect(
      verifyCargoProbeExecution(
        `${spoofedStdout}\n${stderrTargets}`,
        ['sr_probe_exec_abc'],
        stderrTargets,
        spoofedStdout
      ).ok
    ).toBe(false);

    // Genuine trailing Doc-tests 0-test block MUST still pass
    const legitStdout = [
      'running 1 test',
      'test smoke_ok ... ok',
      'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      'running 2 tests',
      'test probe_a ... ok',
      'test probe_b ... ok',
      'test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s',
      '   Doc-tests mypkg',
      'running 0 tests',
      'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      ''
    ].join('\n');
    expect(
      verifyCargoProbeExecution(
        `${legitStdout}\n${stderrTargets}`,
        ['sr_probe_exec_abc'],
        stderrTargets,
        legitStdout
      ).ok
    ).toBe(true);
  });

  // @spec S2
  it('[S2] blocks ls/cd-back/whitespace/wrapper probe command reuse bypasses while allowing cd changeDir && runner .probes', () => {
    const cfgNpm = { verification: { testCommand: 'npm test' } } as never;
    const cfgVitest = { verification: { testCommand: 'npx vitest run' } } as never;
    const probes = ['specrule/changes/c1/.probes/__sr_probe_adv.test.ts'];

    for (const bypass of [
      'ls specrule/changes/c1/.probes && npm test',
      'cd specrule/changes/c1/.probes && cd ../../../.. && node -e "/* __sr_probe_adv.test.ts */" && npm test',
      'npm  test',
      'env npm test',
      'cross-env CI=1 npm test',
      'cmd /c npm test'
    ]) {
      expect(() =>
        assertProbeCommandNotReusingOrdinaryTestCmd(cfgNpm, bypass, probes, 0, 'c1')
      ).toThrow(/PROBE_INVALID/);
    }

    // Legitimate `cd specrule/changes/c1 && npx vitest run .probes` MUST pass (fixes regression!)
    expect(() =>
      assertProbeCommandNotReusingOrdinaryTestCmd(
        cfgVitest,
        'cd specrule/changes/c1 && npx vitest run .probes',
        probes,
        0,
        'c1'
      )
    ).not.toThrow();
  });

  // @spec S3
  it('[S3] blocks Python not-in/not==, boolean/ternary tautologies, self-tautology/dummy/dead-branch helpers, and method/mock collisions', () => {
    // Python positive assertions & logical spoofs MUST return 0
    expect(
      countNonRustHttpNegativeAssertions('assert resp.status_code not in (400, 404)\n', 'tests/api_test.py')
    ).toBe(0);
    expect(
      countNonRustHttpNegativeAssertions('assert not resp.status_code == 400\n', 'tests/api_test.py')
    ).toBe(0);
    expect(
      countNonRustHttpNegativeAssertions('assert True or resp.status_code == 400\n', 'tests/api_test.py')
    ).toBe(0);
    // Non-JS `.expect(400)` mock call MUST return 0
    expect(
      countNonRustHttpNegativeAssertions('mock.expect(400)\n', 'tests/api_test.py')
    ).toBe(0);

    // JS/TS & Rust boolean/ternary/branch tautologies MUST return 0
    expect(
      countNonRustHttpNegativeAssertions('expect(res.status || 400).toBe(400);\n', 'tests/api.test.ts')
    ).toBe(0);
    expect(
      countNonRustHttpNegativeAssertions(
        'expect(res.status === 200 ? 400 : 400).toBe(400);\n',
        'tests/api.test.ts'
      )
    ).toBe(0);
    expect(
      countRustExtraNegativeAssertions('assert_eq!(if r.status == 200 { 400 } else { 400 }, 400);')
    ).toBe(0);

    // 1-hop helper spoofs MUST all return 0
    const rustSelfTaut = 'fn spoof(status_code: u16) { assert_eq!(status_code, status_code); }\nfn t() { spoof(400); }\n';
    expect(countVerifiedHelperHttpNegativeAssertions(rustSelfTaut, rustSelfTaut, 'tests/t.rs')).toBe(0);

    const rustDummy = 'fn fake(expected: u16) { let d = Dummy { status: expected }; assert_eq!(d.status, expected); }\nfn t() { fake(400); }\n';
    expect(countVerifiedHelperHttpNegativeAssertions(rustDummy, rustDummy, 'tests/t.rs')).toBe(0);

    const rustDead = 'fn dead(r: &Resp, expected: u16) { if false { assert_eq!(r.status, expected); } }\nfn t() { dead(&r, 400); }\n';
    expect(countVerifiedHelperHttpNegativeAssertions(rustDead, rustDead, 'tests/t.rs')).toBe(0);

    const methodCollision = 'fn status(r: &Resp, code: u16) { assert_eq!(r.status, code); }\nfn t() { res.status(400); }\n';
    expect(countVerifiedHelperHttpNegativeAssertions(methodCollision, methodCollision, 'tests/t.rs')).toBe(0);

    const pyNotHelper = 'def bad(r, s):\n    assert not r.status_code == s\nbad(resp, 400)\n';
    expect(countVerifiedHelperHttpNegativeAssertions(pyNotHelper, pyNotHelper, 'tests/t.py')).toBe(0);

    // Genuine verified helper MUST still count
    const realRust = 'fn assert_err(r: &Resp, status: u16) { assert_eq!(r.status, status); }\nfn t() { assert_err(&r, 400); }\n';
    expect(countVerifiedHelperHttpNegativeAssertions(realRust, realRust, 'tests/t.rs')).toBe(1);
  });

  // @spec S4
  it('[S4] catches trailing #[ignore] after multi-line attributes, spaced #[ ignore ], and #[cfg_attr(..., ignore)]', () => {
    const repo = makeTempRepo('p6w3-s4');
    execFileSync(
      process.execPath,
      [CLI_BIN, 'new', 'chg-skip3', '--mode', 'full', '--no-tasks', '--capability', 'demo'],
      { cwd: repo, stdio: 'ignore' }
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'chg-skip3', 'specs', 'demo', 'spec.md'),
      [
        '# Delta Spec: demo',
        '## ADDED Requirements',
        '### Requirement: Skip Guard',
        'Catch complex skip attributes.',
        '#### Scenario [S1]: Multi-line allow then ignore',
        '- **WHEN** multi-line allow precedes ignore',
        '- **THEN** skipped',
        '#### Scenario [S2]: Spaced ignore',
        '- **WHEN** spaced ignore attribute',
        '- **THEN** skipped',
        '#### Scenario [S3]: cfg_attr ignore',
        '- **WHEN** cfg_attr ignore attribute',
        '- **THEN** skipped',
        ''
      ].join('\n'),
      'utf8'
    );
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'tests', 'multi_skip_test.rs'),
      [
        '// [S1]',
        '#[test]',
        '#[allow(',
        '    dead_code,',
        '    unused_variables',
        ')]',
        '#[ignore]',
        'fn test_s1() { assert_eq!(1, 1); }',
        '',
        '// [S2]',
        '#[test]',
        '#[ ignore ]',
        'fn test_s2() { assert_eq!(1, 1); }',
        '',
        '// [S3]',
        '#[test]',
        '#[cfg_attr(feature = "ci", ignore)]',
        'fn test_s3() { assert_eq!(1, 1); }',
        ''
      ].join('\n'),
      'utf8'
    );

    const trace = scanScenarioTraceability(repo, 'chg-skip3');
    expect(trace.skippedIds).toEqual(expect.arrayContaining(['S1', 'S2', 'S3']));
  });

  // @spec S5
  it('[S5] rejects colon-suffixed REMOVED Invariants heading, allows removing final prose invariant before blank-separated EOF guardrail, and preserves distinct semantic parentheticals', () => {
    const baseLiving = [
      '# demo Specification',
      '',
      '## Requirements',
      '',
      '### Requirement: Core',
      'Core.',
      '',
      '### Invariant: Legacy Prose Rule',
      '',
      '<!-- specrule-forbid: /\\beval\\s*\\(/ | Disallow eval -->',
      ''
    ].join('\n');

    // 1. Colon-suffixed near-miss heading MUST fail closed
    const colonRes = mergeDeltaSpec(
      baseLiving,
      '# Delta Spec: demo\n\n## REMOVED Invariants:\n- Legacy Prose Rule | Valid audit reason here\n',
      'demo'
    );
    expect(colonRes.errors.length).toBeGreaterThan(0);

    // 2. Removing unrelated final prose invariant separated by a blank line from EOF standalone guardrail MUST succeed while preserving the guardrail!
    const validRes = mergeDeltaSpec(
      baseLiving,
      '# Delta Spec: demo\n\n## REMOVED Invariants\n- Legacy Prose Rule | Retired legacy prose rule\n',
      'demo'
    );
    expect(validRes.errors).toEqual([]);
    expect(validRes.mergedMarkdown).not.toContain('Legacy Prose Rule');
    expect(validRes.mergedMarkdown).toContain('specrule-forbid');

    // 3. Semantic parentheticals `(anonymous)` vs `(authenticated)` MUST NOT trigger near-duplicate warning
    const repo = makeTempDir('p6w3-s5-hygiene');
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'auth'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'auth', 'spec.md'),
      [
        '# auth Specification',
        '',
        '## Requirements',
        '',
        '### Requirement: Rate Limit',
        'Limits.',
        '',
        '### Invariant: API latency budget must stay bounded (anonymous)',
        '',
        '### Invariant: API latency budget must stay bounded (authenticated)',
        ''
      ].join('\n'),
      'utf8'
    );
    const hygiene = inspectLivingSpecsHygiene(repo);
    expect(hygiene.status).toBe('ok');
    expect(hygiene.findings).toEqual([]);
  });
});
