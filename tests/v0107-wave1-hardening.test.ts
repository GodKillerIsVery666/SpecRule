import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runToolsCommand } from '../src/commands/tools.js';
import { createDefaultConfig, loadConfig } from '../src/core/config.js';
import {
  findMatchingBraceEnd,
  stripCommentsAndStrings,
  stripCommentsPreservingLiterals
} from '../src/core/lexer.js';
import {
  countAssertionsInTestContent,
  extractAssertionTokens,
  recordRedReceipt,
  verifyRedReceiptAtGreen
} from '../src/core/red-receipt.js';
import { hasTopLevelShadowingOrRebinding } from '../src/core/red-receipt/skeleton-guard.js';
import {
  checkLivingContractIntegrity,
  querySpecContext,
  updateSpecIndex
} from '../src/core/spec-index.js';
import { createChange } from '../src/core/change-manager.js';

const tempDirs: string[] = [];
const repoRoot = path.resolve(process.cwd());

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeTempGitRepo(prefix: string): string {
  const dir = makeTempDir(prefix);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function writeFile(root: string, rel: string, content: string): void {
  const abs = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

describe('v0.10.7 Wave 1 kernel hardening, lexical fixes, parameterized contracts, and skill upgrades', () => {
  it('[S1] reserves top-priority slots in querySpecContext so storeWarnings, activeOverlaps, and guardrails are never truncated under spec bloat', () => {
    const dir = makeTempDir('sr-v0107-s1-');
    writeFile(
      dir,
      'specrule/config.yaml',
      [
        'version: 1',
        'language: zh-CN',
        'defaultMode: full',
        'tools: [universal]',
        'stores:',
        '  - name: missing-shared',
        '    path: ../non-existent-store-v0107'
      ].join('\n') + '\n'
    );

    // Create 30 living capabilities so spec lines exceed both 20-line and 80-line caps
    for (let i = 1; i <= 30; i++) {
      const cap = `cap-${String(i).padStart(2, '0')}`;
      const extraGuardrail =
        i === 1
          ? '\n<!-- specrule-forbid: /eval\\(/ in src/** | Ban dynamic eval in production -->\n'
          : '';
      writeFile(
        dir,
        `specrule/specs/${cap}/spec.md`,
        [
          `# ${cap}`,
          '',
          '## Requirements',
          '',
          `### Requirement: Cap ${i} Rule`,
          `Must uphold invariant ${i} across src/${cap}/index.ts.`,
          '',
          '## Invariants',
          '',
          `### Invariant: Cap ${i} Invariant A`,
          `Invariant A body for ${cap}.`,
          `### Invariant: Cap ${i} Invariant B`,
          `Invariant B body for ${cap}.`,
          extraGuardrail
        ].join('\n')
      );
    }

    // Create an active change overlapping cap-01
    writeFile(
      dir,
      'specrule/changes/active-overlap-1/.specrule.yaml',
      'id: active-overlap-1\ntitle: Overlap\nmode: full\nphase: execute\ncreatedAt: 2026-01-01T00:00:00Z\nupdatedAt: 2026-01-01T00:00:00Z\n'
    );
    writeFile(
      dir,
      'specrule/changes/active-overlap-1/specs/cap-01/spec.md',
      '# Delta Spec: cap-01\n\n## ADDED Requirements\n\n### Requirement: Extra\nBody\n'
    );

    const ctxTight = querySpecContext(dir, [], { lang: 'zh-CN', maxLines: 20 });
    expect(ctxTight.renderedLines.length).toBeLessThanOrEqual(20);
    expect(ctxTight.renderedText).toContain('missing-shared');
    expect(ctxTight.renderedText).toContain('active-overlap-1');
    expect(ctxTight.renderedText).toContain('Ban dynamic eval in production');
    expect(ctxTight.renderedText).toContain('truncated to 20 lines');

    const ctxDefault = querySpecContext(dir, [], { lang: 'en', maxLines: 80 });
    expect(ctxDefault.renderedLines.length).toBeLessThanOrEqual(80);
    expect(ctxDefault.renderedText).toContain('missing-shared');
    expect(ctxDefault.renderedText).toContain('active-overlap-1');
    expect(ctxDefault.renderedText).toContain('Ban dynamic eval in production');
  });

  it('[S2] emits a single optional GLOSSARY.md hint only when GLOSSARY.md exists and stays zero-noise otherwise', () => {
    const dir = makeTempDir('sr-v0107-s2-');
    writeFile(
      dir,
      'specrule/specs/billing/spec.md',
      '# billing\n\n## Requirements\n\n### Requirement: Ledger\nAll amounts are integer cents.\n'
    );

    const withoutGlossary = querySpecContext(dir, [], { lang: 'zh-CN' });
    expect(withoutGlossary.renderedText).not.toMatch(/GLOSSARY\.md/i);
    expect(fs.existsSync(path.join(dir, 'specrule', 'GLOSSARY.md'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'GLOSSARY.md'))).toBe(false);

    writeFile(dir, 'specrule/GLOSSARY.md', '# Glossary\n- **Ledger Entry**: Immutable cent-denominated record.\n');
    const withGlossary = querySpecContext(dir, [], { lang: 'zh-CN' });
    expect(withGlossary.renderedText).toContain('specrule/GLOSSARY.md');
  });

  it('[S3] fixes Python escaped triple-quote truncation and Rust/Kotlin nested block comments without breaking C-family non-nested comments', () => {
    // 1. Python escaped triple quote must NOT end prematurely and strip `# kept`
    const pyCode = 's = """hello \\"\\"\\" # kept inside literal""" # real comment\nx = 1\n';
    const pyStripped = stripCommentsPreservingLiterals(pyCode, 'python');
    expect(pyStripped).toContain('# kept inside literal');
    expect(pyStripped).not.toContain('# real comment');

    // 2. Rust/Kotlin nested block comments `/* outer /* inner */ still comment */`
    const nestedCode = '/* outer /* inner */ still_comment */ let x = 1;';
    const nestedStripped = (
      stripCommentsPreservingLiterals as (
        code: string,
        style?: 'c-family' | 'python',
        options?: { nestedBlockComments?: boolean }
      ) => string
    )(nestedCode, 'c-family', { nestedBlockComments: true });
    expect(nestedStripped).not.toContain('still_comment');
    expect(nestedStripped.trim()).toBe('let x = 1;');

    // 3. Negative boundary: standard C/JS non-nested `/* a /* b */ const x = 1;` keeps `const x = 1;`
    const cCode = '/* a /* b */ const x = 1;';
    const cStripped = stripCommentsPreservingLiterals(cCode, 'c-family');
    expect(cStripped.trim()).toBe('const x = 1;');
  });

  it('[S4] handles Go raw backticks vs JS template interpolation, keyword-preceded regex literals, C# 11+ 4-quote raw strings, and Rust raw-string offset parity', () => {
    // 1. Go raw backtick ending with `\` must NOT escape the closing backtick
    const goCode = 's := `C:\\path\\`\n// comment\nval := 1\n';
    const goStripped = (
      stripCommentsPreservingLiterals as (
        code: string,
        style?: 'c-family' | 'python',
        options?: { goRawBackticks?: boolean }
      ) => string
    )(goCode, 'c-family', { goRawBackticks: true });
    expect(goStripped).toContain('`C:\\path\\`');
    expect(goStripped).toContain('val := 1');
    expect(goStripped).not.toContain('// comment');

    // 2. JS/TS template literal `${...}` with nested template literal & comment does not desync
    const jsTemplate = 'const s = `outer ${ `inner` /* c1 */ } // kept in outer`; // c2\nconst y = 2;';
    const jsStripped = stripCommentsPreservingLiterals(jsTemplate, 'c-family');
    expect(jsStripped).toContain('// kept in outer');
    expect(jsStripped).not.toContain('// c2');
    expect(jsStripped).toContain('const y = 2;');

    // 3. Keyword-preceded regex literals (`return /a\/b/g`, `else /foo/`, `return /* c */ /a\/b/g`)
    const jsRegex = 'function f() { return /https:\\/\\/a/g; } // real comment\n';
    const jsRegexStripped = stripCommentsPreservingLiterals(jsRegex, 'c-family');
    expect(jsRegexStripped).toContain('/https:\\/\\/a/g');
    expect(jsRegexStripped).not.toContain('// real comment');

    // Negative boundary: member access `obj.return / 2` is division, NOT regex literal
    const jsDiv = 'const v = obj.return / 2; // strip me\nconst w = 3 / 1;\n';
    const jsDivStripped = stripCommentsPreservingLiterals(jsDiv, 'c-family');
    expect(jsDivStripped).not.toContain('// strip me');
    expect(jsDivStripped).toContain('const w = 3 / 1;');

    // 4. C# 11+ 4-quote raw string literal `""""...""""` preserving inner `"""` and `//`
    const csRaw = 'var s = """"hello """ // keep inside raw""""; // strip outside\nvar ok = 1;\n';
    const csStripped = stripCommentsPreservingLiterals(csRaw, 'c-family');
    expect(csStripped).toContain('// keep inside raw');
    expect(csStripped).not.toContain('// strip outside');
    expect(csStripped).toContain('var ok = 1;');

    const csBraced = 'void M() { var s = """" { } """"; return; }';
    expect(findMatchingBraceEnd(csBraced, csBraced.indexOf('{'))).toBe(csBraced.length);

    // 5. Rust raw string in stripCommentsAndStrings preserves the immediate next character `;`
    const rustRaw = 'let s = r#"hi"#; let y = 2;';
    const rustMasked = stripCommentsAndStrings(rustRaw, 'c-family', true);
    expect(rustMasked).toContain('; let y = 2;');
  });

  it('[S5] recognizes Mockito verify, FluentAssertions .Should(), JS expect.*, and safe config extraAssertionPatterns while ignoring invalid/ReDoS regexes', async () => {
    const javaMockito = [
      'class SvcTest {',
      '  @Test void testOrder() {',
      '    verify(repo).save(order);',
      '    Mockito.verifyNoInteractions(audit);',
      '    helper.verify(order);',
      '  }',
      '}'
    ].join('\n');
    expect(countAssertionsInTestContent(javaMockito)).toBe(2);

    const csFluent = [
      'public class CalcTests {',
      '  [Fact] public void Adds() {',
      '    var res = 2 + 2;',
      '    res.Should().Be(4);',
      '    noop.Should();',
      '  }',
      '}'
    ].join('\n');
    expect(countAssertionsInTestContent(csFluent)).toBe(1);

    const jsExpectVariants = [
      'it("variants", () => {',
      '  expect.assertions(2);',
      '  expect.soft(1).toBe(1);',
      '  expect.extend({ toBeEven() { return { pass: true, message: () => "" }; } });',
      '});'
    ].join('\n');
    expect(countAssertionsInTestContent(jsExpectVariants)).toBe(3);

    // Config normalization + YAML load + custom extraAssertionPatterns + ReDoS/invalid safety
    const cfg = createDefaultConfig({
      verification: {
        extraAssertionPatterns: ['\\bcheckCase\\s*\\(', '[invalid-regex', '(a+)+$']
      } as never
    });
    expect((cfg.verification as { extraAssertionPatterns?: string[] }).extraAssertionPatterns).toEqual([
      '\\bcheckCase\\s*\\(',
      '[invalid-regex',
      '(a+)+$'
    ]);

    const goCustom = 'func TestTable(t *testing.T) { checkCase(t, got, want) }';
    expect(countAssertionsInTestContent(goCustom)).toBe(0);
    const customCount = (
      countAssertionsInTestContent as (
        content: string,
        options?: { extraAssertionPatterns?: string[] }
      ) => number
    )(goCustom, {
      extraAssertionPatterns: ['\\bcheckCase\\s*\\(', '[invalid-regex', '(a+)+$']
    });
    expect(customCount).toBe(1);

    // End-to-end config.yaml -> recordRedReceipt -> verifyRedReceiptAtGreen with custom assertion only
    const repo = makeTempGitRepo('sr-v0107-s5-red-');
    writeFile(
      repo,
      'specrule/config.yaml',
      [
        'version: 1',
        'language: en',
        'defaultMode: full',
        'tools: [universal]',
        'verification:',
        '  testCommand: "node --test tests/custom.test.mjs"',
        '  extraAssertionPatterns:',
        '    - "\\\\bcheckCase\\\\s*\\\\("'
      ].join('\n') + '\n'
    );
    writeFile(repo, 'src/calc.mjs', 'export function doubleVal(n) { return n; }\n');
    writeFile(
      repo,
      'tests/custom.test.mjs',
      [
        'import test from "node:test";',
        'import { doubleVal } from "../src/calc.mjs";',
        'function checkCase(got, want) { if (got !== want) throw new Error(`AssertionError: ${got} !== ${want}`); }',
        'test("[S1] doubles input", () => {',
        '  checkCase(doubleVal(3), 6);',
        '});'
      ].join('\n') + '\n'
    );
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });
    expect((loadConfig(repo).verification as { extraAssertionPatterns?: string[] }).extraAssertionPatterns).toEqual([
      '\\bcheckCase\\s*\\('
    ]);
    createChange(repo, { id: 'custom-assert-e2e', mode: 'full', capability: 'calc', noTasks: true, lang: 'en' });
    const receipt = await recordRedReceipt(repo, 'custom-assert-e2e', {
      testCommand: 'node --test tests/custom.test.mjs'
    });
    expect(receipt.quality).toBe('strong');
    expect(receipt.testFiles[0]?.assertionCount).toBeGreaterThanOrEqual(1);
    writeFile(repo, 'src/calc.mjs', 'export function doubleVal(n) { return n * 2; }\n');
    const greenCheck = verifyRedReceiptAtGreen(repo, 'custom-assert-e2e');
    expect(greenCheck.valid).toBe(true);
  });

  it('[S6] extracts full balanced multiline assertion chains so weakening chained matchers across lines is caught', () => {
    const original = [
      'it("[S1] computes total", () => {',
      '  expect(',
      '    computeTotal(items)',
      '  ).toBe(100);',
      '});'
    ].join('\n');
    const weakened = [
      'it("[S1] computes total", () => {',
      '  expect(',
      '    computeTotal(items)',
      '  ).not.toBe(100);',
      '});'
    ].join('\n');

    const origTokens = extractAssertionTokens(original, 'c-family');
    const weakTokens = extractAssertionTokens(weakened, 'c-family');
    expect(origTokens).toHaveLength(1);
    expect(origTokens[0]).toContain('.toBe(100)');
    expect(weakTokens).toHaveLength(1);
    expect(weakTokens[0]).toContain('.not.toBe(100)');
    expect(weakTokens[0]).not.toBe(origTokens[0]);

    // Multiline Java AssertionError stays intact (regression check)
    const javaMultiline = 'class T { void test_s1() { if (!ok) throw\n  new AssertionError("bad"); } }';
    const javaTokens = extractAssertionTokens(javaMultiline, 'c-family');
    expect(javaTokens).toHaveLength(1);
    expect(javaTokens[0]).toContain('AssertionError("bad")');
  });

  it('[S7] blocks top-level describe/context/suite shadowing and property tampering in skeleton-guard', () => {
    expect(
      hasTopLevelShadowingOrRebinding('const describe = () => {};\nit("a", () => expect(1).toBe(1));', [], [])
    ).toMatch(/describe/);
    expect(
      hasTopLevelShadowingOrRebinding('function suite() {}\nit("a", () => expect(1).toBe(1));', [], [])
    ).toMatch(/suite/);
    expect(
      hasTopLevelShadowingOrRebinding('context = () => {};\nit("a", () => expect(1).toBe(1));', [], [])
    ).toMatch(/context/);
    expect(
      hasTopLevelShadowingOrRebinding('describe.skip = () => {};\nit("a", () => expect(1).toBe(1));', [], [])
    ).toMatch(/monkey-patching|describe/i);
  });

  it('[S8] caps spec-index aliases at 32 per capability while preserving most recent renames/pruned paths', () => {
    const dir = makeTempDir('sr-v0107-s8-');
    writeFile(
      dir,
      'specrule/specs/auth/spec.md',
      '# auth\n\n## Requirements\n\n### Requirement: Login\nLives in `src/auth/current.ts`.\n'
    );
    writeFile(dir, 'src/auth/current.ts', 'export const ok = true;\n');

    const oldAliases = Array.from({ length: 35 }, (_, idx) => `src/auth/old-${String(idx + 1).padStart(2, '0')}.ts`);
    writeFile(
      dir,
      'specrule/spec-index.json',
      JSON.stringify(
        {
          version: 1,
          updatedAt: '2026-01-01T00:00:00Z',
          capabilities: {
            auth: {
              capability: 'auth',
              specPath: 'specrule/specs/auth/spec.md',
              paths: ['src/auth/deleted-new-1.ts', 'src/auth/deleted-new-2.ts'],
              dirPrefixes: ['src/auth/'],
              aliases: oldAliases,
              invariants: [],
              keywords: ['auth'],
              contractTests: [],
              recentDecisions: [],
              updatedAt: '2026-01-01T00:00:00Z'
            }
          }
        },
        null,
        2
      )
    );

    const updated = updateSpecIndex(dir, {
      changeId: 'cap-aliases',
      capabilities: ['auth'],
      summary: 'Prune old aliases'
    });
    const aliases = updated.capabilities.auth?.aliases ?? [];
    expect(aliases.length).toBeLessThanOrEqual(32);
    expect(aliases).toContain('src/auth/deleted-new-1.ts');
    expect(aliases).toContain('src/auth/deleted-new-2.ts');
  });

  it('[S9] allows equivalent parameterized test refactors under CONTRACT_TEST_SHRINK while still blocking real deletions and fake 1-row shrinkage', () => {
    const dir = makeTempDir('sr-v0107-s9-');
    writeFile(dir, 'src/math.ts', 'export function add(a: number, b: number) { return a + b; }\n');
    writeFile(
      dir,
      'specrule/specs/math/spec.md',
      [
        '# math',
        '<!-- specrule-contracts: tests/math.test.ts -->',
        '',
        '## Requirements',
        '',
        '### Requirement: Addition',
        'Adds integers in `src/math.ts`.'
      ].join('\n')
    );
    writeFile(
      dir,
      'tests/math.test.ts',
      [
        'import { it, expect } from "vitest";',
        'it("1+1", () => { expect(1 + 1).toBe(2); });',
        'it("2+2", () => { expect(2 + 2).toBe(4); });',
        'it("3+3", () => { expect(3 + 3).toBe(6); });'
      ].join('\n')
    );

    updateSpecIndex(dir, {
      changeId: 'init-math',
      capabilities: ['math'],
      summary: 'Initial 3 unit tests'
    });

    // 1. Positive: Refactor 3 separate `it(...)` tests into 1 `it.each` with 3 rows + real assertion -> ALLOWED
    writeFile(
      dir,
      'tests/math.test.ts',
      [
        'import { it, expect } from "vitest";',
        'it.each([',
        '  [1, 1, 2],',
        '  [2, 2, 4],',
        '  [3, 3, 6]',
        '])("adds %i+%i", (a, b, want) => {',
        '  expect(a + b).toBe(want);',
        '});'
      ].join('\n')
    );
    const paramPass = checkLivingContractIntegrity(dir, ['src/math.ts']);
    expect(paramPass.ok).toBe(true);
    expect(paramPass.violations).toHaveLength(0);

    // 2. Negative anti-bypass: Fake 1-row `it.each([[1, 1, 2]])` shrinks effective coverage (3 -> 1) -> BLOCKED
    writeFile(
      dir,
      'tests/math.test.ts',
      [
        'import { it, expect } from "vitest";',
        'it.each([[1, 1, 2]])("only 1 row", (a, b, want) => {',
        '  expect(a + b).toBe(want);',
        '});'
      ].join('\n')
    );
    const fakeParamFail = checkLivingContractIntegrity(dir, ['src/math.ts']);
    expect(fakeParamFail.ok).toBe(false);
    expect(fakeParamFail.violations[0]?.code).toBe('CONTRACT_TEST_SHRINK');

    // 3. Negative anti-bypass: Plain deletion (3 `it` -> 1 `it`) -> BLOCKED
    writeFile(
      dir,
      'tests/math.test.ts',
      'import { it, expect } from "vitest";\nit("only one", () => { expect(1 + 1).toBe(2); });\n'
    );
    const plainShrinkFail = checkLivingContractIntegrity(dir, ['src/math.ts']);
    expect(plainShrinkFail.ok).toBe(false);
    expect(plainShrinkFail.violations[0]?.code).toBe('CONTRACT_TEST_SHRINK');

    // 4. Negative anti-bypass: 3-row `it.each` with ZERO assertions -> BLOCKED
    writeFile(
      dir,
      'tests/math.test.ts',
      'import { it } from "vitest";\nit.each([[1],[2],[3]])("empty %i", () => {});\n'
    );
    const zeroAssertFail = checkLivingContractIntegrity(dir, ['src/math.ts']);
    expect(zeroAssertFail.ok).toBe(false);
    expect(zeroAssertFail.violations[0]?.code).toBe('CONTRACT_TEST_SHRINK');
  });

  it('[S10] exposes L0/L2 enforcementTier in specrule tools --json and documents L0/L1/L2 tiers & honest lexical framing in both READMEs', () => {
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logs.push(args.map(String).join(' '));
    try {
      runToolsCommand({ json: true, cwd: repoRoot });
    } finally {
      console.log = origLog;
    }
    const parsed = JSON.parse(logs.join('\n')) as {
      tools: Array<{ id: string; enforcementTier?: string }>;
    };
    const l2 = parsed.tools.filter((t) => t.enforcementTier === 'L2-native-hooks').map((t) => t.id).sort();
    const l0 = parsed.tools.filter((t) => t.enforcementTier === 'L0-soft-rules');
    expect(l2).toEqual(['antigravity', 'claude']);
    expect(l0).toHaveLength(22);

    const zhReadme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    const enReadme = fs.readFileSync(path.join(repoRoot, 'README_en.md'), 'utf8');
    expect(zhReadme).toContain('L0');
    expect(zhReadme).toContain('L2');
    expect(zhReadme).toContain('extraAssertionPatterns');
    expect(enReadme).toContain('L0');
    expect(enReadme).toContain('L2');
    expect(enReadme).toContain('extraAssertionPatterns');
  });

  it('[S11] upgrades explore/propose/tdd/review skills with grilling laws, anti-over-grilling caps, Seams, and TDD anti-patterns in sync with .agents/skills', () => {
    const exploreMd = fs.readFileSync(path.join(repoRoot, 'skills', 'specrule-explore', 'SKILL.md'), 'utf8');
    const proposeMd = fs.readFileSync(path.join(repoRoot, 'skills', 'specrule-propose', 'SKILL.md'), 'utf8');
    const tddMd = fs.readFileSync(path.join(repoRoot, 'skills', 'specrule-tdd', 'SKILL.md'), 'utf8');
    const reviewMd = fs.readFileSync(path.join(repoRoot, 'skills', 'specrule-review', 'SKILL.md'), 'utf8');

    expect(exploreMd).toMatch(/Design Tree|Frontier/i);
    expect(exploreMd).toMatch(/Facts vs Decisions/i);
    expect(exploreMd).toMatch(/2 rounds|<= 2/i);
    expect(exploreMd).toMatch(/quick/i);
    expect(proposeMd).toMatch(/Seams/i);
    expect(tddMd).toMatch(/Anti-Patterns/i);
    expect(reviewMd).toMatch(/Seams|Anti-Patterns/i);

    // Sync parity between skills/ and .agents/skills/
    for (const name of ['specrule-explore', 'specrule-propose', 'specrule-tdd', 'specrule-review']) {
      const srcSkill = fs.readFileSync(path.join(repoRoot, 'skills', name, 'SKILL.md'), 'utf8');
      const mirrorSkill = fs.readFileSync(path.join(repoRoot, '.agents', 'skills', name, 'SKILL.md'), 'utf8');
      expect(mirrorSkill).toBe(srcSkill);
    }
  });
});
