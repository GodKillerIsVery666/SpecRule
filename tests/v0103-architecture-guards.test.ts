import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { auditCompetingPlanDirs } from '../src/core/validator.js';

const repoRoot = path.resolve(process.cwd());
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

const FACADE_EXPORT_SNAPSHOT: Record<string, string[]> = {
  'dist/core/git-commits.js': [
    'GIT_EMPTY_TREE_SHA',
    'MAX_MERGED_COMMITS',
    'MAX_MERGED_COMMIT_FILES',
    'captureChangeBaselineAnchor',
    'checkGitAncestor',
    'deleteChangeBaselineAnchor',
    'getAnchorRefName',
    'inspectMergedCommits',
    'isUnderDirPrefix',
    'isValidCommitSha',
    'normalizeCommitSha',
    'parseGitDiffNameStatusZ',
    'parseGitStatusPorcelainZ',
    'reanchorChangeBaseline',
    'resolveChangeBaselineDiffRange',
    'resolveGitProjectContext',
    'resolveGitRevSha',
    'resolveMergedCommitDirectGaps',
    'resolvePostMergeDirectDiffRange',
    'resolveValidMergedCommits',
    'resolveVerifiedBaselineDiffRange',
    'toProjectRelPath'
  ],
  'dist/core/red-receipt.js': [
    'LANGUAGE_DRIVERS',
    'MAX_BARE_SIBLING_WORKTREES',
    'RED_RECEIPT_FILE',
    'SHARED_MULTI_LANG_ASSERT_PATTERN_SOURCE',
    'classifyRedOutput',
    'computeProductionTokenFingerprint',
    'countAssertionsInTestContent',
    'diagnoseTrustedBaseRedSpecialization',
    'extractAssertionTokens',
    'extractExplicitTestFilesFromCommand',
    'extractTestBlocks',
    'findRegisteredSliceWorktreeMatchForRed',
    'getAllLanguageDrivers',
    'getLanguageDriverByExt',
    'getLanguageDriverById',
    'isExternalVitestNodeModulesBlocked',
    'isSafeTargetedRedTestCommand',
    'isStrictAppendOnlyBlockConserved',
    'loadRedReceipt',
    'parseGitWorktreeListPorcelain',
    'parseSafeTargetedRedCommand',
    'parseTrustedBaseRedSpecialization',
    'recordRedReceipt',
    'resolvePythonUnittestDottedTestFile',
    'verifyRedReceiptAtGreen',
    'verifyRedReceiptConservation'
  ],
  'dist/core/probe-runner.js': [
    'MAX_PROBE_ASSERTIONS',
    'MAX_PROBE_ATTEMPTS',
    'MAX_PROBE_CASES',
    'MAX_PROBE_FILES',
    'MAX_PROBE_LINES',
    'PROBES_DIR_NAME',
    'PROBE_RECEIPT_FILE',
    'buildStrictProbeActionGuidance',
    'computeChangeSpecHash',
    'detectProjectProbeLang',
    'listProbeFiles',
    'probeFileHint',
    'promoteChangeProbes',
    'runChangeProbes',
    'runProbes',
    'splitIdentifierWords',
    'verifyProbeReceiptConsistency'
  ],
  'dist/core/worktree-manager.js': [
    'checkChangeTouchGlobsConflict',
    'createChangeWorktree',
    'findTaskSliceConflicts',
    'getChangeWorktreeStatus',
    'globsPotentiallyOverlap',
    'inspectChangeActiveWorktrees',
    'isCurrentProjectInsideChangeWorktree',
    'isSafeBranchRef',
    'isSafeWorktreeToken',
    'listChangeWorktrees',
    'mergeChangeWorktree',
    'normalizeGlob',
    'parseTaskFileSlices',
    'pruneDeadWorktreeSlices',
    'removeChangeWorktree'
  ],
  'dist/core/change-manager.js': [
    'DEFAULT_STALE_CHANGE_DAYS',
    'abandonChange',
    'archiveChange',
    'createChange',
    'findArchivedChangeDir',
    'getChangeStaleDays',
    'getChangeSummary',
    'isBlockingDeferItem',
    'listActiveChangeIds',
    'listArchivedChangeIds',
    'listLivingSpecs',
    'migrateFromOpenSpec',
    'recordChangeReview',
    'refreshReviewAfterImportantFix',
    'syncChangeSpecs',
    'upgradeChangeMode'
  ],
  'dist/core/traceability.js': [
    'collectChangePriorityTestFiles',
    'collectChangeScenarios',
    'computeDiffToTestAudit',
    'countTestCases',
    'countTestCasesLegacyV1',
    'extractInvariantsFromMarkdown',
    'extractScenarioIdFromHeading',
    'extractScenarioIdsFromMarkdown',
    'isNegativeOrBoundaryScenario',
    'normalizeInvariantKey',
    'scanScenarioTraceability'
  ],
  'dist/core/review-planner.js': [
    'PYTHON_NO_PYTEST_PROBE_HINT',
    'REVIEW_BRIEF_FILE',
    'buildReviewBrief',
    'compareReviewTier',
    'computeReviewPlan',
    'detectBehaviorDomains',
    'hasStrictRiskSignal',
    'isHostPytestAvailable',
    'isProductionSourcePath',
    'isTestSourcePath',
    'matchesSimpleGlob',
    'maxReviewTier',
    'writeReviewBriefFile'
  ],
  'dist/core/spec-index.js': [
    'SPEC_INDEX_FILE',
    'checkForbidGuardrails',
    'checkLivingContractIntegrity',
    'collectActiveGuardrailSummaries',
    'findUncoveredSpecWarnings',
    'formatActiveGuardrailsBannerLine',
    'formatActiveGuardrailsContextLines',
    'getSpecIndexPath',
    'isSafeGuardrailRegex',
    'loadSpecIndex',
    'querySpecContext',
    'renderTopInvariantsBanner',
    'syncExternalStoresIntoSpecIndex',
    'updateSpecIndex',
    'validateChangeContractDirectives'
  ],
  'dist/core/validator.js': [
    'DEFAULT_STALE_CHANGE_DAYS',
    'auditCompetingPlanDirs',
    'buildCrossChangeConflictIndex',
    'findCrossChangeConflicts',
    'getChangeStaleDays',
    'listDeltaSpecCapabilities',
    'readChangeMetadata',
    'validateAll',
    'validateChange',
    'validateLivingSpec'
  ],
  'dist/adapters/installer.js': [
    'installToolAdapters',
    'isGitTrackedFile',
    'renderManagedInstructionBody',
    'resolveGitInfoExcludePath',
    'resolveGitRepoPrefix',
    'uninstallToolAdapters'
  ],
  'dist/commands/verify.js': ['runVerifyCommand'],
  'dist/commands/finish.js': ['runFinishCommand']
};

