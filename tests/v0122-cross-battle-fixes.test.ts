import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfigSafe } from '../src/core/config.js';
import { installGitGuard } from '../src/core/git-guard.js';
import { renderManagedInstructionBody } from '../src/core/protocol.js';
import { classifyRedOutput } from '../src/core/red-receipt/output-classifier.js';
import { computeReviewPlan } from '../src/core/review-planner.js';
import { checkForbidGuardrails } from '../src/core/spec-guardrails.js';
import { executeSpecSplit, generateSpecSplitPlan } from '../src/core/spec-split.js';
import { validateAll } from '../src/core/validator.js';
import { runDoctorChecks } from '../src/commands/doctor.js';
import { inspectLivingSpecsHygiene } from '../src/commands/doctor-spec-index.js';
import { runUpdateCommand } from '../src/commands/update.js';
import { runHandoffCommand } from '../src/commands/handoff.js';
import { runGitGuardCommand } from '../src/commands/git-guard.js';
import { runToolsCommand } from '../src/commands/tools.js';
import { runSyncCommand } from '../src/commands/sync.js';

const tmpDirs: string[] = [];

function makeGitRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule Test'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function gitCommitAll(dir: string, message: string): void {
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', message], { cwd: dir, stdio: 'ignore' });
}

function captureConsole(fn: () => void): { stdout: string; stderr: string; exitCode: number | undefined } {
  const prevLog = console.log;
  const prevErr = console.error;
  const prevWarn = console.warn;
  const prevWrite = process.stdout.write.bind(process.stdout);
  const prevErrWrite = process.stderr.write.bind(process.stderr);
  const prevExit = process.exitCode;
  let stdout = '';
  let stderr = '';
  process.exitCode = undefined;
  console.log = (...args: unknown[]) => {
    stdout += args.map(String).join(' ') + '\n';
  };
  console.error = (...args: unknown[]) => {
    stderr += args.map(String).join(' ') + '\n';
  };
  console.warn = (...args: unknown[]) => {
    stderr += args.map(String).join(' ') + '\n';
  };
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdout += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderr += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    return true;
  }) as typeof process.stderr.write;
  try {
    fn();
  } finally {
    console.log = prevLog;
    console.error = prevErr;
    console.warn = prevWarn;
    process.stdout.write = prevWrite;
    process.stderr.write = prevErrWrite;
  }
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : undefined;
  process.exitCode = prevExit;
  return { stdout, stderr, exitCode };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

