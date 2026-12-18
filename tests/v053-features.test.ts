import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createChange } from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { getPackageRoot } from '../src/core/paths.js';
import { buildReviewBrief, computeReviewPlan } from '../src/core/review-planner.js';
import { validateChange } from '../src/core/validator.js';

const tmpDirs: string[] = [];
const cliBin = path.join(getPackageRoot(), 'bin', 'specrule.js');

function createTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-v053-'));
  tmpDirs.push(dir);
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  saveConfig(
    dir,
    createDefaultConfig({
      language: 'en',
      defaultMode: 'full',
      tools: ['claude'],
      verification: {
        testCommand: `"${process.execPath}" -e "console.log('tests-ok')"`
      }
    })
  );
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'index.ts'), 'export const OK = true;\n', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'tests', 'smoke.test.ts'),
    `import { it, expect } from 'vitest';\nit('smoke', () => { expect(1).toBe(1); });\n`,
    'utf8'
  );
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function runCli(args: string[], cwd: string) {
  return spawnSync(process.execPath, [cliBin, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' }
  });
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v0.5.3: Duplicate [Sn] Detection & SpecRule Untracked Filter', () => {
  it('[V53] blocks duplicate [S1]/[S2] scenario IDs inside full & quick specs while allowing same [S1] across separate capability specs', () => {
    const dir = createTempRepo();

    // 1. Full mode: 3x [S1] + 2x [S2] in same file -> DUPLICATE_SCENARIO_ID error across validate & finish
    const fullChg = createChange(dir, {
      id: 'dup-full',
      mode: 'full',
      capability: 'refund',
      noTasks: true,
      lang: 'en'
    });
    fs.writeFileSync(
      path.join(fullChg.changeDir, 'specs', 'refund', 'spec.md'),
      [
        '## ADDED Requirements',
        '',
        '### Requirement: Refund Service',
        'Handles refunds.',
        '',
        '#### Scenario [S1]: Full refund',
        '- **WHEN** full refund',
        '- **THEN** succeeds',
        '',
        '#### Scenario [S1]: Partial refund',
        '- **WHEN** partial refund',
        '- **THEN** succeeds',
        '',
        '#### Scenario [S2]: Rejects over-refund',
        '- **WHEN** over limit',
        '- **THEN** throws',
        '',
        '#### Scenario [S2]: Rejects forged token',
        '- **WHEN** forged token',
        '- **THEN** throws',
        '',
        '### Invariant: Refund never exceeds payment'
      ].join('\n'),
      'utf8'
    );
    const valFull = validateChange(dir, 'dup-full');
    expect(valFull.valid).toBe(false);
    const dupErrors = valFull.issues.filter((i) => i.code === 'DUPLICATE_SCENARIO_ID');
    expect(dupErrors).toHaveLength(2);
    expect(dupErrors[0]!.message).toContain('[S1]');
    expect(dupErrors[0]!.message).toContain('2 times');
    expect(dupErrors[1]!.message).toContain('[S2]');

    const finishBlocked = runCli(['finish', 'dup-full', '--trust', '--allow-no-red', 'test'], dir);
    expect(finishBlocked.status).not.toBe(0);
    expect(finishBlocked.stderr).toContain('DUPLICATE_SCENARIO_ID');

    // Fix IDs to unique ascending [S1], [S2], [S3], [S4], plus a second capability spec using [S1] -> VALID!
    fs.writeFileSync(
      path.join(fullChg.changeDir, 'specs', 'refund', 'spec.md'),
      [
        '## ADDED Requirements',
        '',
        '### Requirement: Refund Service',
        'Handles refunds.',
        '',
        '#### Scenario [S1]: Full refund',
        '- **WHEN** full refund',
        '- **THEN** succeeds',
        '',
        '#### Scenario [S2]: Partial refund',
        '- **WHEN** partial refund',
        '- **THEN** succeeds',
        '',
        '#### Scenario [S3]: Rejects over-refund',
        '- **WHEN** over limit',
        '- **THEN** throws',
        '',
        '#### Scenario [S4]: Rejects forged token',
        '- **WHEN** forged token',
        '- **THEN** throws',
        '',
        '### Invariant: Refund never exceeds payment'
      ].join('\n'),
      'utf8'
    );
    fs.mkdirSync(path.join(fullChg.changeDir, 'specs', 'audit'), { recursive: true });
    fs.writeFileSync(
      path.join(fullChg.changeDir, 'specs', 'audit', 'spec.md'),
      [
        '## ADDED Requirements',
        '',
        '### Requirement: Audit Log',
        'Logs refunds.',
        '',
        '#### Scenario [S1]: Logs without PAN',
        '- **WHEN** refund succeeds',
        '- **THEN** logs redacted record',
        '',
        '### Invariant: PAN never logged'
      ].join('\n'),
      'utf8'
    );
    const valClean = validateChange(dir, 'dup-full', { ignoreEvidenceState: true });
    expect(valClean.issues.filter((i) => i.code === 'DUPLICATE_SCENARIO_ID')).toHaveLength(0);
    expect(valClean.valid).toBe(true);

    // 2. Quick mode: duplicate [S1] inside micro spec.md -> DUPLICATE_SCENARIO_ID error
    const qNew = runCli(['new', 'dup-quick', '--mode', 'quick'], dir);
    expect(qNew.status).toBe(0);
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'dup-quick', 'spec.md'),
      [
        '# Quick: Dup',
        '',
        '#### Scenario [S1]: First',
        '- **WHEN** a',
        '- **THEN** b',
        '',
        '#### Scenario [S1]: Second',
        '- **WHEN** c',
        '- **THEN** d',
        '',
        '### Invariant: Must stay safe'
      ].join('\n'),
      'utf8'
    );
    const valQuick = validateChange(dir, 'dup-quick');
    expect(valQuick.valid).toBe(false);
    expect(valQuick.issues.some((i) => i.code === 'DUPLICATE_SCENARIO_ID')).toBe(true);
  });

  it('filters specrule/ internal paths (including .probes/) out of review-planner untrackedFiles and review brief', () => {
    const dir = createTempRepo();
    const chg = createChange(dir, {
      id: 'probe-untracked',
      mode: 'full',
      capability: 'auth',
      noTasks: true,
      lang: 'en'
    });
    fs.mkdirSync(path.join(dir, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'auth', 'guard.ts'), 'export const allow = () => true;\n', 'utf8');
    const probesDir = path.join(chg.changeDir, '.probes');
    fs.mkdirSync(probesDir, { recursive: true });
    fs.writeFileSync(
      path.join(probesDir, '__sr_probe_adversarial.test.ts'),
      'export const probePlaceholder = true;\n',
      'utf8'
    );

    const plan = computeReviewPlan(dir, 'probe-untracked');
    expect(plan.untrackedFiles).toContain('src/auth/guard.ts');
    expect(plan.untrackedFiles.some((f) => f.startsWith('specrule/'))).toBe(false);

    const brief = buildReviewBrief(dir, 'probe-untracked');
    expect(brief.text).not.toContain('__sr_probe_adversarial.test.ts');
  });
});
