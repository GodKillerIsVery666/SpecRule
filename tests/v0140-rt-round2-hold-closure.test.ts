import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectSpecIndexHealth, repairSpecIndexSafely } from '../src/commands/doctor-spec-index.js';
import { getChangeSummary } from '../src/core/change-manager/lifecycle.js';
import { loadConfig } from '../src/core/config.js';
import { inspectConfiguredJvmCommand } from '../src/core/probe-runner/jvm-cmd-inspect.js';
import { computeReviewPlan } from '../src/core/review-planner/plan-engine.js';
import { isProductionSourcePath } from '../src/core/review-planner/risk-rules.js';

const CLI_BIN = path.resolve(process.cwd(), 'bin', 'specrule.js');
const tmpDirs: string[] = [];

function makeTempRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-${prefix}-`));
  tmpDirs.push(dir);
  const real = fs.realpathSync.native(dir);
  execFileSync('git', ['init'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'rt3@specrule.local'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'RT3 Test'], { cwd: real, stdio: 'ignore' });
  fs.writeFileSync(path.join(real, 'package.json'), '{"name":"rt3-repo","version":"1.0.0"}\n', 'utf8');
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

describe('v0.14.0 Round 2 HOLD Closure: Probes Narrowing, Fenced Placeholder & Gradle Plural Guard', () => {
  // @spec S1
  it('[S1] treats arbitrary files under src/.probes/ as production code while excluding reserved SpecRule probe artifacts', () => {
    expect(isProductionSourcePath('src/.probes/helper.ts')).toBe(true);
    expect(isProductionSourcePath('src/core/.probes/bypass.js')).toBe(true);
    expect(isProductionSourcePath('.probes/__sr_probe_stray.rs')).toBe(false);
    expect(isProductionSourcePath('packages/app/.probes/__sr_probe_stray.rs')).toBe(false);
    expect(isProductionSourcePath('specrule/changes/chg-1/.probes/anything.ts')).toBe(false);

    const repo = makeTempRepo('rt3-s1');
    execFileSync(
      process.execPath,
      [CLI_BIN, 'new', 'chg-probes-sec', '--mode', 'full', '--no-tasks', '--capability', 'demo'],
      { cwd: repo, stdio: 'ignore' }
    );
    fs.mkdirSync(path.join(repo, 'src', '.probes'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'src', '.probes', 'helper.ts'),
      'export function run(x: string) { return eval(x); }\n',
      'utf8'
    );
    const plan = computeReviewPlan(repo, 'chg-probes-sec');
    expect(plan.productionFiles).toContain('src/.probes/helper.ts');
    expect(plan.computedTier).toBe('strict');
  });

  // @spec S2
  it('[S2] masks fenced code blocks in hasPlaceholderSpec and never regresses a change with RED receipt back to propose', () => {
    const repo = makeTempRepo('rt3-s2');
    execFileSync(
      process.execPath,
      [CLI_BIN, 'new', 'chg-fenced', '--mode', 'full', '--no-tasks', '--capability', 'demo'],
      { cwd: repo, stdio: 'ignore' }
    );
    const specPath = path.join(repo, 'specrule', 'changes', 'chg-fenced', 'specs', 'demo', 'spec.md');
    fs.writeFileSync(
      specPath,
      [
        '# Delta Spec: demo',
        '',
        '## ADDED Requirements',
        '',
        '### Requirement: Validator Rejects Placeholders',
        'Example fixture inside fenced block:',
        '```markdown',
        '### Requirement: Example Capability Behavior',
        '示例能力需求',
        '```',
        '',
        '#### Scenario [S1]: Rejects placeholder',
        '- **WHEN** validator scans prose',
        '- **THEN** ignores fenced code blocks',
        ''
      ].join('\n'),
      'utf8'
    );
    expect(getChangeSummary(repo, 'chg-fenced').phase).toBe('execute');

    // Even if prose mentions placeholder text, once a RED receipt exists it must NOT regress to propose
    fs.writeFileSync(
      specPath,
      '# Delta Spec: demo\n\n## ADDED Requirements\n\n### Requirement: Example Capability Behavior\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'chg-fenced', '.red-receipt.json'),
      JSON.stringify({ version: 1, changeId: 'chg-fenced', quality: 'strong' }),
      'utf8'
    );
    expect(getChangeSummary(repo, 'chg-fenced').phase).not.toBe('propose');
  });

  // @spec S3
  it('[S3] recognizes plural Gradle *Tests in inspectConfiguredJvmCommand and prunes foreign-extension legacy aliases during doctor --fix', () => {
    const dry = inspectConfiguredJvmCommand('./gradlew :service-a:allTests -m');
    expect(dry.isGradleTest).toBe(true);
    expect(dry.gradleDryRun).toBe(true);

    const quiet = inspectConfiguredJvmCommand('./gradlew :service-a:allTests -q');
    expect(quiet.isGradleTest).toBe(true);
    expect(quiet.gradleQuiet).toBe(true);

    const ex1 = inspectConfiguredJvmCommand('./gradlew :service-a:allTests -x :service-a:allTests');
    expect(ex1.isGradleTest).toBe(true);
    expect(ex1.gradleExcludedTest).toBe(true);

    const ex2 = inspectConfiguredJvmCommand('./gradlew :service-a:allTests --exclude-task=:service-a:allTests');
    expect(ex2.isGradleTest).toBe(true);
    expect(ex2.gradleExcludedTest).toBe(true);

    const repo = makeTempRepo('rt3-s3');
    const cfg = loadConfig(repo);
    const specDir = path.join(repo, 'specrule', 'specs', 'core-ts');
    fs.mkdirSync(specDir, { recursive: true });
    fs.writeFileSync(
      path.join(specDir, 'spec.md'),
      '# core-ts Specification\n\n## Requirements\n\n### Requirement: Live TS\nUses `src/live.ts`.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(repo, 'specrule', 'spec-index.json'),
      JSON.stringify(
        {
          version: 1,
          updatedAt: new Date().toISOString(),
          capabilities: {
            'core-ts': {
              capability: 'core-ts',
              specPath: 'specrule/specs/core-ts/spec.md',
              paths: ['src/live.ts'],
              dirPrefixes: [],
              aliases: ['src/old-dir/deleted.ts', 'src/FakeController.java', 'crates/fake/lib.rs'],
              invariants: [],
              keywords: [],
              contractTests: [],
              recentDecisions: [],
              updatedAt: new Date().toISOString()
            }
          }
        },
        null,
        2
      ),
      'utf8'
    );

    repairSpecIndexSafely(repo, cfg);
    const repaired = JSON.parse(
      fs.readFileSync(path.join(repo, 'specrule', 'spec-index.json'), 'utf8')
    );
    expect(repaired.capabilities['core-ts'].aliases).toContain('src/old-dir/deleted.ts');
    expect(repaired.capabilities['core-ts'].aliases).not.toContain('src/FakeController.java');
    expect(repaired.capabilities['core-ts'].aliases).not.toContain('crates/fake/lib.rs');
    expect(inspectSpecIndexHealth(repo, cfg).status).toBe('ok');
  });
});
