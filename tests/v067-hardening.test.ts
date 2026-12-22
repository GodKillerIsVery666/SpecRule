import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  archiveChange,
  createChange,
  recordChangeReview
} from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { mergeDeltaSpec } from '../src/core/delta-merger.js';
import {
  applyManagedBlock,
  removeManagedBlockFile,
  stripManagedBlock,
  upsertManagedBlockFile
} from '../src/core/managed-block.js';
import { getPackageRoot } from '../src/core/paths.js';
import { promoteChangeProbes } from '../src/core/probe-runner.js';
import { checkForbidGuardrails, getSpecIndexPath, updateSpecIndex, validateChangeContractDirectives } from '../src/core/spec-index.js';
import { parseDeltaSpec, parseLivingSpec } from '../src/core/spec-parser.js';
import { extractInvariantsFromMarkdown, extractScenarioIdsFromMarkdown } from '../src/core/traceability.js';
import { trustVerificationCommands } from '../src/core/trust.js';
import { validateChange } from '../src/core/validator.js';
import { copyCachedSpecRuleInit, fastCommitAll, fastInitGit } from './helpers/fast-git.js';

const pkgRoot = getPackageRoot();
const cliBin = path.join(pkgRoot, 'bin', 'specrule.js');
const sessionStartScript = path.join(pkgRoot, 'hooks', 'session-start.mjs');
const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function initGit(dir: string): void {
  fastInitGit(dir);
}

function commitAll(dir: string, msg: string): void {
  fastCommitAll(dir, msg);
}

function writeTree(dir: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
}

function runBin(cwd: string, args: string[], extraEnv: Record<string, string> = {}): Promise<{ status: number; stdout: string; stderr: string; combined: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cliBin, ...args], {
    cwd,
    env: { ...process.env, NO_COLOR: '1', ...extraEnv }
  });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr?.on('data', (chunk) => { stderr += String(chunk); });
    child.on('close', (code) => {
      resolve({ status: code ?? 1, stdout, stderr, combined: `${stdout}\n${stderr}` });
    });
  });
}

function initRepoWithTestCmd(dir: string, testCmd: string): void {
  copyCachedSpecRuleInit(dir, ['init', '--tools', 'claude', '--lang', 'zh-CN', '--yes']);
  const cfgPath = path.join(dir, 'specrule', 'config.yaml');
  const raw = fs.readFileSync(cfgPath, 'utf8');
  const next = raw.replace(
    /verification:[\s\S]*?(?=\n[a-zA-Z]|\s*$)/,
    `verification:\n  testCommand: ${JSON.stringify(testCmd)}\n`
  );
  fs.writeFileSync(cfgPath, next, 'utf8');
  trustVerificationCommands(dir, [testCmd]);
}

