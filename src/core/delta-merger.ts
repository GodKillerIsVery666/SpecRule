import type { MergeDeltaResult, ParsedLivingSpec, SpecRequirement } from '../types.js';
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

  if (
    delta.added.length === 0 &&
    delta.modified.length === 0 &&
    delta.removed.length === 0 &&
    delta.renamed.length === 0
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

  const mergedMarkdown = renderLivingSpec({
    ...spec,
    requirements
  });

  return {
    mergedMarkdown,
    stats: unchanged > 0 ? { ...stats, unchanged } : stats,
    warnings,
    errors
  };
}
