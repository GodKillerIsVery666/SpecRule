import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stripCommentsPreservingLiterals } from '../src/core/lexer.js';
import {
  countAssertionsInTestContent,
  extractAssertionTokens,
  isSafeExtraAssertionPattern
} from '../src/core/red-receipt/assertion-scan.js';
import { hasTopLevelShadowingOrRebinding } from '../src/core/red-receipt/skeleton-guard.js';
import {
  checkLivingContractIntegrity,
  updateSpecIndex
} from '../src/core/spec-index.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('v0.10.7 blind adversarial probe (Helium independent audit)', () => {
  it('[S5][Invariant] rejects nested-group alternation and unbounded {m,} ReDoS patterns and ignores bare JS verify(token)', () => {
    expect(isSafeExtraAssertionPattern('((a|a))+')).toBe(false);
    expect(isSafeExtraAssertionPattern('a{1,}a{1,}a{1,}a{1,}b')).toBe(false);
    expect(countAssertionsInTestContent('it("auth", () => { verify(token); });', { filePath: 'a.test.ts' })).toBe(0);
  });

  it('[S5][S6] preserves assertions after JS template interpolation backticks and splits Python assertions containing "(" in strings', () => {
    const jsInterp = 'const msg = `a ${"`"}\\n`;\nexpect(msg).toBe("x");\n';
    expect(countAssertionsInTestContent(jsInterp, { filePath: 'interp.test.ts' })).toBe(1);

    const pyParensInStr = 'def test_s():\n    assert msg == "("\n    x = 1\n    assert x == 2\n';
    expect(extractAssertionTokens(pyParensInStr, 'python')).toHaveLength(2);
  });

  it('[S7][Invariant] catches destructuring, parenthesized rebinding, and bracket monkey-patching of describe/context/suite', () => {
    expect(hasTopLevelShadowingOrRebinding('const { describe } = fake;\nit("a", () => expect(1).toBe(1));', [], [])).toBeTruthy();
    expect(hasTopLevelShadowingOrRebinding('(describe) = () => {};\nit("a", () => expect(1).toBe(1));', [], [])).toBeTruthy();
    expect(hasTopLevelShadowingOrRebinding("describe['skip'] = () => {};\nit('a', () => expect(1).toBe(1));", [], [])).toBeTruthy();
  });

  it('[S4][S9] closes C# 5-quote raw string endings cleanly and blocks Go/JS pseudo-parameterized CONTRACT_TEST_SHRINK bypasses', () => {
    const csFiveClose = 'var s = """"hello"""""; // strip_me\nvar ok = 1;\n';
    const csOut = stripCommentsPreservingLiterals(csFiveClose, 'c-family', { isCSharp: true });
    expect(csOut).not.toContain('strip_me');
    expect(csOut).toContain('var ok = 1;');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-probe-v0107-'));
    tempDirs.push(dir);
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'calc'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'calc.go'), 'package calc\nfunc Add(a, b int) int { return a + b }\n');
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'calc', 'spec.md'),
      '# calc\n<!-- specrule-contracts: tests/calc_test.go -->\n\n## Requirements\n\n### Requirement: Add\nIn `src/calc.go`.\n'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'calc_test.go'),
      'package calc\nimport "testing"\nfunc TestA(t *testing.T){ t.Error("1") }\nfunc TestB(t *testing.T){ t.Error("2") }\nfunc TestC(t *testing.T){ t.Error("3") }\n'
    );
    updateSpecIndex(dir, { changeId: 'init', capabilities: ['calc'], summary: 'init' });

    // Bypass attempt: dead loop + unrelated package-level []struct slice with 3 entries
    fs.writeFileSync(
      path.join(dir, 'tests', 'calc_test.go'),
      [
        'package calc',
        'import "testing"',
        'var _ = []struct{ x int }{{1}, {2}, {3}}',
        'func TestFake(t *testing.T) {',
        '  for i := 0; i < 0; i++ { t.Run("x", func(t *testing.T) { t.Error("1") }) }',
        '}'
      ].join('\n')
    );
    const goCheck = checkLivingContractIntegrity(dir, ['src/calc.go']);
    expect(goCheck.ok).toBe(false);
    expect(goCheck.violations[0]?.code).toBe('CONTRACT_TEST_SHRINK');
  });
});
