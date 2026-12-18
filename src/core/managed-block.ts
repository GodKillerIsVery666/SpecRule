import fs from 'node:fs';
import path from 'node:path';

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

/**
 * Pure transformation that inserts or replaces the managed SpecRule block
 * while leaving all surrounding user content untouched.
 */
export function applyManagedBlock(existingContent: string | null, blockBody: string): string {
  const wrapped = `${BLOCK_START}\n${blockBody.trim()}\n${BLOCK_END}`;

  if (existingContent === null || existingContent.trim() === '') {
    return `${wrapped}\n`;
  }

  const startIdx = existingContent.indexOf(BLOCK_START);
  const endIdx = existingContent.indexOf(BLOCK_END);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = existingContent.slice(0, startIdx);
    const after = existingContent.slice(endIdx + BLOCK_END.length);
    return `${before}${wrapped}${after}`;
  }

  const trimmedEnd = existingContent.replace(/\s*$/, '');
  return `${trimmedEnd}\n\n${wrapped}\n`;
}

/**
 * Pure transformation that removes ONLY the managed SpecRule block while
 * preserving all user-authored text outside the markers.
 */
export function stripManagedBlock(existingContent: string): {
  changed: boolean;
  content: string;
} {
  const startIdx = existingContent.indexOf(BLOCK_START);
  const endIdx = existingContent.indexOf(BLOCK_END);

  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return { changed: false, content: existingContent };
  }

  const before = existingContent.slice(0, startIdx).replace(/[ \t]*\r?\n?$/, '');
  const after = existingContent.slice(endIdx + BLOCK_END.length).replace(/^\r?\n?[ \t]*/, '');

  if (!before.trim() && !after.trim()) {
    return { changed: true, content: '' };
  }
  if (!before.trim()) {
    return { changed: true, content: `${after.trimStart().replace(/\s*$/, '')}\n` };
  }
  if (!after.trim()) {
    return { changed: true, content: `${before.replace(/\s*$/, '')}\n` };
  }
  return {
    changed: true,
    content: `${before.replace(/\s*$/, '')}\n\n${after.replace(/^\s*/, '').replace(/\s*$/, '')}\n`
  };
}

export function upsertManagedBlockFile(filePath: string, blockBody: string): UpsertBlockResult {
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

export function removeManagedBlockFile(filePath: string): RemoveBlockResult {
  if (!fs.existsSync(filePath)) {
    return { action: 'not-found' };
  }
  const existing = fs.readFileSync(filePath, 'utf8');
  const { changed, content } = stripManagedBlock(existing);
  if (!changed) {
    return { action: 'not-found' };
  }
  if (!content.trim()) {
    fs.rmSync(filePath, { force: true });
    return { action: 'deleted-empty' };
  }
  fs.writeFileSync(filePath, content, 'utf8');
  return { action: 'removed' };
}

export function hasManagedBlock(content: string): boolean {
  const startIdx = content.indexOf(BLOCK_START);
  const endIdx = content.indexOf(BLOCK_END);
  return startIdx !== -1 && endIdx !== -1 && endIdx > startIdx;
}

export function applyCustomManagedBlock(
  existingContent: string | null,
  blockBody: string,
  startMarker: string,
  endMarker: string
): string {
  const wrapped = `${startMarker}\n${blockBody.trim()}\n${endMarker}`;
  if (existingContent === null || existingContent.trim() === '') {
    return `${wrapped}\n`;
  }
  const startIdx = existingContent.indexOf(startMarker);
  const endIdx = existingContent.indexOf(endMarker);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return `${existingContent.slice(0, startIdx)}${wrapped}${existingContent.slice(endIdx + endMarker.length)}`;
  }
  const trimmedEnd = existingContent.replace(/\s*$/, '');
  return `${trimmedEnd}\n\n${wrapped}\n`;
}

export function stripCustomManagedBlock(
  existingContent: string,
  startMarker: string,
  endMarker: string
): { changed: boolean; content: string } {
  const startIdx = existingContent.indexOf(startMarker);
  const endIdx = existingContent.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return { changed: false, content: existingContent };
  }
  const before = existingContent.slice(0, startIdx).replace(/[ \t]*\r?\n?$/, '');
  const after = existingContent.slice(endIdx + endMarker.length).replace(/^\r?\n?[ \t]*/, '');
  if (!before.trim() && !after.trim()) return { changed: true, content: '' };
  if (!before.trim()) return { changed: true, content: `${after.trimStart().replace(/\s*$/, '')}\n` };
  if (!after.trim()) return { changed: true, content: `${before.replace(/\s*$/, '')}\n` };
  return {
    changed: true,
    content: `${before.replace(/\s*$/, '')}\n\n${after.replace(/^\s*/, '').replace(/\s*$/, '')}\n`
  };
}

export function upsertManagedGitignoreBlock(
  gitignorePath: string,
  entries: string[]
): UpsertBlockResult {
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

export function removeManagedGitignoreBlock(gitignorePath: string): RemoveBlockResult {
  if (!fs.existsSync(gitignorePath)) return { action: 'not-found' };
  const existing = fs.readFileSync(gitignorePath, 'utf8');
  const { changed, content } = stripCustomManagedBlock(
    existing,
    GITIGNORE_BLOCK_START,
    GITIGNORE_BLOCK_END
  );
  if (!changed) return { action: 'not-found' };
  if (!content.trim()) {
    fs.rmSync(gitignorePath, { force: true });
    return { action: 'deleted-empty' };
  }
  fs.writeFileSync(gitignorePath, content, 'utf8');
  return { action: 'removed' };
}

export function upsertManagedLocalExcludeBlock(
  excludePath: string,
  entries: string[]
): UpsertBlockResult {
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

export function removeManagedLocalExcludeBlock(excludePath: string): RemoveBlockResult {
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
