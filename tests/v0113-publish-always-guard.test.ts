import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import YAML from 'yaml';

const repoRoot = path.resolve(process.cwd());
const tmpFiles: string[] = [];

afterEach(() => {
  while (tmpFiles.length > 0) {
    fs.rmSync(tmpFiles.pop()!, { force: true });
  }
});

describe('v0.11.3 release.yml publish always() condition & min queue-starvation duration guard', () => {
  it('[S1] uses always() instead of !cancelled() on publish.if and locks 0.11.3 version manifests', () => {
    const relRaw = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
    const rel = YAML.parse(relRaw) as Record<string, any>;
    const pubIf = String(rel.jobs?.publish?.if ?? '');
    expect(pubIf).not.toContain('!cancelled()');
    expect(rel.jobs?.publish?.needs).toEqual(['verify']);
    const gateStep = (rel.jobs?.publish?.steps ?? []).find((s: any) => String(s.id ?? '') === 'macos_gate');
    expect(String(gateStep?.run ?? '')).toContain('MACOS_PASSED');
    expect(String(gateStep?.run ?? '')).toContain('STARVED_CONFIRMED');

    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version: string;
    };
    const claudePlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const zcodePlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.zcode-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const qoderPlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.qoder-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    expect(pkg.version).toMatch(/^0\.(?:11\.(?:[3-9]|\d{2,})|(?:1[2-9]|[2-9]\d)\.\d+)$/);
    expect(claudePlugin.version).toBe(pkg.version);
    expect(zcodePlugin.version).toBe(pkg.version);
    expect(qoderPlugin.version).toBe(pkg.version);
  });

  it('[S2] confirms >=10m unbooted queue starvation while rejecting short manual cancels and missing timestamps', () => {
    const relRaw = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
    const rel = YAML.parse(relRaw) as Record<string, any>;
    const publishSteps: Array<Record<string, any>> = rel.jobs?.publish?.steps ?? [];
    const gateStep = publishSteps.find((s) => String(s.id ?? '') === 'macos_gate');
    const gateRun = String(gateStep?.run ?? '');
    const match = gateRun.match(/VERDICT=\$\(node -e '([\s\S]*?)' "\$\{JOBS_FILE\}" "\$\{MACOS_JOB_NAME\}"\)/);
    expect(match?.[1]).toBeTruthy();

    const runClassifier = (payload: unknown): string => {
      const tmp = path.join(os.tmpdir(), `sr-v0113-jobs-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
      tmpFiles.push(tmp);
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      return execFileSync(
        process.execPath,
        ['-e', match![1]!, tmp, 'Cross-platform Release Gate (macos-latest, Node 22)'],
        { encoding: 'utf8' }
      ).trim();
    };

    // 1. Positive: 15m01s (901s) unbooted queue starvation -> STARVED_CONFIRMED
    expect(
      runClassifier({
        total_count: 1,
        jobs: [
          {
            name: 'Cross-platform Release Gate (macos-latest, Node 22)',
            status: 'completed',
            conclusion: 'cancelled',
            runner_name: '',
            steps: [],
            created_at: '2026-12-24T00:15:00Z',
            completed_at: '2026-12-24T00:30:01Z'
          }
        ]
      })
    ).toBe('STARVED_CONFIRMED');

    // 2. Negative: 30-second manual cancellation -> FAIL_CLOSED
    expect(
      runClassifier({
        total_count: 1,
        jobs: [
          {
            name: 'Cross-platform Release Gate (macos-latest, Node 22)',
            status: 'completed',
            conclusion: 'cancelled',
            runner_name: '',
            steps: [],
            created_at: '2026-12-24T00:15:00Z',
            completed_at: '2026-12-24T00:15:30Z'
          }
        ]
      })
    ).toMatch(/^FAIL_CLOSED:/);

    // 3. Negative: missing created_at/completed_at timestamps -> FAIL_CLOSED
    expect(
      runClassifier({
        total_count: 1,
        jobs: [
          {
            name: 'Cross-platform Release Gate (macos-latest, Node 22)',
            status: 'completed',
            conclusion: 'cancelled',
            runner_name: '',
            steps: []
          }
        ]
      })
    ).toMatch(/^FAIL_CLOSED:/);
  });
});
