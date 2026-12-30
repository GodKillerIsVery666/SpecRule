import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MergedCommitRecord } from '../../types.js';
import {
  parseGitDiffNameStatusZ,
  resolveGitProjectContext,
  resolveMergedCommitDirectGaps,
  resolveValidMergedCommits,
  resolveVerifiedBaselineDiffRange,
  toProjectRelPath
} from '../git-commits.js';
import { getSpecRuleRoot, toPosixPath } from '../paths.js';
import {
  maskMarkdownCodeForInlineDirectives,
  maskMarkdownFencedCodeBlocks
} from '../markdown-fence.js';
import { isProductionSourcePath, isTestSourcePath } from '../review-planner/risk-rules.js';
import { parseLivingSpec } from '../spec-parser.js';
import { extractInvariantsFromMarkdown, normalizeInvariantKey } from '../traceability/spec-tags.js';
import { countTestCases } from '../traceability/test-counter.js';
import { GENERIC_PATH_STOPWORDS } from './matcher.js';
import { SPEC_INDEX_FILE, type SpecIndexFile } from './types.js';

export function getSpecIndexPath(projectRoot: string): string {
  return path.join(getSpecRuleRoot(projectRoot), SPEC_INDEX_FILE);
}

export function loadSpecIndex(projectRoot: string): SpecIndexFile {
  const indexPath = getSpecIndexPath(projectRoot);
  if (fs.existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(indexPath, 'utf8')
      ) as Partial<SpecIndexFile>;
      if (
        parsed &&
        parsed.version === 1 &&
        parsed.capabilities &&
        typeof parsed.capabilities === 'object'
      ) {
        return {
          version: 1,
          updatedAt:
            typeof parsed.updatedAt === 'string'
              ? parsed.updatedAt
              : new Date().toISOString(),
          capabilities: parsed.capabilities
        };
      }
    } catch {
      // Rebuild cleanly on corrupt JSON
    }
  }
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    capabilities: {}
  };
}

export function countTestsInFile(absPath: string): number {
  try {
    const content = fs.readFileSync(absPath, 'utf8');
    return countTestCases(content, absPath);
  } catch {
    return 0;
  }
}

export function extractDeclaredContractsFromSpec(markdown: string): string[] {
  const cleanedMd = maskMarkdownCodeForInlineDirectives(markdown);
  const found = new Set<string>();
  // 1. HTML comment binding: <!-- specrule-contracts: tests/a.test.ts, tests/b.test.ts -->
  for (const m of cleanedMd.matchAll(/<!--\s*specrule-contracts\s*:\s*([^>]+)-->/gi)) {
    for (const part of m[1]!.split(/[,\s]+/)) {
      const cleaned = toPosixPath(part.trim().replace(/^`|`$/g, ''));
      if (cleaned && isTestSourcePath(cleaned)) found.add(cleaned);
    }
  }
  // 2. `## Contracts` section bullet paths (use `(?![\s\S])` for JS EOF — `\Z` is PCRE only!)
  const secMatch = maskMarkdownFencedCodeBlocks(markdown).match(
    /^##\s+Contracts\b([\s\S]*?)(?=^##\s+|(?![\s\S]))/im
  );
  if (secMatch) {
    for (const m of secMatch[1]!.matchAll(/`?([a-zA-Z0-9_./-]+\.(?:test|spec)\.[a-z0-9]+|tests?\/[a-zA-Z0-9_./-]+)`?/gi)) {
      const cleaned = toPosixPath(m[1]!.trim());
      if (cleaned && isTestSourcePath(cleaned)) found.add(cleaned);
    }
  }
  return Array.from(found).sort();
}

export const MAX_KEYWORDS_PER_CAPABILITY = 48;

