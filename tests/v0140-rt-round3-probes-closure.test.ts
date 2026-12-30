import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assertProbeDirMatchesConfiguredCommand } from '../src/core/probe-runner/module-mismatch.js';
import { computeReviewPlan } from '../src/core/review-planner/plan-engine.js';
import { isProductionSourcePath } from '../src/core/review-planner/risk-rules.js';

const CLI_BIN = path.resolve(process.cwd(), 'bin', 'specrule.js');
const tmpDirs: string[] = [];

function makeTempRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-${prefix}-`));
  tmpDirs.push(dir);
  const real = fs.realpathSync.native(dir);
  execFileSync('git', ['init'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'rt4@specrule.local'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'RT4 Test'], { cwd: real, stdio: 'ignore' });
  fs.writeFileSync(path.join(real, 'package.json'), '{"name":"rt4-repo","version":"1.0.0"}\n', 'utf8');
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

describe('v0.14.0 Round 3 Closure: Strict Anchored Stray Probe Filter & Win32 Path Normalization', () => {
  // @spec S1
  it('[S1] treats unanchored or source-tree .probes files as production code while excluding canonical stray probe artifacts', () => {
    // Adversarial prefix/unanchored/source-tree files MUST remain production code
    expect(isProductionSourcePath('src/.probes/__sr_probe_evil.ts')).toBe(true);
    expect(isProductionSourcePath('src/.probes/__sr_probe_evil.rs')).toBe(true);
    expect(isProductionSourcePath('crates/core/src/.probes/__sr_probe_evil.rs')).toBe(true);
    expect(isProductionSourcePath('src/.probes/.probe-anything.ts')).toBe(true);
    expect(isProductionSourcePath('src/.probes/SrProbeAuth.ts')).toBe(true);
    expect(isProductionSourcePath('src/.probes/receipt.json.ts')).toBe(true);
    expect(isProductionSourcePath('.probes/__sr_probe_evil.ts')).toBe(true);
    expect(isProductionSourcePath('.probes/.probe-anything.ts')).toBe(true);
    expect(isProductionSourcePath('.probes/receipt.json.ts')).toBe(true);
    expect(isProductionSourcePath('.probes/nested/__sr_probe_stray.rs')).toBe(true);

    // Canonical stray probe artifacts outside source roots remain non-production
    expect(isProductionSourcePath('.probes/__sr_probe_stray.rs')).toBe(false);
    expect(isProductionSourcePath('.probes/__sr_probe_stray.test.ts')).toBe(false);
    expect(isProductionSourcePath('packages/app/.probes/__sr_probe_stray.rs')).toBe(false);
    expect(isProductionSourcePath('.probes/receipt.json')).toBe(false);
    expect(isProductionSourcePath('.probes/.vitest.probe.config.mjs')).toBe(false);
    expect(isProductionSourcePath('specrule/changes/chg-1/.probes/anything.ts')).toBe(false);

    // End-to-end STRICT escalation on src/.probes/__sr_probe_evil.ts
    const repo = makeTempRepo('rt4-s1');
    execFileSync(
      process.execPath,
      [CLI_BIN, 'new', 'chg-probe-anchor', '--mode', 'full', '--no-tasks', '--capability', 'demo'],
      { cwd: repo, stdio: 'ignore' }
    );
    fs.mkdirSync(path.join(repo, 'src', '.probes'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'src', '.probes', '__sr_probe_evil.ts'),
      'export function run(x: string) { return eval(x); }\n',
      'utf8'
    );
    const plan = computeReviewPlan(repo, 'chg-probe-anchor');
    expect(plan.productionFiles).toContain('src/.probes/__sr_probe_evil.ts');
    expect(plan.computedTier).toBe('strict');
  });

  // @spec S2
  it('[S2] strips Win32 extended-length prefixes and catches mismatched backslash-rooted/UNC .csproj targets', () => {
    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'dotnet test \\\\server\\share\\Other.Tests\\Other.Tests.csproj',
        'Core.Tests',
        '.cs',
        'C:\\repo'
      )
    ).toThrow(/PROBE_INVALID/);

    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'dotnet test \\\\?\\C:\\repo\\Other.Tests\\Other.Tests.csproj',
        'Core.Tests',
        '.cs',
        'C:\\repo'
      )
    ).toThrow(/PROBE_INVALID/);

    expect(() =>
      assertProbeDirMatchesConfiguredCommand(
        'dotnet test \\\\?\\C:\\repo\\Core.Tests\\Core.Tests.csproj',
        'Core.Tests',
        '.cs',
        'C:\\repo'
      )
    ).not.toThrow();
  });
});
