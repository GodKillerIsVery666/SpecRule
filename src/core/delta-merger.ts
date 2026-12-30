import type { MergeDeltaResult, ParsedLivingSpec, SpecRequirement } from '../types.js';
import {
  computeBlockCodeLineMask,
  computeFencedLineMask,
  maskMarkdownCodeForInlineDirectives
} from './markdown-fence.js';
import { isTestSourcePath } from './review-planner/risk-rules.js';
import {
  extractGuardrailRulesFromMarkdown,
  type ParsedGuardrailRule
} from './spec-guardrails-parser.js';
import {
  normalizeRequirementKey,
  parseDeltaSpec,
  parseLivingSpec,
  renderLivingSpec
} from './spec-parser.js';

export interface MergeDeltaOptions {
  /**
   * When true (default), re-applying an already-synced identical requirement
   * (same normalized name AND same normalized body) is treated as a safe no-op
   * instead of failing with a duplicate error.
   */
  idempotent?: boolean;
  /**
   * When true (e.g., archiving a capability that was previously synced mid-flight),
   * REMOVED targets that are already absent from the living spec are treated as no-op.
   */
  allowAlreadyRemoved?: boolean;
}

function normalizeBodyForCompare(body: string): string {
  return stripTransientContractDirectivesOutsideFences(body)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

function normalizeInvariantTextKey(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

const GUARDRAIL_DIRECTIVE_RE = /<!--\s*specrule-(?:forbid|require)\b/i;
const NEAR_MISS_REMOVED_INVARIANT_HEADING_RE =
  /^(?:(?:removed|remove|replaced|replace|deleted|delete|deprecated|retired|retire|dropped|drop)\s+invariants?|(?:删除|移除|替换|废弃)的?不变量)(?:\s*[:：])?$/i;

function canonicalInvariantBlockKey(block: string): string {
  const lines = block.replace(/\r\n/g, '\n').split('\n');
  const first = lines[0] ?? '';
  const m = first.match(/^###\s+(?:Invariants?|不变量)(?:\s*[:：]\s*(.*)|\s*)$/i);
  const inlineTitle = (m?.[1] ?? '').trim();
  const cleanInline = inlineTitle.startsWith('<!--') ? '' : inlineTitle;
  const details: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    const trimmed = (lines[i] ?? '').trim().replace(/^[-*+]\s+/, '').trim();
    if (!trimmed || trimmed.startsWith('<!--')) continue;
    details.push(trimmed);
  }
  const cleanDetail = details.join(' | ');
  const combined =
    cleanInline && cleanDetail ? `${cleanInline}: ${cleanDetail}` : cleanInline || cleanDetail;
  return combined ? normalizeInvariantTextKey(combined) : '';
}

function invariantBlockHasGuardrail(
  block: string,
  capabilityName: string,
  baseMarkdown: string | null
): boolean {
  if (GUARDRAIL_DIRECTIVE_RE.test(block)) return true;
  if (extractGuardrailRulesFromMarkdown(capabilityName, block).length > 0) return true;
  if (!baseMarkdown) return false;
  const targetHead = (block.replace(/\r\n/g, '\n').split('\n')[0] ?? '').trim();
  if (!targetHead) return false;
  const baseLines = baseMarkdown.replace(/\r\n/g, '\n').split('\n');
  const { mask } = computeFencedLineMask(baseLines);
  for (let i = 0; i < baseLines.length; i++) {
    if (mask[i]) continue;
    if ((baseLines[i] ?? '').trim() !== targetHead) continue;
    for (let j = i + 1; j < baseLines.length; j++) {
      if (mask[j]) continue;
      const t = (baseLines[j] ?? '').trim();
      if (!t) break;
      if (/^#{1,4}\s+/.test(baseLines[j] ?? '')) break;
      if (GUARDRAIL_DIRECTIVE_RE.test(t)) return true;
      if (!/^[-*+]\s+/.test(t)) break;
    }
  }
  return false;
}

/**
 * Order-preserving NFKC deduplication for both single-line (`### Invariant: ...`) and multi-line
 * (`### Invariant:\n- ...`) invariant blocks across merged living specs so repeated delta-spec
 * invariants never multiply or churn `specHash` on repeated merges.
 */
function deduplicateInvariantHeadings(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const { mask } = computeFencedLineMask(lines);
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (mask[i]) {
      out.push(line);
      continue;
    }
    const m = line.match(/^###\s+(?:Invariants?|不变量)(?:\s*[:：]\s*(.*)|\s*)$/i);
    if (!m) {
      out.push(line);
      continue;
    }
    const inlineTitle = (m[1] ?? '').trim();
    const blockLines: string[] = [line];
    const detailLines: string[] = [];
    let endIdx = i;
    const nextNonBlankIsBullet = (fromIdx: number): boolean => {
      for (let k = fromIdx; k < lines.length; k++) {
        if (mask[k]) return false;
        const raw = lines[k]!;
        const trimmed = raw.trim();
        if (!trimmed) continue;
        if (/^#{1,4}\s+/.test(raw)) return false;
        return /^[-*+]\s+/.test(trimmed);
      }
      return false;
    };
    // Consume multi-line invariant body lines (including fenced code blocks & attached guardrails)
    let sawBody = false;
    let sawFencedInInv = false;
    let inGuardrailComment = false;
    for (let j = i + 1; j < lines.length; j++) {
      const nextRaw = lines[j]!;
      if (mask[j]) {
        sawBody = true;
        sawFencedInInv = true;
        const trimmedCode = nextRaw.trim();
        if (trimmedCode) detailLines.push(trimmedCode);
        blockLines.push(nextRaw);
        endIdx = j;
        continue;
      }
      const nextTrim = nextRaw.trim();
      if (inGuardrailComment) {
        sawBody = true;
        blockLines.push(nextRaw);
        endIdx = j;
        if (nextTrim.includes('-->')) inGuardrailComment = false;
        continue;
      }
      if (GUARDRAIL_DIRECTIVE_RE.test(nextTrim)) {
        sawBody = true;
        blockLines.push(nextRaw);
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
        // Once a fenced code block inside an invariant closes and a blank line follows, do NOT
        // swallow unrelated trailing bullet lists after the blank separator.
        if (sawBody && !sawFencedInInv && nextNonBlankIsBullet(j + 1)) {
          blockLines.push(nextRaw);
          endIdx = j;
          continue;
        }
        break;
      }
      if (!inlineTitle || /^[-*+]\s+/.test(nextTrim)) {
        sawBody = true;
        const cleanedLine = nextTrim.replace(/^[-*+]\s+/, '').trim();
        if (cleanedLine && !cleanedLine.startsWith('<!--')) {
          detailLines.push(cleanedLine);
        }
        blockLines.push(nextRaw);
        endIdx = j;
        continue;
      }
      break;
    }

    const cleanInline = inlineTitle.startsWith('<!--') ? '' : inlineTitle;
    const cleanDetail = detailLines.join(' | ');
    const combined =
      cleanInline && cleanDetail
        ? `${cleanInline}: ${cleanDetail}`
        : cleanInline || cleanDetail;

    if (combined) {
      const key = normalizeInvariantTextKey(combined);
      if (seen.has(key)) {
        i = endIdx;
        continue;
      }
      seen.add(key);
    }
    out.push(...blockLines);
    i = endIdx;
  }
  // Collapse 3+ consecutive blank lines ONLY outside fenced code blocks so PEP-8 multi-blank code blocks stay intact
  const { mask: outMask } = computeFencedLineMask(out);
  const compacted: string[] = [];
  let consecutiveBlanks = 0;
  for (let idx = 0; idx < out.length; idx++) {
    const line = out[idx]!;
    if (outMask[idx]) {
      consecutiveBlanks = 0;
      compacted.push(line);
      continue;
    }
    if (line.trim() === '') {
      consecutiveBlanks++;
      if (consecutiveBlanks <= 1) compacted.push(line);
    } else {
      consecutiveBlanks = 0;
      compacted.push(line);
    }
  }
  return compacted.join('\n').trimEnd() + '\n';
}

function guardrailCanonicalKey(rule: ParsedGuardrailRule): string {
  const normFlags = [...new Set(rule.flags.split(''))].sort().join('');
  const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
  const normScopes = Array.from(
    new Set(rule.scopes.map((s) => (caseInsensitive ? s.toLowerCase() : s)))
  )
    .sort()
    .join(',');
  return `${rule.kind}|${rule.pattern}|${normFlags}|${normScopes}`;
}

function extractStandaloneContractsCommentPaths(markdown: string): string[] {
  const cleaned = maskMarkdownCodeForInlineDirectives(markdown);
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const m of cleaned.matchAll(/<!--\s*specrule-contracts\s*:\s*([^>]+)-->/gi)) {
    for (const part of (m[1] ?? '').split(/[,\s]+/)) {
      const token = part
        .trim()
        .replace(/^`|`$/g, '')
        .replace(/\\/g, '/')
        .replace(/^\.\//, '');
      if (token && isTestSourcePath(token) && !seen.has(token)) {
        seen.add(token);
        paths.push(token);
      }
    }
  }
  return paths;
}

function buildEqualLengthCodeMask(normalized: string): string {
  const lines = normalized.split('\n');
  const codeMask = computeBlockCodeLineMask(lines);
  // Track exact character boundaries of masked block-code lines so inline backtick spans NEVER
  // pair across a fenced/indented code block (exact equivalence with `maskMarkdownCodeForInlineDirectives`).
  const codeLineStarts: number[] = [];
  let charOff = 0;
  for (let idx = 0; idx < lines.length; idx++) {
    if (codeMask[idx]) codeLineStarts.push(charOff);
    charOff += (lines[idx]?.length ?? 0) + 1;
  }
  const blockMasked = lines
    .map((line, i) => (codeMask[i] ? ' '.repeat(line.length) : line))
    .join('\n');

  let out = '';
  let i = 0;
  while (i < blockMasked.length) {
    if (blockMasked[i] === '\\' && i + 1 < blockMasked.length && blockMasked[i + 1] === '`') {
      out += '\\`';
      i += 2;
      continue;
    }
    if (blockMasked[i] === '`') {
      let tickLen = 0;
      while (i + tickLen < blockMasked.length && blockMasked[i + tickLen] === '`') tickLen++;
      const delim = '`'.repeat(tickLen);
      const paraBreak = blockMasked.indexOf('\n\n', i + tickLen);
      let limit = paraBreak === -1 ? blockMasked.length : paraBreak;
      for (const cls of codeLineStarts) {
        if (cls >= i + tickLen) {
          if (cls < limit) limit = cls;
          break;
        }
      }
      let search = i + tickLen;
      let closeIdx = -1;
      while (search < limit) {
        const hit = blockMasked.indexOf(delim, search);
        if (hit === -1 || hit >= limit) break;
        const prevTick = hit > 0 && blockMasked[hit - 1] === '`';
        const nextTick = hit + tickLen < blockMasked.length && blockMasked[hit + tickLen] === '`';
        if (!prevTick && !nextTick) {
          closeIdx = hit;
          break;
        }
        search = hit + 1;
      }
      if (closeIdx !== -1) {
        const end = closeIdx + tickLen;
        for (let k = i; k < end; k++) {
          out += blockMasked[k] === '\n' ? '\n' : ' ';
        }
        i = end;
        continue;
      }
      out += delim;
      i += tickLen;
      continue;
    }
    out += blockMasked[i]!;
    i++;
  }
  return out;
}

function stripTransientContractDirectivesOutsideFences(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const equalMask = buildEqualLengthCodeMask(normalized);
  const ranges: Array<[number, number]> = [];
  const re = /<!--\s*specrule-(?:migrate|retire)-contract\s*:[\s\S]*?-->/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(equalMask)) !== null) {
    let start = m.index;
    let end = m.index + m[0].length;
    // Remove entire line cleanly when the directive occupied its own line(s)
    const lineStart = normalized.lastIndexOf('\n', start - 1) + 1;
    const nextNl = normalized.indexOf('\n', end);
    const lineEnd = nextNl === -1 ? normalized.length : nextNl;
    if (
      normalized.slice(lineStart, start).trim() === '' &&
      normalized.slice(end, lineEnd).trim() === ''
    ) {
      start = lineStart;
      end = nextNl === -1 ? lineEnd : nextNl + 1;
    }
    ranges.push([start, end]);
  }
  if (ranges.length === 0) return `${normalized.trimEnd()}\n`;
  let rebuilt = '';
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start < cursor) continue;
    rebuilt += normalized.slice(cursor, start);
    cursor = end;
  }
  rebuilt += normalized.slice(cursor);
  return `${rebuilt.trimEnd()}\n`;
}

