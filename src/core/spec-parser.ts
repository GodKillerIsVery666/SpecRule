import type {
  DeltaRename,
  DeltaRenameError,
  DeltaSectionType,
  ParsedDeltaSpec,
  ParsedLivingSpec,
  SpecRequirement,
  SpecScenario
} from '../types.js';
import { computeFencedLineMask } from './markdown-fence.js';
export {
  hasRealEvidence,
  hasTwoStageReviewMarkers,
  parseEvidenceStatus,
  parseTasks,
  type ParsedEvidenceResult,
  type ParseEvidenceOptions
} from './spec-evidence-parser.js';

const LIVING_REQUIREMENTS_HEADING = /^##\s+(?:Requirements|需求规范|需求)\s*$/i;
const REQUIREMENT_HEADING = /^###\s+(?:Requirement|需求)\s*[:：]\s*(.+?)\s*$/i;
const INVARIANT_HEADING = /^###\s+(?:Invariants?|不变量)(?:\s*[:：]\s*(.*)|\s*)$/i;
const SCENARIO_HEADING =
  /^####\s+(?:Scenario|场景)\s*(?:(\[[A-Za-z][A-Za-z0-9_-]*\])\s*)?[:：]\s*(.+?)\s*$/i;
const ANY_H3_HEADING = /^###\s+/;
const DELTA_SECTION_HEADING =
  /^##\s+(ADDED|MODIFIED|REMOVED|RENAMED)\s+(?:Requirements|需求)\s*$/i;
const DELTA_INVARIANTS_HEADING = /^##\s+(?:Invariants?|不变量)\s*$/i;
const ANY_H2_HEADING = /^##\s+(.+?)\s*$/;
const RENAME_FROM = /^\s*(?:[-*+]\s+)?(?:\*\*)?FROM(?:\*\*)?\s*[:：](?:\*\*)?\s*(.*)$/i;
const RENAME_TO = /^\s*(?:[-*+]\s+)?(?:\*\*)?TO(?:\*\*)?\s*[:：](?:\*\*)?\s*(.*)$/i;

function stripUtf8Bom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

export function normalizeRequirementKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function parseScenarios(body: string, startLine: number): SpecScenario[] {
  const lines = body.split(/\r?\n/);
  const { mask } = computeFencedLineMask(lines);
  const scenarios: SpecScenario[] = [];
  let current: { name: string; lines: string[]; line: number } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (mask[i]) {
      if (current) current.lines.push(line);
      continue;
    }
    const match = line.match(SCENARIO_HEADING);
    if (match) {
      if (current) {
        scenarios.push({
          name: current.name,
          body: current.lines.join('\n').trim(),
          line: current.line
        });
      }
      const idTag = match[1]?.trim();
      const title = (match[2] ?? '').trim();
      current = {
        name: idTag ? `${idTag} ${title}` : title,
        lines: [],
        line: startLine + i
      };
    } else if (ANY_H3_HEADING.test(line)) {
      if (current) {
        scenarios.push({
          name: current.name,
          body: current.lines.join('\n').trim(),
          line: current.line
        });
        current = null;
      }
    } else if (current) {
      current.lines.push(line);
    }
  }

  if (current) {
    scenarios.push({
      name: current.name,
      body: current.lines.join('\n').trim(),
      line: current.line
    });
  }

  return scenarios;
}

