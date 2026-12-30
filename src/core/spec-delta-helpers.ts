import type {
  DeltaRemovedInvariant,
  DeltaRename,
  DeltaRenameError
} from '../types.js';
import { computeFencedLineMask } from './markdown-fence.js';

export const INVARIANT_HEADING = /^###\s+(?:Invariants?|不变量)(?:\s*[:：]\s*(.*)|\s*)$/i;
const GUARDRAIL_COMMENT_LINE_RE = /^<!--\s*specrule-(?:forbid|require)\b/i;
const RENAME_FROM = /^\s*(?:[-*+]\s+)?(?:\*\*)?FROM(?:\*\*)?\s*[:：](?:\*\*)?\s*(.*)$/i;
const RENAME_TO = /^\s*(?:[-*+]\s+)?(?:\*\*)?TO(?:\*\*)?\s*[:：](?:\*\*)?\s*(.*)$/i;
const REMOVED_INVARIANT_REASON_LINE_RE =
  /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:Reason|理由)(?:\*\*)?\s*[:：](?:\*\*)?\s*(.+?)\s*$/i;
const MIN_REMOVED_INVARIANT_REASON_CHARS = 8;

export function consumeInvariantBlock(
  lines: string[],
  mask: boolean[],
  startIdx: number
): { block: string; endIdx: number } {
  const headLine = lines[startIdx] ?? '';
  const match = headLine.match(INVARIANT_HEADING);
  const inlineTitle = (match?.[1] ?? '').trim();
  const blockLines: string[] = [headLine.trimEnd()];
  let endIdx = startIdx;
  let sawBody = false;
  let inGuardrailComment = false;

  const nextNonBlankIsBullet = (fromIdx: number): boolean => {
    for (let k = fromIdx; k < lines.length; k++) {
      if (mask[k]) return false;
      const raw = lines[k] ?? '';
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (/^#{1,4}\s+/.test(raw)) return false;
      return /^[-*+]\s+/.test(trimmed);
    }
    return false;
  };

  for (let j = startIdx + 1; j < lines.length; j++) {
    const nextRaw = lines[j] ?? '';
    if (mask[j]) {
      sawBody = true;
      blockLines.push(nextRaw.trimEnd());
      endIdx = j;
      continue;
    }
    const nextTrim = nextRaw.trim();
    if (inGuardrailComment) {
      sawBody = true;
      blockLines.push(nextRaw.trimEnd());
      endIdx = j;
      if (nextTrim.includes('-->')) inGuardrailComment = false;
      continue;
    }
    if (GUARDRAIL_COMMENT_LINE_RE.test(nextTrim)) {
      sawBody = true;
      blockLines.push(nextRaw.trimEnd());
      endIdx = j;
      if (!nextTrim.includes('-->')) inGuardrailComment = true;
      continue;
    }
    if (/^#{1,4}\s+/.test(nextRaw)) break;
    if (!nextTrim) {
      if (!inlineTitle && !sawBody) {
        blockLines.push(nextRaw);
        endIdx = j;
        continue;
      }
      if (sawBody && nextNonBlankIsBullet(j + 1)) {
        blockLines.push(nextRaw);
        endIdx = j;
        continue;
      }
      break;
    }
    if (!inlineTitle || /^[-*+]\s+/.test(nextTrim)) {
      sawBody = true;
      blockLines.push(nextRaw.trimEnd());
      endIdx = j;
      continue;
    }
    break;
  }

  return {
    block: blockLines.join('\n').trimEnd(),
    endIdx
  };
}

function cleanRemovedInvariantTarget(raw: string): string {
  return raw
    .trim()
    .replace(/^###\s+(?:Invariants?|不变量)\s*[:：]\s*/i, '')
    .trim();
}

export function parseRemovedInvariantsSection(
  lines: string[],
  startLine: number
): { items: DeltaRemovedInvariant[]; errors: DeltaRenameError[] } {
  const { mask } = computeFencedLineMask(lines);
  const items: DeltaRemovedInvariant[] = [];
  const errors: DeltaRenameError[] = [];
  let inHtmlComment = false;
  let pendingHeading: { target: string; line: number } | null = null;

  const validateReason = (target: string, reason: string, lineNum: number) => {
    const cleanTarget = cleanRemovedInvariantTarget(target);
    const cleanReason = reason.trim();
    if (!cleanTarget) {
      errors.push({
        line: lineNum,
        message: `REMOVED Invariants entry at line ${lineNum} has an empty target invariant.`
      });
      return;
    }
    if (cleanReason.replace(/\s+/g, '').length < MIN_REMOVED_INVARIANT_REASON_CHARS) {
      errors.push({
        line: lineNum,
        message: `REMOVED Invariants entry "${cleanTarget}" at line ${lineNum} requires an audit reason (>= ${MIN_REMOVED_INVARIANT_REASON_CHARS} non-whitespace chars). Use "- <invariant> | <reason>".`
      });
      return;
    }
    items.push({ target: cleanTarget, reason: cleanReason, line: lineNum });
  };

  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const rawLine = lines[i] ?? '';
    const lineNum = startLine + i;
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (inHtmlComment) {
      if (trimmed.includes('-->')) inHtmlComment = false;
      continue;
    }
    if (trimmed.startsWith('<!--')) {
      if (!trimmed.includes('-->')) inHtmlComment = true;
      continue;
    }

    if (pendingHeading) {
      const reasonMatch = rawLine.match(REMOVED_INVARIANT_REASON_LINE_RE);
      if (reasonMatch) {
        validateReason(pendingHeading.target, reasonMatch[1] ?? '', pendingHeading.line);
        pendingHeading = null;
        continue;
      }
      errors.push({
        line: pendingHeading.line,
        message: `REMOVED Invariants heading "${pendingHeading.target}" at line ${pendingHeading.line} is missing a following "Reason: <reason>" line.`
      });
      pendingHeading = null;
    }

    const headMatch = rawLine.match(INVARIANT_HEADING);
    if (headMatch) {
      const title = (headMatch[1] ?? '').trim();
      if (!title) {
        errors.push({
          line: lineNum,
          message: `REMOVED Invariants heading at line ${lineNum} must specify the exact invariant text.`
        });
      } else {
        pendingHeading = { target: title, line: lineNum };
      }
      continue;
    }

    const bulletMatch = rawLine.match(/^\s*[-*+]\s+(.+?)\s*$/);
    if (bulletMatch) {
      const payload = (bulletMatch[1] ?? '').trim();
      const sepIdx = Math.max(payload.lastIndexOf('|'), payload.lastIndexOf('｜'));
      if (sepIdx === -1) {
        errors.push({
          line: lineNum,
          message: `REMOVED Invariants entry "${payload.slice(0, 80)}" at line ${lineNum} is missing "| <reason>". Expected "- <exact invariant> | <audit reason>".`
        });
      } else {
        validateReason(payload.slice(0, sepIdx), payload.slice(sepIdx + 1), lineNum);
      }
      continue;
    }

    errors.push({
      line: lineNum,
      message: `REMOVED Invariants section contains unparseable line ${lineNum}: "${trimmed.slice(0, 80)}". Expected "- <exact invariant> | <audit reason>".`
    });
  }

  if (pendingHeading) {
    errors.push({
      line: pendingHeading.line,
      message: `REMOVED Invariants heading "${pendingHeading.target}" at line ${pendingHeading.line} is missing a following "Reason: <reason>" line.`
    });
  }

  if (items.length === 0 && errors.length === 0) {
    errors.push({
      line: startLine,
      message: `REMOVED Invariants section at line ${startLine} is empty. List at least one "- <exact invariant> | <audit reason>" entry.`
    });
  }

  return { items, errors };
}

function unwrapRenameTarget(raw: string): string {
  let val = raw.trim();
  const stripMatchingWrap = (s: string): string => {
    if (s.length >= 2) {
      const first = s[0]!;
      const last = s[s.length - 1]!;
      if (
        (first === '`' && last === '`') ||
        (first === '"' && last === '"') ||
        (first === "'" && last === "'") ||
        (first === '“' && last === '”')
      ) {
        return s.slice(1, -1).trim();
      }
    }
    return s;
  };
  val = stripMatchingWrap(val);
  val = val.replace(/^###\s+(?:Requirement|需求)\s*[:：]\s*/i, '').trim();
  val = stripMatchingWrap(val);
  return val;
}

export function parseRenamePairsDetailed(
  lines: string[],
  startLine: number
): { pairs: DeltaRename[]; invariants: string[]; errors: DeltaRenameError[] } {
  const { mask } = computeFencedLineMask(lines);
  const pairs: DeltaRename[] = [];
  const invariants: string[] = [];
  const errors: DeltaRenameError[] = [];
  const unparsedLines: Array<{ line: number; text: string }> = [];
  let pendingFrom: { value: string; line: number } | null = null;
  let inHtmlComment = false;

  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const rawLine = lines[i] ?? '';
    const lineNum = startLine + i;
    const line = rawLine.trim();
    if (!line) continue;
    if (inHtmlComment) {
      if (line.includes('-->')) inHtmlComment = false;
      continue;
    }
    if (line.startsWith('<!--')) {
      if (!line.includes('-->')) inHtmlComment = true;
      continue;
    }
    if (INVARIANT_HEADING.test(rawLine)) {
      const { block, endIdx } = consumeInvariantBlock(lines, mask, i);
      if (block) invariants.push(block);
      i = endIdx;
      continue;
    }

    const fromMatch = line.match(RENAME_FROM);
    if (fromMatch) {
      if (pendingFrom) {
        errors.push({
          line: pendingFrom.line,
          message: `Dangling RENAMED FROM entry "${pendingFrom.value}" at line ${pendingFrom.line} has no matching TO line.`
        });
      }
      const cleanedFrom = unwrapRenameTarget(fromMatch[1] ?? '');
      if (!cleanedFrom) {
        errors.push({
          line: lineNum,
          message: `Empty RENAMED FROM target at line ${lineNum}.`
        });
        pendingFrom = null;
      } else {
        pendingFrom = { value: cleanedFrom, line: lineNum };
      }
      continue;
    }
    const toMatch = line.match(RENAME_TO);
    if (toMatch) {
      const cleanedTo = unwrapRenameTarget(toMatch[1] ?? '');
      if (!pendingFrom) {
        errors.push({
          line: lineNum,
          message: `Unexpected RENAMED TO entry "${cleanedTo}" at line ${lineNum} without a preceding FROM line.`
        });
      } else if (!cleanedTo) {
        errors.push({
          line: lineNum,
          message: `Empty RENAMED TO target at line ${lineNum} for FROM "${pendingFrom.value}".`
        });
        pendingFrom = null;
      } else {
        pairs.push({
          from: pendingFrom.value,
          to: cleanedTo,
          line: pendingFrom.line
        });
        pendingFrom = null;
      }
      continue;
    }

    unparsedLines.push({ line: lineNum, text: line });
  }

  if (pendingFrom) {
    errors.push({
      line: pendingFrom.line,
      message: `Dangling RENAMED FROM entry "${pendingFrom.value}" at line ${pendingFrom.line} has no matching TO line.`
    });
  }

  for (const bad of unparsedLines) {
    errors.push({
      line: bad.line,
      message: `RENAMED Requirements section contains unparseable content at line ${bad.line}: "${bad.text.slice(0, 80)}". Expected "- FROM: <old name>" followed by "- TO: <new name>" (e.g. "- FROM: ### Requirement: Old Name" / "- TO: ### Requirement: New Name"; do not put requirement headings, body text, or "#### Scenario:" inside RENAMED — place body updates under "## MODIFIED Requirements").`
    });
  }

  return { pairs, invariants, errors };
}
