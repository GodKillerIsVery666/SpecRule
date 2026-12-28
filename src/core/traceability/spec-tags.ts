import fs from 'node:fs';
import path from 'node:path';
import { computeFencedLineMask, stripHtmlCommentsOutsideCode } from '../markdown-fence.js';
import { getChangeDir, toPosixPath } from '../paths.js';
import { parseDeltaSpec, parseLivingSpec } from '../spec-parser.js';
import { listDeltaSpecCapabilities } from '../validator.js';
import type { ParsedScenarioTag } from './types.js';

const NEGATIVE_BOUNDARY_REGEX =
  /\b(?:error|invalid|reject|rejects|throw|throws|fail|fails|failure|empty|null|undefined|negative|overflow|underflow|unclosed|malformed|illegal|forbidden|unauthorized|conflict|duplicate|timeout|crash|race|concurrent|exceed|exceeds|missing|boundary|edge|zero|nan|infinity|idor|leak|redact|tamper|deny|denied|block|blocked|rollback|corrupt)\b|(?:非法|无效|错误|异常|拒绝|抛出|失败|空串|空值|负数|越界|边界|未闭合|并发|冲突|重复|越权|崩溃|脱敏|超额|回滚|伪造|拦截|阻断|畸形)/i;

const EXPLICIT_SCENARIO_ID_REGEX = /\[([A-Za-z][A-Za-z0-9_-]{0,15})(?::[a-z]+)?\]/;


export function extractScenarioIdFromHeading(name: string): string | null {
  const m = name.match(EXPLICIT_SCENARIO_ID_REGEX);
  return m ? m[1]!.toUpperCase() : null;
}

export function extractScenarioIdsFromMarkdown(markdown: string): string[] {
  const ids = new Set<string>();
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const { mask } = computeFencedLineMask(lines);
  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const line = lines[i]!;
    if (!/^####\s+(?:Scenario\b|场景(?=\s|\[|:|：|$))/i.test(line)) continue;
    const id = extractScenarioIdFromHeading(line);
    if (id) ids.add(id);
  }
  return Array.from(ids);
}

export function isNegativeOrBoundaryScenario(name: string, body: string): boolean {
  if (/\[[A-Za-z][A-Za-z0-9_-]{0,15}:(?:edge|error|negative|security|boundary)\]/i.test(name)) {
    return true;
  }
  return NEGATIVE_BOUNDARY_REGEX.test(`${name}\n${body}`);
}

/**
 * Canonical NFKC + whitespace-collapsed key for order-preserving Invariant deduplication.
 */
export function normalizeInvariantKey(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Extracts explicit `### Invariant:` / `### 不变量:` entries AND top-level bullet items directly
 * under `## Invariants` / `## 不变量` sections from any SpecRule spec markdown
 * (ignoring fenced code blocks & HTML placeholder comments and deduplicating via NFKC).
 */
export function extractInvariantsFromMarkdown(
  markdown: string,
  options: { deduplicate?: boolean } = {}
): string[] {
  const deduplicate = options.deduplicate !== false;
  // Mask fenced code blocks & strip closed HTML comments strictly outside code spans
  const withoutComments = stripHtmlCommentsOutsideCode(markdown);
  const lines = withoutComments.replace(/\r\n/g, '\n').split('\n');
  const { mask } = computeFencedLineMask(lines);
  const invariants: string[] = [];
  const seen = new Set<string>();
  const pushInvariant = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!deduplicate) {
      invariants.push(trimmed);
      return;
    }
    const key = normalizeInvariantKey(trimmed);
    if (!seen.has(key)) {
      seen.add(key);
      invariants.push(trimmed);
    }
  };

  let inInvariantsSection = false;
  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const rawLine = lines[i]!;
    if (/^##\s+(?:Invariants?|不变量)\s*$/i.test(rawLine.trim())) {
      inInvariantsSection = true;
      continue;
    }
    if (/^#{1,2}\s+/.test(rawLine)) {
      inInvariantsSection = false;
      continue;
    }
    const m = rawLine.match(/^###\s+(?:Invariant|不变量)\s*[:：]?\s*(.*)$/i);
    if (m) {
      inInvariantsSection = false;
      const inlineTitle = m[1]!.trim();
      // Collect first non-empty body line if present
      let detail = '';
      for (let j = i + 1; j < lines.length; j++) {
        if (mask[j]) continue;
        const next = lines[j]!.trim();
        if (/^#{1,4}\s+/.test(next)) break;
        if (next) {
          detail = next.replace(/^[-*]\s+/, '');
          break;
        }
      }
      const combined =
        inlineTitle && detail && !detail.includes(inlineTitle)
          ? `${inlineTitle}: ${detail}`
          : inlineTitle || detail;
      pushInvariant(combined);
      continue;
    }
    if (/^#{3,4}\s+/.test(rawLine)) {
      inInvariantsSection = false;
      continue;
    }
    if (inInvariantsSection) {
      const bm = rawLine.match(/^[-*+]\s+(.+)$/);
      if (bm?.[1]) {
        pushInvariant(bm[1]);
      }
    }
  }
  return invariants;
}

/**
 * Parses scenarios across a change's delta specs (full mode) or micro `spec.md` (quick mode).
 */
export function collectChangeScenarios(
  projectRoot: string,
  changeId: string
): ParsedScenarioTag[] {
  const changeDir = getChangeDir(projectRoot, changeId);
  const scenarios: ParsedScenarioTag[] = [];

  // 1. Full-mode delta specs under specs/<cap>/spec.md
  for (const cap of listDeltaSpecCapabilities(changeDir)) {
    const specPath = path.join(changeDir, 'specs', cap, 'spec.md');
    const rel = toPosixPath(path.relative(projectRoot, specPath));
    const parsed = parseDeltaSpec(fs.readFileSync(specPath, 'utf8'));
    for (const req of [...parsed.added, ...parsed.modified]) {
      for (const sc of req.scenarios) {
        scenarios.push({
          id: extractScenarioIdFromHeading(sc.name),
          capability: cap,
          requirement: req.name,
          name: sc.name,
          isNegativeOrBoundary: isNegativeOrBoundaryScenario(sc.name, sc.body),
          file: rel,
          line: sc.line
        });
      }
    }
  }

  // 2. Quick-mode micro spec.md directly in changeDir
  const microSpecPath = path.join(changeDir, 'spec.md');
  if (scenarios.length === 0 && fs.existsSync(microSpecPath)) {
    const rel = toPosixPath(path.relative(projectRoot, microSpecPath));
    const lines = fs.readFileSync(microSpecPath, 'utf8').replace(/\r\n/g, '\n').split('\n');
    const { mask } = computeFencedLineMask(lines);
    for (let i = 0; i < lines.length; i++) {
      if (mask[i]) continue;
      const m = lines[i]!.match(/^####\s+(?:Scenario\b|场景(?=\s|\[|:|：|$))\s*[:：]?\s*(.+)$/i);
      if (!m) continue;
      const name = m[1]!.trim();
      const bodyLines: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        if (!mask[j] && /^#{1,4}\s+/.test(lines[j]!)) break;
        bodyLines.push(lines[j]!);
      }
      const body = bodyLines.join('\n');
      scenarios.push({
        id: extractScenarioIdFromHeading(name),
        capability: changeId,
        requirement: 'Quick Micro-Spec',
        name,
        isNegativeOrBoundary: isNegativeOrBoundaryScenario(name, body),
        file: rel,
        line: i + 1
      });
    }
  }

  return scenarios;
}