describe('v0.10.3 zero-cycle architecture guards, hook parity & release resilience', () => {
  it('[S1] enforces 0 runtime circular dependencies and 0 case-sensitive import mismatches via scripts/check-cycles.mjs', async () => {
    const scriptPath = path.join(repoRoot, 'scripts', 'check-cycles.mjs');
    expect(fs.existsSync(scriptPath), 'scripts/check-cycles.mjs must exist').toBe(true);

    const mod = (await import(pathToFileURL(scriptPath).href)) as {
      checkSourceCyclesAndImports: (root: string) => {
        ok: boolean;
        checkedFiles: number;
        checkedImports: number;
        cycles: string[][];
        caseMismatches: Array<{ file: string; specifier: string }>;
      };
    };

    const live = mod.checkSourceCyclesAndImports(repoRoot);
    expect(live.ok, JSON.stringify({ cycles: live.cycles, caseMismatches: live.caseMismatches })).toBe(true);
    expect(live.cycles).toEqual([]);
    expect(live.caseMismatches).toEqual([]);
    expect(live.checkedFiles).toBeGreaterThan(100);

    // Negative check 1: synthetic 2-file runtime cycle MUST fail non-zero
    const tmpCycle = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-cycle-')));
    tempDirs.push(tmpCycle);
    fs.mkdirSync(path.join(tmpCycle, 'src'), { recursive: true });
    fs.writeFileSync(path.join(tmpCycle, 'src', 'a.ts'), "import { b } from './b.js';\nexport const a = () => b;\n");
    fs.writeFileSync(path.join(tmpCycle, 'src', 'b.ts'), "import { a } from './a.js';\nexport const b = () => a;\n");
    const cycleCli = spawnSync(process.execPath, [scriptPath, '--root', tmpCycle], {
      cwd: repoRoot,
      encoding: 'utf8'
    });
    expect(cycleCli.status).not.toBe(0);
    expect(`${cycleCli.stdout}\n${cycleCli.stderr}`).toContain('src/a.ts');

    // Negative check 2: synthetic case-mismatch relative import MUST fail non-zero even on Windows/macOS
    const tmpCase = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-case-')));
    tempDirs.push(tmpCase);
    fs.mkdirSync(path.join(tmpCase, 'src'), { recursive: true });
    fs.writeFileSync(path.join(tmpCase, 'src', 'RealName.ts'), 'export const ok = 1;\n');
    fs.writeFileSync(path.join(tmpCase, 'src', 'caller.ts'), "import { ok } from './realname.js';\nexport const v = ok;\n");
    const caseCli = spawnSync(process.execPath, [scriptPath, '--root', tmpCase], {
      cwd: repoRoot,
      encoding: 'utf8'
    });
    expect(caseCli.status).not.toBe(0);
    expect(`${caseCli.stdout}\n${caseCli.stderr}`).toContain('./realname.js');
  });

  it('[S2] locks dist/ ESM runtime export snapshots and .d.ts declarations across all 12 modular facades', async () => {
    for (const [relJs, expectedExports] of Object.entries(FACADE_EXPORT_SNAPSHOT)) {
      const absJs = path.join(repoRoot, ...relJs.split('/'));
      const absDts = absJs.replace(/\.js$/, '.d.ts');
      expect(fs.existsSync(absJs), `${relJs} must exist in dist/`).toBe(true);
      expect(fs.existsSync(absDts), `${relJs.replace(/\.js$/, '.d.ts')} must exist in dist/`).toBe(true);
      const ns = await import(pathToFileURL(absJs).href);
      expect(Object.keys(ns).sort(), `Export snapshot drift in ${relJs}`).toEqual([...expectedExports].sort());
    }
  });

  it('[S3] preserves behavioral parity between hooks/pre-tool-guard.mjs and core competing-plan / read-only store rules', () => {
    const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-hook-parity-')));
    tempDirs.push(tmp);
    fs.mkdirSync(path.join(tmp, 'specrule'), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, 'specrule', 'config.yaml'),
      'version: 1\nlanguage: en\nworkflow:\n  guardMode: block\n',
      'utf8'
    );

    const hookPath = path.join(repoRoot, 'hooks', 'pre-tool-guard.mjs');
    const runHook = (relTarget: string) =>
      spawnSync(process.execPath, [hookPath, '--plain'], {
        cwd: tmp,
        encoding: 'utf8',
        input: JSON.stringify({
          tool_name: 'Write',
          tool_input: { file_path: path.join(tmp, ...relTarget.split('/')) }
        })
      });
    const runHookJson = (relTarget: string) =>
      spawnSync(process.execPath, [hookPath], {
        cwd: tmp,
        encoding: 'utf8',
        input: JSON.stringify({
          tool_name: 'Write',
          tool_input: { file_path: path.join(tmp, ...relTarget.split('/')) }
        })
      });

    const competingTargets = [
      'docs/plans/rogue.md',
      'docs/superplans/rogue.md',
      'openspec/changes/old/proposal.md'
    ];
    for (const rel of competingTargets) {
      const abs = path.join(tmp, ...rel.split('/'));
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, '# test\n', 'utf8');
      const res = runHook(rel);
      expect(res.status, `pre-tool-guard must block ${rel}`).not.toBe(0);
    }
    expect(auditCompetingPlanDirs(tmp).sort()).toEqual([...competingTargets].sort());

    for (const roRel of ['specrule/.stores/org/spec.md', 'specrule/stores.lock']) {
      const res = runHook(roRel);
      expect(res.status, `pre-tool-guard must block read-only store path ${roRel}`).not.toBe(0);
    }

    const allowed = runHook('specrule/changes/demo/proposal.md');
    expect(allowed.status, `pre-tool-guard must allow specrule/changes/ writes: ${allowed.stderr}`).toBe(0);

    const jsonDenied = runHookJson('docs/plans/rogue.md');
    expect(jsonDenied.status).toBe(0);
    expect(JSON.parse(jsonDenied.stdout).hookSpecificOutput?.permissionDecision).toBe('deny');
  });

  it('[S4] hardens release.yml against macOS queue contention, adds 700-line soft warning & locks v0.10.3 metadata', async () => {
    const releaseYml = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
    const ciYml = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'ci.yml'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version: string;
      scripts: Record<string, string>;
    };
    const plugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const market = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'marketplace.json'), 'utf8')
    ) as { metadata: { version: string }; plugins: Array<{ version: string }> };

    expect(pkg.scripts['lint:cycles']).toContain('check-cycles.mjs');
    expect(ciYml).toContain('npm run lint:cycles');
    expect(releaseYml).toContain('npm run lint:cycles');
    expect(releaseYml).toContain('workflow_dispatch:');
    expect(releaseYml).toContain('wait-for-ci:');
    expect(releaseYml).toContain('concurrency:');
    expect(releaseYml).toContain('needs: wait-for-ci');
    expect(releaseYml).toMatch(/needs:\s*(?:\[[^\]]*\bverify\b[^\]]*\]|verify\b)/);
    expect(releaseYml).toContain('ubuntu-latest');
    expect(releaseYml).toContain('macos-latest');
    expect(releaseYml).toContain('windows-latest');

    // Soft 700-line warning check in scripts/check-file-size.mjs (must warn without failing <=800)
    const sizeGuard = (await import(pathToFileURL(path.join(repoRoot, 'scripts', 'check-file-size.mjs')).href)) as {
      checkFileSizes: (root: string, maxLines?: number) => {
        ok: boolean;
        warnings?: Array<{ rel: string; lines: number; warnLines: number; ceiling: number }>;
      };
    };
    const tmpWarn = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-softwarn-')));
    tempDirs.push(tmpWarn);
    fs.mkdirSync(path.join(tmpWarn, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpWarn, 'src', 'approaching.ts'),
      Array.from({ length: 720 }, (_, i) => `export const x${i} = ${i};`).join('\n') + '\n',
      'utf8'
    );
    const warnRes = sizeGuard.checkFileSizes(tmpWarn, 800);
    expect(warnRes.ok).toBe(true);
    expect(Array.isArray(warnRes.warnings)).toBe(true);
    expect(warnRes.warnings!.some((w) => w.rel === 'src/approaching.ts' && w.lines === 720)).toBe(true);

    // Forward-compatible v0.10.3+ version parity lock + CHANGELOG entry
    expect(pkg.version).toMatch(/^0\.(?:10\.(?:[3-9]|\d{2,})|(?:1[1-9]|[2-9]\d)\.\d+)$/);
    expect(plugin.version).toBe(pkg.version);
    expect(market.metadata.version).toBe(pkg.version);
    expect(market.plugins[0]?.version).toBe(pkg.version);

    const changelog = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain('## [0.10.3]');
  });
});
