import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { installToolAdapters } from '../src/adapters/installer.js';
import { resolveToolAdapters } from '../src/adapters/registry.js';
import {
  createChange,
  recordChangeReview,
  refreshReviewAfterImportantFix
} from '../src/core/change-manager.js';
import { loadConfig, saveConfig } from '../src/core/config.js';
import { computeWorkspaceFingerprint } from '../src/core/fingerprint.js';
import { promoteChangeProbes, runChangeProbes } from '../src/core/probe-runner.js';
import {
  countAssertionsInTestContent,
  extractTestBlocks,
  recordRedReceipt,
  RED_RECEIPT_FILE,
  verifyRedReceiptAtGreen
} from '../src/core/red-receipt.js';
import { getChangeDir } from '../src/core/paths.js';
import { readChangeMetadata } from '../src/core/validator.js';

const tempDirs: string[] = [];
const repoRoot = path.resolve(process.cwd());
const guardHookPath = path.join(repoRoot, 'hooks', 'pre-tool-guard.mjs');

function makeTempRepo(prefix: string): string {
  const rawDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dir = fs.realpathSync.native(rawDir);
  tempDirs.push(dir);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir });
  fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  saveConfig(dir, {
    ...loadConfig(dir),
    language: 'zh-CN',
    tools: ['claude-code', 'antigravity'],
    verification: {
      testCommand: 'node --test'
    },
    workflow: {
      ...loadConfig(dir).workflow,
      guardMode: 'block',
      requireTdd: true
    }
  });
  fs.writeFileSync(path.join(dir, 'README.md'), '# test repo\n', 'utf8');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });
  return dir;
}

function writeBasicSpec(dir: string, changeId: string, cap: string): string {
  const changeDir = getChangeDir(dir, changeId);
  fs.mkdirSync(path.join(changeDir, 'specs', cap), { recursive: true });
  fs.writeFileSync(
    path.join(changeDir, 'proposal.md'),
    `# Proposal: ${changeId}\n\n## Why\nTest hardening.\n\n## What Changes\n- Hardening.\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(changeDir, 'specs', cap, 'spec.md'),
    [
      `# Delta Spec: ${cap}`,
      '',
      '## ADDED Requirements',
      '',
      '### Requirement: Guarded Behavior',
      'System MUST enforce strict boundaries.',
      '',
      '#### Scenario: [S1] valid path',
      '- **WHEN** valid input arrives',
      '- **THEN** returns expected output',
      '',
      '#### Scenario: [S2] invalid path',
      '- **WHEN** invalid input arrives',
      '- **THEN** rejects cleanly',
      '',
      '### Invariant: Safety invariants always hold.'
    ].join('\n') + '\n',
    'utf8'
  );
  return changeDir;
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
});

