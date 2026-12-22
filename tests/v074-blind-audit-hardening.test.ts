import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import {
  createChange,
  recordChangeReview,
  refreshReviewAfterImportantFix
} from '../src/core/change-manager.js';
import { loadConfig, saveConfig } from '../src/core/config.js';
import { computeWorkspaceFingerprint } from '../src/core/fingerprint.js';
import { promoteChangeProbes, runChangeProbes } from '../src/core/probe-runner.js';
import { recordRedReceipt, verifyRedReceiptAtGreen } from '../src/core/red-receipt.js';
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
  execFileSync('git', ['config', 'user.name', 'SpecRule Audit'], { cwd: dir });
  fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  saveConfig(dir, {
    ...loadConfig(dir),
    language: 'zh-CN',
    verification: { testCommand: 'node --test' },
    workflow: { ...loadConfig(dir).workflow, guardMode: 'block', requireTdd: true }
  });
  fs.writeFileSync(path.join(dir, 'README.md'), '# audit\n', 'utf8');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });
  return dir;
}

function writeBasicSpec(dir: string, changeId: string, cap: string): string {
  const changeDir = getChangeDir(dir, changeId);
  fs.mkdirSync(path.join(changeDir, 'specs', cap), { recursive: true });
  fs.writeFileSync(
    path.join(changeDir, 'proposal.md'),
    `# Proposal: ${changeId}\n\n## Why\nAudit.\n\n## What Changes\n- Audit.\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(changeDir, 'specs', cap, 'spec.md'),
    `# Delta Spec: ${cap}\n\n## ADDED Requirements\n\n### Requirement: Guard\nMust hold.\n\n#### Scenario: [S1] A\n- **WHEN** a\n- **THEN** b\n\n#### Scenario: [S2] B\n- **WHEN** c\n- **THEN** d\n\n### Invariant: Strict.\n`,
    'utf8'
  );
  return changeDir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('v0.7.4 blind adversarial audit regressions (9 P0/P1/P2 fixes)', () => {
  it('[S1] blocks stdlib-only Python probes, docstring/string fake imports, compound/continuation/side-effect tests/ bypasses, and avoids string-literal FP', async () => {
    const dir = makeTempRepo('sr-v074-ba-s1-');
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'app.mjs'), 'export const run = () => 1;\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'tests', 'helper.mjs'), 'export const h = 1;\n', 'utf8');
    createChange(dir, { id: 'ba-s1', mode: 'full', capability: 'core', noTasks: true });
    const changeDir = writeBasicSpec(dir, 'ba-s1', 'core');
    const probesDir = path.join(changeDir, '.probes');
    fs.mkdirSync(probesDir, { recursive: true });

    const badProbes: Array<[string, string, string]> = [
      [
        'python stdlib-only import os.path (must NOT match Java import!)',
        '__sr_probe_std.py',
        'import unittest\nimport os.path\nclass T(unittest.TestCase):\n    def test_s1(self): self.assertEqual(os.path.basename("a/b"), "b")\n    def test_s2(self): self.assertEqual(os.path.basename("c/d"), "d")\n'
      ],
      [
        'python docstring fake import',
        '__sr_probe_doc.py',
        '"""\nimport fake.prod\n"""\nimport unittest\nclass T(unittest.TestCase):\n    def test_s1(self): self.assertEqual(1, 1)\n    def test_s2(self): self.assertEqual(2, 2)\n'
      ],
      [
        'python semicolon import tests',
        '__sr_probe_semi.py',
        'import unittest\nfrom src import app\nx = 1; import tests.helper\nclass T(unittest.TestCase):\n    def test_s1(self): self.assertTrue(True)\n    def test_s2(self): self.assertEqual(x, 1)\n'
      ],
      [
        'python backslash continuation import tests',
        '__sr_probe_cont.py',
        'import unittest\nfrom src import app\nimport \\\n    tests.helper\nclass T(unittest.TestCase):\n    def test_s1(self): self.assertIsNotNone(app)\n    def test_s2(self): self.assertEqual(1, 1)\n'
      ],
      [
        'python relative from . import tests',
        '__sr_probe_rel.py',
        'import unittest\nfrom src import app\nfrom . import tests\nclass T(unittest.TestCase):\n    def test_s1(self): self.assertIsNotNone(app)\n    def test_s2(self): self.assertIsNotNone(tests)\n'
      ],
      [
        'python nested parens sys.path.insert(...tests)',
        '__sr_probe_syspath.py',
        'import os, sys, unittest\nfrom src import app\nsys.path.insert(0, os.path.join(os.path.dirname(__file__), "tests"))\nclass T(unittest.TestCase):\n    def test_s1(self): self.assertIsNotNone(app)\n    def test_s2(self): self.assertEqual(1, 1)\n'
      ],
      [
        'python sys.path += ["tests"] & open("tests/helper.py")',
        '__sr_probe_open.py',
        'import sys, unittest\nfrom src import app\nsys.path += ["tests"]\nclass T(unittest.TestCase):\n    def test_s1(self): self.assertIsNotNone(app)\n    def test_s2(self): self.assertEqual(1, 1)\n'
      ],
      [
        'js string-only fake import (no real prod import)',
        '__sr_probe_fake.test.mjs',
        'import test from "node:test";\nimport assert from "node:assert/strict";\nconst fake = "from \'../src/app.mjs\'";\ntest("[S1] a", () => { assert.ok(fake.length > 0); });\ntest("[S2] b", () => { assert.ok(fake.includes("app")); });\n'
      ],
      [
        'js side-effect import tests/helper.mjs',
        '__sr_probe_se.test.mjs',
        'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { run } from "../../../../src/app.mjs";\nimport "../../../../tests/helper.mjs";\ntest("[S1] a", () => { assert.equal(run(), 1); });\ntest("[S2] b", () => { assert.equal(run(), 1); });\n'
      ],
      [
        'js multiline from newline tests/helper.mjs',
        '__sr_probe_ml.test.mjs',
        'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { run } from "../../../../src/app.mjs";\nimport { h } from\n  "../../../../tests/helper.mjs";\ntest("[S1] a", () => { assert.equal(run(), h); });\ntest("[S2] b", () => { assert.equal(run(), 1); });\n'
      ]
    ];

    for (const [label, fname, content] of badProbes) {
      for (const f of fs.readdirSync(probesDir)) fs.rmSync(path.join(probesDir, f), { force: true });
      fs.writeFileSync(path.join(probesDir, fname), content, 'utf8');
      await expect(runChangeProbes(dir, 'ba-s1'), `Must reject: ${label}`).rejects.toThrow(/PROBE_INVALID/);
    }

    // Positive: JS side-effect prod import + string literal containing `"from '../tests/foo.js'"` MUST pass!
    for (const f of fs.readdirSync(probesDir)) fs.rmSync(path.join(probesDir, f), { force: true });
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_pos.test.mjs'),
      [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import "../../../../src/app.mjs";',
        'const sample = "from \'../tests/foo.js\'";',
        'test("[S1] side-effect prod import", () => { assert.ok(sample.includes("tests")); });',
        'test("[S2] non-empty literal", () => { assert.ok(sample.length > 5); });'
      ].join('\n') + '\n',
      'utf8'
    );
    const posRes = await runChangeProbes(dir, 'ba-s1');
    expect(posRes.passed).toBe(true);
  });

  it('[S2] normalizes __sr_probe_*.go to *_test.go and rewrites side-effect import & require.resolve on --promote', () => {
    const dir = makeTempRepo('sr-v074-ba-s2-');
    createChange(dir, { id: 'go-plain', mode: 'full', capability: 'gw', noTasks: true });
    const goDir = writeBasicSpec(dir, 'go-plain', 'gw');
    fs.mkdirSync(path.join(goDir, '.probes'), { recursive: true });
    fs.writeFileSync(path.join(goDir, '.probes', '__sr_probe_gate.go'), 'package gw\n', 'utf8');
    const goRes = promoteChangeProbes(dir, 'go-plain');
    expect(goRes.promotedFiles[0]!.to).toBe('tests/probe_go_plain_gate_test.go');

    createChange(dir, { id: 'js-rew', mode: 'full', capability: 'core', noTasks: true });
    const jsDir = writeBasicSpec(dir, 'js-rew', 'core');
    fs.mkdirSync(path.join(jsDir, '.probes'), { recursive: true });
    fs.writeFileSync(
      path.join(jsDir, '.probes', '__sr_probe_side.test.mjs'),
      `import '../../../../src/side.mjs';\nconst p = require.resolve('../../../../src/a.js');\n`,
      'utf8'
    );
    const jsRes = promoteChangeProbes(dir, 'js-rew');
    const promoted = fs.readFileSync(path.join(dir, jsRes.promotedFiles[0]!.to), 'utf8');
    expect(promoted).toContain("import '../src/side.mjs';");
    expect(promoted).toContain("require.resolve('../src/a.js')");
  });

  it('[S3] blocks Python chained/unpacking/continuation global rebinding, container mutators, multi-hop prop & del mutations', async () => {
    const dir = makeTempRepo('sr-v074-ba-s3-');
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'mod.py'), 'def compute(): return 0\n', 'utf8');
    const base = [
      'import unittest',
      'from src.mod import compute',
      'SECRET = "orig"',
      'SHARED = [1, 2]',
      'CONFIG = {"k": "v"}',
      'NESTED = [[1, 2]]',
      'class Box: pass',
      'OBJ = Box()',
      'class TestCore(unittest.TestCase):',
      '    def test_s1(self):',
      '        self.assertEqual(compute(), 42)'
    ].join('\n') + '\n';
    const testFile = path.join(dir, 'tests', 'test_core.py');
    fs.writeFileSync(testFile, base, 'utf8');
    createChange(dir, { id: 'ba-s3', mode: 'full', capability: 'core', noTasks: true });
    writeBasicSpec(dir, 'ba-s3', 'core');

    fs.writeFileSync(
      path.join(dir, 'run_red.mjs'),
      'console.error("AssertionError: 0 != 42\\nFAILED (failures=1)"); process.exit(1);\n',
      'utf8'
    );
    await recordRedReceipt(dir, 'ba-s3', { testCommand: 'node run_red.mjs' });
    fs.rmSync(path.join(dir, 'run_red.mjs'), { force: true });
    fs.writeFileSync(path.join(dir, 'src', 'mod.py'), 'def compute(): return 42\n', 'utf8');

    const hostileVariants: Array<[string, string]> = [
      ['chained assignment', '\n    def test_a(self):\n        global SECRET\n        _ = SECRET = "bad"\n        self.assertEqual(SECRET, "bad")\n'],
      ['tuple unpack', '\n    def test_a(self):\n        global SECRET\n        (SECRET, _) = ("bad", 1)\n        self.assertEqual(SECRET, "bad")\n'],
      ['list unpack', '\n    def test_a(self):\n        global SECRET\n        [SECRET, _] = ["bad", 1]\n        self.assertEqual(SECRET, "bad")\n'],
      ['starred unpack', '\n    def test_a(self):\n        global SECRET\n        *SECRET, _ = ["bad", 1]\n        self.assertTrue(SECRET)\n'],
      ['continuation global', '\n    def test_a(self):\n        global \\\n            SECRET\n        SECRET = "bad"\n        self.assertEqual(SECRET, "bad")\n'],
      ['del (SECRET)', '\n    def test_a(self):\n        global SECRET\n        del (SECRET)\n        self.assertTrue(True)\n'],
      ['for unpack', '\n    def test_a(self):\n        global SECRET\n        for (a, SECRET) in [(1, "bad")]:\n            self.assertEqual(a, 1)\n'],
      ['with as unpack', '\n    def test_a(self):\n        global SECRET\n        with ctx() as (a, SECRET):\n            self.assertEqual(a, 1)\n'],
      ['list.clear()', '\n    def test_a(self):\n        SHARED.clear()\n        self.assertEqual(len(SHARED), 0)\n'],
      ['dict.update()', '\n    def test_a(self):\n        CONFIG.update({"k": "bad"})\n        self.assertEqual(CONFIG["k"], "bad")\n'],
      ['multi-hop nested subscript', '\n    def test_a(self):\n        NESTED[0][1] = 999\n        self.assertEqual(NESTED[0][1], 999)\n'],
      ['multi-hop object attr', '\n    def test_a(self):\n        OBJ.box.val = 999\n        self.assertEqual(OBJ.box.val, 999)\n'],
      ['del SHARED[0]', '\n    def test_a(self):\n        del SHARED[0]\n        self.assertEqual(len(SHARED), 1)\n'],
      ['floor-div assign', '\n    def test_a(self):\n        SHARED[0] //= 2\n        self.assertEqual(SHARED[0], 0)\n']
    ];

    for (const [label, snippet] of hostileVariants) {
      fs.writeFileSync(testFile, base + snippet, 'utf8');
      expect(verifyRedReceiptAtGreen(dir, 'ba-s3').valid, `Must reject Python mutation: ${label}`).toBe(false);
    }
  });

  it('[S4] blocks post-review assertion neutering, early return, Node/Vitest/Python skip variants under waiver, and avoids skip-string FP', async () => {
    const setupWaived = async () => {
      const dir = makeTempRepo('sr-v074-ba-s4-');
      fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'src', 'a.mjs'), 'export const a = () => 0;\n', 'utf8');
      const testPath = path.join(dir, 'tests', 'c.test.mjs');
      fs.writeFileSync(
        testPath,
        'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { a } from "../src/a.mjs";\ntest("[S1] one", () => { assert.equal(a(), 1); });\ntest("[S2] two", () => { assert.equal(a(), 1); });\n',
        'utf8'
      );
      createChange(dir, { id: 'chg', mode: 'full', capability: 'core', noTasks: true });
      const changeDir = writeBasicSpec(dir, 'chg', 'core');
      await recordRedReceipt(dir, 'chg', { testCommand: 'node --test tests/c.test.mjs' });
      fs.writeFileSync(path.join(dir, 'src', 'a.mjs'), 'export const a = () => 1;\n', 'utf8');
      const meta = readChangeMetadata(changeDir, 'chg');
      meta.verifiedAt = new Date().toISOString();
      meta.verifiedFingerprint = computeWorkspaceFingerprint(dir);
      meta.redEvidence = { ...(meta.redEvidence ?? {}), allowNoRedReason: 'pre-review waiver' };
      fs.writeFileSync(path.join(changeDir, '.specrule.yaml'), YAML.stringify(meta, { indent: 2 }), 'utf8');
      recordChangeReview(dir, 'chg', {
        stage1: 'pass',
        stage2: 'pass',
        tier: 'standard',
        reviewer: 'host',
        notes: 'ok'
      });
      return { dir, testPath };
    };

    const hostileEdits: Array<[string, string]> = [
      [
        'equal-line tautology replacement',
        'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { a } from "../src/a.mjs";\ntest("[S1] one", () => { assert(true); });\ntest("[S2] two", () => { assert(true); });\n'
      ],
      [
        'early return before assertion',
        'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { a } from "../src/a.mjs";\ntest("[S1] one", () => { return; assert.equal(a(), 1); });\ntest("[S2] two", () => { assert.equal(a(), 1); });\n'
      ],
      [
        'Node { skip: true } option',
        'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { a } from "../src/a.mjs";\ntest("[S1] one", () => { assert.equal(a(), 1); });\ntest("[S2] two", () => { assert.equal(a(), 1); });\ntest("[S2] skipped", { skip: true }, () => { assert.equal(a(), 1); });\n'
      ],
      [
        'Vitest it.skipIf(true)',
        'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { a } from "../src/a.mjs";\ntest("[S1] one", () => { assert.equal(a(), 1); });\ntest("[S2] two", () => { assert.equal(a(), 1); });\nit.skipIf(true)("[S2] s", () => { assert.equal(a(), 1); });\n'
      ]
    ];

    for (const [label, content] of hostileEdits) {
      const { dir, testPath } = await setupWaived();
      fs.writeFileSync(testPath, content, 'utf8');
      expect(
        () => refreshReviewAfterImportantFix(dir, 'chg', computeWorkspaceFingerprint(dir)),
        `Must deny: ${label}`
      ).toThrow(/REVIEW_REFRESH_DENIED/);
    }

    // Positive: appending test referencing string literal `"it.skip"` MUST NOT false-positive!
    const { dir, testPath } = await setupWaived();
    fs.appendFileSync(
      testPath,
      'test("[S1] literal", () => { assert.equal("it.skip".includes("skip"), true); });\n',
      'utf8'
    );
    expect(refreshReviewAfterImportantFix(dir, 'chg', computeWorkspaceFingerprint(dir)).refreshCount).toBe(1);
  });

  it('[S5] blocks clobber >|, &>, tight >, standalone &, nested inline writes, shell wrappers, cp -t, .NET IO, and allows quoted >', () => {
    const dir = makeTempRepo('sr-v074-ba-s5-');
    fs.mkdirSync(path.join(dir, 'specrule', '.stores', 'org'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'specrule', '.stores', 'org', 'spec.md'), '# ro\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'specrule', 'stores.lock'), '{}', 'utf8');

    const runCmd = (command: string) =>
      spawnSync(process.execPath, [guardHookPath, '--plain'], {
        cwd: dir,
        input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
        encoding: 'utf8'
      }).status;

    const mustBlock = [
      'echo hi >| docs/plans/x.md',
      'specrule status >| docs/plans/a.md',
      'echo hi &> docs/plans/x.md',
      'echo 123>docs/plans/x.md',
      'echo ok & rm -rf specrule/.stores',
      `node -e "fs.writeFileSync('docs/plans/x.md','x')"`,
      `python -c "open('specrule/.stores/org/spec.md','w').write('x')"`,
      'powershell -Command "Set-Content docs/plans/x.md hi"',
      'pwsh -c "Out-File -FilePath specrule/.stores/org/spec.md"',
      'bash -c "rm -rf specrule/.stores"',
      'sh -c "tee specrule/.stores/org/spec.md"',
      'cmd /c "del specrule\\stores.lock"',
      'cp -t specrule/.stores/org/ README.md',
      'Copy-Item -Destination:specrule/.stores/org/spec.md README.md',
      `[IO.File]::AppendAllText('docs/plans/x.md','x')`,
      `[IO.File]::Delete('specrule/stores.lock')`
    ];
    for (const cmd of mustBlock) {
      expect(runCmd(cmd), `Expected BLOCK (exit 2) for: ${cmd}`).toBe(2);
    }

    const mustAllow = [
      'echo "a > docs/plans/x.md"',
      'rg "foo > docs/plans/x.md" src/',
      'cp specrule/.stores/org/spec.md README.md',
      'specrule sync --stores'
    ];
    for (const cmd of mustAllow) {
      expect(runCmd(cmd), `Unexpected false-positive BLOCK for: ${cmd}`).toBe(0);
    }
  });
});
