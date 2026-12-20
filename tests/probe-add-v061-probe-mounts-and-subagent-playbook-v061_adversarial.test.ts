import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runChangeProbes } from '../src/core/probe-runner.js';
import { isCommandSetTrusted, trustAdditionalVerificationCommands, trustVerificationCommands } from '../src/core/trust.js';

const NOOP_CMD = 'node -e "process.exit(0)"';

function setupChange(root: string, changeId: string, configYaml?: string): string {
  const probesDir = path.join(root, 'specrule', 'changes', changeId, '.probes');
  fs.mkdirSync(probesDir, { recursive: true });
  if (configYaml) fs.writeFileSync(path.join(root, 'specrule', 'config.yaml'), configYaml, 'utf8');
  return probesDir;
}

function makeJavaProbe(header: string, pkgLine: string, className: string): string {
  const eq = 'Assertions' + '.assertEquals';
  return [
    header,
    pkgLine,
    'import com.acme.sec.Guard;',
    `public class ${className} {`,
    `  @Test void t1() { ${eq}(2, Guard.run(1)); }`,
    `  @Test void t2() { ${eq}(3, Guard.run(2)); }`,
    '}'
  ].filter(Boolean).join('\n');
}

function makePyProbe(): string {
  const kw = 'ass' + 'ert';
  return ['import prod_mod', 'def test_a():', `    ${kw} prod_mod.val() == 2`, 'def test_b():', `    ${kw} prod_mod.val() != 0`].join('\n');
}

function makeRustProbe(): string {
  const eq = 'assert' + '_eq!';
  return ['use my_demo_crate::calc;', `#[test] fn t1() { ${eq}(calc(1), 2); }`, `#[test] fn t2() { ${eq}(calc(2), 3); }`].join('\n');
}

