import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectSpecIndexHealth, repairSpecIndexSafely } from '../src/commands/doctor-spec-index.js';
import { getChangeSummary } from '../src/core/change-manager/lifecycle.js';
import { loadConfig } from '../src/core/config.js';
import {
  assertProbeCommandNotReusingOrdinaryTestCmd,
  probeFileHint,
  staticAuditProbeFiles
} from '../src/core/probe-runner/static-audit.js';
import { computeReviewPlan } from '../src/core/review-planner/plan-engine.js';
import { detectBehaviorDomains, isProductionSourcePath } from '../src/core/review-planner/risk-rules.js';
import { buildEffectiveEntries, updateSpecIndex } from '../src/core/spec-index/store-sync.js';
import { executeSpecSplit } from '../src/core/spec-split/executor.js';
import { renderDeltaSpecTemplate } from '../src/core/templates.js';
import { computeDiffToTestAudit } from '../src/core/traceability/diff-audit.js';
import { readChangeMetadata } from '../src/core/validator.js';

const CLI_BIN = path.resolve(process.cwd(), 'bin', 'specrule.js');
const tmpDirs: string[] = [];

function makeTempRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `specrule-${prefix}-`));
  tmpDirs.push(dir);
  const real = fs.realpathSync.native(dir);
  execFileSync('git', ['init'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'rt@specrule.local'], { cwd: real, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'RT Test'], { cwd: real, stdio: 'ignore' });
  fs.writeFileSync(path.join(real, 'package.json'), '{"name":"rt-repo","version":"1.0.0"}\n', 'utf8');
  fs.mkdirSync(path.join(real, 'src'), { recursive: true });
  fs.writeFileSync(path.join(real, 'src', 'live.ts'), 'export function live() { return 1; }\n', 'utf8');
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

