import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { computeFencedLineMask } from './markdown-fence.js';

export const BLOCK_START = '<!-- SPECRULE:START -->';
export const BLOCK_END = '<!-- SPECRULE:END -->';
export const GITIGNORE_BLOCK_START = '# SPECRULE:ADAPTERS:START';
export const GITIGNORE_BLOCK_END = '# SPECRULE:ADAPTERS:END';
export const LOCAL_EXCLUDE_BLOCK_START = '# SPECRULE:LOCAL:START';
export const LOCAL_EXCLUDE_BLOCK_END = '# SPECRULE:LOCAL:END';

export interface UpsertBlockResult {
  action: 'created' | 'updated' | 'unchanged';
  bytes: number;
}

export interface RemoveBlockResult {
  action: 'removed' | 'deleted-empty' | 'not-found';
}

interface PairedBlockRange {
  startLine: number;
  endLine: number;
}

function detectEol(text: string): '\r\n' | '\n' {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/(?<!\r)\n/g) ?? []).length;
  return crlf > 0 && crlf >= lf ? '\r\n' : '\n';
}

function splitBomAndLines(content: string): {
  bom: string;
  eol: '\r\n' | '\n';
  lines: string[];
} {
  const bom = content.startsWith('\uFEFF') ? '\uFEFF' : '';
  const withoutBom = bom ? content.slice(1) : content;
  const eol = detectEol(withoutBom);
  const normalized = withoutBom.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  return { bom, eol, lines };
}

/**
 * Locates strictly paired, standalone managed blocks `[startLine, endLine]`.
 * - Markers MUST occupy their own trimmed line (inline mentions inside prose never match).
 * - For HTML comment markers (`<!-- ... -->`), lines inside Markdown fenced code blocks are ignored.
 * - Uses a nearest-start stackless candidate (`pendingStart`): an unclosed `START` followed by
 *   user text and a later paired `START..END` block leaves the stray `START` + user text untouched!
 */
function isStandaloneMarkerLine(
  line: string,
  marker: string,
  disallowIndentedCode: boolean
): boolean {
  if (disallowIndentedCode) {
    // Reject 4-space / tab indented Markdown code lines (`    <!-- SPECRULE:START -->`)
    if (/^(?: {4,}|\t)/.test(line)) return false;
  }
  return line.trim() === marker;
}

function findPairedManagedBlocks(
  lines: string[],
  startMarker: string,
  endMarker: string
): PairedBlockRange[] {
  const ignoreFences = startMarker.trim().startsWith('<!--');
  const fenceMask = ignoreFences ? computeFencedLineMask(lines).mask : null;

  const pairs: PairedBlockRange[] = [];
  let pendingStart = -1;

  for (let i = 0; i < lines.length; i++) {
    if (fenceMask && fenceMask[i]) continue;
    const rawLine = lines[i] ?? '';
    if (isStandaloneMarkerLine(rawLine, startMarker, ignoreFences)) {
      pendingStart = i;
      continue;
    }
    if (isStandaloneMarkerLine(rawLine, endMarker, ignoreFences)) {
      if (pendingStart !== -1) {
        pairs.push({ startLine: pendingStart, endLine: i });
        pendingStart = -1;
      }
    }
  }

  return pairs;
}

function assertSafeBlockBody(blockBody: string, startMarker: string, endMarker: string): void {
  const bodyLines = blockBody.replace(/\r\n/g, '\n').split('\n');
  if (bodyLines.some((line) => line.trim() === startMarker)) {
    throw new Error(
      `Managed block body must not contain a standalone opening marker "${startMarker}".`
    );
  }
  if (bodyLines.some((line) => line.trim() === endMarker)) {
    throw new Error(
      `Managed block body must not contain a standalone closing marker "${endMarker}".`
    );
  }
  if (startMarker.trim().startsWith('<!--') && computeFencedLineMask(bodyLines).hasUnclosedFence) {
    throw new Error(
      'Managed block body must not contain an unclosed Markdown fenced code block.'
    );
  }
}

function stripWinLongPrefix(p: string): string {
  return process.platform === 'win32' && p.startsWith('\\\\?\\') ? p.slice(4) : p;
}

