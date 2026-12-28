/**
 * CommonMark-aware Markdown fenced code block, inline code & HTML comment utilities.
 * Preserves exact 1-based line numbers by replacing masked lines with empty strings
 * (and inline code spans with spaces while retaining newlines).
 */

export interface FencedLineMaskResult {
  /** `mask[i] === true` means 0-based line `i` is a fence delimiter or lies inside a fenced code block. */
  mask: boolean[];
  hasUnclosedFence: boolean;
  /** 1-based line number of the unclosed opening fence, if any. */
  unclosedFenceLine: number | null;
}

/**
 * Strips leading blockquote (`>`) prefixes and optional single list marker (`- `, `* `, `+ `, `1. `)
 * when scanning OUTSIDE a fenced code block to detect nested fenced openers.
 */
function stripContainerPrefixOutsideFence(rawLine: string): {
  content: string;
  blockquoteDepth: number;
  listContentIndent: number;
} {
  let s = rawLine;
  let blockquoteDepth = 0;

  while (true) {
    const bq = s.match(/^ {0,3}>[ \t]?/);
    if (bq) {
      blockquoteDepth++;
      s = s.slice(bq[0].length);
      continue;
    }
    break;
  }

  let listContentIndent = 0;
  const listMatch = s.match(/^( {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+)/);
  if (listMatch) {
    const afterList = s.slice(listMatch[1]!.length);
    if (/^ {0,3}(?:`{3,}|~{3,})/.test(afterList)) {
      listContentIndent = listMatch[1]!.length;
      s = afterList;
    }
  }

  return { content: s, blockquoteDepth, listContentIndent };
}

/**
 * Strips AT MOST `maxBqDepth` blockquote (`>`) prefixes when scanning INSIDE an already-open
 * fenced code block. Never strips extra `>` layers or list markers from code body lines!
 */
function stripExactBlockquoteDepth(
  rawLine: string,
  maxBqDepth: number
): { remaining: string; strippedDepth: number } {
  let s = rawLine;
  let strippedDepth = 0;
  while (strippedDepth < maxBqDepth) {
    const bq = s.match(/^ {0,3}>[ \t]?/);
    if (!bq) break;
    strippedDepth++;
    s = s.slice(bq[0].length);
  }
  return { remaining: s, strippedDepth };
}

function stripUpToSpaces(line: string, maxSpaces: number): string {
  let i = 0;
  while (i < line.length && i < maxSpaces && line[i] === ' ') {
    i++;
  }
  return line.slice(i);
}

function matchFenceOpen(lineContent: string): { char: '`' | '~'; len: number } | null {
  const m = lineContent.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
  if (!m) return null;
  const run = m[1]!;
  const info = m[2] ?? '';
  const ch = run[0] as '`' | '~';
  // Per CommonMark: info strings for backtick code blocks cannot contain backtick characters
  if (ch === '`' && info.includes('`')) return null;
  return { char: ch, len: run.length };
}

function isFenceClose(lineContent: string, openChar: '`' | '~', openLen: number): boolean {
  const m = lineContent.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
  if (!m) return false;
  const run = m[1]!;
  return run[0] === openChar && run.length >= openLen;
}

/**
 * Computes a boolean mask over `lines` where `mask[i]` is `true` for every fence
 * delimiter line and every line inside a fenced code block (backticks or tildes,
 * nested 4-backtick fences, blockquote/list-embedded fences, and unclosed fences to EOF).
 * Strictly preserves CommonMark container boundaries so `> ``` ` or `- ``` ` inside a top-level
 * code block or `> > ``` ` inside a 1-level blockquote fence can NEVER prematurely close the fence.
 */
export function computeFencedLineMask(lines: string[]): FencedLineMaskResult {
  const mask = new Array<boolean>(lines.length).fill(false);
  let openChar: '`' | '~' | null = null;
  let openLen = 0;
  let openLine = -1;
  let openBqDepth = 0;
  let openListIndent = 0;

  for (let i = 0; i < lines.length; i++) {
    let raw = (lines[i] ?? '').replace(/\r$/, '');
    if (i === 0 && raw.startsWith('\uFEFF')) {
      raw = raw.slice(1);
    }

    if (openChar === null) {
      const { content, blockquoteDepth, listContentIndent } = stripContainerPrefixOutsideFence(raw);
      const open = matchFenceOpen(content);
      if (open) {
        openChar = open.char;
        openLen = open.len;
        openLine = i;
        openBqDepth = blockquoteDepth;
        openListIndent = listContentIndent;
        mask[i] = true;
      }
      continue;
    }

    // Inside a fenced block: strip AT MOST `openBqDepth` blockquote prefixes (0 for top-level fences!)
    const { remaining, strippedDepth } = stripExactBlockquoteDepth(raw, openBqDepth);

    // If opened inside a blockquote and this non-blank line drops out of that blockquote depth, close the fence cleanly
    if (openBqDepth > 0 && strippedDepth < openBqDepth && raw.trim() !== '') {
      openChar = null;
      openLen = 0;
      openLine = -1;
      openBqDepth = 0;
      openListIndent = 0;
      // Re-evaluate current line outside the closed blockquote fence
      const { content, blockquoteDepth, listContentIndent } = stripContainerPrefixOutsideFence(raw);
      const retryOpen = matchFenceOpen(content);
      if (retryOpen) {
        openChar = retryOpen.char;
        openLen = retryOpen.len;
        openLine = i;
        openBqDepth = blockquoteDepth;
        openListIndent = listContentIndent;
        mask[i] = true;
      }
      continue;
    }

    mask[i] = true;
    // For list-embedded fences, strip at most `openListIndent` continuation spaces; `isFenceClose` then allows 0..3 spaces
    const closeCandidate =
      openListIndent > 0 ? stripUpToSpaces(remaining, openListIndent) : remaining;
    if (isFenceClose(closeCandidate, openChar, openLen)) {
      openChar = null;
      openLen = 0;
      openLine = -1;
      openBqDepth = 0;
      openListIndent = 0;
    }
  }

  return {
    mask,
    hasUnclosedFence: openChar !== null,
    unclosedFenceLine: openChar !== null ? openLine + 1 : null
  };
}

/**
 * Replaces every line belonging to a Markdown fenced code block with an empty line,
 * preserving exact 1-based line numbers for downstream parsers and regex extractors.
 */
export function maskMarkdownFencedCodeBlocks(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const { mask } = computeFencedLineMask(lines);
  return lines.map((line, i) => (mask[i] ? '' : line)).join('\n');
}

/**
 * Finds the matching closing backtick run of exact length `tickLen` starting at `startIdx`,
 * bounded strictly within the current paragraph (stopping at blank lines `\n\n`).
 */
function findInlineCodeSpanClose(text: string, startIdx: number, tickLen: number): number {
  const delim = '`'.repeat(tickLen);
  const paraBreak = text.indexOf('\n\n', startIdx);
  const limit = paraBreak === -1 ? text.length : paraBreak;
  let search = startIdx;
  while (search < limit) {
    const hit = text.indexOf(delim, search);
    if (hit === -1 || hit >= limit) return -1;
    const prevIsTick = hit > 0 && text[hit - 1] === '`';
    const nextIsTick = hit + tickLen < text.length && text[hit + tickLen] === '`';
    if (!prevIsTick && !nextIsTick) {
      return hit;
    }
    search = hit + 1;
  }
  return -1;
}

function leadingColumns(line: string): number {
  let cols = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === ' ') cols += 1;
    else if (ch === '\t') cols += 4 - (cols % 4);
    else break;
  }
  return cols;
}

function stripLeadingBlockquotes(line: string): { bqDepth: number; rest: string } {
  let s = line;
  let bqDepth = 0;
  while (true) {
    const m = s.match(/^ {0,3}>[ \t]?/);
    if (!m) break;
    bqDepth++;
    s = s.slice(m[0].length);
  }
  return { bqDepth, rest: s };
}

function matchListMarkerContentIndent(rest: string): number | null {
  let cols = 0;
  let idx = 0;
  while (idx < rest.length && (rest[idx] === ' ' || rest[idx] === '\t')) {
    cols += rest[idx] === ' ' ? 1 : 4 - (cols % 4);
    idx++;
  }
  const afterLead = rest.slice(idx);
  const m = afterLead.match(/^(?:[-*+]|\d{1,9}[.)])(?:([ \t]+)|$)/);
  if (!m) return null;
  const markerEndCols = cols + m[0].length - (m[1]?.length ?? 0);
  if (!m[1]) return markerEndCols + 1;
  // CommonMark: tab-expanded spacing after list marker; >= 5 columns of padding starts indented code at markerEnd + 1
  let sepCols = markerEndCols;
  for (let k = 0; k < m[1].length; k++) {
    sepCols += m[1][k] === ' ' ? 1 : 4 - (sepCols % 4);
  }
  const pad = sepCols - markerEndCols;
  return pad >= 5 ? markerEndCols + 1 : sepCols;
}

/**
 * Computes a CommonMark-compliant boolean line mask marking both fenced code blocks
 * and 4-space/tab indented code blocks (respecting tab-to-4-column expansion,
 * blockquote-internal blank lines, ATX headings / thematic breaks, and active list-item indentation).
 */
export function computeBlockCodeLineMask(rawLines: string[]): boolean[] {
  const { mask: fencedMask } = computeFencedLineMask(rawLines);
  const codeMask = new Array<boolean>(rawLines.length).fill(false);
  let canStartIndentedCode = true;
  let inIndentedCode = false;
  const listStack: Array<{ bqDepth: number; contentIndent: number }> = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i] ?? '';
    const { bqDepth, rest } = stripLeadingBlockquotes(line);

    if (fencedMask[i]) {
      while (listStack.length > 0 && bqDepth < listStack[listStack.length - 1]!.bqDepth) {
        listStack.pop();
      }
      codeMask[i] = true;
      inIndentedCode = false;
      canStartIndentedCode = true;
      continue;
    }

    while (listStack.length > 0 && bqDepth < listStack[listStack.length - 1]!.bqDepth) {
      listStack.pop();
    }

    if (rest.trim() === '') {
      canStartIndentedCode = true;
      inIndentedCode = false;
      continue;
    }

    const indent = leadingColumns(rest);
    while (
      listStack.length > 0 &&
      bqDepth === listStack[listStack.length - 1]!.bqDepth &&
      indent < listStack[listStack.length - 1]!.contentIndent
    ) {
      listStack.pop();
    }

    const activeListIndent =
      listStack.length > 0 && listStack[listStack.length - 1]!.bqDepth === bqDepth
        ? listStack[listStack.length - 1]!.contentIndent
        : 0;
    const codeThreshold = activeListIndent + 4;

    if (indent >= codeThreshold && (inIndentedCode || canStartIndentedCode)) {
      codeMask[i] = true;
      inIndentedCode = true;
      canStartIndentedCode = false;
      continue;
    }

    inIndentedCode = false;

    const listContentIndent = indent < codeThreshold ? matchListMarkerContentIndent(rest) : null;
    if (listContentIndent !== null) {
      listStack.push({ bqDepth, contentIndent: listContentIndent });
      canStartIndentedCode = false;
      continue;
    }

    const isAtxHeading = /^ {0,3}#{1,6}(?:[ \t]|$)/.test(rest);
    const isThematicBreak = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(
      rest
    );
    canStartIndentedCode = isAtxHeading || isThematicBreak;
  }

  return codeMask;
}

