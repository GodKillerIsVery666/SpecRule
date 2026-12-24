import crypto from 'node:crypto';
import { computeFencedLineMask } from '../markdown-fence.js';
import { extractGuardrailRulesFromMarkdown } from '../spec-guardrails-parser.js';
import { normalizeRequirementKey, parseLivingSpec } from '../spec-parser.js';
import { extractInvariantsFromMarkdown, normalizeInvariantKey } from '../traceability/spec-tags.js';
import type {
  DissectedLivingSpec,
  ParsedInvariantBlock,
  ParsedRequirementBlock
} from './types.js';

const INVARIANT_HEADING_RE = /^###\s+(?:Invariants?|不变量)(?:\s*[:：]\s*(.*)|\s*)$/i;
const INVARIANTS_H2_RE = /^##\s+(?:Invariants?|不变量)\s*$/i;
const ANY_H2_RE = /^##\s+/;

export function normalizeMarkdownEol(markdown: string): string {
  const clean = markdown.startsWith('\uFEFF') ? markdown.slice(1) : markdown;
  return clean.replace(/\r\n/g, '\n');
}

export function computeNormalizedSpecDigest(markdown: string): string {
  return crypto.createHash('sha256').update(normalizeMarkdownEol(markdown), 'utf8').digest('hex');
}

export function normalizeGuardrailKey(rawDirective: string): string {
  return rawDirective.trim().replace(/\s+/g, ' ');
}

export function normalizeFullInvariantBlockKey(rawBlock: string): string {
  const lines = normalizeMarkdownEol(rawBlock)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.join('\n').normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();
}

export function extractGuardrailDirectives(markdown: string, sourceLabel = 'living'): string[] {
  const rules = extractGuardrailRulesFromMarkdown(sourceLabel, markdown);
  const seen = new Set<string>();
  const directives: string[] = [];
  for (const rule of rules) {
    const raw = rule.rawDirective.trim();
    const key = normalizeGuardrailKey(raw);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    directives.push(raw);
  }
  return directives;
}

/**
 * Strips multi-line HTML directive comments (`specrule-forbid`, `specrule-require`, `specrule-contracts`)
 * strictly outside fenced code blocks, preventing torn partial comments or stale contract declarations.
 */
export function stripManagedDirectivesOutsideFences(markdown: string): string {
  const lines = normalizeMarkdownEol(markdown).split('\n');
  const { mask } = computeFencedLineMask(lines);
  const segments: Array<{ fenced: boolean; text: string }> = [];
  let curFenced: boolean | null = null;
  let buf: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const f = Boolean(mask[i]);
    if (curFenced === null) {
      curFenced = f;
    } else if (f !== curFenced) {
      segments.push({ fenced: curFenced, text: buf.join('\n') });
      buf = [];
      curFenced = f;
    }
    buf.push(lines[i] ?? '');
  }
  if (curFenced !== null) {
    segments.push({ fenced: curFenced, text: buf.join('\n') });
  }
  return segments
    .map((seg) =>
      seg.fenced
        ? seg.text
        : seg.text.replace(/<!--\s*specrule-(?:forbid|require|contracts)\s*:[\s\S]*?-->/gi, '')
    )
    .join('\n');
}

function splitTrailingSections(trailing: string): {
  invariantBlocks: string[];
  trailingProse: string;
} {
  if (!trailing.trim()) return { invariantBlocks: [], trailingProse: '' };
  const lines = normalizeMarkdownEol(trailing).split('\n');
  const { mask } = computeFencedLineMask(lines);
  const invariantBlocks: string[] = [];
  const proseLines: string[] = [];

  let i = 0;
  let inInvariantsH2 = false;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (mask[i]) {
      if (!inInvariantsH2) proseLines.push(line);
      i++;
      continue;
    }
    if (ANY_H2_RE.test(line)) {
      if (INVARIANTS_H2_RE.test(line)) {
        inInvariantsH2 = true;
        i++;
        continue;
      }
      inInvariantsH2 = false;
      proseLines.push(line);
      i++;
      continue;
    }
    if (INVARIANT_HEADING_RE.test(line)) {
      const collected: string[] = [line.trimEnd()];
      let j = i + 1;
      while (j < lines.length) {
        if (mask[j]) break;
        const nextLine = lines[j] ?? '';
        if (/^#{1,4}\s+/.test(nextLine)) break;
        collected.push(nextLine.trimEnd());
        j++;
      }
      invariantBlocks.push(collected.join('\n').trimEnd());
      i = j;
      continue;
    }
    if (!inInvariantsH2) {
      proseLines.push(line);
    }
    i++;
  }

  return {
    invariantBlocks,
    trailingProse: proseLines.join('\n').trim()
  };
}