const KEYWORD_STOPWORDS = new Set([
  ...GENERIC_PATH_STOPWORDS,
  // Common English function/requirement words (strictly preserving domain terms like jwt/tax/api/sql/mcp/git/cli)
  'and', 'the', 'for', 'with', 'from', 'that', 'this', 'into', 'onto', 'over', 'under',
  'must', 'shall', 'should', 'not', 'all', 'any', 'are', 'was', 'were', 'been', 'has',
  'have', 'had', 'can', 'will', 'non', 'new', 'old', 'via', 'per', 'use', 'using', 'only',
  'when', 'then', 'given', 'also', 'but', 'its', 'out', 'off', 'too', 'more', 'most',
  // Generic code/repo terms, syntax keywords & file extensions (preserve real domain terms like lock/rust/python/java/cpp)
  'core', 'pkg', 'dist', 'build', 'specs', 'file', 'files', 'code', 'data', 'item', 'items',
  'export', 'import', 'return', 'default', 'function', 'class', 'interface', 'struct',
  'public', 'private', 'static', 'async', 'await', 'string', 'number', 'boolean', 'object',
  'invalid', 'valid',
  'mjs', 'cjs', 'jsx', 'tsx', 'mts', 'cts', 'json', 'yaml', 'yml', 'toml', 'txt', 'hpp'
]);

const MIME_MEDIA_TYPE_RE =
  /^(?:application\/(?:json|xml|octet-stream|pdf|zip|gzip|x-[a-z0-9.+-]+|vnd\.[a-z0-9.+-]+|[a-z0-9.+-]+\+(?:json|xml|yaml))|text\/(?:plain|html|css|csv|javascript|xml|markdown|event-stream)|multipart\/[a-z0-9.+-]+|image\/(?:png|jpeg|jpg|gif|webp|svg\+xml|x-icon|bmp|avif)|audio\/(?:mpeg|ogg|wav|webm|aac|flac)|video\/(?:mp4|webm|ogg|quicktime)|font\/(?:woff|woff2|ttf|otf))$/i;
const PATH_ROOT_PREFIX_RE =
  /^(?:src|lib|libs|app|apps|pkg|pkgs|package|packages|crate|crates|cmd|internal|services?|server|client|api|tests?|scripts|specrule|docs|config|models?|hooks|bin)\//i;
const MENTIONED_PATH_PREFIX_RE =
  /`((?:src|lib|libs|app|apps|packages?|crates?|services?|server|client|api|cmd|internal)\/[a-zA-Z0-9_./-]+)`/g;
const MENTIONED_PROD_FILE_RE =
  /`((?:src|lib|libs|app|apps|packages?|crates?|services?|server|client|api|cmd|internal)\/[a-zA-Z0-9_./-]+\.[a-z0-9]+)`/g;

