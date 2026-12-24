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

describe('v0.11.2 release.yml fail-closed macOS runner-starvation resilience', () => {
  it('[S1] splits verify-macos on supported macos-latest with wait-for-ci + target_sha and locks 0.11.2 metadata', () => {
    const relRaw = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
    const relDoc = YAML.parseDocument(relRaw);
    expect(relDoc.errors).toEqual([]);
    const rel = relDoc.toJS() as Record<string, any>;

    expect(rel.jobs?.verify?.strategy?.matrix?.os).toEqual(['ubuntu-latest', 'windows-latest']);
    expect(rel.jobs?.['verify-macos']?.['runs-on']).toBe('macos-latest');
    expect(rel.jobs?.['verify-macos']?.needs).toBe('wait-for-ci');
    const macCheckout = (rel.jobs?.['verify-macos']?.steps ?? []).find((s: any) =>
      String(s.uses ?? '').startsWith('actions/checkout@')
    );
    expect(macCheckout?.with?.ref).toBe('${{ needs.wait-for-ci.outputs.target_sha }}');

    expect(rel.jobs?.publish?.needs).toEqual(['verify']);
    expect(String(rel.jobs?.publish?.if ?? '')).not.toContain('outputs.booted');
    expect(relRaw).not.toContain('macos-14');
    expect(relRaw).toContain('/attempts/${GITHUB_RUN_ATTEMPT}/jobs?per_page=100');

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
    expect(pkg.version).toMatch(/^0\.(?:11\.(?:[2-9]|\d{2,})|(?:1[2-9]|[2-9]\d)\.\d+)$/);
    expect(claudePlugin.version).toBe(pkg.version);
    expect(zcodePlugin.version).toBe(pkg.version);
    expect(qoderPlugin.version).toBe(pkg.version);
  });

  it('[S2] executes embedded publish macOS gate classifier: allows only unique 0-step runnerless cancellation and fails closed on mid-run timeout/failure/truncation', () => {
    const relRaw = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
    const rel = YAML.parse(relRaw) as Record<string, any>;
    const publishSteps: Array<Record<string, any>> = rel.jobs?.publish?.steps ?? [];
    const gateStepIdx = publishSteps.findIndex((s) => String(s.id ?? '') === 'macos_gate');
    const publishNpmIdx = publishSteps.findIndex((s) =>
      String(s.name ?? '').toLowerCase().includes('publish to npm')
    );
    expect(gateStepIdx).toBeGreaterThanOrEqual(0);
    expect(publishNpmIdx).toBeGreaterThan(gateStepIdx);

    const gateRun = String(publishSteps[gateStepIdx]?.run ?? '');
    const match = gateRun.match(/VERDICT=\$\(node -e '([\s\S]*?)' "\$\{JOBS_FILE\}" "\$\{MACOS_JOB_NAME\}"\)/);
    expect(match?.[1]).toBeTruthy();

    const runClassifier = (payload: unknown): string => {
      const tmp = path.join(os.tmpdir(), `sr-v0112-jobs-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
      tmpFiles.push(tmp);
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      return execFileSync(
        process.execPath,
        ['-e', match![1]!, tmp, 'Cross-platform Release Gate (macos-latest, Node 22)'],
        { encoding: 'utf8' }
      ).trim();
    };

    // 1. Positive: unique completed zero-step runnerless queue cancellation
    expect(
      runClassifier({
        total_count: 3,
        jobs: [
          { name: 'Cross-platform Release Gate (ubuntu-latest, Node 22)', status: 'completed', conclusion: 'success', runner_name: 'GH-1', steps: [{}] },
          { name: 'Cross-platform Release Gate (windows-latest, Node 22)', status: 'completed', conclusion: 'success', runner_name: 'GH-2', steps: [{}] },
          { name: 'Cross-platform Release Gate (macos-latest, Node 22)', status: 'completed', conclusion: 'cancelled', runner_name: '', steps: [], created_at: '2026-12-24T00:15:00Z', completed_at: '2026-12-24T00:30:01Z' }
        ]
      })
    ).toBe('STARVED_CONFIRMED');

    // 2. Negative: mid-run 30m timeout / manual cancel (runner allocated or steps > 0) MUST fail closed
    expect(
      runClassifier({
        total_count: 1,
        jobs: [
          { name: 'Cross-platform Release Gate (macos-latest, Node 22)', status: 'completed', conclusion: 'cancelled', runner_name: 'GitHub Actions 99', steps: [{ name: 'Run test suite' }] }
        ]
      })
    ).toMatch(/^FAIL_CLOSED:/);

    // 3. Negative: real test failure MUST fail closed
    expect(
      runClassifier({
        total_count: 1,
        jobs: [
          { name: 'Cross-platform Release Gate (macos-latest, Node 22)', status: 'completed', conclusion: 'failure', runner_name: 'GitHub Actions 99', steps: [{ name: 'Full test suite' }] }
        ]
      })
    ).toMatch(/^FAIL_CLOSED:/);

    // 4. Negative: truncated pagination MUST fail closed
    expect(
      runClassifier({
        total_count: 150,
        jobs: [
          { name: 'Cross-platform Release Gate (macos-latest, Node 22)', status: 'completed', conclusion: 'cancelled', runner_name: '', steps: [], created_at: '2026-12-24T00:15:00Z', completed_at: '2026-12-24T00:30:01Z' }
        ]
      })
    ).toMatch(/^FAIL_CLOSED:/);

    // 5. Negative: eventual-consistency still in_progress triggers RETRY
    expect(
      runClassifier({
        total_count: 1,
        jobs: [
          { name: 'Cross-platform Release Gate (macos-latest, Node 22)', status: 'in_progress', conclusion: null, runner_name: '', steps: [] }
        ]
      })
    ).toMatch(/^RETRY:/);

    // 6. Negative: missing or duplicate job name MUST fail closed
    expect(runClassifier({ total_count: 0, jobs: [] })).toMatch(/^FAIL_CLOSED:/);
  });
});
