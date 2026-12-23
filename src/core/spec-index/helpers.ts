import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MergedCommitRecord } from '../../types.js';
import {
  parseGitDiffNameStatusZ,
  resolveGitProjectContext,
  resolveValidMergedCommits,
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

export function extractInvariantsAndKeywords(
  capability: string,
  markdown: string
): { invariants: string[]; keywords: string[] } {
  const parsed = parseLivingSpec(markdown);
  const explicitInvs = extractInvariantsFromMarkdown(markdown);
  const invariants: string[] = [...explicitInvs];
  const seenInv = new Set(explicitInvs.map((s) => normalizeInvariantKey(s)));
  const kwSet = new Set<string>();

  for (const part of capability.toLowerCase().split(/[-_./]+/)) {
    if (part.length >= 3) kwSet.add(part);
  }

  for (const req of parsed.requirements) {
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

    for (const token of req.name.toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/)) {
      if (token.length >= 3) kwSet.add(token);
    }
    const backticks = req.body.matchAll(/`([a-zA-Z0-9_./-]{3,})`/g);
    for (const m of backticks) {
      const raw = m[1]!.toLowerCase();
      kwSet.add(raw);
      for (const seg of raw.split(/[^a-z0-9]+/)) {
        if (seg.length >= 3) kwSet.add(seg);
      }
    }
  }

  for (const m of maskMarkdownFencedCodeBlocks(markdown).matchAll(/`((?:src|lib|app|packages?)\/[a-zA-Z0-9_./-]+)`/g)) {
    kwSet.add(m[1]!.toLowerCase());
  }

  return {
    invariants,
    keywords: Array.from(kwSet).sort()
  };
}

export function extractMentionedPathsFromText(text: string): string[] {
  const found = new Set<string>();
  for (const m of maskMarkdownFencedCodeBlocks(text).matchAll(
    /`((?:src|lib|app|packages?|server|client|api)\/[a-zA-Z0-9_./-]+\.[a-z0-9]+)`/g
  )) {
    const p = toPosixPath(m[1]!);
    if (isProductionSourcePath(p)) found.add(p);
  }
  return Array.from(found).sort();
}

export function collectGitTouchedFiles(
  projectRoot: string,
  mergedCommits?: readonly MergedCommitRecord[]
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
