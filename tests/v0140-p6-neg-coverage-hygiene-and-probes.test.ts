import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectLivingSpecsHygiene } from '../src/commands/doctor-spec-index.js';
import { loadConfig } from '../src/core/config.js';
import { planRustProbeRunner, verifyCargoProbeExecution } from '../src/core/probe-runner/rust-probe.js';
import { assertProbeCommandNotReusingOrdinaryTestCmd } from '../src/core/probe-runner/static-audit.js';
import { parseEvidenceStatus } from '../src/core/spec-evidence-parser.js';
import {
  filterLegacyCapabilityAliases,
  isPlausibleRetiredPath
} from '../src/core/spec-index/store-sync.js';
import { computeDiffToTestAudit } from '../src/core/traceability/diff-audit.js';
import { countRustExtraNegativeAssertions } from '../src/core/traceability/rust-neg-assert.js';
import { trustAdditionalVerificationCommands } from '../src/core/trust.js';
import { readChangeMetadata } from '../src/core/validator.js';
import { verifyChange } from '../src/core/verifier.js';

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
  execFileSync('git', ['config', 'user.email', 'p6w2@specrule.local'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'P6W2 Test'], { cwd: real, stdio: 'ignore' });
  fs.writeFileSync(path.join(real, 'package.json'), '{"name":"p6w2-repo","version":"1.0.0"}\n', 'utf8');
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

