import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildHandoffSummary } from '../src/core/handoff.js';
import { executeSpecSplit, generateSpecSplitPlan } from '../src/core/spec-split.js';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length > 0) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

function initGit(dir: string) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'a@b.c'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Audit'], { cwd: dir, stdio: 'ignore' });
}

describe('v0.12.0 blind adversarial probe (P0/P1 audit verification)', () => {
  it('[S2] blocks corrupt spec-index overwrite, non-numeric maxLines bloat bypass, and trailing/contracts data loss', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-p1-'));
    tmpDirs.push(dir);
    initGit(dir);
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'umbrella'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tests', 'a.test.ts'), "it('a', () => { expect(1).toBe(1); });\n", 'utf8');
    fs.writeFileSync(path.join(dir, 'tests', 'b.test.ts'), "it('b', () => { expect(1).toBe(1); });\n", 'utf8');
    const umbMd = [
      '# Specification: umbrella',
      '<!-- specrule-contracts: tests/a.test.ts, tests/b.test.ts -->',
      '## Requirements',
      '### Requirement: Req A',
      'A body.',
      '#### Scenario [S1]: A ok',
      '- **WHEN** a',
      '- **THEN** ok',
      '### Requirement: Req B',
      'B body.',
      '#### Scenario [S1]: B ok',
      '- **WHEN** b',
      '- **THEN** ok',
      '### Invariant: Keep inv',
      '## Notes',
      'Important domain notes MUST NOT vanish.',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(dir, 'specrule', 'specs', 'umbrella', 'spec.md'), umbMd, 'utf8');
    fs.writeFileSync(path.join(dir, 'specrule', 'specs', 'auth', 'spec.md'), '# Specification: auth\n## Requirements\n### Requirement: Auth\nOk\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'specrule', 'spec-index.json'), '{broken json', 'utf8');

    const planned = generateSpecSplitPlan(dir, 'umbrella', { maxLines: 400 });
    const basePlan = {
      planVersion: 1 as const,
      source: 'umbrella',
      sourceDigest: planned.plan.sourceDigest,
      targets: [
        { capability: 'umbrella', requirements: ['Req A'], invariants: ['### Invariant: Keep inv'], contractTests: ['tests/a.test.ts'] },
        { capability: 'sub-b', requirements: ['Req B'], invariants: [], contractTests: ['tests/b.test.ts'] }
      ]
    };
    // 1. Corrupt spec-index.json MUST fail closed without overwriting
    expect(() => executeSpecSplit(dir, 'umbrella', basePlan)).toThrow(/SPEC_INDEX_CORRUPT|INVALID_SPEC_INDEX/);
    expect(fs.readFileSync(path.join(dir, 'specrule', 'spec-index.json'), 'utf8')).toBe('{broken json');

    // 2. Fix index; NaN maxLines MUST be rejected
    fs.writeFileSync(path.join(dir, 'specrule', 'spec-index.json'), JSON.stringify({
      version: 1, updatedAt: '2026-12-24T00:00:00Z',
      capabilities: { umbrella: { capability: 'umbrella', specPath: 'specrule/specs/umbrella/spec.md', paths: [], dirPrefixes: [], aliases: [], invariants: [], keywords: [], contractTests: [{ file: 'tests/a.test.ts', baselineTestCount: 1, counterVersion: 2 }, { file: 'tests/b.test.ts', baselineTestCount: 1, counterVersion: 2 }], recentDecisions: [], updatedAt: '2026-12-24T00:00:00Z' } }
    }), 'utf8');
    expect(() => executeSpecSplit(dir, 'umbrella', { ...basePlan, maxLines: 'abc' as unknown as number })).toThrow(/INVALID_SPLIT_PLAN|POST_SPLIT_BLOAT/);

    // 3. Valid split MUST conserve ## Notes trailing section AND strip migrated tests/b.test.ts from source preamble contracts
    executeSpecSplit(dir, 'umbrella', basePlan);
    const nextUmb = fs.readFileSync(path.join(dir, 'specrule', 'specs', 'umbrella', 'spec.md'), 'utf8');
    expect(nextUmb.includes('Important domain notes MUST NOT vanish.') && !nextUmb.includes('tests/b.test.ts')).toBe(true);
  });

  it('[S5] blocks active-change conflict on append target and preserves multiline preamble guardrails cleanly', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-p2-'));
    tmpDirs.push(dir);
    initGit(dir);
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'umbrella'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'billing'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'changes', 'c-bill', 'specs', 'billing'), { recursive: true });
    const umbMd = '# Specification: umbrella\n\n<!-- specrule-forbid:\n  /eval\\(/ | Never eval\n-->\n\n## Requirements\n\n### Requirement: Keep\nA\n#### Scenario [S1]: a\n- **WHEN** a\n- **THEN** b\n### Requirement: Move\nB\n#### Scenario [S1]: c\n- **WHEN** c\n- **THEN** d\n### Invariant: inv\n';
    fs.writeFileSync(path.join(dir, 'specrule', 'specs', 'umbrella', 'spec.md'), umbMd, 'utf8');
    fs.writeFileSync(path.join(dir, 'specrule', 'specs', 'billing', 'spec.md'), '# Specification: billing\n\n## Requirements\n\n### Requirement: Old\nOld\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'specrule', 'changes', 'c-bill', 'specs', 'billing', 'spec.md'), '# Delta: billing\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'specrule', 'spec-index.json'), JSON.stringify({ version: 1, updatedAt: '', capabilities: {} }), 'utf8');

    const planned = generateSpecSplitPlan(dir, 'umbrella');
    const plan = {
      planVersion: 1 as const, source: 'umbrella', sourceDigest: planned.plan.sourceDigest,
      targets: [
        { capability: 'umbrella', requirements: ['Keep'], invariants: ['### Invariant: inv'], guardrails: ['<!-- specrule-forbid:\n  /eval\\(/ | Never eval\n-->'] },
        { capability: 'billing', append: true, requirements: ['Move'], invariants: [] }
      ]
    };
    expect(() => executeSpecSplit(dir, 'umbrella', plan)).toThrow(/SPLIT_ACTIVE_CHANGE_CONFLICT/);
    fs.rmSync(path.join(dir, 'specrule', 'changes', 'c-bill'), { recursive: true, force: true });

    executeSpecSplit(dir, 'umbrella', plan);
    const nextUmb = fs.readFileSync(path.join(dir, 'specrule', 'specs', 'umbrella', 'spec.md'), 'utf8');
    expect((nextUmb.match(/-->/g) ?? []).length).toBe(1);
    expect(nextUmb).not.toMatch(/^\s*\/eval\\\(/m);
  });

  it('[S3] resolves monorepo relPrefix in handoff, preserves invariants on unmatched dirty files, and recalls global guardrails across capabilities', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-p3-'));
    tmpDirs.push(repo);
    initGit(repo);
    const app = path.join(repo, 'packages', 'app');
    fs.mkdirSync(path.join(app, 'specrule', 'specs', 'billing'), { recursive: true });
    fs.mkdirSync(path.join(app, 'specrule', 'specs', 'security'), { recursive: true });
    fs.mkdirSync(path.join(app, 'src', 'billing'), { recursive: true });
    fs.writeFileSync(path.join(app, 'specrule', 'config.yaml'), 'version: 1\nlanguage: en\n', 'utf8');
    fs.writeFileSync(path.join(app, 'src', 'billing', 'charge.ts'), 'export const c = 1;\n', 'utf8');
    fs.writeFileSync(path.join(app, 'README.md'), '# App\n', 'utf8');
    fs.writeFileSync(path.join(app, 'specrule', 'specs', 'billing', 'spec.md'), '# Specification: billing\n## Requirements\n### Requirement: Bill\n`src/billing/charge.ts`\n### Invariant: Billing idempotent\n', 'utf8');
    fs.writeFileSync(path.join(app, 'specrule', 'specs', 'security', 'spec.md'), '# Specification: security\n<!-- specrule-forbid: /eval\\(/ | No eval globally -->\n## Requirements\n### Requirement: Sec\nOk\n### Invariant: Security strict\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    // Unmatched README edit must NOT empty invariants
    fs.appendFileSync(path.join(app, 'README.md'), 'note\n', 'utf8');
    const hUnmatched = buildHandoffSummary(app, undefined, 'en');
    expect(hUnmatched.invariants.length).toBeGreaterThan(0);

    // Monorepo dirty file in billing MUST match [billing] AND recall global security eval( guardrail
    fs.appendFileSync(path.join(app, 'src', 'billing', 'charge.ts'), '// edit\n', 'utf8');
    const hMonorepo = buildHandoffSummary(app, undefined, 'en');
    expect(hMonorepo.invariants.some((i) => i.includes('[billing]'))).toBe(true);
    expect(hMonorepo.activeGuardrails.some((g) => g.includes('eval'))).toBe(true);
    expect(hMonorepo.contextHint).toContain('src/billing/charge.ts');
  });
});
