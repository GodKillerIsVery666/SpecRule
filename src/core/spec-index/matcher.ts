import fs from 'node:fs';
import path from 'node:path';
import { detectLexOptions, stripCommentsAndStrings } from '../lexer.js';
import { toPosixPath } from '../paths.js';
import { isProductionSourcePath } from '../review-planner/risk-rules.js';
import { matchPosixGlobLinear } from '../spec-guardrails-parser.js';
import type { SpecIndexEntry } from './types.js';

const SYMBOL_SCAN_STOPWORDS = new Set([
  'export', 'import', 'return', 'default', 'function', 'const', 'class', 'interface',
  'struct', 'public', 'private', 'protected', 'static', 'async', 'await', 'string',
  'number', 'boolean', 'object', 'array', 'record', 'result', 'error', 'errors',
  'throws', 'catch', 'finally', 'switch', 'break', 'continue', 'while', 'typeof',
  'instanceof', 'extends', 'implements', 'package', 'module', 'namespace', 'using',
  'require', 'define', 'global', 'window', 'process', 'console', 'length', 'values',
  'entries', 'filter', 'reduce', 'foreach', 'invalid', 'valid', 'normal', 'simple',
  'double', 'single', 'format', 'output', 'inputs', 'target', 'source', 'status',
  'config', 'option', 'options', 'params', 'method', 'helper', 'create', 'update',
  'delete', 'remove', 'insert', 'select', 'handle', 'render', 'assert', 'expect',
  'verify', 'checks', 'system', 'client', 'server', 'change', 'changes', 'policy',
  'common', 'shared', 'domain'
]);

function stripWinLongPrefix(p: string): string {
  return process.platform === 'win32' && p.startsWith('\\\\?\\') ? p.slice(4) : p;
}

function readSafeTargetFileForSymbolScan(projectRoot: string, relTarget: string): string | null {
  const clean = toPosixPath(relTarget).replace(/^\/+/, '');
  if (!clean) return null;
  const parts = clean.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..')) return null;

  let canonicalRoot: string;
  try {
    canonicalRoot = stripWinLongPrefix(path.resolve(fs.realpathSync.native(path.resolve(projectRoot))));
  } catch {
    return null;
  }
  const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
  const normRootCmp = caseInsensitive ? canonicalRoot.toLowerCase() : canonicalRoot;

  let cur = path.resolve(projectRoot);
  for (let i = 0; i < parts.length; i++) {
    cur = path.join(cur, parts[i]!);
    const isLeaf = i === parts.length - 1;
    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(cur);
    } catch {
      return null;
    }
    if (lst.isSymbolicLink()) return null;
    if (isLeaf) {
      if (!lst.isFile() || lst.size > 64 * 1024) return null;
    } else if (!lst.isDirectory()) {
      return null;
    }
    let realCur: string;
    try {
      realCur = stripWinLongPrefix(path.resolve(fs.realpathSync.native(cur)));
    } catch {
      return null;
    }
    const cmpCur = caseInsensitive ? realCur.toLowerCase() : realCur;
    if (cmpCur !== normRootCmp && !cmpCur.startsWith(normRootCmp + path.sep)) return null;
  }

  try {
    return fs.readFileSync(cur, 'utf8');
  } catch {
    return null;
  }
}

export const GENERIC_PATH_STOPWORDS = new Set([
  'src',
  'lib',
  'libs',
  'app',
  'apps',
  'package',
  'packages',
  'pkg',
  'pkgs',
  'crate',
  'crates',
  'cmd',
  'internal',
  'workspace',
  'workspaces',
  'index',
  'types',
  'type',
  'utils',
  'util',
  'test',
  'tests',
  'spec',
  'specs',
  'service',
  'services',
  'controller',
  'controllers',
  'handler',
  'handlers',
  'model',
  'models',
  'helper',
  'helpers',
  'common',
  'shared',
  'domain',
  'domains',
  'module',
  'modules',
  'component',
  'components',
  'main',
  'mod'
]);

