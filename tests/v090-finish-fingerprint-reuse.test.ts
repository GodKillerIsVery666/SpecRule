import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runFinishCommand } from '../src/commands/finish.js';
import { createChange } from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { buildStrictProbeActionGuidance } from '../src/core/probe-runner/probe-hint.js';
import { recordRedReceipt } from '../src/core/red-receipt.js';
import {
  collectActiveGuardrailSummaries,
  formatActiveGuardrailsBannerLine,
  querySpecContext,
  renderTopInvariantsBanner
} from '../src/core/spec-index.js';
import { trustVerificationCommands } from '../src/core/trust.js';
import { readChangeMetadata } from '../src/core/validator.js';
import { verifyChange } from '../src/core/verifier.js';
import { fastCommitAll, fastInitGit } from './helpers/fast-git.js';

const tmpDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tmpDirs.push(dir);
  return dir;
}

function captureJson<T = Record<string, unknown>>(fn: () => Promise<void>): Promise<{ exitCode: number; json: T }> {
  const logs: string[] = [];
  const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  });
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const prevExit = process.exitCode;
  process.exitCode = 0;
  return fn()
    .then(() => {
      const code = Number(process.exitCode ?? 0);
      const raw = logs.join('\n').trim();
      return { exitCode: code, json: raw ? (JSON.parse(raw) as T) : ({} as T) };
    })
    .finally(() => {
      process.exitCode = prevExit;
      logSpy.mockRestore();
      errSpy.mockRestore();
      warnSpy.mockRestore();
    });
}

function setupCounterRepo(prefix: string, options: { withPackageJson?: boolean } = {}) {
  const dir = mkTmp(prefix);
  const counterFile = path.join(dir, '.test-runs.counter');
  fastInitGit(dir);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.gitignore'), '.test-runs.counter\n', 'utf8');
  if (options.withPackageJson) {
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'demo', scripts: { test: 'node --test' } }, null, 2) + '\n',
      'utf8'
    );
  }
  fs.writeFileSync(path.join(dir, 'src', 'math.mjs'), 'export function add(a, b) { return a + b; }\n', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'tests', 'math.test.mjs'),
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { add } from '../src/math.mjs';",
      "test('[S1] adds numbers', () => { assert.strictEqual(add(2, 3), 5); });",
      "test('[S2] handles negative', () => { assert.strictEqual(add(-1, 1), 0); });"
    ].join('\n') + '\n',
    'utf8'
  );
  // Dedicated helper script increments ignored external counter file and runs tests cleanly across all OSes
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'scripts', 'count-test.cjs'),
    [
      "const fs = require('node:fs');",
      `const p = ${JSON.stringify(counterFile)};`,
      "const n = fs.existsSync(p) ? Number(fs.readFileSync(p, 'utf8').trim()) + 1 : 1;",
      "fs.writeFileSync(p, String(n), 'utf8');"
    ].join('\n') + '\n',
    'utf8'
  );
  const testCmd = `"${process.execPath}" scripts/count-test.cjs`;
  const cfg = createDefaultConfig({
    language: 'en',
    defaultMode: 'full',
    tools: ['claude'],
    verification: { testCommand: testCmd }
  });
  saveConfig(dir, cfg);
  trustVerificationCommands(dir, [testCmd]);
  fastCommitAll(dir, 'init');

  const readCount = () => (fs.existsSync(counterFile) ? Number(fs.readFileSync(counterFile, 'utf8').trim()) : 0);
  return { dir, testCmd, counterFile, readCount };
}

function writeValidChange(dir: string, changeId: string) {
  const created = createChange(dir, { id: changeId, mode: 'full', capability: 'math', noTasks: true, lang: 'en' });
  fs.writeFileSync(path.join(created.changeDir, 'proposal.md'), `# Proposal: ${changeId}\n\nExtend math helper.\n`, 'utf8');
  fs.writeFileSync(
    path.join(created.changeDir, 'specs', 'math', 'spec.md'),
    [
      '# Delta Spec: math',
      '',
      '## ADDED Requirements',
      '',
      '### Requirement: Add',
      '`src/math.mjs` SHALL add two numbers accurately.',
      '',
      '#### Scenario [S1]: positive sum',
      '- **WHEN** `add(2, 3)`',
      '- **THEN** returns `5`',
      '',
      '#### Scenario [S2]: negative boundary',
      '- **WHEN** `add(-1, 1)`',
      '- **THEN** returns `0`',
      '',
      '### Invariant: Addition is commutative and deterministic'
    ].join('\n') + '\n',
    'utf8'
  );
  // Write failing test -> record RED -> implement
  fs.writeFileSync(
    path.join(dir, 'tests', 'math.test.mjs'),
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { add } from '../src/math.mjs';",
      "test('[S1] adds numbers', () => { assert.strictEqual(add(2, 3), 5); });",
      "test('[S2] supports optional offset', () => { assert.strictEqual(add(2, 3, 1), 6); });"
    ].join('\n') + '\n',
    'utf8'
  );
  return created.changeDir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    try {
      fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore Windows transient handle
    }
  }
});

