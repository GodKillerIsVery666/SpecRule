import fs from 'node:fs';
import path from 'node:path';
import type { MergeDeltaStats } from '../types.js';
import { ansi } from './ansi.js';
import { mergeDeltaSpec } from './delta-merger.js';
import { getChangeDir, getLivingSpecsDir } from './paths.js';
import { listDeltaSpecCapabilities } from './validator.js';

export type DiffLineType = 'context' | 'add' | 'remove';

export interface DiffLine {
  type: DiffLineType;
  text: string;
}

export interface CapabilityDiffPreview {
  capability: string;
  isNewSpec: boolean;
  stats: MergeDeltaStats;
  errors: string[];
  warnings: string[];
  lines: DiffLine[];
  unified: string;
}

/**
 * Pure zero-dependency line-level LCS diff suitable for spec documents.
 */
export function computeLineDiff(beforeText: string, afterText: string): DiffLine[] {
  const a = beforeText === '' ? [] : beforeText.replace(/\r\n/g, '\n').split('\n');
  const b = afterText === '' ? [] : afterText.replace(/\r\n/g, '\n').split('\n');

  const n = a.length;
  const m = b.length;

  // Build LCS DP table (specs are typically < 1000 lines)
  const dp: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const ops: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: 'context', text: a[i]! });
      i++;
      j++;
    } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
      ops.push({ type: 'remove', text: a[i]! });
      i++;
    } else {
      ops.push({ type: 'add', text: b[j]! });
      j++;
    }
  }
  while (i < n) {
    ops.push({ type: 'remove', text: a[i]! });
    i++;
  }
  while (j < m) {
    ops.push({ type: 'add', text: b[j]! });
    j++;
  }
  return ops;
}

export function formatUnifiedDiff(
  capability: string,
  ops: DiffLine[],
  options: { color?: boolean; contextLines?: number } = {}
): string {
  const color = Boolean(options.color);
  const ctx = options.contextLines ?? 3;

  const changedIndices: number[] = [];
  for (let idx = 0; idx < ops.length; idx++) {
    if (ops[idx]!.type !== 'context') {
      changedIndices.push(idx);
    }
  }

  if (changedIndices.length === 0) {
    return `(no textual changes for specrule/specs/${capability}/spec.md)`;
  }

  // Group into hunks with surrounding context lines
  const hunks: Array<{ start: number; end: number }> = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - ctx);
    const end = Math.min(ops.length - 1, idx + ctx);
    const prev = hunks[hunks.length - 1];
    if (prev && start <= prev.end + 1) {
      prev.end = Math.max(prev.end, end);
    } else {
      hunks.push({ start, end });
    }
  }

  const headerA = `--- a/specrule/specs/${capability}/spec.md`;
  const headerB = `+++ b/specrule/specs/${capability}/spec.md`;
  const out: string[] = [
    color ? ansi.bold(headerA) : headerA,
    color ? ansi.bold(headerB) : headerB
  ];

  for (const hunk of hunks) {
    const hunkHeader = `@@ spec:${capability} (lines ${hunk.start + 1}..${hunk.end + 1}) @@`;
    out.push(color ? ansi.cyan(hunkHeader) : hunkHeader);

    for (let k = hunk.start; k <= hunk.end; k++) {
      const op = ops[k]!;
      if (op.type === 'add') {
        const line = `+${op.text}`;
        out.push(color ? ansi.green(line) : line);
      } else if (op.type === 'remove') {
        const line = `-${op.text}`;
        out.push(color ? ansi.red(line) : line);
      } else {
        out.push(` ${op.text}`);
      }
    }
  }

  return out.join('\n');
}

export function previewChangeDiff(
  projectRoot: string,
  changeId: string,
  options: { color?: boolean } = {}
): CapabilityDiffPreview[] {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new Error(`Change "${changeId}" not found.`);
  }

  const capabilities = listDeltaSpecCapabilities(changeDir);
  const previews: CapabilityDiffPreview[] = [];

  for (const cap of capabilities) {
    const deltaPath = path.join(changeDir, 'specs', cap, 'spec.md');
    const livingPath = path.join(getLivingSpecsDir(projectRoot), cap, 'spec.md');
    const isNewSpec = !fs.existsSync(livingPath);
    const baseMarkdown = isNewSpec ? null : fs.readFileSync(livingPath, 'utf8');
    const deltaMarkdown = fs.readFileSync(deltaPath, 'utf8');

    const merged = mergeDeltaSpec(baseMarkdown, deltaMarkdown, cap);
    const lines = computeLineDiff(baseMarkdown ?? '', merged.mergedMarkdown);
    const unified = formatUnifiedDiff(cap, lines, { color: options.color });

    previews.push({
      capability: cap,
      isNewSpec,
      stats: merged.stats,
      errors: merged.errors,
      warnings: merged.warnings,
      lines,
      unified
    });
  }

  return previews;
}
