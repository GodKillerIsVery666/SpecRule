import fs from 'node:fs';
import path from 'node:path';
import type { ResolvedLanguage } from '../types.js';
import { computeFencedLineMask } from './markdown-fence.js';
import { getLocalRulesPath, getProjectDocPath, LOCAL_RULES_FILE } from './paths.js';
import { assertSafeProjectPath } from './safe-path.js';

export { LOCAL_RULES_FILE };

export interface WorkingAgreementItem {
  source: 'local' | 'project';
  text: string;
}

const MAX_DOC_BYTES = 32 * 1024;
const DEFAULT_MAX_ITEMS = 8;
const DEFAULT_MAX_ITEM_CHARS = 140;

const ANSI_AND_CTRL_RE =
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[ -/]*[@-~]|\x9b[0-9;?]*[ -/]*[@-~]|[\x00-\x1f\x7f-\x9f]/g;

const AGREEMENT_H2_RE =
  /^##\s+(?:Working\s+Agreements?|Hard\s+Constraints?|Engineering\s+Conventions?(?:\s*&\s*Guardrails?)?|Conventions?|Agreements?|用户硬约定|工作约定|协作约定|工程约定与硬约束|工程约束与编码规范|工程约定|硬约束)\s*$/i;
const ANY_H2_RE = /^##\s+/;
const BULLET_LINE_RE = /^\s*(?:[-*+]|\d+[.)])\s+(.+?)\s*$/;

function sanitizeAgreementText(raw: string, maxChars: number): string {
  const clean = raw
    .replace(ANSI_AND_CTRL_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  return clean.length > maxChars ? `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…` : clean;
}

function readSafeRepoDoc(projectRoot: string, absPath: string): string | null {
  try {
    assertSafeProjectPath(projectRoot, absPath);
    const lst = fs.lstatSync(absPath);
    if (lst.isSymbolicLink() || !lst.isFile()) return null;
    const fd = fs.openSync(absPath, 'r');
    try {
      const size = Math.min(lst.size, MAX_DOC_BYTES);
      const buf = Buffer.alloc(size);
      const bytesRead = fs.readSync(fd, buf, 0, size, 0);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function stripFencedAndCommentsLines(markdown: string): string[] {
  const rawLines = markdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  const { mask } = computeFencedLineMask(rawLines);
  const out: string[] = [];
  let inComment = false;
  for (let i = 0; i < rawLines.length; i++) {
    if (mask[i]) {
      out.push('');
      continue;
    }
    let line = rawLines[i] ?? '';
    while (true) {
      if (inComment) {
        const end = line.indexOf('-->');
        if (end === -1) {
          line = '';
          break;
        }
        line = line.slice(end + 3);
        inComment = false;
        continue;
      }
      const start = line.indexOf('<!--');
      if (start === -1) break;
      const end = line.indexOf('-->', start + 4);
      if (end === -1) {
        line = line.slice(0, start);
        inComment = true;
        break;
      }
      line = line.slice(0, start) + line.slice(end + 3);
    }
    out.push(line);
  }
  return out;
}

function extractBulletsFromMarkdown(markdown: string, allowTopLevelFallback: boolean): string[] {
  const lines = stripFencedAndCommentsLines(markdown);
  const scoped: string[] = [];
  const allBullets: string[] = [];
  let inAgreementSection = false;
  let sawAgreementHeading = false;

  for (const line of lines) {
    if (AGREEMENT_H2_RE.test(line)) {
      inAgreementSection = true;
      sawAgreementHeading = true;
      continue;
    }
    if (ANY_H2_RE.test(line)) {
      inAgreementSection = false;
      continue;
    }
    const m = line.match(BULLET_LINE_RE);
    if (!m) continue;
    const body = (m[1] ?? '').trim();
    if (!body) continue;
    allBullets.push(body);
    if (inAgreementSection) scoped.push(body);
  }

  if (sawAgreementHeading) return scoped;
  return allowTopLevelFallback ? allBullets : [];
}

/**
 * Safely collects bounded, sanitized Working Agreements from personal `specrule/local-rules.md`
 * (highest priority, git-ignored) and team `specrule/project.md` (strictly under recognized
 * Working Agreements / Hard Constraints sections) so user discipline survives context compaction.
 */
export function collectWorkingAgreements(
  projectRoot: string,
  options: { maxItems?: number; maxItemChars?: number } = {}
): WorkingAgreementItem[] {
  const maxItems = Math.max(1, options.maxItems ?? DEFAULT_MAX_ITEMS);
  const maxItemChars = Math.max(20, options.maxItemChars ?? DEFAULT_MAX_ITEM_CHARS);
  const results: WorkingAgreementItem[] = [];
  const seen = new Set<string>();

  const pushItems = (source: 'local' | 'project', rawItems: string[]) => {
    for (const raw of rawItems) {
      const text = sanitizeAgreementText(raw, maxItemChars);
      if (!text) continue;
      const key = text.normalize('NFKC').toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({ source, text });
      if (results.length >= maxItems) return;
    }
  };

  const localMd = readSafeRepoDoc(projectRoot, getLocalRulesPath(projectRoot));
  if (localMd !== null) {
    pushItems('local', extractBulletsFromMarkdown(localMd, true));
  }
  if (results.length < maxItems) {
    const projectMd = readSafeRepoDoc(projectRoot, getProjectDocPath(projectRoot));
    if (projectMd !== null) {
      pushItems('project', extractBulletsFromMarkdown(projectMd, false));
    }
  }

  return results;
}

export function renderWorkingAgreementsBanner(
  projectRoot: string,
  lang: ResolvedLanguage = 'en',
  maxItems = 6
): string[] {
  const items = collectWorkingAgreements(projectRoot, { maxItems });
  if (items.length === 0) return [];
  const header =
    lang === 'zh-CN'
      ? `[工作约定（跨压缩必守）] 生效 ${items.length} 条硬约定（local-rules.md / project.md）：`
      : `[Working Agreements (MUST Follow)] ${items.length} active rule(s) (local-rules.md / project.md):`;
  return [header, ...items.map((it) => `  - [${it.source}] ${it.text}`)];
}
