import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { computeReviewPlan } from '../src/core/review-planner/plan-engine.js';
import { isProductionSourcePath } from '../src/core/review-planner/risk-rules.js';
import { checkForbidGuardrails } from '../src/core/spec-guardrails.js';

const CLI_BIN = path.resolve(process.cwd(), 'bin', 'specrule.js');
const tmpDirs: string[] = [];

function makeTempRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-${prefix}-`));
  tmpDirs.push(dir);
  const real = fs.realpathSync.native(dir);
  execFileSync('git', ['init'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'rt5@specrule.local'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'RT5 Test'], { cwd: real, stdio: 'ignore' });
  fs.writeFileSync(path.join(real, 'package.json'), '{"name":"rt5-repo","version":"1.0.0"}\n', 'utf8');
  fs.mkdirSync(path.join(real, 'src'), { recursive: true });
  fs.writeFileSync(path.join(real, 'src', 'live.ts'), 'export const live = 1;\n', 'utf8');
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

describe('v0.14.0 Round 4 Final Closure: Zero Stray .probes Production Exemption', () => {
  // @spec S1
  it('[S1] audits stray root/app/package .probes non-test source files under STRICT plan and specrule-forbid while keeping specrule/changes/<id>/.probes excluded', () => {
    expect(isProductionSourcePath('.probes/__sr_probe_evil.rs')).toBe(true);
    expect(isProductionSourcePath('app/.probes/__sr_probe_evil.py')).toBe(true);
    expect(isProductionSourcePath('packages/app/.probes/__sr_probe_evil.rs')).toBe(true);
    expect(isProductionSourcePath('pkg/.probes/__sr_probe_evil.go')).toBe(true);
    expect(isProductionSourcePath('src/.probes/__sr_probe_evil.ts')).toBe(true);
    expect(isProductionSourcePath('.probes/receipt.json')).toBe(true);
    expect(isProductionSourcePath('.probes/.vitest.probe.config.mjs')).toBe(true);
    expect(isProductionSourcePath('specrule/changes/chg-1/.probes/__sr_probe_adversarial.rs')).toBe(false);
    expect(isProductionSourcePath('specrule/changes/chg-1/.probes/anything.ts')).toBe(false);

    const repo = makeTempRepo('rt5-s1');
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'sec'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'sec', 'spec.md'),
      [
        '# sec Specification',
        '',
        '## Requirements',
        '',
        '### Requirement: No raw shell command',
        'Forbid Command::new outside audited wrappers.',
        '',
        '### Invariant: Zero raw shell execution',
        '<!-- specrule-forbid: /Command::new\\s*\\(/ | Disallow raw Command::new -->',
        ''
      ].join('\n'),
      'utf8'
    );
    execFileSync(
      process.execPath,
      [CLI_BIN, 'new', 'chg-zero-bypass', '--mode', 'full', '--no-tasks', '--capability', 'sec'],
      { cwd: repo, stdio: 'ignore' }
    );

    fs.mkdirSync(path.join(repo, '.probes'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, '.probes', '__sr_probe_evil.rs'),
      'pub fn run() { std::process::Command::new("sh").spawn().unwrap(); }\n',
      'utf8'
    );
    fs.mkdirSync(path.join(repo, 'app', '.probes'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'app', '.probes', '__sr_probe_evil.py'),
      'import subprocess\ndef run(x): return eval(x)\n',
      'utf8'
    );

    const plan = computeReviewPlan(repo, 'chg-zero-bypass');
    expect(plan.productionFiles).toContain('.probes/__sr_probe_evil.rs');
    expect(plan.productionFiles).toContain('app/.probes/__sr_probe_evil.py');
    expect(plan.computedTier).toBe('strict');

    const guard = checkForbidGuardrails(repo, plan.productionFiles, { changeId: 'chg-zero-bypass' });
    expect(guard.ok).toBe(false);
    expect(guard.violations.some((v) => v.file === '.probes/__sr_probe_evil.rs')).toBe(true);
  });

  // @spec S2
  it('[S2] preserves doctor stray-root .probes warning even while stray .probes files stay audited as production code', () => {
    const repo = makeTempRepo('rt5-s2');
    fs.mkdirSync(path.join(repo, '.probes'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.probes', '__sr_probe_stray.rs'), '#[test] fn a() {}\n', 'utf8');
    const doc = JSON.parse(
      execFileSync(process.execPath, [CLI_BIN, 'doctor', '--json'], { cwd: repo, encoding: 'utf8' })
    ) as { checks: Array<{ name: string; status: string; detail: string }> };
    const stray = doc.checks.find((c) => /\.probes|stray probe/i.test(`${c.name} ${c.detail}`));
    expect(stray?.status).toBe('warn');
  });
});
