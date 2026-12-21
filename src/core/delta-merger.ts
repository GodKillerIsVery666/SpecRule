import type { MergeDeltaResult, ParsedLivingSpec, SpecRequirement } from '../types.js';
import { computeFencedLineMask } from './markdown-fence.js';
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
  return body
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

function normalizeInvariantTextKey(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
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
    // Consume multi-line invariant body lines up to the next heading, fenced code block, or blank separator after body
    let sawBody = false;
    for (let j = i + 1; j < lines.length; j++) {
      if (mask[j]) break;
      const nextRaw = lines[j]!;
      const nextTrim = nextRaw.trim();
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

  if (delta.renameErrors && delta.renameErrors.length > 0) {
    for (const re of delta.renameErrors) {
      errors.push(re.message);
    }
  }

  if (
    delta.added.length === 0 &&
    delta.modified.length === 0 &&
    delta.removed.length === 0 &&
    delta.renamed.length === 0 &&
    (!delta.renameErrors || delta.renameErrors.length === 0)
  ) {
    errors.push(
      `Delta spec for "${capabilityName}" contains no ADDED, MODIFIED, REMOVED, or RENAMED requirements.`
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

  if (delta.unknownSections.length > 0) {
    warnings.push(
      `Delta spec "${capabilityName}" has unrecognized H2 sections ignored by merger: ${delta.unknownSections.join(', ')}`
    );
  }

  const mergedInvariants = [...(spec.invariants ?? []), ...(delta.invariants ?? [])];

  const mergedMarkdown = deduplicateInvariantHeadings(
    renderLivingSpec({
      ...spec,
      requirements,
      ...(mergedInvariants.length > 0 ? { invariants: mergedInvariants } : {})
    })
  );

  return {
    mergedMarkdown,
    stats: unchanged > 0 ? { ...stats, unchanged } : stats,
    warnings,
    errors
  };
}
