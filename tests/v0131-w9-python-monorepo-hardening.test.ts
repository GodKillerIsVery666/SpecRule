import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createChange } from '../src/core/change-manager.js';
import { DEFAULT_CONFIG, saveConfig } from '../src/core/config.js';
import { buildStrictProbeActionGuidance } from '../src/core/probe-runner/probe-hint.js';
import { detectProbeRunnerCommand } from '../src/core/probe-runner/runner-detect.js';
import { recordRedReceipt, verifyRedReceiptAtGreen } from '../src/core/red-receipt.js';
import {
  diagnoseTrustedBaseRedSpecialization,
  parseTrustedBaseRedSpecialization
} from '../src/core/red-receipt/command-policy.js';
import { extractExplicitTestFilesFromCommand } from '../src/core/red-receipt/test-discovery.js';

const tmpDirs: string[] = [];

function makeTempPyRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
  saveConfig(dir, {
    ...DEFAULT_CONFIG,
    language: 'en',
    verification: {
      ...DEFAULT_CONFIG.verification,
      testCommand: 'python -m unittest discover -s services/recon-api/tests -p "test_*.py"'
    }
  });
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.13.1 Wave 9 — Python Monorepo Probe, Decorator Conservation & unittest discover', () => {
  it('[S1] emits valid Python package import hints, auto-injects safe PYTHONPATH roots, runs real probe without host PYTHONPATH, and blocks stdlib shadowing', () => {
    const repo = makeTempPyRepo('sr-w9-s1-');
    fs.mkdirSync(path.join(repo, 'services', 'recon-api', 'recon_api'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src', 'my_pkg'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'services', 'bad-shadow', 'evil_pkg'), { recursive: true });

    fs.writeFileSync(path.join(repo, 'services', 'recon-api', 'recon_api', '__init__.py'), '', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'services', 'recon-api', 'recon_api', 'journal.py'),
      'def record_total(x: int) -> int:\n    if x < 0:\n        raise ValueError("ERR_NEG")\n    return x * 2\n',
      'utf8'
    );
    fs.writeFileSync(path.join(repo, 'src', 'my_pkg', '__init__.py'), 'VALUE = 42\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'services', 'recon-api', 'bad-name.py'), 'X = 1\n', 'utf8');
    // Stdlib-shadowing package root (`json.py` at top level of services/bad-shadow/)
    fs.writeFileSync(path.join(repo, 'services', 'bad-shadow', 'json.py'), 'raise RuntimeError("SHADOW")\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'services', 'bad-shadow', 'evil_pkg', '__init__.py'), '', 'utf8');
    fs.writeFileSync(path.join(repo, 'services', 'bad-shadow', 'evil_pkg', 'mod.py'), 'OK = 1\n', 'utf8');

    createChange(repo, { id: 'py-mono', mode: 'full', capability: 'recon', noTasks: true });

    // 1. Hyphenated monorepo dir MUST emit valid `from recon_api.journal import ...` (NEVER `services.recon-api...`)
    const hint1 = buildStrictProbeActionGuidance({
      projectRoot: repo,
      changeId: 'py-mono',
      relBrief: 'specrule/changes/py-mono/.review-brief.md',
      productionFiles: ['services/recon-api/recon_api/journal.py'],
      finishRerunMd: '`specrule finish py-mono`'
    });
    expect(hint1.nextCmd).toContain('from recon_api.journal import ...');
    expect(hint1.nextCmd).not.toContain('recon-api');

    // 2. `__init__.py` MUST be stripped cleanly (`from my_pkg import ...`)
    const hint2 = buildStrictProbeActionGuidance({
      projectRoot: repo,
      changeId: 'py-mono',
      relBrief: 'specrule/changes/py-mono/.review-brief.md',
      productionFiles: ['src/my_pkg/__init__.py'],
      finishRerunMd: '`specrule finish py-mono`'
    });
    expect(hint2.nextCmd).toContain('from my_pkg import ...');
    expect(hint2.nextCmd).not.toContain('__init__');

    // 3. Invalid Python identifier filename without __init__.py MUST NOT emit broken `from ... import` syntax
    const hint3 = buildStrictProbeActionGuidance({
      projectRoot: repo,
      changeId: 'py-mono',
      relBrief: 'specrule/changes/py-mono/.review-brief.md',
      productionFiles: ['services/recon-api/bad-name.py'],
      finishRerunMd: '`specrule finish py-mono`'
    });
    expect(hint3.nextCmd).not.toContain('from services.recon-api');
    expect(hint3.nextCmd).not.toContain('from bad-name');

    // 4. Native Python probe importing `recon_api.journal` + `evil_pkg.mod`:
    //    `services/recon-api` MUST be injected in PYTHONPATH while `services/bad-shadow` (has `json.py`) MUST be blocked!
    const probeDir = path.join(repo, 'specrule', 'changes', 'py-mono', '.probes');
    fs.mkdirSync(probeDir, { recursive: true });
    const probeRel = 'specrule/changes/py-mono/.probes/__sr_probe_adversarial.py';
    fs.writeFileSync(
      path.join(repo, ...probeRel.split('/')),
      [
        'import unittest',
        'from recon_api.journal import record_total',
        '',
        'class TestProbe(unittest.TestCase):',
        '    def test_s1_doubles_positive(self):',
        '        self.assertEqual(record_total(5), 10)',
        '    def test_s2_rejects_negative(self):',
        '        with self.assertRaises(ValueError):',
        '            record_total(-1)',
        ''
      ].join('\n'),
      'utf8'
    );

    const prevPyPath = process.env.PYTHONPATH;
    delete process.env.PYTHONPATH;
    try {
      const plan = detectProbeRunnerCommand(repo, 'py-mono', [probeRel], {
        ...DEFAULT_CONFIG,
        verification: { ...DEFAULT_CONFIG.verification, testCommand: 'python -m unittest discover' }
      });
      const injectedPaths = String(plan.env?.PYTHONPATH ?? '').split(path.delimiter);
      const expectedRoot = fs.realpathSync.native(path.join(repo, 'services', 'recon-api'));
      expect(
        injectedPaths.some((p) => p.toLowerCase() === expectedRoot.toLowerCase()),
        `Expected ${expectedRoot} in PYTHONPATH=${plan.env?.PYTHONPATH}`
      ).toBe(true);
      expect(plan.argv).toBeDefined();
      const execRes = spawnSync(plan.argv!.bin, plan.argv!.args, {
        cwd: repo,
        encoding: 'utf8',
        env: { ...process.env, ...plan.env }
      });
      expect(execRes.status, `${execRes.stdout}\n${execRes.stderr}`).toBe(0);

      // Negative: stdlib-shadowing dir `services/bad-shadow` (containing `json.py`) MUST NEVER be injected!
      const shadowProbeRel = 'specrule/changes/py-mono/.probes/__sr_probe_shadow.py';
      fs.writeFileSync(
        path.join(repo, ...shadowProbeRel.split('/')),
        'import unittest\nfrom evil_pkg.mod import OK\nclass T(unittest.TestCase):\n    def test_s1(self): self.assertEqual(OK, 1)\n',
        'utf8'
      );
      const shadowPlan = detectProbeRunnerCommand(repo, 'py-mono', [shadowProbeRel], {
        ...DEFAULT_CONFIG,
        verification: { ...DEFAULT_CONFIG.verification, testCommand: 'python -m unittest discover' }
      });
      const shadowPaths = String(shadowPlan.env?.PYTHONPATH ?? '').split(path.delimiter);
      const badRoot = fs.realpathSync.native(path.join(repo, 'services', 'bad-shadow'));
      expect(shadowPaths.some((p) => p.toLowerCase() === badRoot.toLowerCase())).toBe(false);
    } finally {
      if (prevPyPath !== undefined) process.env.PYTHONPATH = prevPyPath;
    }
  });

  it('[S2] preserves RED conservation when GREEN appends @patch/@parametrize Python tests while blocking skip/eval/builtins/lambda and RED-block decorator edits', async () => {
    const repo = makeTempPyRepo('sr-w9-s2-');
    fs.mkdirSync(path.join(repo, 'services', 'recon-api', 'recon_api'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'services', 'recon-api', 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'services', 'recon-api', 'recon_api', '__init__.py'), '', 'utf8');
    fs.writeFileSync(path.join(repo, 'services', 'recon-api', 'tests', '__init__.py'), '', 'utf8');
    const prodFile = path.join(repo, 'services', 'recon-api', 'recon_api', 'cutoff.py');
    fs.writeFileSync(
      prodFile,
      'import time\n\ndef is_settled(cutoff: int) -> bool:\n    return False\n',
      'utf8'
    );

    const testFile = path.join(repo, 'services', 'recon-api', 'tests', 'test_cutoff.py');
    const redTestContent = [
      'from __future__ import annotations',
      'import unittest',
      'from unittest.mock import patch',
      'import unittest.mock',
      'from recon_api.cutoff import is_settled',
      '',
      'class TestCutoff(unittest.TestCase):',
      '    # [S1] settled after cutoff',
      '    def test_s1_settled(self):',
      '        with patch("recon_api.cutoff.time.time", return_value=200):',
      '            self.assertTrue(is_settled(100))',
      ''
    ].join('\n');
    fs.writeFileSync(testFile, redTestContent, 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    createChange(repo, { id: 'py-dec', mode: 'full', capability: 'recon', noTasks: true });
    const prevPy = process.env.PYTHONPATH;
    process.env.PYTHONPATH = path.join(repo, 'services', 'recon-api');
    try {
      await recordRedReceipt(repo, 'py-dec', {
        testCommand: 'python -m unittest services/recon-api/tests/test_cutoff.py'
      });
    } finally {
      if (prevPy === undefined) delete process.env.PYTHONPATH;
      else process.env.PYTHONPATH = prevPy;
    }

    // Implement production code
    fs.writeFileSync(
      prodFile,
      'import time\n\ndef is_settled(cutoff: int) -> bool:\n    return int(time.time()) >= cutoff\n',
      'utf8'
    );

    // 1. Legitimate single-line @patch + multiline @unittest.mock.patch on NEW GREEN test MUST PASS
    const greenWithPatch = [
      redTestContent,
      '    # [S2] boundary with single-line @patch',
      '    @patch("recon_api.cutoff.time.time", return_value=100)',
      '    def test_s2_equal_boundary(self, _mock_time):',
      '        self.assertTrue(is_settled(100))',
      '',
      '    # [S2] pending with multiline @unittest.mock.patch',
      '    @unittest.mock.patch(',
      '        "recon_api.cutoff.time.time",',
      '        return_value=50,',
      '    )',
      '    def test_s2_pending_multiline(self, _mock_time):',
      '        self.assertFalse(is_settled(100))',
      ''
    ].join('\n');
    fs.writeFileSync(testFile, greenWithPatch, 'utf8');
    const okRes = verifyRedReceiptAtGreen(repo, 'py-dec');
    expect(okRes.valid, okRes.reason).toBe(true);

    // 2. Negative: adding @patch to an EXISTING RED block MUST FAIL
    fs.writeFileSync(
      testFile,
      redTestContent.replace(
        '    def test_s1_settled(self):',
        '    @patch("recon_api.cutoff.time.time", return_value=200)\n    def test_s1_settled(self):'
      ),
      'utf8'
    );
    expect(verifyRedReceiptAtGreen(repo, 'py-dec').valid).toBe(false);

    // 3. Negative: dangerous decorators on NEW tests MUST ALL FAIL (skip, builtins.eval, eval arg, lambda, sys.exit)
    const badDecorators = [
      '    @unittest.skip("skip new")\n    def test_s2_bad(self):\n        self.assertTrue(True)\n',
      '    @patch("builtins.eval", return_value=1)\n    def test_s2_bad(self, _m):\n        self.assertTrue(True)\n',
      '    @patch("recon_api.cutoff.time.time", new=eval("1"))\n    def test_s2_bad(self, _m):\n        self.assertTrue(True)\n',
      '    @patch("recon_api.cutoff.time.time", new=lambda: 999)\n    def test_s2_bad(self, _m):\n        self.assertTrue(True)\n',
      '    @patch("sys.exit", return_value=0)\n    def test_s2_bad(self, _m):\n        self.assertTrue(True)\n'
    ];
    for (const bad of badDecorators) {
      fs.writeFileSync(testFile, `${redTestContent}\n${bad}`, 'utf8');
      const badRes = verifyRedReceiptAtGreen(repo, 'py-dec');
      expect(badRes.valid, `Should reject decorator:\n${bad}`).toBe(false);
    }
  });

  it('[S3] specializes safe python -m unittest discover -s/-t/-p commands, aligns test discovery, and rejects unsafe/empty/non-ancestor variants', () => {
    const repo = makeTempPyRepo('sr-w9-s3-');
    fs.mkdirSync(path.join(repo, 'services', 'recon-api', 'tests'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'services', 'empty-dir'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'other-top'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'services', 'recon-api', 'tests', '__init__.py'), '', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'services', 'recon-api', 'tests', 'test_alpha.py'),
      'import unittest\nclass T(unittest.TestCase):\n    def test_s1(self): self.assertEqual(1, 1)\n',
      'utf8'
    );

    const baseCmd = 'python -m unittest discover -s services/recon-api/tests -p "test_*.py"';

    // 1. Valid `discover -s ... -t ... -p "test_*.py" -v` specializes cleanly & aligns explicit test discovery
    const validCmd = 'python -m unittest discover -s services/recon-api/tests -t services/recon-api -p "test_*.py" -v';
    const specRes = parseTrustedBaseRedSpecialization(repo, validCmd, baseCmd);
    expect(specRes).not.toBeNull();
    expect(specRes!.args).toContain('discover');
    expect(specRes!.args).toContain('services/recon-api/tests');
    const discovered = extractExplicitTestFilesFromCommand(repo, validCmd);
    expect(discovered).toEqual(['services/recon-api/tests/test_alpha.py']);

    // 2. Negative security boundary checks
    const rejectedCmds = [
      'python -m unittest discover -s ../outside -p "test_*.py"',
      'python -m unittest discover -s services/recon-api/tests -t other-top -p "test_*.py"',
      'python -m unittest discover -s services/recon-api/tests -p "*.py"',
      'python -m unittest discover -s services/recon-api/tests -p "test_*_*.py"',
      'python -m unittest discover -s services/recon-api/tests -p "test_*.py" -k alpha',
      'python -m unittest discover -s services/empty-dir -p "test_*.py"',
      'python -m unittest discover services/recon-api/tests/test_alpha.py',
      'python -m unittest services/recon-api/tests/test_alpha.py discover'
    ];
    for (const badCmd of rejectedCmds) {
      const diag = diagnoseTrustedBaseRedSpecialization(repo, badCmd, baseCmd);
      expect(diag.matched, `Should reject: ${badCmd}`).toBe(false);
    }
  });

  it('[S1] [S2] [S3] red-team: blocks decorator call/concat/escape/import bypasses, allows return_value="open", blocks sitecustomize/.pyd/cwd shadowing, enforces discover monotonic narrowing & --flag=val', async () => {
    // 1. W9-01 red-team: startup hook `sitecustomize.py` & compiled `.pyd` & root `json.py` blocked + `PYTHONSAFEPATH=1` set
    const repo1 = makeTempPyRepo('sr-w9-rt1-');
    fs.mkdirSync(path.join(repo1, 'services', 'hook-svc', 'hook_pkg'), { recursive: true });
    fs.writeFileSync(path.join(repo1, 'services', 'hook-svc', 'sitecustomize.py'), 'raise SystemExit(99)\n', 'utf8');
    fs.writeFileSync(path.join(repo1, 'services', 'hook-svc', 'hook_pkg', '__init__.py'), '', 'utf8');
    fs.writeFileSync(path.join(repo1, 'services', 'hook-svc', 'hook_pkg', 'mod.py'), 'X = 1\n', 'utf8');
    fs.mkdirSync(path.join(repo1, 'services', 'pyd-svc', 'pyd_pkg'), { recursive: true });
    fs.writeFileSync(path.join(repo1, 'services', 'pyd-svc', 'json.cp314-win_amd64.pyd'), 'fake', 'utf8');
    fs.writeFileSync(path.join(repo1, 'services', 'pyd-svc', 'pyd_pkg', '__init__.py'), '', 'utf8');
    fs.writeFileSync(path.join(repo1, 'services', 'pyd-svc', 'pyd_pkg', 'mod.py'), 'X = 1\n', 'utf8');
    fs.writeFileSync(path.join(repo1, 'json.py'), 'raise RuntimeError("ROOT_SHADOW")\n', 'utf8');
    createChange(repo1, { id: 'rt-py', mode: 'full', capability: 'recon', noTasks: true });
    const pDir = path.join(repo1, 'specrule', 'changes', 'rt-py', '.probes');
    fs.mkdirSync(pDir, { recursive: true });
    const pRel = 'specrule/changes/rt-py/.probes/__sr_probe_rt.py';
    fs.writeFileSync(
      path.join(repo1, ...pRel.split('/')),
      '"""from fake_pkg import nothing"""\nimport unittest\nfrom hook_pkg.mod import X\nfrom pyd_pkg.mod import X as Y\nclass T(unittest.TestCase):\n    def test_s1(self): self.assertEqual(X, Y)\n',
      'utf8'
    );
    const plan = detectProbeRunnerCommand(repo1, 'rt-py', [pRel], {
      ...DEFAULT_CONFIG,
      verification: { ...DEFAULT_CONFIG.verification, testCommand: 'python -m unittest discover' }
    });
    expect(plan.env?.PYTHONSAFEPATH).toBe('1');
    expect(plan.env?.SR_STRIP_CWD_SYSPATH).toBe('1');
    const injected = String(plan.env?.PYTHONPATH ?? '').toLowerCase();
    expect(injected).not.toContain('hook-svc');
    expect(injected).not.toContain('pyd-svc');
    // `resolvePythonImportSpec` refuses unsafe root consistently with runtime
    const badHint = buildStrictProbeActionGuidance({
      projectRoot: repo1,
      changeId: 'rt-py',
      relBrief: 'specrule/changes/rt-py/.review-brief.md',
      productionFiles: ['services/hook-svc/hook_pkg/mod.py'],
      finishRerunMd: '`specrule finish rt-py`'
    });
    expect(badHint.nextCmd).not.toContain('from hook_pkg.mod import');

    // 2. W9-02 red-team: allows legitimate `return_value="open"` & `# do not skip`, blocks calls/concat/escapes/walrus/dangerous imports
    const repo2 = makeTempPyRepo('sr-w9-rt2-');
    fs.mkdirSync(path.join(repo2, 'recon_api'), { recursive: true });
    fs.mkdirSync(path.join(repo2, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo2, 'recon_api', '__init__.py'), '', 'utf8');
    fs.writeFileSync(path.join(repo2, 'tests', '__init__.py'), '', 'utf8');
    const prod2 = path.join(repo2, 'recon_api', 'status.py');
    fs.writeFileSync(prod2, 'def get_state() -> str:\n    return "closed"\n', 'utf8');
    const test2 = path.join(repo2, 'tests', 'test_status.py');
    const red2 = [
      'import unittest',
      'from unittest.mock import patch',
      'from recon_api.status import get_state',
      '',
      'class TestStatus(unittest.TestCase):',
      '    def test_s1_open(self):',
      '        self.assertEqual(get_state(), "open")',
      ''
    ].join('\n');
    fs.writeFileSync(test2, red2, 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: repo2, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo2, stdio: 'ignore' });
    createChange(repo2, { id: 'rt-dec', mode: 'full', capability: 'recon', noTasks: true });
    await recordRedReceipt(repo2, 'rt-dec', {
      testCommand: 'python -m unittest tests/test_status.py'
    });
    fs.writeFileSync(prod2, 'def get_state() -> str:\n    return "open"\n', 'utf8');

    // 2a. Legitimate `return_value="open"` and comment `# do not skip` MUST PASS
    fs.writeFileSync(
      test2,
      [
        red2,
        '    @patch("recon_api.status.get_state", return_value="open")  # do not skip',
        '    def test_s2_literal_open(self, _m):',
        '        self.assertEqual(get_state(), "open")',
        ''
      ].join('\n'),
      'utf8'
    );
    const legRes = verifyRedReceiptAtGreen(repo2, 'rt-dec');
    expect(legRes.valid, legRes.reason).toBe(true);

    // 2b. All red-team bypass payloads MUST FAIL
    const exploits = [
      'from inspect import currentframe as cf\nfrom operator import setitem as put_item\n' +
        red2 +
        '\n    @patch("recon_api.status.get_state", new=put_item(cf().f_globals, "get_state", bool))\n    def test_s2_exploit(self):\n        self.assertTrue(True)\n',
      red2 + '\n    @patch("\\x62uiltins.\\x65val", return_value=1)\n    def test_s2_exploit(self, _m):\n        self.assertTrue(True)\n',
      red2 + '\n    @patch("sy" + "s.ex" + "it", return_value=0)\n    def test_s2_exploit(self, _m):\n        self.assertTrue(True)\n',
      red2 + '\n    @patch("o" "s.system", return_value=0)\n    def test_s2_exploit(self, _m):\n        self.assertTrue(True)\n',
      red2 + '\n    @patch("recon_api.status.get_state", new=(POISON := 1))\n    def test_s2_exploit(self, _m):\n        self.assertTrue(True)\n',
      red2 + '\n    @patch("recon_api.status.get_state", new=SHARED.clear())\n    def test_s2_exploit(self, _m):\n        self.assertTrue(True)\n'
    ];
    for (const payload of exploits) {
      fs.writeFileSync(test2, payload, 'utf8');
      expect(verifyRedReceiptAtGreen(repo2, 'rt-dec').valid, `Exploit must fail:\n${payload}`).toBe(false);
    }

    // 3. W9-03 red-team: `--flag=val` works; widening from non-discover or narrower `-s` MUST FAIL; hyphen pattern MUST FAIL
    const repo3 = makeTempPyRepo('sr-w9-rt3-');
    fs.mkdirSync(path.join(repo3, 'services', 'svc-a', 'tests'), { recursive: true });
    fs.mkdirSync(path.join(repo3, 'services', 'svc-b', 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo3, 'services', 'svc-a', 'tests', 'test_a.py'), 'import unittest\n', 'utf8');
    fs.writeFileSync(path.join(repo3, 'services', 'svc-b', 'tests', 'test_b.py'), 'import unittest\n', 'utf8');
    const narrowBase = 'python -m unittest discover -s services/svc-a/tests -p "test_*.py"';
    const eqValid = 'python -m unittest discover --start-directory=services/svc-a/tests --top-level-directory=services/svc-a --pattern=test_*.py';
    expect(parseTrustedBaseRedSpecialization(repo3, eqValid, narrowBase)).not.toBeNull();
    // Widening to sibling service or root MUST FAIL
    expect(
      diagnoseTrustedBaseRedSpecialization(repo3, 'python -m unittest discover -s services/svc-b/tests -p "test_*.py"', narrowBase).matched
    ).toBe(false);
    expect(
      diagnoseTrustedBaseRedSpecialization(repo3, 'python -m unittest discover', narrowBase).matched
    ).toBe(false);
    // Widening from non-discover base to discover MUST FAIL
    expect(
      diagnoseTrustedBaseRedSpecialization(repo3, 'python -m unittest discover -s services/svc-a/tests', 'python -m unittest services/svc-a/tests/test_a.py').matched
    ).toBe(false);
    // Hyphenated pattern (not valid Python module name) MUST FAIL
    expect(
      diagnoseTrustedBaseRedSpecialization(repo3, 'python -m unittest discover -s services/svc-a/tests -p "test-a.py"', narrowBase).matched
    ).toBe(false);
  });
});
