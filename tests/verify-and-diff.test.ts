import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createChange } from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { computeLineDiff, formatUnifiedDiff, previewChangeDiff } from '../src/core/diff.js';
import { hasRealEvidence } from '../src/core/spec-parser.js';
import { verifyChange } from '../src/core/verifier.js';

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('diff preview & deterministic verifier', () => {
  it('computes unified line diffs accurately for living spec updates', () => {
    const before = 'line1\nold line\nline3';
    const after = 'line1\nnew line\nline3\nadded line';
    const ops = computeLineDiff(before, after);
    const unified = formatUnifiedDiff('auth', ops, { color: false });
    expect(unified).toContain('-old line');
    expect(unified).toContain('+new line');
    expect(unified).toContain('+added line');
  });

  it('previews Delta Spec merge diffs against existing living specs without mutating files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-diff-'));
    tmpDirs.push(dir);
    saveConfig(dir, createDefaultConfig({ language: 'en' }));

    const livingDir = path.join(dir, 'specrule', 'specs', 'auth');
    fs.mkdirSync(livingDir, { recursive: true });
    fs.writeFileSync(
      path.join(livingDir, 'spec.md'),
      `# auth Specification

## Requirements

### Requirement: Session Expiry
Sessions expire after 30m.

#### Scenario: Idle expiry
- **WHEN** idle 30m
- **THEN** expired
`,
      'utf8'
    );

    const created = createChange(dir, {
      id: 'shorten-session',
      mode: 'full',
      capability: 'auth',
      lang: 'en'
    });
    fs.writeFileSync(
      path.join(created.changeDir, 'specs', 'auth', 'spec.md'),
      `## MODIFIED Requirements

### Requirement: Session Expiry
Sessions expire after 15m.

#### Scenario: Idle expiry
- **WHEN** idle 15m
- **THEN** expired
`,
      'utf8'
    );

    const previews = previewChangeDiff(dir, 'shorten-session', { color: false });
    expect(previews).toHaveLength(1);
    expect(previews[0]?.isNewSpec).toBe(false);
    expect(previews[0]?.stats.modified).toBe(1);
    expect(previews[0]?.unified).toContain('-Sessions expire after 30m.');
    expect(previews[0]?.unified).toContain('+Sessions expire after 15m.');

    // Living spec must remain untouched by diff preview
    expect(fs.readFileSync(path.join(livingDir, 'spec.md'), 'utf8')).toContain('30m');
  });

  it('executes configured verification commands, records passing evidence, and catches failing commands', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-verify-'));
    tmpDirs.push(dir);
    saveConfig(
      dir,
      createDefaultConfig({
        language: 'en',
        verification: {
          testCommand: `"${process.execPath}" -e "console.log('42 passed, 0 failed')"`
        }
      })
    );

    const created = createChange(dir, {
      id: 'add-metrics',
      mode: 'quick',
      lang: 'en'
    });
    fs.writeFileSync(path.join(created.changeDir, 'tasks.md'), '- [x] 1.1 Done\n', 'utf8');

    const passRes = verifyChange(dir, 'add-metrics', { strict: true });
    expect(passRes.allPassed).toBe(true);
    expect(passRes.commands).toHaveLength(1);
    expect(passRes.commands[0]?.passed).toBe(true);
    expect(passRes.evidencePath).toBeTruthy();

    const evidenceText = fs.readFileSync(passRes.evidencePath!, 'utf8');
    expect(evidenceText).toContain('42 passed, 0 failed');
    expect(hasRealEvidence(evidenceText)).toBe(true);

    const failRes = verifyChange(dir, 'add-metrics', {
      testCommand: `"${process.execPath}" -e "console.error('boom'); process.exit(2)"`,
      writeEvidence: false
    });
    expect(failRes.allPassed).toBe(false);
    expect(failRes.commands[0]?.exitCode).toBe(2);
    expect(failRes.evidencePath).toBeNull();
  });
});
