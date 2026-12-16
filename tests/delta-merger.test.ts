import { describe, expect, it } from 'vitest';
import { mergeDeltaSpec } from '../src/core/delta-merger.js';
import { parseLivingSpec } from '../src/core/spec-parser.js';

describe('delta-merger', () => {
  it('creates a brand-new living spec from ADDED requirements', () => {
    const delta = `## ADDED Requirements

### Requirement: Export CSV
The system SHALL export filtered rows as RFC 4180 CSV.

#### Scenario: Basic export
- **WHEN** user clicks export
- **THEN** a valid CSV file is downloaded
`;

    const res = mergeDeltaSpec(null, delta, 'reporting');
    expect(res.errors).toEqual([]);
    expect(res.stats).toEqual({ added: 1, modified: 0, removed: 0, renamed: 0 });
    expect(res.mergedMarkdown).toContain('# reporting Specification');
    expect(res.mergedMarkdown).toContain('### Requirement: Export CSV');
  });

  it('applies RENAMED -> REMOVED -> MODIFIED -> ADDED cleanly while preserving untouched requirements', () => {
    const base = `# Auth Specification

Security baseline.

## Requirements

### Requirement: Session Timeout
Sessions expire after 30 minutes.

#### Scenario: Idle expiry
- **WHEN** idle for 30m
- **THEN** session ends

### Requirement: Legacy Cookie
Uses unsigned cookie.

### Requirement: Password Policy
Minimum 8 characters.

#### Scenario: Short password
- **WHEN** length < 8
- **THEN** reject
`;

    const delta = `## RENAMED Requirements
- FROM: \`### Requirement: Session Timeout\`
- TO: \`### Requirement: Idle Session Expiration\`

## REMOVED Requirements

### Requirement: Legacy Cookie
Replaced by HttpOnly signed cookies.

## MODIFIED Requirements

### Requirement: Idle Session Expiration
Sessions expire after 15 minutes of inactivity.

#### Scenario: Shortened timeout
- **WHEN** idle for 15m
- **THEN** session ends

## ADDED Requirements

### Requirement: Audit Logging
All login attempts MUST be logged.

#### Scenario: Failed login logged
- **WHEN** login fails
- **THEN** an audit entry is written
`;

    const res = mergeDeltaSpec(base, delta, 'auth');
    expect(res.errors).toEqual([]);
    expect(res.stats).toEqual({ added: 1, modified: 1, removed: 1, renamed: 1 });

    const parsed = parseLivingSpec(res.mergedMarkdown);
    expect(parsed.preamble).toContain('Security baseline.');
    const names = parsed.requirements.map((r) => r.name);
    expect(names).toEqual([
      'Idle Session Expiration',
      'Password Policy',
      'Audit Logging'
    ]);
    expect(parsed.requirements[0]?.body).toContain('15 minutes');
  });

  it('reports errors on missing MODIFIED/REMOVED targets and duplicate ADDED requirements', () => {
    const base = `# Billing Specification

## Requirements

### Requirement: Invoice PDF
Generates PDF invoices.
`;
    const badDelta = `## ADDED Requirements

### Requirement: Invoice PDF
Duplicate attempt.

## MODIFIED Requirements

### Requirement: Nonexistent Feature
Cannot modify missing requirement.

## REMOVED Requirements

### Requirement: Also Missing
Cannot remove missing requirement.
`;

    const res = mergeDeltaSpec(base, badDelta, 'billing');
    expect(res.errors.length).toBe(3);
    expect(res.errors[0]).toContain('Cannot REMOVE');
    expect(res.errors[1]).toContain('Cannot MODIFY');
    expect(res.errors[2]).toContain('Cannot ADD');
  });

  it('preserves Chinese requirement heading prefixes on RENAMED operations', () => {
    const base = `# 认证规范

## 需求规范

### 需求: 会话超时
会话闲置 30 分钟后自动过期。

#### 场景: 闲置过期
- **WHEN** 用户 30 分钟无操作
- **THEN** 会话失效
`;
    const delta = `## RENAMED Requirements
- FROM: \`### 需求: 会话超时\`
- TO: \`### 需求: 空闲会话过期策略\`
`;
    const res = mergeDeltaSpec(base, delta, 'auth');
    expect(res.errors).toEqual([]);
    expect(res.stats.renamed).toBe(1);
    expect(res.mergedMarkdown).toContain('### 需求: 空闲会话过期策略');
    expect(res.mergedMarkdown).not.toContain('### Requirement: 空闲会话过期策略');
  });
});
