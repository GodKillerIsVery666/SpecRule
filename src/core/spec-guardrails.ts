import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MergedCommitRecord } from '../types.js';
import { loadConfig } from './config.js';
import {
  GIT_EMPTY_TREE_SHA,
  resolveGitProjectContext,
  resolveValidMergedCommits,
  resolveVerifiedBaselineDiffRange,
  toProjectRelPath
} from './git-commits.js';
import { stripCommentsPreservingLiterals } from './lexer.js';
import { getChangeDir, getLivingSpecsDir, toPosixPath } from './paths.js';
import { isProductionSourcePath } from './review-planner.js';
import {
  extractGuardrailRulesFromMarkdown,
  findFirstBoundedWindowMatch,
  isSafeGuardrailRegex,
  matchesInBoundedWindows,
  ruleMatchesFile,
  type GuardrailKind,
  type ParsedGuardrailRule
} from './spec-guardrails-parser.js';
import {
  collectLiveWorkingSpecGuardrails,
  formatActiveGuardrailsBannerLine,
  formatActiveGuardrailsContextLines,
  hasConservedMigratedRule,
  normalizeGuardrailRuleKey,
  readGitLivingSpecBlobsBatch,
  readSafeLivingSpecMarkdown,
  type ActiveGuardrailSummary
} from './spec-guardrails-migration.js';

export {
  formatActiveGuardrailsBannerLine,
  formatActiveGuardrailsContextLines,
  type ActiveGuardrailSummary
};
import { loadCachedStoreSpecs } from './stores.js';
import { readChangeMetadata } from './validator.js';

export { isSafeGuardrailRegex };

export type GuardrailViolationCode =
  | 'GUARDRAIL_VIOLATION'
  | 'FORBID_INVALID_RULE'
  | 'FORBID_RULE_TAMPER'
  | 'REQUIRE_VIOLATION'
  | 'REQUIRE_INVALID_RULE'
  | 'REQUIRE_RULE_TAMPER';

export interface ForbidGuardrailViolation {
  code: GuardrailViolationCode;
  source: string;
  rule: string;
  reason: string;
  file?: string;
  line?: number;
  message: string;
}

export interface ForbidGuardrailResult {
  ok: boolean;
  checkedRules: number;
  violations: ForbidGuardrailViolation[];
}

interface AddedDiffHunk {
  file: string;
  startLine: number;
  lines: string[];
}