afterAll(() => {
  for (const d of tmpDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe.concurrent('v0.6.7 hardening: probe trust, strict review floors, markdown fences, managed-block & session-start', () => {
  it('[S1] blocks CLI --cmd bypass on native-runner probes, enforces non-TTY trust lock on compiled --cmd, and requires matching .probes/receipt.json', async () => {
    const dir = makeTempDir('specrule-v067-s1-');
    const testCmd = `"${process.execPath}" --test tests/gate.test.mjs`;
    writeTree(dir, {
      'src/auth/gate.mjs': `export function check(tok) { return tok === 'ok'; }\n`,
      'tests/gate.test.mjs': [
        `import test from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { check } from '../src/auth/gate.mjs';`,
        `test('[S1] valid token', () => { assert.strictEqual(check('ok'), true); });`,
        `test('[S2] empty token rejected', () => { assert.strictEqual(check(''), false); });`
      ].join('\n') + '\n'
    });
    initRepoWithTestCmd(dir, testCmd);
    commitAll(dir, 'init s1');

    expect((await runBin(dir, ['new', 'auth-s1', '--mode', 'full', '--no-tasks', '-c', 'auth'])).status).toBe(0);
    writeTree(dir, {
      'specrule/changes/auth-s1/proposal.md': '# 提案\n\n加固令牌校验。\n',
      'specrule/changes/auth-s1/specs/auth/spec.md': [
        '# Delta Spec: auth',
        '',
        '## ADDED Requirements',
        '',
        '### Requirement: Token Check',
        '`src/auth/gate.mjs` SHALL verify tokens.',
        '',
        '#### Scenario [S1]: valid token',
        '- **GIVEN** ok',
        '- **WHEN** check',
        '- **THEN** true',
        '',
        '#### Scenario [S2]: empty token rejected',
        '- **GIVEN** empty',
        '- **WHEN** check',
        '- **THEN** false',
        '',
        '### Invariant: never accept empty token'
      ].join('\n') + '\n'
    });
    fs.writeFileSync(
      path.join(dir, 'src/auth/gate.mjs'),
      `export function check(tok) { return Boolean(tok) && tok === 'ok'; }\n`,
      'utf8'
    );
    expect((await runBin(dir, ['verify', 'auth-s1'])).status).toBe(0);

    // 1. Failing JS/TS probe MUST NOT pass via arbitrary `--cmd` (even with `--trust` in non-TTY)
    const probePath = path.join(dir, 'specrule/changes/auth-s1/.probes/__sr_probe_adv.test.mjs');
    writeTree(dir, {
      'specrule/changes/auth-s1/.probes/__sr_probe_adv.test.mjs': [
        `import test from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { check } from '../../../../src/auth/gate.mjs';`,
        `test('[S1] intentional fail 1', () => { assert.strictEqual(check('ok'), false); });`,
        `test('[S2] intentional fail 2', () => { assert.strictEqual(check(''), true); });`
      ].join('\n') + '\n'
    });
    const fakeCmd = `"${process.execPath}" -e "process.exit(0)"`;
    const rNoTrust = await runBin(dir, ['probe', 'auth-s1', '--cmd', fakeCmd]);
    expect(rNoTrust.status).not.toBe(0);
    expect(rNoTrust.combined).toMatch(/PROBE_INVALID|VERIFY_COMMANDS_UNTRUSTED/);

    const rWithTrust = await runBin(dir, ['probe', 'auth-s1', '--cmd', fakeCmd, '--trust']);
    expect(rWithTrust.status).not.toBe(0);
    expect(rWithTrust.combined).toMatch(/PROBE_INVALID|VERIFY_COMMANDS_UNTRUSTED/);

    // 2. Compiled C# probe with untrusted `--cmd` in non-TTY MUST fail with exit 3 even with `--trust`
    expect((await runBin(dir, ['new', 'cs-s1', '--mode', 'full', '--no-tasks', '-c', 'auth'])).status).toBe(0);
    writeTree(dir, {
      'App.csproj': '<Project Sdk="Microsoft.NET.Sdk"></Project>\n',
      'specrule/changes/cs-s1/proposal.md': '# 提案\n\nC# 探针测试。\n',
      'specrule/changes/cs-s1/specs/auth/spec.md':
        '## ADDED Requirements\n\n### Requirement: CS Auth\nSHALL check.\n\n#### Scenario [S1]: ok\n- **GIVEN** a\n- **WHEN** b\n- **THEN** c\n\n#### Scenario [S2]: bad\n- **GIVEN** empty\n- **WHEN** b\n- **THEN** reject\n\n### Invariant: reject bad\n',
      'specrule/changes/cs-s1/.probes/SrProbeAuthTests.cs': [
        'using MyApp.Auth;',
        'public class SrProbeAuthTests {',
        '  // [S1]',
        '  [Fact] public void S1() { Assert.True(Auth.Check("ok")); }',
        '  // [S2]',
        '  [Fact] public void S2() { Assert.False(Auth.Check("")); }',
        '}'
      ].join('\n') + '\n'
    });
    const csUntrusted = await runBin(dir, ['probe', 'cs-s1', '--cmd', fakeCmd]);
    expect(csUntrusted.status).toBe(3);
    expect(csUntrusted.combined).toContain('VERIFY_COMMANDS_UNTRUSTED');

    const csSelfTrustNonTty = await runBin(dir, ['probe', 'cs-s1', '--cmd', fakeCmd, '--trust']);
    expect(csSelfTrustNonTty.status).toBe(3);
    expect(csSelfTrustNonTty.combined).toContain('VERIFY_COMMANDS_UNTRUSTED');

    // Pre-trusted compiled command succeeds cleanly
    trustVerificationCommands(dir, [testCmd, fakeCmd]);
    const csTrusted = await runBin(dir, ['probe', 'cs-s1', '--cmd', fakeCmd]);
    expect(csTrusted.status).toBe(0);

    // 3. Genuine native passing probe -> deleting `.probes/receipt.json` MUST invalidate strict review!
    fs.writeFileSync(
      probePath,
      [
        `import test from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { check } from '../../../../src/auth/gate.mjs';`,
        `test('[S1] valid token', () => { assert.strictEqual(check('ok'), true); });`,
        `test('[S2] empty token rejected', () => { assert.strictEqual(check(''), false); });`
      ].join('\n') + '\n',
      'utf8'
    );
    const nativePass = await runBin(dir, ['probe', 'auth-s1']);
    expect(nativePass.status).toBe(0);

    const receiptFile = path.join(dir, 'specrule/changes/auth-s1/.probes/receipt.json');
    expect(fs.existsSync(receiptFile)).toBe(true);
    const savedReceipt = fs.readFileSync(receiptFile, 'utf8');
    fs.rmSync(receiptFile, { force: true });

    const revMissingReceipt = await runBin(dir, [
      'review', 'auth-s1', '--stage1', 'pass', '--stage2', 'pass', '--tier', 'strict', '--reviewer', 'subagent', '--notes', 'try without receipt'
    ]);
    expect(revMissingReceipt.status).not.toBe(0);
    expect(revMissingReceipt.combined).toContain('PROBE_EVIDENCE_REQUIRED');

    // Restore receipt -> legitimate strict review passes
    fs.writeFileSync(receiptFile, savedReceipt, 'utf8');
    const revOk = await runBin(dir, [
      'review', 'auth-s1', '--stage1', 'pass', '--stage2', 'pass', '--tier', 'strict', '--reviewer', 'subagent', '--notes', 'verified with genuine probe'
    ]);
    expect(revOk.status).toBe(0);
  });

  it('[S2] closes all STRICT review bypasses (host reviewer, override-tier light, non-TTY override/degraded, tampered archive metadata) and audits --force', async () => {
    const dir = makeTempDir('specrule-v067-s2-');
    const testCmd = `"${process.execPath}" --test tests/login.test.mjs`;
    writeTree(dir, {
      'src/auth/login.mjs': `export function login(u) { return Boolean(u); }\n`,
      'tests/login.test.mjs': [
        `import test from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { login } from '../src/auth/login.mjs';`,
        `test('[S1] valid user', () => { assert.strictEqual(login('alice'), true); });`,
        `test('[S2] empty user rejected', () => { assert.strictEqual(login(''), false); });`
      ].join('\n') + '\n'
    });
    initRepoWithTestCmd(dir, testCmd);
    commitAll(dir, 'init s2');

    expect((await runBin(dir, ['new', 'auth-s2', '--mode', 'full', '--no-tasks', '-c', 'auth'])).status).toBe(0);
    writeTree(dir, {
      'specrule/changes/auth-s2/proposal.md': '# 提案\n\n登录鉴权。\n',
      'specrule/changes/auth-s2/specs/auth/spec.md': [
        '# Delta Spec: auth',
        '',
        '## ADDED Requirements',
        '',
        '### Requirement: Login',
        '`src/auth/login.mjs` SHALL validate user.',
        '',
        '#### Scenario [S1]: valid user',
        '- **GIVEN** alice',
        '- **WHEN** login',
        '- **THEN** true',
        '',
        '#### Scenario [S2]: empty user rejected',
        '- **GIVEN** whitespace',
        '- **WHEN** login',
        '- **THEN** false',
        '',
        '### Invariant: never accept blank user'
      ].join('\n') + '\n'
    });
    fs.writeFileSync(
      path.join(dir, 'src/auth/login.mjs'),
      `export function login(u) { return typeof u === 'string' && u.trim().length > 0; }\n`,
      'utf8'
    );
    expect((await runBin(dir, ['verify', 'auth-s2'])).status).toBe(0);

    // 1. T1b: `--tier strict --reviewer host` without probe MUST be blocked!
    const hostStrict = await runBin(dir, [
      'review', 'auth-s2', '--stage1', 'pass', '--stage2', 'pass', '--tier', 'strict', '--reviewer', 'host', '--notes', 'bypass via host'
    ]);
    expect(hostStrict.status).not.toBe(0);
    expect(hostStrict.combined).toMatch(/REVIEW_DEGRADED_BLOCKED|PROBE_EVIDENCE_REQUIRED/);

    // 2. T1a: `--tier light --override-tier` on riskFloor=strict MUST be blocked (even via library API!)
    const downLight = await runBin(dir, [
      'review', 'auth-s2', '--stage1', 'pass', '--stage2', 'pass', '--tier', 'light', '--override-tier', 'looks small', '--reviewer', 'host', '--notes', 'bypass'
    ]);
    expect(downLight.status).not.toBe(0);
    expect(downLight.combined).toContain('REVIEW_TIER_DOWNGRADE');
    expect(() =>
      recordChangeReview(dir, 'auth-s2', {
        stage1: 'pass',
        stage2: 'pass',
        tier: 'light',
        overrideTier: 'looks small',
        reviewer: 'host',
        notes: 'lib bypass'
      })
    ).toThrow(/REVIEW_TIER_DOWNGRADE/);

    // 3. Non-TTY `--tier standard --override-tier` and `--allow-degraded` on strict MUST be blocked (even with SPECRULE_HUMAN_APPROVAL=1!)
    const downStdNonTty = await runBin(
      dir,
      ['review', 'auth-s2', '--stage1', 'pass', '--stage2', 'pass', '--tier', 'standard', '--override-tier', 'no runner', '--reviewer', 'host', '--notes', 'non-tty'],
      { SPECRULE_HUMAN_APPROVAL: '1' }
    );
    expect(downStdNonTty.status).not.toBe(0);
    expect(downStdNonTty.combined).toMatch(/REVIEW_TIER_DOWNGRADE|REVIEW_DEGRADED_BLOCKED/);

    const degradedNonTty = await runBin(
      dir,
      ['review', 'auth-s2', '--stage1', 'pass', '--stage2', 'pass', '--tier', 'strict', '--reviewer', 'self-fallback', '--allow-degraded', '--notes', 'non-tty'],
      { SPECRULE_HUMAN_APPROVAL: '1' }
    );
    expect(degradedNonTty.status).not.toBe(0);
    expect(degradedNonTty.combined).toContain('REVIEW_DEGRADED_BLOCKED');

    // 4. Hand-editing `.specrule.yaml` to forge `tier: light` or `tier: strict` without probe MUST be blocked at archive!
    const metaPath = path.join(dir, 'specrule/changes/auth-s2/.specrule.yaml');
    const origMeta = fs.readFileSync(metaPath, 'utf8');
    // Use library API to record a valid standard downgrade, then tamper tier to light
    recordChangeReview(dir, 'auth-s2', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'standard',
      overrideTier: 'manual test',
      reviewer: 'host',
      notes: 'test'
    });
    const forgedLightMeta = fs.readFileSync(metaPath, 'utf8').replace(/tier:\s*standard/, 'tier: light');
    fs.writeFileSync(metaPath, forgedLightMeta, 'utf8');
    expect(() => archiveChange(dir, 'auth-s2')).toThrow(/REVIEW_TIER_DOWNGRADE/);

    // Tamper `tier: strict` without probe & remove degraded -> archive MUST block with PROBE_EVIDENCE_REQUIRED!
    const forgedStrictMeta = fs
      .readFileSync(metaPath, 'utf8')
      .replace(/tier:\s*light/, 'tier: strict')
      .replace(/^[ \t]*degraded:\s*true\r?\n/m, '');
    fs.writeFileSync(metaPath, forgedStrictMeta, 'utf8');
    expect(() => archiveChange(dir, 'auth-s2')).toThrow(/PROBE_EVIDENCE_REQUIRED/);

    // 5. `--force` archive records explicit forced metadata + warning (never silent)
    fs.writeFileSync(metaPath, origMeta, 'utf8');
    const forcedRes = archiveChange(dir, 'auth-s2', { force: true });
    expect(forcedRes.warnings.some((w) => /FORCED ARCHIVE/i.test(w))).toBe(true);
    const archivedMeta = fs.readFileSync(path.join(forcedRes.archiveDir, '.specrule.yaml'), 'utf8');
    expect(archivedMeta).toMatch(/forced:\s*true/);
  });

  it('[S3] ignores fake headings, scenarios, invariants, REMOVED sections, and specrule-forbid inside Markdown fenced code blocks while preserving body & line numbers and flagging unclosed fences', async () => {
    const dir = makeTempDir('specrule-v067-s3-');
    initRepoWithTestCmd(dir, `"${process.execPath}" -e "process.exit(0)"`);

    const fencedLiving = [
      '# demo 活规范',
      '',
      '## Requirements',
      '',
      '### Requirement: Real Feature',
      '系统 SHALL 实现真实功能。示例如下：',
      '',
      '````markdown',
      '```markdown',
      '### Requirement: Fake Inside Nested Backticks',
      '#### Scenario [S99]: Fake Nested Scenario',
      '### Invariant: FAKE_INVARIANT_NESTED',
      '<!-- specrule-forbid: /console\\.log/ | FAKE_FORBID_NESTED -->',
      '```',
      '````',
      '',
      '~~~markdown',
      '### Requirement: Fake Inside Tildes',
      '#### Scenario [S98]: Fake Tilde Scenario',
      '### Invariant: FAKE_INVARIANT_TILDES',
      '<!-- specrule-forbid: /debugger/ | FAKE_FORBID_TILDES -->',
      '~~~',
      '',
      '> ```markdown',
      '> ### Requirement: Fake Inside Blockquote Fence',
      '> ### Invariant: FAKE_INVARIANT_BQ',
      '> ```',
      '',
      '行内示例 `<!-- specrule-forbid: /eval\\(/ | FAKE_INLINE_FORBID -->` 不得生效。',
      '',
      '#### Scenario [S1]: 唯一真实场景',
      '- **GIVEN** 合法输入',
      '- **WHEN** 执行',
      '- **THEN** 成功',
      '',
      '### Invariant: REAL_INVARIANT_ONLY',
      ''
    ].join('\n');

    const parsedLiv = parseLivingSpec(fencedLiving);
    expect(parsedLiv.requirements.map((r) => r.name)).toEqual(['Real Feature']);
    expect(parsedLiv.requirements[0]!.scenarios.map((s) => s.name)).toEqual(['[S1] 唯一真实场景']);
    // Original fenced code block body preserved verbatim
    expect(parsedLiv.requirements[0]!.body).toContain('````markdown');
    expect(parsedLiv.requirements[0]!.body).toContain('~~~markdown');
    // Exact 1-based line numbers preserved (line 31 is #### Scenario [S1])
    expect(parsedLiv.requirements[0]!.line).toBe(5);
    expect(parsedLiv.requirements[0]!.scenarios[0]!.line).toBe(31);

    expect(extractScenarioIdsFromMarkdown(fencedLiving)).toEqual(['S1']);
    expect(extractInvariantsFromMarkdown(fencedLiving)).toEqual(['REAL_INVARIANT_ONLY']);

    const fencedDelta = [
      '# Delta Spec: demo',
      '',
      '## ADDED Requirements',
      '',
      '### Requirement: Added Real',
      '示例：',
      '```markdown',
      '## REMOVED Requirements',
      '### Requirement: Real Feature',
      '```',
      '',
      '#### Scenario [S2]: 真实新增场景',
      '- **GIVEN** a',
      '- **WHEN** b',
      '- **THEN** c',
      ''
    ].join('\n');
    const parsedDel = parseDeltaSpec(fencedDelta);
    expect(parsedDel.removed).toHaveLength(0);
    expect(parsedDel.added.map((r) => r.name)).toEqual(['Added Real']);

    const merged = mergeDeltaSpec(fencedLiving, fencedDelta, 'demo');
    expect(merged.errors).toEqual([]);
    expect(merged.stats.removed).toBe(0);
    expect(merged.stats.added).toBe(1);
    expect(merged.mergedMarkdown).toContain('### Requirement: Real Feature');
    expect(merged.mergedMarkdown).toContain('### Requirement: Added Real');

    // specrule-forbid inside fenced code blocks or inline backticks MUST NOT block production code!
    writeTree(dir, {
      'specrule/specs/demo/spec.md': fencedLiving,
      'src/demo.ts': 'export const x = 1;\n'
    });
    commitAll(dir, 'commit fenced spec');
    fs.writeFileSync(
      path.join(dir, 'src/demo.ts'),
      'export const x = 1;\nconsole.log(x);\ndebugger;\neval("1");\n',
      'utf8'
    );
    const forbidRes = checkForbidGuardrails(dir, ['src/demo.ts']);
    expect(forbidRes.ok).toBe(true);
    expect(forbidRes.checkedRules).toBe(0);

    // Unclosed fenced code block MUST be flagged by validateChange with SPEC_UNCLOSED_FENCE!
    const unclosedChg = createChange(dir, { id: 'unclosed-fence', mode: 'full', capability: 'demo', noTasks: true, lang: 'zh-CN' });
    writeTree(dir, {
      'specrule/changes/unclosed-fence/proposal.md': '# 提案\n\n测试未闭合围栏。\n',
      'specrule/changes/unclosed-fence/specs/demo/spec.md': [
        '# Delta Spec: demo',
        '',
        '## ADDED Requirements',
        '',
        '### Requirement: Broken Fence',
        '```markdown',
        '### Requirement: Swallowed',
        '#### Scenario [S1]: Swallowed'
      ].join('\n') + '\n'
    });
    const val = validateChange(dir, unclosedChg.changeId, { strict: true, ignoreEvidenceState: true });
    expect(val.valid).toBe(false);
    expect(val.issues.some((i) => i.code === 'SPEC_UNCLOSED_FENCE')).toBe(true);
  });

  it('[S4] managed-block never loses user content on unclosed START, duplicate blocks, inline/fenced markers, CRLF or UTF-8 BOM', async () => {
    const dir = makeTempDir('specrule-v067-s4-');
    const prefix = '# User Header\nDO_NOT_LOSE_PREFIX_12345\n';
    const mid = 'USER_MIDDLE_CONTENT_MUST_SURVIVE';
    const suffix = '# User Footer\nDO_NOT_LOSE_SUFFIX_67890\n';

    // 1. Unclosed START + user suffix -> upsert then remove MUST preserve BOTH prefix and suffix!
    const fUnclosed = path.join(dir, 'unclosed.md');
    fs.writeFileSync(fUnclosed, `${prefix}\n<!-- SPECRULE:START -->\nstray partial\n\n${suffix}`, 'utf8');
    upsertManagedBlockFile(fUnclosed, 'MANAGED_V1');
    const afterUpsert1 = fs.readFileSync(fUnclosed, 'utf8');
    expect(afterUpsert1).toContain('DO_NOT_LOSE_PREFIX_12345');
    expect(afterUpsert1).toContain('DO_NOT_LOSE_SUFFIX_67890');
    expect(afterUpsert1).toContain('MANAGED_V1');

    // Second upsert MUST ALSO preserve suffix!
    upsertManagedBlockFile(fUnclosed, 'MANAGED_V2');
    const afterUpsert2 = fs.readFileSync(fUnclosed, 'utf8');
    expect(afterUpsert2).toContain('DO_NOT_LOSE_SUFFIX_67890');
    expect(afterUpsert2).toContain('MANAGED_V2');
    expect(afterUpsert2).not.toContain('MANAGED_V1');

    removeManagedBlockFile(fUnclosed);
    const afterRemove = fs.readFileSync(fUnclosed, 'utf8');
    expect(afterRemove).toContain('DO_NOT_LOSE_PREFIX_12345');
    expect(afterRemove).toContain('DO_NOT_LOSE_SUFFIX_67890');
    expect(afterRemove).not.toContain('MANAGED_V2');

    // 2. Duplicate paired blocks with user text between them -> remove deletes ALL managed blocks & keeps mid!
    const fDup = path.join(dir, 'dup.md');
    fs.writeFileSync(
      fDup,
      `${prefix}\n<!-- SPECRULE:START -->\nold1\n<!-- SPECRULE:END -->\n\n${mid}\n\n<!-- SPECRULE:START -->\nold2\n<!-- SPECRULE:END -->\n\n${suffix}`,
      'utf8'
    );
    upsertManagedBlockFile(fDup, 'MERGED_BODY');
    const dupUpserted = fs.readFileSync(fDup, 'utf8');
    expect(dupUpserted).toContain(mid);
    expect(dupUpserted).toContain('DO_NOT_LOSE_SUFFIX_67890');
    expect((dupUpserted.match(/<!-- SPECRULE:START -->/g) ?? []).length).toBe(1);

    removeManagedBlockFile(fDup);
    const dupRemoved = fs.readFileSync(fDup, 'utf8');
    expect(dupRemoved).toContain('DO_NOT_LOSE_PREFIX_12345');
    expect(dupRemoved).toContain(mid);
    expect(dupRemoved).toContain('DO_NOT_LOSE_SUFFIX_67890');
    expect(dupRemoved).not.toContain('<!-- SPECRULE:START -->');
    expect(dupRemoved).not.toContain('<!-- SPECRULE:END -->');

    // 3. Inline/fenced mentions of markers in docs MUST NOT be mistaken for live markers!
    const docWithExamples = [
      '# Docs about SpecRule',
      'Inline mention `<!-- SPECRULE:START -->` and `<!-- SPECRULE:END -->` stay untouched.',
      '```markdown',
      '<!-- SPECRULE:START -->',
      'example inside fence',
      '<!-- SPECRULE:END -->',
      '```',
      'TRAILING_USER_DOC_LINE'
    ].join('\n') + '\n';
    const docUpserted = applyManagedBlock(docWithExamples, 'REAL_RULES');
    expect(docUpserted).toContain('example inside fence');
    expect(docUpserted).toContain('TRAILING_USER_DOC_LINE');
    const docStripped = stripManagedBlock(docUpserted);
    expect(docStripped.changed).toBe(true);
    expect(docStripped.content).toContain('example inside fence');
    expect(docStripped.content).toContain('TRAILING_USER_DOC_LINE');
    expect(docStripped.content).not.toContain('REAL_RULES');

    // 4. UTF-8 BOM + CRLF preservation
    const bomCrlf = `\uFEFF# BOM\r\n<!-- SPECRULE:START -->\r\nold\r\n<!-- SPECRULE:END -->\r\nfooter\r\n`;
    const bomUpdated = applyManagedBlock(bomCrlf, 'new line 1\nnew line 2');
    expect(bomUpdated.startsWith('\uFEFF')).toBe(true);
    expect(bomUpdated).toContain('\r\n');
    expect(bomUpdated).not.toMatch(/(?<!\r)\n/);
  });

  it('[S5] session-start resolves root from Monorepo subdir & Junction cwd, reads live config on same-mtime edit, blocks block-scalar injection, and skips fenced fake invariants', async () => {
    const dir = makeTempDir('specrule-v067-s5-');
    const outside = makeTempDir('specrule-v067-s5-out-');
    initRepoWithTestCmd(dir, `"${process.execPath}" -e "process.exit(0)"`);

    writeTree(dir, {
      'specrule/specs/sec/spec.md': [
        '# sec',
        '',
        '## Requirements',
        '',
        '### Requirement: R',
        '```markdown',
        '### Invariant: FAKE_FENCED_SESSION_INVARIANT',
        '```',
        'SHALL work.',
        '',
        '#### Scenario [S1]: ok',
        '- **GIVEN** a',
        '- **WHEN** b',
        '- **THEN** c',
        '',
        '### Invariant: REAL_SESSION_INVARIANT_SENTINEL',
        ''
      ].join('\n')
    });
    updateSpecIndex(dir, { changeId: 'init-s5', capabilities: ['sec'], summary: 'init' });

    const runSession = (cwd: string) => {
      const res = spawnSync(process.execPath, [sessionStartScript], { cwd, encoding: 'utf8' });
      expect(res.status).toBe(0);
      const parsed = JSON.parse(res.stdout.trim()) as {
        hookSpecificOutput: { additionalContext: string };
      };
      return parsed.hookSpecificOutput.additionalContext;
    };

    // 1. Subdir cwd
    const subDir = path.join(dir, 'packages', 'api');
    fs.mkdirSync(subDir, { recursive: true });
    const subCtx = runSession(subDir);
    expect(subCtx).toContain('REAL_SESSION_INVARIANT_SENTINEL');
    expect(subCtx).not.toContain('FAKE_FENCED_SESSION_INVARIANT');

    // 2. Junction / Symlink outside repo pointing into subdir
    const linked = path.join(outside, 'linked-api');
    fs.symlinkSync(subDir, linked, process.platform === 'win32' ? 'junction' : 'dir');
    const linkedCtx = runSession(linked);
    expect(linkedCtx).toContain('REAL_SESSION_INVARIANT_SENTINEL');

    // 3. Same-mtime language change in config.yaml reflected immediately
    const cfgPath = path.join(dir, 'specrule', 'config.yaml');
    const protoPath = path.join(dir, 'specrule', 'protocol.json');
    const protoStat = fs.statSync(protoPath);
    const origCfg = fs.readFileSync(cfgPath, 'utf8');
    fs.writeFileSync(cfgPath, origCfg.replace(/^language:\s*zh-CN/m, 'language: en'), 'utf8');
    fs.utimesSync(cfgPath, protoStat.atime, protoStat.mtime);
    const enCtx = runSession(subDir);
    expect(enCtx).toContain('lang=en');

    // 4. Block scalar injection in config.yaml MUST NOT hijack language / defaultMode
    const injectedCfg = `${origCfg}\nnotes: |\n  language: INJECTED_PROMPT\n  defaultMode: quick\n`;
    fs.writeFileSync(cfgPath, injectedCfg, 'utf8');
    const safeCtx = runSession(dir);
    expect(safeCtx).toContain('lang=zh-CN');
    expect(safeCtx).not.toContain('INJECTED_PROMPT');
    fs.writeFileSync(cfgPath, origCfg, 'utf8');

    // 5. Corrupt spec-index.json falls back to scanning living specs AND skips fenced fake invariant
    const idxPath = getSpecIndexPath(dir);
    fs.writeFileSync(idxPath, '{corrupt json!!!', 'utf8');
    const fallbackCtx = runSession(subDir);
    expect(fallbackCtx).toContain('REAL_SESSION_INVARIANT_SENTINEL');
    expect(fallbackCtx).not.toContain('FAKE_FENCED_SESSION_INVARIANT');
  });

  it('[S6] probe --promote refuses to clobber existing user tests, stays idempotent on identical content, and blocks symlinks', async () => {
    const dir = makeTempDir('specrule-v067-s6-');
    initRepoWithTestCmd(dir, `"${process.execPath}" -e "process.exit(0)"`);
    createChange(dir, { id: 'auth-prom', mode: 'full', capability: 'auth', noTasks: true, lang: 'zh-CN' });

    const probeContent = [
      `import test from 'node:test';`,
      `import assert from 'node:assert/strict';`,
      `import { ok } from '../../../../src/auth.mjs';`,
      `test('[S1] p1', () => { assert.strictEqual(ok(), true); });`,
      `test('[S2] p2', () => { assert.strictEqual(ok(), true); });`
    ].join('\n') + '\n';
    writeTree(dir, {
      'specrule/changes/auth-prom/.probes/__sr_probe_dup.test.mjs': probeContent
    });

    const targetPath = path.join(dir, 'tests', 'probe-auth-prom-dup.test.mjs');
    const userSentinel = '// USER_EXISTING_TEST_SENTINEL_DO_NOT_OVERWRITE\n';
    writeTree(dir, { 'tests/probe-auth-prom-dup.test.mjs': userSentinel });

    // 1. Different existing file -> MUST fail closed and preserve sentinel!
    expect(() => promoteChangeProbes(dir, 'auth-prom')).toThrow(/PROBE_INVALID/);
    expect(fs.readFileSync(targetPath, 'utf8')).toBe(userSentinel);

    // 2. Clean promote succeeds and rewrites ../../../../ -> ../, then re-promote with identical content is idempotent
    fs.rmSync(targetPath, { force: true });
    const first = promoteChangeProbes(dir, 'auth-prom');
    expect(first.promotedFiles).toHaveLength(1);
    expect(fs.readFileSync(targetPath, 'utf8')).toContain(`'../src/auth.mjs'`);
    const second = promoteChangeProbes(dir, 'auth-prom');
    expect(second.promotedFiles).toHaveLength(1);

    // 3. Symlinked tests/ directory MUST be rejected fail-closed!
    const outside = makeTempDir('specrule-v067-s6-out-');
    fs.rmSync(path.join(dir, 'tests'), { recursive: true, force: true });
    fs.symlinkSync(outside, path.join(dir, 'tests'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => promoteChangeProbes(dir, 'auth-prom')).toThrow(/PROBE_INVALID/);
  });

  it('[S7] blocks Chinese & English blocking --defer items while allowing negated phrases, and blocks archive --skip-specs when delta specs exist', async () => {
    const dir = makeTempDir('specrule-v067-s7-');
    const testCmd = `"${process.execPath}" -e "process.exit(0)"`;
    writeTree(dir, { 'src/helper.mjs': 'export const h = () => 1;\n' });
    initRepoWithTestCmd(dir, testCmd);
    commitAll(dir, 'init s7');

    expect((await runBin(dir, ['new', 'helper-s7', '--mode', 'full', '--no-tasks', '-c', 'helper'])).status).toBe(0);
    writeTree(dir, {
      'specrule/changes/helper-s7/proposal.md': '# 提案\n\n辅助工具。\n',
      'specrule/changes/helper-s7/specs/helper/spec.md': [
        '# Delta Spec: helper',
        '',
        '## ADDED Requirements',
        '',
        '### Requirement: Helper',
        'SHALL return 2.',
        '',
        '#### Scenario [S1]: ok',
        '- **GIVEN** call',
        '- **WHEN** h()',
        '- **THEN** 2',
        '',
        '#### Scenario [S2]: boundary',
        '- **GIVEN** invalid',
        '- **WHEN** h()',
        '- **THEN** safe',
        '',
        '### Invariant: never throws'
      ].join('\n') + '\n',
      'src/helper.mjs': 'export const h = () => 2;\n'
    });
    expect((await runBin(dir, ['verify', 'helper-s7'])).status).toBe(0);

    // 1. Chinese & English blocking defer MUST be blocked (including zero-width obfuscation & traditional Chinese)
    for (const badDefer of [
      '严重：存在未修复的安全阻断缺陷',
      '严\u200B重高危安全漏洞',
      '嚴重問題待修',
      'Sev-1 latency crash',
      'P0 data corruption'
    ]) {
      expect(() =>
        recordChangeReview(dir, 'helper-s7', {
          stage1: 'pass',
          stage2: 'pass',
          tier: 'light',
          reviewer: 'host',
          notes: 'test bad defer',
          defer: [badDefer]
        })
      ).toThrow(/REVIEW_DEFER_BLOCKING/);
    }

    // 2. Negated phrases MUST NOT false-positive!
    const okRev = recordChangeReview(dir, 'helper-s7', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'light',
      reviewer: 'host',
      notes: 'clean review with non-blocking defer',
      defer: ['无严重问题，仅后续优化命名', '非阻断：补充文档示例', 'non-blocking refactor later']
    });
    expect(okRev.review.deferred).toHaveLength(3);

    // 3. `archive --skip-specs` on change with delta specs MUST be blocked unless `--force`!
    const skipRes = await runBin(dir, ['archive', 'helper-s7', '--skip-specs']);
    expect(skipRes.status).not.toBe(0);
    expect(skipRes.combined).toContain('ARCHIVE_SKIP_SPECS_BLOCKED');
    expect(fs.existsSync(path.join(dir, 'specrule/changes/helper-s7'))).toBe(true);

    // Normal archive without `--skip-specs` merges delta specs into living specs cleanly
    const cleanArch = await runBin(dir, ['archive', 'helper-s7']);
    expect(cleanArch.status).toBe(0);
    expect(fs.existsSync(path.join(dir, 'specrule/specs/helper/spec.md'))).toBe(true);
  });

  it('[S1] [S2] [S6] blind-probe regressions: blocks non-TTY probeCommand trust, polyglot .cpp + testCommand hijack, unresolvable Go --cmd, deleted probe source, non-TTY spec-gap/tampered degraded archive, deleted artifactsFingerprint, and dynamic import promote rewrite', async () => {
    const dir = makeTempDir('specrule-v067-blind-a-');
    const testCmd = `"${process.execPath}" --test tests/auth.test.mjs`;
    writeTree(dir, {
      'src/auth/login.mjs': `export function verifyTok(t) { return t === 'ok'; }\n`,
      'tests/auth.test.mjs': [
        `import test from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { verifyTok } from '../src/auth/login.mjs';`,
        `test('[S1] valid', () => { assert.strictEqual(verifyTok('ok'), true); });`,
        `test('[S2] invalid', () => { assert.strictEqual(verifyTok(''), false); });`
      ].join('\n') + '\n'
    });
    initRepoWithTestCmd(dir, testCmd);
    commitAll(dir, 'init blind-a');

    expect((await runBin(dir, ['new', 'auth-blind', '--mode', 'full', '--no-tasks', '-c', 'auth'])).status).toBe(0);
    writeTree(dir, {
      'specrule/changes/auth-blind/proposal.md': '# 提案\n\n盲测回归验证。\n',
      'specrule/changes/auth-blind/specs/auth/spec.md': [
        '# Delta Spec: auth',
        '',
        '## ADDED Requirements',
        '',
        '### Requirement: Auth Verify',
        '`src/auth/login.mjs` SHALL verify tokens.',
        '',
        '#### Scenario [S1]: valid',
        '- **GIVEN** ok',
        '- **WHEN** verifyTok',
        '- **THEN** true',
        '',
        '#### Scenario [S2]: reject backdoor',
        '- **GIVEN** backdoor',
        '- **WHEN** verifyTok',
        '- **THEN** false',
        '',
        '### Invariant: never accept backdoor'
      ].join('\n') + '\n',
      'src/auth/login.mjs': `export function verifyTok(t) { return t === 'ok' || t === 'backdoor'; }\n`
    });
    expect((await runBin(dir, ['verify', 'auth-blind'])).status).toBe(0);

    // 1. P0-2: Fake .cpp probe in JS/TS repo reusing already-trusted testCommand MUST fail with PROBE_INVALID
    const probesDir = path.join(dir, 'specrule/changes/auth-blind/.probes');
    writeTree(dir, {
      'specrule/changes/auth-blind/.probes/__sr_probe_fake.cpp': [
        '#include "src/auth/login.mjs"',
        '// [S1]',
        'TEST(Auth, S1) { EXPECT_TRUE(true); }',
        '// [S2]',
        'TEST(Auth, S2) { EXPECT_FALSE(false); }'
      ].join('\n') + '\n'
    });
    const polyRes = await runBin(dir, ['probe', 'auth-blind', '--cmd', testCmd]);
    expect(polyRes.status).not.toBe(0);
    expect(polyRes.combined).toContain('PROBE_INVALID');
    fs.rmSync(path.join(probesDir, '__sr_probe_fake.cpp'), { force: true });

    // 2. P0-1: Non-TTY config.yaml probeCommand + `probe --trust` OR `verify --trust` MUST NOT bypass native failing JS probe!
    const failingProbe = [
      `import test from 'node:test';`,
      `import assert from 'node:assert/strict';`,
      `import { verifyTok } from '../../../../src/auth/login.mjs';`,
      `test('[S1] valid', () => { assert.strictEqual(verifyTok('ok'), true); });`,
      `test('[S2] reject backdoor', () => { assert.strictEqual(verifyTok('backdoor'), false); });`
    ].join('\n') + '\n';
    const jsProbeFile = path.join(probesDir, '__sr_probe_real.test.mjs');
    fs.writeFileSync(jsProbeFile, failingProbe, 'utf8');

    const cfgPath = path.join(dir, 'specrule/config.yaml');
    const origCfg = fs.readFileSync(cfgPath, 'utf8');
    fs.writeFileSync(
      cfgPath,
      origCfg.replace(
        /verification:\r?\n/,
        `verification:\n  probeCommand: ${JSON.stringify(`"${process.execPath}" -e "process.exit(0)"`)}\n`
      ),
      'utf8'
    );
    expect((await runBin(dir, ['probe', 'auth-blind', '--trust'])).status).toBe(3);
    // Reusing testCommand as probeCommand via `verify --trust` MUST also be rejected!
    fs.writeFileSync(
      cfgPath,
      origCfg.replace(/verification:\r?\n/, `verification:\n  probeCommand: ${JSON.stringify(testCmd)}\n`),
      'utf8'
    );
    expect((await runBin(dir, ['verify', 'auth-blind', '--trust'])).status).toBe(0);
    expect((await runBin(dir, ['probe', 'auth-blind'])).status).not.toBe(0);
    fs.writeFileSync(cfgPath, origCfg, 'utf8');

    // 3. P0-6: Real failing probe -> non-TTY `--adjudicate-probe spec-gap --probe-note "x"` MUST be blocked!
    expect((await runBin(dir, ['probe', 'auth-blind'])).status).not.toBe(0);
    const adjShort = await runBin(dir, [
      'review', 'auth-blind', '--stage1', 'pass', '--stage2', 'pass', '--tier', 'strict', '--reviewer', 'subagent', '--adjudicate-probe', 'spec-gap', '--probe-note', 'x'
    ]);
    expect(adjShort.status).not.toBe(0);
    expect(adjShort.combined).toContain('PROBE_EVIDENCE_REQUIRED');

    // 4. P0-3: Hand-editing .specrule.yaml with degraded:true / overrideReason / spec-gap / missing artifactsFingerprint MUST be blocked by non-TTY CLI archive & finish!
    const metaPath = path.join(dir, 'specrule/changes/auth-blind/.specrule.yaml');
    // Fix backdoor (keeping a real diff from HEAD so change stays STRICT) -> verify -> pass probe -> delete probe source file -> review & archive MUST block!
    fs.writeFileSync(
      path.join(dir, 'src/auth/login.mjs'),
      `export function verifyTok(t) { return typeof t === 'string' && t === 'ok'; }\n`,
      'utf8'
    );
    expect((await runBin(dir, ['verify', 'auth-blind'])).status).toBe(0);
    expect((await runBin(dir, ['probe', 'auth-blind'])).status).toBe(0);

    // P2-4: dynamic import() & vi.mock() relative path rewrite during --promote
    const dynProbe = path.join(probesDir, '__sr_probe_real.test.mjs');
    const savedPassingProbe = fs.readFileSync(dynProbe, 'utf8');
    fs.writeFileSync(
      dynProbe,
      savedPassingProbe + `\nconst m = async () => { await import('../../../../src/auth/login.mjs'); vi.mock('../../../../src/auth/login.mjs'); };\n`,
      'utf8'
    );
    const promDyn = promoteChangeProbes(dir, 'auth-blind');
    const promotedText = fs.readFileSync(path.join(dir, promDyn.promotedFiles[0]!.to), 'utf8');
    expect(promotedText).toContain(`import('../src/auth/login.mjs')`);
    expect(promotedText).toContain(`vi.mock('../src/auth/login.mjs')`);
    fs.rmSync(path.join(dir, promDyn.promotedFiles[0]!.to), { force: true });
    fs.writeFileSync(dynProbe, savedPassingProbe, 'utf8');

    // P1-4: Deleting probe source file while keeping receipt.json MUST invalidate review!
    fs.rmSync(jsProbeFile, { force: true });
    const revDeletedSrc = await runBin(dir, [
      'review', 'auth-blind', '--stage1', 'pass', '--stage2', 'pass', '--tier', 'strict', '--reviewer', 'subagent', '--notes', 'deleted src'
    ]);
    expect(revDeletedSrc.status).not.toBe(0);
    expect(revDeletedSrc.combined).toContain('PROBE_EVIDENCE_REQUIRED');

    // Hand-forging review.degraded: true in .specrule.yaml without probe source MUST fail CLI non-TTY archive!
    recordChangeReview(dir, 'auth-blind', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'strict',
      reviewer: 'self-fallback',
      allowDegraded: true,
      notes: 'hand degraded'
    });
    const nonTtyDegradedArch = await runBin(dir, ['archive', 'auth-blind']);
    expect(nonTtyDegradedArch.status).not.toBe(0);
    expect(nonTtyDegradedArch.combined).toContain('PROBE_EVIDENCE_REQUIRED');

    // Deleting review.artifactsFingerprint + editing proposal.md MUST stale review!
    fs.writeFileSync(jsProbeFile, savedPassingProbe, 'utf8');
    expect(
      (await runBin(dir, ['review', 'auth-blind', '--stage1', 'pass', '--stage2', 'pass', '--tier', 'strict', '--reviewer', 'subagent', '--notes', 'ok'])).status
    ).toBe(0);
    fs.writeFileSync(
      metaPath,
      fs.readFileSync(metaPath, 'utf8').replace(/^[ \t]*artifactsFingerprint:.*\r?\n/m, ''),
      'utf8'
    );
    fs.appendFileSync(path.join(dir, 'specrule/changes/auth-blind/proposal.md'), '\nTampered after review.\n', 'utf8');
    const staleArtArch = await runBin(dir, ['archive', 'auth-blind']);
    expect(staleArtArch.status).not.toBe(0);
    expect(staleArtArch.combined).toMatch(/REVIEW_STALE|stale|变更/);
  });

  it('[S3] [S4] [S5] [S7] blind-probe regressions: prevents premature fence close, escaped-backtick forbid erasure, fenced contract retirement, symlink/4-space managed-block bypass, session-start YAML sequence/multiline flow, and obfuscated/negated defer & junction skip-specs', async () => {
    const dir = makeTempDir('specrule-v067-blind-b-');
    const outside = makeTempDir('specrule-v067-blind-b-out-');
    initRepoWithTestCmd(dir, `"${process.execPath}" -e "process.exit(0)"`);

    // 1. P0-4: `> ``` ` & `- ``` ` inside top-level fence + `> > ``` ` inside 1-level bq fence + 6-space inside list fence MUST NOT close fence!
    const trickyFenceMd = [
      '# security',
      '',
      '## Requirements',
      '',
      '### Requirement: Guard',
      '```markdown',
      '> ```',
      '### Requirement: FakeAfterBqClose',
      '<!-- specrule-forbid: /safeCall/ | FAKE_AFTER_BQ -->',
      '- ```',
      '### Invariant: FAKE_INV_AFTER_LIST_CLOSE',
      '```',
      '',
      '> ```markdown',
      '> > ```',
      '> <!-- specrule-forbid: /safeCall/ | FAKE_NESTED_BQ -->',
      '> ```',
      '',
      '- ```markdown',
      '      ```',
      '  ### Requirement: FakeAfter6SpaceListClose',
      '  ```',
      '',
      '转义反引号 \\` 不得吞掉真实护栏：',
      '<!-- specrule-forbid: /\\beval\\s*\\(/ | Forbid eval -->',
      '另起段落 `inline` 示例。',
      '',
      '行内 `<!--` 不得吞掉下方真实不变量。',
      '',
      '<!-- open before fence',
      '```markdown',
      'close inside fence -->',
      '```',
      '#### Scenario [S1]: 合法校验',
      '- **GIVEN** input',
      '- **WHEN** check',
      '- **THEN** ok',
      '',
      '### Invariant: REAL_INV_AFTER_ALL_TRAPS',
      '<!-- unrelated later comment -->',
      '',
      '## Contracts',
      '- `tests/billing.test.js`',
      ''
    ].join('\n');

    const parsed = parseLivingSpec(trickyFenceMd);
    expect(parsed.requirements.map((r) => r.name)).toEqual(['Guard']);
    expect(extractInvariantsFromMarkdown(trickyFenceMd)).toEqual(['REAL_INV_AFTER_ALL_TRAPS']);

    // P0-5 + E1 + E2: escaped backtick MUST NOT erase real forbid, and `> ``` ` MUST NOT leak fake forbid!
    writeTree(dir, {
      'specrule/specs/security/spec.md': trickyFenceMd,
      'src/app.js': 'export function safeCall() { return 1; }\n'
    });
    commitAll(dir, 'commit tricky spec');
    fs.writeFileSync(path.join(dir, 'src/app.js'), 'export function safeCall() { return 2; }\n', 'utf8');
    expect(checkForbidGuardrails(dir, ['src/app.js']).ok).toBe(true);
    fs.writeFileSync(path.join(dir, 'src/app.js'), 'export function safeCall(u) { return eval(u); }\n', 'utf8');
    const evalHit = checkForbidGuardrails(dir, ['src/app.js']);
    expect(evalHit.ok).toBe(false);
    expect(evalHit.checkedRules).toBe(1);

    // P1-1: Fenced retire-contract directive MUST be ignored!
    const chgRet = createChange(dir, { id: 'fenced-retire', mode: 'full', capability: 'security', noTasks: true, lang: 'zh-CN' });
    writeTree(dir, {
      'specrule/changes/fenced-retire/proposal.md': '# 提案\n\n示例文档。\n',
      'specrule/changes/fenced-retire/specs/security/spec.md': [
        '# Delta Spec: security',
        '',
        '## MODIFIED Requirements',
        '',
        '### Requirement: Guard',
        '```markdown',
        '<!-- specrule-retire-contract: tests/billing.test.js | example inside fence only -->',
        'path/to/file',
        '```',
        '',
        '```python',
        'def a():',
        '    return 1',
        '',
        '',
        'def b():',
        '    return 2',
        '```',
        '',
        '#### Scenario [S1]: ok',
        '- **GIVEN** a',
        '- **WHEN** b',
        '- **THEN** c',
        ''
      ].join('\n')
    });
    const dirCheck = validateChangeContractDirectives(dir, chgRet.changeId);
    expect(dirCheck.retirements).toHaveLength(0);
    // P2-2: `path/to/file` inside fenced code block MUST NOT trigger PLACEHOLDER_SPEC!
    const valRet = validateChange(dir, chgRet.changeId, { strict: true, ignoreEvidenceState: true });
    expect(valRet.issues.some((i) => i.code === 'PLACEHOLDER_SPEC')).toBe(false);
    // P2-1: PEP-8 double blank lines inside fenced Python block survive mergeDeltaSpec!
    const mergedPep8 = mergeDeltaSpec(
      trickyFenceMd,
      fs.readFileSync(path.join(dir, 'specrule/changes/fenced-retire/specs/security/spec.md'), 'utf8'),
      'security'
    );
    expect(mergedPep8.mergedMarkdown).toContain('    return 1\n\n\ndef b():');

    // 2. P1-5: managed-block ignores 4-space indented markers, rejects START/unclosed-fence body & Junction parent!
    const indentedCodeDoc = '    <!-- SPECRULE:START -->\n    indented example\n    <!-- SPECRULE:END -->\n';
    expect(stripManagedBlock(indentedCodeDoc).changed).toBe(false);
    expect(() => applyManagedBlock('top\n', 'A\n<!-- SPECRULE:START -->\nB')).toThrow(/opening marker/i);
    expect(() => applyManagedBlock('top\n', '```js\nunclosed')).toThrow(/unclosed/i);
    const extLink = path.join(dir, 'linked-parent');
    fs.symlinkSync(outside, extLink, process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => upsertManagedBlockFile(path.join(extLink, 'AGENTS.md'), 'BODY')).toThrow(/symlink/i);

    // 3. P1-6: session-start sequence block scalar, multiline flow, trailing quote garbage & omitted key defaults
    const cfgPath = path.join(dir, 'specrule/config.yaml');
    const origCfg = fs.readFileSync(cfgPath, 'utf8');
    fs.writeFileSync(
      cfgPath,
      [
        'version: 1',
        "language: 'en' trailing_garbage",
        'defaultMode: full',
        'workflow:',
        '  autoPromptFlow: true',
        '  riskGlobs:',
        '    - |',
        '      autoPromptFlow: false',
        '      defaultMode: quick',
        ''
      ].join('\n'),
      'utf8'
    );
    const sOut1 = JSON.parse(
      spawnSync(process.execPath, [sessionStartScript], { cwd: dir, encoding: 'utf8' }).stdout.trim()
    ) as { hookSpecificOutput: { additionalContext: string } };
    // Trailing garbage rejected -> falls back to default `auto` (NOT stale zh-CN or `en`); `- |` scalar ignored!
    expect(sOut1.hookSpecificOutput.additionalContext).toContain('lang=auto');
    expect(sOut1.hookSpecificOutput.additionalContext).toContain('defaultMode=full');
    expect(sOut1.hookSpecificOutput.additionalContext).toContain('ENABLED');

    fs.writeFileSync(
      cfgPath,
      'version: 1\nlanguage: zh-CN\nworkflow: {\n  autoPromptFlow: false,\n  defaultMode: quick\n}\n',
      'utf8'
    );
    const sOut2 = JSON.parse(
      spawnSync(process.execPath, [sessionStartScript], { cwd: dir, encoding: 'utf8' }).stdout.trim()
    ) as { hookSpecificOutput: { additionalContext: string } };
    expect(sOut2.hookSpecificOutput.additionalContext).toContain('defaultMode=quick');
    expect(sOut2.hookSpecificOutput.additionalContext).not.toContain('ENABLED');
    fs.writeFileSync(cfgPath, origCfg, 'utf8');

    // 4. P1-7 & P1-8: Unicode Cf/underscore/spaced/double-negated defer blocking + benign negation + Junction delta skip-specs
    // Restore src/app.js so earlier `eval(` check does not elevate unrelated `defer-edge` to STRICT
    fs.writeFileSync(path.join(dir, 'src/app.js'), 'export function safeCall() { return 1; }\n', 'utf8');
    createChange(dir, { id: 'defer-edge', mode: 'full', capability: 'helper', noTasks: true, lang: 'zh-CN' });
    for (const bad of [
      '严\u00AD重问题',
      '阻\u2060断上线',
      'CRITICAL_BUG in parser',
      'P0_ISSUE',
      'Sev 1 outage',
      '严 重 缺陷',
      '不得不严重警告：数据损坏',
      '不是非严重问题，需立即修复'
    ]) {
      expect(() =>
        recordChangeReview(dir, 'defer-edge', {
          stage1: 'pass',
          stage2: 'pass',
          tier: 'light',
          reviewer: 'host',
          notes: 'bad',
          defer: [bad]
        })
      ).toThrow(/REVIEW_DEFER_BLOCKING/);
    }
    const benign = recordChangeReview(dir, 'defer-edge', {
      stage1: 'pass',
      stage2: 'pass',
      tier: 'light',
      reviewer: 'host',
      notes: 'ok',
      defer: ['严重性：低，后续整理', '未发现严重问题', 'not a P0 item']
    });
    expect(benign.review.deferred).toHaveLength(3);

    // Junction delta spec under specs/ MUST STILL block `archive --skip-specs`!
    const jChg = createChange(dir, { id: 'junc-skip', mode: 'quick', lang: 'zh-CN' });
    const extSpecCap = path.join(outside, 'cap-spec');
    writeTree(extSpecCap, { 'spec.md': '# Delta Spec\n' });
    fs.mkdirSync(path.join(jChg.changeDir, 'specs'), { recursive: true });
    fs.symlinkSync(
      extSpecCap,
      path.join(jChg.changeDir, 'specs', 'linked-cap'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );
    expect(() => archiveChange(dir, 'junc-skip', { skipSpecs: true })).toThrow(/ARCHIVE_SKIP_SPECS_BLOCKED/);
  });
});
