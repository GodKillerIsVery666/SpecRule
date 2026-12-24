import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProgram } from '../src/cli.js';
import { buildHandoffSummary } from '../src/core/handoff.js';
import { executeSpecSplit, generateSpecSplitPlan } from '../src/core/spec-split.js';
import { inspectLivingSpecsHygiene, inspectSpecIndexHealth } from '../src/commands/doctor-spec-index.js';
import { loadConfig } from '../src/core/config.js';
import { loadSpecIndex } from '../src/core/spec-index.js';

const tmpDirs: string[] = [];

function makeTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v0120-split-'));
  tmpDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' });
  fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'umbrella'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specrule', 'changes'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src', 'billing'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'specrule', 'config.yaml'),
    'version: 1\nlanguage: en\ndefaultMode: full\ntools:\n  - universal\nverification:\n  testCommand: npm test\n',
    'utf8'
  );
  fs.writeFileSync(path.join(dir, 'src', 'auth', 'login.ts'), 'export function login() { return true; }\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'billing', 'charge.ts'), 'export function charge(n: number) { return n; }\n', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'tests', 'auth.test.ts'),
    `import { describe, it, expect } from 'vitest';\ndescribe('auth', () => {\n  it('[S1] login ok', () => { expect(true).toBe(true); });\n  it('[S2] reject bad', () => { expect(false).toBe(false); });\n});\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'tests', 'billing.test.ts'),
    `import { describe, it, expect } from 'vitest';\ndescribe('billing', () => {\n  it('[S1] charge ok', () => { expect(1).toBe(1); });\n  it('[S2] zero rejected', () => { expect(0).toBe(0); });\n  it('[S3] negative rejected', () => { expect(-1).toBe(-1); });\n});\n`,
    'utf8'
  );

  // Build a realistic bloated living spec (> 35 lines with guardrails, fenced code block fake heading, and bare multiline invariant)
  const specMd = [
    '# Specification: umbrella',
    '',
    '<!-- specrule-forbid: /eval\\(/ | Never call eval in auth or billing -->',
    '',
    '## Requirements',
    '',
    '### Requirement: Auth Session Validation',
    'Validates tokens in `src/auth/login.ts`.',
    '',
    '```md',
    '### Requirement: Fake Inside Fence Should Be Ignored',
    '```',
    '',
    '#### Scenario [S1]: Valid auth session passes',
    '- **WHEN** a valid session is checked',
    '- **THEN** access is granted.',
    '',
    '#### Scenario [S2]: Expired session is denied',
    '- **WHEN** an expired session is checked',
    '- **THEN** access is denied.',
    '',
    '### Requirement: Billing Charge Ledger',
    'Charges invoices in `src/billing/charge.ts` with idempotency.',
    '<!-- specrule-forbid: /Math\\.random\\(/ | Never use Math.random for invoice IDs -->',
    '',
    '#### Scenario [S1]: Positive charge succeeds',
    '- **WHEN** amount > 0',
    '- **THEN** charge succeeds.',
    '',
    '#### Scenario [S2]: Negative charge fails closed',
    '- **WHEN** amount <= 0',
    '- **THEN** charge throws.',
    '',
    '### Invariant: Auth tokens must never leak into logs',
    '',
    '### Invariant:',
    '- Billing ledger writes must be idempotent across retries',
    '- Invoice IDs must be cryptographically unique',
    ''
  ].join('\n');

  fs.writeFileSync(path.join(dir, 'specrule', 'specs', 'umbrella', 'spec.md'), specMd, 'utf8');
  fs.writeFileSync(
    path.join(dir, 'specrule', 'spec-index.json'),
    JSON.stringify(
      {
        version: 1,
        updatedAt: '2026-12-24T00:00:00.000Z',
        capabilities: {
          umbrella: {
            capability: 'umbrella',
            specPath: 'specrule/specs/umbrella/spec.md',
            paths: ['src/auth/login.ts', 'src/billing/charge.ts'],
            dirPrefixes: ['src/auth', 'src/billing'],
            aliases: [],
            invariants: ['Auth tokens must never leak into logs', 'Billing ledger writes must be idempotent across retries'],
            keywords: ['umbrella', 'auth', 'billing'],
            contractTests: [
              { file: 'tests/auth.test.ts', baselineTestCount: 2, counterVersion: 2 },
              { file: 'tests/billing.test.ts', baselineTestCount: 4, counterVersion: 2 }
            ],
            recentDecisions: [{ changeId: 'init-umbrella', summary: 'Initial spec', updatedAt: '2026-12-24T00:00:00.000Z' }],
            updatedAt: '2026-12-24T00:00:00.000Z'
          }
        }
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('v0.12.0 lossless living-spec split, conservation guards & context-aware handoff', () => {
  it('[S1] plans deterministically without disk writes, dry-runs cleanly, splits losslessly preserving baselines & keeps <=25 CLI commands', () => {
    const program = createProgram();
    expect(program.commands.length).toBeLessThanOrEqual(25);

    const repo = makeTempRepo();
    const beforeSpec = fs.readFileSync(path.join(repo, 'specrule', 'specs', 'umbrella', 'spec.md'), 'utf8');
    const beforeIndex = fs.readFileSync(path.join(repo, 'specrule', 'spec-index.json'), 'utf8');

    // Read-only split-plan must not modify disk
    const planned = generateSpecSplitPlan(repo, 'umbrella', { maxLines: 30 });
    expect(planned.plan.planVersion).toBe(1);
    expect(planned.plan.source).toBe('umbrella');
    expect(planned.plan.sourceDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(planned.plan.targets.length).toBeGreaterThanOrEqual(2);
    expect(fs.readFileSync(path.join(repo, 'specrule', 'specs', 'umbrella', 'spec.md'), 'utf8')).toBe(beforeSpec);
    expect(fs.readFileSync(path.join(repo, 'specrule', 'spec-index.json'), 'utf8')).toBe(beforeIndex);

    // Explicit clean domain plan with dry-run first (zero writes)
    const cleanPlan = {
      planVersion: 1 as const,
      source: 'umbrella',
      sourceDigest: planned.plan.sourceDigest,
      targets: [
        {
          capability: 'umbrella',
          requirements: ['Auth Session Validation'],
          invariants: ['### Invariant: Auth tokens must never leak into logs'],
          guardrails: ['<!-- specrule-forbid: /eval\\(/ | Never call eval in auth or billing -->'],
          contractTests: ['tests/auth.test.ts'],
          paths: ['src/auth/login.ts']
        },
        {
          capability: 'billing-core',
          requirements: ['Billing Charge Ledger'],
          invariants: [
            '### Invariant:\n- Billing ledger writes must be idempotent across retries\n- Invoice IDs must be cryptographically unique'
          ],
          guardrails: ['<!-- specrule-forbid: /Math\\.random\\(/ | Never use Math.random for invoice IDs -->'],
          contractTests: ['tests/billing.test.ts'],
          paths: ['src/billing/charge.ts']
        }
      ]
    };

    const dry = executeSpecSplit(repo, 'umbrella', cleanPlan, { dryRun: true });
    expect(dry.ok).toBe(true);
    expect(dry.dryRun).toBe(true);
    expect(dry.writtenFiles).toEqual([]);
    expect(fs.existsSync(path.join(repo, 'specrule', 'specs', 'billing-core'))).toBe(false);
    expect(fs.readFileSync(path.join(repo, 'specrule', 'spec-index.json'), 'utf8')).toBe(beforeIndex);

    // Real execution
    const res = executeSpecSplit(repo, 'umbrella', cleanPlan);
    expect(res.ok).toBe(true);
    expect(res.dryRun).toBe(false);

    const billingSpec = fs.readFileSync(path.join(repo, 'specrule', 'specs', 'billing-core', 'spec.md'), 'utf8');
    expect(billingSpec).toContain('### Requirement: Billing Charge Ledger');
    expect(billingSpec).toContain('Invoice IDs must be cryptographically unique');
    expect(billingSpec).toContain('specrule-forbid: /Math\\.random\\(/');

    // Check monotonic baseline preservation: billing.test.ts had baseline 4 (> disk count 3) -> MUST preserve 4!
    const idx = loadSpecIndex(repo);
    expect(idx.capabilities['billing-core']?.contractTests).toEqual([
      { file: 'tests/billing.test.ts', baselineTestCount: 4, counterVersion: 2 }
    ]);
    expect(idx.capabilities['umbrella']?.contractTests).toEqual([
      { file: 'tests/auth.test.ts', baselineTestCount: 2, counterVersion: 2 }
    ]);

    // Doctor index & hygiene must both be green
    const indexHealth = inspectSpecIndexHealth(repo, loadConfig(repo));
    const hygiene = inspectLivingSpecsHygiene(repo);
    expect(indexHealth.status).toBe('ok');
    expect(hygiene.status).toBe('ok');
  });

  it('[S2] fails closed on source drift, active-change conflict, dropped requirement/invariant/guardrail/contract, empty source, bloat, and undeclared target', () => {
    const repo = makeTempRepo();
    const planned = generateSpecSplitPlan(repo, 'umbrella', { maxLines: 400 });
    const digest = planned.plan.sourceDigest;

    const validBase = () => ({
      planVersion: 1 as const,
      source: 'umbrella',
      sourceDigest: digest,
      targets: [
        {
          capability: 'umbrella',
          requirements: ['Auth Session Validation'],
          invariants: ['### Invariant: Auth tokens must never leak into logs'],
          guardrails: ['<!-- specrule-forbid: /eval\\(/ | Never call eval in auth or billing -->'],
          contractTests: ['tests/auth.test.ts']
        },
        {
          capability: 'billing-core',
          requirements: ['Billing Charge Ledger'],
          invariants: [
            '### Invariant:\n- Billing ledger writes must be idempotent across retries\n- Invoice IDs must be cryptographically unique'
          ],
          guardrails: ['<!-- specrule-forbid: /Math\\.random\\(/ | Never use Math.random for invoice IDs -->'],
          contractTests: ['tests/billing.test.ts']
        }
      ]
    });

    // 1. Drifted sourceDigest -> SPLIT_SOURCE_DRIFT
    const drifted = validBase();
    drifted.sourceDigest = '0'.repeat(64);
    expect(() => executeSpecSplit(repo, 'umbrella', drifted)).toThrow(/SPLIT_SOURCE_DRIFT/);

    // 2. Empty source -> SPLIT_EMPTY_SOURCE
    const emptySrc = validBase();
    emptySrc.targets = [
      {
        capability: 'billing-core',
        requirements: ['Auth Session Validation', 'Billing Charge Ledger'],
        invariants: [
          '### Invariant: Auth tokens must never leak into logs',
          '### Invariant:\n- Billing ledger writes must be idempotent across retries\n- Invoice IDs must be cryptographically unique'
        ],
        guardrails: [
          '<!-- specrule-forbid: /eval\\(/ | Never call eval in auth or billing -->',
          '<!-- specrule-forbid: /Math\\.random\\(/ | Never use Math.random for invoice IDs -->'
        ],
        contractTests: ['tests/auth.test.ts', 'tests/billing.test.ts']
      }
    ];
    expect(() => executeSpecSplit(repo, 'umbrella', emptySrc)).toThrow(/SPLIT_EMPTY_SOURCE/);

    // 3. Dropped second bullet of bare multiline invariant -> SPLIT_INVARIANT_MISSING
    const droppedBullet = validBase();
    droppedBullet.targets[1]!.invariants = ['### Invariant:\n- Billing ledger writes must be idempotent across retries'];
    expect(() => executeSpecSplit(repo, 'umbrella', droppedBullet)).toThrow(/SPLIT_INVARIANT_MISSING/);

    // 4. Dropped guardrail -> SPLIT_GUARDRAIL_MISSING
    const droppedGuardrail = validBase();
    droppedGuardrail.targets[1]!.guardrails = [];
    expect(() => executeSpecSplit(repo, 'umbrella', droppedGuardrail)).toThrow(/SPLIT_GUARDRAIL_MISSING/);

    // 5. Dropped contract test -> SPLIT_CONTRACT_MISSING
    const droppedContract = validBase();
    droppedContract.targets[1]!.contractTests = [];
    expect(() => executeSpecSplit(repo, 'umbrella', droppedContract)).toThrow(/SPLIT_CONTRACT_MISSING/);

    // 6. Post-split bloat when target exceeds maxLines -> POST_SPLIT_BLOAT
    const tightBloat = { ...validBase(), maxLines: 5 };
    expect(() => executeSpecSplit(repo, 'umbrella', tightBloat)).toThrow(/POST_SPLIT_BLOAT/);

    // 7. Active change targeting umbrella -> SPLIT_ACTIVE_CHANGE_CONFLICT
    fs.mkdirSync(path.join(repo, 'specrule', 'changes', 'active-auth', 'specs', 'umbrella'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'changes', 'active-auth', 'specs', 'umbrella', 'spec.md'),
      '# Delta Spec: umbrella\n',
      'utf8'
    );
    expect(() => executeSpecSplit(repo, 'umbrella', validBase())).toThrow(/SPLIT_ACTIVE_CHANGE_CONFLICT/);
    fs.rmSync(path.join(repo, 'specrule', 'changes', 'active-auth'), { recursive: true, force: true });

    // 8. Undeclared existing target -> TARGET_ALREADY_EXISTS
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'billing-core'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'billing-core', 'spec.md'),
      '# Specification: billing-core\n\n## Requirements\n\n### Requirement: Existing\nKeep.\n',
      'utf8'
    );
    expect(() => executeSpecSplit(repo, 'umbrella', validBase())).toThrow(/TARGET_ALREADY_EXISTS/);
  });

  it('[S3] surfaces newly split domain invariants, activeGuardrails, and contextHint in handoff when working tree has dirty files in split target', () => {
    const repo = makeTempRepo();
    const planned = generateSpecSplitPlan(repo, 'umbrella', { maxLines: 400 });
    executeSpecSplit(repo, 'umbrella', {
      planVersion: 1,
      source: 'umbrella',
      sourceDigest: planned.plan.sourceDigest,
      targets: [
        {
          capability: 'umbrella',
          requirements: ['Auth Session Validation'],
          invariants: ['### Invariant: Auth tokens must never leak into logs'],
          guardrails: ['<!-- specrule-forbid: /eval\\(/ | Never call eval in auth or billing -->'],
          contractTests: ['tests/auth.test.ts'],
          paths: ['src/auth/login.ts']
        },
        {
          capability: 'billing-core',
          requirements: ['Billing Charge Ledger'],
          invariants: [
            '### Invariant:\n- Billing ledger writes must be idempotent across retries\n- Invoice IDs must be cryptographically unique'
          ],
          guardrails: ['<!-- specrule-forbid: /Math\\.random\\(/ | Never use Math.random for invoice IDs -->'],
          contractTests: ['tests/billing.test.ts'],
          paths: ['src/billing/charge.ts']
        }
      ]
    });

    // Touch a dirty file exclusively belonging to newly split `billing-core`
    fs.appendFileSync(path.join(repo, 'src', 'billing', 'charge.ts'), '// dirty edit\n', 'utf8');

    const handoff = buildHandoffSummary(repo, undefined, 'en');
    expect(handoff.invariants.some((inv) => inv.includes('[billing-core]'))).toBe(true);
    expect(handoff.activeGuardrails.some((g) => g.includes('Math\\.random'))).toBe(true);
    expect(handoff.contextHint).toContain('specrule context');
    expect(handoff.contextHint).toContain('src/billing/charge.ts');
  });

  it('[S5] merges cleanly into an existing target with append: true while conserving pre-existing target requirements and rejecting collisions', () => {
    const repo = makeTempRepo();
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'billing-core'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'billing-core', 'spec.md'),
      [
        '# Specification: billing-core',
        '',
        '## Requirements',
        '',
        '### Requirement: Preexisting Refund Policy',
        'Handles refunds cleanly.',
        '',
        '#### Scenario [S1]: Refund succeeds',
        '- **WHEN** refunded',
        '- **THEN** ok.',
        '',
        '### Invariant: Refunds never exceed original charge',
        ''
      ].join('\n'),
      'utf8'
    );

    const planned = generateSpecSplitPlan(repo, 'umbrella', { maxLines: 400 });
    const res = executeSpecSplit(repo, 'umbrella', {
      planVersion: 1,
      source: 'umbrella',
      sourceDigest: planned.plan.sourceDigest,
      targets: [
        {
          capability: 'umbrella',
          requirements: ['Auth Session Validation'],
          invariants: ['### Invariant: Auth tokens must never leak into logs'],
          guardrails: ['<!-- specrule-forbid: /eval\\(/ | Never call eval in auth or billing -->'],
          contractTests: ['tests/auth.test.ts'],
          paths: ['src/auth/login.ts']
        },
        {
          capability: 'billing-core',
          append: true,
          requirements: ['Billing Charge Ledger'],
          invariants: [
            '### Invariant:\n- Billing ledger writes must be idempotent across retries\n- Invoice IDs must be cryptographically unique'
          ],
          guardrails: ['<!-- specrule-forbid: /Math\\.random\\(/ | Never use Math.random for invoice IDs -->'],
          contractTests: ['tests/billing.test.ts'],
          paths: ['src/billing/charge.ts']
        }
      ]
    });
    expect(res.ok).toBe(true);
    const mergedTarget = fs.readFileSync(path.join(repo, 'specrule', 'specs', 'billing-core', 'spec.md'), 'utf8');
    expect(mergedTarget).toContain('### Requirement: Preexisting Refund Policy');
    expect(mergedTarget).toContain('### Requirement: Billing Charge Ledger');
    expect(mergedTarget).toContain('Refunds never exceed original charge');
    expect(mergedTarget).toContain('Invoice IDs must be cryptographically unique');
  });
});
