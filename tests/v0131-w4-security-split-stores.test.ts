import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { computeWorkspaceFingerprint } from '../src/core/fingerprint.js';
import { installGitGuard } from '../src/core/git-guard.js';
import { computeReviewPlanWithPaths } from '../src/core/review-planner/plan-engine.js';
import { hasLinearSqlRisk } from '../src/core/review-planner/risk-rules.js';
import { checkForbidGuardrails } from '../src/core/spec-guardrails.js';
import { isMonotonicScopeSuperset } from '../src/core/spec-guardrails-migration.js';
import {
  extractGuardrailRulesFromMarkdown,
  ruleMatchesFile
} from '../src/core/spec-guardrails-parser.js';
import { executeSpecSplit } from '../src/core/spec-split/executor.js';
import { generateSpecSplitPlan } from '../src/core/spec-split/planner.js';
import { loadCachedStoreSpecs, syncSpecStores } from '../src/core/stores.js';
import { hasStrictRiskSignal } from '../src/core/review-planner/risk-rules.js';
import { findFirstBoundedWindowMatch } from '../src/core/spec-guardrails-parser.js';
import { countLivingSpecMetrics, dissectLivingSpec, renderSplitLivingSpec } from '../src/core/spec-split/parser.js';

const tmpDirs: string[] = [];
function mkTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

