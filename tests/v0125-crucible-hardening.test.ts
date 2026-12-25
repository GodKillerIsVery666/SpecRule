import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runProbeCommand } from '../src/commands/probe.js';
import { runSyncCommand } from '../src/commands/sync.js';
import { runVerifyCommand } from '../src/commands/verify.js';
import { runFinishCommand } from '../src/commands/finish.js';
import { archiveChange, createChange, recordChangeReview } from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { mergeDeltaSpec } from '../src/core/delta-merger.js';
import { computeWorkspaceFingerprint } from '../src/core/fingerprint.js';
import { installGitGuard } from '../src/core/git-guard.js';
import { buildPhaseBrief } from '../src/core/phase-brief.js';
import { detectMultiModuleManualProbeAdvice } from '../src/core/probe-runner/multimodule-advisor.js';
import { computeChangeSpecHash } from '../src/core/probe-runner/receipt-store.js';
import { classifyRedOutput } from '../src/core/red-receipt/output-classifier.js';
import { extractInvariantsAndKeywords } from '../src/core/spec-index/helpers.js';
import { trustAdditionalVerificationCommands } from '../src/core/trust.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initGitRepo(dir: string): void {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
}

function gitCommitAll(dir: string, message: string): void {
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', message], { cwd: dir, stdio: 'ignore' });
}

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
});

