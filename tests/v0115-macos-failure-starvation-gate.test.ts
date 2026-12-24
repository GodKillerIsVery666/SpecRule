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

describe('v0.11.5 release.yml macOS runner-acquisition failure routing into fail-closed macos_gate', () => {
  it('[S1] routes needs.verify-macos.result failure into publish macos_gate and syncs 0.11.5 manifests', () => {
    const relRaw = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
    const rel = YAML.parse(relRaw) as Record<string, any>;
    const pubIf = String(rel.jobs?.publish?.if ?? '');

    expect(pubIf).not.toContain('!cancelled()');
    expect(rel.jobs?.publish?.needs).toEqual(['verify']);

    const publishSteps: Array<Record<string, any>> = rel.jobs?.publish?.steps ?? [];
    const gateStep = publishSteps.find((s) => String(s.id ?? '') === 'macos_gate');
    const gateRun = String(gateStep?.run ?? '');
    expect(gateRun).toContain('MACOS_PASSED');
    expect(gateRun).toContain('STARVED_CONFIRMED');
    expect(gateRun).toContain('for attempt in $(seq 1 75)');

    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version: string;
    };
    const claudePlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const marketplace = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'marketplace.json'), 'utf8')
    ) as { metadata?: { version?: string }; plugins?: Array<{ version?: string }> };
    const zcodePlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.zcode-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const qoderPlugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.qoder-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };

    expect(pkg.version).toMatch(/^0\.11\.(?:[5-9]|\d{2,})$|^0\.(?:1[2-9]|[2-9]\d)\.\d+$/);
    expect(claudePlugin.version).toBe(pkg.version);
    expect(marketplace.metadata?.version).toBe(pkg.version);
    expect(marketplace.plugins?.[0]?.version).toBe(pkg.version);
    expect(zcodePlugin.version).toBe(pkg.version);
    expect(qoderPlugin.version).toBe(pkg.version);
  });

  it('[S2] confirms Release #56 runner-acquisition signature while failing closed on every real failure or non-starvation edge', () => {
    const relRaw = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
    const rel = YAML.parse(relRaw) as Record<string, any>;
    const publishSteps: Array<Record<string, any>> = rel.jobs?.publish?.steps ?? [];
    const gateStepIdx = publishSteps.findIndex((s) => String(s.id ?? '') === 'macos_gate');
    const publishNpmIdx = publishSteps.findIndex((s) =>
      String(s.name ?? '').toLowerCase().includes('publish to npm')
    );
    expect(gateStepIdx).toBe(0);
    expect(publishNpmIdx).toBeGreaterThan(gateStepIdx);

    const gateRun = String(publishSteps[gateStepIdx]?.run ?? '');
    const match = gateRun.match(/VERDICT=\$\(node -e '([\s\S]*?)' "\$\{JOBS_FILE\}" "\$\{MACOS_JOB_NAME\}"\)/);
    expect(match?.[1]).toBeTruthy();

    const runClassifier = (payload: unknown): string => {
      const tmp = path.join(os.tmpdir(), `sr-v0115-jobs-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
      tmpFiles.push(tmp);
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      return execFileSync(
        process.execPath,
        ['-e', match![1]!, tmp, 'Cross-platform Release Gate (macos-latest, Node 22)'],
        { encoding: 'utf8' }
      ).trim();
    };

    // 1. Exact Release #56 runner-acquisition starvation payload (all 5 jobs) -> STARVED_CONFIRMED
    expect(
      runClassifier({
        total_count: 5,
        jobs: [
          {
            name: 'Wait for Active CI on Same Commit (Prevent macOS Runner Contention)',
            status: 'completed',
            conclusion: 'success',
            runner_name: 'GitHub Actions 1000000992',
            steps: [{}, {}, {}, {}],
            created_at: '2026-12-24T02:05:39Z',
            completed_at: '2026-12-24T02:20:51Z'
          },
          {
            name: 'Cross-platform Release Gate (macos-latest, Node 22)',
            status: 'completed',
            conclusion: 'cancelled',
            runner_name: '',
            steps: [],
            created_at: '2026-12-24T02:20:51Z',
            completed_at: '2026-12-24T02:35:52Z'
          },
          {
            name: 'Cross-platform Release Gate (windows-latest, Node 22)',
            status: 'completed',
            conclusion: 'success',
            runner_name: 'GitHub Actions 1000000998',
            steps: [{}],
            created_at: '2026-12-24T02:20:51Z',
            completed_at: '2026-12-24T02:27:23Z'
          },
          {
            name: 'Cross-platform Release Gate (ubuntu-latest, Node 22)',
            status: 'completed',
            conclusion: 'success',
            runner_name: 'GitHub Actions 1000000999',
            steps: [{}],
            created_at: '2026-12-24T02:20:51Z',
            completed_at: '2026-12-24T02:22:56Z'
          },
          {
            name: 'Publish npm & GitHub Release',
            status: 'in_progress',
            conclusion: null,
            runner_name: 'GitHub Actions 1000001001',
            steps: [{}]
          }
        ]
      })
    ).toBe('STARVED_CONFIRMED');

    // 2. Real macOS failure on runner -> MUST FAIL_CLOSED
    expect(
      runClassifier({
        total_count: 1,
        jobs: [
          {
            name: 'Cross-platform Release Gate (macos-latest, Node 22)',
            status: 'completed',
            conclusion: 'failure',
            runner_name: 'GitHub Actions 1000000777',
            steps: [{ name: 'Full test suite' }],
            created_at: '2026-12-24T02:20:51Z',
            completed_at: '2026-12-24T02:35:52Z'
          }
        ]
      })
    ).toMatch(/^FAIL_CLOSED:conclusion=failure/);

    // 3. Jobs API conclusion=failure even with empty runner/steps -> MUST STILL FAIL_CLOSED
    expect(
      runClassifier({
        total_count: 1,
        jobs: [
          {
            name: 'Cross-platform Release Gate (macos-latest, Node 22)',
            status: 'completed',
            conclusion: 'failure',
            runner_name: '',
            steps: [],
            created_at: '2026-12-24T02:20:51Z',
            completed_at: '2026-12-24T02:35:52Z'
          }
        ]
      })
    ).toMatch(/^FAIL_CLOSED:conclusion=failure/);

    // 4. Boundary: 599,999ms (< 10m) unbooted cancel -> MUST FAIL_CLOSED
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
            created_at: '2026-12-24T02:20:51.000Z',
            completed_at: '2026-12-24T02:30:50.999Z'
          }
        ]
      })
    ).toMatch(/^FAIL_CLOSED:/);

    // 5. Verify polling gate returns MACOS_PASSED on real macOS success and fails closed on timeout
    expect(
      runClassifier({
        total_count: 1,
        jobs: [
          {
            name: 'Cross-platform Release Gate (macos-latest, Node 22)',
            status: 'completed',
            conclusion: 'success',
            runner_name: 'GitHub Actions 1000000888',
            steps: [{ name: 'Validate all specs' }]
          }
        ]
      })
    ).toBe('MACOS_PASSED');
    expect(gateRun).toContain('timed out waiting for verify-macos completion.');
  });

  it('[S1] unsets NODE_AUTH_TOKEN and NPM_CONFIG_USERCONFIG before upgrading npm@11.5.1 for pure-OIDC publish', () => {
    const relRaw = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
    const unsetIdx = relRaw.indexOf('unset NODE_AUTH_TOKEN NPM_CONFIG_USERCONFIG');
    const upgradeIdx = relRaw.indexOf('npm install -g npm@11.5.1 --userconfig /dev/null');
    const publishIdx = relRaw.indexOf('npm publish "${TARBALL}" --userconfig /dev/null --provenance --access public');
    expect(unsetIdx).toBeGreaterThan(-1);
    expect(upgradeIdx).toBeGreaterThan(unsetIdx);
    expect(publishIdx).toBeGreaterThan(upgradeIdx);
  });

  it('[S6] polls attempt jobs API from publish without verify-macos skip cascade', () => {
    const relRaw = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
    const rel = YAML.parse(relRaw) as Record<string, any>;
    expect(rel.jobs?.publish?.needs).toEqual(['verify']);
    expect(rel.jobs?.publish?.['timeout-minutes']).toBeGreaterThanOrEqual(30);
    const gateStep = (rel.jobs?.publish?.steps ?? []).find((s: any) => String(s.id ?? '') === 'macos_gate');
    expect(String(gateStep?.run ?? '')).toContain('MACOS_PASSED');
    expect(String(gateStep?.run ?? '')).toContain('STARVED_CONFIRMED');
  });
});
