import type { EvidenceStatus, TaskItem, TaskSummary } from '../types.js';
import { computeBlockCodeLineMask, computeFencedLineMask } from './markdown-fence.js';

const TASK_CHECKBOX = /^\s*[-*]\s+\[([ xX])\]\s+(.+?)\s*$/;

export function parseTasks(markdown: string): TaskSummary {
  const lines = markdown.split(/\r?\n/);
  const { mask } = computeFencedLineMask(lines);
  const items: TaskItem[] = [];

  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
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

export interface ParsedEvidenceResult {
  status: EvidenceStatus;
  recordedFingerprint: string | null;
}

export interface ParseEvidenceOptions {
  /** When true, manual logs without a trusted verification fingerprint return 'unverified' instead of 'valid'. */
  strictFingerprint?: boolean;
  /** Authoritative fingerprint written by `specrule verify` into `.specrule.yaml`. */
  metaVerifiedFingerprint?: string | null;
}

function buildUnmaskedEvidenceLines(markdown: string): string[] {
  const rawLines = markdown.replace(/\r\n/g, '\n').split('\n');
  const codeMask = computeBlockCodeLineMask(rawLines);
  const lines: string[] = [];
  let inComment = false;
  for (let i = 0; i < rawLines.length; i++) {
    if (codeMask[i]) {
      lines.push('');
      continue;
    }
    let line = rawLines[i] ?? '';
    while (true) {
      if (inComment) {
        const endIdx = line.indexOf('-->');
        if (endIdx === -1) {
          line = '';
          break;
        }
        line = line.slice(endIdx + 3);
        inComment = false;
        continue;
      }
      const startIdx = line.indexOf('<!--');
      if (startIdx === -1) break;
      const endIdx = line.indexOf('-->', startIdx + 4);
      if (endIdx === -1) {
        line = line.slice(0, startIdx);
        inComment = true;
        break;
      }
      line = line.slice(0, startIdx) + line.slice(endIdx + 3);
    }
    lines.push(line);
  }
  return lines;
}

export function parseEvidenceStatus(
  markdown: string,
  currentFingerprint?: string | null,
  options: ParseEvidenceOptions = {}
): ParsedEvidenceResult {
  const cleanLines = buildUnmaskedEvidenceLines(markdown);
  const metaFp = options.metaVerifiedFingerprint?.trim() || null;

  const runHeaderIndices: number[] = [];
  for (let i = 0; i < cleanLines.length; i++) {
    if (/^###\s+Verification Run\b/.test(cleanLines[i]!)) {
      runHeaderIndices.push(i);
    }
  }
  if (runHeaderIndices.length > 0) {
    const lastIdx = runHeaderIndices[runHeaderIndices.length - 1]!;
    let endIdx = cleanLines.length;
    for (let i = lastIdx + 1; i < cleanLines.length; i++) {
      if (/^#{1,3}\s+/.test(cleanLines[i]!)) {
        endIdx = i;
        break;
      }
    }
    const latestRun = cleanLines.slice(lastIdx, endIdx).join('\n');

    const fpMatch = latestRun.match(
      /^-\s*(?:Workspace|Git) Fingerprint:\s*`?([a-zA-Z0-9._-]+)`?/m
    );
    const mdFp = fpMatch?.[1] ?? null;
    const recordedFingerprint = options.strictFingerprint ? metaFp : (metaFp ?? mdFp);

    const specValMatch = latestRun.match(/^-\s*Spec Validation:\s*(PASS|FAIL)\b/m);
    if (specValMatch && specValMatch[1] === 'FAIL') {
      return { status: 'failed', recordedFingerprint };
    }

    const cmdMatches = Array.from(
      latestRun.matchAll(/^-\s*\*\*[^*]+\*\*\s*\(`[^`]+`\):\s*\*\*(PASS|FAIL)\*\*/gm)
    );
    if (cmdMatches.length === 0) {
      return { status: 'missing', recordedFingerprint };
    }
    if (cmdMatches.some((m) => m[1] === 'FAIL')) {
      return { status: 'failed', recordedFingerprint };
    }

    if (options.strictFingerprint && !metaFp) {
      return { status: 'unverified', recordedFingerprint: null };
    }

    if (currentFingerprint) {
      if (!recordedFingerprint) {
        return { status: 'stale', recordedFingerprint: null };
      }
      if (currentFingerprint !== recordedFingerprint) {
        return { status: 'stale', recordedFingerprint };
      }
      if (metaFp && mdFp && metaFp !== mdFp) {
        return { status: 'stale', recordedFingerprint: mdFp };
      }
    }

    return { status: 'valid', recordedFingerprint };
  }

  const withoutComments = markdown.replace(/<!--[\s\S]*?-->/g, '');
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
  if (!body) {
    return { status: 'missing', recordedFingerprint: null };
  }

  const normalizedForFailCheck = body.replace(
    /\b0\s+(?:fail(?:ed|ing|ures?)?|errors?)\b/gi,
    ''
  );
  const hasExplicitFail =
    /(?:^|[\s:*[(])(?:FAIL|FAILED)(?:\b|$)|[1-9]\d*\s+failed\b|exit\s+[1-9]\d*|未通过|验证失败/im.test(
      normalizedForFailCheck
    );
  if (hasExplicitFail) {
    return { status: 'failed', recordedFingerprint: null };
  }

  const hasCommandEvidence = /```[\s\S]+?```/.test(withoutComments);
  const hasPassMarker = /\b(PASS|PASSED|VERIFIED|OK)\b|通过|已验证/i.test(body);
  if (hasCommandEvidence || hasPassMarker) {
    if (options.strictFingerprint) {
      if (metaFp && currentFingerprint) {
        return metaFp === currentFingerprint
          ? { status: 'valid', recordedFingerprint: metaFp }
          : { status: 'stale', recordedFingerprint: metaFp };
      }
      return { status: 'unverified', recordedFingerprint: null };
    }
    return { status: 'valid', recordedFingerprint: null };
  }

  return { status: 'missing', recordedFingerprint: null };
}

export function hasRealEvidence(
  markdown: string,
  currentFingerprint?: string | null,
  options?: ParseEvidenceOptions
): boolean {
  return parseEvidenceStatus(markdown, currentFingerprint, options).status === 'valid';
}

export function hasTwoStageReviewMarkers(markdown: string): {
  stage1Passed: boolean;
  stage2Passed: boolean;
} {
  const unmasked = buildUnmaskedEvidenceLines(markdown).join('\n');
  const stage1Passed =
    /Stage\s*1[^:\n]*[:：]\s*\*{0,2}(?:PASS|PASSED|APPROVED|通过)\*{0,2}/i.test(unmasked) ||
    /###\s*Stage\s*1[\s\S]{0,160}?(?:Status|状态)\s*[:：]\s*\*{0,2}(?:PASS|PASSED|APPROVED|通过)\*{0,2}/i.test(
      unmasked
    );
  const stage2Passed =
    /Stage\s*2[^:\n]*[:：]\s*\*{0,2}(?:PASS|PASSED|APPROVED|通过)\*{0,2}/i.test(unmasked) ||
    /###\s*Stage\s*2[\s\S]{0,160}?(?:Status|状态)\s*[:：]\s*\*{0,2}(?:PASS|PASSED|APPROVED|通过)\*{0,2}/i.test(
      unmasked
    );
  return { stage1Passed, stage2Passed };
}