describe('v0.9.0 safe fresh-verification fingerprint reuse in `specrule finish`', () => {
  it('[S1] reuses fresh passing verification in `finish` (1 test run total) while standalone `verify` always re-executes', async () => {
    const { dir, readCount } = setupCounterRepo('sr-v090-reuse-ok-');
    const chgDir = writeValidChange(dir, 'math-reuse');
    await recordRedReceipt(dir, 'math-reuse', { testCommand: `"${process.execPath}" --test tests/math.test.mjs` });

    fs.writeFileSync(
      path.join(dir, 'src', 'math.mjs'),
      'export function add(a, b, c = 0) { return a + b + c; }\n',
      'utf8'
    );

    const v1 = await verifyChange(dir, 'math-reuse');
    expect(v1.allPassed).toBe(true);
    expect(v1.reusedFreshVerification).toBeUndefined();
    expect(readCount()).toBe(1);

    const meta = readChangeMetadata(chgDir, 'math-reuse');
    expect(meta.verifiedFingerprint).toBe(v1.fingerprint);
    expect(meta.verifiedArtifactsFingerprint).toBeTruthy();
    expect(meta.verifiedCommandsDigest).toBeTruthy();

    // Standalone verifyChange without opt-in MUST always execute the test command fresh
    const v2 = await verifyChange(dir, 'math-reuse');
    expect(v2.allPassed).toBe(true);
    expect(v2.reusedFreshVerification).toBeUndefined();
    expect(readCount()).toBe(2);

    // `specrule finish` right after clean verify MUST reuse fresh run (counter stays at 2!)
    const fin = await captureJson<{ finished?: boolean; reusedFreshVerification?: boolean }>(() =>
      runFinishCommand('math-reuse', { cwd: dir, json: true })
    );
    expect(fin.exitCode).toBe(0);
    expect(fin.json.finished).toBe(true);
    expect(fin.json.reusedFreshVerification).toBe(true);
    expect(readCount()).toBe(2);
  });

  it('[S2] refuses reuse and re-runs tests whenever code, spec artifacts, evidence.md, commands, package.json#scripts, or --test override changes', async () => {
    const { dir, testCmd, readCount } = setupCounterRepo('sr-v090-reuse-guard-', { withPackageJson: true });
    const chgDir = writeValidChange(dir, 'math-guard');
    await recordRedReceipt(dir, 'math-guard', { testCommand: `"${process.execPath}" --test tests/math.test.mjs` });

    const prodPath = path.join(dir, 'src', 'math.mjs');
    fs.writeFileSync(
      prodPath,
      'export function add(a, b, c = 0) { return a + b + c; }\n',
      'utf8'
    );

    // Initial verify (run #1)
    expect((await verifyChange(dir, 'math-guard')).allPassed).toBe(true);
    expect(readCount()).toBe(1);

    // Guard 1: Editing 1 byte of production code invalidates reuse (run #2)
    fs.writeFileSync(
      prodPath,
      'export function add(a, b, c = 0) { return a + b + c; } // edit\n',
      'utf8'
    );
    const afterCodeEdit = await verifyChange(dir, 'math-guard', { reuseFreshVerification: true });
    expect(afterCodeEdit.reusedFreshVerification).toBeUndefined();
    expect(readCount()).toBe(2);

    // Guard 2: Editing proposal.md invalidates verifiedArtifactsFingerprint (run #3)
    fs.appendFileSync(path.join(chgDir, 'proposal.md'), '\nClarified boundary.\n', 'utf8');
    const afterSpecEdit = await verifyChange(dir, 'math-guard', { reuseFreshVerification: true });
    expect(afterSpecEdit.reusedFreshVerification).toBeUndefined();
    expect(readCount()).toBe(3);

    // Guard 3: Deleting evidence.md blocks forged .specrule.yaml reuse (run #4)
    fs.rmSync(path.join(chgDir, 'evidence.md'), { force: true });
    const afterDeletedEvidence = await verifyChange(dir, 'math-guard', { reuseFreshVerification: true });
    expect(afterDeletedEvidence.reusedFreshVerification).toBeUndefined();
    expect(readCount()).toBe(4);

    // Guard 4: Appending a FAIL run in evidence.md blocks reuse (run #5)
    fs.appendFileSync(
      path.join(chgDir, 'evidence.md'),
      '\n### Verification Run — 2099-01-01T00:00:00Z\n- Spec Validation: PASS (0 issue(s))\n- **Test** (`cmd`): **FAIL** (exit 1, 1ms)\n',
      'utf8'
    );
    const afterFailEvidence = await verifyChange(dir, 'math-guard', { reuseFreshVerification: true });
    expect(afterFailEvidence.reusedFreshVerification).toBeUndefined();
    expect(readCount()).toBe(5);

    // Guard 5: Mutating package.json#scripts invalidates verifiedCommandsDigest (run #6)
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'demo', scripts: { test: 'node --test --reporter=spec' } }, null, 2) + '\n',
      'utf8'
    );
    const afterPkgEdit = await verifyChange(dir, 'math-guard', { reuseFreshVerification: true });
    expect(afterPkgEdit.reusedFreshVerification).toBeUndefined();
    expect(readCount()).toBe(6);

    // Guard 6: Explicit testCommand override never reuses (run #7)
    const afterOverride = await verifyChange(dir, 'math-guard', {
      reuseFreshVerification: true,
      testCommand: testCmd
    });
    expect(afterOverride.reusedFreshVerification).toBeUndefined();
    expect(readCount()).toBe(7);

    // Guard 7: With unchanged workspace/spec/commands + intact evidence.md, reuse succeeds cleanly (stays at 7!)
    const cleanReuse = await verifyChange(dir, 'math-guard', { reuseFreshVerification: true });
    expect(cleanReuse.allPassed).toBe(true);
    expect(cleanReuse.reusedFreshVerification).toBe(true);
    expect(readCount()).toBe(7);
  });

  it('[S3] emits delta-only MODIFIED spec template when living spec exists and ADDED when absent (en & zh-CN)', () => {
    const { dir } = setupCounterRepo('sr-v090-delta-tmpl-');
    const livingDir = path.join(dir, 'specrule', 'specs', 'ledger');
    fs.mkdirSync(livingDir, { recursive: true });
    fs.writeFileSync(path.join(livingDir, 'spec.md'), '# Living Spec: ledger\n', 'utf8');

    const withLivingEn = createChange(dir, {
      id: 'delta-existing-en',
      mode: 'full',
      capability: 'ledger',
      noTasks: true,
      lang: 'en'
    });
    const specEn = fs.readFileSync(path.join(withLivingEn.changeDir, 'specs', 'ledger', 'spec.md'), 'utf8');
    expect(specEn).toContain('## MODIFIED Requirements');
    expect(specEn).toContain('specrule/specs/ledger/spec.md');

    const withLivingZh = createChange(dir, {
      id: 'delta-existing-zh',
      mode: 'full',
      capability: 'ledger',
      noTasks: true,
      lang: 'zh-CN'
    });
    const specZh = fs.readFileSync(path.join(withLivingZh.changeDir, 'specs', 'ledger', 'spec.md'), 'utf8');
    expect(specZh).toContain('## MODIFIED Requirements');
    expect(specZh).toContain('增量引用模式');
    expect(specZh).toContain('specrule/specs/ledger/spec.md');

    const freshCap = createChange(dir, {
      id: 'delta-new-cap',
      mode: 'full',
      capability: 'billing',
      noTasks: true,
      lang: 'en'
    });
    const specFresh = fs.readFileSync(path.join(freshCap.changeDir, 'specs', 'billing', 'spec.md'), 'utf8');
    expect(specFresh).toContain('## ADDED Requirements');
    expect(specFresh).not.toContain('Delta-only reference:');
  });

  it('[S4] invalidates reuse & blocks live when living-spec guardrails change, surfaces proactive [Active Guardrails] radar, and emits Rust #[test] probe hint', async () => {
    const { dir, readCount } = setupCounterRepo('sr-v090-guardrail-radar-');
    const livingDir = path.join(dir, 'specrule', 'specs', 'math');
    fs.mkdirSync(livingDir, { recursive: true });
    const livingSpecPath = path.join(livingDir, 'spec.md');
    fs.writeFileSync(
      livingSpecPath,
      [
        '# math',
        '## Requirements',
        '### Requirement: Deterministic math',
        '<!-- specrule-forbid: /\\beval\\s*\\(/ in src/**, lib/** | Never use eval \x1b[31mFAKE_BANNER -->',
        '<!-- specrule-forbid: /\\beval\\s*\\(/ in src/**, lib/** | Duplicate dedup check -->',
        '### Invariant: Addition must stay deterministic'
      ].join('\n') + '\n',
      'utf8'
    );
    fastCommitAll(dir, 'add living spec');

    // 1. Proactive Living-Spec Radar surfaces [Active Guardrails] BEFORE coding, strips ANSI/newlines, deduplicates, shows multi-scope (+1), and returns [] on empty capability set
    const bannerEn = renderTopInvariantsBanner(dir, ['src/math.mjs'], 'en').join('\n');
    expect(bannerEn).toContain('[Active Guardrails]');
    expect(bannerEn).toContain('FORBID /\\beval\\s*\\(/ in src/** (+1)');
    expect(bannerEn).not.toContain('\x1b');
    const sanitizedLine = formatActiveGuardrailsBannerLine(
      [
        {
          kind: 'forbid',
          capability: 'math',
          source: 'spec:math',
          pattern: 'foo\n\x1b[31mbar',
          flags: '',
          scopes: ['src/**'],
          reason: 'line1\nline2'
        }
      ],
      false
    );
    expect(sanitizedLine).not.toContain('\n');
    expect(sanitizedLine).not.toContain('\x1b');
    const ctxZh = querySpecContext(dir, ['src/math.mjs'], { lang: 'zh-CN' }).renderedText;
    expect(ctxZh).toContain('[生效机械护栏]');
    expect(ctxZh).toContain('[FORBID][math]');
    expect(ctxZh).not.toContain('\x1b');
    expect(collectActiveGuardrailSummaries(dir, new Set())).toEqual([]);
    expect(collectActiveGuardrailSummaries(dir, new Set(['math'])).length).toBe(1);

    // Symlinked spec.md pointing outside repo MUST be safely skipped by collectActiveGuardrailSummaries
    const outsideDir = mkTmp('sr-v090-out-spec-');
    const outsideSpec = path.join(outsideDir, 'spec.md');
    fs.writeFileSync(outsideSpec, '# escaped\n<!-- specrule-forbid: /secret/ | escaped -->\n', 'utf8');
    const escapedCapDir = path.join(dir, 'specrule', 'specs', 'escaped');
    fs.mkdirSync(escapedCapDir, { recursive: true });
    try {
      fs.symlinkSync(outsideSpec, path.join(escapedCapDir, 'spec.md'));
      expect(collectActiveGuardrailSummaries(dir, new Set(['escaped']))).toEqual([]);
    } catch {
      // Ignore if host disallows file symlinks
    } finally {
      fs.rmSync(escapedCapDir, { recursive: true, force: true });
    }

    // 2. Verify clean pass (run #1), then add a new `specrule-require` to living spec -> MUST invalidate reuse AND fail finish live!
    writeValidChange(dir, 'math-live-guard');
    await recordRedReceipt(dir, 'math-live-guard', { testCommand: `"${process.execPath}" --test tests/math.test.mjs` });
    fs.writeFileSync(path.join(dir, 'src', 'math.mjs'), 'export function add(a, b, c = 0) { return a + b + c; }\n', 'utf8');
    expect((await verifyChange(dir, 'math-live-guard')).allPassed).toBe(true);
    expect(readCount()).toBe(1);

    fs.appendFileSync(
      livingSpecPath,
      '<!-- specrule-require: /\\bERR_OVERFLOW\\b/ in src/** | Must enforce ERR_OVERFLOW -->\n',
      'utf8'
    );
    const fin = await captureJson<{ finished?: boolean; reusedFreshVerification?: boolean; error?: { code?: string } }>(() =>
      runFinishCommand('math-live-guard', { cwd: dir, json: true })
    );
    expect(fin.exitCode).toBe(1);
    expect(fin.json.finished).toBe(false);
    expect(fin.json.reusedFreshVerification).toBeUndefined();
    expect(fin.json.error?.code).toBe('REQUIRE_VIOLATION');
    expect(readCount()).toBe(2);

    // 3. Rust blind probe guidance explicitly instructs `#[test]` functions (no `fn main`)
    fs.writeFileSync(path.join(dir, 'Cargo.toml'), '[package]\nname = "audit-core"\nversion = "0.1.0"\n', 'utf8');
    const rsGuidance = buildStrictProbeActionGuidance({
      projectRoot: dir,
      changeId: 'math-live-guard',
      relBrief: 'specrule/changes/math-live-guard/.review-brief.md',
      productionFiles: ['src/storage/audit.rs'],
      finishRerunMd: '`specrule finish math-live-guard`'
    });
    expect(rsGuidance.nextCmd).toContain('use audit_core::...;');
    expect(rsGuidance.nextCmd).toContain('#[test]');
    expect(rsGuidance.nextCmd).toContain('no `fn main`');
  });
});
