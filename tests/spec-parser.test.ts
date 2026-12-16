import { describe, expect, it } from 'vitest';
import {
  hasRealEvidence,
  parseDeltaSpec,
  parseEvidenceStatus,
  parseLivingSpec,
  parseTasks,
  renderLivingSpec
} from '../src/core/spec-parser.js';
import { renderEvidenceTemplate } from '../src/core/templates.js';

describe('spec-parser', () => {
  it('parses living specs with English requirements and scenarios', () => {
    const md = `# Auth Specification

Overview of auth module.

## Requirements

### Requirement: User Login
Users SHALL authenticate using email and password.

#### Scenario: Valid credentials
- **GIVEN** a registered user
- **WHEN** the user submits valid credentials
- **THEN** a session token is issued

#### Scenario: Invalid password
- **WHEN** the user submits an incorrect password
- **THEN** access is denied with HTTP 401

## Notes
Internal appendix.
`;

    const parsed = parseLivingSpec(md);
    expect(parsed.preamble).toContain('# Auth Specification');
    expect(parsed.requirements).toHaveLength(1);
    expect(parsed.requirements[0]?.name).toBe('User Login');
    expect(parsed.requirements[0]?.scenarios).toHaveLength(2);
    expect(parsed.requirements[0]?.scenarios[0]?.name).toBe('Valid credentials');
    expect(parsed.trailing).toContain('## Notes');

    const rendered = renderLivingSpec(parsed);
    expect(rendered).toContain('### Requirement: User Login');
    expect(rendered).toContain('## Notes');
  });

  it('supports Chinese requirement and scenario headings', () => {
    const md = `# 权限规范

## 需求规范

### 需求: 令牌刷新
系统 MUST 在令牌过期前支持静默刷新。

#### 场景: 有效刷新令牌
- **GIVEN** 刷新令牌未过期
- **WHEN** 客户端请求刷新接口
- **THEN** 返回新的访问令牌
`;
    const parsed = parseLivingSpec(md);
    expect(parsed.requirements).toHaveLength(1);
    expect(parsed.requirements[0]?.name).toBe('令牌刷新');
    expect(parsed.requirements[0]?.scenarios).toHaveLength(1);
    expect(parsed.requirements[0]?.scenarios[0]?.name).toBe('有效刷新令牌');
  });

  it('parses all four delta spec sections and unknown sections', () => {
    const deltaMd = `# Auth Delta

## ADDED Requirements

### Requirement: Two-Factor Auth
Users MUST verify an OTP when 2FA is enabled.

#### Scenario: Valid OTP
- **WHEN** a valid 6-digit code is submitted
- **THEN** login succeeds

## MODIFIED Requirements

### Requirement: User Login
Users SHALL authenticate with rate-limiting enabled.

#### Scenario: Rate limit triggered
- **WHEN** 5 consecutive failures occur
- **THEN** further attempts are throttled

## REMOVED Requirements

### Requirement: Legacy Basic Auth
Deprecated in favor of bearer tokens.

## RENAMED Requirements
- FROM: \`### Requirement: Session Timeout\`
- TO: \`### Requirement: Idle Session Expiration\`

## Arbitrary Extra Section
Ignored metadata.
`;

    const delta = parseDeltaSpec(deltaMd);
    expect(delta.added).toHaveLength(1);
    expect(delta.added[0]?.name).toBe('Two-Factor Auth');
    expect(delta.modified).toHaveLength(1);
    expect(delta.modified[0]?.name).toBe('User Login');
    expect(delta.removed).toHaveLength(1);
    expect(delta.removed[0]?.name).toBe('Legacy Basic Auth');
    expect(delta.renamed).toEqual([
      {
        from: 'Session Timeout',
        to: 'Idle Session Expiration',
        line: expect.any(Number)
      }
    ]);
    expect(delta.unknownSections).toEqual(['Arbitrary Extra Section']);
  });

  it('parses markdown task checklists accurately', () => {
    const tasksMd = `# Tasks
- [x] 1.1 Done task
- [X] 1.2 Done uppercase
- [ ] 2.1 Pending task
  * [ ] 2.2 Nested pending task
`;
    const summary = parseTasks(tasksMd);
    expect(summary.total).toBe(4);
    expect(summary.completed).toBe(2);
    expect(summary.pending).toBe(2);
  });

  it('distinguishes placeholder evidence templates from recorded verification logs', () => {
    expect(hasRealEvidence(renderEvidenceTemplate('demo', 'Demo', 'en'))).toBe(false);
    expect(hasRealEvidence(renderEvidenceTemplate('demo', '示例', 'zh-CN'))).toBe(false);

    const filledEvidence = `# Evidence
## Command Verification Log
\`\`\`
$ npm test
42 passed, 0 failed (exit 0)
\`\`\`
Stage 1: PASS
`;
    expect(hasRealEvidence(filledEvidence)).toBe(true);

    const failedRun = `# Verification Evidence
### Verification Run — 2026-12-16T06:00:00.000Z
- Spec Validation: PASS (0 issue(s))
- Git Fingerprint: \`abc123def456\`
- **Test** (\`npm test\`): **FAIL** (exit 1, 200ms)
\`\`\`text
AssertionError: expected 1 to be 2
\`\`\`
`;
    expect(parseEvidenceStatus(failedRun, 'abc123def456').status).toBe('failed');
    expect(hasRealEvidence(failedRun, 'abc123def456')).toBe(false);

    const passedThenStale = `${failedRun}
### Verification Run — 2026-12-16T06:05:00.000Z
- Spec Validation: PASS (0 issue(s))
- Git Fingerprint: \`abc123def456\`
- **Test** (\`npm test\`): **PASS** (exit 0, 180ms)
\`\`\`text
26 passed, 0 failed
\`\`\`
`;
    expect(parseEvidenceStatus(passedThenStale, 'abc123def456').status).toBe('valid');
    expect(hasRealEvidence(passedThenStale, 'abc123def456')).toBe(true);
    expect(parseEvidenceStatus(passedThenStale, '999999ffffff').status).toBe('stale');
    expect(hasRealEvidence(passedThenStale, '999999ffffff')).toBe(false);
  });
});