function looksLikeRepoFilePath(normRaw: string): boolean {
  if (normRaw.endsWith('/')) return true;
  if (/\.[a-z0-9]{1,8}$/i.test(normRaw)) return true;
  if ((normRaw.match(/\//g)?.length ?? 0) >= 2) return true;
  return PATH_ROOT_PREFIX_RE.test(normRaw);
}

function extractPathStemKeywordTokens(normPath: string): string[] {
  const segs = normPath.replace(/\/+$/, '').split('/').filter(Boolean);
  if (segs.length === 0) return [];
  const collectSeg = (seg: string): string[] =>
    seg
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3 && !isNoisyKeywordToken(t));
  const lastNoExt = segs[segs.length - 1]!.replace(/(?:\.(?:test|spec|d))?\.[a-z0-9]+$/i, '');
  const leafTokens = collectSeg(lastNoExt);
  if (leafTokens.length > 0) return leafTokens;
  for (let i = segs.length - 2; i >= 0; i--) {
    const parentTokens = collectSeg(segs[i]!);
    if (parentTokens.length > 0) return parentTokens;
  }
  return [];
}

function isNoisyKeywordToken(token: string): boolean {
  if (!token) return true;
  if (KEYWORD_STOPWORDS.has(token)) return true;
  if (/^\d[\d_.]*$/.test(token)) return true;
  if (/^0x[0-9a-f]{4,}$/i.test(token)) return true;
  if (/^[0-9a-f]{16,}$/i.test(token)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) return true;
  return false;
}

export function extractInvariantsAndKeywords(
  capability: string,
  markdown: string
): { invariants: string[]; keywords: string[] } {
  const parsed = parseLivingSpec(markdown);
  const explicitInvs = extractInvariantsFromMarkdown(markdown);
  const hasExplicitInvariants = explicitInvs.length > 0;
  const invariants: string[] = [...explicitInvs];
  const seenInv = new Set(explicitInvs.map((s) => normalizeInvariantKey(s)));
  const primaryKw = new Set<string>();
  const headingKw = new Set<string>();
  const bodyKw = new Set<string>();
  const addTo = (bucket: Set<string>, token: string): void => {
    const clean = token.trim().toLowerCase();
    if (clean.length < 3 || isNoisyKeywordToken(clean)) return;
    bucket.add(clean);
  };

  for (const part of capability.toLowerCase().split(/[-_./]+/)) {
    addTo(primaryKw, part);
  }

  for (const req of parsed.requirements) {
    // Only fall back to Requirement summaries when a legacy living spec defines 0 explicit `### Invariant:` headings
    if (!hasExplicitInvariants) {
      const firstNonEmpty = req.body
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith('####') && !l.startsWith('<!--'));
      const compact = firstNonEmpty
        ? firstNonEmpty.length > 140
          ? `${firstNonEmpty.slice(0, 137)}...`
          : firstNonEmpty
        : '';
      const line = compact ? `${req.name}: ${compact}` : req.name;
      const normLine = normalizeInvariantKey(line);
      if (!seenInv.has(normLine)) {
        invariants.push(line);
        seenInv.add(normLine);
      }
    }

    for (const token of req.name.toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/)) {
      addTo(headingKw, token);
    }
    const backticks = maskMarkdownFencedCodeBlocks(req.body).matchAll(/`([a-zA-Z0-9_./\\@-]{3,})`/g);
    for (const m of backticks) {
      const raw = m[1]!.toLowerCase();
      if (MIME_MEDIA_TYPE_RE.test(raw)) continue;
      if (raw.startsWith('@') && raw.includes('/')) {
        addTo(bodyKw, raw);
        continue;
      }
      if (raw.includes('/') || raw.includes('\\')) {
        const normPath = toPosixPath(raw).replace(/^\.\//, '');
        if (normPath.includes('..') || normPath.startsWith('/')) continue;
        if (looksLikeRepoFilePath(normPath)) {
          addTo(bodyKw, normPath);
          for (const segTok of extractPathStemKeywordTokens(normPath)) {
            addTo(bodyKw, segTok);
          }
          continue;
        }
      }
      addTo(bodyKw, raw);
      for (const seg of raw.split(/[^a-z0-9]+/)) {
        addTo(bodyKw, seg);
      }
    }
  }

  for (const m of maskMarkdownFencedCodeBlocks(markdown).matchAll(MENTIONED_PATH_PREFIX_RE)) {
    const rawPath = m[1]!;
    if (rawPath.includes('..') || rawPath.startsWith('/')) continue;
    addTo(primaryKw, rawPath);
  }

  const capped: string[] = [];
  const seenKw = new Set<string>();
  for (const tier of [primaryKw, headingKw, bodyKw]) {
    for (const kw of Array.from(tier).sort()) {
      if (seenKw.has(kw)) continue;
      seenKw.add(kw);
      capped.push(kw);
      if (capped.length >= MAX_KEYWORDS_PER_CAPABILITY) break;
    }
    if (capped.length >= MAX_KEYWORDS_PER_CAPABILITY) break;
  }

  return {
    invariants,
    keywords: capped.sort()
  };
}

export function extractMentionedPathsFromText(text: string): string[] {
  const found = new Set<string>();
  for (const m of maskMarkdownFencedCodeBlocks(text).matchAll(MENTIONED_PROD_FILE_RE)) {
    const p = toPosixPath(m[1]!);
    if (isProductionSourcePath(p)) found.add(p);
  }
  return Array.from(found).sort();
}

export function collectGitTouchedFiles(
  projectRoot: string,
  mergedCommits?: readonly MergedCommitRecord[],
  baselineOptions?: { changeId?: string; baseSha?: string; baseTree?: string }
): {
  paths: string[];
  aliases: string[];
  testFiles: string[];
} {
  const paths = new Set<string>();
  const aliases = new Set<string>();
  const testFiles = new Set<string>();

  const gitCtx = resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit) {
    return { paths: [], aliases: [], testFiles: [] };
  }
  const hasHead = gitCtx.hasHead;

  const validMergedCommits = resolveValidMergedCommits(projectRoot, mergedCommits);
  const diffArgSets: string[][] = hasHead
    ? [['-c', 'core.quotepath=false', 'diff', '--name-status', '-M', '-z', 'HEAD']]
    : [
        ['-c', 'core.quotepath=false', 'diff', '--name-status', '-M', '-z'],
        ['-c', 'core.quotepath=false', 'diff', '--cached', '--name-status', '-M', '-z']
      ];
  if (baselineOptions && (baselineOptions.changeId || baselineOptions.baseSha || baselineOptions.baseTree)) {
    try {
      const baseline = resolveVerifiedBaselineDiffRange(projectRoot, baselineOptions.changeId, {
        baseSha: baselineOptions.baseSha,
        baseTree: baselineOptions.baseTree,
        hasMergedCommits: validMergedCommits.length > 0,
        gitCtx
      });
      if (validMergedCommits.length > 0) {
        const gaps = resolveMergedCommitDirectGaps(projectRoot, baseline, validMergedCommits);
        for (const extra of [
          ...(gaps.preMergeDiffArgs ? [gaps.preMergeDiffArgs] : []),
          ...(gaps.postMergeDiffArgs ? [gaps.postMergeDiffArgs] : [])
        ]) {
          diffArgSets.push(['-c', 'core.quotepath=false', 'diff', '--name-status', '-M', '-z', ...extra]);
        }
      } else if (baseline.diffArgs) {
        diffArgSets.push(['-c', 'core.quotepath=false', 'diff', '--name-status', '-M', '-z', ...baseline.diffArgs]);
      }
    } catch {
      // Non-fatal fallback for unanchored or degraded baseline
    }
  }
  for (const mc of validMergedCommits) {
    diffArgSets.push([
      '-c',
      'core.quotepath=false',
      'diff',
      '--name-status',
      '-M',
      '-z',
      `${mc.baseSha}..${mc.mergeSha}`
    ]);
  }

  for (const args of diffArgSets) {
    try {
      const raw = execFileSync('git', args, {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 5 * 1024 * 1024
      });
      for (const entry of parseGitDiffNameStatusZ(raw)) {
        const newPath = toProjectRelPath(entry.path, gitCtx.relPrefix);
        if (!newPath) continue;
        if (entry.status.startsWith('R') && entry.oldPath) {
          const oldPath = toProjectRelPath(entry.oldPath, gitCtx.relPrefix);
          if (isProductionSourcePath(newPath)) {
            paths.add(newPath);
            if (oldPath) aliases.add(oldPath);
          } else if (isTestSourcePath(newPath)) {
            testFiles.add(newPath);
          }
        } else {
          if (isProductionSourcePath(newPath)) {
            paths.add(newPath);
          } else if (isTestSourcePath(newPath) && !entry.status.startsWith('D')) {
            testFiles.add(newPath);
          }
        }
      }
    } catch {
      // Ignore git diff error
    }
  }

  try {
    const raw = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '-z'],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 5 * 1024 * 1024
      }
    );
    for (const rel of raw.split('\0').filter(Boolean)) {
      const posix = toPosixPath(rel);
      if (isProductionSourcePath(posix)) paths.add(posix);
      else if (isTestSourcePath(posix)) testFiles.add(posix);
    }
  } catch {
    // Ignore
  }

  return {
    paths: Array.from(paths).sort(),
    aliases: Array.from(aliases).sort(),
    testFiles: Array.from(testFiles).sort()
  };
}

export function computeDirPrefixes(paths: string[]): string[] {
  const dirs = new Set<string>();
  for (const rel of paths) {
    const dir = path.posix.dirname(rel);
    if (dir && dir !== '.' && dir !== 'src' && dir !== 'lib') {
      dirs.add(`${dir}/`);
    }
  }
  return Array.from(dirs).sort();
}