function normalizeCompoundSegment(raw: string): string {
  return raw.trim().toLowerCase().replace(/_/g, '-');
}

function extractRawPathSegments(normalizedTargets: readonly string[]): Set<string> {
  const segs = new Set<string>();
  for (const target of normalizedTargets) {
    const parts = target.split('/');
    for (let i = 0; i < parts.length; i++) {
      let seg = parts[i]!;
      if (i === parts.length - 1) {
        seg = seg.replace(/(?:\.(?:test|spec|d))?\.[a-z0-9]+$/i, '');
      }
      const norm = normalizeCompoundSegment(seg);
      if (norm) segs.add(norm);
    }
  }
  return segs;
}

/**
 * Returns true when `token` is the shared prefix of a multi-part capability (`capNorm`, e.g. `auth-session`)
 * and the query path explicitly names a competing sibling compound segment (`auth-oauth`) that is
 * neither equal to nor a prefix/variant of `capNorm`.
 */
function isBlockedByCompetingSibling(
  capNorm: string,
  capRawParts: readonly string[],
  token: string,
  rawPathSegments: ReadonlySet<string>
): boolean {
  if (capRawParts.length < 2) return false;
  const prefix = `${token}-`;
  if (!capNorm.startsWith(prefix)) return false;
  for (const seg of rawPathSegments) {
    if (!seg.startsWith(prefix)) continue;
    if (seg === capNorm || seg.startsWith(`${capNorm}-`) || capNorm.startsWith(`${seg}-`)) {
      continue;
    }
    return true;
  }
  return false;
}