function collectAddedProdDiffHunks(
  projectRoot: string,
  prodFiles: string[],
  options: {
    changeId?: string;
    baseSha?: string;
    baseTree?: string;
    mergedCommits?: readonly MergedCommitRecord[];
  } = {}
): { hunks: AddedDiffHunk[]; touchedProdFiles: string[] } {
  const hunks: AddedDiffHunk[] = [];
  const gitCtx = resolveGitProjectContext(projectRoot);
  const coveredFiles = new Set<string>();
  const touchedSet = new Set<string>();
  const hasMergedCommits = Boolean(options.mergedCommits && options.mergedCommits.length > 0);
  const baseline = resolveVerifiedBaselineDiffRange(projectRoot, options.changeId, {
    baseSha: options.baseSha,
    baseTree: options.baseTree,
    hasMergedCommits,
    gitCtx
  });

  const parseUnifiedZeroDiff = (rawDiff: string) => {
    let currentFile: string | null = null;
    let currentHunk: AddedDiffHunk | null = null;
    let curLine = 0;
    let inHunk = false;

    const flush = () => {
      if (currentHunk && currentHunk.lines.length > 0) hunks.push(currentHunk);
      currentHunk = null;
    };

    for (const rawLine of rawDiff.replace(/\r\n/g, '\n').split('\n')) {
      if (rawLine.startsWith('diff --git ')) {
        flush();
        currentFile = null;
        inHunk = false;
        continue;
      }
      if (!inHunk && rawLine.startsWith('+++ b/')) {
        flush();
        const gitRel = rawLine.slice(6).trim();
        const projRel = toProjectRelPath(gitRel, gitCtx.relPrefix);
        currentFile = projRel && isProductionSourcePath(projRel) ? projRel : null;
        if (currentFile) {
          coveredFiles.add(currentFile);
          touchedSet.add(currentFile);
        }
        continue;
      }
      if (rawLine.startsWith('@@ ')) {
        flush();
        const hm = rawLine.match(/\+(\d+)(?:,\d+)?/);
        curLine = hm ? Number(hm[1]) : 1;
        inHunk = true;
        continue;
      }
      if (!currentFile || !inHunk) continue;
      if (rawLine.startsWith('+')) {
        if (!currentHunk) currentHunk = { file: currentFile, startLine: curLine, lines: [] };
        currentHunk.lines.push(rawLine.slice(1));
        curLine++;
      } else {
        flush();
      }
    }
    flush();
  };

  if (gitCtx.isGit) {
    const diffArgSets: string[][] = gitCtx.hasHead
      ? [['-c', 'core.quotepath=false', 'diff', '-U0', '--no-ext-diff', '--no-textconv', 'HEAD']]
      : [
          ['-c', 'core.quotepath=false', 'diff', '-U0', '--no-ext-diff', '--no-textconv'],
          ['-c', 'core.quotepath=false', 'diff', '--cached', '-U0', '--no-ext-diff', '--no-textconv']
        ];
    if (baseline.diffArgs) {
      diffArgSets.push([
        '-c',
        'core.quotepath=false',
        'diff',
        '-U0',
        '--no-ext-diff',
        '--no-textconv',
        ...baseline.diffArgs
      ]);
    }
    for (const mc of resolveValidMergedCommits(projectRoot, options.mergedCommits)) {
      diffArgSets.push([
        '-c',
        'core.quotepath=false',
        'diff',
        '-U0',
        '--no-ext-diff',
        '--no-textconv',
        `${mc.baseSha}..${mc.mergeSha}`
      ]);
    }
    for (const args of diffArgSets) {
      try {
        const out = execFileSync('git', args, {
          cwd: projectRoot,
          encoding: 'utf8',
          maxBuffer: 20 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore']
        });
        if (out) parseUnifiedZeroDiff(out);
      } catch {
        // Skip unreachable diff range
      }
    }
  }

  let canonicalRootForUntracked = path.resolve(projectRoot);
  try {
    canonicalRootForUntracked = fs.realpathSync.native(canonicalRootForUntracked);
  } catch {
    // Keep resolved root
  }
  const normRootUntrackedCmp =
    process.platform === 'win32'
      ? canonicalRootForUntracked.toLowerCase()
      : canonicalRootForUntracked;

  for (const rel of prodFiles) {
    const clean = toPosixPath(rel).replace(/\\/g, '/').replace(/^\.\//, '');
    if (!clean || !isProductionSourcePath(clean)) continue;
    touchedSet.add(clean);
    if (coveredFiles.has(clean)) continue;
    const abs = path.resolve(projectRoot, ...clean.split('/'));
    try {
      const lst = fs.lstatSync(abs);
      if (lst.isSymbolicLink() || !lst.isFile()) continue;
      const realAbs = fs.realpathSync.native(abs);
      const cmpAbs = process.platform === 'win32' ? realAbs.toLowerCase() : realAbs;
      if (cmpAbs !== normRootUntrackedCmp && !cmpAbs.startsWith(normRootUntrackedCmp + path.sep)) {
        continue;
      }
      const content = fs.readFileSync(realAbs, 'utf8').replace(/\r\n/g, '\n');
      hunks.push({ file: clean, startLine: 1, lines: content.split('\n') });
    } catch {
      // Ignore unreadable or missing file
    }
  }

  return { hunks, touchedProdFiles: Array.from(touchedSet).sort() };
}

function hydrateBaselineOptionsFromMeta(
  projectRoot: string,
  options: {
    changeId?: string;
    baseSha?: string;
    baseTree?: string;
    mergedCommits?: readonly MergedCommitRecord[];
  }
): {
  changeId?: string;
  baseSha?: string;
  baseTree?: string;
  mergedCommits?: readonly MergedCommitRecord[];
} {
  if (!options.changeId) return options;
  if (options.baseSha !== undefined || options.baseTree !== undefined) return options;
  const changeDir = getChangeDir(projectRoot, options.changeId);
  if (!fs.existsSync(changeDir)) return options;
  try {
    const meta = readChangeMetadata(changeDir, options.changeId);
    return {
      ...options,
      baseSha: meta.baseSha,
      baseTree: meta.baseTree,
      mergedCommits: options.mergedCommits ?? meta.mergedCommits
    };
  } catch {
    return options;
  }
}

function invalidCodeFor(kind: GuardrailKind): 'FORBID_INVALID_RULE' | 'REQUIRE_INVALID_RULE' {
  return kind === 'require' ? 'REQUIRE_INVALID_RULE' : 'FORBID_INVALID_RULE';
}

function tamperCodeFor(kind: GuardrailKind): 'FORBID_RULE_TAMPER' | 'REQUIRE_RULE_TAMPER' {
  return kind === 'require' ? 'REQUIRE_RULE_TAMPER' : 'FORBID_RULE_TAMPER';
}

/**
 * Bidirectional mechanical guardrail engine enforcing BOTH:
 *  - `<!-- specrule-forbid: /regex/flags [in <glob>] | reason -->` (negative diff guard)
 *  - `<!-- specrule-require: /regex/flags in <glob> | reason -->` (positive scoped contract)
 */
export function checkForbidGuardrails(
  projectRoot: string,
  changedProdFiles: string[],
  rawOptions: {
    changeId?: string;
    baseSha?: string;
    baseTree?: string;
    mergedCommits?: readonly MergedCommitRecord[];
  } = {}
): ForbidGuardrailResult {
  const options = hydrateBaselineOptionsFromMeta(projectRoot, rawOptions);
  const config = loadConfig(projectRoot);
  const violations: ForbidGuardrailViolation[] = [];
  const compiledRules: ParsedGuardrailRule[] = [];

  const pushRuleOrInvalid = (r: ParsedGuardrailRule) => {
    if (r.regex) {
      compiledRules.push(r);
    } else {
      const code = invalidCodeFor(r.kind);
      violations.push({
        code,
        source: r.source,
        rule: r.rawDirective,
        reason: r.invalidReason ?? `Invalid specrule-${r.kind} rule`,
        message: `${code} (${r.source}): ${r.invalidReason ?? 'Invalid rule'} — ${r.rawDirective}`
      });
    }
  };

  // 1. Collect rules from read-only cached external stores (`specrule/.stores/`)
  const loadedStores = loadCachedStoreSpecs(projectRoot, config);
  for (const warn of loadedStores.warnings) {
    if (/STORE_CACHE_TAMPERED|STORE_SYMLINK_ESCAPE/i.test(warn)) {
      violations.push({
        code: 'FORBID_RULE_TAMPER',
        source: 'store:cache',
        rule: 'read-only store integrity',
        reason: warn,
        message: `FORBID_RULE_TAMPER (store:cache): ${warn}`
      });
    }
  }
  for (const spec of loadedStores.specs) {
    for (const r of extractGuardrailRulesFromMarkdown(spec.namespacedCapability, spec.markdown)) {
      pushRuleOrInvalid(r);
    }
  }

  // 2. Collect baseline rules from living specs at BOTH change anchor and HEAD
  const gitCtx = resolveGitProjectContext(projectRoot);
  const livingDir = getLivingSpecsDir(projectRoot);
  const checkedLivingCaps = new Set<string>();
  const hasMergedCommits = Boolean(options.mergedCommits && options.mergedCommits.length > 0);
  const baselineForRules = resolveVerifiedBaselineDiffRange(projectRoot, options.changeId, {
    baseSha: options.baseSha,
    baseTree: options.baseTree,
    hasMergedCommits,
    gitCtx
  });

  const normalizeRuleKey = normalizeGuardrailRuleKey;
  const liveWorkingSnapshot = collectLiveWorkingSpecGuardrails(projectRoot);

  if (gitCtx.isGit && !gitCtx.hasHead) {
    // Distinguish a legitimate unborn repo (no HEAD commit yet) from a corrupt HEAD whose commit/tree cannot be read
    const headRefCheck = spawnSync('git', ['rev-parse', '--verify', '-q', 'HEAD'], {
      cwd: gitCtx.repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    if (!headRefCheck.error && headRefCheck.status === 0) {
      violations.push({
        code: 'FORBID_RULE_TAMPER',
        source: 'git:HEAD',
        rule: 'HEAD living-spec guardrail baseline',
        reason: 'HEAD ref exists but commit/tree object could not be resolved',
        message:
          'FORBID_RULE_TAMPER (git:HEAD): HEAD ref exists but HEAD^{tree} could not be resolved (fail-closed).'
      });
    }
  } else if (gitCtx.isGit && gitCtx.hasHead) {
    const livingRel = gitCtx.relPrefix ? `${gitCtx.relPrefix}specrule/specs` : 'specrule/specs';
    const revsToCheck: string[] = [];
    const anchorRev =
      baselineForRules.anchorSha && baselineForRules.anchorSha !== GIT_EMPTY_TREE_SHA
        ? baselineForRules.anchorSha
        : baselineForRules.anchorTree && baselineForRules.anchorTree !== GIT_EMPTY_TREE_SHA
          ? baselineForRules.anchorTree
          : null;
    if (anchorRev && anchorRev !== gitCtx.headSha) revsToCheck.push(anchorRev);
    revsToCheck.push('HEAD');

    const seenCapRuleGlobal = new Map<string, Set<string>>();
    const seenTamperViolations = new Set<string>();

    for (const rev of revsToCheck) {
      try {
        const revBlobs = readGitLivingSpecBlobsBatch(gitCtx.repoRoot, rev, livingRel);
        for (const { gitPath, content: revMd } of revBlobs) {
          const projRel = toProjectRelPath(gitPath, gitCtx.relPrefix);
          if (!projRel) continue;
          const capMatch = projRel.match(/^specrule\/specs\/([^/]+)\/spec\.md$/);
          if (!capMatch) continue;
          const cap = capMatch[1]!;
          checkedLivingCaps.add(cap);

          const revRules = extractGuardrailRulesFromMarkdown(`spec:${cap}`, revMd);
          // Strictly validate every path segment (specrule/ -> specs/ -> <cap>/spec.md) is non-symlink & inside root!
          const workingMd = readSafeLivingSpecMarkdown(projectRoot, cap) ?? '';
          const workingRules = extractGuardrailRulesFromMarkdown(`spec:${cap}`, workingMd);
          // ONLY valid compiled working rules can satisfy baseline presence; an invalid/broken rule
          // MUST NEVER satisfy baseline tamper check OR get swallowed by `seenCapRuleKeys`!
          const workingValidRuleKeys = new Set(
            workingRules.filter((wr) => wr.regex !== null).map(normalizeRuleKey)
          );
          let seenCapRuleKeys = seenCapRuleGlobal.get(cap);
          if (!seenCapRuleKeys) {
            seenCapRuleKeys = new Set<string>();
            seenCapRuleGlobal.set(cap, seenCapRuleKeys);
          }

          for (const hr of revRules) {
            const rk = normalizeRuleKey(hr);
            const firstSeen = !seenCapRuleKeys.has(rk);
            seenCapRuleKeys.add(rk);
            const conservedHere = hr.regex !== null && workingValidRuleKeys.has(rk);
            const conservedByMigration =
              !conservedHere &&
              hr.regex !== null &&
              hasConservedMigratedRule(hr, liveWorkingSnapshot.allValidRules);
            if (hr.regex !== null && !conservedHere && !conservedByMigration) {
              const tamperKey = `${projRel}|${rk}`;
              if (!seenTamperViolations.has(tamperKey)) {
                seenTamperViolations.add(tamperKey);
                const tCode = tamperCodeFor(hr.kind);
                violations.push({
                  code: tCode,
                  source: hr.source,
                  rule: hr.rawDirective,
                  reason: `Baseline specrule-${hr.kind} guardrail was deleted or altered since change baseline`,
                  file: projRel,
                  message: `${tCode} (${projRel}): Baseline guardrail ${hr.rawDirective} was deleted or modified (if you just ran \`specrule sync --split\`, verify it is preserved verbatim in a target living spec or commit the split first).`
                });
              }
            }
            if (firstSeen) pushRuleOrInvalid(hr);
          }
          const seenInvalidWorking = new Set<string>();
          for (const wr of workingRules) {
            if (wr.regex === null) {
              const invKey = `${wr.kind}|${wr.rawDirective}`;
              if (!seenInvalidWorking.has(invKey)) {
                seenInvalidWorking.add(invKey);
                pushRuleOrInvalid(wr);
              }
              continue;
            }
            const wk = normalizeRuleKey(wr);
            if (seenCapRuleKeys.has(wk)) continue;
            seenCapRuleKeys.add(wk);
            pushRuleOrInvalid(wr);
          }
        }
      } catch (err) {
        if (rev === 'HEAD') {
          const detail = err instanceof Error ? err.message : String(err);
          violations.push({
            code: 'FORBID_RULE_TAMPER',
            source: 'git:HEAD',
            rule: 'HEAD living-spec guardrail baseline',
            reason: `Failed to read HEAD living-spec guardrail baseline: ${detail}`,
            message: `FORBID_RULE_TAMPER (git:HEAD): Failed to inspect HEAD living-spec guardrails (fail-closed): ${detail}`
          });
        }
        // Non-HEAD anchor failures fall through to HEAD & filesystem scan below
      }
    }
  }

  if (fs.existsSync(livingDir)) {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(livingDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.') || checkedLivingCaps.has(entry.name)) {
        continue;
      }
      const md = readSafeLivingSpecMarkdown(projectRoot, entry.name);
      if (md === null) continue;
      for (const r of extractGuardrailRulesFromMarkdown(`spec:${entry.name}`, md)) {
        pushRuleOrInvalid(r);
      }
    }
  }

  if (compiledRules.length === 0) {
    return { ok: violations.length === 0, checkedRules: 0, violations };
  }

  const forbidRules = compiledRules.filter((r) => r.kind === 'forbid');
  const requireRules = compiledRules.filter((r) => r.kind === 'require');
  const { hunks, touchedProdFiles } = collectAddedProdDiffHunks(projectRoot, changedProdFiles, options);

  // 3a. Scan added `+` production diff hunks for `specrule-forbid` hits
  if (forbidRules.length > 0) {
    for (const hunk of hunks) {
      const applicableForbid = forbidRules.filter((r) => ruleMatchesFile(r, hunk.file));
      if (applicableForbid.length === 0) continue;
      const ext = path.extname(hunk.file).toLowerCase();
      const commentStyle: 'python' | 'c-family' = ext === '.py' ? 'python' : 'c-family';
      const strippedBlock = stripCommentsPreservingLiterals(hunk.lines.join('\n'), commentStyle);

      for (const rule of applicableForbid) {
        if (!rule.regex) continue;
        const matchPos = findFirstBoundedWindowMatch(rule.regex, strippedBlock);
        if (matchPos !== -1) {
          const lineDelta = strippedBlock.slice(0, matchPos).split('\n').length - 1;
          const exactLine = hunk.startLine + lineDelta;
          violations.push({
            code: 'GUARDRAIL_VIOLATION',
            source: rule.source,
            rule: rule.rawDirective,
            reason: rule.reason,
            file: hunk.file,
            line: exactLine,
            message: `GUARDRAIL_VIOLATION [${rule.source}] ${hunk.file}:${exactLine} matched /${rule.pattern}/${rule.flags} — ${rule.reason}`
          });
        }
      }
    }
  }

  // 3b. Scan full comment-stripped content of touched production files matching `specrule-require` scopes
  if (requireRules.length > 0 && touchedProdFiles.length > 0) {
    let canonicalRoot = path.resolve(projectRoot);
    try {
      canonicalRoot = fs.realpathSync.native(canonicalRoot);
    } catch {
      // Keep resolved root
    }
    const normRootCmp =
      process.platform === 'win32' ? canonicalRoot.toLowerCase() : canonicalRoot;
    for (const relFile of touchedProdFiles) {
      const applicableRequire = requireRules.filter((r) => ruleMatchesFile(r, relFile));
      if (applicableRequire.length === 0) continue;
      const abs = path.resolve(projectRoot, ...relFile.split('/'));
      try {
        const lst = fs.lstatSync(abs);
        if (lst.isSymbolicLink()) {
          for (const rule of applicableRequire) {
            violations.push({
              code: 'REQUIRE_VIOLATION',
              source: rule.source,
              rule: rule.rawDirective,
              reason: `Symlinked production file cannot satisfy specrule-require — ${rule.reason}`,
              file: relFile,
              message: `REQUIRE_VIOLATION [${rule.source}] ${relFile} is a symlink (fail-closed) — ${rule.reason}`
            });
          }
          continue;
        }
        if (!lst.isFile()) continue;
        const realAbs = fs.realpathSync.native(abs);
        const cmpAbs = process.platform === 'win32' ? realAbs.toLowerCase() : realAbs;
        if (cmpAbs !== normRootCmp && !cmpAbs.startsWith(normRootCmp + path.sep)) {
          for (const rule of applicableRequire) {
            violations.push({
              code: 'REQUIRE_VIOLATION',
              source: rule.source,
              rule: rule.rawDirective,
              reason: `Production file resolves outside repository boundary — ${rule.reason}`,
              file: relFile,
              message: `REQUIRE_VIOLATION [${rule.source}] ${relFile} resolves outside repository boundary (fail-closed) — ${rule.reason}`
            });
          }
          continue;
        }
        const raw = fs.readFileSync(realAbs, 'utf8').replace(/\r\n/g, '\n');
        const ext = path.extname(relFile).toLowerCase();
        const commentStyle: 'python' | 'c-family' = ext === '.py' ? 'python' : 'c-family';
        const stripped = stripCommentsPreservingLiterals(raw, commentStyle);
        for (const rule of applicableRequire) {
          if (!rule.regex) continue;
          if (!matchesInBoundedWindows(rule.regex, stripped)) {
            violations.push({
              code: 'REQUIRE_VIOLATION',
              source: rule.source,
              rule: rule.rawDirective,
              reason: rule.reason,
              file: relFile,
              message: `REQUIRE_VIOLATION [${rule.source}] ${relFile} missing required /${rule.pattern}/${rule.flags} (scope: ${rule.scopes.join(', ')}) — ${rule.reason}`
            });
          }
        }
      } catch {
        // Deleted or unreadable file skipped cleanly
      }
    }
  }

  return {
    ok: violations.length === 0,
    checkedRules: compiledRules.length,
    violations
  };
}

/**
 * Collects valid compiled `specrule-forbid` & `specrule-require` directives from living specs
 * and cached read-only external stores for proactive upfront surfacing in Living-Spec Radar
 * (`specrule new`, `specrule context`, and `session-start`) BEFORE coding begins.
 * Passing an explicit empty `matchedCapabilities` Set without `targetPaths` returns `[]`
 * (never leaks unmatched specs); when `targetPaths` are provided, rules whose explicit scope
 * matches a target path (or global `forbid` rules on production targets) also surface cleanly.
 */
export function collectActiveGuardrailSummaries(
  projectRoot: string,
  matchedCapabilities?: ReadonlySet<string>,
  targetPaths?: readonly string[]
): ActiveGuardrailSummary[] {
  const cleanTargets = (targetPaths ?? [])
    .map((p) => toPosixPath(p.trim()).replace(/\\/g, '/').replace(/^\.\//, ''))
    .filter(Boolean);
  if (matchedCapabilities !== undefined && matchedCapabilities.size === 0 && cleanTargets.length === 0) {
    return [];
  }
  const prodTargets = cleanTargets.filter((p) => isProductionSourcePath(p));
  // Explicit targetPaths containing ONLY non-production files (e.g. docs/tests) never match production guardrails
  if (cleanTargets.length > 0 && prodTargets.length === 0) {
    return [];
  }
  const hasProdTarget = prodTargets.length > 0;
  const results: ActiveGuardrailSummary[] = [];
  const seen = new Set<string>();
  const config = loadConfig(projectRoot);

  const pushValid = (capability: string, source: string, markdown: string) => {
    const capMatched = matchedCapabilities === undefined || matchedCapabilities.has(capability);
    if (!capMatched && !hasProdTarget) {
      return;
    }
    for (const r of extractGuardrailRulesFromMarkdown(source, markdown)) {
      if (!r.regex) continue;
      if (hasProdTarget) {
        const matchesProdTarget =
          r.scopes.length > 0
            ? prodTargets.some((t) => ruleMatchesFile(r, t))
            : r.kind === 'forbid';
        // When explicit production targetPaths are queried, suppress scoped guardrails whose
        // `in <glob>` cannot possibly match ANY queried file (prevents cross-domain radar noise!)
        if (r.scopes.length > 0 && !matchesProdTarget) continue;
        if (!capMatched && !matchesProdTarget) continue;
      } else if (!capMatched) {
        continue;
      }
      const key = `${r.kind}|${capability}|/${r.pattern}/${r.flags}|${r.scopes.join(',')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        kind: r.kind,
        capability,
        source: r.source,
        pattern: r.pattern,
        flags: r.flags,
        scopes: r.scopes,
        reason: r.reason
      });
    }
  };

  const livingDir = getLivingSpecsDir(projectRoot);
  if (fs.existsSync(livingDir)) {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(livingDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
      const md = readSafeLivingSpecMarkdown(projectRoot, entry.name);
      if (md === null) continue;
      pushValid(entry.name, `spec:${entry.name}`, md);
    }
  }

  for (const spec of loadCachedStoreSpecs(projectRoot, config).specs) {
    pushValid(spec.namespacedCapability, spec.namespacedCapability, spec.markdown);
  }

  return results;
}