/**
 * Deterministically merges a Delta Spec into an existing Living Spec (or creates a new one).
 * Order of operations: RENAMED -> REMOVED -> MODIFIED -> ADDED.
 */
export function mergeDeltaSpec(
  baseMarkdown: string | null,
  deltaMarkdown: string,
  capabilityName: string,
  options: MergeDeltaOptions = {}
): MergeDeltaResult {
  const idempotent = options.idempotent !== false;
  const allowAlreadyRemoved = Boolean(options.allowAlreadyRemoved);

  const delta = parseDeltaSpec(deltaMarkdown);
  const errors: string[] = [];
  const warnings: string[] = [];

  const stats = {
    added: 0,
    modified: 0,
    removed: 0,
    renamed: 0
  };
  let unchanged = 0;
  let invariantsRemoved = 0;

  if (delta.renameErrors && delta.renameErrors.length > 0) {
    for (const re of delta.renameErrors) {
      errors.push(re.message);
    }
  }
  if (delta.removedInvariantErrors && delta.removedInvariantErrors.length > 0) {
    for (const re of delta.removedInvariantErrors) {
      errors.push(re.message);
    }
  }
  const nearMissInvHeadings = delta.unknownSections.filter((h) =>
    NEAR_MISS_REMOVED_INVARIANT_HEADING_RE.test(h.trim())
  );
  for (const h of nearMissInvHeadings) {
    errors.push(
      `Unrecognized invariant-removal heading "## ${h}" in delta spec "${capabilityName}". Use exact "## REMOVED Invariants" (or "## 删除的不变量") with "- <exact invariant> | <audit reason>".`
    );
  }

  const hasReqOps =
    delta.added.length > 0 ||
    delta.modified.length > 0 ||
    delta.removed.length > 0 ||
    delta.renamed.length > 0;
  const hasInvOps =
    (delta.invariants?.length ?? 0) > 0 || (delta.removedInvariants?.length ?? 0) > 0;
  if (
    !hasReqOps &&
    !hasInvOps &&
    (!delta.renameErrors || delta.renameErrors.length === 0) &&
    (!delta.removedInvariantErrors || delta.removedInvariantErrors.length === 0) &&
    nearMissInvHeadings.length === 0
  ) {
    errors.push(
      `Delta spec for "${capabilityName}" contains no ADDED, MODIFIED, REMOVED, RENAMED requirements, or Invariants updates.`
    );
  }

  const spec: ParsedLivingSpec =
    baseMarkdown !== null
      ? parseLivingSpec(baseMarkdown)
      : {
          preamble: `# ${capabilityName} Specification`,
          requirementsHeading: '## Requirements',
          requirements: [],
          trailing: ''
        };

  const requirements: SpecRequirement[] = spec.requirements.map((r) => ({ ...r }));
  const findIndex = (name: string): number => {
    const key = normalizeRequirementKey(name);
    return requirements.findIndex((r) => normalizeRequirementKey(r.name) === key);
  };

  // 1. RENAMED
  for (const rename of delta.renamed) {
    if (baseMarkdown === null) {
      errors.push(
        `Cannot RENAME requirement "${rename.from}" -> "${rename.to}": living spec "${capabilityName}" does not exist yet.`
      );
      continue;
    }
    const fromIdx = findIndex(rename.from);
    const toIdx = findIndex(rename.to);
    if (fromIdx === -1) {
      if (idempotent && toIdx !== -1) {
        unchanged++;
        continue;
      }
      errors.push(
        `Cannot RENAME requirement "${rename.from}": not found in living spec "${capabilityName}".`
      );
      continue;
    }
    if (toIdx !== -1) {
      errors.push(
        `Cannot RENAME requirement "${rename.from}" -> "${rename.to}": target name already exists.`
      );
      continue;
    }
    const target = requirements[fromIdx]!;
    const prefixMatch = target.rawHeading.match(
      /^(###\s+(?:Requirement|需求)\s*[:：]\s*)/i
    );
    const headingPrefix = prefixMatch?.[1] ?? '### Requirement: ';
    target.name = rename.to;
    target.rawHeading = `${headingPrefix}${rename.to}`;
    stats.renamed++;
  }

  // 2. REMOVED
  for (const rem of delta.removed) {
    if (baseMarkdown === null) {
      if (idempotent && allowAlreadyRemoved) {
        unchanged++;
        continue;
      }
      errors.push(
        `Cannot REMOVE requirement "${rem.name}": living spec "${capabilityName}" does not exist yet.`
      );
      continue;
    }
    const idx = findIndex(rem.name);
    if (idx === -1) {
      if (idempotent && allowAlreadyRemoved) {
        unchanged++;
        continue;
      }
      errors.push(
        `Cannot REMOVE requirement "${rem.name}": not found in living spec "${capabilityName}".`
      );
      continue;
    }
    requirements.splice(idx, 1);
    stats.removed++;
  }

  // 3. MODIFIED
  for (const mod of delta.modified) {
    if (baseMarkdown === null) {
      errors.push(
        `Cannot MODIFY requirement "${mod.name}": living spec "${capabilityName}" does not exist yet.`
      );
      continue;
    }
    const idx = findIndex(mod.name);
    if (idx === -1) {
      errors.push(
        `Cannot MODIFY requirement "${mod.name}": not found in living spec "${capabilityName}".`
      );
      continue;
    }
    if (
      idempotent &&
      normalizeBodyForCompare(requirements[idx]!.body) ===
        normalizeBodyForCompare(mod.body)
    ) {
      unchanged++;
      continue;
    }
    requirements[idx] = { ...mod };
    stats.modified++;
  }

  // 4. ADDED
  for (const add of delta.added) {
    const existingIdx = findIndex(add.name);
    if (existingIdx !== -1) {
      if (
        idempotent &&
        normalizeBodyForCompare(requirements[existingIdx]!.body) ===
          normalizeBodyForCompare(add.body)
      ) {
        unchanged++;
        continue;
      }
      errors.push(
        `Cannot ADD requirement "${add.name}": already exists in living spec "${capabilityName}" with different content. Use MODIFIED instead.`
      );
      continue;
    }
    requirements.push({ ...add });
    stats.added++;
  }

  const otherUnknownSections = delta.unknownSections.filter(
    (h) => !NEAR_MISS_REMOVED_INVARIANT_HEADING_RE.test(h.trim())
  );
  if (otherUnknownSections.length > 0) {
    warnings.push(
      `Delta spec "${capabilityName}" has unrecognized H2 sections ignored by merger: ${otherUnknownSections.join(', ')}`
    );
  }

  // Fail-closed validation of all specrule-forbid / specrule-require directives in delta spec
  // (reusing the single canonical parser in spec-guardrails-parser.ts).
  const deltaGuardrails = extractGuardrailRulesFromMarkdown(capabilityName, deltaMarkdown);
  let hasInvalidDeltaGuardrail = false;
  for (const rule of deltaGuardrails) {
    if (rule.invalidReason || !rule.regex) {
      hasInvalidDeltaGuardrail = true;
      errors.push(
        `Invalid specrule-${rule.kind} directive in delta spec "${capabilityName}": ${rule.invalidReason ?? 'failed to compile regex'}`
      );
    }
  }
  if (hasInvalidDeltaGuardrail) {
    return {
      mergedMarkdown: baseMarkdown ?? '',
      stats: {
        ...stats,
        ...(unchanged > 0 ? { unchanged } : {}),
        ...(invariantsRemoved > 0 ? { invariantsRemoved } : {})
      },
      warnings,
      errors
    };
  }

  // 5. REMOVED Invariants (applied strictly BEFORE appending delta.invariants; exact NFKC match;
  //    NEVER removes any invariant containing/adjacent to specrule-forbid/specrule-require guardrails)
  const livingInvariants = [...(spec.invariants ?? [])];
  for (const remInv of delta.removedInvariants ?? []) {
    if (baseMarkdown === null) {
      if (idempotent && allowAlreadyRemoved) {
        unchanged++;
        continue;
      }
      errors.push(
        `Cannot REMOVE invariant "${remInv.target}": living spec "${capabilityName}" does not exist yet.`
      );
      continue;
    }
    const targetKey = normalizeInvariantTextKey(remInv.target);
    const matchedIndices: number[] = [];
    for (let idx = 0; idx < livingInvariants.length; idx++) {
      if (canonicalInvariantBlockKey(livingInvariants[idx]!) === targetKey) {
        matchedIndices.push(idx);
      }
    }
    if (matchedIndices.length === 0) {
      if (idempotent && allowAlreadyRemoved) {
        unchanged++;
        continue;
      }
      errors.push(
        `Cannot REMOVE invariant "${remInv.target}": exact NFKC match not found in living spec "${capabilityName}".`
      );
      continue;
    }
    if (matchedIndices.length > 1) {
      errors.push(
        `Cannot REMOVE invariant "${remInv.target}": ambiguous (${matchedIndices.length} matching invariant blocks in living spec "${capabilityName}").`
      );
      continue;
    }
    const hitIdx = matchedIndices[0]!;
    if (invariantBlockHasGuardrail(livingInvariants[hitIdx]!, capabilityName, baseMarkdown)) {
      errors.push(
        `INVARIANT_GUARDRAIL_REMOVAL_DENIED: Cannot remove invariant "${remInv.target}" in "${capabilityName}" via ## REMOVED Invariants because it carries a specrule-forbid/specrule-require guardrail.`
      );
      continue;
    }
    livingInvariants.splice(hitIdx, 1);
    invariantsRemoved++;
  }

  const mergedInvariants = [...livingInvariants, ...(delta.invariants ?? [])];

  let mergedMarkdown = stripTransientContractDirectivesOutsideFences(
    deduplicateInvariantHeadings(
      renderLivingSpec({
        ...spec,
        requirements,
        invariants: mergedInvariants.length > 0 ? mergedInvariants : undefined
      })
    )
  );

  // Preserve & idempotently union all valid guardrails (existing base + delta) and specrule-contracts
  const baseGuardrails = baseMarkdown
    ? extractGuardrailRulesFromMarkdown(capabilityName, baseMarkdown)
    : [];
  const existingRenderedGuardrails = extractGuardrailRulesFromMarkdown(
    capabilityName,
    mergedMarkdown
  );
  const existingGuardrailKeys = new Set<string>(
    existingRenderedGuardrails
      .filter((r) => !r.invalidReason && r.regex)
      .map(guardrailCanonicalKey)
  );
  const directivesToAppend: string[] = [];
  for (const rule of [...baseGuardrails, ...deltaGuardrails]) {
    if (rule.invalidReason || !rule.regex) continue;
    const key = guardrailCanonicalKey(rule);
    if (existingGuardrailKeys.has(key)) continue;
    existingGuardrailKeys.add(key);
    directivesToAppend.push(rule.rawDirective);
  }

  const existingContractPaths = new Set<string>(
    extractStandaloneContractsCommentPaths(mergedMarkdown)
  );
  const missingContracts: string[] = [];
  for (const p of [
    ...(baseMarkdown ? extractStandaloneContractsCommentPaths(baseMarkdown) : []),
    ...extractStandaloneContractsCommentPaths(deltaMarkdown)
  ]) {
    if (existingContractPaths.has(p)) continue;
    existingContractPaths.add(p);
    missingContracts.push(p);
  }
  if (missingContracts.length > 0) {
    directivesToAppend.push(`<!-- specrule-contracts: ${missingContracts.join(', ')} -->`);
  }

  if (directivesToAppend.length > 0) {
    mergedMarkdown = `${mergedMarkdown.trimEnd()}\n\n${directivesToAppend.join('\n')}\n`;
  }

  return {
    mergedMarkdown,
    stats: {
      ...stats,
      ...(unchanged > 0 ? { unchanged } : {}),
      ...(invariantsRemoved > 0 ? { invariantsRemoved } : {})
    },
    warnings,
    errors
  };
}