function normalizePathKey(p: string): string {
  const cleaned = stripWinLongPrefix(path.resolve(p));
  return process.platform === 'win32' ? cleaned.toLowerCase() : cleaned;
}

function isRealPathInside(rootReal: string, targetReal: string): boolean {
  const normRoot = stripWinLongPrefix(path.resolve(rootReal));
  const normTarget = stripWinLongPrefix(path.resolve(targetReal));
  const cmpRoot = process.platform === 'win32' ? normRoot.toLowerCase() : normRoot;
  const cmpTarget = process.platform === 'win32' ? normTarget.toLowerCase() : normTarget;
  return cmpTarget === cmpRoot || cmpTarget.startsWith(cmpRoot + path.sep);
}

function assertNotSymlinkTarget(filePath: string, boundaryRoot?: string): void {
  const targetAbs = path.resolve(filePath);

  if (boundaryRoot) {
    const rootAbs = path.resolve(boundaryRoot);
    let rootReal = rootAbs;
    try {
      rootReal = fs.realpathSync.native(rootAbs);
    } catch {
      // Keep resolved boundaryRoot
    }
    const rootAbsKey = normalizePathKey(rootAbs);
    const rootRealKey = normalizePathKey(rootReal);

    // Find the prefix of targetAbs that matches boundaryRoot (either lexically OR via realpath alias
    // such as a symlinked workspace mount `link-ws/repo/CLAUDE.md` with `boundaryRoot = real-ws/repo`).
    let matchedPrefix: string | null = null;
    const relFromAbs = path.relative(rootAbs, targetAbs);
    if (
      relFromAbs &&
      relFromAbs !== '.' &&
      !relFromAbs.startsWith('..') &&
      !path.isAbsolute(relFromAbs)
    ) {
      matchedPrefix = rootAbs;
    } else if (normalizePathKey(targetAbs) === rootAbsKey) {
      throw new Error(`Refusing to modify boundary root itself as managed file: ${targetAbs}`);
    } else {
      // Walk up from targetAbs to see if an ancestor resolves to boundaryRoot's realpath
      let probe = path.dirname(targetAbs);
      const visited = new Set<string>();
      while (!visited.has(probe)) {
        visited.add(probe);
        try {
          const probeRealKey = normalizePathKey(fs.realpathSync.native(probe));
          if (probeRealKey === rootRealKey) {
            matchedPrefix = probe;
            break;
          }
        } catch {
          // Non-existent intermediate directory; keep walking up
        }
        const parent = path.dirname(probe);
        if (parent === probe) break;
        probe = parent;
      }
    }

    if (!matchedPrefix) {
      throw new Error(
        `Refusing to modify managed file outside boundary root (${boundaryRoot}): ${targetAbs}`
      );
    }

    // Walk strictly TOP-DOWN below matchedPrefix via lstatSync (zero symlinks allowed inside boundary!)
    const relUnderRoot = path.relative(matchedPrefix, targetAbs);
    if (
      !relUnderRoot ||
      relUnderRoot === '.' ||
      relUnderRoot.startsWith('..') ||
      path.isAbsolute(relUnderRoot)
    ) {
      throw new Error(
        `Refusing to modify managed file outside boundary root (${boundaryRoot}): ${targetAbs}`
      );
    }
    const segments = relUnderRoot.split(path.sep).filter(Boolean);
    let cur = matchedPrefix;
    let deepestExisting = matchedPrefix;
    for (const seg of segments) {
      cur = path.join(cur, seg);
      let lst: fs.Stats;
      try {
        lst = fs.lstatSync(cur);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') break;
        throw err;
      }
      if (lst.isSymbolicLink()) {
        throw new Error(`Refusing to modify symlinked managed file or symlink parent: ${cur}`);
      }
      try {
        const curReal = fs.realpathSync.native(cur);
        if (!isRealPathInside(rootReal, curReal)) {
          throw new Error(
            `Refusing to modify managed file resolving outside boundary root (${boundaryRoot}): ${cur}`
          );
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Refusing to modify')) throw err;
        throw new Error(`Refusing to modify managed file with unresolvable path: ${cur}`);
      }
      deepestExisting = cur;
    }

    try {
      const ancReal = fs.realpathSync.native(deepestExisting);
      if (!isRealPathInside(rootReal, ancReal)) {
        throw new Error(
          `Refusing to modify managed file whose ancestor escapes boundary root (${boundaryRoot}): ${targetAbs}`
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Refusing to modify')) throw err;
      throw new Error(`Refusing to modify managed file with unresolvable ancestor: ${targetAbs}`);
    }
    return;
  }

  // Standalone mode (no explicit boundaryRoot): walk upward strictly until OS container roots
  // (os.tmpdir(), os.homedir(), process.cwd(), or POSIX top-level `/var`, `/tmp`, `/etc`).
  // Never break on `.git` to prevent decoy `.git` inside symlinked subtrees from bypassing checks.
  const stopKeys = new Set<string>();
  const addStop = (p?: string) => {
    if (!p) return;
    stopKeys.add(normalizePathKey(p));
    try {
      stopKeys.add(normalizePathKey(fs.realpathSync.native(p)));
    } catch {
      // Ignore unresolvable root
    }
  };
  addStop(os.tmpdir());
  addStop(os.homedir());
  addStop(process.cwd());

  let cur = targetAbs;
  const seen = new Set<string>();
  while (!seen.has(cur)) {
    seen.add(cur);
    const parent = path.dirname(cur);
    if (parent === cur) break;
    if (stopKeys.has(normalizePathKey(cur))) break;
    if (process.platform !== 'win32' && parent === '/') break;
    try {
      const lst = fs.lstatSync(cur);
      if (lst.isSymbolicLink()) {
        throw new Error(`Refusing to modify symlinked managed file or symlink parent: ${cur}`);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    }
    cur = parent;
  }
}

function joinPreservingEol(lines: string[], bom: string, eol: '\r\n' | '\n'): string {
  return `${bom}${lines.join(eol)}`;
}

/**
 * Pure transformation that inserts or replaces the managed SpecRule block
 * while leaving all surrounding user content untouched (preserving BOM, EOL,
 * unclosed stray markers, inline/fenced doc examples, and text between duplicate blocks).
 */
export function applyCustomManagedBlock(
  existingContent: string | null,
  blockBody: string,
  startMarker: string,
  endMarker: string
): string {
  assertSafeBlockBody(blockBody, startMarker, endMarker);
  const bodyLines = blockBody.trim().replace(/\r\n/g, '\n').split('\n');
  const wrappedLines = [startMarker, ...bodyLines, endMarker];

  if (existingContent === null || existingContent.replace(/^\uFEFF/, '').trim() === '') {
    const bom = existingContent?.startsWith('\uFEFF') ? '\uFEFF' : '';
    const eol = existingContent ? detectEol(existingContent) : '\n';
    return joinPreservingEol([...wrappedLines, ''], bom, eol);
  }

  const { bom, eol, lines } = splitBomAndLines(existingContent);
  const pairs = findPairedManagedBlocks(lines, startMarker, endMarker);

  if (pairs.length === 0) {
    // Trim trailing empty lines only, preserve all existing content (including stray unclosed markers)
    const kept = [...lines];
    while (kept.length > 0 && kept[kept.length - 1]!.trim() === '') {
      kept.pop();
    }
    return joinPreservingEol([...kept, '', ...wrappedLines, ''], bom, eol);
  }

  // Replace the first paired block in place; remove any duplicate paired blocks while keeping all user lines between them!
  const out: string[] = [];
  let cursor = 0;
  for (let pIdx = 0; pIdx < pairs.length; pIdx++) {
    const pair = pairs[pIdx]!;
    const segment = lines.slice(cursor, pair.startLine);
    if (pIdx === 0) {
      out.push(...segment, ...wrappedLines);
    } else {
      // Remove duplicate paired block without losing intervening user text
      const trimmedSeg = [...segment];
      while (trimmedSeg.length > 0 && trimmedSeg[0]!.trim() === '') trimmedSeg.shift();
      while (trimmedSeg.length > 0 && trimmedSeg[trimmedSeg.length - 1]!.trim() === '') {
        trimmedSeg.pop();
      }
      if (trimmedSeg.length > 0) {
        if (out.length > 0 && out[out.length - 1]!.trim() !== '') out.push('');
        out.push(...trimmedSeg);
      }
    }
    cursor = pair.endLine + 1;
  }

  const trailing = lines.slice(cursor);
  if (pairs.length === 1) {
    out.push(...trailing);
  } else {
    const trimmedTail = [...trailing];
    while (trimmedTail.length > 0 && trimmedTail[0]!.trim() === '') trimmedTail.shift();
    while (trimmedTail.length > 0 && trimmedTail[trimmedTail.length - 1]!.trim() === '') {
      trimmedTail.pop();
    }
    if (trimmedTail.length > 0) {
      if (out.length > 0 && out[out.length - 1]!.trim() !== '') out.push('');
      out.push(...trimmedTail);
    }
    out.push('');
  }

  return joinPreservingEol(out, bom, eol);
}

/**
 * Pure transformation that removes ALL strictly paired managed blocks while
 * preserving every user-authored line (before, between, and after blocks, plus stray unclosed markers).
 */
export function stripCustomManagedBlock(
  existingContent: string,
  startMarker: string,
  endMarker: string
): { changed: boolean; content: string } {
  const { bom, eol, lines } = splitBomAndLines(existingContent);
  const pairs = findPairedManagedBlocks(lines, startMarker, endMarker);
  if (pairs.length === 0) {
    return { changed: false, content: existingContent };
  }

  const segments: string[][] = [];
  let cursor = 0;
  for (const pair of pairs) {
    segments.push(lines.slice(cursor, pair.startLine));
    cursor = pair.endLine + 1;
  }
  segments.push(lines.slice(cursor));

  const nonEmptySegments: string[][] = [];
  for (const seg of segments) {
    const trimmed = [...seg];
    while (trimmed.length > 0 && trimmed[0]!.trim() === '') trimmed.shift();
    while (trimmed.length > 0 && trimmed[trimmed.length - 1]!.trim() === '') trimmed.pop();
    if (trimmed.length > 0) {
      nonEmptySegments.push(trimmed);
    }
  }

  if (nonEmptySegments.length === 0) {
    return { changed: true, content: '' };
  }

  const out: string[] = [];
  for (let i = 0; i < nonEmptySegments.length; i++) {
    if (i > 0) out.push('');
    out.push(...nonEmptySegments[i]!);
  }
  out.push('');
  return {
    changed: true,
    content: joinPreservingEol(out, bom, eol)
  };
}

export function applyManagedBlock(existingContent: string | null, blockBody: string): string {
  return applyCustomManagedBlock(existingContent, blockBody, BLOCK_START, BLOCK_END);
}

export function stripManagedBlock(existingContent: string): {
  changed: boolean;
  content: string;
} {
  return stripCustomManagedBlock(existingContent, BLOCK_START, BLOCK_END);
}

export function upsertManagedBlockFile(
  filePath: string,
  blockBody: string,
  boundaryRoot?: string
): UpsertBlockResult {
  assertNotSymlinkTarget(filePath, boundaryRoot);
  const exists = fs.existsSync(filePath);
  const existing = exists ? fs.readFileSync(filePath, 'utf8') : null;
  const next = applyManagedBlock(existing, blockBody);

  if (exists && existing === next) {
    return { action: 'unchanged', bytes: Buffer.byteLength(next, 'utf8') };
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, next, 'utf8');
  return {
    action: exists ? 'updated' : 'created',
    bytes: Buffer.byteLength(next, 'utf8')
  };
}

export function removeManagedBlockFile(
  filePath: string,
  boundaryRoot?: string
): RemoveBlockResult {
  assertNotSymlinkTarget(filePath, boundaryRoot);
  if (!fs.existsSync(filePath)) {
    return { action: 'not-found' };
  }
  const existing = fs.readFileSync(filePath, 'utf8');
  const { changed, content } = stripManagedBlock(existing);
  if (!changed) {
    return { action: 'not-found' };
  }
  if (!content.replace(/^\uFEFF/, '').trim()) {
    fs.rmSync(filePath, { force: true });
    return { action: 'deleted-empty' };
  }
  fs.writeFileSync(filePath, content, 'utf8');
  return { action: 'removed' };
}

export function hasManagedBlock(content: string): boolean {
  const { lines } = splitBomAndLines(content);
  return findPairedManagedBlocks(lines, BLOCK_START, BLOCK_END).length > 0;
}

export function upsertManagedGitignoreBlock(
  gitignorePath: string,
  entries: string[],
  boundaryRoot?: string
): UpsertBlockResult {
  assertNotSymlinkTarget(gitignorePath, boundaryRoot);
  const unique = Array.from(new Set(entries.map((e) => e.trim()).filter(Boolean))).sort();
  const body = unique.join('\n');
  const exists = fs.existsSync(gitignorePath);
  const existing = exists ? fs.readFileSync(gitignorePath, 'utf8') : null;
  const next = applyCustomManagedBlock(
    existing,
    body,
    GITIGNORE_BLOCK_START,
    GITIGNORE_BLOCK_END
  );
  if (exists && existing === next) {
    return { action: 'unchanged', bytes: Buffer.byteLength(next, 'utf8') };
  }
  fs.mkdirSync(path.dirname(gitignorePath), { recursive: true });
  fs.writeFileSync(gitignorePath, next, 'utf8');
  return {
    action: exists ? 'updated' : 'created',
    bytes: Buffer.byteLength(next, 'utf8')
  };
}

export function removeManagedGitignoreBlock(
  gitignorePath: string,
  boundaryRoot?: string
): RemoveBlockResult {
  assertNotSymlinkTarget(gitignorePath, boundaryRoot);
  if (!fs.existsSync(gitignorePath)) return { action: 'not-found' };
  const existing = fs.readFileSync(gitignorePath, 'utf8');
  const { changed, content } = stripCustomManagedBlock(
    existing,
    GITIGNORE_BLOCK_START,
    GITIGNORE_BLOCK_END
  );
  if (!changed) return { action: 'not-found' };
  if (!content.replace(/^\uFEFF/, '').trim()) {
    fs.rmSync(gitignorePath, { force: true });
    return { action: 'deleted-empty' };
  }
  fs.writeFileSync(gitignorePath, content, 'utf8');
  return { action: 'removed' };
}

export function upsertManagedLocalExcludeBlock(
  excludePath: string,
  entries: string[],
  boundaryRoot?: string
): UpsertBlockResult {
  assertNotSymlinkTarget(excludePath, boundaryRoot);
  const unique = Array.from(new Set(entries.map((e) => e.trim()).filter(Boolean))).sort();
  const body = unique.join('\n');
  const exists = fs.existsSync(excludePath);
  const existing = exists ? fs.readFileSync(excludePath, 'utf8') : null;
  const next = applyCustomManagedBlock(
    existing,
    body,
    LOCAL_EXCLUDE_BLOCK_START,
    LOCAL_EXCLUDE_BLOCK_END
  );
  if (exists && existing === next) {
    return { action: 'unchanged', bytes: Buffer.byteLength(next, 'utf8') };
  }
  fs.mkdirSync(path.dirname(excludePath), { recursive: true });
  fs.writeFileSync(excludePath, next, 'utf8');
  return {
    action: exists ? 'updated' : 'created',
    bytes: Buffer.byteLength(next, 'utf8')
  };
}

export function removeManagedLocalExcludeBlock(
  excludePath: string,
  boundaryRoot?: string
): RemoveBlockResult {
  assertNotSymlinkTarget(excludePath, boundaryRoot);
  if (!fs.existsSync(excludePath)) return { action: 'not-found' };
  const existing = fs.readFileSync(excludePath, 'utf8');
  const { changed, content } = stripCustomManagedBlock(
    existing,
    LOCAL_EXCLUDE_BLOCK_START,
    LOCAL_EXCLUDE_BLOCK_END
  );
  if (!changed) return { action: 'not-found' };
  // Never delete Git's info/exclude file itself; write back clean remaining content
  fs.writeFileSync(excludePath, content, 'utf8');
  return { action: 'removed' };
}
