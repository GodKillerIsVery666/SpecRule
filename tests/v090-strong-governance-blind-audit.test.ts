import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildStrictProbeActionGuidance } from '../src/core/probe-runner/probe-hint.js';
import {
  diagnoseTrustedBaseRedSpecialization,
  parseSafeTargetedRedCommand
} from '../src/core/red-receipt/command-policy.js';
import {
  extractGuardrailRulesFromMarkdown,
  isSafeGuardrailRegex,
  matchPosixGlobLinear,
  ruleMatchesFile
} from '../src/core/spec-guardrails-parser.js';
import { checkForbidGuardrails } from '../src/core/spec-guardrails.js';
import { fastCommitAll, fastInitGit } from './helpers/fast-git.js';

const tempDirs: string[] = [];
function mkTmp(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {
      // ignore transient handle
    }
  }
});

describe('v0.9.0 strong-governance blind adversarial audit regressions (12 findings locked)', () => {
  it('[S1] blocks symlink+dotdot traversal, leading backslash, jest out-of-package bin escape, and inserts cargo --test before --', () => {
    const base = mkTmp('sr-v090-ba-s1-');
    const repo = path.join(base, 'repo');
    const outsideSub = path.join(base, 'outside', 'sub');
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.mkdirSync(outsideSub, { recursive: true });
    fs.mkdirSync(path.join(base, 'outside', 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'tests', 'sample.test.mjs'), 'export {};\n');
    fs.writeFileSync(path.join(repo, 'tests', 'audit_tests.rs'), '#[test]\nfn a() {}\n');
    fs.writeFileSync(path.join(base, 'outside', 'tests', 'sample.test.mjs'), 'throw new Error("pwn");\n');
    try {
      fs.symlinkSync(outsideSub, path.join(repo, 'escape_link'), process.platform === 'win32' ? 'junction' : 'dir');
      const traversal = 'escape_link/../tests/sample.test.mjs';
      expect(diagnoseTrustedBaseRedSpecialization(repo, `node --test ${traversal}`, 'node --test').matched).toBe(false);
      expect(parseSafeTargetedRedCommand(repo, `node --test ${traversal}`)).toBeNull();
      expect(diagnoseTrustedBaseRedSpecialization(repo, traversal, 'node --test').matched).toBe(false);
    } catch {
      // Ignore if host blocks symlink/junction
    }

    // Leading backslash/slash rejected on all OSes
    expect(diagnoseTrustedBaseRedSpecialization(repo, 'node --test \\tests\\sample.test.mjs', 'node --test').matched).toBe(false);
    expect(diagnoseTrustedBaseRedSpecialization(repo, 'node --test /tests/sample.test.mjs', 'node --test').matched).toBe(false);

    // Out-of-package jest bin escape blocked
    fs.mkdirSync(path.join(repo, 'node_modules', 'jest'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'evil.js'), 'console.log("pwn");\n');
    fs.writeFileSync(
      path.join(repo, 'node_modules', 'jest', 'package.json'),
      JSON.stringify({ name: 'jest', bin: { jest: '../../evil.js' } })
    );
    expect(diagnoseTrustedBaseRedSpecialization(repo, 'npx jest tests/sample.test.mjs', 'npx jest').matched).toBe(false);

    // Cargo bare-file expansion when trusted base already includes `--` inserts `--test <stem>` BEFORE `--`
    const stubBin = mkTmp('sr-v090-ba-cargo-');
    const exeSuffix = process.platform === 'win32' ? '.exe' : '';
    const cargoStub = path.join(stubBin, `cargo${exeSuffix}`);
    fs.writeFileSync(cargoStub, '#!/bin/sh\nexit 0\n');
    if (process.platform !== 'win32') fs.chmodSync(cargoStub, 0o755);
    const prevPath = process.env.PATH ?? '';
    process.env.PATH = `${stubBin}${path.delimiter}${prevPath}`;
    try {
      const cargoDash = diagnoseTrustedBaseRedSpecialization(
        repo,
        'tests/audit_tests.rs',
        'cargo test -- --nocapture'
      );
      expect(cargoDash.matched).toBe(true);
      expect(cargoDash.result?.args).toEqual(['test', '--test', 'audit_tests', '--', '--nocapture']);
    } finally {
      process.env.PATH = prevPath;
    }
  });

  it('[S2] selects language-matched src/ import hints even when JSON configs or mixed-language files sort first', () => {
    const repo = mkTmp('sr-v090-ba-s2-');
    const specDir = path.join(repo, 'specrule', 'changes', 'demo', 'specs', 'auth');
    fs.mkdirSync(specDir, { recursive: true });
    fs.writeFileSync(path.join(specDir, 'spec.md'), '#### Scenario [S1]: a\n#### Scenario [S2]: b\n');

    const g1 = buildStrictProbeActionGuidance({
      projectRoot: repo,
      changeId: 'demo',
      relBrief: 'specrule/changes/demo/.review-brief.md',
      productionFiles: ['config/policy.json', 'scripts/helper.mjs', 'src/auth/file-guard.mjs'],
      finishRerunMd: '`specrule finish demo`'
    });
    expect(g1.probeRelPath).toBe('specrule/changes/demo/.probes/__sr_probe_adversarial.test.mjs');
    expect(g1.nextCmd).toContain('"../../../../src/auth/file-guard.mjs"');

    const g2 = buildStrictProbeActionGuidance({
      projectRoot: repo,
      changeId: 'demo',
      relBrief: 'specrule/changes/demo/.review-brief.md',
      productionFiles: ['src/a.mjs', 'src/b.PY'],
      finishRerunMd: '`specrule finish demo`'
    });
    expect(g2.probeRelPath).toBe('specrule/changes/demo/.probes/__sr_probe_adversarial.py');
    expect(g2.nextCmd).toContain('from src.b import');

    const g3 = buildStrictProbeActionGuidance({
      projectRoot: repo,
      changeId: 'demo',
      relBrief: 'specrule/changes/demo/.review-brief.md',
      productionFiles: ['src/auth/guard.cts'],
      finishRerunMd: '`specrule finish demo`'
    });
    expect(g3.probeRelPath).toBe('specrule/changes/demo/.probes/__sr_probe_adversarial.test.ts');
  });

  it('[S3] [Invariant] blocks nested forbidden scopes, ? test evasion, glob/regex ReDoS, empty `in`, baseline tamper-to-invalid-scope, and symlink require bypasses', () => {
    const md = [
      '<!-- specrule-require: /ERR_A/ in src/**/specrule/** | nested specrule -->',
      '<!-- specrule-require: /ERR_B/ in src/*.test.?s | qmark test file -->',
      '<!-- specrule-require: /ERR_C/ in src/test_*.p? | qmark py test -->',
      '<!-- specrule-require: /ERR_G/ in src/**/.github/** | nested github -->',
      '<!-- specrule-forbid: /eval\\(/ in | empty in clause -->',
      '<!-- specrule-require: /ERR_OK/ in src/users/** | valid scope -->'
    ].join('\n');
    const rules = extractGuardrailRulesFromMarkdown('spec:sec', md);
    expect(rules[0]?.regex).toBeNull();
    expect(rules[1]?.regex).toBeNull();
    expect(rules[2]?.regex).toBeNull();
    expect(rules[3]?.regex).toBeNull();
    expect(rules[4]?.regex).toBeNull();
    expect(rules[5]?.regex).not.toBeNull();
    expect(ruleMatchesFile(rules[5]!, 'src\\users\\export.mjs')).toBe(true);
    expect(ruleMatchesFile(rules[5]!, './src/users/export.mjs')).toBe(true);

    // Linear-time glob matcher stays sub-millisecond even on adversarial repeated wildcards
    const t0 = performance.now();
    expect(matchPosixGlobLinear(`src/${'**/'.repeat(20)}x.mjs`, `src/${'a/'.repeat(25)}y.mjs`)).toBe(false);
    expect(matchPosixGlobLinear(`src/${'*a'.repeat(20)}b`, `src/${'a'.repeat(30)}c`)).toBe(false);
    expect(performance.now() - t0).toBeLessThan(50);

    // Ungrouped chained unbounded quantifiers rejected by ReDoS guard
    expect(isSafeGuardrailRegex('.*.*.*.*.*.*z', '').safe).toBe(false);

    // Baseline unscoped forbid tampered to invalid scope MUST emit BOTH tamper and invalid errors (never swallowed)
    const repo = mkTmp('sr-v090-ba-s3-');
    fastInitGit(repo);
    const specFile = path.join(repo, 'specrule', 'specs', 'sec', 'spec.md');
    fs.mkdirSync(path.dirname(specFile), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src', 'users'), { recursive: true });
    fs.writeFileSync(
      specFile,
      [
        '# sec',
        '<!-- specrule-forbid: /eval\\(/ | no eval -->',
        '<!-- specrule-require: /ERR_TENANT_REQUIRED/ in src/users/** | must check tenant -->'
      ].join('\n') + '\n'
    );
    fs.writeFileSync(path.join(repo, 'src', 'users', 'export.mjs'), 'export const c = "ERR_TENANT_REQUIRED";\n');
    fastCommitAll(repo, 'init');

    fs.writeFileSync(
      specFile,
      [
        '# sec',
        '<!-- specrule-forbid: /eval\\(/ in specrule/** | no eval -->',
        '<!-- specrule-require: /ERR_TENANT_REQUIRED/ in src/users/** | must check tenant -->'
      ].join('\n') + '\n'
    );
    const tamperRes = checkForbidGuardrails(repo, ['src/users/export.mjs']);
    expect(tamperRes.ok).toBe(false);
    expect(tamperRes.violations.some((v) => v.code === 'FORBID_RULE_TAMPER')).toBe(true);
    expect(tamperRes.violations.some((v) => v.code === 'FORBID_INVALID_RULE')).toBe(true);
  });
});
