import { scrubCommandOutputForMcp } from './security.js';

export function parseTrailingJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Scan candidate line-start `{` positions from the end if leading warning lines leaked to stdout
    let searchFrom = trimmed.length;
    while (searchFrom > 0) {
      const idx = trimmed.lastIndexOf('{', searchFrom - 1);
      if (idx === -1) break;
      if (idx === 0 || trimmed[idx - 1] === '\n' || trimmed[idx - 1] === '\r') {
        try {
          const sliced = JSON.parse(trimmed.slice(idx));
          if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) {
            return sliced as Record<string, unknown>;
          }
        } catch {}
      }
      searchFrom = idx;
    }
  }
  return null;
}

const SAFE_ERR_CODE_RE = /^[A-Z][A-Z0-9_]{1,64}$/;

function findFailedVerifyCommand(
  parsed: Record<string, unknown> | null
): Record<string, unknown> | null {
  if (!Array.isArray(parsed?.commands)) return null;
  for (const item of parsed.commands) {
    if (
      item &&
      typeof item === 'object' &&
      ((item as Record<string, unknown>).passed === false ||
        (typeof (item as Record<string, unknown>).exitCode === 'number' &&
          (item as Record<string, unknown>).exitCode !== 0))
    ) {
      return item as Record<string, unknown>;
    }
  }
  return null;
}

export function extractCliErrorCode(parsed: Record<string, unknown> | null, rawText: string): string {
  const errObj = parsed?.error;
  if (
    errObj &&
    typeof errObj === 'object' &&
    typeof (errObj as Record<string, unknown>).code === 'string' &&
    SAFE_ERR_CODE_RE.test(((errObj as Record<string, unknown>).code as string).trim())
  ) {
    return ((errObj as Record<string, unknown>).code as string).trim();
  }
  if (typeof parsed?.code === 'string' && SAFE_ERR_CODE_RE.test(parsed.code.trim())) {
    return parsed.code.trim();
  }
  if (parsed?.strictProbeRequired === true) return 'PROBE_EVIDENCE_REQUIRED';
  if (parsed?.escalated === true) return 'QUICK_ESCALATION_REQUIRED';
  if (parsed?.boundaryCheckRequired === true) return 'QUICK_BOUNDARY_CHECK_REQUIRED';

  if (parsed?.allPassed === false) {
    if (parsed.noCommandsConfigured === true) return 'NO_VERIFY_COMMANDS';
    const val = parsed.validation;
    if (val && typeof val === 'object' && (val as Record<string, unknown>).valid === false) {
      return 'SPEC_VALIDATION_FAILED';
    }
    const failedCmd = findFailedVerifyCommand(parsed);
    if (failedCmd) {
      const hang = failedCmd.hangReason;
      if (hang === 'idle_timeout' || hang === 'max_timeout') return 'VERIFY_COMMAND_TIMEOUT';
      return 'VERIFY_COMMAND_FAILED';
    }
  }

  for (const m of rawText.matchAll(/\b([A-Z][A-Z0-9_]{3,40})\b/g)) {
    const tok = m[1]!;
    if (
      tok.includes('_') &&
      /(?:REQUIRED|INVALID|DENIED|TAMPER|CONFLICT|VIOLATION|UNTRUSTED|TIMEOUT|NOT_FOUND|BLOCKED|ESCALAT|SHRINK|BLOAT)/.test(
        tok
      )
    ) {
      return tok;
    }
  }
  return 'E_CHILD_FAILED';
}

