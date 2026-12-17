import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  archiveChange,
  createChange,
  getChangeSummary,
  listActiveChangeIds,
  listArchivedChangeIds,
  listLivingSpecs,
  migrateFromOpenSpec,
  recordChangeReview,
  syncChangeSpecs
} from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { validateAll, validateChange } from '../src/core/validator.js';
import { verifyChange } from '../src/core/verifier.js';

const tmpDirs: string[] = [];

function createWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-lifecycle-'));
  tmpDirs.push(dir);
  saveConfig(
    dir,
    createDefaultConfig({
      language: 'zh-CN',
      verification: {
        testCommand: `"${process.execPath}" -e "console.log('12 passed, 0 failed')"`
      }
    })
  );
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('change lifecycle, sync idempotency & hard gates', () => {
  it('runs full 6-stage lifecycle: create -> validate -> execute -> verify -> review -> dry-run -> archive -> second delta modify', async () => {
    const dir = createWorkspace();

    const created = createChange(dir, {
      id: 'add-oauth-login',
      title: 'Add OAuth Login',
      mode: 'full',
      capability: 'auth',
      lang: 'zh-CN'
    });
    expect(created.changeId).toBe('add-oauth-login');
    expect(listActiveChangeIds(dir)).toEqual(['add-oauth-login']);

    const strictBefore = validateChange(dir, 'add-oauth-login', { strict: true });
    expect(strictBefore.valid).toBe(false);
    expect(strictBefore.issues.some((i) => i.code === 'PLACEHOLDER_SPEC')).toBe(true);

    const changeDir = created.changeDir;
    fs.writeFileSync(
      path.join(changeDir, 'specs', 'auth', 'spec.md'),
      `# auth Delta Spec

## ADDED Requirements

### Requirement: OAuth2 PKCE Login
系统 MUST 支持 OAuth2 PKCE 授权码登录。

#### Scenario: 成功回调签发令牌
- **GIVEN** 合法的 state 与 code_verifier
- **WHEN** 用户完成回调授权
- **THEN** 系统签发访问令牌并建立会话
`,
      'utf8'
    );

    fs.writeFileSync(
      path.join(changeDir, 'tasks.md'),
      `# Tasks
- [ ] 1.1 Write failing PKCE test
- [ ] 1.2 Implement PKCE handler
`,
      'utf8'
    );

    const strictAfterSpec = validateChange(dir, 'add-oauth-login', { strict: true });
    expect(strictAfterSpec.valid).toBe(true);
    expect(getChangeSummary(dir, 'add-oauth-login').phase).toBe('execute');
    expect(() => archiveChange(dir, 'add-oauth-login')).toThrow(/TASKS_INCOMPLETE/);

    fs.writeFileSync(
      path.join(changeDir, 'tasks.md'),
      `# Tasks
- [x] 1.1 Write failing PKCE test
- [x] 1.2 Implement PKCE handler
`,
      'utf8'
    );
    expect(getChangeSummary(dir, 'add-oauth-login').phase).toBe('verify');

    // Manual fake evidence MUST NOT bypass strict fingerprint gate
    fs.writeFileSync(
      path.join(changeDir, 'evidence.md'),
      `# Verification Evidence\n\`\`\`\n$ npm test\n12 passed, 0 failed\n\`\`\`\nPASS\n`,
      'utf8'
    );
    expect(getChangeSummary(dir, 'add-oauth-login').evidenceStatus).toBe('unverified');
    expect(() => archiveChange(dir, 'add-oauth-login')).toThrow(/EVIDENCE_UNVERIFIED/);

    // Deterministic `verifyChange` passes and transitions to 'review' stage
    const verified = await verifyChange(dir, 'add-oauth-login');
    expect(verified.allPassed).toBe(true);
    expect(getChangeSummary(dir, 'add-oauth-login').phase).toBe('review');
    expect(() => archiveChange(dir, 'add-oauth-login')).toThrow(/REVIEW_REQUIRED/);

    // Record Two-Stage Review and transition to 'archive'
    recordChangeReview(dir, 'add-oauth-login', {
      stage1: 'pass',
      stage2: 'pass',
      notes: 'Blind review passed'
    });
    expect(getChangeSummary(dir, 'add-oauth-login').phase).toBe('archive');

    const dryRun = archiveChange(dir, 'add-oauth-login', { dryRun: true });
    expect(dryRun.dryRun).toBe(true);
    expect(dryRun.mergedCapabilities[0]?.stats.added).toBe(1);
    expect(listActiveChangeIds(dir)).toEqual(['add-oauth-login']);
    expect(listLivingSpecs(dir)).toHaveLength(0);

    const archived = archiveChange(dir, 'add-oauth-login');
    expect(archived.mergedCapabilities[0]?.capability).toBe('auth');
    expect(listActiveChangeIds(dir)).toEqual([]);
    expect(listArchivedChangeIds(dir)).toHaveLength(1);
    expect(listLivingSpecs(dir)).toEqual([
      expect.objectContaining({
        capability: 'auth',
        requirementCount: 1,
        scenarioCount: 1
      })
    ]);

    // Second delta modifying the living spec
    const second = createChange(dir, {
      id: 'tighten-oauth-state',
      mode: 'full',
      capability: 'auth',
      lang: 'en'
    });
    fs.writeFileSync(
      path.join(second.changeDir, 'specs', 'auth', 'spec.md'),
      `## MODIFIED Requirements

### Requirement: OAuth2 PKCE Login
The system SHALL enforce single-use state tokens expiring in 5 minutes.

#### Scenario: Replayed state rejected
- **WHEN** a previously consumed state token is replayed
- **THEN** the callback returns HTTP 400
`,
      'utf8'
    );
    fs.writeFileSync(path.join(second.changeDir, 'tasks.md'), '- [x] 1.1 Enforce single-use state\n', 'utf8');

    expect(() => archiveChange(dir, 'tighten-oauth-state')).toThrow(/EVIDENCE_REQUIRED/);

    await verifyChange(dir, 'tighten-oauth-state');
    recordChangeReview(dir, 'tighten-oauth-state', { stage1: 'pass', stage2: 'pass' });

    const secondArchive = archiveChange(dir, 'tighten-oauth-state');
    expect(secondArchive.mergedCapabilities[0]?.stats.modified).toBe(1);

    const livingAuth = fs.readFileSync(
      path.join(dir, 'specrule', 'specs', 'auth', 'spec.md'),
      'utf8'
    );
    expect(livingAuth).toContain('single-use state tokens');
    expect(validateAll(dir).every((r) => r.valid)).toBe(true);
  });

  it('supports idempotent sync -> sync -> archive flow cleanly without duplicate ADD failures', async () => {
    const dir = createWorkspace();
    const c = createChange(dir, {
      id: 'add-token-rotation',
      mode: 'full',
      capability: 'auth',
      lang: 'zh-CN'
    });

    fs.writeFileSync(
      path.join(c.changeDir, 'specs', 'auth', 'spec.md'),
      `## ADDED Requirements

### 需求: 令牌轮换
系统 MUST 每次刷新时轮换令牌。

#### 场景: 刷新轮换
- **WHEN** 客户端刷新令牌
- **THEN** 旧令牌立即作废
`,
      'utf8'
    );
    fs.writeFileSync(path.join(c.changeDir, 'tasks.md'), '- [x] 1.1 Implement rotation\n', 'utf8');

    // First sync merges into living spec while keeping active change
    const sync1 = syncChangeSpecs(dir, 'add-token-rotation');
    expect(sync1.mergedCapabilities[0]?.stats.added).toBe(1);
    expect(listActiveChangeIds(dir)).toContain('add-token-rotation');

    // Second sync is completely idempotent (0 errors, unchanged=1)
    const sync2 = syncChangeSpecs(dir, 'add-token-rotation');
    expect(sync2.mergedCapabilities[0]?.stats.added).toBe(0);
    expect(sync2.mergedCapabilities[0]?.stats.unchanged).toBe(1);

    // Subsequent verify + review + archive succeeds cleanly without DELTA_MERGE_FAILED
    expect((await verifyChange(dir, 'add-token-rotation')).allPassed).toBe(true);
    recordChangeReview(dir, 'add-token-rotation', { stage1: 'pass', stage2: 'pass' });
    const archived = archiveChange(dir, 'add-token-rotation');
    expect(archived.mergedCapabilities[0]?.stats.unchanged).toBe(1);
    expect(listActiveChangeIds(dir)).toEqual([]);
    expect(listLivingSpecs(dir)).toHaveLength(1);
  });

  it('supports lightweight quick mode without requiring design.md or delta specs', () => {
    const dir = createWorkspace();
    const created = createChange(dir, {
      id: 'fix-typo-banner',
      mode: 'quick',
      lang: 'en'
    });
    expect(fs.existsSync(path.join(created.changeDir, 'design.md'))).toBe(false);
    expect(fs.existsSync(path.join(created.changeDir, 'specs'))).toBe(false);

    fs.writeFileSync(path.join(created.changeDir, 'tasks.md'), '- [x] 1.1 Fix typo and run test\n', 'utf8');
    expect(validateChange(dir, 'fix-typo-banner', { strict: true }).valid).toBe(true);

    // Passing --force bypasses missing evidence & review gates cleanly
    const res = archiveChange(dir, 'fix-typo-banner', { skipSpecs: true, force: true });
    expect(res.skippedSpecs).toBe(true);
    expect(listArchivedChangeIds(dir)).toHaveLength(1);
  });

  it('blocks write-path cross-change conflicts, competing docs/plans in block mode, and missing extraArtifacts', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-sync-conflict-'));
    tmpDirs.push(dir);
    saveConfig(
      dir,
      createDefaultConfig({
        language: 'zh-CN',
        workflow: {
          requireTdd: true,
          requireWorktree: false,
          requireTwoStageReview: false,
          requireVerificationEvidence: true,
          guardMode: 'block',
          autoPromptFlow: true,
          extraArtifacts: [
            { file: 'security.md', requiredIn: 'full', description: 'Security Checklist' }
          ]
        },
        verification: {
          testCommand: `"${process.execPath}" -e "console.log('ok')"`
        }
      })
    );

    const c1 = createChange(dir, { id: 'feat-auth-a', mode: 'full', capability: 'auth', lang: 'zh-CN' });
    const c2 = createChange(dir, { id: 'feat-auth-b', mode: 'full', capability: 'auth', lang: 'zh-CN' });
    expect(fs.existsSync(path.join(c1.changeDir, 'security.md'))).toBe(true);

    const deltaContent = `## ADDED Requirements

### 需求: 令牌轮换
系统 MUST 每次刷新时轮换令牌。

#### 场景: 刷新轮换
- **WHEN** 客户端刷新令牌
- **THEN** 旧令牌立即作废
`;
    fs.writeFileSync(path.join(c1.changeDir, 'specs', 'auth', 'spec.md'), deltaContent, 'utf8');
    fs.writeFileSync(path.join(c2.changeDir, 'specs', 'auth', 'spec.md'), deltaContent, 'utf8');
    fs.writeFileSync(path.join(c1.changeDir, 'tasks.md'), '- [x] 1.1 Done\n', 'utf8');

    // Cross-change conflict detected in validateAll AND blocks sync/archive
    const allResults = validateAll(dir, { strict: true });
    expect(
      allResults.flatMap((r) => r.issues.filter((i) => i.code === 'CROSS_CHANGE_CONFLICT')).length
    ).toBeGreaterThanOrEqual(2);
    expect(() => syncChangeSpecs(dir, 'feat-auth-a')).toThrow(/CROSS_CHANGE_CONFLICT/);
    expect(() => archiveChange(dir, 'feat-auth-a')).toThrow(/CROSS_CHANGE_CONFLICT/);

    // Remove second conflicting change; test competing docs/plans post-hoc audit
    fs.rmSync(c2.changeDir, { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, 'docs', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'plans', 'rogue.md'), '# Rogue plan\n', 'utf8');
    await verifyChange(dir, 'feat-auth-a');
    expect(() => archiveChange(dir, 'feat-auth-a')).toThrow(/COMPETING_PLANS_DETECTED/);

    // Deleting configured extraArtifact triggers MISSING_EXTRA_ARTIFACT
    fs.rmSync(path.join(c1.changeDir, 'security.md'));
    const missingExtra = validateChange(dir, 'feat-auth-a');
    expect(missingExtra.valid).toBe(false);
    expect(missingExtra.issues.some((i) => i.code === 'MISSING_EXTRA_ARTIFACT')).toBe(true);
  });

  it('migrates an existing openspec/ repository safely without touching original files', () => {
    const dir = createWorkspace();
    const openSpecSpecDir = path.join(dir, 'openspec', 'specs', 'payments');
    const openSpecChangeDir = path.join(dir, 'openspec', 'changes', 'add-refunds');
    const openSpecArchiveDir = path.join(
      dir,
      'openspec',
      'changes',
      'archive',
      '2026-01-01-init-payments'
    );

    fs.mkdirSync(openSpecSpecDir, { recursive: true });
    fs.mkdirSync(openSpecChangeDir, { recursive: true });
    fs.mkdirSync(openSpecArchiveDir, { recursive: true });

    fs.writeFileSync(
      path.join(openSpecSpecDir, 'spec.md'),
      '# payments\n\n## Requirements\n\n### Requirement: Charge\nMust charge.\n\n#### Scenario: Ok\n- **WHEN** paid\n- **THEN** ok\n',
      'utf8'
    );
    fs.writeFileSync(path.join(openSpecChangeDir, 'proposal.md'), '# Refunds\n', 'utf8');
    fs.writeFileSync(path.join(openSpecChangeDir, 'tasks.md'), '- [ ] 1.1 Refund\n', 'utf8');
    fs.writeFileSync(path.join(openSpecArchiveDir, 'proposal.md'), '# Init\n', 'utf8');

    const res = migrateFromOpenSpec(dir);
    expect(res).toEqual({
      found: true,
      copiedSpecs: 1,
      copiedChanges: 1,
      copiedArchives: 1,
      dryRun: false
    });
    expect(fs.existsSync(path.join(dir, 'openspec', 'specs', 'payments', 'spec.md'))).toBe(true);
    expect(listLivingSpecs(dir)).toHaveLength(1);
    expect(listActiveChangeIds(dir)).toEqual(['add-refunds']);
    expect(listArchivedChangeIds(dir)).toEqual(['2026-01-01-init-payments']);
  });
});
