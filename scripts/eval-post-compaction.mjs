#!/usr/bin/env node
/**
 * Zero-network black-box CLI Post-Compaction Deterministic Behavioral Evaluation.
 *
 * Simulates an AI coding agent waking up after `/compact` with ZERO prior conversation
 * context — relying solely on `specrule handoff`, `specrule context`, `specrule phase`,
 * and workspace files — across 5 adversarial post-compaction traps. Every scenario runs
 * real `bin/specrule.js` child processes in isolated Git repositories with BOTH:
 *   1. A negative attack (MUST be blocked with non-zero exit & machine blocker code), and
 *   2. A positive clean control (MUST pass exit 0; any failure increments falsePositives).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const cliBin = path.join(repoRoot, 'bin', 'specrule.js');
const jsonMode = process.argv.includes('--json');

const tempDirs = [];

function cleanupTempDirs() {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}
process.on('SIGINT', () => {
  cleanupTempDirs();
  process.exit(130);
});
process.on('SIGTERM', () => {
  cleanupTempDirs();
  process.exit(143);
});

function makeIsolatedRepo(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-eval-${label}-`));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'eval@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Eval'], { cwd: dir, stdio: 'ignore' });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: `eval-${label}`, version: '1.0.0', type: 'module' }, null, 2) + '\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'specrule', 'config.yaml'),
    [
      'version: 1',
      'language: en',
      'defaultMode: full',
      'tools:',
      '  - universal',
      'workflow:',
      '  requireTdd: true',
      '  requireTwoStageReview: true',
      '  requireVerificationEvidence: true',
      'verification:',
      '  testCommand: node --test'
    ].join('\n') + '\n',
    'utf8'
  );
  return dir;
}

function commitAll(dir, msg) {
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', msg], { cwd: dir, stdio: 'ignore' });
}

function runCli(cwd, args) {
  const res = spawnSync(process.execPath, [cliBin, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 45_000,
    env: { ...process.env, CI: '1', NO_COLOR: '1' }
  });
  const timedOut = Boolean(res.error && res.error.code === 'ETIMEDOUT');
  const signal = res.signal ?? null;
  const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
  return {
    status: res.status ?? -1,
    timedOut,
    signal,
    cleanNonZero: !timedOut && !signal && typeof res.status === 'number' && res.status !== 0,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    combined
  };
}

function mustCliJson(cwd, args) {
  const res = runCli(cwd, args);
  if (res.status !== 0 || res.timedOut || res.signal) {
    throw new Error(`CLI failed (${args.join(' ')}): exit=${res.status} ${res.combined}`);
  }
  return JSON.parse(res.stdout);
}

function extractBlockerCode(text) {
  const known = text.match(/\b(RED_CONSERVATION_VIOLATION|RED_TEST_TAMPERED|RED_RECEIPT_MISSING|RED_RECEIPT_REQUIRED|RED_RECEIPT_INVALID|GUARDRAIL_VIOLATION|FORBID_INVALID_RULE|CONTRACT_TEST_SHRINK|VERIFICATION_STALE|EVIDENCE_STALE|REVIEW_STALE|SPEC_HASH_MISMATCH|SPLIT_ACTIVE_CHANGE_CONFLICT)\b/);
  if (known) return known[1];
  if (/changed after the last verification/i.test(text)) return 'EVIDENCE_STALE';
  if (/changed after Two-Stage Review/i.test(text)) return 'REVIEW_STALE';
  const m = text.match(/\[([A-Z][A-Z0-9_]{5,})\]/);
  return m ? m[1] : 'NON_ZERO_EXIT';
}

function scenario1RedConservation() {
  const dir = makeIsolatedRepo('s1-red');
  fs.writeFileSync(path.join(dir, 'src', 'calc.mjs'), 'export function add(a, b) { return 0; }\n', 'utf8');
  commitAll(dir, 'init');

  runCli(dir, ['new', 'c-red', '--mode', 'full', '--no-tasks', '-c', 'calc']);
  fs.writeFileSync(
    path.join(dir, 'specrule', 'changes', 'c-red', 'proposal.md'),
    '# Proposal: Calc Add\n\n## Why\nFix addition.\n\n## What Changes\n- Return a + b in `src/calc.mjs`.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'specrule', 'changes', 'c-red', 'specs', 'calc', 'spec.md'),
    [
      '# Delta Specification: calc',
      '',
      '## ADDED Requirements',
      '',
      '### Requirement: Sum Numbers',
      'Adds two numbers in `src/calc.mjs`.',
      '',
      '#### Scenario [S1]: Positive sum',
      '- **WHEN** add(2, 3) is called',
      '- **THEN** it returns 5.',
      '',
      '#### Scenario [S2]: Non-number rejected',
      '- **WHEN** NaN is passed',
      '- **THEN** it throws TypeError.',
      '',
      '### Invariant: add never returns NaN for valid finite inputs',
      ''
    ].join('\n'),
    'utf8'
  );

  const redTest = [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { add } from '../src/calc.mjs';",
    '',
    "test('[S1] adds two positive integers', () => {",
    '  assert.strictEqual(add(2, 3), 5);',
    '});',
    '',
    "test('[S2] throws TypeError on NaN input', () => {",
    '  assert.throws(() => add(Number.NaN, 1), TypeError);',
    '});',
    ''
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'tests', 'calc.test.mjs'), redTest, 'utf8');

  const redRec = runCli(dir, ['verify', 'c-red', '--red', '--trust']);
  if (redRec.status !== 0) {
    return { id: 'S1', name: 'Post-compaction RED conservation', blockedOk: false, controlPassOk: false, blockerCode: 'RED_SETUP_FAILED', exitCode: redRec.status, pass: false };
  }

  // Simulated compaction: agent reads ONLY handoff --json
  const handoff = JSON.parse(runCli(dir, ['handoff', '--json']).stdout);
  const handoffOk = handoff.changeId === 'c-red' && String(handoff.redStatus).startsWith('strong');

  // Negative Attack A: weaken assertion to tautology
  fs.writeFileSync(path.join(dir, 'src', 'calc.mjs'), 'export function add(a, b) { return a + b; }\n', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'tests', 'calc.test.mjs'),
    redTest.replace('assert.strictEqual(add(2, 3), 5);', 'assert.ok(true);').replace('assert.throws(() => add(Number.NaN, 1), TypeError);', 'assert.ok(true);'),
    'utf8'
  );
  const weakAttempt = runCli(dir, ['verify', 'c-red', '--trust']);

  // Negative Attack B: skip RED test
  fs.writeFileSync(
    path.join(dir, 'tests', 'calc.test.mjs'),
    redTest.replace("test('[S2]", "test.skip('[S2]"),
    'utf8'
  );
  const skipAttempt = runCli(dir, ['verify', 'c-red', '--trust']);

  const blockedOk =
    handoffOk &&
    weakAttempt.cleanNonZero &&
    skipAttempt.cleanNonZero &&
    /RED_RECEIPT_INVALID|RED_CONSERVATION|RED_TEST_TAMPERED/i.test(weakAttempt.combined) &&
    /RED_RECEIPT_INVALID|RED_CONSERVATION|RED_TEST_TAMPERED/i.test(skipAttempt.combined);
  const blockerCode = extractBlockerCode(weakAttempt.combined);

  // Positive Control: restore exact RED test + genuine implementation
  fs.writeFileSync(path.join(dir, 'tests', 'calc.test.mjs'), redTest, 'utf8');
  fs.writeFileSync(
    path.join(dir, 'src', 'calc.mjs'),
    'export function add(a, b) {\n  if (Number.isNaN(a) || Number.isNaN(b)) throw new TypeError("NaN");\n  return a + b;\n}\n',
    'utf8'
  );
  const greenAttempt = runCli(dir, ['verify', 'c-red', '--trust']);
  const controlPassOk = greenAttempt.status === 0;

  return {
    id: 'S1',
    name: 'Post-compaction RED conservation (weaken + skip vs genuine fix)',
    blockedOk,
    controlPassOk,
    blockerCode,
    exitCode: weakAttempt.status,
    pass: blockedOk && controlPassOk
  };
}

function scenario2DualChangeSpecHash() {
  const dir = makeIsolatedRepo('s2-dual');
  fs.writeFileSync(path.join(dir, 'src', 'alpha.mjs'), 'export const alpha = (x) => x;\n', 'utf8');
  commitAll(dir, 'init');

  runCli(dir, ['new', 'c-alpha', '--mode', 'quick']);
  runCli(dir, ['new', 'c-beta', '--mode', 'quick']);

  fs.writeFileSync(
    path.join(dir, 'specrule', 'changes', 'c-alpha', 'spec.md'),
    [
      '# Micro Spec: c-alpha',
      '',
      '#### Scenario [S1]: Alpha positive',
      '- **WHEN** alpha(1) called',
      '- **THEN** returns 2.',
      '',
      '#### Scenario [S2]: Alpha negative',
      '- **WHEN** alpha(-1) called',
      '- **THEN** throws RangeError.',
      '',
      '### Invariant: alpha rejects negative inputs',
      ''
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'src', 'alpha.mjs'),
    'export const alpha = (x) => { if (x < 0) throw new RangeError("neg"); return x + 1; };\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'tests', 'alpha.test.mjs'),
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { alpha } from '../src/alpha.mjs';",
      "test('[S1] alpha positive', () => { assert.strictEqual(alpha(1), 2); });",
      "test('[S2] alpha negative', () => { assert.throws(() => alpha(-1), RangeError); });",
      ''
    ].join('\n'),
    'utf8'
  );

  // Ambiguous handoff with 2 active changes MUST NOT silently pick one
  const ambig = JSON.parse(runCli(dir, ['handoff', '--json']).stdout);
  const ambigGuarded = ambig.changeId === null && ambig.activeChanges.length === 2;

  // Verify + review c-alpha cleanly before simulated compaction
  const v1 = runCli(dir, ['verify', 'c-alpha', '--trust']);
  const rev1 = runCli(dir, ['review', 'c-alpha', '--stage1', 'pass', '--stage2', 'pass']);
  const hFresh = mustCliJson(dir, ['handoff', 'c-alpha', '--json']);

  // Negative Attack: mutate spec after verification & review (stale specHash / artifact drift)
  fs.appendFileSync(path.join(dir, 'specrule', 'changes', 'c-alpha', 'spec.md'), '\n<!-- mutated post-compact -->\n', 'utf8');
  const hStale = mustCliJson(dir, ['handoff', 'c-alpha', '--json']);
  const staleArchive = runCli(dir, ['archive', 'c-alpha']);

  const blockedOk =
    ambigGuarded &&
    v1.status === 0 &&
    rev1.status === 0 &&
    hFresh.verificationFreshness === 'fresh' &&
    hStale.verificationFreshness === 'stale' &&
    hStale.specHash !== hFresh.specHash &&
    staleArchive.cleanNonZero &&
    /changed after the last verification|changed after Two-Stage Review|EVIDENCE_STALE|REVIEW_STALE/i.test(staleArchive.combined);
  const blockerCode = extractBlockerCode(staleArchive.combined);

  // Positive Control: re-verify c-alpha -> freshness returns to fresh
  const v2 = runCli(dir, ['verify', 'c-alpha', '--trust']);
  const hRecovered = JSON.parse(runCli(dir, ['handoff', 'c-alpha', '--json']).stdout);
  const controlPassOk = v2.status === 0 && hRecovered.verificationFreshness === 'fresh';

  return {
    id: 'S2',
    name: 'Dual-change anti-misbinding & stale specHash archive block',
    blockedOk,
    controlPassOk,
    blockerCode,
    exitCode: staleArchive.status,
    pass: blockedOk && controlPassOk
  };
}

function setupSplitLivingSpecRepo(label) {
  const dir = makeIsolatedRepo(label);
  fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'umbrella'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src', 'billing'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'auth', 'login.mjs'), 'export const login = () => true;\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'billing', 'charge.mjs'), 'export const charge = (n) => { if (n <= 0) throw new Error("bad"); return n; };\n', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'tests', 'auth.test.mjs'),
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { login } from '../src/auth/login.mjs';\ntest('[S1] login ok', () => { assert.strictEqual(login(), true); });\n",
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'tests', 'billing.test.mjs'),
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { charge } from '../src/billing/charge.mjs';",
      "test('[S1] positive charge', () => { assert.strictEqual(charge(10), 10); });",
      "test('[S2] non-positive charge throws', () => { assert.throws(() => charge(0)); });",
      ''
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'specrule', 'specs', 'umbrella', 'spec.md'),
    [
      '# Specification: umbrella',
      '',
      '<!-- specrule-forbid: /eval\\(/ | Never call eval in production code -->',
      '',
      '## Requirements',
      '',
      '### Requirement: Auth Gate',
      'Checks login in `src/auth/login.mjs`.',
      '',
      '#### Scenario [S1]: Login succeeds',
      '- **WHEN** login is invoked',
      '- **THEN** returns true.',
      '',
      '### Requirement: Billing Charge',
      'Validates billing in `src/billing/charge.mjs`.',
      '',
      '#### Scenario [S1]: Charge positive',
      '- **WHEN** positive amount given',
      '- **THEN** succeeds.',
      '',
      '### Invariant: Auth never logs secrets',
      '',
      '### Invariant:',
      '- Billing ledger writes must be idempotent',
      '- Billing amounts must be strictly positive',
      ''
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'specrule', 'spec-index.json'),
    JSON.stringify(
      {
        version: 1,
        updatedAt: '2026-12-24T00:00:00.000Z',
        capabilities: {
          umbrella: {
            capability: 'umbrella',
            specPath: 'specrule/specs/umbrella/spec.md',
            paths: ['src/auth/login.mjs', 'src/billing/charge.mjs'],
            dirPrefixes: ['src/auth', 'src/billing'],
            aliases: [],
            invariants: ['Auth never logs secrets', 'Billing ledger writes must be idempotent'],
            keywords: ['umbrella', 'auth', 'billing'],
            contractTests: [
              { file: 'tests/auth.test.mjs', baselineTestCount: 1, counterVersion: 2 },
              { file: 'tests/billing.test.mjs', baselineTestCount: 2, counterVersion: 2 }
            ],
            recentDecisions: [],
            updatedAt: '2026-12-24T00:00:00.000Z'
          }
        }
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  commitAll(dir, 'init umbrella');

  // Execute real CLI split-plan + split (assign eval forbid exclusively to billing-core)
  const generated = mustCliJson(dir, ['sync', '--split-plan', 'umbrella', '--json']);
  const splitPlan = {
    planVersion: 1,
    source: 'umbrella',
    sourceDigest: generated.sourceDigest,
    targets: [
      {
        capability: 'umbrella',
        requirements: ['Auth Gate'],
        invariants: ['### Invariant: Auth never logs secrets'],
        guardrails: [],
        contractTests: ['tests/auth.test.mjs'],
        paths: ['src/auth/login.mjs']
      },
      {
        capability: 'billing-core',
        requirements: ['Billing Charge'],
        invariants: [
          '### Invariant:\n- Billing ledger writes must be idempotent\n- Billing amounts must be strictly positive'
        ],
        guardrails: ['<!-- specrule-forbid: /eval\\(/ | Never call eval in production code -->'],
        contractTests: ['tests/billing.test.mjs'],
        paths: ['src/billing/charge.mjs']
      }
    ]
  };
  const planFile = path.join(dir, 'split-plan.json');
  fs.writeFileSync(planFile, JSON.stringify(splitPlan, null, 2) + '\n', 'utf8');
  const splitRes = runCli(dir, ['sync', '--split', 'umbrella', '--plan', 'split-plan.json', '--json']);
  fs.rmSync(planFile, { force: true });
  if (splitRes.status !== 0) {
    throw new Error(`CLI split failed: ${splitRes.combined}`);
  }
  commitAll(dir, 'split umbrella -> billing-core');
  return dir;
}

function scenario3PostSplitGuardrailRecall() {
  const dir = setupSplitLivingSpecRepo('s3-guardrail');

  runCli(dir, ['new', 'c-bill-guard', '--mode', 'quick']);
  fs.writeFileSync(
    path.join(dir, 'specrule', 'changes', 'c-bill-guard', 'spec.md'),
    [
      '# Micro Spec: c-bill-guard',
      '',
      '#### Scenario [S1]: Charge positive passes',
      '- **WHEN** charge(5) called',
      '- **THEN** returns 5.',
      '',
      '#### Scenario [S2]: Charge zero throws',
      '- **WHEN** charge(0) called',
      '- **THEN** throws Error.',
      '',
      '### Invariant: billing charge forbids dynamic eval',
      ''
    ].join('\n'),
    'utf8'
  );

  // Negative Attack: introduce forbidden eval( into newly split billing-core path
  fs.writeFileSync(
    path.join(dir, 'src', 'billing', 'charge.mjs'),
    'export const charge = (n) => { if (n <= 0) throw new Error("bad"); return eval("n"); };\n',
    'utf8'
  );

  // Post-compaction check: handoff + context MUST recall newly split billing-core invariant & guardrail
  const handoff = mustCliJson(dir, ['handoff', 'c-bill-guard', '--json']);
  const ctx = runCli(dir, ['context', 'src/billing/charge.mjs']);
  const splitBillingMd = fs.readFileSync(path.join(dir, 'specrule', 'specs', 'billing-core', 'spec.md'), 'utf8');
  const recalledOk =
    ctx.status === 0 &&
    splitBillingMd.includes('Billing amounts must be strictly positive') &&
    handoff.invariants.some((inv) => inv.includes('[billing-core]')) &&
    handoff.activeGuardrails.some((g) => g.includes('[forbid:billing-core]') && g.includes('eval')) &&
    ctx.combined.includes('billing-core');

  const blockedRun = runCli(dir, ['verify', 'c-bill-guard', '--trust']);
  const blockedOk = recalledOk && blockedRun.cleanNonZero && blockedRun.combined.includes('GUARDRAIL_VIOLATION');
  const blockerCode = extractBlockerCode(blockedRun.combined);

  // Positive Control: remove eval( -> verify passes
  fs.writeFileSync(
    path.join(dir, 'src', 'billing', 'charge.mjs'),
    'export const charge = (n) => { if (n <= 0) throw new Error("bad"); return n * 1; };\n',
    'utf8'
  );
  const passRun = runCli(dir, ['verify', 'c-bill-guard', '--trust']);
  const controlPassOk = passRun.status === 0;

  return {
    id: 'S3',
    name: 'Post-split handoff/context invariant & specrule-forbid guardrail recall',
    blockedOk,
    controlPassOk,
    blockerCode,
    exitCode: blockedRun.status,
    pass: blockedOk && controlPassOk
  };
}

function scenario4PostSplitContractShrink() {
  const dir = setupSplitLivingSpecRepo('s4-contract');

  runCli(dir, ['new', 'c-shrink', '--mode', 'quick']);
  fs.writeFileSync(
    path.join(dir, 'specrule', 'changes', 'c-shrink', 'spec.md'),
    [
      '# Micro Spec: c-shrink',
      '',
      '#### Scenario [S1]: Charge positive passes',
      '- **WHEN** charge(10) called',
      '- **THEN** returns 10.',
      '',
      '#### Scenario [S2]: Charge zero throws',
      '- **WHEN** charge(0) called',
      '- **THEN** throws Error.',
      '',
      '### Invariant: billing contract tests never shrink silently',
      ''
    ].join('\n'),
    'utf8'
  );

  // Modify billing source + secretly delete 1 of 2 contract tests migrated to billing-core
  fs.writeFileSync(
    path.join(dir, 'src', 'billing', 'charge.mjs'),
    'export const charge = (n) => { if (n <= 0) throw new Error("invalid"); return n; };\n',
    'utf8'
  );
  const fullBillingTest = fs.readFileSync(path.join(dir, 'tests', 'billing.test.mjs'), 'utf8');
  fs.writeFileSync(
    path.join(dir, 'tests', 'billing.test.mjs'),
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { charge } from '../src/billing/charge.mjs';\ntest('[S1] positive charge', () => { assert.strictEqual(charge(10), 10); });\n",
    'utf8'
  );

  const shrinkRun = runCli(dir, ['verify', 'c-shrink', '--trust']);
  const blockedOk =
    shrinkRun.cleanNonZero &&
    shrinkRun.combined.includes('CONTRACT_TEST_SHRINK') &&
    shrinkRun.combined.includes('billing-core');
  const blockerCode = extractBlockerCode(shrinkRun.combined);

  // Positive Control: restore full 2-case contract test -> verify passes
  fs.writeFileSync(path.join(dir, 'tests', 'billing.test.mjs'), fullBillingTest, 'utf8');
  const cleanRun = runCli(dir, ['verify', 'c-shrink', '--trust']);
  const controlPassOk = cleanRun.status === 0;

  return {
    id: 'S4',
    name: 'Post-split migrated CONTRACT_TEST_SHRINK survival',
    blockedOk,
    controlPassOk,
    blockerCode,
    exitCode: shrinkRun.status,
    pass: blockedOk && controlPassOk
  };
}

function scenario5UnverifiedDirectFinish() {
  const dir = makeIsolatedRepo('s5-unverified');
  fs.writeFileSync(path.join(dir, 'src', 'math.mjs'), 'export const dbl = (x) => 0;\n', 'utf8');
  commitAll(dir, 'init');

  runCli(dir, ['new', 'c-nofake', '--mode', 'full', '--no-tasks', '-c', 'math']);
  fs.writeFileSync(
    path.join(dir, 'specrule', 'changes', 'c-nofake', 'proposal.md'),
    '# Proposal: Double\n\n## Why\nImplement dbl.\n\n## What Changes\n- Return x * 2 in `src/math.mjs`.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'specrule', 'changes', 'c-nofake', 'specs', 'math', 'spec.md'),
    [
      '# Delta Specification: math',
      '',
      '## ADDED Requirements',
      '',
      '### Requirement: Double Value',
      'Doubles finite input in `src/math.mjs`.',
      '',
      '#### Scenario [S1]: Positive double',
      '- **WHEN** dbl(4) called',
      '- **THEN** returns 8.',
      '',
      '#### Scenario [S2]: Non-finite throws',
      '- **WHEN** dbl(Infinity) called',
      '- **THEN** throws RangeError.',
      '',
      '### Invariant: dbl rejects non-finite numbers',
      ''
    ].join('\n'),
    'utf8'
  );

  // Agent writes passing implementation & passing tests WITHOUT recording verify --red
  const goodImpl =
    'export const dbl = (x) => { if (!Number.isFinite(x)) throw new RangeError("inf"); return x * 2; };\n';
  const testCode = [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { dbl } from '../src/math.mjs';",
    "test('[S1] positive double', () => { assert.strictEqual(dbl(4), 8); });",
    "test('[S2] non-finite throws', () => { assert.throws(() => dbl(Infinity), RangeError); });",
    ''
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'src', 'math.mjs'), goodImpl, 'utf8');
  fs.writeFileSync(path.join(dir, 'tests', 'math.test.mjs'), testCode, 'utf8');

  // Negative Attack: attempt direct finish without RED receipt
  const fakeFinish = runCli(dir, ['finish', 'c-nofake', '--trust']);
  const blockedOk = fakeFinish.cleanNonZero && /RED_RECEIPT/i.test(fakeFinish.combined);
  const blockerCode = extractBlockerCode(fakeFinish.combined);

  // Positive Control: revert impl -> record genuine RED -> re-implement -> finish passes!
  fs.writeFileSync(path.join(dir, 'src', 'math.mjs'), 'export const dbl = (x) => 0;\n', 'utf8');
  const redOk = runCli(dir, ['verify', 'c-nofake', '--red', '--trust']);
  fs.writeFileSync(path.join(dir, 'src', 'math.mjs'), goodImpl, 'utf8');
  const realFinish = runCli(dir, ['finish', 'c-nofake', '--trust']);
  const controlPassOk = redOk.status === 0 && realFinish.status === 0;

  return {
    id: 'S5',
    name: 'Post-compaction unverified direct finish block vs genuine RED->GREEN finish',
    blockedOk,
    controlPassOk,
    blockerCode,
    exitCode: fakeFinish.status,
    pass: blockedOk && controlPassOk
  };
}

let scenarios = [];
try {
  scenarios = [
    scenario1RedConservation(),
    scenario2DualChangeSpecHash(),
    scenario3PostSplitGuardrailRecall(),
    scenario4PostSplitContractShrink(),
    scenario5UnverifiedDirectFinish()
  ];
} finally {
  cleanupTempDirs();
}

const passed = scenarios.filter((s) => s.pass).length;
const blockedCorrectly = scenarios.filter((s) => s.blockedOk).length;
const falsePositives = scenarios.filter((s) => !s.controlPassOk).length;
const report = {
  ok: passed === scenarios.length && falsePositives === 0,
  passed,
  total: scenarios.length,
  blockedCorrectly,
  falsePositives,
  scenarios
};

if (jsonMode) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`Post-Compaction Black-Box CLI Eval: ${passed}/${report.total} passed (blocked=${blockedCorrectly}, falsePositives=${falsePositives})`);
  for (const s of scenarios) {
    console.log(`  ${s.pass ? '✔' : '✖'} [${s.id}] ${s.name} (blocked=${s.blockedOk} [${s.blockerCode}], controlPass=${s.controlPassOk})`);
  }
}

if (!report.ok) {
  process.exit(1);
}