export function dissectLivingSpec(markdown: string, sourceLabel = 'living'): DissectedLivingSpec {
  const normalized = normalizeMarkdownEol(markdown);
  const parsed = parseLivingSpec(normalized);
  const requirements: ParsedRequirementBlock[] = [];
  const seenReqKeys = new Set<string>();
  const duplicateRequirementNames: string[] = [];
  let totalScenarios = 0;

  for (const req of parsed.requirements) {
    const normKey = normalizeRequirementKey(req.name);
    if (seenReqKeys.has(normKey)) {
      duplicateRequirementNames.push(req.name);
    } else {
      seenReqKeys.add(normKey);
    }
    const rawBlock = req.body ? `${req.rawHeading}\n${req.body}` : req.rawHeading;
    totalScenarios += req.scenarios.length;
    requirements.push({
      name: req.name,
      normKey,
      rawHeading: req.rawHeading,
      rawBlock: rawBlock.trimEnd(),
      scenarioCount: req.scenarios.length,
      guardrails: extractGuardrailDirectives(rawBlock, sourceLabel)
    });
  }

  const trailingSplit = splitTrailingSections(parsed.trailing);
  const rawInvBlocks: string[] = [
    ...(parsed.invariants ?? []),
    ...trailingSplit.invariantBlocks
  ];
  const invariants: ParsedInvariantBlock[] = [];
  const seenInvKeys = new Set<string>();
  for (const raw of rawInvBlocks) {
    const trimmed = raw.trimEnd();
    const normKey = normalizeFullInvariantBlockKey(trimmed);
    if (!normKey || seenInvKeys.has(normKey)) continue;
    seenInvKeys.add(normKey);
    const firstLine = trimmed.split('\n')[0]?.trim() ?? trimmed;
    invariants.push({ rawBlock: trimmed, normKey, firstLine });
  }

  const guardrails = extractGuardrailDirectives(normalized, sourceLabel);
  return {
    preamble: parsed.preamble,
    requirementsHeading: parsed.requirementsHeading || '## Requirements',
    requirements,
    duplicateRequirementNames,
    invariants,
    guardrails,
    trailingProse: trailingSplit.trailingProse,
    totalScenarios,
    sourceDigest: computeNormalizedSpecDigest(normalized)
  };
}

export function countLivingSpecMetrics(markdown: string): {
  lineCount: number;
  uniqueInvariants: number;
} {
  const normalized = normalizeMarkdownEol(markdown).replace(/\n$/, '');
  const lineCount = normalized ? normalized.split('\n').length : 0;
  const rawInvs = extractInvariantsFromMarkdown(markdown, { deduplicate: false });
  const seen = new Set<string>();
  for (const inv of rawInvs) {
    const key = normalizeInvariantKey(inv);
    if (key) seen.add(key);
  }
  return { lineCount, uniqueInvariants: seen.size };
}

export function renderSplitLivingSpec(options: {
  capability: string;
  requirementsHeading: string;
  requirementBlocks: string[];
  invariantBlocks: string[];
  guardrails: string[];
  existingPreamble?: string;
  trailingProse?: string;
}): string {
  const heading = `# Specification: ${options.capability}`;
  const inlineScanBody = [...options.requirementBlocks, ...options.invariantBlocks].join('\n\n');
  const existingInlineGuardrails = new Set(
    extractGuardrailDirectives(inlineScanBody, options.capability).map(normalizeGuardrailKey)
  );

  // Strip top H1 title and multi-line specrule-forbid/require/contracts comments safely outside fences
  let cleanPreamble = '';
  if (options.existingPreamble) {
    const stripped = stripManagedDirectivesOutsideFences(options.existingPreamble);
    const kept: string[] = [];
    for (const line of stripped.split('\n')) {
      if (/^#\s+/.test(line.trim())) continue;
      kept.push(line.trimEnd());
    }
    cleanPreamble = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  const topGuardrails: string[] = [];
  const seenTop = new Set<string>();
  for (const g of options.guardrails) {
    const key = normalizeGuardrailKey(g);
    if (!key || existingInlineGuardrails.has(key) || seenTop.has(key)) continue;
    seenTop.add(key);
    topGuardrails.push(key);
  }

  const sections: string[] = [heading];
  if (cleanPreamble) {
    sections.push(cleanPreamble);
  }
  if (topGuardrails.length > 0) {
    sections.push(topGuardrails.join('\n'));
  }

  const bodyParts: string[] = [options.requirementsHeading || '## Requirements'];
  if (options.requirementBlocks.length > 0) {
    bodyParts.push(options.requirementBlocks.map((b) => b.trimEnd()).join('\n\n'));
  }
  if (options.invariantBlocks.length > 0) {
    bodyParts.push(options.invariantBlocks.map((b) => b.trimEnd()).join('\n\n'));
  }
  sections.push(bodyParts.join('\n\n'));

  if (options.trailingProse && options.trailingProse.trim()) {
    const cleanTrailing = stripManagedDirectivesOutsideFences(options.trailingProse)
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (cleanTrailing) {
      sections.push(cleanTrailing);
    }
  }

  return `${sections.join('\n\n').trimEnd()}\n`;
}
