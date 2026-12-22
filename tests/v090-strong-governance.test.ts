import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runFinishCommand } from '../src/commands/finish.js';
import { createChange } from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import {
  diagnoseTrustedBaseRedSpecialization,
  parseSafeTargetedRedCommand,
  recordRedReceipt
} from '../src/core/red-receipt.js';
import { checkForbidGuardrails } from '../src/core/spec-index.js';
import { trustVerificationCommands } from '../src/core/trust.js';
import { fastCommitAll, fastInitGit } from './helpers/fast-git.js';

const tmpDirs: string[] = [];
const cliBin = path.resolve(process.cwd(), 'bin', 'specrule.js');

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

afterEach(() => {
  while (tmpDirs.length > 0) {
    try {
      fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore transient Windows handle
    }
  }
});

describe('v0.9.0 strong governance & low-friction upgrades', () => {
  it('[S1] authorizes node --test, jest, python -m unittest, and bare in-repo test file RED specialization while blocking injections & escapes', () => {
    const dir = mkTmp('sr-v090-s1-red-');
    fastInitGit(dir);
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'pkg'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'node_modules', 'jest', 'bin'), { recursive: true });

    fs.writeFileSync(path.join(dir, 'src', 'app.mjs'), 'export const add = (a, b) => a + b;\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'tests', 'app.test.mjs'),
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/app.mjs';\ntest('[S1] fails', () => { assert.strictEqual(add(1, 1), 3); });\n",
      'utf8'
    );
    fs.writeFileSync(path.join(dir, 'tests', 'app.test.js'), "test('[S1] x', () => { expect(1).toBe(2); });\n", 'utf8');
    fs.writeFileSync(path.join(dir, 'tests', 'test_backoff.py'), 'import unittest\nclass T(unittest.TestCase):\n  def test_s1(self): self.assertEqual(1, 2)\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'tests', 'audit_tests.rs'), '#[test]\nfn s1() { assert_eq!(1, 2); }\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'pkg', 'auth_test.go'), 'package pkg\nimport "testing"\nfunc TestS1(t *testing.T) { t.Fail() }\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'node_modules', 'jest', 'package.json'),
      JSON.stringify({ name: 'jest', bin: { jest: 'bin/jest.js' } }),
      'utf8'
    );
    fs.writeFileSync(path.join(dir, 'node_modules', 'jest', 'bin', 'jest.js'), '// jest stub\n', 'utf8');
    fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
    saveConfig(
      dir,
      createDefaultConfig({
        language: 'en',
        defaultMode: 'full',
        tools: ['claude'],
        verification: { testCommand: 'node --test' }
      })
    );
    trustVerificationCommands(dir, ['node --test']);
    fastCommitAll(dir, 'init');

    // 1. Space-separated `--test-name-pattern` on node --test
    const nodeSpaced = parseSafeTargetedRedCommand(dir, 'node --test --test-name-pattern "[S1]" tests/app.test.mjs');
    expect(nodeSpaced).not.toBeNull();
    expect(nodeSpaced?.exe).toBe(process.execPath);

    // 2. Trusted-base `node --test` + bare file path `tests/app.test.mjs`
    const nodeBare = diagnoseTrustedBaseRedSpecialization(dir, 'tests/app.test.mjs', 'node --test');
    expect(nodeBare.matched).toBe(true);
    expect(nodeBare.driverId).toBe('js');
    expect(nodeBare.result?.exe).toBe(process.execPath);
    expect(nodeBare.result?.args).toEqual(['--test', 'tests/app.test.mjs']);

    // 3. Trusted-base `npx jest` explicit + bare file path
    const jestExplicit = diagnoseTrustedBaseRedSpecialization(dir, 'npx jest tests/app.test.js -t S1', 'npx jest');
    expect(jestExplicit.matched).toBe(true);
    expect(jestExplicit.driverId).toBe('js');
    const jestBare = diagnoseTrustedBaseRedSpecialization(dir, 'tests/app.test.js', 'npx jest');
    expect(jestBare.matched).toBe(true);

    // 4. Trusted-base `python -B -m unittest discover ...` explicit (`-k`) + bare file path
    const pyDiscoverBase = 'python -B -m unittest discover -s tests -p "test_*.py"';
    const pyExplicit = diagnoseTrustedBaseRedSpecialization(
      dir,
      'python -B -m unittest tests/test_backoff.py -k test_s1',
      pyDiscoverBase
    );
    expect(pyExplicit.matched).toBe(true);
    expect(pyExplicit.driverId).toBe('python');
    const pyBare = diagnoseTrustedBaseRedSpecialization(dir, 'tests/test_backoff.py', pyDiscoverBase);
    expect(pyBare.matched).toBe(true);
    expect(pyBare.driverId).toBe('python');

    const stubBin = mkTmp('sr-v090-stub-bin-');
    const exeSuffix = process.platform === 'win32' ? '.exe' : '';
    for (const tool of ['go', 'cargo']) {
      const p = path.join(stubBin, `${tool}${exeSuffix}`);
      fs.writeFileSync(p, '#!/bin/sh\nexit 0\n', 'utf8');
      if (process.platform !== 'win32') fs.chmodSync(p, 0o755);
    }
    const prevPath = process.env.PATH ?? '';
    process.env.PATH = `${stubBin}${path.delimiter}${prevPath}`;
    try {
      // 5. Bare file path under `cargo test` & `go test ./...`
      const cargoBare = diagnoseTrustedBaseRedSpecialization(dir, 'tests/audit_tests.rs', 'cargo test');
      expect(cargoBare.matched).toBe(true);
      expect(cargoBare.driverId).toBe('rust');
      expect(cargoBare.result?.args).toEqual(['test', '--test', 'audit_tests']);

      const goBare = diagnoseTrustedBaseRedSpecialization(dir, 'pkg/auth_test.go', 'go test ./...');
      expect(goBare.matched).toBe(true);
      expect(goBare.driverId).toBe('go');
    } finally {
      process.env.PATH = prevPath;
    }

    // 6. Negative security guards: injections, disallowed flags, non-test prod file, shell metachars
    expect(diagnoseTrustedBaseRedSpecialization(dir, 'node --test -e "process.exit(1)" tests/app.test.mjs', 'node --test').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(dir, 'node --test --import ./evil.mjs tests/app.test.mjs', 'node --test').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(dir, 'npx jest --config evil.js tests/app.test.js', 'npx jest').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(dir, 'python -B -c "import os" tests/test_backoff.py', pyDiscoverBase).matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(dir, 'src/app.mjs', 'node --test').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(dir, 'tests/app.test.mjs; echo pwn', 'node --test').matched).toBe(false);

    // 7. Live CLI end-to-end: `specrule verify <id> --red --test tests/app.test.mjs` works WITHOUT `--trust`
    const created = createChange(dir, { id: 'bare-red-e2e', mode: 'full', capability: 'app', noTasks: true, lang: 'en' });
    fs.writeFileSync(path.join(created.changeDir, 'proposal.md'), '# Proposal: bare-red-e2e\n\nFix add.\n', 'utf8');
    fs.writeFileSync(
      path.join(created.changeDir, 'specs', 'app', 'spec.md'),
      '# Delta Spec: app\n## ADDED Requirements\n### Requirement: Add\n#### Scenario [S1]: sum\n- **WHEN** add\n- **THEN** exact\n### Invariant: deterministic\n',
      'utf8'
    );
    const cliRed = spawnSync(
      process.execPath,
      [cliBin, 'verify', 'bare-red-e2e', '--red', '--test', 'tests/app.test.mjs'],
      { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } }
    );
    expect(cliRed.status, `stderr=${cliRed.stderr}\nstdout=${cliRed.stdout}`).toBe(0);
    expect(fs.existsSync(path.join(created.changeDir, '.red-receipt.json'))).toBe(true);
  });

  it('[S2] emits one-shot actionable STRICT blind probe guidance with exact .probes/ path, relative prod import, [Sn] tags, and tests/ ban', async () => {
    const dir = mkTmp('sr-v090-s2-probe-hint-');
    fastInitGit(dir);
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'specs'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'auth', 'file-guard.mjs'),
      'export function authorizeFileAccess() { return false; }\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'file-guard.test.mjs'),
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { authorizeFileAccess } from '../src/auth/file-guard.mjs';\ntest('[S1] allows', () => { assert.strictEqual(authorizeFileAccess('a'), true); });\ntest('[S2] blocks', () => { assert.strictEqual(authorizeFileAccess('../x'), false); });\n",
      'utf8'
    );
    const testCmd = `"${process.execPath}" --test tests/file-guard.test.mjs`;
    saveConfig(
      dir,
      createDefaultConfig({
        language: 'en',
        defaultMode: 'full',
        tools: ['claude'],
        verification: { testCommand: testCmd }
      })
    );
    trustVerificationCommands(dir, [testCmd]);
    fastCommitAll(dir, 'init');

    const created = createChange(dir, { id: 'auth-hint', mode: 'full', capability: 'auth', noTasks: true, lang: 'en' });
    fs.writeFileSync(path.join(created.changeDir, 'proposal.md'), '# Proposal: auth-hint\n\nHarden auth guard.\n', 'utf8');
    fs.writeFileSync(
      path.join(created.changeDir, 'specs', 'auth', 'spec.md'),
      [
        '# Delta Spec: auth',
        '## ADDED Requirements',
        '### Requirement: File guard',
        '#### Scenario [S1]: valid tenant read',
        '- **WHEN** in tenant dir',
        '- **THEN** allowed',
        '#### Scenario [S2]: reject sibling escape',
        '- **WHEN** traversal',
        '- **THEN** rejected',
        '### Invariant: Enforce directory boundary'
      ].join('\n') + '\n',
      'utf8'
    );
    await recordRedReceipt(dir, 'auth-hint', { testCommand: testCmd });
    fs.writeFileSync(
      path.join(dir, 'src', 'auth', 'file-guard.mjs'),
      "export function authorizeFileAccess(p) { return !String(p).includes('..'); }\n",
      'utf8'
    );

    const res = await captureJson<{ finished?: boolean; strictProbeRequired?: boolean; next?: string }>(() =>
      runFinishCommand('auth-hint', { cwd: dir, json: true })
    );
    expect(res.exitCode).toBe(2);
    expect(res.json.finished).toBe(false);
    expect(res.json.strictProbeRequired).toBe(true);
    const next = String(res.json.next ?? '');
    expect(next).toContain('specrule/changes/auth-hint/.probes/__sr_probe_adversarial.test.mjs');
    expect(next).toContain('../../../../src/auth/file-guard.mjs');
    expect(next).toContain('[S1]');
    expect(next).toContain('[S2]');
    expect(next).toMatch(/NEVER import .*tests\//i);
  });

  it('[S3] enforces scoped specrule-forbid [in <glob>] and positive specrule-require in <glob> with comment-spoof, tamper, and invalid-scope defenses', () => {
    const dir = mkTmp('sr-v090-s3-guardrails-');
    fastInitGit(dir);
    fs.mkdirSync(path.join(dir, 'src', 'rules'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src', 'users'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src', 'other'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'security'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'compliance'), { recursive: true });
    saveConfig(dir, createDefaultConfig({ language: 'en', defaultMode: 'full', tools: ['claude'] }));

    const secSpecPath = path.join(dir, 'specrule', 'specs', 'security', 'spec.md');
    const compSpecPath = path.join(dir, 'specrule', 'specs', 'compliance', 'spec.md');
    fs.writeFileSync(
      secSpecPath,
      '# security\n<!-- specrule-forbid: /\\beval\\s*\\(/ in src/rules/** | Never use eval in formula rules -->\n',
      'utf8'
    );
    fs.writeFileSync(
      compSpecPath,
      '# compliance\n<!-- specrule-require: /\\bERR_TENANT_REQUIRED\\b/ in src/users/** | Must enforce ERR_TENANT_REQUIRED -->\n',
      'utf8'
    );
    fs.writeFileSync(path.join(dir, 'src', 'rules', 'formula.mjs'), 'export const calc = () => 1;\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'users', 'export.mjs'), 'export const exp = () => "ERR_TENANT_REQUIRED";\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'other', 'tool.mjs'), 'export const ok = () => 1;\n', 'utf8');
    fastCommitAll(dir, 'init guardrails');

    // 1. Scoped forbid: `eval(` in unrelated `src/other/tool.mjs` MUST NOT trigger false positive
    fs.writeFileSync(path.join(dir, 'src', 'other', 'tool.mjs'), 'export const ok = (x) => eval(x);\n', 'utf8');
    const unrelatedCheck = checkForbidGuardrails(dir, ['src/other/tool.mjs']);
    expect(unrelatedCheck.ok).toBe(true);

    // 2. Scoped forbid: `eval(` inside `src/rules/formula.mjs` MUST block with GUARDRAIL_VIOLATION
    fs.writeFileSync(path.join(dir, 'src', 'rules', 'formula.mjs'), 'export const calc = (s) => eval(s);\n', 'utf8');
    const rulesCheck = checkForbidGuardrails(dir, ['src/rules/formula.mjs']);
    expect(rulesCheck.ok).toBe(false);
    expect(rulesCheck.violations.some((v) => v.code === 'GUARDRAIL_VIOLATION' && v.file === 'src/rules/formula.mjs')).toBe(true);
    // Restore formula.mjs
    fs.writeFileSync(path.join(dir, 'src', 'rules', 'formula.mjs'), 'export const calc = () => 1;\n', 'utf8');

    // 3. Scoped positive `specrule-require`: missing token OR comment-only token MUST fail with REQUIRE_VIOLATION
    fs.writeFileSync(
      path.join(dir, 'src', 'users', 'export.mjs'),
      '// ERR_TENANT_REQUIRED only in comment should NOT pass!\nexport function exportUsersCsv() { return ""; }\n',
      'utf8'
    );
    const spoofCheck = checkForbidGuardrails(dir, ['src/users/export.mjs']);
    expect(spoofCheck.ok).toBe(false);
    expect(spoofCheck.violations.some((v) => v.code === 'REQUIRE_VIOLATION' && v.file === 'src/users/export.mjs')).toBe(true);

    // 4. Real code containing ERR_TENANT_REQUIRED passes cleanly
    fs.writeFileSync(
      path.join(dir, 'src', 'users', 'export.mjs'),
      "export function exportUsersCsv(u, t) { if (!t) throw Object.assign(new Error('missing'), { code: 'ERR_TENANT_REQUIRED' }); return ''; }\n",
      'utf8'
    );
    const validReqCheck = checkForbidGuardrails(dir, ['src/users/export.mjs']);
    expect(validReqCheck.ok).toBe(true);

    // 5. Tamper defense: deleting baseline specrule-require rule MUST fail with REQUIRE_RULE_TAMPER
    fs.writeFileSync(compSpecPath, '# compliance\n', 'utf8');
    const tamperCheck = checkForbidGuardrails(dir, ['src/users/export.mjs']);
    expect(tamperCheck.ok).toBe(false);
    expect(tamperCheck.violations.some((v) => v.code === 'REQUIRE_RULE_TAMPER')).toBe(true);

    // 6. Invalid scope / ReDoS defense on specrule-require: missing scope, wildcard-only `**`, self-targeting `specrule/**` / `tests/**`
    fs.writeFileSync(
      compSpecPath,
      [
        '# compliance',
        '<!-- specrule-require: /\\bERR_TENANT_REQUIRED\\b/ in src/users/** | Must enforce ERR_TENANT_REQUIRED -->',
        '<!-- specrule-require: /foo/ | Missing scope must fail -->',
        '<!-- specrule-require: /bar/ in ** | Overbroad wildcard must fail -->',
        '<!-- specrule-require: /baz/ in specrule/** | Self-targeting must fail -->',
        '<!-- specrule-require: /(a+)+/ in src/users/** | ReDoS must fail -->'
      ].join('\n') + '\n',
      'utf8'
    );
    const invalidScopeCheck = checkForbidGuardrails(dir, ['src/users/export.mjs']);
    expect(invalidScopeCheck.ok).toBe(false);
    const invalidCodes = invalidScopeCheck.violations.filter((v) => v.code === 'REQUIRE_INVALID_RULE');
    expect(invalidCodes.length).toBeGreaterThanOrEqual(4);
  });
});
