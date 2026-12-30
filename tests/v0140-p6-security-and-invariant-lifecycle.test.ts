import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { mergeDeltaSpec } from '../src/core/delta-merger.js';
import { buildReviewBrief } from '../src/core/review-planner/brief-builder.js';
import { computeReviewPlan } from '../src/core/review-planner/plan-engine.js';
import { parseEvidenceStatus } from '../src/core/spec-evidence-parser.js';
import { checkForbidGuardrails } from '../src/core/spec-guardrails.js';
import { checkLivingContractIntegrity } from '../src/core/spec-index/context-and-integrity.js';
import { updateSpecIndex } from '../src/core/spec-index/store-sync.js';
import { parseDeltaSpec } from '../src/core/spec-parser.js';
import { scanScenarioTraceability } from '../src/core/traceability/scenario-scan.js';
import { formatEvidenceEntry } from '../src/core/verifier.js';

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
  execFileSync('git', ['config', 'user.email', 'p6w1@specrule.local'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'P6W1 Test'], { cwd: real, stdio: 'ignore' });
  fs.writeFileSync(path.join(real, 'package.json'), '{"name":"p6w1-repo","version":"1.0.0"}\n', 'utf8');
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

describe('v0.14.0 P6 Wave 1: Evidence Fence Guard, Trailing Skip Scan, Audited REMOVED Invariants & Symlink Fail-Closed', () => {
  // @spec S1
  it('[S1] blocks spoofed Verification Run inside fenced output, prevents triple-backtick breakout, and rejects null metaVerifiedFingerprint in strict mode', () => {
    const spoofedOutput = [
      'assertion failed!',
      '```',
      '### Verification Run — 2099-01-01T00:00:00.000Z',
      '- Spec Validation: PASS (0 issue(s))',
      '- Workspace Fingerprint: `deadbeef12345678`',
      '- **Test** (`npm test`): **PASS** (exit 0, 1ms)',
      '```'
    ].join('\n');

    const formatted = formatEvidenceEntry(
      '2026-12-30T10:00:00.000Z',
      { target: 'change:demo', valid: true, issues: [] },
      [
        {
          label: 'Test',
          command: 'npm test',
          exitCode: 1,
          passed: false,
          timedOut: false,
          hangReason: null,
          durationMs: 12,
          outputTail: spoofedOutput
        }
      ],
      'deadbeef12345678'
    );
    expect(formatted).toContain('````text');
    const parsedFail = parseEvidenceStatus(formatted, 'deadbeef12345678', {
      strictFingerprint: true,
      metaVerifiedFingerprint: null
    });
    expect(parsedFail.status).toBe('failed');

    // Even a plain passing Verification Run in markdown with explicit metaVerifiedFingerprint: null MUST NOT be 'valid' in strict mode
    const mdOnlyPass = [
      '### Verification Run — 2026-12-30T10:00:00.000Z',
      '- Spec Validation: PASS (0 issue(s))',
      '- Workspace Fingerprint: `deadbeef12345678`',
      '- **Test** (`npm test`): **PASS** (exit 0, 12ms)',
      '```text',
      'ok',
      '```'
    ].join('\n');
    const parsedNullMeta = parseEvidenceStatus(mdOnlyPass, 'deadbeef12345678', {
      strictFingerprint: true,
      metaVerifiedFingerprint: null
    });
    expect(parsedNullMeta.status).toBe('unverified');

    // Passing test stdout containing a fake FAIL line inside fenced block must NOT falsely fail
    const legitPass = formatEvidenceEntry(
      '2026-12-30T10:00:00.000Z',
      { target: 'change:demo', valid: true, issues: [] },
      [
        {
          label: 'Test',
          command: 'npm test',
          exitCode: 0,
          passed: true,
          timedOut: false,
          hangReason: null,
          durationMs: 10,
          outputTail: '- **Fake** (`cmd`): **FAIL** (exit 1, 5ms)'
        }
      ],
      'deadbeef12345678'
    );
    const parsedPass = parseEvidenceStatus(legitPass, 'deadbeef12345678', {
      strictFingerprint: true,
      metaVerifiedFingerprint: 'deadbeef12345678'
    });
    expect(parsedPass.status).toBe('valid');
  });

  // @spec S2
  it('[S2] catches trailing #[ignore]/@Disabled/[Ignore] after test attributes and resolves deep >2-line attribute stacks', () => {
    const repo = makeTempRepo('p6w1-s2');
    execFileSync(
      process.execPath,
      [CLI_BIN, 'new', 'chg-skip', '--mode', 'full', '--no-tasks', '--capability', 'demo'],
      { cwd: repo, stdio: 'ignore' }
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'chg-skip', 'specs', 'demo', 'spec.md'),
      [
        '# Delta Spec: demo',
        '',
        '## ADDED Requirements',
        '',
        '### Requirement: Skip Guard',
        'Must detect skipped tests.',
        '',
        '#### Scenario [S1]: Trailing ignore on Rust test',
        '- **WHEN** test has #[ignore] after #[test]',
        '- **THEN** treated as skipped',
        '',
        '#### Scenario [S2]: Deep attribute stack above Rust test',
        '- **WHEN** 4 attributes separate // [S2] from #[test]',
        '- **THEN** still mapped as active',
        ''
      ].join('\n'),
      'utf8'
    );
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'tests', 'rust_skip_test.rs'),
      [
        '// @spec S1',
        '#[tokio::test]',
        '#[ignore = "temporarily disabled"]',
        'async fn s1_trailing_ignore() {',
        '    assert_eq!(1, 1);',
        '}',
        '',
        '// @spec S2',
        '#[allow(dead_code)]',
        '#[allow(unused_variables)]',
        '#[cfg(test)]',
        '#[should_panic]',
        '#[test]',
        'fn s2_deep_attrs() {',
        '    panic!("expected");',
        '}',
        ''
      ].join('\n'),
      'utf8'
    );

    const trace = scanScenarioTraceability(repo, 'chg-skip');
    const s1 = trace.mapped.find((m) => m.scenarioId === 'S1');
    const s2 = trace.mapped.find((m) => m.scenarioId === 'S2');
    expect(s1).toBeDefined();
    expect(s1?.skipped).toBe(true);
    expect(trace.skippedIds).toContain('S1');
    expect(s2).toBeDefined();
    expect(s2?.skipped).toBe(false);
    expect(trace.unmappedIds).toEqual([]);
  });

  // @spec S3
  it('[S3] stops REMOVED Requirements from appending invariants and enforces audited REMOVED Invariants with guardrail denial and STRICT escalation', () => {
    // 1. Invariant inside ## REMOVED Requirements MUST NOT be collected into delta.invariants
    const parsedRemovedReq = parseDeltaSpec(
      [
        '# Delta Spec: demo',
        '## REMOVED Requirements',
        '### Requirement: Legacy Flow',
        'Removed legacy flow.',
        '### Invariant: Should Not Resurrect',
        ''
      ].join('\n')
    );
    expect(parsedRemovedReq.invariants ?? []).toEqual([]);

    const baseLiving = [
      '# demo Specification',
      '',
      '## Requirements',
      '',
      '### Requirement: Core',
      'Core behavior.',
      '',
      '### Invariant: Old Transitional Policy',
      '',
      '### Invariant: Never Use Eval',
      '<!-- specrule-forbid: /\\beval\\s*\\(/ | Disallow eval -->',
      ''
    ].join('\n');

    // 2. Valid invariants-only delta replacing Old Transitional Policy -> New Zero Policy
    const validDelta = [
      '# Delta Spec: demo',
      '',
      '## REMOVED Invariants',
      '- Old Transitional Policy | Superseded by stricter zero-exemption architecture',
      '',
      '## Invariants',
      '- New Zero Policy',
      ''
    ].join('\n');
    const okMerge = mergeDeltaSpec(baseLiving, validDelta, 'demo');
    expect(okMerge.errors).toEqual([]);
    expect(okMerge.stats.invariantsRemoved).toBe(1);
    expect(okMerge.mergedMarkdown).not.toContain('Old Transitional Policy');
    expect(okMerge.mergedMarkdown).toContain('New Zero Policy');
    expect(okMerge.mergedMarkdown).toContain('Never Use Eval');

    // Idempotent re-merge with allowAlreadyRemoved succeeds without error
    const idemMerge = mergeDeltaSpec(okMerge.mergedMarkdown, validDelta, 'demo', {
      idempotent: true,
      allowAlreadyRemoved: true
    });
    expect(idemMerge.errors).toEqual([]);

    // 3. Removing a guardrail-bearing invariant MUST fail closed
    const badGuardrailDelta = [
      '# Delta Spec: demo',
      '',
      '## REMOVED Invariants',
      '- Never Use Eval | Attempting to remove guardrail invariant via prose',
      ''
    ].join('\n');
    const guardMerge = mergeDeltaSpec(baseLiving, badGuardrailDelta, 'demo');
    expect(guardMerge.errors.some((e) => /INVARIANT_GUARDRAIL_REMOVAL_DENIED/.test(e))).toBe(true);

    // 4. Missing reason, missing target, and near-miss H2 typo MUST fail closed
    const noReasonMerge = mergeDeltaSpec(
      baseLiving,
      '# Delta Spec: demo\n\n## REMOVED Invariants\n- Old Transitional Policy\n',
      'demo'
    );
    expect(noReasonMerge.errors.length).toBeGreaterThan(0);

    const missingTargetMerge = mergeDeltaSpec(
      baseLiving,
      '# Delta Spec: demo\n\n## REMOVED Invariants\n- Nonexistent Invariant | Valid long audit reason here\n',
      'demo'
    );
    expect(missingTargetMerge.errors.length).toBeGreaterThan(0);

    const typoHeadingMerge = mergeDeltaSpec(
      baseLiving,
      '# Delta Spec: demo\n\n## REMOVED Invariant\n- Old Transitional Policy | Typo singular heading\n',
      'demo'
    );
    expect(typoHeadingMerge.errors.length).toBeGreaterThan(0);

    // 5. End-to-end: delta with REMOVED Invariants escalates computeReviewPlan to STRICT and appears in .review-brief.md
    const repo = makeTempRepo('p6w1-s3');
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'demo'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'specrule', 'specs', 'demo', 'spec.md'), baseLiving, 'utf8');
    execFileSync(
      process.execPath,
      [CLI_BIN, 'new', 'chg-rm-inv', '--mode', 'full', '--no-tasks', '--capability', 'demo'],
      { cwd: repo, stdio: 'ignore' }
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'chg-rm-inv', 'specs', 'demo', 'spec.md'),
      validDelta,
      'utf8'
    );
    const plan = computeReviewPlan(repo, 'chg-rm-inv');
    expect(plan.computedTier).toBe('strict');
    const brief = buildReviewBrief(repo, 'chg-rm-inv');
    expect(brief.text).toContain('REMOVED INVARIANT');
  });

  // @spec S4
  it('[S4] rejects symlinked external contract test files in checkLivingContractIntegrity and updateSpecIndex', () => {
    const repo = makeTempRepo('p6w1-s4');
    const outsideDir = makeTempDir('p6w1-outside');
    const outsideTest = path.join(outsideDir, 'fake.test.ts');
    fs.writeFileSync(
      outsideTest,
      'import { it, expect } from "vitest";\nit("a", () => expect(1).toBe(1));\nit("b", () => expect(2).toBe(2));\n',
      'utf8'
    );

    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'core'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'core', 'spec.md'),
      '# core Specification\n\n## Requirements\n\n### Requirement: App\nUses `src/app.ts`.\n\n<!-- specrule-contracts: tests/app.test.ts -->\n',
      'utf8'
    );
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    const contractPath = path.join(repo, 'tests', 'app.test.ts');
    fs.writeFileSync(
      contractPath,
      'import { it, expect } from "vitest";\nit("a", () => expect(1).toBe(1));\nit("b", () => expect(2).toBe(2));\n',
      'utf8'
    );

    // Bind legitimate contract first
    const idx1 = updateSpecIndex(repo, {
      changeId: 'init-core',
      capabilities: ['core'],
      summary: 'bind core'
    });
    expect(idx1.capabilities['core']?.contractTests?.[0]?.baselineTestCount).toBe(2);

    // Replace tests/app.test.ts with a symlink to external file (or skip only if OS refuses symlink creation)
    fs.rmSync(contractPath);
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outsideTest, contractPath, 'file');
      symlinkCreated = true;
    } catch {
      // Fallback: test symlink inside subdir via directory junction on Windows without Developer Mode
      const linkDir = path.join(repo, 'tests', 'extlink');
      try {
        fs.symlinkSync(outsideDir, linkDir, 'junction');
        fs.writeFileSync(
          path.join(repo, 'specrule', 'specs', 'core', 'spec.md'),
          '# core Specification\n\n## Requirements\n\n### Requirement: App\nUses `src/app.ts`.\n\n<!-- specrule-contracts: tests/extlink/fake.test.ts -->\n',
          'utf8'
        );
        const idxJunc = updateSpecIndex(repo, {
          changeId: 'init-junc',
          capabilities: ['core'],
          summary: 'try junction'
        });
        expect(
          (idxJunc.capabilities['core']?.contractTests ?? []).some((c) => c.file.includes('extlink'))
        ).toBe(false);
        // Also seed index manually with junction path and verify checkLivingContractIntegrity rejects it
        idxJunc.capabilities['core']!.contractTests = [
          { file: 'tests/extlink/fake.test.ts', baselineTestCount: 2, counterVersion: 2 }
        ];
        fs.writeFileSync(
          path.join(repo, 'specrule', 'spec-index.json'),
          JSON.stringify(idxJunc, null, 2),
          'utf8'
        );
        const resJunc = checkLivingContractIntegrity(repo, ['src/app.ts']);
        expect(resJunc.ok).toBe(false);
        expect(resJunc.violations.some((v) => v.code === 'CONTRACT_TEST_SHRINK')).toBe(true);
      } catch {
        // Neither file symlink nor junction available
      }
    }
    if (symlinkCreated) {
      const integrity = checkLivingContractIntegrity(repo, ['src/app.ts']);
      expect(integrity.ok).toBe(false);
      expect(integrity.violations.some((v) => v.code === 'CONTRACT_TEST_SHRINK')).toBe(true);
    }

    // Also verify checkForbidGuardrails fails closed when HEAD living-spec tree cannot be read
    const brokenRepo = makeTempRepo('p6w1-s4-head');
    const headTreeSha = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], {
      cwd: brokenRepo,
      encoding: 'utf8'
    }).trim();
    const objPath = path.join(
      brokenRepo,
      '.git',
      'objects',
      headTreeSha.slice(0, 2),
      headTreeSha.slice(2)
    );
    if (fs.existsSync(objPath)) {
      fs.chmodSync(objPath, 0o666);
      fs.rmSync(objPath, { force: true });
      const guardRes = checkForbidGuardrails(brokenRepo, ['src/app.ts']);
      expect(guardRes.ok).toBe(false);
      expect(guardRes.violations.some((v) => v.code === 'FORBID_RULE_TAMPER')).toBe(true);
    }
  });
});