describe('v0.7.4 cross-model engine & guardrail hardening', () => {
  it('[S1] blocks multi-language tests/ imports in probes and prevents Python cross-line import..from bypass while allowing multiline JS imports', async () => {
    const dir = makeTempRepo('sr-v074-s1-');
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'auth', 'guard.py'),
      'def check(x):\n    return bool(x)\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'src', 'calc.mjs'),
      'export function addOne(n) { return n + 1; }\n',
      'utf8'
    );
    createChange(dir, { id: 's1-probe', mode: 'full', capability: 'auth', noTasks: true });
    const changeDir = writeBasicSpec(dir, 's1-probe', 'auth');
    const probesDir = path.join(changeDir, '.probes');
    fs.mkdirSync(probesDir, { recursive: true });

    const forbiddenPyProbes: Array<[string, string]> = [
      [
        'python from tests.*',
        [
          'import unittest',
          'from tests.test_guard import Helper',
          'from src.auth import guard',
          'class P(unittest.TestCase):',
          '    def test_s1(self):  # [S1]',
          '        self.assertTrue(guard.check(Helper))',
          '    def test_s2(self):  # [S2]',
          '        self.assertFalse(guard.check(0))'
        ].join('\n')
      ],
      [
        'python import tests.*',
        [
          'import unittest',
          'import tests.test_guard',
          'from src.auth import guard',
          'class P(unittest.TestCase):',
          '    def test_s1(self):  # [S1]',
          '        self.assertTrue(guard.check(1))',
          '    def test_s2(self):  # [S2]',
          '        self.assertFalse(guard.check(0))'
        ].join('\n')
      ],
      [
        'python importlib.import_module tests',
        [
          'import importlib, unittest',
          'from src.auth import guard',
          'h = importlib.import_module("tests.helper")',
          'class P(unittest.TestCase):',
          '    def test_s1(self):  # [S1]',
          '        self.assertTrue(guard.check(h))',
          '    def test_s2(self):  # [S2]',
          '        self.assertFalse(guard.check(0))'
        ].join('\n')
      ],
      [
        'python sys.path.insert tests',
        [
          'import sys, unittest',
          'sys.path.insert(0, "tests")',
          'from src.auth import guard',
          'class P(unittest.TestCase):',
          '    def test_s1(self):  # [S1]',
          '        self.assertTrue(guard.check(1))',
          '    def test_s2(self):  # [S2]',
          '        self.assertFalse(guard.check(0))'
        ].join('\n')
      ],
      [
        'python cross-line import unittest + from math (zero prod import!)',
        [
          'import unittest',
          'from math import floor',
          'class P(unittest.TestCase):',
          '    def test_s1(self):  # [S1]',
          '        self.assertEqual(floor(1.5), 1)',
          '    def test_s2(self):  # [S2]',
          '        self.assertEqual(floor(2.5), 2)'
        ].join('\n')
      ]
    ];

    for (const [label, body] of forbiddenPyProbes) {
      for (const f of fs.readdirSync(probesDir)) fs.rmSync(path.join(probesDir, f), { force: true });
      fs.writeFileSync(path.join(probesDir, '__sr_probe_py.py'), body + '\n', 'utf8');
      await expect(runChangeProbes(dir, 's1-probe'), `Expected PROBE_INVALID for ${label}`).rejects.toThrow(
        /PROBE_INVALID/
      );
    }

    const forbiddenJsProbes: Array<[string, string]> = [
      [
        'js dynamic import tests',
        [
          "import test from 'node:test';",
          "import assert from 'node:assert/strict';",
          "import { addOne } from '../../../../src/calc.mjs';",
          "test('[S1] bad', async () => { const h = await import('../../../../tests/helper.mjs'); assert.equal(addOne(1), h ? 2 : 2); });",
          "test('[S2] bad2', () => { assert.equal(addOne(0), 1); });"
        ].join('\n')
      ],
      [
        'js normalized src/../tests traversal',
        [
          "import test from 'node:test';",
          "import assert from 'node:assert/strict';",
          "import { addOne } from '../../../../src/../tests/helper.mjs';",
          "test('[S1] bad', () => { assert.equal(addOne(1), 2); });",
          "test('[S2] bad2', () => { assert.equal(addOne(0), 1); });"
        ].join('\n')
      ]
    ];

    for (const [label, body] of forbiddenJsProbes) {
      for (const f of fs.readdirSync(probesDir)) fs.rmSync(path.join(probesDir, f), { force: true });
      fs.writeFileSync(path.join(probesDir, '__sr_probe_js.test.mjs'), body + '\n', 'utf8');
      await expect(runChangeProbes(dir, 's1-probe'), `Expected PROBE_INVALID for ${label}`).rejects.toThrow(
        /PROBE_INVALID/
      );
    }

    // Positive: multiline JS ESM import from src/ + comment mentioning tests/ MUST pass!
    for (const f of fs.readdirSync(probesDir)) fs.rmSync(path.join(probesDir, f), { force: true });
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_ok.test.mjs'),
      [
        '// Never import from tests/ helpers here',
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        'import {',
        '  addOne',
        "} from '../../../../src/calc.mjs';",
        "test('[S1] adds one', () => { assert.equal(addOne(41), 42); });",
        "test('[S2] handles zero', () => { assert.equal(addOne(0), 1); });"
      ].join('\n') + '\n',
      'utf8'
    );
    const okRes = await runChangeProbes(dir, 's1-probe');
    expect(okRes.passed).toBe(true);
  });

  it('[S2] promotes Python probes to discoverable test_probe_*.py, Rust/Go to idiomatic names, and preserves JS/TS probe-*.test.*', () => {
    const dir = makeTempRepo('sr-v074-s2-');

    // Python `__sr_probe_token.py` -> `tests/test_probe_token_guard_token.py`
    createChange(dir, { id: 'token-guard', mode: 'full', capability: 'auth', noTasks: true });
    const pyChangeDir = writeBasicSpec(dir, 'token-guard', 'auth');
    fs.mkdirSync(path.join(pyChangeDir, '.probes'), { recursive: true });
    fs.writeFileSync(
      path.join(pyChangeDir, '.probes', '__sr_probe_token.py'),
      'import unittest\nclass T(unittest.TestCase):\n    def test_ok(self):\n        self.assertTrue(True)\n',
      'utf8'
    );
    const pyPromoted = promoteChangeProbes(dir, 'token-guard');
    expect(pyPromoted.promotedFiles).toHaveLength(1);
    expect(pyPromoted.promotedFiles[0]!.to).toBe('tests/test_probe_token_guard_token.py');
    expect(fs.existsSync(path.join(dir, 'tests', 'test_probe_token_guard_token.py'))).toBe(true);

    // Python `test_sr_probe_edge.py` must NOT duplicate prefix (`test_probe_py_edge_edge.py`)
    createChange(dir, { id: 'py-edge', mode: 'full', capability: 'auth', noTasks: true });
    const py2Dir = writeBasicSpec(dir, 'py-edge', 'auth');
    fs.mkdirSync(path.join(py2Dir, '.probes'), { recursive: true });
    fs.writeFileSync(
      path.join(py2Dir, '.probes', 'test_sr_probe_edge.py'),
      'import unittest\nclass T2(unittest.TestCase):\n    def test_ok(self):\n        self.assertEqual(1, 1)\n',
      'utf8'
    );
    const py2Promoted = promoteChangeProbes(dir, 'py-edge');
    expect(py2Promoted.promotedFiles[0]!.to).toBe('tests/test_probe_py_edge_edge.py');

    // Rust `__sr_probe_gate.rs` -> valid snake_case identifier `tests/probe_rs_gate_gate.rs`
    createChange(dir, { id: 'rs-gate', mode: 'full', capability: 'gw', noTasks: true });
    const rsDir = writeBasicSpec(dir, 'rs-gate', 'gw');
    fs.mkdirSync(path.join(rsDir, '.probes'), { recursive: true });
    fs.writeFileSync(path.join(rsDir, '.probes', '__sr_probe_gate.rs'), '#[test]\nfn t() { assert_eq!(1, 1); }\n', 'utf8');
    const rsPromoted = promoteChangeProbes(dir, 'rs-gate');
    expect(rsPromoted.promotedFiles[0]!.to).toBe('tests/probe_rs_gate_gate.rs');

    // Go `sr_probe_gw_test.go` -> preserves `_test.go` suffix
    createChange(dir, { id: 'go-gw', mode: 'full', capability: 'gw', noTasks: true });
    const goDir = writeBasicSpec(dir, 'go-gw', 'gw');
    fs.mkdirSync(path.join(goDir, '.probes'), { recursive: true });
    fs.writeFileSync(path.join(goDir, '.probes', 'sr_probe_gw_test.go'), 'package gw\n', 'utf8');
    const goPromoted = promoteChangeProbes(dir, 'go-gw');
    expect(goPromoted.promotedFiles[0]!.to).toBe('tests/probe_go_gw_gw_test.go');

    // JS/TS backward compatibility: `__sr_probe_auth.test.ts` -> `tests/probe-js-auth-auth.test.ts`
    createChange(dir, { id: 'js-auth', mode: 'full', capability: 'auth', noTasks: true });
    const jsDir = writeBasicSpec(dir, 'js-auth', 'auth');
    fs.mkdirSync(path.join(jsDir, '.probes'), { recursive: true });
    fs.writeFileSync(
      path.join(jsDir, '.probes', '__sr_probe_auth.test.ts'),
      "import { x } from '../../../../src/x.js';\n",
      'utf8'
    );
    const jsPromoted = promoteChangeProbes(dir, 'js-auth');
    expect(jsPromoted.promotedFiles[0]!.to).toBe('tests/probe-js-auth-auth.test.ts');
    expect(fs.readFileSync(path.join(dir, 'tests', 'probe-js-auth-auth.test.ts'), 'utf8')).toContain(
      "from '../src/x.js'"
    );
  });

  it('[S3] allows Python keyword args & local variables in added tests while still blocking real outer state mutation', async () => {
    const dir = makeTempRepo('sr-v074-s3-');
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    const prodFile = path.join(dir, 'src', 'tok.py');
    const testFile = path.join(dir, 'tests', 'test_tok.py');

    fs.writeFileSync(prodFile, 'def issue(x):\n    return None\n', 'utf8');
    const redTestContent = [
      'import unittest',
      'from src.tok import issue',
      '',
      'SECRET = "s3cr3t"',
      'SHARED = [1, 2]',
      '',
      'def _helper(payload: str, expires_at: int) -> str:',
      '    return f"{payload}:{expires_at}"',
      '',
      'class TestTok(unittest.TestCase):',
      '    def test_s1_basic(self):',
      '        """[S1]"""',
      '        self.assertEqual(issue(1), _helper("a", 1))'
    ].join('\n') + '\n';
    fs.writeFileSync(testFile, redTestContent, 'utf8');

    createChange(dir, { id: 'py-red', mode: 'full', capability: 'auth', noTasks: true });
    writeBasicSpec(dir, 'py-red', 'auth');

    fs.writeFileSync(
      path.join(dir, 'run_red_sim.mjs'),
      'console.error("AssertionError: None != a:1\\nFAILED (failures=1)"); process.exit(1);\n',
      'utf8'
    );
    const recorded = await recordRedReceipt(dir, 'py-red', {
      testCommand: 'node run_red_sim.mjs'
    });
    fs.rmSync(path.join(dir, 'run_red_sim.mjs'), { force: true });
    expect(recorded.quality).toBe('strong');
    expect(recorded.testFiles.some((f) => f.relPath === 'tests/test_tok.py')).toBe(true);

    // Implement prod code
    fs.writeFileSync(prodFile, 'def issue(x):\n    return f"a:{x}"\n', 'utf8');

    // Positive: add Python test using `for expires_at in ...`, `self.subTest(expires_at=expires_at)`, and local `SECRET = "local"`
    const safeAdded = [
      redTestContent.trimEnd(),
      '',
      '    def test_s2_large_ts_and_local_var(self):',
      '        """[S2]"""',
      '        SECRET = "local-shadow-only"',
      '        for expires_at in (1, 100):',
      '            with self.subTest(',
      '                expires_at=expires_at',
      '            ):',
      '                self.assertEqual(issue(expires_at), _helper("a", expires_at))',
      '        self.assertEqual(SECRET, "local-shadow-only")'
    ].join('\n') + '\n';
    fs.writeFileSync(testFile, safeAdded, 'utf8');

    const safeCheck = verifyRedReceiptAtGreen(dir, 'py-red');
    expect(safeCheck.valid, `Unexpected RED failure: ${safeCheck.reason}`).toBe(true);

    // Negative 1: explicit `global SECRET` + rebinding MUST fail!
    const globalMutate = [
      redTestContent.trimEnd(),
      '',
      '    def test_s2_global_tamper(self):',
      '        """[S2]"""',
      '        global SECRET',
      '        SECRET = "poisoned"',
      '        self.assertEqual(SECRET, "poisoned")'
    ].join('\n') + '\n';
    fs.writeFileSync(testFile, globalMutate, 'utf8');
    expect(verifyRedReceiptAtGreen(dir, 'py-red').valid).toBe(false);

    // Negative 2: subscript mutation on outer SHARED list MUST fail!
    const subscriptMutate = [
      redTestContent.trimEnd(),
      '',
      '    def test_s2_shared_subscript(self):',
      '        """[S2]"""',
      '        SHARED[0] = 999',
      '        self.assertEqual(SHARED[0], 999)'
    ].join('\n') + '\n';
    fs.writeFileSync(testFile, subscriptMutate, 'utf8');
    expect(verifyRedReceiptAtGreen(dir, 'py-red').valid).toBe(false);
  });

  it('[S4] allows bounded --refresh-review when --allow-no-red existed before review, while blocking post-review waiver tampering or new skip markers', () => {
    const dir = makeTempRepo('sr-v074-s4-');
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    const prodFile = path.join(dir, 'src', 'rate.mjs');
    const testFile = path.join(dir, 'tests', 'rate.test.mjs');

    fs.writeFileSync(prodFile, 'export function fee(n) { return Math.floor(n * 0.1); }\n', 'utf8');
    const initialTest = [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { fee } from '../src/rate.mjs';",
      "test('[S1] computes fee', () => { assert.equal(fee(100), 10); });",
      "test('[S2] handles zero', () => { assert.equal(fee(0), 0); });"
    ].join('\n') + '\n';
    fs.writeFileSync(testFile, initialTest, 'utf8');

    createChange(dir, { id: 'fee-waived', mode: 'full', capability: 'billing', noTasks: true });
    const changeDir = writeBasicSpec(dir, 'fee-waived', 'billing');

    // Simulate a RED receipt whose block was legitimately fixed & waived BEFORE review
    const staleRedTest = initialTest.replace('fee(100), 10', 'fee(100), 999');
    const receipt = {
      version: 1 as const,
      changeId: 'fee-waived',
      recordedAt: new Date().toISOString(),
      command: 'node --test tests/rate.test.mjs',
      exitCode: 1,
      quality: 'strong' as const,
      classificationReason: 'assertion failure',
      prodFingerprintAtRed: 'old-fp',
      failedCount: 1,
      outputTail: 'AssertionError',
      testFiles: [
        {
          relPath: 'tests/rate.test.mjs',
          sha256: sha256(staleRedTest),
          assertionCount: countAssertionsInTestContent(staleRedTest),
          blocks: extractTestBlocks(staleRedTest)
        }
      ]
    };
    fs.writeFileSync(path.join(changeDir, RED_RECEIPT_FILE), JSON.stringify(receipt, null, 2), 'utf8');

    // Record pre-review waiver + verified fingerprint in metadata
    const meta = readChangeMetadata(changeDir, 'fee-waived');
    const fpBeforeReview = computeWorkspaceFingerprint(dir);
    meta.verifiedAt = new Date().toISOString();
    meta.verifiedFingerprint = fpBeforeReview;
    meta.redEvidence = {
      quality: 'strong',
      recordedAt: receipt.recordedAt,
      prodFingerprintAtRed: 'old-fp',
      testFiles: ['tests/rate.test.mjs'],
      failedCount: 1,
      allowNoRedReason: 'Fixed typo in initial RED expectation before review'
    };
    fs.writeFileSync(path.join(changeDir, '.specrule.yaml'), YAML.stringify(meta, { indent: 2 }), 'utf8');

    // Complete passing standard review WITH the pre-existing waiver
    recordChangeReview(dir, 'fee-waived', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'standard',
      reviewer: 'host',
      notes: 'Reviewed with pre-existing RED typo waiver'
    });

    // Negative 1: adding a new `test.skip(...)` post-review MUST be denied!
    fs.writeFileSync(
      testFile,
      initialTest + "test.skip('[S2] skipped later', () => { assert.equal(fee(1), 0); });\n",
      'utf8'
    );
    expect(() =>
      refreshReviewAfterImportantFix(dir, 'fee-waived', computeWorkspaceFingerprint(dir))
    ).toThrow(/REVIEW_REFRESH_DENIED/);

    // Restore clean test + add 1 real assertion + tiny bounded prod fix (1 file, 1 line)
    fs.writeFileSync(
      testFile,
      initialTest + "test('[S1] extra boundary', () => { assert.equal(fee(20), 2); });\n",
      'utf8'
    );
    fs.writeFileSync(
      prodFile,
      'export function fee(n) { if (n === 0) return 0; return Math.floor(n * 0.1); }\n',
      'utf8'
    );

    // Negative 2: mutating allowNoRedReason post-review MUST be denied!
    const metaMut = readChangeMetadata(changeDir, 'fee-waived');
    metaMut.redEvidence!.allowNoRedReason = 'Tampered post-review reason';
    fs.writeFileSync(path.join(changeDir, '.specrule.yaml'), YAML.stringify(metaMut, { indent: 2 }), 'utf8');
    expect(() =>
      refreshReviewAfterImportantFix(dir, 'fee-waived', computeWorkspaceFingerprint(dir))
    ).toThrow(/REVIEW_REFRESH_DENIED/);

    // Restore original pre-review waiver reason -> bounded refresh MUST SUCCEED!
    metaMut.redEvidence!.allowNoRedReason = 'Fixed typo in initial RED expectation before review';
    fs.writeFileSync(path.join(changeDir, '.specrule.yaml'), YAML.stringify(metaMut, { indent: 2 }), 'utf8');
    const refreshed = refreshReviewAfterImportantFix(dir, 'fee-waived', computeWorkspaceFingerprint(dir));
    expect(refreshed.refreshCount).toBe(1);
    expect(refreshed.changedProdFiles).toEqual(['src/rate.mjs']);
  });

  it('[S5] blocks Edit/Write/MultiEdit on specrule/.stores & stores.lock and segmented Shell writes while allowing read-only & specrule CLI commands', () => {
    const dir = makeTempRepo('sr-v074-s5-');
    fs.mkdirSync(path.join(dir, 'specrule', '.stores', 'org'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'specrule', '.stores', 'org', 'spec.md'), '# readonly\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'specrule', 'stores.lock'), '{}', 'utf8');

    const runGuard = (payload: Record<string, unknown>, extraArgs: string[] = []) => {
      const res = spawnSync(process.execPath, [guardHookPath, ...extraArgs], {
        cwd: dir,
        input: JSON.stringify(payload),
        encoding: 'utf8'
      });
      const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
      const blocked =
        res.status === 2 ||
        (res.status === 0 && /"permissionDecision"\s*:\s*"deny"/.test(res.stdout ?? ''));
      return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '', combined, blocked };
    };

    // Must BLOCK: direct file edits to read-only stores & lockfile
    expect(
      runGuard({ tool_name: 'Edit', tool_input: { file_path: 'specrule/.stores/org/spec.md' } }).blocked,
      'Edit specrule/.stores/'
    ).toBe(true);
    expect(
      runGuard({ tool_name: 'Write', tool_input: { file_path: 'SPECRULE\\STORES.LOCK' } }).blocked,
      'Write stores.lock case/backslash'
    ).toBe(true);
    expect(
      runGuard({
        tool_name: 'MultiEdit',
        tool_input: { edits: [{ file_path: 'src/ok.ts' }, { file_path: 'specrule/.stores/org/spec.md' }] }
      }).blocked,
      'MultiEdit touching .stores'
    ).toBe(true);

    // Must BLOCK: Bash / PowerShell write sinks targeting conflicting dirs or .stores
    const mustBlockCmds = [
      'echo hi > docs/plans/x.md',
      'echo hi >> DOCS\\SUPERPLANS\\y.md',
      'Set-Content docs/plans/x.md "hi"',
      'Add-Content -Path openspec/changes/z.md -Value "hi"',
      'echo hi | tee specrule/.stores/org/spec.md',
      'specrule status; echo x > docs/plans/a.md',
      'specrule status > docs/plans/a.md',
      'rm -rf specrule/.stores/org',
      'cp README.md docs/plans/copied.md',
      'sed -i "s/a/b/" specrule/.stores/org/spec.md'
    ];
    for (const cmd of mustBlockCmds) {
      const r = runGuard({ tool_name: 'Bash', tool_input: { command: cmd } });
      expect(r.blocked, `Expected BLOCK for shell cmd: ${cmd} (out=${r.combined})`).toBe(true);
    }

    // Must ALLOW (zero false positives): read-only commands & pure specrule CLI
    const mustAllowCmds = [
      'cat specrule/.stores/org/spec.md',
      'rg "Invariant" docs/plans',
      'ls -la specrule/.stores',
      'git status',
      'echo "checking docs/plans" 2>&1',
      'specrule sync --stores',
      'specrule context src/a.ts --refresh-stores',
      'npx specrule doctor --json'
    ];
    for (const cmd of mustAllowCmds) {
      const r = runGuard({ tool_name: 'Bash', tool_input: { command: cmd } });
      expect(r.blocked, `Unexpected false-positive BLOCK for benign cmd: ${cmd} (out=${r.combined})`).toBe(false);
    }

    // Verify adapter installer + repo hooks.json matchers include Bash & run_command
    installToolAdapters({
      projectRoot: dir,
      config: loadConfig(dir),
      tools: resolveToolAdapters(['claude-code', 'antigravity'])
    });
    const claudeSettings = JSON.parse(
      fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8')
    ) as { hooks?: { PreToolUse?: Array<{ matcher?: string }> } };
    const claudeMatcher = claudeSettings.hooks?.PreToolUse?.[0]?.matcher ?? '';
    expect(claudeMatcher).toContain('Bash');
    expect(claudeMatcher).toContain('MultiEdit');

    const agyHooks = JSON.parse(
      fs.readFileSync(path.join(dir, '.agents', 'plugins', 'specrule', 'hooks.json'), 'utf8')
    ) as { 'specrule-bootstrap'?: { PreToolUse?: Array<{ matcher?: string }> } };
    const agyMatcher = agyHooks['specrule-bootstrap']?.PreToolUse?.[0]?.matcher ?? '';
    expect(agyMatcher).toContain('run_command');

    const repoHooksJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'hooks.json'), 'utf8')) as {
      'specrule-bootstrap'?: { PreToolUse?: Array<{ matcher?: string }> };
    };
    expect(repoHooksJson['specrule-bootstrap']?.PreToolUse?.[0]?.matcher ?? '').toContain('run_command');
  });
});
