import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_GUARDRAIL_SCAN_WINDOW,
  extractGuardrailRulesFromMarkdown,
  findFirstBoundedWindowMatch
} from '../src/core/spec-guardrails-parser.js';
import { dissectLivingSpec, renderSplitLivingSpec } from '../src/core/spec-split/parser.js';
import { loadCachedStoreSpecs, syncSpecStores } from '../src/core/stores.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0131-w4 blind adversarial probe', () => {
  it('[S1][Invariant] bounded sliding window prevents false anchor matches on split edges', () => {
    const half = Math.floor(MAX_GUARDRAIL_SCAN_WINDOW / 2);
    const midLineStart = `${'a'.repeat(half - 1)}xTOKEN${' '.repeat(MAX_GUARDRAIL_SCAN_WINDOW)}`;
    const endSplit = `${' '.repeat(MAX_GUARDRAIL_SCAN_WINDOW - 5)}TOKEN_MORE`;
    const wordBoundarySplit = `${' '.repeat(MAX_GUARDRAIL_SCAN_WINDOW - 3)}foobar`;

    expect(findFirstBoundedWindowMatch(/^TOKEN/m, midLineStart)).toBe(-1);
    expect(findFirstBoundedWindowMatch(/TOKEN$/m, endSplit)).toBe(-1);
    expect(findFirstBoundedWindowMatch(/foo\b/, wordBoundarySplit)).toBe(-1);
  });

  it('[S3][Invariant] lossless split preserves fenced bash comments, nested bullet invariants, and double-space regexes', () => {
    const raw = [
      '# Capability: demo',
      '',
      '```bash',
      '# keep this bash comment',
      'echo ok',
      '```',
      '',
      '<!-- specrule-contracts: tests/old.test.ts -->',
      '<!-- specrule-forbid: /a  b/ | two spaces must stay exact -->',
      '',
      '## Requirements',
      '### Requirement: Demo',
      '<!-- specrule-contracts: tests/stale.test.ts -->',
      '#### Scenario: [S1] Ok',
      '- **WHEN** called **THEN** works',
      '',
      '## Invariants',
      '- Parent inv',
      '  - Child inv',
      ''
    ].join('\n');

    const dissected = dissectLivingSpec(raw, 'demo');
    const rendered = renderSplitLivingSpec({
      capability: 'demo',
      requirementsHeading: dissected.requirementsHeading,
      requirementBlocks: dissected.requirements.map((r) => r.rawBlock),
      invariantBlocks: dissected.invariants.map((inv) => inv.rawBlock),
      guardrails: dissected.guardrails,
      contractTests: ['tests/new.test.ts'],
      existingPreamble: dissected.preamble,
      trailingProse: dissected.trailingProse
    });

    expect(rendered).toContain('# keep this bash comment');
    expect(rendered).toContain('- Parent inv\n  - Child inv');
    expect(rendered).toContain('/a  b/');
  });

  it('[S4][Invariant] read-only store rejects tampered cache content and nested symlink/junction escapes', () => {
    const projectRoot = makeTempDir('sr-probe-proj-');
    const extStore = makeTempDir('sr-probe-store-');
    const outsideDir = makeTempDir('sr-probe-outside-');
    fs.mkdirSync(path.join(extStore, 'specs', 'shared'), { recursive: true });
    fs.writeFileSync(
      path.join(extStore, 'specs', 'shared', 'spec.md'),
      '# Shared\n\n## Requirements\n### Requirement: Guard\n<!-- specrule-forbid: /eval\\(/ | no eval -->\n',
      'utf8'
    );
    fs.writeFileSync(path.join(outsideDir, 'leak.md'), '# Outside\n', 'utf8');

    const config = { stores: [{ name: 'corp', path: extStore }] } as any;
    const synced = syncSpecStores(projectRoot, config);
    expect(synced.ok).toBe(true);

    const cachedMd = path.join(projectRoot, 'specrule', '.stores', 'corp', 'specs', 'shared', 'spec.md');
    fs.appendFileSync(cachedMd, '\n<!-- tampered -->\n', 'utf8');
    const tampered = loadCachedStoreSpecs(projectRoot, config);
    expect(tampered.warnings.join('\n')).toContain('STORE_CACHE_TAMPERED');

    syncSpecStores(projectRoot, config);
    const evilLink = path.join(projectRoot, 'specrule', '.stores', 'corp', 'evil-link');
    fs.symlinkSync(outsideDir, evilLink, process.platform === 'win32' ? 'junction' : 'dir');
    const escaped = loadCachedStoreSpecs(projectRoot, config);
    expect(escaped.warnings.join('\n')).toContain('STORE_SYMLINK_ESCAPE');
  });

  it('[S5] markdown masking keeps list-indented guardrails alive while dropping indented code after blank/hr/tab', () => {
    const md = [
      '- item',
      '  <!-- specrule-forbid: /keep_list/ | keep -->',
      '',
      '    <!-- specrule-forbid: /keep_cont/ | keep -->',
      '',
      '---',
      '    <!-- specrule-forbid: /drop_after_hr/ | drop -->',
      '',
      '    <!-- specrule-forbid: /drop_top/ | drop -->',
      '',
      '\t<!-- specrule-forbid: /drop_tab/ | drop -->'
    ].join('\n');

    const afterFenceInList = [
      '- item',
      '  ```txt',
      '  <!-- specrule-forbid: /drop_fenced/ | drop -->',
      '  ```',
      '  <!-- specrule-forbid: /keep_after_fence/ | keep -->'
    ].join('\n');

    expect(extractGuardrailRulesFromMarkdown('s5.md', md).map((r) => r.pattern)).toEqual([
      'keep_list',
      'keep_cont'
    ]);
    expect(extractGuardrailRulesFromMarkdown('s5b.md', afterFenceInList).map((r) => r.pattern)).toEqual([
      'keep_after_fence'
    ]);
  });
});