describe('v0.14.0 P6 Wave 2: Spoof-Resistant HTTP Negative Coverage, Hygiene, Probe Hardening & Gate A Short-Circuit', () => {
  // @spec S1
  it('[S1] counts spoof-resistant HTTP 4xx/5xx assertions and verified 1-hop helpers while rejecting tautologies, empty helpers, bare 400, and commented prod throws', () => {
    // 1. Rust tautologies & spoof attempts MUST return 0
    expect(countRustExtraNegativeAssertions('assert_eq!(Err(1), Err(1));')).toBe(0);
    expect(countRustExtraNegativeAssertions('assert_ne!(Ok(1), Ok(2));')).toBe(0);
    expect(countRustExtraNegativeAssertions('assert_eq!(400, 400);')).toBe(0);
    expect(countRustExtraNegativeAssertions('assert_ne!(r.status, 200);')).toBe(0);
    expect(countRustExtraNegativeAssertions('assert!(r.status == 400 || true);')).toBe(0);
    expect(countRustExtraNegativeAssertions('let port = 400; assert_eq!(port, 400);')).toBe(0);

    // 2. Real Rust HTTP 4xx/5xx negative status assertions MUST count
    expect(countRustExtraNegativeAssertions('assert_eq!(r.status, 400);')).toBe(1);
    expect(countRustExtraNegativeAssertions('assert_eq!(resp.status(), StatusCode::METHOD_NOT_ALLOWED);')).toBe(1);
    expect(countRustExtraNegativeAssertions('assert!(r.status == 400 || r.status == 405);')).toBe(1);
    expect(countRustExtraNegativeAssertions('assert!(r.status >= 400);')).toBe(1);

    // 3. Full diff-audit: prod commented throws ignored, real HTTP assertions + verified 1-hop helper counted, empty decoy helper rejected
    const repo = makeTempRepo('p6w2-s1');
    fs.writeFileSync(
      path.join(repo, 'src', 'api.ts'),
      [
        '// throw new Error("commented out guard")',
        'const msg = "throw new Error(\'string literal\')";',
        'export function handle(x: number): number {',
        '  if (x < 0) throw new Error("negative");',
        '  return x;',
        '}',
        ''
      ].join('\n'),
      'utf8'
    );
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'tests', 'api_http_test.rs'),
      [
        'fn assert_error_json(r: &Resp, status: u16) {',
        '    assert_eq!(r.status, status);',
        '}',
        'fn fake_empty_helper(_r: &Resp, _status: u16) {}',
        '#[test]',
        'fn test_http_errors() {',
        '    assert_error_json(&resp, 400);',
        '    assert_error_json(&resp, 405);',
        '    assert_error_json(&resp, 200);',
        '    fake_empty_helper(&resp, 400);',
        '    assert_eq!(400, 400);',
        '}',
        ''
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'tests', 'api.test.ts'),
      [
        'import { it, expect } from "vitest";',
        'it("checks status", () => {',
        '  expect(res.status).toBe(400);',
        '  expect(res.statusCode).toEqual(404);',
        '  expect(400).toBe(400);',
        '  expect(res.status).not.toBe(200);',
        '});',
        ''
      ].join('\n'),
      'utf8'
    );

    const audit = computeDiffToTestAudit(repo);
    // Only the 1 real `throw new Error` counts (not comment or string literal)
    expect(audit.addedThrowOrGuardLines).toBe(1);
    // 2 verified helper calls (400, 405) + 2 JS expect(res.status/statusCode) 4xx = 4
    expect(audit.addedNegativeAssertions).toBe(4);
  });

  // @spec S2
  it('[S2] reports advisory nearDuplicateInvariants for parenthetical/clause-subset duplicates without false positives', () => {
    const repo = makeTempRepo('p6w2-s2');
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'srv'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'srv', 'spec.md'),
      [
        '# srv Specification',
        '',
        '## Requirements',
        '',
        '### Requirement: Server',
        'Loopback server.',
        '',
        '### Invariant: 服务只绑定回环地址；请求头上限 16 KB、请求体上限 256 KB 永不放宽；内嵌前端不得引用任何外部 http(s) 资源',
        '',
        '### Invariant: 服务只绑定回环地址；请求头上限 16 KB、请求体上限 256 KB 永不放宽（沿用既有活规范）。',
        ''
      ].join('\n'),
      'utf8'
    );

    const hygiene = inspectLivingSpecsHygiene(repo);
    expect(hygiene.status).toBe('warn');
    expect(hygiene.findings).toHaveLength(1);
    expect((hygiene.findings[0] as { nearDuplicateInvariants?: number }).nearDuplicateInvariants).toBe(1);
    expect(hygiene.detail).toMatch(/near-duplicate/i);

    // Distinct invariants must stay clean ('ok')
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'srv', 'spec.md'),
      [
        '# srv Specification',
        '',
        '## Requirements',
        '',
        '### Requirement: Server',
        'Loopback server.',
        '',
        '### Invariant: 服务只绑定回环地址，绝不暴露公网网卡',
        '',
        '### Invariant: 所有用户输入必须先做 JSON schema 校验再入库',
        ''
      ].join('\n'),
      'utf8'
    );
    const cleanHygiene = inspectLivingSpecsHygiene(repo);
    expect(cleanHygiene.status).toBe('ok');
    expect(cleanHygiene.findings).toHaveLength(0);
  });

  // @spec S3
  it('[S3] rejects basename-only test filter bypasses when mountedCount is 0 while allowing explicit .probes/ paths and cd into .probes/', () => {
    const cfgNode = { verification: { testCommand: 'npm test' } } as never;
    const cfgPy = { verification: { testCommand: 'pytest' } } as never;
    const probes = ['specrule/changes/c1/.probes/__sr_probe_adv.test.ts'];
    const pyProbes = ['specrule/changes/c1/.probes/__sr_probe_adv.py'];

    // Bypass attempts using probe basename without .probes path segment MUST throw PROBE_INVALID
    expect(() =>
      assertProbeCommandNotReusingOrdinaryTestCmd(
        cfgNode,
        'npm test -- --testNamePattern=__sr_probe_adv.test.ts',
        probes,
        0,
        'c1'
      )
    ).toThrow(/PROBE_INVALID/);

    expect(() =>
      assertProbeCommandNotReusingOrdinaryTestCmd(
        cfgPy,
        'pytest tests/__sr_probe_adv.py',
        pyProbes,
        0,
        'c1'
      )
    ).toThrow(/PROBE_INVALID/);

    // Legitimate .probes/ target and cd into .probes/ MUST pass
    expect(() =>
      assertProbeCommandNotReusingOrdinaryTestCmd(
        cfgNode,
        'npx vitest run specrule/changes/c1/.probes/__sr_probe_adv.test.ts',
        probes,
        0,
        'c1'
      )
    ).not.toThrow();

    expect(() =>
      assertProbeCommandNotReusingOrdinaryTestCmd(
        cfgPy,
        'cd specrule/changes/c1/.probes && pytest __sr_probe_adv.py',
        pyProbes,
        0,
        'c1'
      )
    ).not.toThrow();
  });

  // @spec S4
  it('[S4] handles stdout-only Doc-tests 0-test surplus in verifyCargoProbeExecution and bypasses --workspace probeCommand for native single-crate execution', () => {
    // 1. Separated stream alignment with stdout-only Doc-tests 0-test surplus -> PASS
    const stderrOnlyRunning = [
      '     Running unittests src/lib.rs (target/debug/deps/app-111)',
      '     Running tests/sr_probe_doc.rs (target/debug/deps/sr_probe_doc-222)',
      ''
    ].join('\n');
    const stdoutWithDocTests = [
      'running 1 test',
      'test lib_ok ... ok',
      'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      'running 2 tests',
      'test probe_a ... ok',
      'test probe_b ... ok',
      'test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s',
      '   Doc-tests app',
      'running 0 tests',
      'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      ''
    ].join('\n');
    expect(
      verifyCargoProbeExecution(
        `${stdoutWithDocTests}\n${stderrOnlyRunning}`,
        ['sr_probe_doc'],
        stderrOnlyRunning,
        stdoutWithDocTests
      ).ok
    ).toBe(true);

    // Non-Doc-tests surplus block MUST still fail closed
    const stdoutUnexpectedSurplus = [
      'running 1 test',
      'test lib_ok ... ok',
      'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      'running 2 tests',
      'test probe_a ... ok',
      'test probe_b ... ok',
      'test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s',
      'running 0 tests',
      'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      ''
    ].join('\n');
    expect(
      verifyCargoProbeExecution(
        `${stdoutUnexpectedSurplus}\n${stderrOnlyRunning}`,
        ['sr_probe_doc'],
        stderrOnlyRunning,
        stdoutUnexpectedSurplus
      ).ok
    ).toBe(false);

    // 2. planRustProbeRunner bypasses configured `cargo test --workspace` when native single-crate is available
    const repo = makeTempDir('p6w2-s4-cargo');
    fs.mkdirSync(path.join(repo, 'specrule'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'specrule', 'config.yaml'), 'version: 1\nlanguage: zh-CN\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'Cargo.toml'), '[workspace]\nmembers = ["crates/app-core"]\n', 'utf8');
    fs.mkdirSync(path.join(repo, 'crates', 'app-core', 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'crates', 'app-core', 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'crates', 'app-core', 'Cargo.toml'),
      '[package]\nname = "app-core"\nversion = "0.1.0"\n',
      'utf8'
    );
    fs.writeFileSync(path.join(repo, 'crates', 'app-core', 'src', 'lib.rs'), 'pub fn ok() -> bool { true }\n', 'utf8');
    const probeRel = 'specrule/changes/chg-ws/.probes/__sr_probe_ws.rs';
    fs.mkdirSync(path.dirname(path.join(repo, ...probeRel.split('/'))), { recursive: true });
    fs.writeFileSync(
      path.join(repo, ...probeRel.split('/')),
      '// specrule-probe-dir: crates/app-core/tests\n#[test]\nfn probe_ws() { assert!(app_core::ok()); }\n',
      'utf8'
    );

    const cfg = loadConfig(repo);
    cfg.verification.probeCommand = 'cargo test --workspace';
    trustAdditionalVerificationCommands(repo, ['cargo test --workspace']);
    const plan = planRustProbeRunner(repo, 'chg-ws', [probeRel], cfg);
    try {
      expect(plan.runnerKind).toBe('native');
      expect(plan.argv?.args).toContain('-p');
      expect(plan.argv?.args).toContain('app-core');
      expect(plan.argv?.args).toContain('--test');
    } finally {
      for (const tf of plan.tempFiles) fs.rmSync(tf, { force: true });
    }
  });

  // @spec S5
  it('[S5] retains same-language-family aliases during JS->TS migration and short-circuits Gate B when Gate A fails', async () => {
    // 1. JS -> TS migration keeps `src/auth.js` alias while still dropping cross-language `src/Fake.java`
    const kept = filterLegacyCapabilityAliases(
      ['src/auth.js', 'src/Fake.java', 'src/utils.mjs'],
      ['src/auth.ts', 'src/utils.ts']
    );
    expect(kept).toContain('src/auth.js');
    expect(kept).toContain('src/utils.mjs');
    expect(kept).not.toContain('src/Fake.java');

    const aliasRepo = makeTempDir('p6w2-s5-alias');
    fs.mkdirSync(path.join(aliasRepo, 'src'), { recursive: true });
    expect(
      isPlausibleRetiredPath(aliasRepo, 'src/auth.js', ['src/auth.ts'], new Set())
    ).toBe(true);
    expect(
      isPlausibleRetiredPath(aliasRepo, 'src/Fake.java', ['src/auth.ts'], new Set())
    ).toBe(false);

    // 2. Gate A failure short-circuits Gate B, clears verifiedFingerprint, and writes Spec Validation: FAIL
    const repo = makeTempRepo('p6w2-s5-gatea');
    execFileSync(
      process.execPath,
      [CLI_BIN, 'new', 'chg-gatea', '--mode', 'full', '--no-tasks', '--capability', 'demo'],
      { cwd: repo, stdio: 'ignore' }
    );
    const chgDir = path.join(repo, 'specrule', 'changes', 'chg-gatea');
    // First seed a valid run so verifiedFingerprint is present
    fs.writeFileSync(
      path.join(chgDir, 'proposal.md'),
      '# Demo\n- In Scope: demo\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(chgDir, 'specs', 'demo', 'spec.md'),
      '# Delta Spec: demo\n\n## ADDED Requirements\n\n### Requirement: Demo\nDemo.\n\n#### Scenario [S1]: ok\n- **WHEN** ok\n- **THEN** ok\n',
      'utf8'
    );
    const okCmd = `"${process.execPath}" -e "console.log('ok')"`;
    const first = await verifyChange(repo, 'chg-gatea', { testCommand: okCmd });
    expect(first.allPassed).toBe(true);
    expect(readChangeMetadata(chgDir, 'chg-gatea').verifiedFingerprint).toBeTruthy();

    // Now break Gate A (missing Scenario under Requirement) and verify with a marker command
    fs.writeFileSync(
      path.join(chgDir, 'specs', 'demo', 'spec.md'),
      '# Delta Spec: demo\n\n## ADDED Requirements\n\n### Requirement: Broken Without Scenario\nNo scenario.\n',
      'utf8'
    );
    const markerFile = path.join(repo, 'gate-b-ran.marker');
    const markerCmd = `"${process.execPath}" -e "require('fs').writeFileSync(${JSON.stringify(markerFile)}, 'ran')"`;
    const failed = await verifyChange(repo, 'chg-gatea', { testCommand: markerCmd });

    expect(failed.validation.valid).toBe(false);
    expect(failed.allPassed).toBe(false);
    expect(failed.commands).toEqual([]);
    expect(fs.existsSync(markerFile)).toBe(false);
    expect(readChangeMetadata(chgDir, 'chg-gatea').verifiedFingerprint).toBeUndefined();
    const evMd = fs.readFileSync(path.join(chgDir, 'evidence.md'), 'utf8');
    expect(evMd).toContain('Spec Validation: FAIL');
    expect(parseEvidenceStatus(evMd, failed.fingerprint).status).toBe('failed');
  });
});
