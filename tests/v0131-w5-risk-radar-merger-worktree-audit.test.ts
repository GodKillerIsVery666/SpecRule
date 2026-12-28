import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runDoctorChecks } from '../src/commands/doctor.js';
import { runDoctorAutoFix } from '../src/commands/doctor-fix.js';
import { mergeDeltaSpec } from '../src/core/delta-merger.js';
import {
  assertProbeCommandNotReusingOrdinaryTestCmd,
  staticAuditProbeFiles
} from '../src/core/probe-runner/static-audit.js';
import { hasStrictRiskSignal } from '../src/core/review-planner/risk-rules.js';
import { collectActiveGuardrailSummaries } from '../src/core/spec-guardrails.js';
import { formatActiveGuardrailsContextLines } from '../src/core/spec-guardrails-migration.js';
import { matchEntryAgainstTargets } from '../src/core/spec-index/matcher.js';
import {
  globsPotentiallyOverlap,
  parseTaskFileSlices
} from '../src/core/worktree-manager/globs-slices.js';
import {
  detectAuthDeclarationRisk,
  hasLinearSqlRisk
} from '../src/core/review-planner/risk-rules.js';
import { stripCommentsPreservingLiteralsChecked } from '../src/core/lexer.js';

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

describe('v0.13.1-w5: Wave 5 Risk Comment Stripping, Radar Security, Delta Merger, Worktree Globs, Doctor Fix & Probe Audit', () => {
  it('[S1] strips real comments before strict risk scanning while failing closed on truncated hunks and preserving string/template hazards', () => {
    const commentOnly = [
      '// Never uses eval()/Function() or child_process — pure parser',
      '/* Avoid TcpListener::bind here; pure formatter */',
      'export function evalSimpleSum(expr: string) { return Number(expr); }'
    ].join('\n');
    expect(hasStrictRiskSignal('src/reports/export.ts', commentOnly)).toBe(false);
    expect(
      hasStrictRiskSignal('src/reports/export.ts', "import { execFileSync } from 'node:child_process';")
    ).toBe(true);
    expect(
      hasStrictRiskSignal('src/reports/export.ts', 'const s = `// ${eval("1")}`;')
    ).toBe(true);
    expect(
      hasStrictRiskSignal('src/reports/export.ts', 'comment tail */\nconst x = eval(userInput);')
    ).toBe(true);
  });

  it('[S2] blocks symlink/junction read escape in matcher, eliminates export keyword spam, filters scoped guardrails for targetPaths, and preserves regex spaces in display', () => {
    const baseDir = mkTmpDir('sr-w5-s2-');
    const repo = path.join(baseDir, 'repo');
    const outside = path.join(baseDir, 'outside');
    fs.mkdirSync(path.join(repo, 'src', 'discounts'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'ledger-mega'), { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, 'data.ts'), 'export const uniqueleaksymbol999 = 1;\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'src', 'discounts', 'calc.mjs'), 'export function f() { return 1; }\n', 'utf8');

    let linkOk = false;
    try {
      fs.symlinkSync(outside, path.join(repo, 'src', 'discounts', 'extdir'), process.platform === 'win32' ? 'junction' : 'dir');
      linkOk = true;
    } catch {}

    if (linkOk) {
      const outsideHit = matchEntryAgainstTargets(
        {
          capability: 'unrelated-cap',
          specPath: 'specrule/specs/unrelated-cap/spec.md',
          paths: [],
          aliases: [],
          dirPrefixes: [],
          keywords: ['uniqueleaksymbol999'],
          invariants: [],
          contractTests: [],
          recentDecisions: [],
          updatedAt: ''
        },
        ['src/discounts/extdir/data.ts'],
        ['src/discounts/extdir/data.ts'],
        new Set(['discounts', 'extdir', 'data']),
        repo
      );
      expect(outsideHit).toBeNull();
    }

    const exportHit = matchEntryAgainstTargets(
      {
        capability: 'reports-core',
        specPath: 'specrule/specs/reports-core/spec.md',
        paths: ['src/reports/export.mjs'],
        aliases: [],
        dirPrefixes: ['src/reports/'],
        keywords: ['export', 'reports'],
        invariants: [],
        contractTests: [],
        recentDecisions: [],
        updatedAt: ''
      },
      ['src/discounts/calc.mjs'],
      ['src/discounts/calc.mjs'],
      new Set(['discounts', 'calc']),
      repo
    );
    expect(exportHit).toBeNull();

    fs.writeFileSync(path.join(repo, 'specrule', 'config.yaml'), 'version: 1\nlanguage: zh-CN\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'ledger-mega', 'spec.md'),
      '# ledger-mega\n<!-- specrule-forbid: /a  b/ in src/ledger/** | Two spaces -->\n## Requirements\n### Requirement: R\n#### Scenario [S1]: ok\n- **WHEN** a\n- **THEN** b\n',
      'utf8'
    );
    const summaries = collectActiveGuardrailSummaries(repo, new Set(['ledger-mega']), ['src/discounts/calc.mjs']);
    expect(summaries.some((s) => s.scopes.includes('src/ledger/**'))).toBe(false);

    const formatted = formatActiveGuardrailsContextLines(
      [
        {
          kind: 'forbid',
          capability: 'ledger-mega',
          source: 'spec:ledger-mega',
          pattern: 'a  b',
          flags: '',
          scopes: ['src/ledger/**'],
          reason: 'Two spaces'
        }
      ],
      true
    ).join('\n');
    expect(formatted).toContain('/a  b/');
  });

  it('[S3] deduplicates fenced invariant blocks losslessly, strips list-indented migrate-contract directives, and deduplicates case-variant guardrails on win32/darwin', () => {
    const baseMd = [
      '# auth Specification',
      '<!-- specrule-forbid: /\\beval\\(/ in src/Auth/** | No eval -->',
      '## Requirements',
      '### Requirement: Login',
      'Login flow.',
      '#### Scenario [S1]: ok',
      '- **WHEN** ok',
      '- **THEN** ok',
      '',
      '### Invariant: Fenced Inv',
      '```ts',
      'const MUST_STAY = true;',
      '```',
      ''
    ].join('\n');

    const deltaMd = [
      '# Delta: auth',
      '<!-- specrule-forbid: /\\beval\\(/ in src/auth/** | No eval -->',
      '## ADDED Requirements',
      '### Requirement: Logout',
      '- Contract update:',
      '    <!-- specrule-migrate-contract: tests/old.test.ts -> tests/new.test.ts | refactored -->',
      'Logout flow.',
      '#### Scenario [S1]: ok',
      '- **WHEN** logout',
      '- **THEN** ok',
      '',
      '### Invariant: Fenced Inv',
      '```ts',
      'const MUST_STAY = true;',
      '```',
      ''
    ].join('\n');

    const merged = mergeDeltaSpec(baseMd, deltaMd, 'auth');
    expect(merged.errors).toHaveLength(0);
    expect((merged.mergedMarkdown.match(/### Invariant: Fenced Inv/g) ?? []).length).toBe(1);
    expect((merged.mergedMarkdown.match(/const MUST_STAY = true;/g) ?? []).length).toBe(1);
    expect(merged.mergedMarkdown).not.toContain('specrule-migrate-contract');
    if (process.platform === 'win32' || process.platform === 'darwin') {
      expect((merged.mergedMarkdown.match(/specrule-forbid:/g) ?? []).length).toBe(1);
    }
  });

  it('[S4] normalizes dot-dot segments and directory containment in worktree globs and parses multi [files:] ignoring backtick decoys', () => {
    expect(globsPotentiallyOverlap('src/x/../auth/login.ts', 'src/auth/login.ts')).toBe(true);
    expect(globsPotentiallyOverlap('src/auth', 'src/auth/login.ts')).toBe(true);
    const slices = parseTaskFileSlices(
      '- [ ] Task 1 mention `[files: src/decoy.ts]` real [files: src/a.ts] and [files: src/b.ts]\n'
    );
    expect(slices).toHaveLength(1);
    expect(slices[0]!.files).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('[S5] fails closed in doctor --fix on semantic configErrors and refuses symlinked adapter/skills directories', () => {
    const baseDir = mkTmpDir('sr-w5-s5-');
    const repo = path.join(baseDir, 'repo');
    const outside = path.join(baseDir, 'outside-adapter');
    fs.mkdirSync(repo, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'w5@t.local'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'W5'], { cwd: repo, stdio: 'ignore' });
    fs.writeFileSync(path.join(repo, 'README.md'), 'init\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });
    expect(
      spawnSync(process.execPath, [path.resolve('bin', 'specrule.js'), 'init', '--yes', '--tools', 'claude'], {
        cwd: repo,
        encoding: 'utf8',
        windowsHide: true
      }).status
    ).toBe(0);

    const cfgPath = path.join(repo, 'specrule', 'config.yaml');
    const goodCfg = fs.readFileSync(cfgPath, 'utf8');
    fs.writeFileSync(cfgPath, 'version: 1\nlanguage: zh-CN\ntools:\n  - claude\nworkflow:\n  riskGlobs: "bad-scalar"\n', 'utf8');
    const semRes = runDoctorAutoFix(repo, runDoctorChecks);
    expect(semRes.errors.length).toBeGreaterThan(0);

    // Restore valid config and symlink .claude -> outside
    fs.writeFileSync(cfgPath, goodCfg, 'utf8');
    const claudeDir = path.join(repo, '.claude');
    fs.rmSync(claudeDir, { recursive: true, force: true });
    let juncOk = false;
    try {
      fs.symlinkSync(outside, claudeDir, process.platform === 'win32' ? 'junction' : 'dir');
      juncOk = true;
    } catch {}
    if (juncOk) {
      const linkRes = runDoctorAutoFix(repo, runDoctorChecks);
      expect(linkRes.errors.some((e) => /SYMLINK/i.test(e))).toBe(true);
      expect(fs.readdirSync(outside)).toHaveLength(0);
    }
  });

  it('[S6] blocks shell-comment testCommand reuse, empty-assertion probe cases, unknown alphanumeric tags, and symlinked probe dirs', () => {
    const baseDir = mkTmpDir('sr-w5-s6-');
    const repo = path.join(baseDir, 'repo');
    const outside = path.join(baseDir, 'outside');
    const chgDir = path.join(repo, 'specrule', 'changes', 'c1');
    const probesDir = path.join(chgDir, '.probes');
    fs.mkdirSync(path.join(chgDir, 'specs', 'demo'), { recursive: true });
    fs.mkdirSync(probesDir, { recursive: true });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(repo, 'specrule', 'config.yaml'), 'version: 1\nverification:\n  testCommand: "npm test"\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'src', 'app.ts'), 'export function add(a: number, b: number) { return a + b; }\n', 'utf8');
    fs.writeFileSync(
      path.join(chgDir, 'specs', 'demo', 'spec.md'),
      '# Delta\n## ADDED Requirements\n### Requirement: Add\n#### Scenario [S1]: add\n- **WHEN** a\n- **THEN** b\n',
      'utf8'
    );

    expect(() =>
      assertProbeCommandNotReusingOrdinaryTestCmd(
        { verification: { testCommand: 'npm test' } } as never,
        'npm test # .probes',
        ['specrule/changes/c1/.probes/__sr_probe.test.ts'],
        0
      )
    ).toThrow(/PROBE_INVALID/);

    const pEmpty = 'specrule/changes/c1/.probes/__sr_probe_empty.test.ts';
    fs.writeFileSync(
      path.join(repo, pEmpty),
      'import { test, expect } from "vitest";\nimport { add } from "../../../../src/app.js";\ntest("[S1] empty", () => { add(1, 2); });\ntest("[S1] double", () => { expect(add(1, 2)).toBe(3); expect(add(2, 3)).toBe(5); });\n',
      'utf8'
    );
    expect(() => staticAuditProbeFiles(repo, chgDir, [pEmpty])).toThrow(/PROBE_INVALID/);

    const pTag = 'specrule/changes/c1/.probes/__sr_probe_tag.test.ts';
    fs.writeFileSync(
      path.join(repo, pTag),
      'import { test, expect } from "vitest";\nimport { add } from "../../../../src/app.js";\ntest("[S1] [S1a] fake", () => { expect(add(1, 2)).toBe(3); });\ntest("[S1] ok", () => { expect(add(2, 3)).toBe(5); });\n',
      'utf8'
    );
    expect(() => staticAuditProbeFiles(repo, chgDir, [pTag])).toThrow(/PROBE_TAG_UNSPECIFIED/);

    let juncOk = false;
    try {
      fs.symlinkSync(outside, path.join(probesDir, 'extj'), process.platform === 'win32' ? 'junction' : 'dir');
      juncOk = true;
    } catch {}
    if (juncOk) {
      fs.writeFileSync(
        path.join(outside, '__sr_probe_ext.test.ts'),
        'import { test, expect } from "vitest";\nimport { add } from "../../../../../src/app.js";\ntest("[S1] a", () => { expect(add(1,1)).toBe(2); });\ntest("[S1] b", () => { expect(add(1,2)).toBe(3); });\n',
        'utf8'
      );
      expect(() =>
        staticAuditProbeFiles(repo, chgDir, ['specrule/changes/c1/.probes/extj/__sr_probe_ext.test.ts'])
      ).toThrow(/PROBE_INVALID/);
    }
  });

  it('[S1] [S2] [S3] helium-audit H2/H3/M2/M3/M4/M6/L1/L2/L4: nested unclosed block comment, unclosed quote, SQL/auth hunk fallback, non-prod guardrails, string-stripped matcher, and equal-length mask', () => {
    // H2: Rust/Kotlin unclosed nested block comment, non-Rust unclosed single quote, C# 4-quote & Rust raw unclosed
    expect(hasStrictRiskSignal('src/lib.rs', '/* outer\nlet k = ring::hmac::Key::new();\n/* inner */')).toBe(true);
    expect(hasStrictRiskSignal('src/App.kt', '/* outer\neval(input)\n/* inner */')).toBe(true);
    expect(hasStrictRiskSignal('src/app.ts', "const s = 'unclosed /*\nconst x = eval(userInput);\n// */")).toBe(true);
    expect(stripCommentsPreservingLiteralsChecked('var s = """"unclosed """', 'c-family', { isCSharp: true }).safe).toBe(false);
    expect(stripCommentsPreservingLiteralsChecked('let s = r#"unclosed #', 'c-family', { isRust: true }).safe).toBe(false);
    // L4a: TS @"..." is NOT C# verbatim multiline string
    expect(hasStrictRiskSignal('src/app.ts', 'const x = @"a\\n" + /* real */ eval(z);')).toBe(true);

    // H3: SQL & auth risk fail closed on truncated block comment
    expect(hasLinearSqlRisk('/* truncated\nDELETE FROM users WHERE id = ${id};', 'src/repo.ts').hasInterpolatedDml).toBe(true);
    expect(
      detectAuthDeclarationRisk(
        '/* truncated\nexport function authorizeOrder(u, tenantId) { return u.tenantId === tenantId; }',
        'src/order.ts'
      ).hasAuthDecl
    ).toBe(true);

    // M2 + L1: non-production targetPaths suppress production guardrails; preserve leading/trailing spaces and \t in display
    const repo = mkTmpDir('sr-w5-h-m2-');
    fs.mkdirSync(path.join(repo, 'specrule', 'specs', 'ledger-mega'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src', 'discounts'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'specrule', 'config.yaml'), 'version: 1\nlanguage: zh-CN\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'specrule', 'specs', 'ledger-mega', 'spec.md'),
      '# ledger-mega\n<!-- specrule-forbid: /a  b/ in src/ledger/** | Two spaces -->\n## Requirements\n### Requirement: R\n#### Scenario [S1]: ok\n- **WHEN** a\n- **THEN** b\n',
      'utf8'
    );
    expect(collectActiveGuardrailSummaries(repo, new Set(['ledger-mega']), ['docs/a.md'])).toEqual([]);
    const fmt = formatActiveGuardrailsContextLines(
      [{ kind: 'forbid', capability: 'c', source: 'spec:c', pattern: ' foo\tb ', flags: '', scopes: [], reason: 'r' }],
      true
    ).join('\n');
    expect(fmt).toContain('/ foo\\tb /');

    // M6: matcher ignores symbols inside string literals and matches `_leadingUnder` identifiers
    fs.writeFileSync(path.join(repo, 'src', 'discounts', 'strhit.ts'), 'export const msg = "specialsymbolxyz"; export const _leadingUnder = 1;\n', 'utf8');
    expect(
      matchEntryAgainstTargets(
        { capability: 'other', specPath: 'specrule/specs/other/spec.md', paths: [], aliases: [], dirPrefixes: [], keywords: ['specialsymbolxyz'], invariants: [], contractTests: [], recentDecisions: [], updatedAt: '' },
        ['src/discounts/strhit.ts'],
        ['src/discounts/strhit.ts'],
        new Set(['discounts', 'strhit']),
        repo
      )
    ).toBeNull();
    expect(
      matchEntryAgainstTargets(
        { capability: 'other', specPath: 'specrule/specs/other/spec.md', paths: [], aliases: [], dirPrefixes: [], keywords: ['_leadingUnder'], invariants: [], contractTests: [], recentDecisions: [], updatedAt: '' },
        ['src/discounts/strhit.ts'],
        ['src/discounts/strhit.ts'],
        new Set(['discounts', 'strhit']),
        repo
      )
    ).toContain('_leadingUnder');

    // M3 + M4 + L2: fenced invariant stops before blank-line unrelated bullets; backticks never pair across fenced blocks; duplicate scopes dedup
    const mdA = [
      '# auth Specification',
      '<!-- specrule-forbid: /\\beval\\(/ in src/a/**, src/a/** | No eval -->',
      '## Requirements',
      '### Requirement: A',
      'Body `stray',
      '```ts',
      'const x = 1;',
      '```',
      '<!-- specrule-migrate-contract: tests/old.test.ts -> tests/new.test.ts | moved -->',
      'after `stray2',
      '#### Scenario [S1]: a',
      '- **WHEN** a',
      '- **THEN** b',
      '',
      '### Invariant: Dup',
      '```ts',
      'const keep = 1;',
      '```',
      '',
      '- UNRELATED trailing bullet note',
      ''
    ].join('\n');
    const mdDelta = [
      '# Delta: auth',
      '<!-- specrule-forbid: /\\beval\\(/ in src/a/** | No eval -->',
      '## ADDED Requirements',
      '### Requirement: B',
      'Body B.',
      '#### Scenario [S1]: b',
      '- **WHEN** b',
      '- **THEN** c',
      '',
      '### Invariant: Dup',
      '```ts',
      'const keep = 1;',
      '```',
      ''
    ].join('\n');
    const merged = mergeDeltaSpec(mdA, mdDelta, 'auth');
    expect(merged.mergedMarkdown).not.toContain('specrule-migrate-contract');
    expect(merged.mergedMarkdown).toContain('- UNRELATED trailing bullet note');
    expect((merged.mergedMarkdown.match(/specrule-forbid:/g) ?? []).length).toBe(1);
  });

  it('[S4] [S6] helium-audit H1/H4/H5/H6/M5/L3: exact dir-vs-wildcard overlap, quoted/escaped task slices, lexical line-cap, compound probe cmd, tech tags & Rust/Java attrs', () => {
    // H6 + L3: dir vs wildcard overlap + quoted paths + `\\` before backtick
    expect(globsPotentiallyOverlap('src/auth', 'src/a*/login.ts')).toBe(true);
    expect(globsPotentiallyOverlap('src/auth', 'src/*/sub/*.ts')).toBe(true);
    expect(globsPotentiallyOverlap('src/auth', '**/login.ts')).toBe(true);
    expect(globsPotentiallyOverlap('src/auth', 'src/auth2/*.ts')).toBe(false);
    // Blind-probe catch: dotted dir (`src/auth.v2`) MUST overlap `src/auth.v2/*.ts` & `src/auth.*/login.ts`, while concrete `.mjs` file MUST NOT overlap `**/helper.mjs`
    expect(globsPotentiallyOverlap('src/auth.v2', 'src/auth.v2/*.ts')).toBe(true);
    expect(globsPotentiallyOverlap('src/auth.v2', 'src/auth.*/login.ts')).toBe(true);
    expect(globsPotentiallyOverlap('tests/merged-fee.test.mjs', '**/helper.mjs')).toBe(false);
    const parsedL3 = parseTaskFileSlices(
      '- [ ] Task \\\\`[files: "src/decoy.ts"]` [files: "src/a.ts", \'src/b.ts\']\n'
    );
    expect(parsedL3[0]?.files).toEqual(['src/a.ts', 'src/b.ts']);

    // H5: compound shell/PowerShell/cmd decoy tails blocked
    for (const cmd of [
      'npm test && echo .probes',
      'npm test; true .probes',
      'npm test <# .probes #>',
      'npm test & rem .probes'
    ]) {
      expect(() =>
        assertProbeCommandNotReusingOrdinaryTestCmd(
          { verification: { testCommand: 'npm test' } } as never,
          cmd,
          ['specrule/changes/c1/.probes/__sr_probe.test.ts'],
          0
        )
      ).toThrow(/PROBE_INVALID/);
    }

    // H1 + H4 + M5: string `/*` cannot bypass 150-line cap; `[UTF8]`/`[SHA256]`/`[HTTP2]` allowed; Rust #[test]\n#[should_panic] & Java @Test(expected=...) pass
    const repo = mkTmpDir('sr-w5-h-s6-');
    const chgDir = path.join(repo, 'specrule', 'changes', 'c1');
    const probesDir = path.join(chgDir, '.probes');
    fs.mkdirSync(path.join(chgDir, 'specs', 'demo'), { recursive: true });
    fs.mkdirSync(probesDir, { recursive: true });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'specrule', 'config.yaml'), 'version: 1\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'src', 'app.ts'), 'export const add = (a: number, b: number) => a + b;\n', 'utf8');
    fs.writeFileSync(
      path.join(chgDir, 'specs', 'demo', 'spec.md'),
      '# Delta\n## ADDED Requirements\n### Requirement: Add\n#### Scenario [S1]: add\n- **WHEN** a\n- **THEN** b\n',
      'utf8'
    );

    const bloatRel = 'specrule/changes/c1/.probes/__sr_probe_bloat.test.ts';
    const filler = Array.from({ length: 160 }, (_, idx) => `const v${idx} = add(${idx}, 1);`).join('\n');
    fs.writeFileSync(
      path.join(repo, bloatRel),
      `import { test, expect } from "vitest";\nimport { add } from "../../../../src/app.js";\nconst g = "src/auth/*";\n${filler}\ntest("[S1] a", () => { expect(add(1, 2)).toBe(3); });\ntest("[S1] b", () => { expect(add(2, 3)).toBe(5); });\n`,
      'utf8'
    );
    expect(() => staticAuditProbeFiles(repo, chgDir, [bloatRel])).toThrow(/PROBE_TOO_LARGE/);

    const techRel = 'specrule/changes/c1/.probes/__sr_probe_tech.test.ts';
    fs.writeFileSync(
      path.join(repo, techRel),
      'import { test, expect } from "vitest";\nimport { add } from "../../../../src/app.js";\ntest("[S1] [UTF8] [SHA256] [HTTP2] [V1] a", () => { expect(add(1, 2)).toBe(3); });\ntest("[S1] [BASE64] [RFC7519] b", () => { expect(add(2, 3)).toBe(5); });\n',
      'utf8'
    );
    expect(staticAuditProbeFiles(repo, chgDir, [techRel]).caseCount).toBe(2);

    const rustRel = 'specrule/changes/c1/.probes/__sr_probe_rust.rs';
    fs.writeFileSync(
      path.join(repo, rustRel),
      'use my_crate::src_fn;\n#[test]\n#[should_panic]\nfn test_s1_panics() { src_fn(1); }\n#[test]\nfn test_s1_ok() { assert_eq!(src_fn(2), 2); }\n',
      'utf8'
    );
    expect(staticAuditProbeFiles(repo, chgDir, [rustRel]).caseCount).toBe(2);

    // Round-2 Helium audit: `// #[should_panic]` comment in TS MUST NOT bypass emptyBlock; `::`/`cat` cmd tails blocked; `[H1]` allowed
    const fakeCommentAttrRel = 'specrule/changes/c1/.probes/__sr_probe_fake_attr.test.ts';
    fs.writeFileSync(
      path.join(repo, fakeCommentAttrRel),
      'import { test, expect } from "vitest";\nimport { add } from "../../../../src/app.js";\n// #[should_panic]\ntest("[S1] [H1] empty", () => { add(1, 2); });\ntest("[S1] ok", () => { expect(add(2, 3)).toBe(5); });\n',
      'utf8'
    );
    expect(() => staticAuditProbeFiles(repo, chgDir, [fakeCommentAttrRel])).toThrow(/PROBE_INVALID/);
    for (const cmd of ['npm test & :: .probes', 'npm test | cat .probes']) {
      expect(() =>
        assertProbeCommandNotReusingOrdinaryTestCmd(
          { verification: { testCommand: 'npm test' } } as never,
          cmd,
          ['specrule/changes/c1/.probes/__sr_probe.test.ts'],
          0
        )
      ).toThrow(/PROBE_INVALID/);
    }
  });
});