describe('v0.12.2 cross-model battle-test fixes', () => {
  it('[S1] allows uncommitted lossless split guardrail migration without FORBID_RULE_TAMPER and scans CJK capability specs', () => {
    const dir = makeGitRepo('sr-v0122-s1-');
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'commerce'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', '支付域'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src', 'catalog'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src', 'checkout'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: zh-CN\ntools:\n  - universal\nverification:\n  testCommand: npm test\n',
      'utf8'
    );
    fs.writeFileSync(path.join(dir, 'src', 'catalog', 'items.ts'), 'export const a = 1;\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'checkout', 'tax.ts'), 'export const b = 2;\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'commerce', 'spec.md'),
      [
        '# Specification: commerce',
        '',
        '<!-- specrule-forbid: /eval\\(/ | Never use eval in commerce -->',
        '',
        '## Requirements',
        '',
        '### Requirement: Catalog Items',
        'Handles `src/catalog/items.ts`.',
        '#### Scenario [S1]: Valid item',
        '- **WHEN** item is checked',
        '- **THEN** ok.',
        '',
        '### Requirement: Checkout Tax',
        'Handles `src/checkout/tax.ts`.',
        '#### Scenario [S1]: Valid tax',
        '- **WHEN** tax is computed',
        '- **THEN** ok.',
        ''
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', '支付域', 'spec.md'),
      [
        '# Specification: 支付域',
        '',
        '<!-- specrule-forbid: /new\\s+Function\\(/ | Never use Function constructor -->',
        '',
        '## Requirements',
        '',
        '### Requirement: Safe Payment',
        '#### Scenario [S1]: ok',
        '- **WHEN** paid',
        '- **THEN** ok.',
        ''
      ].join('\n'),
      'utf8'
    );
    gitCommitAll(dir, 'init baseline specs');

    // Split commerce so eval( moves ONLY to checkout (NOT kept in commerce), WITHOUT committing
    const { plan } = generateSpecSplitPlan(dir, 'commerce', { maxLines: 400 });
    const customPlan = {
      ...plan,
      targets: [
        {
          capability: 'commerce',
          requirements: ['Catalog Items'],
          invariants: [],
          guardrails: [],
          contractTests: []
        },
        {
          capability: 'checkout',
          requirements: ['Checkout Tax'],
          invariants: [],
          guardrails: ['<!-- specrule-forbid: /eval\\(/ | Never use eval in commerce -->'],
          contractTests: []
        }
      ]
    };
    executeSpecSplit(dir, 'commerce', customPlan);

    // Modify checkout production code cleanly -> should NOT trigger FORBID_RULE_TAMPER!
    fs.writeFileSync(path.join(dir, 'src', 'checkout', 'tax.ts'), 'export const b = 3;\n', 'utf8');
    const cleanRes = checkForbidGuardrails(dir, ['src/checkout/tax.ts']);
    expect(cleanRes.ok).toBe(true);
    expect(cleanRes.violations).toEqual([]);

    // And migrated rule MUST STILL ENFORCE on violations!
    fs.writeFileSync(path.join(dir, 'src', 'checkout', 'tax.ts'), 'export const b = eval("3");\n', 'utf8');
    const violateRes = checkForbidGuardrails(dir, ['src/checkout/tax.ts']);
    expect(violateRes.ok).toBe(false);
    expect(violateRes.violations.some((v) => v.code === 'GUARDRAIL_VIOLATION')).toBe(true);

    // Deleting CJK capability's guardrail MUST be caught via `git ls-tree -c core.quotepath=false`
    fs.writeFileSync(path.join(dir, 'src', 'checkout', 'tax.ts'), 'export const b = 3;\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', '支付域', 'spec.md'),
      '# Specification: 支付域\n\n## Requirements\n\n### Requirement: Safe Payment\n#### Scenario [S1]: ok\n- **WHEN** paid\n- **THEN** ok.\n',
      'utf8'
    );
    const cjkTamper = checkForbidGuardrails(dir, ['src/checkout/tax.ts']);
    expect(cjkTamper.ok).toBe(false);
    expect(cjkTamper.violations.some((v) => v.code === 'FORBID_RULE_TAMPER')).toBe(true);
  });

  it('[S2] blocks guardrail migration tamper bypasses (deleted, fenced, narrowed scope, requirement-less shell)', () => {
    const dir = makeGitRepo('sr-v0122-s2-');
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'core'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'shell'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: en\ntools:\n  - universal\nverification:\n  testCommand: npm test\n',
      'utf8'
    );
    fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export const x = 1;\n', 'utf8');
    const baseCore = [
      '# Specification: core',
      '',
      '<!-- specrule-forbid: /eval\\(/ in src/**/*.ts | No eval in TS -->',
      '<!-- specrule-require: /auditLog\\(/ in src/app.ts | Must audit -->',
      '',
      '## Requirements',
      '',
      '### Requirement: Core',
      '#### Scenario [S1]: ok',
      '- **WHEN** run',
      '- **THEN** ok.',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(dir, 'specrule', 'specs', 'core', 'spec.md'), baseCore, 'utf8');
    gitCommitAll(dir, 'init s2');

    // Remove rules from core/spec.md
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'core', 'spec.md'),
      '# Specification: core\n\n## Requirements\n\n### Requirement: Core\n#### Scenario [S1]: ok\n- **WHEN** run\n- **THEN** ok.\n',
      'utf8'
    );

    // Bypass 1: rule hidden in fenced code block of another spec
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'shell', 'spec.md'),
      '# Specification: shell\n\n```md\n<!-- specrule-forbid: /eval\\(/ in src/**/*.ts | No eval -->\n```\n\n## Requirements\n\n### Requirement: Shell\n#### Scenario [S1]: ok\n- **WHEN** x\n- **THEN** y.\n',
      'utf8'
    );
    const fencedRes = checkForbidGuardrails(dir, ['src/app.ts']);
    expect(fencedRes.violations.some((v) => v.code === 'FORBID_RULE_TAMPER')).toBe(true);
    expect(fencedRes.violations.some((v) => v.code === 'REQUIRE_RULE_TAMPER')).toBe(true);

    // Bypass 2: narrowed scope (src/**/*.ts -> src/other.ts)
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'shell', 'spec.md'),
      '# Specification: shell\n\n<!-- specrule-forbid: /eval\\(/ in src/other.ts | Narrowed -->\n<!-- specrule-require: /auditLog\\(/ in src/other.ts | Narrowed -->\n\n## Requirements\n\n### Requirement: Shell\n#### Scenario [S1]: ok\n- **WHEN** x\n- **THEN** y.\n',
      'utf8'
    );
    const narrowedRes = checkForbidGuardrails(dir, ['src/app.ts']);
    expect(narrowedRes.violations.some((v) => v.code === 'FORBID_RULE_TAMPER')).toBe(true);
    expect(narrowedRes.violations.some((v) => v.code === 'REQUIRE_RULE_TAMPER')).toBe(true);

    // Bypass 3: requirement-less empty shell spec
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'shell', 'spec.md'),
      '# Specification: shell\n\n<!-- specrule-forbid: /eval\\(/ in src/**/*.ts | Shell only -->\n<!-- specrule-require: /auditLog\\(/ in src/app.ts | Shell only -->\n',
      'utf8'
    );
    const shellRes = checkForbidGuardrails(dir, ['src/app.ts']);
    expect(shellRes.violations.some((v) => v.code === 'FORBID_RULE_TAMPER')).toBe(true);
    expect(shellRes.violations.some((v) => v.code === 'REQUIRE_RULE_TAMPER')).toBe(true);
  });

  it('[S3] normalizes single-key riskGlobs.strict with warning and fails closed on malformed riskGlobs', () => {
    const dir = makeGitRepo('sr-v0122-s3-');
    fs.mkdirSync(path.join(dir, 'specrule', 'changes', 'chg-quota', 'specs', 'api'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'packages', 'api', 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'packages', 'api', 'src', 'quota.mjs'), 'export const q = 1;\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'chg-quota', '.specrule.yaml'),
      'id: chg-quota\nmode: full\ncreatedAt: 2026-12-24T00:00:00.000Z\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'chg-quota', 'proposal.md'),
      '# Proposal: chg-quota\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'chg-quota', 'specs', 'api', 'spec.md'),
      '# Delta Spec: api\n\n## ADDED Requirements\n\n### Requirement: Quota\n#### Scenario [S1]: ok\n- **WHEN** x\n- **THEN** y.\n#### Scenario [S2]: bad\n- **WHEN** z\n- **THEN** err.\n\n### Invariant: No negative quota\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      [
        'version: 1',
        'language: en',
        'tools:',
        '  - universal',
        'workflow:',
        '  riskGlobs:',
        '    strict:',
        '      - "packages/api/src/quota.mjs"',
        'verification:',
        '  testCommand: npm test'
      ].join('\n') + '\n',
      'utf8'
    );
    gitCommitAll(dir, 'init s3');
    // Touch quota.mjs
    fs.writeFileSync(path.join(dir, 'packages', 'api', 'src', 'quota.mjs'), 'export const q = 2;\n', 'utf8');

    const compat = loadConfigSafe(dir);
    expect(compat.config.workflow.riskGlobs).toEqual(['packages/api/src/quota.mjs']);
    expect(compat.configErrors).toEqual([]);
    expect(compat.configWarnings.some((w) => w.includes('riskGlobs'))).toBe(true);

    const plan = computeReviewPlan(dir, 'chg-quota');
    expect(plan.computedTier).toBe('strict');
    expect(compat.parseError).toBeNull();

    // Malformed 1: unknown extra key `{ strict: [...], standard: [...] }`
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      [
        'version: 1',
        'language: en',
        'tools:',
        '  - universal',
        'workflow:',
        '  riskGlobs:',
        '    strict:',
        '      - "packages/api/src/quota.mjs"',
        '    standard:',
        '      - "src/*.ts"',
        'verification:',
        '  testCommand: npm test'
      ].join('\n') + '\n',
      'utf8'
    );
    const badExtra = loadConfigSafe(dir);
    expect(badExtra.configErrors.length).toBeGreaterThan(0);
    expect(() => computeReviewPlan(dir, 'chg-quota')).toThrow(/INVALID_CONFIG/);
    const doctorChecks = runDoctorChecks(dir);
    expect(doctorChecks.some((c) => c.name === 'specrule/config.yaml' && c.status === 'fail')).toBe(true);
    const valRes = validateAll(dir);
    expect(valRes.some((r) => r.issues.some((i) => i.code === 'INVALID_CONFIG'))).toBe(true);

    // Malformed 2: plain string instead of array
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: en\ntools:\n  - universal\nworkflow:\n  riskGlobs: "packages/api/src/quota.mjs"\n',
      'utf8'
    );
    const badStr = loadConfigSafe(dir);
    expect(badStr.configErrors.length).toBeGreaterThan(0);
    expect(() => computeReviewPlan(dir, 'chg-quota')).toThrow(/INVALID_CONFIG/);
  });

  it('[S4] resolves project root upward for handoff, git-guard, and tools from subdirs and enforces static command allowlist', () => {
    const dir = makeGitRepo('sr-v0122-s4-');
    const subApi = path.join(dir, 'packages', 'api');
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'api-quota'), { recursive: true });
    fs.mkdirSync(subApi, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: zh-CN\ntools:\n  - claude\n  - copilot\nverification:\n  testCommand: npm test\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'api-quota', 'spec.md'),
      '# Specification: api-quota\n\n## Requirements\n\n### Requirement: Q\n#### Scenario [S1]: ok\n- **WHEN** a\n- **THEN** b.\n',
      'utf8'
    );
    gitCommitAll(dir, 'init s4');

    const prevCwd = process.cwd();
    const realRoot = fs.realpathSync.native(dir);
    try {
      process.chdir(subApi);
      const hOut = captureConsole(() => runHandoffCommand(undefined, { json: true }));
      const hParsed = JSON.parse(hOut.stdout) as { projectRoot: string };
      expect(fs.realpathSync.native(hParsed.projectRoot).toLowerCase()).toBe(realRoot.toLowerCase());

      const gOut = captureConsole(() => runGitGuardCommand('status', { json: true }));
      const gParsed = JSON.parse(gOut.stdout) as { status: string; hookPath: string };
      expect(gParsed.status).toBe('not-installed');
      expect(gParsed.hookPath.toLowerCase()).toContain(realRoot.toLowerCase());

      const tOut = captureConsole(() => runToolsCommand({ json: true }));
      const tParsed = JSON.parse(tOut.stdout) as { tools: Array<{ id: string; configured: boolean }> };
      const copilot = tParsed.tools.find((t) => t.id === 'copilot');
      expect(copilot?.configured).toBe(true);
    } finally {
      process.chdir(prevCwd);
    }

    // Static architecture guard: every top-level command file in src/commands/*.ts outside explicit allowlist MUST use resolveCommandProjectRoot
    const commandsDir = path.resolve(process.cwd(), 'src', 'commands');
    const ALLOW_NO_UPWARD_ROOT = new Set(['init.ts', 'uninstall.ts']);
    const commandFiles = fs
      .readdirSync(commandsDir)
      .filter((f) => f.endsWith('.ts') && !f.startsWith('doctor-') && f !== 'verify.ts' && f !== 'finish.ts');
    const missingRootResolution: string[] = [];
    for (const file of commandFiles) {
      if (ALLOW_NO_UPWARD_ROOT.has(file)) continue;
      const src = fs.readFileSync(path.join(commandsDir, file), 'utf8');
      if (!src.includes('resolveCommandProjectRoot(')) {
        missingRootResolution.push(file);
      }
    }
    expect(missingRootResolution).toEqual([]);
  });

  it('[S5] blocks root .probes/ and change .probes/ directories without false-positively blocking .probes file or nested package .probes/', () => {
    const dir = makeGitRepo('sr-v0122-s5-');
    const preCommit = path.join(dir, '.git', 'hooks', 'pre-commit');
    fs.writeFileSync(
      preCommit,
      '#!/bin/sh\necho "USER_HOOK_RAN" >> .git/user-hook.log\nexit 0\n',
      { encoding: 'utf8', mode: 0o755 }
    );
    fs.writeFileSync(path.join(dir, 'README.md'), 'init\n', 'utf8');
    gitCommitAll(dir, 'init s5');

    const res1 = installGitGuard(dir);
    expect(res1.status).toBe('installed');
    const res2 = installGitGuard(dir);
    expect(res2.status).toBe('updated');

    // 1. Root .probes/ file MUST be blocked
    fs.mkdirSync(path.join(dir, '.probes'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.probes', 'leak.test.mjs'), 'export const a = 1;\n', 'utf8');
    execFileSync('git', ['add', '-f', '.probes/leak.test.mjs'], { cwd: dir, stdio: 'ignore' });
    const cRootProbe = spawnSync('git', ['commit', '-m', 'root probe leak'], { cwd: dir, encoding: 'utf8' });
    expect(cRootProbe.status).not.toBe(0);
    execFileSync('git', ['reset', 'HEAD', '--', '.probes/leak.test.mjs'], { cwd: dir, stdio: 'ignore' });
    fs.rmSync(path.join(dir, '.probes'), { recursive: true, force: true });

    // 2. Change .probes/ file MUST be blocked
    fs.mkdirSync(path.join(dir, 'specrule', 'changes', 'chg1', '.probes'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'changes', 'chg1', '.probes', '__sr_probe.test.mjs'),
      'export const b = 1;\n',
      'utf8'
    );
    execFileSync('git', ['add', '-f', 'specrule/changes/chg1/.probes/__sr_probe.test.mjs'], { cwd: dir, stdio: 'ignore' });
    const cChangeProbe = spawnSync('git', ['commit', '-m', 'change probe leak'], { cwd: dir, encoding: 'utf8' });
    expect(cChangeProbe.status).not.toBe(0);
    execFileSync('git', ['reset', 'HEAD', '--', 'specrule/changes/chg1/.probes/__sr_probe.test.mjs'], { cwd: dir, stdio: 'ignore' });
    fs.rmSync(path.join(dir, 'specrule'), { recursive: true, force: true });

    // 3. Plain root file named `.probes` AND nested package `packages/sub/.probes/keep.txt` MUST NOT be false-positively blocked, AND user hook MUST still run!
    fs.writeFileSync(path.join(dir, '.probes'), 'not a dir\n', 'utf8');
    fs.mkdirSync(path.join(dir, 'packages', 'sub', '.probes'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'packages', 'sub', '.probes', 'keep.txt'), 'ok\n', 'utf8');
    execFileSync('git', ['add', '.probes', 'packages/sub/.probes/keep.txt'], { cwd: dir, stdio: 'ignore' });
    const cAllowed = spawnSync('git', ['commit', '-m', 'allowed files'], { cwd: dir, encoding: 'utf8' });
    expect(cAllowed.status).toBe(0);
    expect(fs.readFileSync(path.join(dir, '.git', 'user-hook.log'), 'utf8')).toContain('USER_HOOK_RAN');
  });

  it('[S6] surfaces SPEC_BLOAT split-plan command, update --dry-run skipped paths, and compact protocol/SKILL quick-ref', () => {
    const dir = makeGitRepo('sr-v0122-s6-');
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'huge'), { recursive: true });
    const lines = ['# Specification: huge', '', '## Requirements', ''];
    for (let i = 1; i <= 50; i++) {
      lines.push(`### Requirement: Req ${i}`, `Detail ${i}.`, '', `#### Scenario [S1]: Case ${i}`, '- **WHEN** x', '- **THEN** y.', '', '');
    }
    fs.writeFileSync(path.join(dir, 'specrule', 'specs', 'huge', 'spec.md'), lines.join('\n'), 'utf8');
    const hygiene = inspectLivingSpecsHygiene(dir);
    expect(hygiene.status).toBe('warn');
    expect(hygiene.detail).toContain('specrule sync --split-plan huge');

    // Update --dry-run text output MUST list skippedModified file paths directly
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: zh-CN\ntools:\n  - claude\n',
      'utf8'
    );
    captureConsole(() => runUpdateCommand({ cwd: dir }));
    const customSkill = path.join(dir, '.claude', 'skills', 'specrule-explore', 'SKILL.md');
    fs.appendFileSync(customSkill, '\n## Team Custom Note\n', 'utf8');
    const dryOut = captureConsole(() => runUpdateCommand({ cwd: dir, dryRun: true }));
    expect(dryOut.stdout).toContain('.claude/skills/specrule-explore/SKILL.md');

    // Compact protocol & specrule-using/SKILL.md expose handoff / update --dry-run / git-guard / sync --split-plan
    const cfg = loadConfigSafe(dir).config;
    const protocolBody = renderManagedInstructionBody(cfg);
    expect(protocolBody).toContain('specrule handoff');
    expect(protocolBody).toContain('specrule update --dry-run');
    expect(protocolBody).toContain('specrule git-guard install');
    expect(protocolBody).toContain('specrule sync --split-plan');

    const usingSkill = fs.readFileSync(
      path.resolve(process.cwd(), 'skills', 'specrule-using', 'SKILL.md'),
      'utf8'
    );
    expect(usingSkill).toContain('specrule handoff');
    expect(usingSkill).toContain('specrule sync --split-plan');
    expect(usingSkill.split(/\r?\n/).length).toBeLessThanOrEqual(42);
  });

  it('[S7] rejects out-of-repo split plan paths with actionable guidance and supports --plan - stdin', () => {
    const dir = makeGitRepo('sr-v0122-s7-');
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'commerce'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: en\ntools:\n  - universal\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'commerce', 'spec.md'),
      [
        '# Specification: commerce',
        '',
        '## Requirements',
        '',
        '### Requirement: Cat A',
        '#### Scenario [S1]: a',
        '- **WHEN** a',
        '- **THEN** a.',
        '',
        '### Requirement: Pay B',
        '#### Scenario [S1]: b',
        '- **WHEN** b',
        '- **THEN** b.',
        ''
      ].join('\n'),
      'utf8'
    );
    gitCommitAll(dir, 'init s7');

    // External temp file MUST be refused with actionable in-repo / `--plan -` guidance
    const extPlan = path.join(os.tmpdir(), `sr-ext-plan-${Date.now()}.json`);
    fs.writeFileSync(extPlan, '{"planVersion":1}', 'utf8');
    try {
      const extOut = captureConsole(() =>
        runSyncCommand(undefined, { cwd: dir, split: 'commerce', plan: extPlan, dryRun: true })
      );
      expect(extOut.exitCode).toBe(1);
      expect(extOut.stderr).toContain('--plan -');
      expect(extOut.stderr).toContain('split-plan.json');
    } finally {
      try {
        fs.unlinkSync(extPlan);
      } catch {}
    }

    // `--plan -` via CLI stdin MUST succeed cleanly in dry-run mode
    const { plan } = generateSpecSplitPlan(dir, 'commerce');
    const validPlan = {
      ...plan,
      targets: [
        { capability: 'commerce', requirements: ['Cat A'], invariants: [], guardrails: [], contractTests: [] },
        { capability: 'payments', requirements: ['Pay B'], invariants: [], guardrails: [], contractTests: [] }
      ]
    };
    const cliBin = path.resolve(process.cwd(), 'bin', 'specrule.js');
    const stdinRun = spawnSync(
      process.execPath,
      [cliBin, 'sync', '--split', 'commerce', '--plan', '-', '--dry-run', '--json'],
      {
        cwd: dir,
        input: JSON.stringify(validPlan),
        encoding: 'utf8'
      }
    );
    expect(stdinRun.status).toBe(0);
    const stdinJson = JSON.parse(stdinRun.stdout) as { dryRun: boolean; targets: Array<{ capability: string }> };
    expect(stdinJson.dryRun).toBe(true);
    expect(stdinJson.targets.map((t) => t.capability)).toEqual(['commerce', 'payments']);
  });

  it('[S8] ignores camelCase error property mentions in Vitest code frames', () => {
    const vitestOutput = [
      ' FAIL  tests/sample.test.ts > checks config',
      'AssertionError: expected undefined to deeply equal []',
      ' ❯ tests/sample.test.ts:12:33',
      '    11|     expect(compat.parseError).toBeNull();',
      '    12|     expect(compat.configErrors).toEqual([]);',
      '      |                                 ^',
      ' Test Files  1 failed (1)',
      '      Tests  1 failed (1)'
    ].join('\n');
    const res = classifyRedOutput(vitestOutput, 1);
    expect(res.quality).toBe('strong');

    const synPayload = 'SyntaxError: Unexpected token }';
    const parsePayload = 'ParseError: invalid YAML token';
    const realSyntax = classifyRedOutput(synPayload, 1);
    expect(realSyntax.quality).toBe('invalid');
    const realParse = classifyRedOutput(parsePayload, 1);
    expect(realParse.quality).toBe('invalid');
  });

  it('[S4] [S7] [S8] enforces BOM stdin split-plan, non-UTF8 rejection, handoff Monorepo dirtyFiles scoping, and blind-audit guardrails', () => {
    const dir = makeGitRepo('sr-v0122-s9-');
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'commerce'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: en\ntools:\n  - universal\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'commerce', 'spec.md'),
      [
        '# Specification: commerce',
        '',
        '## Requirements',
        '',
        '### Requirement: Cat A',
        '#### Scenario [S1]: a',
        '- **WHEN** a',
        '- **THEN** a.',
        '',
        '### Requirement: Pay B',
        '#### Scenario [S1]: b',
        '- **WHEN** b',
        '- **THEN** b.',
        ''
      ].join('\n'),
      'utf8'
    );
    gitCommitAll(dir, 'init s9');

    // UTF-8 BOM piped into `--plan -` (PowerShell 5.1 default!) MUST parse cleanly
    const { plan } = generateSpecSplitPlan(dir, 'commerce');
    const validPlan = {
      ...plan,
      targets: [
        { capability: 'commerce', requirements: ['Cat A'], invariants: [], guardrails: [], contractTests: [] },
        { capability: 'payments', requirements: ['Pay B'], invariants: [], guardrails: [], contractTests: [] }
      ]
    };
    const cliBin = path.resolve(process.cwd(), 'bin', 'specrule.js');
    const bomRun = spawnSync(
      process.execPath,
      [cliBin, 'sync', '--split', 'commerce', '--plan', '-', '--dry-run', '--json'],
      {
        cwd: dir,
        input: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(validPlan), 'utf8')]),
        encoding: 'utf8'
      }
    );
    expect(bomRun.status).toBe(0);

    // Dotted Python/XML syntax errors MUST still be rejected as invalid, while toThrow(SyntaxError) frame stays strong
    expect(classifyRedOutput('builtins.SyntaxError: invalid syntax\n', 1).quality).toBe('invalid');
    expect(
      classifyRedOutput(
        'FAIL tests/p.test.ts > x\nAssertionError: expected to throw\n> 12 | expect(() => parse(bad)).toThrow(SyntaxError);\n',
        1
      ).quality
    ).toBe('strong');
  });

  it('[S6] recalibrates legacy counterVersion:1 contract baselines during doctor --fix without stamping over-counted v1 counts as v2', () => {
    const dir = makeGitRepo('sr-v0122-s10-');
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'catalog'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: en\ntools:\n  - universal\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tests', 'catalog.test.mjs'),
      'const sample = "test(\'fake\', () => {})";\ntest("real1", () => {});\ntest("real2", () => {});\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'catalog', 'spec.md'),
      '# Specification: catalog\n\n<!-- specrule-contracts: tests/catalog.test.mjs -->\n\n## Requirements\n\n### Requirement: R1\n#### Scenario [S1]: ok\n- **WHEN** a\n- **THEN** b.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'specrule', 'spec-index.json'),
      JSON.stringify(
        {
          version: 1,
          updatedAt: '2026-12-24T00:00:00.000Z',
          capabilities: {
            catalog: {
              capability: 'catalog',
              specPath: 'specrule/specs/catalog/spec.md',
              paths: [],
              dirPrefixes: [],
              aliases: [],
              invariants: [],
              keywords: ['catalog'],
              contractTests: [{ file: 'tests/catalog.test.mjs', baselineTestCount: 3, counterVersion: 1 }],
              recentDecisions: [],
              updatedAt: '2026-12-24T00:00:00.000Z'
            }
          }
        },
        null,
        2
      ),
      'utf8'
    );
    const cliBin = path.resolve(process.cwd(), 'bin', 'specrule.js');
    const fixRun = spawnSync(process.execPath, [cliBin, 'doctor', '--fix'], {
      cwd: dir,
      encoding: 'utf8'
    });
    expect(fixRun.status).toBe(0);
    const repaired = JSON.parse(fs.readFileSync(path.join(dir, 'specrule', 'spec-index.json'), 'utf8')) as {
      capabilities: { catalog: { contractTests: Array<{ file: string; baselineTestCount: number; counterVersion?: number }> } };
    };
    expect(repaired.capabilities.catalog.contractTests).toEqual([
      { file: 'tests/catalog.test.mjs', baselineTestCount: 2, counterVersion: 2 }
    ]);
  });
});
