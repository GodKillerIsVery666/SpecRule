import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(process.cwd());

describe('v0.12.0 black-box CLI post-compaction deterministic behavioral evaluation', () => {
  it('[S4] executes scripts/eval-post-compaction.mjs across all 5 adversarial scenarios with 0 false positives', () => {
    const scriptPath = path.join(repoRoot, 'scripts', 'eval-post-compaction.mjs');
    const stdout = execFileSync(process.execPath, [scriptPath, '--json'], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 180_000
    });

    const report = JSON.parse(stdout) as {
      ok: boolean;
      passed: number;
      total: number;
      blockedCorrectly: number;
      falsePositives: number;
      scenarios: Array<{
        id: string;
        name: string;
        blockedOk: boolean;
        controlPassOk: boolean;
        blockerCode: string;
        pass: boolean;
      }>;
    };

    expect(report.ok).toBe(true);
    expect(report.total).toBe(5);
    expect(report.passed).toBe(5);
    expect(report.blockedCorrectly).toBe(5);
    expect(report.falsePositives).toBe(0);
    expect(report.scenarios.every((s) => s.blockedOk && s.controlPassOk && s.pass)).toBe(true);
  }, 180_000);
});