/**
 * Replaces fenced code blocks, CommonMark-compliant indented code blocks (respecting
 * tab-to-4-column expansion, blockquote-internal blank lines, ATX headings / thematic breaks,
 * and active list-item content indentation), and inline backtick code spans
 * with spaces/empty lines while preserving exact newline positions.
 */
export function maskMarkdownCodeForInlineDirectives(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');
  const codeMask = computeBlockCodeLineMask(rawLines);
  const text = rawLines.map((line, i) => (codeMask[i] ? '' : line)).join('\n');

  let out = '';
  let i = 0;
  while (i < text.length) {
    // Respect backslash-escaped backticks outside code spans (`\`` is a literal char, never opens a span!)
    if (text[i] === '\\' && i + 1 < text.length && text[i + 1] === '`') {
      out += '\\`';
      i += 2;
      continue;
    }
    if (text[i] === '`') {
      let tickLen = 0;
      while (i + tickLen < text.length && text[i + tickLen] === '`') {
        tickLen++;
      }
      const closeIdx = findInlineCodeSpanClose(text, i + tickLen, tickLen);
      if (closeIdx !== -1) {
        const spanEnd = closeIdx + tickLen;
        for (let k = i; k < spanEnd; k++) {
          out += text[k] === '\n' ? '\n' : ' ';
        }
        i = spanEnd;
        continue;
      }
      out += '`'.repeat(tickLen);
      i += tickLen;
      continue;
    }
    out += text[i]!;
    i++;
  }

  return out;
}

