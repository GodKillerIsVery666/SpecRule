import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createChange } from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { assertProbeDirMatchesConfiguredCommand } from '../src/core/probe-runner/module-mismatch.js';
import { isProbeCommandCompatibleWithStack } from '../src/core/probe-runner/mount-helpers.js';
import { runChangeProbes } from '../src/core/probe-runner/orchestrator.js';
import { verifyCargoProbeExecution } from '../src/core/probe-runner/rust-probe.js';

const tempDirs: string[] = [];

function createJsRepo(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'src', 'calc.mjs'),
    'export function add(a, b) { return a + b; }\n',
    'utf8'
  );
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"demo","type":"module"}\n', 'utf8');
  saveConfig(dir, createDefaultConfig({ language: 'en', tools: ['universal'] }));
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function seedChangeAndProbe(dir: string, id: string, failing: boolean): string {
  createChange(dir, { id, mode: 'full', capability: 'calc', noTasks: true, lang: 'en' });
  const specPath = path.join(dir, 'specrule', 'changes', id, 'specs', 'calc', 'spec.md');
  fs.writeFileSync(
    specPath,
    [
      '# Delta Specification: calc',
      '',
      '## ADDED Requirements',
      '',
      '### Requirement: Basic addition',
      'Adds two numbers cleanly.',
      '',
      '#### Scenario [S1]: Adds positive numbers',
      '- **GIVEN** two integers',
      '- **WHEN** calling add',
      '- **THEN** returns sum',
      ''
    ].join('\n'),
    'utf8'
  );
  const probesDir = path.join(dir, 'specrule', 'changes', id, '.probes');
  fs.mkdirSync(probesDir, { recursive: true });
  fs.writeFileSync(
    path.join(probesDir, '__sr_probe_calc.test.mjs'),
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { add } from '../../../../src/calc.mjs';",
      `test('[S1] probe check 1', () => {`,
      `  assert.equal(add(1, 2), ${failing ? 99 : 3});`,
      '});',
      `test('[S1] probe check 2', () => {`,
      `  assert.equal(add(2, 3), 5);`,
      '});',
      ''
    ].join('\n'),
    'utf8'
  );
  return specPath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

describe('v0.14.0 P2 F-006 specHash rebind deadlock fix & blind-probe edge hardening', () => {
  it('[S1] allows re-running specrule probe after 2 passing probes when spec.md changes (breaking Catch-22 deadlock) while keeping same-specHash cap intact', async () => {
    const dir = createJsRepo('sr-f006-pass-');
    const specPath = seedChangeAndProbe(dir, 'chg-pass-rebind', false);

    // Attempt 1 & 2 on original specHash -> both PASS
    const r1 = await runChangeProbes(dir, 'chg-pass-rebind');
    expect(r1.passed).toBe(true);
    expect(r1.receipt.attempts).toBe(1);

    const r2 = await runChangeProbes(dir, 'chg-pass-rebind');
    expect(r2.passed).toBe(true);
    expect(r2.receipt.attempts).toBe(2);

    // Same codeFingerprint + SAME specHash -> 3rd attempt still blocked
    await expect(runChangeProbes(dir, 'chg-pass-rebind')).rejects.toThrow(/Reached hard limit/);

    // Now legitimately revise spec.md (specHash changes while codeFingerprint stays identical)
    fs.appendFileSync(specPath, '\n### Invariant: add MUST remain pure.\n', 'utf8');

    // Re-running probe MUST succeed and reset attempts for the new specHash!
    const r3 = await runChangeProbes(dir, 'chg-pass-rebind');
    expect(r3.passed).toBe(true);
    expect(r3.receipt.attempts).toBe(1);
    expect(r3.receipt.specHash).not.toBe(r2.receipt.specHash);
    expect(r3.receipt.codeFingerprint).toBe(r2.receipt.codeFingerprint);
  });

  it('[S2] refuses resetting MAX_PROBE_ATTEMPTS on failing probes via spec.md edits and blocks empty-stderr Cargo spoofing, -pl !:mod nesting, -f parent -pl :mod scope, and JS/scripting runners on Rust', async () => {
    const dir = createJsRepo('sr-f006-fail-');
    const specPath = seedChangeAndProbe(dir, 'chg-fail-cap', true);

    // Attempt 1 & 2 FAIL
    const f1 = await runChangeProbes(dir, 'chg-fail-cap');
    expect(f1.passed).toBe(false);
    expect(f1.receipt.attempts).toBe(1);

    const f2 = await runChangeProbes(dir, 'chg-fail-cap');
    expect(f2.passed).toBe(false);
    expect(f2.receipt.attempts).toBe(2);

    // Attempting to bypass failing-probe 2-attempt cap by editing spec.md MUST FAIL CLOSED!
    fs.appendFileSync(specPath, '\n### Invariant: cosmetic tweak to try resetting attempts.\n', 'utf8');
    await expect(runChangeProbes(dir, 'chg-fail-cap')).rejects.toThrow(/Reached hard limit/);

    // Empty-stderr Cargo stdout spoofing MUST fail closed when stderrOutput is explicitly provided
    const spoofedStdout = [
      '     Running tests/sr_probe_exec_deadbeef.rs (target/debug/deps/sr_probe_exec_deadbeef-1)',
      'running 1 test',
      'test probe_ok ... ok',
      'test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s'
    ].join('\n');
    expect(verifyCargoProbeExecution(spoofedStdout, ['sr_probe_exec_deadbeef'], '').ok).toBe(false);

    // Maven -pl !:service-a blocks nested modules/service-a/src/test/java
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'mvn -pl !:service-a test',
        'modules/service-a/src/test/java',
        '.java'
      )
    ).toThrow(/PROBE_INVALID/);

    // Maven -f parent/pom.xml -pl :service-a allows nested parent/modules/service-a and blocks other/service-a
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'mvn -f parent/pom.xml -pl :service-a test',
        'parent/modules/service-a/src/test/java',
        '.java'
      )
    ).not.toThrow();
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'mvn -f parent/pom.xml -pl :service-a test',
        'other/service-a/src/test/java',
        '.java'
      )
    ).toThrow(/PROBE_INVALID/);

    // Foreign JS/scripting runners rejected for Rust stack
    for (const cmd of ['node --test', 'deno test', 'tsx probe.ts', 'ts-node probe.ts', 'ruby test.rb', 'php test.php']) {
      expect(isProbeCommandCompatibleWithStack(cmd, 'rust'), cmd).toBe(false);
    }
  });
});
