import fs from 'node:fs';
import path from 'node:path';
import { toPosixPath } from '../paths.js';
import { isProductionSourcePath } from '../review-planner/risk-rules.js';
import { matchPosixGlobLinear } from '../spec-guardrails-parser.js';
import type { SpecIndexEntry } from './types.js';

export const GENERIC_PATH_STOPWORDS = new Set([
  'src',
  'lib',
  'app',
  'index',
  'types',
  'type',
  'utils',
  'util',
  'test',
  'tests',
  'spec',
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

export function matchEntryAgainstTargets(
  entry: SpecIndexEntry,
  queryPaths: string[],
  normalizedTargets: string[],
  targetTokens: Set<string>,
  projectRoot: string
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
      entry.dirPrefixes.some((dp) => target.startsWith(dp.toLowerCase()))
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

  const capRawParts = capNorm.split(/[-./:]+/).filter(Boolean);
  const capParts = capRawParts.filter((p) => p.length >= 3 && !GENERIC_PATH_STOPWORDS.has(p));
  for (const cp of capParts) {
    if (!targetTokens.has(cp)) continue;
    if (isBlockedByCompetingSibling(capNorm, capRawParts, cp, rawPathSegments)) continue;
    return `module match ("${cp}")`;
  }

  const kwSet = new Set(entry.keywords.map((k) => k.toLowerCase()));
  for (const tok of targetTokens) {
    if (!kwSet.has(tok) || GENERIC_PATH_STOPWORDS.has(tok)) continue;
    if (isBlockedByCompetingSibling(capNorm, capRawParts, tok, rawPathSegments)) continue;
    return `spec keyword ("${tok}")`;
  }

  for (const target of normalizedTargets) {
    const abs = path.join(projectRoot, ...target.split('/'));
    if (!fs.existsSync(abs)) continue;
    try {
      const stat = fs.statSync(abs);
      if (!stat.isFile() || stat.size > 64 * 1024) continue;
      const content = fs.readFileSync(abs, 'utf8').toLowerCase();
      for (const kw of entry.keywords) {
        if (kw.length >= 6 && /^[a-z][a-z0-9_]+$/i.test(kw) && content.includes(kw.toLowerCase())) {
          return `symbol reference (\`${kw}\` in ${target})`;
        }
      }
    } catch {}
  }

  // Lowest-priority fallback: scoped guardrail match surfaces security invariants/guardrails
  // without shadowing semantic capability/keyword/symbol hits needed for contract enforcement.
  if (entry.guardrailScopes && entry.guardrailScopes.length > 0) {
    const isWin = process.platform === 'win32';
    for (const scope of entry.guardrailScopes) {
      const cmpScope = isWin ? scope.toLowerCase() : scope;
      for (const q of queryPaths) {
        if (!isProductionSourcePath(q)) continue;
        const cmpQ = isWin ? q.toLowerCase() : q;
        if (matchPosixGlobLinear(cmpScope, cmpQ)) {
          return `guardrail scope (${scope})`;
        }
      }
    }
  }

  return null;
}