export function tokenizeTargetPath(relPath: string): string[] {
  const clean = toPosixPath(relPath).replace(/^\.\//, '').toLowerCase();
  const withoutExt = clean.replace(/(?:\.(?:test|spec|d))?\.[a-z0-9]+$/i, '');
  const tokens = withoutExt.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
  const extra: string[] = [];
  for (const t of tokens) {
    if (t.endsWith('s') && t.length >= 4) extra.push(t.slice(0, -1));
  }
  return Array.from(new Set([...tokens, ...extra]));
}

export function tokenizeTargetPathLeafOnly(relPath: string): string[] {
  const clean = toPosixPath(relPath).replace(/^\.\//, '').replace(/\/+$/, '').toLowerCase();
  if (!clean) return [];
  const segs = clean.split('/').filter(Boolean);
  if (segs.length === 0) return [];
  const lastNoExt = segs[segs.length - 1]!.replace(/(?:\.(?:test|spec|d))?\.[a-z0-9]+$/i, '');
  const addTokens = (raw: string, bucket: Set<string>): boolean => {
    let added = false;
    for (const t of raw.split(/[^a-z0-9]+/).filter((x) => x.length >= 3)) {
      if (!GENERIC_PATH_STOPWORDS.has(t)) {
        bucket.add(t);
        added = true;
      }
      if (t.endsWith('s') && t.length >= 4) {
        const sing = t.slice(0, -1);
        if (!GENERIC_PATH_STOPWORDS.has(sing)) {
          bucket.add(sing);
          added = true;
        }
      }
    }
    return added;
  };
  const out = new Set<string>([clean]);
  if (!addTokens(lastNoExt, out)) {
    for (let i = segs.length - 2; i >= 0; i--) {
      if (addTokens(segs[i]!, out)) break;
    }
  }
  return Array.from(out);
}

export function matchEntryAgainstTargets(
  entry: SpecIndexEntry,
  queryPaths: string[],
  normalizedTargets: string[],
  targetTokens: Set<string>,
  projectRoot: string,
  exactOwnedTargets?: ReadonlySet<string>
): string | null {
  for (const target of normalizedTargets) {
    if (entry.paths.some((p) => p.toLowerCase() === target)) {
      return `exact path (${target})`;
    }
    if (entry.aliases.some((a) => a.toLowerCase() === target)) {
      return `renamed alias (${target})`;
    }
    const targetPrefix = target.endsWith('/') ? target : `${target}/`;
    if (
      entry.paths.some((p) => p.toLowerCase().startsWith(targetPrefix)) ||
      (!exactOwnedTargets?.has(target) &&
        entry.dirPrefixes.some((dp) => target.startsWith(dp.toLowerCase())))
    ) {
      return `directory prefix (${target})`;
    }
  }

  const rawPathSegments = extractRawPathSegments(normalizedTargets);
  const capForTokens = entry.capability.startsWith('store:')
    ? entry.capability.slice(entry.capability.indexOf('/') + 1)
    : entry.capability;
  const capNorm = normalizeCompoundSegment(capForTokens);

  if (capNorm.length >= 3 && !GENERIC_PATH_STOPWORDS.has(capNorm)) {
    for (const seg of rawPathSegments) {
      if (seg === capNorm || seg.startsWith(`${capNorm}-`)) {
        return `module match ("${capNorm}")`;
      }
    }
  }

  const keywordTokens = new Set<string>();
  for (const t of normalizedTargets) {
    const toks = exactOwnedTargets?.has(t) ? tokenizeTargetPathLeafOnly(t) : tokenizeTargetPath(t);
    for (const tok of toks) keywordTokens.add(tok);
  }

  const capRawParts = capNorm.split(/[-./:]+/).filter(Boolean);
  const capParts = capRawParts.filter((p) => p.length >= 3 && !GENERIC_PATH_STOPWORDS.has(p));
  for (const cp of capParts) {
    if (!keywordTokens.has(cp)) continue;
    if (isBlockedByCompetingSibling(capNorm, capRawParts, cp, rawPathSegments)) continue;
    return `module match ("${cp}")`;
  }

  const kwSet = new Set(entry.keywords.map((k) => k.toLowerCase()));
  for (const tok of keywordTokens) {
    if (!kwSet.has(tok) || GENERIC_PATH_STOPWORDS.has(tok)) continue;
    if (!tok.includes('/') && isBlockedByCompetingSibling(capNorm, capRawParts, tok, rawPathSegments)) {
      continue;
    }
    return `spec keyword ("${tok}")`;
  }

  for (const target of normalizedTargets) {
    const rawContent = readSafeTargetFileForSymbolScan(projectRoot, target);
    if (rawContent === null) continue;
    const lex = detectLexOptions(target);
    const stripped = stripCommentsAndStrings(rawContent, lex.style, lex.isRust, lex).toLowerCase();
    const identTokens = new Set(stripped.match(/[a-z_][a-z0-9_]{5,}/g) ?? []);
    if (identTokens.size === 0) continue;
    for (const kw of entry.keywords) {
      const lowerKw = kw.toLowerCase();
      if (
        lowerKw.length >= 6 &&
        /^[a-z_][a-z0-9_]+$/.test(lowerKw) &&
        !/^_+$/.test(lowerKw) &&
        !SYMBOL_SCAN_STOPWORDS.has(lowerKw) &&
        identTokens.has(lowerKw)
      ) {
        return `symbol reference (\`${kw}\` in ${target})`;
      }
    }
  }

  // Lowest-priority fallback: scoped guardrail match surfaces security invariants/guardrails
  // without shadowing semantic capability/keyword/symbol hits needed for contract enforcement.
  if (entry.guardrailScopes && entry.guardrailScopes.length > 0) {
    const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
    for (const scope of entry.guardrailScopes) {
      const cmpScope = caseInsensitive ? scope.toLowerCase() : scope;
      for (const q of queryPaths) {
        if (!isProductionSourcePath(q)) continue;
        const cmpQ = caseInsensitive ? q.toLowerCase() : q;
        if (matchPosixGlobLinear(cmpScope, cmpQ)) {
          return `guardrail scope (${scope})`;
        }
      }
    }
  }

  return null;
}