function consumeInvariantBlock(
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

function extractRequirementsAndInvariants(
  block: string,
  baseLine: number
): { requirements: SpecRequirement[]; invariants: string[] } {
  const lines = stripUtf8Bom(block).split(/\r?\n/);
  const { mask } = computeFencedLineMask(lines);
  const requirements: SpecRequirement[] = [];
  const invariants: string[] = [];
  let inHtmlComment = false;
  let current: {
    name: string;
    rawHeading: string;
    lines: string[];
    line: number;
  } | null = null;

  const flush = () => {
    if (!current) return;
    const leadingBlankLines = (() => {
      let lead = 0;
      while (lead < current.lines.length && !(current.lines[lead] ?? '').trim()) {
        lead++;
      }
      return lead;
    })();
    const body = current.lines.join('\n').trim();
    requirements.push({
      name: current.name,
      rawHeading: current.rawHeading,
      body,
      scenarios: parseScenarios(body, current.line + 1 + leadingBlankLines),
      line: current.line
    });
    current = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (mask[i]) {
      if (current) current.lines.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (inHtmlComment) {
      if (current) current.lines.push(line);
      if (trimmed.includes('-->')) inHtmlComment = false;
      continue;
    }
    if (trimmed.startsWith('<!--')) {
      if (current) current.lines.push(line);
      if (!trimmed.includes('-->')) inHtmlComment = true;
      continue;
    }
    if (INVARIANT_HEADING.test(line)) {
      flush();
      const { block: invBlock, endIdx } = consumeInvariantBlock(lines, mask, i);
      if (invBlock) invariants.push(invBlock);
      i = endIdx;
      continue;
    }
    const match = line.match(REQUIREMENT_HEADING);
    if (match) {
      flush();
      current = {
        name: (match[1] ?? '').trim(),
        rawHeading: line.trim(),
        lines: [],
        line: baseLine + i
      };
    } else if (current) {
      current.lines.push(line);
    }
  }

  flush();
  return { requirements, invariants };
}

export function parseRequirementsBlock(block: string, baseLine: number): SpecRequirement[] {
  return extractRequirementsAndInvariants(block, baseLine).requirements;
}

export function parseLivingSpec(markdown: string): ParsedLivingSpec {
  const cleanMarkdown = stripUtf8Bom(markdown);
  const lines = cleanMarkdown.split(/\r?\n/);
  const { mask } = computeFencedLineMask(lines);
  let reqStart = -1;
  let reqEnd = lines.length;
  let requirementsHeading = '## Requirements';

  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const line = lines[i] ?? '';
    if (reqStart === -1) {
      if (LIVING_REQUIREMENTS_HEADING.test(line)) {
        reqStart = i;
        requirementsHeading = line.trim();
      }
    } else if (ANY_H2_HEADING.test(line)) {
      reqEnd = i;
      break;
    }
  }

  if (reqStart === -1) {
    return {
      preamble: cleanMarkdown.trim(),
      requirementsHeading,
      requirements: [],
      trailing: ''
    };
  }

  const preamble = lines.slice(0, reqStart).join('\n').trim();
  const reqBody = lines.slice(reqStart + 1, reqEnd).join('\n');
  const trailing = lines.slice(reqEnd).join('\n').trim();
  const { requirements, invariants } = extractRequirementsAndInvariants(reqBody, reqStart + 2);

  return {
    preamble,
    requirementsHeading,
    requirements,
    ...(invariants.length > 0 ? { invariants } : {}),
    trailing
  };
}

function parseInvariantsSection(sectionLines: string[]): string[] {
  const { mask } = computeFencedLineMask(sectionLines);
  const invariants: string[] = [];
  let inHtmlComment = false;
  for (let i = 0; i < sectionLines.length; i++) {
    if (mask[i]) continue;
    const line = sectionLines[i] ?? '';
    const trimmed = line.trim();
    if (inHtmlComment) {
      if (trimmed.includes('-->')) inHtmlComment = false;
      continue;
    }
    if (trimmed.startsWith('<!--')) {
      if (!trimmed.includes('-->')) inHtmlComment = true;
      continue;
    }
    if (INVARIANT_HEADING.test(line)) {
      const { block, endIdx } = consumeInvariantBlock(sectionLines, mask, i);
      if (block) invariants.push(block);
      i = endIdx;
      continue;
    }
    const bulletMatch = line.match(/^\s*[-*+]\s+(.+?)\s*$/);
    if (bulletMatch && bulletMatch[1] && !bulletMatch[1].startsWith('<!--')) {
      invariants.push(`### Invariant: ${bulletMatch[1].trim()}`);
    }
  }
  return invariants;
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

export function parseDeltaSpec(markdown: string): ParsedDeltaSpec {
  const lines = stripUtf8Bom(markdown).split(/\r?\n/);
  const { mask } = computeFencedLineMask(lines);
  const result: ParsedDeltaSpec = {
    added: [],
    modified: [],
    removed: [],
    renamed: [],
    unknownSections: []
  };
  const collectedInvariants: string[] = [];
  const collectedRenameErrors: DeltaRenameError[] = [];

  interface RawSection {
    type: DeltaSectionType | 'UNKNOWN';
    heading: string;
    startLine: number;
    lines: string[];
  }

  const sections: RawSection[] = [];
  let current: RawSection | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (mask[i]) {
      if (current) current.lines.push(line);
      continue;
    }
    const deltaMatch = line.match(DELTA_SECTION_HEADING);
    if (deltaMatch) {
      if (current) sections.push(current);
      const sectionType = (deltaMatch[1] ?? '').toUpperCase() as DeltaSectionType;
      current = {
        type: sectionType,
        heading: line.trim(),
        startLine: i + 2,
        lines: []
      };
      continue;
    }

    if (DELTA_INVARIANTS_HEADING.test(line)) {
      if (current) sections.push(current);
      current = {
        type: 'INVARIANTS',
        heading: line.trim(),
        startLine: i + 2,
        lines: []
      };
      continue;
    }

    const h2Match = line.match(ANY_H2_HEADING);
    if (h2Match) {
      if (current) sections.push(current);
      current = {
        type: 'UNKNOWN',
        heading: (h2Match[1] ?? '').trim(),
        startLine: i + 2,
        lines: []
      };
      continue;
    }

    if (current) {
      current.lines.push(line);
    } else if (INVARIANT_HEADING.test(line)) {
      const { block, endIdx } = consumeInvariantBlock(lines, mask, i);
      if (block) collectedInvariants.push(block);
      i = endIdx;
    }
  }

  if (current) sections.push(current);

  for (const section of sections) {
    const body = section.lines.join('\n');
    if (section.type === 'ADDED') {
      const extracted = extractRequirementsAndInvariants(body, section.startLine);
      result.added.push(...extracted.requirements);
      collectedInvariants.push(...extracted.invariants);
    } else if (section.type === 'MODIFIED') {
      const extracted = extractRequirementsAndInvariants(body, section.startLine);
      result.modified.push(...extracted.requirements);
      collectedInvariants.push(...extracted.invariants);
    } else if (section.type === 'REMOVED') {
      const extracted = extractRequirementsAndInvariants(body, section.startLine);
      result.removed.push(...extracted.requirements);
      collectedInvariants.push(...extracted.invariants);
    } else if (section.type === 'RENAMED') {
      const renameParsed = parseRenamePairsDetailed(section.lines, section.startLine);
      result.renamed.push(...renameParsed.pairs);
      collectedInvariants.push(...renameParsed.invariants);
      collectedRenameErrors.push(...renameParsed.errors);
    } else if (section.type === 'INVARIANTS') {
      collectedInvariants.push(...parseInvariantsSection(section.lines));
    } else {
      result.unknownSections.push(section.heading);
    }
  }

  if (collectedInvariants.length > 0) {
    result.invariants = collectedInvariants;
  }
  if (collectedRenameErrors.length > 0) {
    result.renameErrors = collectedRenameErrors;
  }

  return result;
}

function parseRenamePairsDetailed(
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

export function renderRequirement(req: SpecRequirement): string {
  const heading = req.rawHeading || `### Requirement: ${req.name}`;
  return req.body ? `${heading}\n${req.body}` : heading;
}

export function renderLivingSpec(spec: ParsedLivingSpec): string {
  const parts: string[] = [];
  if (spec.preamble) {
    parts.push(spec.preamble.trim());
  }

  const reqBlocks = spec.requirements.map(renderRequirement);
  const invBlocks = (spec.invariants ?? []).map((b) => b.trim()).filter(Boolean);
  const bodyBlocks = [...reqBlocks, ...invBlocks];
  const reqSection =
    bodyBlocks.length > 0
      ? `${spec.requirementsHeading}\n\n${bodyBlocks.join('\n\n')}`
      : `${spec.requirementsHeading}\n`;
  parts.push(reqSection.trim());

  if (spec.trailing) {
    parts.push(spec.trailing.trim());
  }

  return `${parts.join('\n\n')}\n`;
}
