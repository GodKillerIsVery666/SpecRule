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
  migrateFromOpenSpec
} from '../src/core/change-manager.js';
import { createDefaultConfig, saveConfig } from '../src/core/config.js';
import { validateAll, validateChange } from '../src/core/validator.js';

const tmpDirs: string[] = [];

function createWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-lifecycle-'));
  tmpDirs.push(dir);
  saveConfig(dir, createDefaultConfig({ language: 'zh-CN' }));
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('change lifecycle & validator', () => {
  it('runs a full change lifecycle: create -> strict validate -> execute -> verify -> dry-run -> archive -> second delta modify', () => {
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

    fs.writeFileSync(
      path.join(changeDir, 'evidence.md'),
      `# Verification Evidence
\`\`\`
$ npm test
12 passed, 0 failed
\`\`\`
Stage 1 Spec Compliance: PASS
Stage 2 Code Quality: PASS
`,
      'utf8'
    );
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

    const secondArchive = archiveChange(dir, 'tighten-oauth-state');
    expect(secondArchive.mergedCapabilities[0]?.stats.modified).toBe(1);

    const livingAuth = fs.readFileSync(
      path.join(dir, 'specrule', 'specs', 'auth', 'spec.md'),
      'utf8'
    );
    expect(livingAuth).toContain('single-use state tokens');
    expect(validateAll(dir).every((r) => r.valid)).toBe(true);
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

    const res = archiveChange(dir, 'fix-typo-banner', { skipSpecs: true });
    expect(res.skippedSpecs).toBe(true);
    expect(listArchivedChangeIds(dir)).toHaveLength(1);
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
