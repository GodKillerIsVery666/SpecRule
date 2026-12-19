export type SpecRuleErrorCode =
  | 'NOT_INITIALIZED'
  | 'INVALID_CHANGE_ID'
  | 'CHANGE_NOT_FOUND'
  | 'CHANGE_ALREADY_EXISTS'
  | 'VALIDATION_BLOCKED'
  | 'TASKS_INCOMPLETE'
  | 'EVIDENCE_REQUIRED'
  | 'EVIDENCE_FAILED'
  | 'EVIDENCE_STALE'
  | 'EVIDENCE_UNVERIFIED'
  | 'REVIEW_REQUIRED'
  | 'REVIEW_STALE'
  | 'REVIEW_STAGE1_REQUIRED'
  | 'REVIEW_TIER_DOWNGRADE'
  | 'REVIEW_DEGRADED_BLOCKED'
  | 'REVIEW_DEFER_BLOCKING'
  | 'REVIEW_DEFER_APPROVAL_REQUIRED'
  | 'REVIEW_REFRESH_DENIED'
  | 'QUICK_ESCALATION_REQUIRED'
  | 'QUICK_BOUNDARY_CHECK_REQUIRED'
  | 'RED_EVIDENCE_REQUIRED'
  | 'RED_RECEIPT_INVALID'
  | 'SCENARIO_TRACE_INCOMPLETE'
  | 'LIVING_CONTRACT_BROKEN'
  | 'CONTRACT_TEST_SHRINK'
  | 'PROBE_EVIDENCE_REQUIRED'
  | 'PROBE_INVALID'
  | 'PROBE_TOO_LARGE'
  | 'PROBE_TAG_UNSPECIFIED'
  | 'PROBE_RUNNER_REQUIRED'
  | 'VERIFY_COMMANDS_UNTRUSTED'
  | 'MODE_DOWNGRADE_UNSUPPORTED'
  | 'CROSS_CHANGE_CONFLICT'
  | 'COMPETING_PLANS_DETECTED'
  | 'DELTA_MERGE_FAILED'
  | 'WORKTREE_WRITE_SET_CONFLICT'
  | 'WORKTREE_ERROR'
  | 'STORE_SYNC_FAILED'
  | 'TRUST_LOCK_TIMEOUT'
  | 'GUARDRAIL_VIOLATION'
  | 'FORBID_INVALID_RULE'
  | 'FORBID_RULE_TAMPER';

export class SpecRuleError extends Error {
  readonly code: SpecRuleErrorCode;
  readonly details?: string;

  constructor(code: SpecRuleErrorCode, message?: string, details?: string) {
    super(message ?? code);
    this.name = 'SpecRuleError';
    this.code = code;
    this.details = details;
  }
}

export function isSpecRuleError(err: unknown): err is SpecRuleError {
  return err instanceof SpecRuleError;
}