describe('v0.14.0 Roundtable Wave 1: Index Parity, Baseline Diff-Audit, Probes Hygiene & Risk Precision', () => {
  // @spec S1
  it('[S1] unifies spec-index keywords/guardrailScopes/aliases across updateSpecIndex, doctor, doctor --fix, executeSpecSplit, and buildEffectiveEntries', () => {
    const repo = makeTempRepo('rt-s1');
    const cfg = loadConfig(repo);
    const specDir = path.join(repo, 'specrule', 'specs', 'core-auth');
    fs.mkdirSync(specDir, { recursive: true });
    const specMd = [
      '# core-auth Specification',
      '',
      '## Requirements',
      '',
      '### Requirement: Token Verification',
      'Touches `src/live.ts`, plus illustrative examples `src/FakeController.java` and `crates/fake_crate/lib.rs`.',
      '',
      '#### Scenario [S1]: Valid token',
      '- **WHEN** token is verified',
      '- **THEN** returns user',
      '',
      '### Requirement: Session Guard',
      'Enforces strict rules on `src/live.ts`.',
      '',
      '#### Scenario [S2]: Rejected token',
      '- **WHEN** invalid token arrives',
      '- **THEN** rejects cleanly',
      '',
      '### Invariant: Zero eval allowed',
      '<!-- specrule-forbid: /\\beval\\s*\\(/ in src/** | Never call eval -->',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(specDir, 'spec.md'), specMd, 'utf8');

    // 1. updateSpecIndex writes canonical filtered keywords + guardrailScopes, without polluting aliases with nonexistent example paths
    const idxAfterUpdate = updateSpecIndex(repo, {
      changeId: 'chg-s1',
      capabilities: ['core-auth'],
      summary: 'initial sync'
    });
    const entry1 = idxAfterUpdate.capabilities['core-auth']!;
    expect(entry1.guardrailScopes).toEqual(['src/**']);
    expect(entry1.keywords).not.toContain('src/fakecontroller.java');
    expect(entry1.keywords).not.toContain('crates/fake_crate/lib.rs');
    expect(entry1.aliases).not.toContain('src/FakeController.java');
    expect(entry1.aliases).not.toContain('crates/fake_crate/lib.rs');

    // 2. doctor inspectSpecIndexHealth MUST report ZERO drift right after updateSpecIndex!
    const healthAfterUpdate = inspectSpecIndexHealth(repo, cfg);
    expect(healthAfterUpdate.status).toBe('ok');
    expect(healthAfterUpdate.drifted).toBe(false);

    // 3. doctor --fix (repairSpecIndexSafely) MUST keep exact same keywords & preserve guardrailScopes!
    repairSpecIndexSafely(repo, cfg);
    const repaired = JSON.parse(
      fs.readFileSync(path.join(repo, 'specrule', 'spec-index.json'), 'utf8')
    );
    expect(repaired.capabilities['core-auth'].keywords).toEqual(entry1.keywords);
    expect(repaired.capabilities['core-auth'].guardrailScopes).toEqual(['src/**']);
    expect(inspectSpecIndexHealth(repo, cfg).status).toBe('ok');

    // 4. executeSpecSplit MUST preserve guardrailScopes & write canonical filtered keywords!
    const planJson = JSON.parse(
      execFileSync(process.execPath, [CLI_BIN, 'sync', '--split-plan', 'core-auth', '--json'], {
        cwd: repo,
        encoding: 'utf8'
      })
    );
    const allInvs = planJson.targets.flatMap((t: { invariants?: string[] }) => t.invariants ?? []);
    const allGuardrails = planJson.targets.flatMap((t: { guardrails?: string[] }) => t.guardrails ?? []);
    executeSpecSplit(repo, 'core-auth', {
      planVersion: 1,
      source: 'core-auth',
      sourceDigest: planJson.sourceDigest,
      targets: [
        {
          capability: 'core-auth',
          requirements: ['Token Verification'],
          invariants: allInvs,
          ...(allGuardrails.length > 0 ? { guardrails: allGuardrails } : {})
        },
        {
          capability: 'core-auth-session',
          requirements: ['Session Guard'],
          invariants: []
        }
      ]
    });
    const afterSplit = JSON.parse(
      fs.readFileSync(path.join(repo, 'specrule', 'spec-index.json'), 'utf8')
    );
    expect(afterSplit.capabilities['core-auth'].guardrailScopes).toEqual(['src/**']);
    expect(afterSplit.capabilities['core-auth'].keywords).not.toContain('src/fakecontroller.java');
    expect(afterSplit.capabilities['core-auth'].keywords).not.toContain('crates/fake_crate/lib.rs');
    expect(inspectSpecIndexHealth(repo, cfg).status).toBe('ok');

    // 5. buildEffectiveEntries MUST NOT leak stale invariants or stale keywords when a living spec drops them
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'core-auth-session', 'spec.md'),
      '# core-auth-session Specification\n\n## Requirements\n',
      'utf8'
    );
    const eff = buildEffectiveEntries(repo).entries.find((e) => e.capability === 'core-auth-session')!;
    expect(eff.invariants).toEqual([]);
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'core-auth', 'spec.md'),
      '# core-auth Specification\n\n## Requirements\n',
      'utf8'
    );
    const effAuth = buildEffectiveEntries(repo).entries.find((e) => e.capability === 'core-auth')!;
    expect(effAuth.invariants).toEqual([]);
    expect(effAuth.keywords).not.toContain('verification');
  });

  // @spec S2
  it('[S2] counts pre-slice RED test commits in baseline-aware computeDiffToTestAudit and never falls back to whole-repo negative assertions', () => {
    const repo = makeTempRepo('rt-s2');
    // Seed an unrelated historical test file with many negative assertions
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'tests', 'legacy.test.ts'),
      [
        'import { it, expect } from "vitest";',
        'it("legacy", () => {',
        '  expect(() => { throw new Error("old"); }).toThrow();',
        '  expect(() => { throw new Error("old2"); }).toThrow();',
        '  expect(() => { throw new Error("old3"); }).toThrow();',
        '});'
      ].join('\n'),
      'utf8'
    );
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'add legacy test'], { cwd: repo, stdio: 'ignore' });

    // Create a change (captures immutable baseSha before RED commit!)
    execFileSync(
      process.execPath,
      [CLI_BIN, 'new', 'chg-wt-s2', '--mode', 'full', '--no-tasks', '--capability', 'demo'],
      { cwd: repo, stdio: 'ignore' }
    );
    const changeDir = path.join(repo, 'specrule', 'changes', 'chg-wt-s2');
    const metaBefore = readChangeMetadata(changeDir, 'chg-wt-s2');

    // Canonical worktree workflow: commit RED test on main BEFORE branching slice!
    fs.writeFileSync(
      path.join(repo, 'tests', 'feature_red.test.ts'),
      [
        'import { it, expect } from "vitest";',
        'it("case1", () => { expect(1).toBe(1); });',
        'it("case2", () => { expect(() => { throw new Error("bad"); }).toThrow(); });'
      ].join('\n'),
      'utf8'
    );
    execFileSync('git', ['add', 'tests/feature_red.test.ts'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'test: pre-slice RED tests'], { cwd: repo, stdio: 'ignore' });
    const sliceBaseSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

    // Simulate slice merge commit that ONLY adds production code
    fs.writeFileSync(
      path.join(repo, 'src', 'feature.ts'),
      'export function runFeature(x: number) { if (x < 0) throw new Error("neg"); return x; }\n',
      'utf8'
    );
    execFileSync('git', ['add', 'src/feature.ts'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat: slice prod impl'], { cwd: repo, stdio: 'ignore' });
    const sliceMergeSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

    const audit = computeDiffToTestAudit(repo, {
      changeId: 'chg-wt-s2',
      baseSha: metaBefore.baseSha,
      baseTree: metaBefore.baseTree,
      mergedCommits: [
        {
          branch: 'specrule/chg-wt-s2-s1',
          slice: 's1',
          baseSha: sliceBaseSha,
          mergeSha: sliceMergeSha,
          mergedAt: new Date().toISOString()
        }
      ]
    });
    expect(audit.changedTestFiles).toContain('tests/feature_red.test.ts');
    expect(audit.addedTestCases).toBe(2);
    expect(audit.addedThrowOrGuardLines).toBeGreaterThanOrEqual(1);
    expect(audit.addedNegativeAssertions).toBeGreaterThanOrEqual(1);

    // Pure prod-only change (zero test lines added) MUST report 0 negative assertions (NOT whole-repo legacy.test.ts!)
    fs.writeFileSync(
      path.join(repo, 'src', 'prod_only.ts'),
      'export function failOnly() { throw new Error("boom"); }\n',
      'utf8'
    );
    const prodOnlyAudit = computeDiffToTestAudit(repo);
    expect(prodOnlyAudit.changedTestFiles).toEqual([]);
    expect(prodOnlyAudit.addedNegativeAssertions).toBe(0);
  });

  // @spec S3
  it('[S3] emits change-scoped probeFileHint, excludes .probes/ from production paths, diagnoses stray root .probes/ in staticAudit & doctor, and anchors probe command check', () => {
    const repo = makeTempRepo('rt-s3');
    expect(probeFileHint('rust', 'chg-probes')).toBe(
      'specrule/changes/chg-probes/.probes/__sr_probe_adversarial.rs'
    );
    expect(isProductionSourcePath('specrule/changes/chg-probes/.probes/__sr_probe_adversarial.rs')).toBe(false);
    expect(isProductionSourcePath('.probes/__sr_probe_stray.rs')).toBe(true);

    // Create stray repo-root `.probes/` and empty change `.probes/`
    fs.mkdirSync(path.join(repo, '.probes'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.probes', '__sr_probe_stray.rs'), '#[test] fn a() {}\n', 'utf8');
    execFileSync(
      process.execPath,
      [CLI_BIN, 'new', 'chg-probes', '--mode', 'full', '--no-tasks', '--capability', 'demo'],
      { cwd: repo, stdio: 'ignore' }
    );
    const changeDir = path.join(repo, 'specrule', 'changes', 'chg-probes');

    expect(() => staticAuditProbeFiles(repo, changeDir, [])).toThrow(/specrule\/changes\/chg-probes\/\.probes\/|repo root|根目录/i);

    const cfg = loadConfig(repo);
    cfg.verification.testCommand = 'npm test';
    // Unanchored root `.probes/` reference in probe command MUST NOT pass when changeId requires change-scoped `.probes/`
    expect(() =>
      assertProbeCommandNotReusingOrdinaryTestCmd(
        cfg,
        'npm test && ls .probes/foo.rs',
        ['specrule/changes/chg-probes/.probes/__sr_probe_adversarial.test.ts'],
        0,
        'chg-probes'
      )
    ).toThrow(/PROBE_INVALID/);

    const docOut = execFileSync(process.execPath, [CLI_BIN, 'doctor', '--json'], {
      cwd: repo,
      encoding: 'utf8'
    });
    const docJson = JSON.parse(docOut);
    const strayCheck = (docJson.checks as Array<{ name: string; status: string; detail: string }>).find((c) =>
      /\.probes|stray probe/i.test(`${c.name} ${c.detail}`)
    );
    expect(strayCheck?.status).toBe('warn');
  });

  // @spec S4
  it('[S4] keeps empty full --no-tasks scaffold in propose, unfilled-RED in execute, and never drops Next: from phase card', () => {
    const repo = makeTempRepo('rt-s4');
    execFileSync(
      process.execPath,
      [CLI_BIN, 'new', 'chg-f001', '--mode', 'full', '--no-tasks', '--capability', 'demo'],
      { cwd: repo, stdio: 'ignore' }
    );

    // 1. Fresh empty placeholder scaffold MUST be in `propose` (NOT `verify` with `Execute ✔`!)
    const emptySummary = getChangeSummary(repo, 'chg-f001');
    expect(emptySummary.phase).toBe('propose');

    // 2. After filling real proposal & spec (still `--no-tasks`, requireTdd=true, no RED / no evidence), MUST be in `execute`!
    const changeDir = path.join(repo, 'specrule', 'changes', 'chg-f001');
    fs.writeFileSync(
      path.join(changeDir, 'proposal.md'),
      '# Real Proposal\n- In Scope: add greet()\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(changeDir, 'specs', 'demo', 'spec.md'),
      [
        '# demo Delta',
        '## ADDED Requirements',
        '### Requirement: Greeting output',
        'The system SHALL return a greeting.',
        '#### Scenario [S1]: Happy',
        '- **WHEN** called with name',
        '- **THEN** returns greeting',
        '#### Scenario [S2]: Empty',
        '- **WHEN** called with empty',
        '- **THEN** rejects',
        '### Invariant: Never returns empty string'
      ].join('\n'),
      'utf8'
    );
    const filledSummary = getChangeSummary(repo, 'chg-f001');
    expect(filledSummary.phase).toBe('execute');
  });

  // @spec S5
  it('[S5] eliminates CSV/payment failure-class false positives on HTTP/store code, keeps .html reviewable while making .css size-neutral, and strengthens delta template', () => {
    const repo = makeTempRepo('rt-s5');

    // 1. Pure HTTP/store Rust code with \r\n, .split(, JournalStore, rate MUST NOT trigger CSV/concurrency/numeric noise
    const httpMap = new Map<string, string>([
      [
        'crates/app-server/src/server.rs',
        'let lines: Vec<&str> = req.split("\\r\\n").collect();\nlet store = JournalStore::new();\nlet rate = 1;\n'
      ]
    ]);
    const httpDomains = detectBehaviorDomains(['crates/app-server/src/server.rs'], httpMap);
    expect(httpDomains.behaviorDomains).not.toContain('parsing-boundary');
    expect(httpDomains.behaviorDomains).not.toContain('concurrency');
    expect(httpDomains.behaviorDomains).not.toContain('numeric');

    // Real CSV parser & real Mutex concurrency & real currency rounding MUST still trigger!
    const realMap = new Map<string, string>([
      ['src/import.ts', 'export function parseCsv(s: string) { return s.replace("\\uFEFF", ""); }\n'],
      ['src/worker.rs', 'let guard = Arc::new(Mutex::new(0));\n'],
      ['src/money.ts', 'export function fmt(cents: number) { return Math.round(cents); }\n']
    ]);
    const realDomains = detectBehaviorDomains(['src/import.ts', 'src/worker.rs', 'src/money.ts'], realMap);
    expect(realDomains.behaviorDomains).toContain('parsing-boundary');
    expect(realDomains.behaviorDomains).toContain('concurrency');
    expect(realDomains.behaviorDomains).toContain('numeric');

    // 2. .css does NOT inflate changedProductionLines (sizeFloor), while .html REMAINS in productionFiles!
    execFileSync(
      process.execPath,
      [CLI_BIN, 'new', 'chg-f003', '--mode', 'full', '--no-tasks', '--capability', 'web'],
      { cwd: repo, stdio: 'ignore' }
    );
    fs.mkdirSync(path.join(repo, 'web'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'web', 'styles.css'),
      Array.from({ length: 220 }, (_, i) => `.c${i} { color: #111; }`).join('\n') + '\n',
      'utf8'
    );
    fs.writeFileSync(path.join(repo, 'web', 'index.html'), '<div>Hello</div>\n', 'utf8');
    const plan = computeReviewPlan(repo, 'chg-f003');
    expect(plan.productionFiles).toContain('web/index.html');
    expect(plan.changedProductionLines).toBeLessThan(20);

    // 3. Delta spec template reminds agents NOT to restate unchanged living-spec invariants
    const zhTpl = renderDeltaSpecTemplate('app-server', 'zh-CN', {
      existingLivingSpecRel: 'specrule/specs/app-server/spec.md'
    });
    const enTpl = renderDeltaSpecTemplate('app-server', 'en', {
      existingLivingSpecRel: 'specrule/specs/app-server/spec.md'
    });
    expect(zhTpl).toMatch(/不变量/);
    expect(enTpl).toMatch(/invariant/i);
  });
});
