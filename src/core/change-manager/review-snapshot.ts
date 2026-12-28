import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomically } from '../atomic-fs.js';
import { loadConfig } from '../config.js';
import { SpecRuleError } from '../errors.js';
import { computeArtifactsFingerprint } from '../fingerprint.js';
import { stripCommentsAndStrings } from '../lexer.js';
import { CHANGE_META_FILE, getChangeDir, getLivingSpecsDir, getSpecRuleRoot, toPosixPath } from '../paths.js';
import {
  countAssertionsInTestContent,
  extractTestBlocks,
  type TestBlockSnapshot
} from '../red-receipt.js';
import { isProductionSourcePath, isTestSourcePath } from '../review-planner.js';
import { countTestCases } from '../traceability.js';
import { readChangeMetadata } from '../validator.js';
import type { ReviewedWorkspaceSnapshot } from './types.js';

export const REVIEWED_SNAPSHOT_FILE = '.reviewed-snapshot.json';
export const SNAPSHOT_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  '.parcel-cache',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  '.vscode',
  '.idea',
  '.agents',
  '.claude',
  '.codex',
  '.cursor',
  '.windsurf',
  '.cline',
  '.roo',
  '.kilocode',
  '.trae',
  '.zcode',
  '.continue',
  '.augment',
  '.opencode',
  '.qoder',
  '.codebuddy',
  '.lingma',
  '.amazonq',
  '.gemini',
  'specrule'
]);

export const MAX_PROD_SNAPSHOT_BYTES = 256 * 1024;
export const MAX_TEST_SNAPSHOT_BYTES = 4 * 1024 * 1024;

export const SENSITIVE_CONFIG_REGEX =
  /^(?:(?:[^/]+\/)*\.(?:github|husky)\/|\.gitlab-ci\.ya?ml$|package\.json$|package-lock\.json$|pnpm-lock\.yaml$|yarn\.lock$|bun\.lockb?$|Dockerfile(?:\.[^/]+)?$|docker-compose[^/]*\.ya?ml$|Makefile$|tsconfig(?:\.[^/]+)?\.json$|vitest\.config\.[^/]+$|jest\.config\.[^/]+$|pyproject\.toml$|Cargo\.toml$|Cargo\.lock$|go\.mod$|go\.sum$)/i;

