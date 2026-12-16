import type {
  DeltaRename,
  DeltaSectionType,
  ParsedDeltaSpec,
  ParsedLivingSpec,
  SpecRequirement,
  SpecScenario,
  TaskItem,
  TaskSummary
} from '../types.js';

const LIVING_REQUIREMENTS_HEADING = /^##\s+(?:Requirements|需求规范|需求)\s*$/i;
const REQUIREMENT_HEADING = /^###\s+(?:Requirement|需求)\s*[:：]\s*(.+?)\s*$/i;
const SCENARIO_HEADING = /^####\s+(?:Scenario|场景)\s*[:：]\s*(.+?)\s*$/i;
const DELTA_SECTION_HEADING =
  /^##\s+(ADDED|MODIFIED|REMOVED|RENAMED)\s+(?:Requirements|需求)\s*$/i;
const ANY_H2_HEADING = /^##\s+(.+?)\s*$/;
const RENAME_FROM = /^-\s*FROM\s*[:：]\s*`?(?:###\s+(?:Requirement|需求)\s*[:：]\s*)?(.+?)`?\s*$/i;
const RENAME_TO = /^-\s*TO\s*[:：]\s*`?(?:###\s+(?:Requirement|需求)\s*[:：]\s*)?(.+?)`?\s*$/i;
const TASK_CHECKBOX = /^\s*[-*]\s+\[([ xX])\]\s+(.+?)\s*$/;

export function normalizeRequirementKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function parseScenarios(body: string, startLine: number): SpecScenario[] {
  const lines = body.split(/\r?\n/);
  const scenarios: SpecScenario[] = [];
  let current: { name: string; lines: string[]; line: number } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const match = line.match(SCENARIO_HEADING);
    if (match) {
      if (current) {
        scenarios.push({
          name: current.name,
          body: current.lines.join('\n').trim(),
          line: current.line
        });
      }
      current = {
        name: (match[1] ?? '').trim(),
        lines: [],
        line: startLine + i
      };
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

export function parseRequirementsBlock(block: string, baseLine: number): SpecRequirement[] {
  const lines = block.split(/\r?\n/);
  const requirements: SpecRequirement[] = [];
  let current: {
    name: string;
    rawHeading: string;
    lines: string[];
    line: number;
  } | null = null;

  const flush = () => {
    if (!current) return;
    const body = current.lines.join('\n').trim();
    requirements.push({
      name: current.name,
      rawHeading: current.rawHeading,
      body,
      scenarios: parseScenarios(body, current.line + 1),
      line: current.line
    });
    current = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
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
  return requirements;
}

export function parseLivingSpec(markdown: string): ParsedLivingSpec {
  const lines = markdown.split(/\r?\n/);
  let reqStart = -1;
  let reqEnd = lines.length;
  let requirementsHeading = '## Requirements';

  for (let i = 0; i < lines.length; i++) {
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
      preamble: markdown.trim(),
      requirementsHeading,
      requirements: [],
      trailing: ''
    };
  }

  const preamble = lines.slice(0, reqStart).join('\n').trim();
  const reqBody = lines.slice(reqStart + 1, reqEnd).join('\n');
  const trailing = lines.slice(reqEnd).join('\n').trim();
  const requirements = parseRequirementsBlock(reqBody, reqStart + 2);

  return {
    preamble,
    requirementsHeading,
    requirements,
    trailing
  };
}

export function parseDeltaSpec(markdown: string): ParsedDeltaSpec {
  const lines = markdown.split(/\r?\n/);
  const result: ParsedDeltaSpec = {
    added: [],
    modified: [],
    removed: [],
    renamed: [],
    unknownSections: []
  };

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
    }
  }

  if (current) sections.push(current);

  for (const section of sections) {
    const body = section.lines.join('\n');
    if (section.type === 'ADDED') {
      result.added.push(...parseRequirementsBlock(body, section.startLine));
    } else if (section.type === 'MODIFIED') {
      result.modified.push(...parseRequirementsBlock(body, section.startLine));
    } else if (section.type === 'REMOVED') {
      result.removed.push(...parseRequirementsBlock(body, section.startLine));
    } else if (section.type === 'RENAMED') {
      result.renamed.push(...parseRenamePairs(section.lines, section.startLine));
    } else {
      result.unknownSections.push(section.heading);
    }
  }

  return result;
}

function parseRenamePairs(lines: string[], startLine: number): DeltaRename[] {
  const pairs: DeltaRename[] = [];
  let pendingFrom: { value: string; line: number } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim();
    const fromMatch = line.match(RENAME_FROM);
    if (fromMatch) {
      pendingFrom = { value: (fromMatch[1] ?? '').trim(), line: startLine + i };
      continue;
    }
    const toMatch = line.match(RENAME_TO);
    if (toMatch && pendingFrom) {
      pairs.push({
        from: pendingFrom.value,
        to: (toMatch[1] ?? '').trim(),
        line: pendingFrom.line
      });
      pendingFrom = null;
    }
  }

  return pairs;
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
  const reqSection =
    reqBlocks.length > 0
      ? `${spec.requirementsHeading}\n\n${reqBlocks.join('\n\n')}`
      : `${spec.requirementsHeading}\n`;
  parts.push(reqSection.trim());

  if (spec.trailing) {
    parts.push(spec.trailing.trim());
  }

  return `${parts.join('\n\n')}\n`;
}

export function parseTasks(markdown: string): TaskSummary {
  const lines = markdown.split(/\r?\n/);
  const items: TaskItem[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const match = line.match(TASK_CHECKBOX);
    if (match) {
      const done = (match[1] ?? '').toLowerCase() === 'x';
      items.push({
        text: (match[2] ?? '').trim(),
        done,
        line: i + 1
      });
    }
  }

  const completed = items.filter((item) => item.done).length;
  return {
    total: items.length,
    completed,
    pending: items.length - completed,
    items
  };
}

export function hasRealEvidence(markdown: string): boolean {
  const withoutComments = markdown.replace(/<!--[\s\S]*?-->/g, '');
  const hasCommandEvidence = /```[\s\S]+?```/.test(withoutComments);
  if (hasCommandEvidence) return true;

  const contentLines = withoutComments
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        l &&
        !l.startsWith('#') &&
        !l.startsWith('|') &&
        !l.startsWith('>') &&
        !/^-\s*(\*\*Change ID\*\*|\*\*变更 ID\*\*|Status:\s*Pending|状态[：:]\s*待审查|Checklist[：:]|检查项[：:])/i.test(
          l
        )
    );

  const body = contentLines.join('\n');
  const hasPassMarker = /\b(PASS|PASSED|VERIFIED|OK)\b|通过|已验证/i.test(body);
  return hasPassMarker && contentLines.length >= 1;
}