describe('v0.12.5 Crucible Hardening (Project C 6-Sprint Findings)', () => {
  it('[C1] mergeDeltaSpec preserves specrule-forbid/require/contracts idempotently, ignores fenced fakes and migrate/retire directives, and fails closed on invalid guardrails', () => {
    const deltaValid = [
      '# Delta Specification: rate-limiting',
      '',
      '## ADDED Requirements',
      '',
      '### Requirement: Pure integer token bucket',
      'System MUST compute tokens with unsigned integer arithmetic only.',
      '',
      '#### Scenario [S1]: Refill strictly with u64',
      '- **WHEN** refilling tokens',
      '- **THEN** no floating-point types are used',
      '',
      '```markdown',
      '<!-- specrule-forbid: /FAKE_INSIDE_FENCE/ in src/** | fake example -->',
      '```',
      '',
      '### Invariant: Zero floating-point arithmetic in limiter-core',
      '',
      '<!-- specrule-forbid: /\\b(?:f32|f64)\\b/ in crates/limiter-core/src/** | No floating-point math in limiter-core -->',
      '<!-- specrule-require: /ERR_RATE_LIMITED/ in crates/limiter-core/src/** | Stable rate-limit error code required -->',
      '<!-- specrule-contracts: crates/limiter-core/tests/token_bucket.rs -->',
      '<!-- specrule-retire-contract: tests/old.test.ts | retired one-shot -->',
      '<!-- specrule-migrate-contract: tests/a.test.ts -> tests/b.test.ts | migrated one-shot -->'
    ].join('\n');

    const first = mergeDeltaSpec(null, deltaValid, 'rate-limiting');
    expect(first.errors).toEqual([]);
    expect(first.mergedMarkdown).toContain(
      '<!-- specrule-forbid: /\\b(?:f32|f64)\\b/ in crates/limiter-core/src/** | No floating-point math in limiter-core -->'
    );
    expect(first.mergedMarkdown).toContain(
      '<!-- specrule-require: /ERR_RATE_LIMITED/ in crates/limiter-core/src/** | Stable rate-limit error code required -->'
    );
    expect(first.mergedMarkdown).toContain(
      '<!-- specrule-contracts: crates/limiter-core/tests/token_bucket.rs -->'
    );
    expect(first.mergedMarkdown).not.toContain('specrule-retire-contract');
    expect(first.mergedMarkdown).not.toContain('specrule-migrate-contract');
    // Fenced example must stay only inside the requirement body's fence and never be hoisted as a standalone trailing directive
    const fakeOccurrences = first.mergedMarkdown.match(/FAKE_INSIDE_FENCE/g) ?? [];
    expect(fakeOccurrences.length).toBeLessThanOrEqual(1);

    // Idempotent re-merge into existing living spec preserves existing guardrails without duplicating
    const baseWithExisting = [
      first.mergedMarkdown.trimEnd(),
      '<!-- specrule-forbid: /\\beval\\s*\\(/ in packages/admin-api/src/** | No eval in admin-api -->',
      ''
    ].join('\n');
    const second = mergeDeltaSpec(baseWithExisting, deltaValid, 'rate-limiting');
    expect(second.errors).toEqual([]);
    expect(second.mergedMarkdown).toContain('No eval in admin-api');
    expect((second.mergedMarkdown.match(/No floating-point math in limiter-core/g) ?? []).length).toBe(1);
    expect((second.mergedMarkdown.match(/Stable rate-limit error code required/g) ?? []).length).toBe(1);
    expect((second.mergedMarkdown.match(/specrule-contracts:/g) ?? []).length).toBe(1);

    // Negative: invalid scope or ReDoS guardrail in delta MUST fail closed before disk write
    const deltaBadGuardrail = [
      '# Delta Specification: bad-guard',
      '',
      '## ADDED Requirements',
      '',
      '### Requirement: Some feature',
      'System MUST work.',
      '',
      '<!-- specrule-require: /foo/ | missing mandatory in-scope -->',
      '<!-- specrule-forbid: /(a+)+$/ in src/** | ReDoS pattern -->'
    ].join('\n');
    const invalid = mergeDeltaSpec(null, deltaBadGuardrail, 'bad-guard');
    expect(invalid.errors.length).toBeGreaterThanOrEqual(2);
    expect(invalid.errors.join('\n')).toMatch(/specrule-require|scope/i);
    expect(invalid.errors.join('\n')).toMatch(/ReDoS|specrule-forbid/i);
  });

  it('[C2] archive updates living specs without polluting specrule/.backup/ and L1 git-guard blocks staging specrule/.backup/', () => {
    const dir = makeTempDir('sr-v0125-backup-');
    initGitRepo(dir);
    const cfg = createDefaultConfig({ language: 'en', defaultMode: 'full' });
    cfg.workflow.requireTdd = false;
    cfg.workflow.requireTwoStageReview = false;
    cfg.workflow.requireVerificationEvidence = false;
    saveConfig(dir, cfg);

    // Seed an existing living spec so archive triggers the update-with-backup path
    const livingSpecPath = path.join(dir, 'specrule', 'specs', 'billing', 'spec.md');
    fs.mkdirSync(path.dirname(livingSpecPath), { recursive: true });
    fs.writeFileSync(
      livingSpecPath,
      [
        '# Specification: billing',
        '',
        '## Requirements',
        '',
        '### Requirement: Integer ledger',
        'Amounts MUST be stored as integer cents.',
        '',
        '#### Scenario [S1]: Charge cents',
        '- **WHEN** charging 100 cents',
        '- **THEN** balance decreases by 100',
        '',
        '### Invariant: Integer cents only',
        ''
      ].join('\n'),
      'utf8'
    );
    gitCommitAll(dir, 'chore: seed billing living spec');

    createChange(dir, { id: 'add-refund', mode: 'full', noTasks: true, capability: 'billing', lang: 'en' });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'add-refund', 'proposal.md'),
      '# Proposal\nAdd integer refund support.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'add-refund', 'specs', 'billing', 'spec.md'),
      [
        '# Delta Specification: billing',
        '',
        '## ADDED Requirements',
        '',
        '### Requirement: Integer refund',
        'Refunds MUST use integer cents.',
        '',
        '#### Scenario [S2]: Refund cents',
        '- **WHEN** refunding 50 cents',
        '- **THEN** balance increases by 50',
        ''
      ].join('\n'),
      'utf8'
    );

    const arch = archiveChange(dir, 'add-refund', { force: true });
    expect(arch.mergedCapabilities.length).toBe(1);
    // Must NEVER create specrule/.backup/ inside the repository
    expect(fs.existsSync(path.join(dir, 'specrule', '.backup'))).toBe(false);

    // Install L1 git-guard and verify staging specrule/.backup/* is blocked
    const guard = installGitGuard(dir);
    expect(guard.installed).toBe(true);
    const manualBackup = path.join(dir, 'specrule', '.backup', '2026-12-25', 'billing.spec.md');
    fs.mkdirSync(path.dirname(manualBackup), { recursive: true });
    fs.writeFileSync(manualBackup, '# stale backup\n', 'utf8');
    execFileSync('git', ['add', 'specrule/.backup/2026-12-25/billing.spec.md'], { cwd: dir });
    expect(() =>
      execFileSync('git', ['commit', '-m', 'should block backup'], { cwd: dir, stdio: 'pipe' })
    ).toThrow();
  });

  it('[C3] extractInvariantsAndKeywords filters pure numbers and >=16-char hex hashes, caps keywords <=48, and keeps explicit invariants free of requirement prose', () => {
    const tokens = Array.from({ length: 60 }, (_, idx) => `\`domain_token_${String(idx).padStart(2, '0')}\``).join(' ');
    const mdWithExplicitInv = [
      '# Specification: auth-security',
      '',
      '## Requirements',
      '',
      '### Requirement: HMAC-SHA256 verification',
      'Must verify `300`, `000`, `1_300_000`, `5bdcc146bf8a0c21a9f0123456789abcdef0123456789abcdef0123456789abc`, `deadbeefcafe1234`, and `constant_time_eq`.',
      tokens,
      '',
      '#### Scenario [S1]: Valid signature',
      '- **WHEN** valid',
      '- **THEN** passes',
      '',
      '### Invariant: Constant-time digest comparison only; never compare HMAC with ==.',
      ''
    ].join('\n');

    const res = extractInvariantsAndKeywords('auth-security', mdWithExplicitInv);
    expect(res.invariants).toEqual([
      'Constant-time digest comparison only; never compare HMAC with ==.'
    ]);
    expect(res.keywords.length).toBeLessThanOrEqual(48);
    expect(res.keywords).not.toContain('000');
    expect(res.keywords).not.toContain('300');
    expect(res.keywords).not.toContain('1_300_000');
    expect(res.keywords).not.toContain('deadbeefcafe1234');
    expect(
      res.keywords.some((k) => /^[0-9a-f]{16,}$/i.test(k) || /^\d[\d_.]*$/.test(k))
    ).toBe(false);
    expect(res.keywords).toContain('auth');
    expect(res.keywords).toContain('security');

    // Legacy spec without explicit ### Invariant: still falls back to Requirement summaries
    const legacyMd = [
      '# Specification: legacy-cap',
      '',
      '## Requirements',
      '',
      '### Requirement: Legacy rule',
      'Must preserve backward compatibility.',
      ''
    ].join('\n');
    const legacy = extractInvariantsAndKeywords('legacy-cap', legacyMd);
    expect(legacy.invariants.length).toBe(1);
    expect(legacy.invariants[0]).toContain('Legacy rule');
  });

  it('[C4] classifyRedOutput sums multi-crate Cargo workspace counts while still blocking true zero-test runs and spoofed test names', () => {
    const multiCrateCargoOutput = [
      'running 20 tests',
      'test ledger::charge_overdraft ... FAILED',
      'failures:',
      '    ledger::charge_overdraft',
      'test result: FAILED. 0 passed; 20 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s',
      '',
      'running 0 tests',
      '',
      'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      'error: test failed, to rerun pass `-p limiter-core`'
    ].join('\n');

    const okMulti = classifyRedOutput(multiCrateCargoOutput, 101);
    expect(okMulti.quality).toBe('strong');
    expect(okMulti.failedCount).toBe(20);

    // Negative: pure zero tests across workspace must still be invalid
    const allZeroCargo = [
      'running 0 tests',
      'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      'running 0 tests',
      'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s'
    ].join('\n');
    expect(classifyRedOutput(allZeroCargo, 101).quality).toBe('invalid');

    // Negative: spoofed test name containing "1 failed" with zero structured tests executed must still be invalid
    const spoofedZero = [
      'filtering by "1 failed"',
      'No test files found'
    ].join('\n');
    expect(classifyRedOutput(spoofedZero, 1).quality).toBe('invalid');
  });

  it('[C5] classifyRedOutput blocks placeholder TODO expectations while allowing business assertions or uncaught stubs throwing Error: not implemented', () => {
    // 1. Negative: test explicitly asserts toThrow('not implemented') -> MUST stay invalid
    const cheatToThrow = [
      'FAIL tests/demo.test.ts > expects stub error',
      'AssertionError: expected [Function] toThrow("not implemented")'
    ].join('\n');
    expect(classifyRedOutput(cheatToThrow, 1).quality).toBe('invalid');

    const cheatExpectedLine = [
      'AssertionError: Expected: "TODO: implement me"',
      'Received: "ok"'
    ].join('\n');
    expect(classifyRedOutput(cheatExpectedLine, 1).quality).toBe('invalid');

    // 2. Positive: node:test real business assertion fails because stub threw Error: not implemented -> strong
    const nodeBusinessAssertionHittingStub = [
      '✖ [S17] chargeUsd parses decimal USD into integer cents (1.2ms)',
      '  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:',
      '  + actual - expected',
      '  Error: not implemented',
      'ℹ tests 1',
      'ℹ pass 0',
      'ℹ fail 1'
    ].join('\n');
    expect(classifyRedOutput(nodeBusinessAssertionHittingStub, 1).quality).toBe('strong');

    // 3. Positive: pure uncaught stub throw without behavioral assertion diff -> weak (NOT invalid, NOT strong)
    const uncaughtStubOnly = [
      'not ok 1 - [S17] chargeUsd rejects negative input',
      '  ---',
      '  error: Error: not implemented',
      '  ...',
      'ℹ tests 1',
      'ℹ pass 0',
      'ℹ fail 1'
    ].join('\n');
    const uncaughtRes = classifyRedOutput(uncaughtStubOnly, 1);
    expect(uncaughtRes.quality).toBe('weak');
  });

  it('[C6] empty testCommand hint, Rust src/*.rs traceability hint, and sync --split-plan --plan - tip work without altering exit codes', async () => {
    const dir = makeTempDir('sr-v0125-hints-');
    initGitRepo(dir);
    const cfg = createDefaultConfig({ language: 'en', defaultMode: 'full' });
    cfg.verification.testCommand = '';
    cfg.workflow.requireTdd = false;
    cfg.workflow.autoPromptFlow = false;
    saveConfig(dir, cfg);

    // Seed living spec for sync --split-plan test
    const capSpec = path.join(dir, 'specrule', 'specs', 'demo-cap', 'spec.md');
    fs.mkdirSync(path.dirname(capSpec), { recursive: true });
    fs.writeFileSync(
      capSpec,
      [
        '# Specification: demo-cap',
        '',
        '## Requirements',
        '',
        '### Requirement: Req A',
        'Must A.',
        '',
        '#### Scenario [S1]: Case A',
        '- **WHEN** A',
        '- **THEN** ok',
        '',
        '### Requirement: Req B',
        'Must B.',
        '',
        '#### Scenario [S2]: Case B',
        '- **WHEN** B',
        '- **THEN** ok',
        ''
      ].join('\n'),
      'utf8'
    );
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'lib.rs'), 'pub fn add(a: u64, b: u64) -> u64 { a + b }\n', 'utf8');
    gitCommitAll(dir, 'init');

    const syncLogs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args) => {
      syncLogs.push(args.join(' '));
    });
    runSyncCommand(undefined, { splitPlan: 'demo-cap', cwd: dir });
    expect(process.exitCode ?? 0).toBe(0);
    expect(syncLogs.join('\n')).toContain('--plan -');

    // Empty testCommand + --test passed on verify should emit persistence hint
    createChange(dir, { id: 'rust-hint', mode: 'full', noTasks: true, capability: 'demo-cap', lang: 'en' });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'rust-hint', 'proposal.md'),
      '# Proposal\nAdd Rust fn.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'rust-hint', 'specs', 'demo-cap', 'spec.md'),
      [
        '# Delta Specification: demo-cap',
        '',
        '## ADDED Requirements',
        '',
        '### Requirement: Req C',
        'Must C.',
        '',
        '#### Scenario [S9]: Rust scenario',
        '- **WHEN** calling sub',
        '- **THEN** returns diff',
        ''
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'src', 'lib.rs'),
      'pub fn add(a: u64, b: u64) -> u64 { a + b }\npub fn sub(a: u64, b: u64) -> u64 { a.saturating_sub(b) }\n#[cfg(test)]\nmod tests { #[test] fn s9_test() { assert_eq!(1, 1); } }\n',
      'utf8'
    );

    const okCmd = 'node -e "console.log(1)"';
    trustAdditionalVerificationCommands(dir, [okCmd]);
    const verifyLogs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args) => {
      verifyLogs.push(args.join(' '));
    });
    await runVerifyCommand('rust-hint', { cwd: dir, test: okCmd });
    expect(process.exitCode ?? 0).toBe(0);
    expect(verifyLogs.join('\n')).toContain('verification.testCommand');

    // Finish fails with SCENARIO_TRACE_INCOMPLETE (exit 2) and prints Rust tests/ hint
    const finishErrs: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args) => {
      finishErrs.push(args.join(' '));
    });
    process.exitCode = 0;
    await runFinishCommand('rust-hint', { cwd: dir, test: okCmd });
    expect(process.exitCode).toBe(2);
    expect(finishErrs.join('\n')).toContain('SCENARIO_TRACE_INCOMPLETE');
    expect(finishErrs.join('\n')).toMatch(/tests\/|cfg\(test\)/i);
  });

  it('[C7] probe PASS prints Next: specrule finish <id>, phase-brief routes fresh strict probes to finish, and editing tests still stales strict codeFingerprint', async () => {
    const dir = makeTempDir('sr-v0125-probe-flow-');
    initGitRepo(dir);
    const cfg = createDefaultConfig({ language: 'en', defaultMode: 'full' });
    cfg.verification.testCommand = 'node --test tests/auth.test.mjs';
    cfg.workflow.requireTdd = false;
    cfg.workflow.autoPromptFlow = false;
    saveConfig(dir, cfg);

    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'auth', 'verify.mjs'),
      'export function verifyToken(t) { return t === "secret"; }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'auth.test.mjs'),
      'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { verifyToken } from "../src/auth/verify.mjs";\ntest("[S1] valid token", () => { assert.equal(verifyToken("secret"), true); });\ntest("[S2] invalid token", () => { assert.equal(verifyToken("bad"), false); });\n',
      'utf8'
    );
    gitCommitAll(dir, 'seed auth');

    createChange(dir, { id: 'harden-auth', mode: 'full', noTasks: true, capability: 'auth', lang: 'en' });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'harden-auth', 'proposal.md'),
      '# Proposal\nReject empty token.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'harden-auth', 'specs', 'auth', 'spec.md'),
      [
        '# Delta Specification: auth',
        '',
        '## ADDED Requirements',
        '',
        '### Requirement: Token check',
        'MUST reject empty or invalid tokens.',
        '',
        '#### Scenario [S1]: Valid token',
        '- **WHEN** token is secret',
        '- **THEN** returns true',
        '',
        '#### Scenario [S2]: Empty token',
        '- **WHEN** token is empty',
        '- **THEN** returns false',
        '',
        '### Invariant: Fail-closed auth check',
        ''
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'src', 'auth', 'verify.mjs'),
      'export function verifyToken(t) { if (!t) return false; return t === "secret"; }\n',
      'utf8'
    );

    trustAdditionalVerificationCommands(dir, [cfg.verification.testCommand]);
    await runVerifyCommand('harden-auth', { cwd: dir });
    expect(process.exitCode ?? 0).toBe(0);

    // Before probe passes: phase-brief in review MUST still guide to blind probe, NOT finish
    const beforeCard = buildPhaseBrief(dir, 'harden-auth', 'en');
    expect(beforeCard.phase).toBe('review');
    expect(beforeCard.nextCommands.join(' ')).toContain('specrule probe harden-auth');

    // Write valid blind probe and run `specrule probe harden-auth`
    const probePath = path.join(
      dir,
      'specrule',
      'changes',
      'harden-auth',
      '.probes',
      '__sr_probe_auth.test.mjs'
    );
    fs.mkdirSync(path.dirname(probePath), { recursive: true });
    fs.writeFileSync(
      probePath,
      [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { verifyToken } from "../../../../src/auth/verify.mjs";',
        'test("[S1] valid token succeeds", () => { assert.equal(verifyToken("secret"), true); });',
        'test("[S2] empty and forged tokens fail closed", () => { assert.equal(verifyToken(""), false); assert.equal(verifyToken("wrong"), false); });'
      ].join('\n'),
      'utf8'
    );

    const probeLogs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args) => {
      probeLogs.push(args.join(' '));
    });
    process.exitCode = 0;
    await runProbeCommand('harden-auth', { cwd: dir });
    expect(process.exitCode ?? 0).toBe(0);
    expect(probeLogs.join('\n')).toContain('Next: specrule finish harden-auth');

    // After probe passes cleanly: phase-brief MUST route directly to `specrule finish harden-auth`
    const afterCard = buildPhaseBrief(dir, 'harden-auth', 'en');
    expect(afterCard.nextCommands).toEqual(['specrule finish harden-auth']);

    // Negative (P0-3 strict security boundary): editing ONLY a test file MUST still stale the probe codeFingerprint!
    fs.appendFileSync(
      path.join(dir, 'tests', 'auth.test.mjs'),
      'test("[S2] null token", () => { assert.equal(verifyToken(null), false); });\n',
      'utf8'
    );
    const staleCard = buildPhaseBrief(dir, 'harden-auth', 'en');
    expect(staleCard.nextCommands.join(' ')).toContain('specrule probe harden-auth');
    expect(() =>
      recordChangeReview(dir, 'harden-auth', {
        stage1: 'pass',
        stage2: 'pass',
        tier: 'strict',
        reviewer: 'subagent',
        notes: 'should reject stale probe after test edit'
      })
    ).toThrow(/PROBE_EVIDENCE_REQUIRED/);
    expect(computeWorkspaceFingerprint(dir)).not.toBe('');
    expect(computeChangeSpecHash(path.join(dir, 'specrule', 'changes', 'harden-auth'))).not.toBe('');
  });

  it('[C8] detectMultiModuleManualProbeAdvice supports Rust cargo-virtual-workspace safely and never false-triggers on root [package] repos', () => {
    const dir = makeTempDir('sr-v0125-cargo-ws-');
    fs.writeFileSync(
      path.join(dir, 'Cargo.toml'),
      [
        '[workspace]',
        'resolver = "2"',
        'members = [',
        '  "crates/*", # glob member',
        '  "../escaped-outside",',
        '  "tools/not-a-package"',
        ']',
        'exclude = ["crates/ignored-crate"]',
        ''
      ].join('\n'),
      'utf8'
    );

    // Valid member 1: crates/limiter-core
    fs.mkdirSync(path.join(dir, 'crates', 'limiter-core', 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'crates', 'limiter-core', 'Cargo.toml'),
      '[package]\nname = "limiter-core"\nversion = "0.1.0"\n',
      'utf8'
    );
    // Valid member 2: crates/gateway-cli
    fs.mkdirSync(path.join(dir, 'crates', 'gateway-cli', 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'crates', 'gateway-cli', 'Cargo.toml'),
      '[package]\nname = "gateway-cli"\nversion = "0.1.0"\n',
      'utf8'
    );
    // Excluded member: crates/ignored-crate
    fs.mkdirSync(path.join(dir, 'crates', 'ignored-crate', 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'crates', 'ignored-crate', 'Cargo.toml'),
      '[package]\nname = "ignored-crate"\nversion = "0.1.0"\n',
      'utf8'
    );
    // Non-package directory: tools/not-a-package
    fs.mkdirSync(path.join(dir, 'tools', 'not-a-package'), { recursive: true });

    const advice = detectMultiModuleManualProbeAdvice(dir);
    expect(advice.detected).toBe(true);
    expect(advice.kind).toBe('cargo-virtual-workspace');
    expect(advice.sourceFile).toBe('Cargo.toml');
    expect(advice.candidates.map((c) => c.label)).toEqual(['gateway-cli', 'limiter-core']);
    expect(advice.candidates[1]).toEqual({
      label: 'limiter-core',
      probeTargetDir: 'crates/limiter-core/tests',
      probeCommand: 'cargo test -p limiter-core --tests'
    });
    expect(advice.yamlSnippet).toContain('cargo-virtual-workspace');

    // Negative: normal single-package Cargo.toml with [package] must NOT trigger multi-module advice
    const singleDir = makeTempDir('sr-v0125-cargo-single-');
    fs.writeFileSync(
      path.join(singleDir, 'Cargo.toml'),
      '[package]\nname = "solo-crate"\nversion = "0.1.0"\n',
      'utf8'
    );
    const singleAdvice = detectMultiModuleManualProbeAdvice(singleDir);
    expect(singleAdvice.detected).toBe(false);
  });

  it('[C1][C4][C5][C8] locks all Helium blind-audit hardening regressions (multiline placeholder/HTML comments, non-verbose Go, TOML multiline/exclude/leading-dash)', () => {
    // H1: not yet implemented / multiline Expected: / assertRaises -> invalid
    expect(
      classifyRedOutput(
        "AssertionError: expected [Function] to throw error including 'not yet implemented'\n",
        1
      ).quality
    ).toBe('invalid');
    expect(
      classifyRedOutput('FAIL a.test.ts\nExpected:\n  "not implemented"\nReceived:\n  "ok"\n', 1)
        .quality
    ).toBe('invalid');
    expect(
      classifyRedOutput('self.assertRaises(NotImplementedError)\n', 1).quality
    ).toBe('invalid');

    // M2: prose spoofing blocked; non-verbose Go multi-pkg FAIL not falsely rejected as zero tests
    expect(
      classifyRedOutput('No test files found\nTests verifying 1 failed fixture\n', 1).quality
    ).toBe('invalid');
    expect(
      classifyRedOutput(
        '?\texample.com/cmd/app\t[no tests to run]\nFAIL\texample.com/pkg/auth\t0.005s\n',
        1
      ).quality
    ).toBe('strong');

    // M1 & L2: multiline migrate/retire directives stripped, inline backtick code preserved, ./ contract normalized
    const deltaMultiline = [
      '# Delta Specification: cleanup-cap',
      '',
      '## ADDED Requirements',
      '',
      '### Requirement: Inline example safety',
      'Docs mention `<!-- specrule-retire-contract: tests/example.test.ts -->` literally.',
      '',
      '### Invariant: Keep inline code examples intact',
      '',
      '<!--',
      'specrule-migrate-contract: tests/a.test.ts -> tests/b.test.ts',
      '-->',
      '<!-- specrule-retire-contract:',
      'tests/old.test.ts -->',
      '<!-- specrule-contracts: ./tests/foo.test.ts, tests/foo.test.ts -->'
    ].join('\n');
    const mergedMulti = mergeDeltaSpec(null, deltaMultiline, 'cleanup-cap');
    expect(mergedMulti.errors).toEqual([]);
    expect(mergedMulti.mergedMarkdown).toContain(
      '`<!-- specrule-retire-contract: tests/example.test.ts -->`'
    );
    expect(mergedMulti.mergedMarkdown).not.toContain('tests/a.test.ts -> tests/b.test.ts');
    expect(mergedMulti.mergedMarkdown).not.toContain('tests/old.test.ts');
    expect((mergedMulti.mergedMarkdown.match(/tests\/foo\.test\.ts/g) ?? []).length).toBe(1);

    // M6 & L1: TOML multiline string with [package], ] inside exclude string, glob exclude, and leading-dash pkg name rejection
    const wsDir = makeTempDir('sr-v0125-cargo-edge-');
    fs.writeFileSync(
      path.join(wsDir, 'Cargo.toml'),
      [
        '[workspace]',
        'description = """',
        '[package]',
        'name = "fake"',
        '"""',
        'members = ["./crates/*"]',
        'exclude = ["crates/a]b", "crates/exp-*"]'
      ].join('\n'),
      'utf8'
    );
    fs.mkdirSync(path.join(wsDir, 'crates', 'good-pkg'), { recursive: true });
    fs.writeFileSync(
      path.join(wsDir, 'crates', 'good-pkg', 'Cargo.toml'),
      '[package]\nname = "good_pkg"\n',
      'utf8'
    );
    fs.mkdirSync(path.join(wsDir, 'crates', 'exp-lab'), { recursive: true });
    fs.writeFileSync(
      path.join(wsDir, 'crates', 'exp-lab', 'Cargo.toml'),
      '[package]\nname = "exp_lab"\n',
      'utf8'
    );
    fs.mkdirSync(path.join(wsDir, 'crates', 'flag-pkg'), { recursive: true });
    fs.writeFileSync(
      path.join(wsDir, 'crates', 'flag-pkg', 'Cargo.toml'),
      '[package]\nname = "--help"\n',
      'utf8'
    );
    const edgeAdvice = detectMultiModuleManualProbeAdvice(wsDir);
    expect(edgeAdvice.detected).toBe(true);
    expect(edgeAdvice.candidates.map((c) => c.label)).toEqual(['good_pkg']);

    // Blind-probe catch: sync -> archive idempotency when migrate/retire directives live inside a Requirement body,
    // and fail-closed mergedMarkdown on invalid ReDoS guardrail
    const deltaInReq = [
      '## ADDED Requirements',
      '### Requirement: Added With Transient',
      'New behavior.',
      '<!-- specrule-migrate-contract:\n  from: old.test.ts\n  to: new.test.ts\n-->',
      '<!-- specrule-retire-contract: tests/retire-me.test.ts -->'
    ].join('\n');
    const firstMerge = mergeDeltaSpec(null, deltaInReq, 'idem-cap');
    expect(firstMerge.errors).toEqual([]);
    const secondMerge = mergeDeltaSpec(firstMerge.mergedMarkdown, deltaInReq, 'idem-cap');
    expect(secondMerge.errors).toEqual([]);
    expect(secondMerge.stats.unchanged).toBe(1);
    const badRedos = mergeDeltaSpec(
      firstMerge.mergedMarkdown,
      '## ADDED Requirements\n### Requirement: Bad\nBody.\n<!-- specrule-forbid: /(a+)+$/ | redos -->',
      'idem-cap'
    );
    expect(badRedos.errors.length).toBeGreaterThan(0);
    expect(badRedos.mergedMarkdown).not.toContain('/(a+)+$/');
  });
});