export function extractCliErrorMessage(
  parsed: Record<string, unknown> | null,
  errCode: string,
  rawOut: string,
  rawErr: string,
  exitCode: number | null
): string {
  const errObj = parsed?.error;
  if (
    errObj &&
    typeof errObj === 'object' &&
    typeof (errObj as Record<string, unknown>).message === 'string' &&
    ((errObj as Record<string, unknown>).message as string).trim()
  ) {
    return ((errObj as Record<string, unknown>).message as string).trim();
  }
  if (Array.isArray(parsed?.reasons)) {
    const joined = parsed.reasons
      .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
      .join('; ');
    if (joined) return joined;
  }
  if (typeof parsed?.message === 'string' && parsed.message.trim()) {
    return parsed.message.trim();
  }
  if (errCode === 'NO_VERIFY_COMMANDS') {
    return 'NO_VERIFY_COMMANDS: No verification commands configured in specrule/config.yaml.';
  }
  if (errCode === 'SPEC_VALIDATION_FAILED') {
    const val = parsed?.validation as Record<string, unknown> | undefined;
    const issues = Array.isArray(val?.issues) ? val.issues : [];
    const errs = issues
      .filter(
        (i): i is Record<string, unknown> =>
          Boolean(i) && typeof i === 'object' && (i as Record<string, unknown>).severity === 'error'
      )
      .slice(0, 3)
      .map((i) => `${i.file ? `${String(i.file)}: ` : ''}${String(i.message ?? '').trim()}`)
      .filter(Boolean);
    return errs.length > 0
      ? `SPEC_VALIDATION_FAILED: ${errs.join(' | ')}`
      : 'SPEC_VALIDATION_FAILED: Spec validation failed; inspect details.validation.issues.';
  }
  if (errCode === 'VERIFY_COMMAND_FAILED' || errCode === 'VERIFY_COMMAND_TIMEOUT') {
    const failedCmd = findFailedVerifyCommand(parsed);
    if (failedCmd) {
      const rawLabel = typeof failedCmd.label === 'string' && failedCmd.label ? failedCmd.label : 'Command';
      const cleanLabel = scrubCommandOutputForMcp(rawLabel);
      const label = cleanLabel ? Array.from(cleanLabel).slice(0, 64).join('') : 'Command';
      const cmdExit = failedCmd.exitCode ?? exitCode ?? 1;
      const tailRaw = typeof failedCmd.outputTail === 'string' ? failedCmd.outputTail : '';
      // Sanitize full outputTail BEFORE slicing so host paths/secrets/ANSI/surrogate pairs are never split
      const scrubbed = scrubCommandOutputForMcp(tailRaw);
      const chars = Array.from(scrubbed);
      let tail = scrubbed;
      if (chars.length > 450) {
        const tailStart = chars.length - 450;
        const failMatch = scrubbed.match(
          /(?:not ok\b|AssertionError|TypeError|RangeError|ReferenceError|Error:|FAIL\b|error:\s*')/
        );
        const failCpIdx =
          failMatch && failMatch.index !== undefined
            ? Array.from(scrubbed.slice(0, failMatch.index)).length
            : -1;
        if (failCpIdx !== -1 && failCpIdx < tailStart) {
          const start = Math.max(0, failCpIdx);
          tail = `${start > 0 ? '...' : ''}${chars.slice(start, start + 450).join('')}...`;
        } else {
          tail = `...${chars.slice(-450).join('')}`;
        }
      }
      return tail
        ? `${errCode} (${label}, exit ${String(cmdExit)}): ${tail}`
        : `${errCode} (${label}, exit ${String(cmdExit)}).`;
    }
  }
  if (typeof parsed?.next === 'string' && parsed.next.trim()) {
    return `${errCode}: ${parsed.next.trim()}`;
  }
  if (parsed) {
    return `${errCode}: SpecRule CLI gate stopped with exit code ${String(exitCode ?? 1)}.`;
  }
  return rawErr.trim() || rawOut.trim() || `SpecRule CLI exited with code ${String(exitCode)}`;
}

export function extractCliNextStep(parsed: Record<string, unknown> | null, errCode: string): string | null {
  if (typeof parsed?.next === 'string' && parsed.next.trim()) {
    return parsed.next.trim();
  }
  if (errCode === 'VERIFY_COMMAND_FAILED') {
    return 'Fix the failing command reported in message/details.commands and re-run specrule_verify or specrule_finish.';
  }
  if (errCode === 'VERIFY_COMMAND_TIMEOUT') {
    return 'Fix the hanging command or open handle causing timeout and re-run specrule_verify.';
  }
  if (errCode === 'SPEC_VALIDATION_FAILED') {
    return 'Fix the validation error(s) in proposal.md or delta spec.md and re-run specrule_verify or specrule_finish.';
  }
  if (errCode === 'NO_VERIFY_COMMANDS') {
    return 'Configure verification.testCommand in specrule/config.yaml and authorize once via `specrule verify --trust`.';
  }
  return null;
}