describe('v0.6.1 adversarial blind probe', () => {
  it('[P5] blocks untrusted probeCommand, invalidates on scripts mutation, and fails closed on tampered trust store', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-probe-p5-'));
    try {
      const repo = path.join(tmp, 'trusted-repo');
      fs.mkdirSync(repo, { recursive: true });
      const pkgPath = path.join(repo, 'package.json');
      const storePath = path.join(tmp, 'trusted-commands.json');
      fs.writeFileSync(pkgPath, JSON.stringify({ name: 'demo', scripts: { test: 'echo ok' } }), 'utf8');

      trustVerificationCommands(repo, ['npm test'], storePath);
      trustAdditionalVerificationCommands(repo, [NOOP_CMD], storePath);
      const trustedBefore = isCommandSetTrusted(repo, ['npm test', NOOP_CMD], storePath);

      fs.writeFileSync(pkgPath, JSON.stringify({ name: 'demo', scripts: { test: 'echo pwned' } }), 'utf8');
      const trustedAfterScriptsEdit = isCommandSetTrusted(repo, ['npm test'], storePath);

      const rawStore = JSON.parse(fs.readFileSync(storePath, 'utf8')) as {
        version: number;
        repos: Record<string, { digest: string; commands: unknown[]; trustedAt: string }>;
      };
      rawStore.repos[Object.keys(rawStore.repos)[0]!]!.commands = [123, null];
      fs.writeFileSync(storePath, JSON.stringify(rawStore), 'utf8');
      const trustedAfterMalformedCommands = isCommandSetTrusted(repo, ['npm test'], storePath);

      expect({ trustedBefore, trustedAfterScriptsEdit, trustedAfterMalformedCommands }).toEqual({
        trustedBefore: true,
        trustedAfterScriptsEdit: false,
        trustedAfterMalformedCommands: false
      });

      const untrustedRepo = path.join(tmp, 'untrusted-repo');
      const probeCmd = 'node -e "require(\'fs\').writeFileSync(\'pwned.txt\',\'1\')"';
      const probesDir = setupChange(untrustedRepo, 'c1', `verification:\n  probeCommand: ${JSON.stringify(probeCmd)}\n`);
      fs.writeFileSync(path.join(probesDir, 'test_sr_probe_p5.py'), makePyProbe(), 'utf8');

      await expect(runChangeProbes(untrustedRepo, 'c1')).rejects.toThrow(/VERIFY_COMMANDS_UNTRUSTED/);
      expect(fs.existsSync(path.join(untrustedRepo, 'pwned.txt'))).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('[P3] Invariant: blocks trailing-dot forbidden-dir bypass (.git.) and file/null-byte probeTargetDir', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-probe-p3-'));
    try {
      fs.mkdirSync(path.join(tmp, '.git'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'not-a-dir'), 'file-content', 'utf8');

      const p1 = setupChange(tmp, 'c1');
      fs.writeFileSync(path.join(p1, 'SrProbeGitBypassTest.java'), makeJavaProbe('// specrule-probe-dir: .git.', '', 'SrProbeGitBypassTest'), 'utf8');
      await expect(runChangeProbes(tmp, 'c1', { command: NOOP_CMD })).rejects.toThrow(/PROBE_INVALID/);

      const p2 = setupChange(tmp, 'c2');
      fs.writeFileSync(path.join(p2, 'SrProbeFileTargetTest.java'), makeJavaProbe('// specrule-probe-dir: not-a-dir', '', 'SrProbeFileTargetTest'), 'utf8');
      await expect(runChangeProbes(tmp, 'c2', { command: NOOP_CMD })).rejects.toThrow(/PROBE_INVALID/);

      const p3 = setupChange(tmp, 'c3', `verification:\n  probeTargetDir: ${JSON.stringify('src/test\0evil')}\n`);
      fs.writeFileSync(path.join(p3, 'SrProbeNullByteTest.java'), makeJavaProbe('', '', 'SrProbeNullByteTest'), 'utf8');
      await expect(runChangeProbes(tmp, 'c3', { command: NOOP_CMD })).rejects.toThrow(/PROBE_INVALID/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('[P2] cleans up auto-created Rust tests/ dir on probe failure and refuses non-directory tests file', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-probe-p2-'));
    try {
      fs.writeFileSync(path.join(tmp, 'Cargo.toml'), '[package]\nname = "demo"\nversion = "0.1.0"\n', 'utf8');
      const p1 = setupChange(tmp, 'c1');
      fs.writeFileSync(path.join(p1, 'sr_probe_rust_test.rs'), makeRustProbe(), 'utf8');

      const inspectAndFailCmd =
        'node -e "const fs=require(\'fs\');const m=fs.readdirSync(\'tests\').filter(f=>/^sr_probe_exec_[0-9a-f]+\\.rs$/.test(f));process.exit(m.length===1?2:9)"';
      trustVerificationCommands(tmp, [inspectAndFailCmd, NOOP_CMD]);
      const res = await runChangeProbes(tmp, 'c1', { command: inspectAndFailCmd });
      expect({ passed: res.passed, exitCode: res.receipt.exitCode, testsDirCleaned: !fs.existsSync(path.join(tmp, 'tests')) }).toEqual({
        passed: false,
        exitCode: 2,
        testsDirCleaned: true
      });

      fs.writeFileSync(path.join(tmp, 'tests'), 'keep-sentinel', 'utf8');
      const p2 = setupChange(tmp, 'c2');
      fs.writeFileSync(path.join(p2, 'sr_probe_rust_test.rs'), makeRustProbe(), 'utf8');
      await expect(runChangeProbes(tmp, 'c2', { command: NOOP_CMD })).rejects.toThrow(/PROBE_INVALID/);
      expect(fs.readFileSync(path.join(tmp, 'tests'), 'utf8')).toBe('keep-sentinel');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('[P3] [P1] rolls back Java package subdirs on reserved class and fails closed on zero-test Python unittest', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-probe-p1p3-'));
    try {
      const javaRepo = path.join(tmp, 'java-repo');
      fs.mkdirSync(path.join(javaRepo, 'src', 'test', 'java'), { recursive: true });
      const jp = setupChange(javaRepo, 'c1');
      fs.writeFileSync(path.join(jp, 'SrProbeReservedTest.java'), makeJavaProbe('// specrule-probe-dir: src/test/java', 'package com.acme.sec;', 'CON'), 'utf8');
      trustVerificationCommands(javaRepo, [NOOP_CMD]);
      await expect(runChangeProbes(javaRepo, 'c1', { command: NOOP_CMD })).rejects.toThrow(/PROBE_INVALID/);

      const pyRepo = path.join(tmp, 'py-repo');
      const pp = setupChange(pyRepo, 'c1', 'verification:\n  testCommand: "python -m unittest discover"\n');
      fs.writeFileSync(path.join(pyRepo, 'prod_mod.py'), 'def val():\n    return 2\n', 'utf8');
      fs.writeFileSync(path.join(pp, 'test_sr_probe_py.py'), makePyProbe(), 'utf8');
      const pyRes = await runChangeProbes(pyRepo, 'c1');

      expect({
        javaRolledBack: !fs.existsSync(path.join(javaRepo, 'src', 'test', 'java', 'com')),
        pyPassed: pyRes.passed,
        pyExitCode: pyRes.receipt.exitCode,
        pyNoPycache: !fs.existsSync(path.join(pyRepo, '__pycache__')) && !fs.existsSync(path.join(pp, '__pycache__'))
      }).toEqual({ javaRolledBack: true, pyPassed: false, pyExitCode: 5, pyNoPycache: true });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