const TEST_SKIP_MARKER_RE =
  /\b(?:it|test|describe|suite|context)\s*\.\s*(?:skip|only|todo|skipIf|runIf)\b|\b(?:xit|xtest|xdescribe|fit|ftest|fdescribe)\s*\(|\{\s*(?:skip|only|todo)\s*:\s*(?!false\b|0\b|null\b|undefined\b)|@(?:unittest\.skip(?:If|Unless)?|pytest\.mark\.(?:skip|skipif|xfail)|Disabled|Ignore)\b|^[ \t]*@(?:skip|skipIf|skipUnless|xfail)\b|\b(?:self\.skipTest|pytest\.(?:skip|xfail)|t\.Skip(?:Now|f)?)\s*\(|#\[\s*ignore\b|\[(?:Fact|Theory)\s*\([^\]]*\bSkip\s*=/gm;

export function countTestSkipMarkers(content: string, relPath: string): number {
  const lower = relPath.toLowerCase();
  const style = lower.endsWith('.py') ? 'python' : 'c-family';
  // Strip comments AND string literal contents so string literals like `"it.skip"` never false-positive!
  const stripped = stripCommentsAndStrings(
    content.replace(/\r\n/g, '\n'),
    style,
    lower.endsWith('.rs')
  );
  const matches = stripped.match(TEST_SKIP_MARKER_RE);
  return matches ? matches.length : 0;
}

function describeSymlinkTarget(absPath: string): string {
  try {
    return fs.readlinkSync(absPath);
  } catch {
    return '<unreadable-symlink>';
  }
}

function hashFileOrMissing(absPath: string, missingTag: string): string {
  let lst: fs.Stats;
  try {
    lst = fs.lstatSync(absPath);
  } catch {
    return crypto.createHash('sha256').update(missingTag).digest('hex').slice(0, 16);
  }
  if (lst.isSymbolicLink()) {
    return crypto
      .createHash('sha256')
      .update(`SYMLINK:${missingTag}:${describeSymlinkTarget(absPath)}`)
      .digest('hex')
      .slice(0, 16);
  }
  if (!lst.isFile()) {
    return crypto.createHash('sha256').update(`NONFILE:${missingTag}`).digest('hex').slice(0, 16);
  }
  try {
    const raw = fs.readFileSync(absPath);
    return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
  } catch {
    return crypto.createHash('sha256').update(`UNREADABLE:${missingTag}`).digest('hex').slice(0, 16);
  }
}

function hashDirectoryTree(rootDir: string, emptyTag: string, extraFiles: string[] = []): string {
  const hash = crypto.createHash('sha256');
  const files: string[] = [];
  const symlinks: Array<{ rel: string; target: string }> = [];
  const baseParent = path.dirname(rootDir);

  let rootLst: fs.Stats | null = null;
  try {
    rootLst = fs.lstatSync(rootDir);
  } catch {
    rootLst = null;
  }

  if (rootLst) {
    if (rootLst.isSymbolicLink()) {
      symlinks.push({
        rel: toPosixPath(path.relative(baseParent, rootDir)),
        target: describeSymlinkTarget(rootDir)
      });
    } else if (rootLst.isDirectory()) {
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const abs = path.join(dir, entry.name);
          if (entry.isSymbolicLink()) {
            symlinks.push({
              rel: toPosixPath(path.relative(baseParent, abs)),
              target: describeSymlinkTarget(abs)
            });
          } else if (entry.isDirectory()) {
            walk(abs);
          } else if (entry.isFile()) {
            files.push(abs);
          }
        }
      };
      walk(rootDir);
    }
  }
  for (const extra of extraFiles) {
    try {
      const lst = fs.lstatSync(extra);
      if (lst.isSymbolicLink()) {
        symlinks.push({
          rel: toPosixPath(path.relative(baseParent, extra)),
          target: describeSymlinkTarget(extra)
        });
      } else if (lst.isFile()) {
        files.push(extra);
      }
    } catch {
      // Missing extra file
    }
  }
  if (files.length === 0 && symlinks.length === 0) {
    return hash.update(emptyTag).digest('hex').slice(0, 16);
  }
  files.sort((a, b) => toPosixPath(a).localeCompare(toPosixPath(b)));
  for (const abs of files) {
    const rel = toPosixPath(path.relative(baseParent, abs));
    const buf = fs.readFileSync(abs);
    hash.update(`${rel}\0`);
    hash.update(buf);
    hash.update('\0');
  }
  symlinks.sort((a, b) => a.rel.localeCompare(b.rel));
  for (const sym of symlinks) {
    hash.update(`SYMLINK\0${sym.rel}\0${sym.target}\0`);
  }
  return hash.digest('hex').slice(0, 16);
}

export function computeLivingSpecsHash(projectRoot: string): string {
  return hashDirectoryTree(getLivingSpecsDir(projectRoot), 'EMPTY_LIVING_SPECS');
}

export function computeStoresHash(projectRoot: string): string {
  const srRoot = getSpecRuleRoot(projectRoot);
  return hashDirectoryTree(
    path.join(srRoot, '.stores'),
    'EMPTY_STORES',
    [path.join(srRoot, 'stores.lock')]
  );
}

export function readRedReceiptIntegrity(changeDir: string): { present: boolean; sha256: string | null } {
  const redPath = path.join(changeDir, '.red-receipt.json');
  let lst: fs.Stats;
  try {
    lst = fs.lstatSync(redPath);
  } catch {
    return { present: false, sha256: null };
  }
  if (lst.isSymbolicLink()) {
    return { present: true, sha256: `SYMLINK:${describeSymlinkTarget(redPath)}` };
  }
  if (!lst.isFile()) {
    return { present: true, sha256: 'NONFILE' };
  }
  try {
    const sha = crypto.createHash('sha256').update(fs.readFileSync(redPath)).digest('hex');
    return { present: true, sha256: sha };
  } catch {
    return { present: true, sha256: null };
  }
}

const GOVERNANCE_SYMLINK_WATCH_NAMES = new Set([
  'specrule',
  '.claude',
  '.agents',
  '.husky',
  '.github'
]);

export function collectWorkspaceSnapshot(
  projectRoot: string,
  changeId?: string
): ReviewedWorkspaceSnapshot {
  const extraAssertionPatterns = loadConfig(projectRoot).verification.extraAssertionPatterns;
  const prodFiles: Record<string, string> = {};
  const testFiles: Record<
    string,
    {
      testCount: number;
      assertionCount: number;
      lineCount: number;
      skipCount?: number;
      blocks?: TestBlockSnapshot[];
    }
  > = {};
  const sensitiveFiles: Record<string, string> = {};
  const oversizedFiles: Record<string, { sha256: string; size: number; kind: 'prod' | 'test' | 'sensitive' }> = {};
  const symlinks: Record<string, string> = {};

  const walk = (currentDir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        if (SNAPSHOT_SKIP_DIRS.has(entry.name) && !GOVERNANCE_SYMLINK_WATCH_NAMES.has(entry.name)) {
          continue;
        }
        const abs = path.join(currentDir, entry.name);
        const rel = toPosixPath(path.relative(projectRoot, abs));
        symlinks[rel] = describeSymlinkTarget(abs);
        continue;
      }
      if (entry.isDirectory()) {
        if (SNAPSHOT_SKIP_DIRS.has(entry.name)) continue;
        walk(path.join(currentDir, entry.name));
      } else if (entry.isFile()) {
        const abs = path.join(currentDir, entry.name);
        const rel = toPosixPath(path.relative(projectRoot, abs));
        try {
          const stat = fs.statSync(abs);
          const isSensitive = SENSITIVE_CONFIG_REGEX.test(rel);
          const isTest = isTestSourcePath(rel);
          const isProd = !isTest && isProductionSourcePath(rel);

          if (isSensitive) {
            const sha = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
            sensitiveFiles[rel] = sha;
            if (stat.size > MAX_PROD_SNAPSHOT_BYTES) {
              oversizedFiles[rel] = { sha256: sha, size: stat.size, kind: 'sensitive' };
            }
          }

          if (isTest) {
            if (stat.size > MAX_TEST_SNAPSHOT_BYTES) {
              const sha = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
              oversizedFiles[rel] = { sha256: sha, size: stat.size, kind: 'test' };
            } else {
              const content = fs.readFileSync(abs, 'utf8');
              const scanOpts = { extraAssertionPatterns, filePath: rel };
              testFiles[rel] = {
                testCount: countTestCases(content, rel),
                assertionCount: countAssertionsInTestContent(content, scanOpts),
                lineCount: content.split(/\r?\n/).length,
                skipCount: countTestSkipMarkers(content, rel),
                blocks: extractTestBlocks(content, scanOpts)
              };
            }
          } else if (isProd) {
            if (stat.size > MAX_PROD_SNAPSHOT_BYTES) {
              const sha = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
              oversizedFiles[rel] = { sha256: sha, size: stat.size, kind: 'prod' };
            } else {
              prodFiles[rel] = fs.readFileSync(abs, 'utf8');
            }
          }
        } catch {
          // Ignore unreadable file
        }
      }
    }
  };

  walk(projectRoot);
  const changeDir = changeId ? getChangeDir(projectRoot, changeId) : null;
  const redInfo = changeDir ? readRedReceiptIntegrity(changeDir) : { present: false, sha256: null };
  let allowNoRedReasonAtReview = '';
  if (changeDir && changeId && fs.existsSync(path.join(changeDir, CHANGE_META_FILE))) {
    try {
      allowNoRedReasonAtReview =
        readChangeMetadata(changeDir, changeId).redEvidence?.allowNoRedReason?.trim() ?? '';
    } catch {
      allowNoRedReasonAtReview = '';
    }
  }
  const srRoot = getSpecRuleRoot(projectRoot);
  return {
    version: 2,
    counterVersion: 2,
    artifactsFingerprint: changeId ? computeArtifactsFingerprint(projectRoot, changeId) : '',
    livingSpecsHash: computeLivingSpecsHash(projectRoot),
    configHash: hashFileOrMissing(path.join(srRoot, 'config.yaml'), 'MISSING_CONFIG'),
    storesHash: computeStoresHash(projectRoot),
    specIndexHash: hashFileOrMissing(path.join(srRoot, 'spec-index.json'), 'MISSING_SPEC_INDEX'),
    redReceiptPresent: redInfo.present,
    redReceiptSha256: redInfo.sha256,
    allowNoRedReasonAtReview,
    prodFiles,
    testFiles,
    sensitiveFiles,
    oversizedFiles,
    symlinks
  };
}

export function saveReviewedWorkspaceSnapshot(projectRoot: string, changeDir: string): void {
  const snapPath = path.join(changeDir, REVIEWED_SNAPSHOT_FILE);
  try {
    if (fs.lstatSync(snapPath).isSymbolicLink()) {
      throw new SpecRuleError(
        'REVIEW_REFRESH_DENIED',
        `REVIEW_REFRESH_DENIED: Refusing to write review snapshot through symbolic link "${REVIEWED_SNAPSHOT_FILE}".`
      );
    }
  } catch (err) {
    if (err instanceof SpecRuleError) throw err;
    // Snapshot does not exist yet
  }
  try {
    const changeId = path.basename(changeDir);
    const snap = collectWorkspaceSnapshot(projectRoot, changeId);
    writeFileAtomically(snapPath, JSON.stringify(snap));
  } catch {
    // Fail-closed: never leave a stale prior snapshot behind if persisting the fresh snapshot fails
    try {
      if (!fs.lstatSync(snapPath).isSymbolicLink()) {
        fs.rmSync(snapPath, { force: true });
      }
    } catch {
      // Ignore cleanup error
    }
  }
}