const FENCE_BOUNDARY_SENTINEL = '\u0000SR_FENCE\u0000';

/**
 * Strips fenced code blocks AND closed HTML comments (`<!-- ... -->`) outside inline code spans,
 * while preserving real inline backticks (e.g. `` ### Invariant: `src/auth.ts` ... ``) and NEVER
 * allowing an unclosed `<!--` before a fenced code block (or inline `` `<!--` ``) to swallow
 * subsequent headings/invariants after the fence.
 */
export function stripHtmlCommentsOutsideCode(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const { mask } = computeFencedLineMask(lines);
  // Insert a sentinel on fenced lines so an HTML comment opener before a fence can never pair across a fence
  const text = lines.map((line, idx) => (mask[idx] ? FENCE_BOUNDARY_SENTINEL : line)).join('\n');

  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text.startsWith(FENCE_BOUNDARY_SENTINEL, i)) {
      i += FENCE_BOUNDARY_SENTINEL.length;
      continue;
    }
    // Preserve backslash-escaped backticks literally
    if (text[i] === '\\' && i + 1 < text.length && text[i + 1] === '`') {
      out += '\\`';
      i += 2;
      continue;
    }
    // Preserve inline backtick code spans verbatim so `` `<!--` `` never opens an HTML comment
    if (text[i] === '`') {
      let tickLen = 0;
      while (i + tickLen < text.length && text[i + tickLen] === '`') {
        tickLen++;
      }
      const closeIdx = findInlineCodeSpanClose(text, i + tickLen, tickLen);
      if (closeIdx !== -1) {
        const spanEnd = closeIdx + tickLen;
        const slice = text.slice(i, spanEnd);
        if (!slice.includes(FENCE_BOUNDARY_SENTINEL)) {
          out += slice;
          i = spanEnd;
          continue;
        }
      }
      out += '`'.repeat(tickLen);
      i += tickLen;
      continue;
    }
    // Closed HTML comment strictly within non-fenced content (never spanning across a fenced block)
    if (text.startsWith('<!--', i)) {
      const closeIdx = text.indexOf('-->', i + 4);
      const fenceIdx = text.indexOf(FENCE_BOUNDARY_SENTINEL, i + 4);
      if (closeIdx !== -1 && (fenceIdx === -1 || closeIdx < fenceIdx)) {
        // Replace comment preserving newlines only
        const body = text.slice(i, closeIdx + 3);
        out += body.replace(/[^\n]/g, '');
        i = closeIdx + 3;
        continue;
      }
    }
    out += text[i]!;
    i++;
  }

  return out;
}