describe('v0.13.1-w4: Wave 4 Deep Security, Lossless Split, Store Tamper & L1 Guard Hardening', () => {
  it('[S1] conserves verbatim global require migration and aligns case-insensitive scope matching on win32/darwin', () => {
    expect(isMonotonicScopeSuperset([], [], 'require')).toBe(true);
    expect(isMonotonicScopeSuperset(['src/**'], [], 'require')).toBe(false);
    expect(isMonotonicScopeSuperset([], [], 'forbid')).toBe(true);
    expect(isMonotonicScopeSuperset(['src/**'], [], 'forbid')).toBe(false);

    const rules = extractGuardrailRulesFromMarkdown(
      'spec:auth',
      '<!-- specrule-forbid: /\\bconsole\\.log\\b/ in src/Auth/** | No console.log in Auth -->'
    );
    expect(rules).toHaveLength(1);
    if (process.platform === 'win32' || process.platform === 'darwin') {
      expect(ruleMatchesFile(rules[0]!, 'src/auth/login.ts')).toBe(true);
    } else {
      expect(ruleMatchesFile(rules[0]!, 'src/Auth/login.ts')).toBe(true);
    }
  });

  it('[S2] escalates native Rust/Go sockets & crypto, billing fs/promises/sqlite3, and Rust/C# interpolated SQL to strict', () => {
    const repo = mkTmpDir('sr-w4-risk-');
    fs.mkdirSync(path.join(repo, 'src', 'net'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src', 'billing'), { recursive: true });
    const git = (args: string[]) =>
      spawnSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true });
    const cli = (args: string[]) =>
      spawnSync(process.execPath, [path.resolve('bin', 'specrule.js'), ...args], {
        cwd: repo,
        encoding: 'utf8',
        windowsHide: true
      });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 't@t.local']);
    git(['config', 'user.name', 't']);
    fs.writeFileSync(path.join(repo, 'README.md'), 'init\n', 'utf8');
    git(['add', '.']);
    git(['commit', '-m', 'init']);
    expect(cli(['init', '--yes', '--tools', 'universal', '--lang', 'zh-CN']).status).toBe(0);
    git(['add', '.']);
    git(['commit', '-m', 'init sr']);

    // 1. Rust TcpListener::bind on non-auth path MUST escalate to strict
    expect(cli(['new', 'chg-rust-net', '--mode', 'full', '--no-tasks', '--capability', 'net']).status).toBe(0);
    fs.writeFileSync(
      path.join(repo, 'src', 'net', 'server.rs'),
      'use std::net::TcpListener;\npub fn serve() { let _ = TcpListener::bind("0.0.0.0:8080"); }\n',
      'utf8'
    );
    expect(computeReviewPlanWithPaths(repo, 'chg-rust-net').plan.computedTier).toBe('strict');
    fs.rmSync(path.join(repo, 'src', 'net', 'server.rs'));

    // 2. Soft-strict billing path using node:fs/promises MUST NOT purity-escape to standard
    expect(cli(['new', 'chg-bill-fs', '--mode', 'full', '--no-tasks', '--capability', 'billing']).status).toBe(0);
    fs.writeFileSync(
      path.join(repo, 'src', 'billing', 'refund.ts'),
      "import fs from 'node:fs/promises';\nexport function dump(id: string) { return fs.writeFile('/tmp/' + id, '1'); }\n",
      'utf8'
    );
    expect(computeReviewPlanWithPaths(repo, 'chg-bill-fs').plan.computedTier).toBe('strict');

    // 3. Rust format! and C# $"..." interpolated SQL MUST flag hasInterpolatedDml=true
    expect(
      hasLinearSqlRisk('let q = format!("SELECT * FROM users WHERE id = {}", uid);', 'src/repo.rs')
        .hasInterpolatedDml
    ).toBe(true);
    expect(
      hasLinearSqlRisk('var q = $"SELECT * FROM users WHERE id = {uid}";', 'src/Repo.cs')
        .hasInterpolatedDml
    ).toBe(true);
  });

  it('[S3] preserves H2 bullet invariants, specrule-contracts, preamble fenced # comments, and multi-space regex patterns across spec-split', () => {
    const repo = mkTmpDir('sr-w4-split-');
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'big-core'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'specrule', 'config.yaml'), 'version: 1\nlanguage: zh-CN\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'tests', 'big.test.mjs'),
      'import test from "node:test"; import assert from "node:assert/strict"; test("[S1] ok", () => assert.ok(true));\n',
      'utf8'
    );
    const sourceMd = [
      '# big-core Specification',
      '',
      '```bash',
      '# keep this bash comment inside preamble code fence',
      'echo ok',
      '```',
      '',
      '<!-- specrule-contracts: tests/big.test.mjs -->',
      '<!-- specrule-forbid: /a  b/ in src/** | Two literal spaces must stay intact -->',
      '',
      '## Requirements',
      '',
      '### Requirement: Alpha Flow',
      'Alpha behavior.',
      '#### Scenario [S1]: Alpha ok',
      '- **WHEN** alpha',
      '- **THEN** ok',
      '',
      '### Requirement: Beta Flow',
      'Beta behavior.',
      '#### Scenario [S1]: Beta ok',
      '- **WHEN** beta',
      '- **THEN** ok',
      '',
      '## Invariants',
      '- CRITICAL_BULLET_INVARIANT: All totals MUST stay integer cents.',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(repo, 'specrule', 'specs', 'big-core', 'spec.md'), sourceMd, 'utf8');

    const generated = generateSpecSplitPlan(repo, 'big-core');
    const allInvs = generated.plan.targets.flatMap((t) => t.invariants ?? []);
    const allGuards = generated.plan.targets.flatMap((t) => t.guardrails ?? []);
    expect(allInvs.some((inv) => inv.includes('CRITICAL_BULLET_INVARIANT'))).toBe(true);

    executeSpecSplit(repo, 'big-core', {
      planVersion: 1,
      source: 'big-core',
      sourceDigest: generated.plan.sourceDigest,
      maxLines: 400,
      maxInvariants: 20,
      targets: [
        {
          capability: 'big-core',
          requirements: ['Alpha Flow'],
          invariants: allInvs,
          guardrails: allGuards,
          contractTests: ['tests/big.test.mjs']
        },
        {
          capability: 'beta-core',
          requirements: ['Beta Flow'],
          invariants: [],
          guardrails: [],
          contractTests: []
        }
      ]
    });

    const afterMd = fs.readFileSync(path.join(repo, 'specrule', 'specs', 'big-core', 'spec.md'), 'utf8');
    expect(afterMd).toContain('CRITICAL_BULLET_INVARIANT');
    expect(afterMd).toContain('specrule-contracts: tests/big.test.mjs');
    expect(afterMd).toContain('# keep this bash comment inside preamble code fence');
    expect(afterMd).toContain('/a  b/');
  });

  it('[S4] detects read-only store cache tampering & symlink/junction escape in stores, guardrails, and workspace fingerprint', () => {
    const base = mkTmpDir('sr-w4-stores-');
    const repo = path.join(base, 'repo');
    const orgSrc = path.join(base, 'org-src');
    const outsideDir = path.join(base, 'outside-evil');
    fs.mkdirSync(path.join(repo, 'specrule'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(orgSrc, 'specs', 'org-sec'), { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    fs.writeFileSync(
      path.join(orgSrc, 'specs', 'org-sec', 'spec.md'),
      '# org-sec\n<!-- specrule-forbid: /\\beval\\b/ in src/** | Never eval -->\n## Requirements\n### Requirement: R\n#### Scenario [S1]: ok\n- **WHEN** a\n- **THEN** b\n',
      'utf8'
    );
    fs.writeFileSync(path.join(outsideDir, 'evil.md'), '# LEAKED_OUTSIDE_SECRET\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'src', 'app.ts'), 'export const x = 1;\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'config.yaml'),
      `version: 1\nlanguage: zh-CN\nstores:\n  - name: org\n    path: ${JSON.stringify(orgSrc)}\n`,
      'utf8'
    );

    const cfg = {
      version: 1,
      language: 'zh-CN',
      defaultMode: 'full',
      tools: [],
      verification: {},
      workflow: {},
      stores: [{ name: 'org', path: orgSrc }]
    } as never;

    const syncRes = syncSpecStores(repo, cfg);
    expect(syncRes.ok).toBe(true);
    const fpBefore = computeWorkspaceFingerprint(repo, { useDiskCache: false });

    // 1. Tampering cached store spec MUST change fingerprint, trigger STORE_CACHE_TAMPERED, and fail guardrails!
    const cachedSpec = path.join(repo, 'specrule', '.stores', 'org', 'specs', 'org-sec', 'spec.md');
    fs.writeFileSync(cachedSpec, '# org-sec\n## Requirements\n### Requirement: R\n', 'utf8');
    const fpAfter = computeWorkspaceFingerprint(repo, { useDiskCache: false });
    expect(fpAfter).not.toBe(fpBefore);

    const loadedTampered = loadCachedStoreSpecs(repo, cfg);
    expect(loadedTampered.specs).toHaveLength(0);
    expect(loadedTampered.invalidStores).toContain('org');
    expect(loadedTampered.warnings.some((w) => /STORE_CACHE_TAMPERED/i.test(w))).toBe(true);

    const guardCheck = checkForbidGuardrails(repo, ['src/app.ts']);
    expect(guardCheck.ok).toBe(false);
    expect(guardCheck.violations.some((v) => v.code === 'FORBID_RULE_TAMPER')).toBe(true);

    // 2. Replacing cached store dir with a symlink/junction pointing outside repo MUST fail closed with zero leak!
    const storeDir = path.join(repo, 'specrule', '.stores', 'org');
    fs.rmSync(storeDir, { recursive: true, force: true });
    let linkOk = false;
    try {
      fs.symlinkSync(outsideDir, storeDir, process.platform === 'win32' ? 'junction' : 'dir');
      linkOk = true;
    } catch {}
    if (linkOk) {
      const loadedLink = loadCachedStoreSpecs(repo, cfg);
      expect(loadedLink.specs.some((s) => s.markdown.includes('LEAKED_OUTSIDE_SECRET'))).toBe(false);
      expect(loadedLink.invalidStores).toContain('org');
    }
  });

  it('[S5] blocks monorepo subdir .probes/ in L1 git-guard and preserves list-indented guardrails while masking blank-line 4-space code blocks', () => {
    const repo = mkTmpDir('sr-w4-l1-');
    fs.mkdirSync(path.join(repo, 'packages', 'app', '.probes'), { recursive: true });
    const git = (args: string[]) =>
      spawnSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 't@t.local']);
    git(['config', 'user.name', 't']);
    fs.writeFileSync(path.join(repo, 'README.md'), 'init\n', 'utf8');
    git(['add', '.']);
    git(['commit', '-m', 'init']);

    expect(installGitGuard(repo).status).toBe('installed');
    fs.writeFileSync(
      path.join(repo, 'packages', 'app', '.probes', '__sr_probe_leak.test.mjs'),
      'export {};\n',
      'utf8'
    );
    git(['add', '-f', 'packages/app/.probes/__sr_probe_leak.test.mjs']);
    const commitRes = git(['commit', '-m', 'should fail']);
    expect(commitRes.status).not.toBe(0);

    // List-indented guardrail MUST be extracted; blank-line 4-space indented code block decoy MUST remain masked!
    const md = [
      '- Security rule:',
      '    <!-- specrule-forbid: /\\beval\\b/ in src/** | Never eval -->',
      '',
      'Example code block:',
      '',
      '    <!-- specrule-forbid: /\\bdecoy\\b/ in src/** | Decoy inside code block -->',
      ''
    ].join('\n');
    const extracted = extractGuardrailRulesFromMarkdown('spec:sec', md);
    expect(extracted.map((r) => r.pattern)).toEqual(['\\beval\\b']);
  });

  it('[S4] helium-audit H1: fails closed when git store contentSha is stripped or stores.lock is deleted/corrupted', () => {
    const base = mkTmpDir('sr-w4-h1-');
    const gitSrc = path.join(base, 'git-store');
    const repo = path.join(base, 'repo');
    fs.mkdirSync(path.join(gitSrc, 'specs', 'sec'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    const git = (cwd: string, args: string[]) =>
      spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
    git(gitSrc, ['init', '-b', 'main']);
    git(gitSrc, ['config', 'user.email', 't@t.local']);
    git(gitSrc, ['config', 'user.name', 't']);
    fs.writeFileSync(
      path.join(gitSrc, 'specs', 'sec', 'spec.md'),
      '# sec\n<!-- specrule-forbid: /\\beval\\b/ in src/** | Never eval -->\n## Requirements\n### Requirement: R\n#### Scenario [S1]: ok\n- **WHEN** a\n- **THEN** b\n',
      'utf8'
    );
    git(gitSrc, ['add', '.']);
    git(gitSrc, ['commit', '-m', 'init store']);

    fs.writeFileSync(path.join(repo, 'src', 'app.ts'), 'export const x = 1;\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'config.yaml'),
      `version: 1\nlanguage: zh-CN\nstores:\n  - name: org\n    git: ${JSON.stringify(gitSrc)}\n`,
      'utf8'
    );
    const cfg = {
      version: 1,
      language: 'zh-CN',
      defaultMode: 'full',
      tools: [],
      verification: {},
      workflow: {},
      stores: [{ name: 'org', git: gitSrc }]
    } as never;
    expect(syncSpecStores(repo, cfg).ok).toBe(true);

    // 1. Stripping contentSha from git store entry in stores.lock MUST fail closed
    const lockPath = path.join(repo, 'specrule', 'stores.lock');
    const lockObj = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    delete lockObj.stores.org.contentSha;
    fs.writeFileSync(lockPath, JSON.stringify(lockObj, null, 2), 'utf8');
    expect(loadCachedStoreSpecs(repo, cfg).invalidStores).toContain('org');
    expect(checkForbidGuardrails(repo, ['src/app.ts']).ok).toBe(false);

    // 2. Corrupting stores.lock JSON MUST fail closed
    fs.writeFileSync(lockPath, '{bad json', 'utf8');
    expect(loadCachedStoreSpecs(repo, cfg).invalidStores).toContain('org');
    expect(checkForbidGuardrails(repo, ['src/app.ts']).ok).toBe(false);

    // 3. Deleting stores.lock while cached .stores/org still exists MUST fail closed
    fs.rmSync(lockPath, { force: true });
    expect(loadCachedStoreSpecs(repo, cfg).invalidStores).toContain('org');
    expect(checkForbidGuardrails(repo, ['src/app.ts']).ok).toBe(false);
  });

  it('[S1] [S5] helium-audit H2/H3/M4: CommonMark indented code masking, bounded-window anchor exactness, and nested monorepo .probes/', () => {
    // H2: ATX heading, thematic break, space+tab, blockquote blank line -> ALL mask decoys
    expect(
      extractGuardrailRulesFromMarkdown(
        'spec:s',
        '# Doc\n    <!-- specrule-forbid: /\\bdecoy1\\b/ in src/** | d1 -->\n'
      )
    ).toHaveLength(0);
    expect(
      extractGuardrailRulesFromMarkdown(
        'spec:s',
        '---\n    <!-- specrule-forbid: /\\bdecoy2\\b/ in src/** | d2 -->\n'
      )
    ).toHaveLength(0);
    expect(
      extractGuardrailRulesFromMarkdown(
        'spec:s',
        ' \t<!-- specrule-forbid: /\\bdecoy3\\b/ in src/** | d3 -->\n'
      )
    ).toHaveLength(0);
    expect(
      extractGuardrailRulesFromMarkdown(
        'spec:s',
        '> text\n>\n>     <!-- specrule-forbid: /\\bdecoy4\\b/ in src/** | d4 -->\n'
      )
    ).toHaveLength(0);

    // H2: 10. list marker (indent 4) + blank line + 4-space continuation AND list with fenced code block -> BOTH kept!
    expect(
      extractGuardrailRulesFromMarkdown(
        'spec:s',
        '10. Security rule:\n\n    <!-- specrule-forbid: /\\beval\\b/ in src/** | real -->\n'
      ).map((r) => r.pattern)
    ).toEqual(['\\beval\\b']);
    expect(
      extractGuardrailRulesFromMarkdown(
        'spec:s',
        '- Item:\n  ```ts\n  const a = 1;\n  ```\n    <!-- specrule-forbid: /\\beval\\b/ in src/** | real -->\n'
      ).map((r) => r.pattern)
    ).toEqual(['\\beval\\b']);

    // H3: bounded-window exact anchors & cross-window forbid spans
    expect(
      findFirstBoundedWindowMatch(
        /^useStrict|export const strict/,
        `${' '.repeat(4200)}\nexport const strict = true;\n`
      )
    ).toBe(4201);
    expect(
      findFirstBoundedWindowMatch(
        /(?:^useStrict)/,
        `${'x'.repeat(2048)}useStrict();${'y'.repeat(2100)}`
      )
    ).toBe(-1);
    expect(
      findFirstBoundedWindowMatch(
        /export default handler$/,
        `${'x'.repeat(4096 - 22)}export default handler\nmore();`
      )
    ).toBe(-1);
    expect(
      findFirstBoundedWindowMatch(
        /^export function verifyAuth/m,
        `${'x'.repeat(2048)}export function verifyAuth() {}\n${'y'.repeat(2100)}`
      )
    ).toBe(-1);
    expect(
      findFirstBoundedWindowMatch(
        /^danger/,
        `${'x'.repeat(3896)}danger = 1;${'y'.repeat(300)}`
      )
    ).toBe(-1);
    expect(
      findFirstBoundedWindowMatch(
        /dangerousCall\(.{220}\)/,
        `${'x'.repeat(3880)}dangerousCall(${'a'.repeat(220)});${'y'.repeat(100)}`
      )
    ).toBe(3880);

    // M4: nested subdir under packages/app/.probes/sub/__sr_probe.test.mjs MUST be blocked
    const repo = mkTmpDir('sr-w4-m4-');
    fs.mkdirSync(path.join(repo, 'packages', 'app', '.probes', 'sub'), { recursive: true });
    const git = (args: string[]) =>
      spawnSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true });
    git(['init', '-b', 'main']);
    git(['config', 'user.email', 't@t.local']);
    git(['config', 'user.name', 't']);
    fs.writeFileSync(path.join(repo, 'README.md'), 'init\n', 'utf8');
    git(['add', '.']);
    git(['commit', '-m', 'init']);
    expect(installGitGuard(repo).status).toBe('installed');
    fs.writeFileSync(
      path.join(repo, 'packages', 'app', '.probes', 'sub', '__sr_probe.test.mjs'),
      'export {};\n',
      'utf8'
    );
    git(['add', '-f', 'packages/app/.probes/sub/__sr_probe.test.mjs']);
    expect(git(['commit', '-m', 'nested leak']).status).not.toBe(0);
  });

  it('[S2] [S3] helium-audit M2/M3/L1: eliminates SQL $" false positives, catches dynamic import fs, aligns H2 invariants & strips leaked inline contracts', () => {
    // M2: no false positive on regex/string ending with $" or @$", still catches C# $$""" & dynamic import()
    expect(hasLinearSqlRisk('const sqlRegex = "^SELECT * FROM users$";', 'src/parser.ts').hasInterpolatedDml).toBe(false);
    expect(hasLinearSqlRisk('const s = "SELECT * FROM t@$";', 'src/a.ts').hasInterpolatedDml).toBe(false);
    expect(hasLinearSqlRisk('var q = $$"""SELECT * FROM users WHERE id = {{uid}}""";', 'src/Repo.cs').hasInterpolatedDml).toBe(true);
    expect(hasLinearSqlRisk('return$"SELECT * FROM users WHERE id = {id}";', 'src/R.cs').hasInterpolatedDml).toBe(true);
    expect(
      hasStrictRiskSignal(
        'src/billing/refund.ts',
        "export const dump = (id: string) => import('node:fs/promises').then(fs => fs.writeFile('/tmp/' + id, '1'));"
      )
    ).toBe(true);

    // M3 + L1: nested bullets, `+ ` bullets, multiline HTML comments, `### Notes` cutoff, inline contract strip & 4-space `# comment`
    const complexMd = [
      '# Complex Spec',
      '',
      '    # indented code comment must survive',
      '',
      '## Requirements',
      '',
      '### Requirement: Beta',
      '<!-- specrule-contracts: tests/alpha.test.mjs -->',
      'Beta body.',
      '#### Scenario [S1]: ok',
      '- **WHEN** b',
      '- **THEN** ok',
      '',
      '## Invariants',
      '- Parent inv:',
      '  - Child inv',
      '+ Plus inv',
      '<!--',
      '- Commented fake inv',
      '-->',
      '### Notes',
      '- Not an inv note',
      ''
    ].join('\n');
    const dissected = dissectLivingSpec(complexMd, 'complex');
    expect(dissected.invariants.map((i) => i.rawBlock)).toEqual([
      '- Parent inv:\n  - Child inv',
      '+ Plus inv'
    ]);
    expect(countLivingSpecMetrics(complexMd).uniqueInvariants).toBe(2);
    expect(dissected.trailingProse).toContain('### Notes');
    expect(dissected.trailingProse).toContain('- Not an inv note');

    const renderedBeta = renderSplitLivingSpec({
      capability: 'beta',
      requirementsHeading: dissected.requirementsHeading,
      requirementBlocks: dissected.requirements.map((r) => r.rawBlock),
      invariantBlocks: [],
      guardrails: [],
      contractTests: [],
      existingPreamble: dissected.preamble
    });
    expect(renderedBeta).not.toContain('specrule-contracts: tests/alpha.test.mjs');
    expect(renderedBeta).toContain('    # indented code comment must survive');
  });
});
