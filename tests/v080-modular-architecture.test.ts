import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as changeManager from '../src/core/change-manager.js';
import * as probeRunner from '../src/core/probe-runner.js';
import * as redReceipt from '../src/core/red-receipt.js';
import * as traceability from '../src/core/traceability.js';
import * as worktreeManager from '../src/core/worktree-manager.js';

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

describe('v0.8.0 modular architecture, thin facades, LanguageDriver & CI file-size guard', () => {
  it('[S1] preserves all public facade exports across the 5 decomposed core modules and exposes the 8-language LanguageDriver registry', async () => {
    // 1. Verify all 5 core modules keep their full public API surface intact via thin facades
    for (const fn of [
      'computeProductionTokenFingerprint',
      'extractAssertionTokens',
      'countAssertionsInTestContent',
      'extractTestBlocks',
      'isStrictAppendOnlyBlockConserved',
      'classifyRedOutput',
      'resolvePythonUnittestDottedTestFile',
      'extractExplicitTestFilesFromCommand',
      'parseGitWorktreeListPorcelain',
      'parseSafeTargetedRedCommand',
      'parseTrustedBaseRedSpecialization',
      'isSafeTargetedRedTestCommand',
      'isExternalVitestNodeModulesBlocked',
      'findRegisteredSliceWorktreeMatchForRed',
      'recordRedReceipt',
      'loadRedReceipt',
      'verifyRedReceiptAtGreen',
      'verifyRedReceiptConservation'
    ] as const) {
      expect(typeof (redReceipt as Record<string, unknown>)[fn], `red-receipt.${fn}`).toBe('function');
    }

    for (const fn of [
      'listProbeFiles',
      'verifyProbeReceiptConsistency',
      'computeChangeSpecHash',
      'probeFileHint',
      'detectProjectProbeLang',
      'splitIdentifierWords',
      'runChangeProbes',
      'runProbes',
      'promoteChangeProbes'
    ] as const) {
      expect(typeof (probeRunner as Record<string, unknown>)[fn], `probe-runner.${fn}`).toBe('function');
    }

    for (const fn of [
      'isSafeWorktreeToken',
      'isSafeBranchRef',
      'normalizeGlob',
      'globsPotentiallyOverlap',
      'parseTaskFileSlices',
      'findTaskSliceConflicts',
      'checkChangeTouchGlobsConflict',
      'pruneDeadWorktreeSlices',
      'createChangeWorktree',
      'listChangeWorktrees',
      'getChangeWorktreeStatus',
      'mergeChangeWorktree',
      'isCurrentProjectInsideChangeWorktree',
      'inspectChangeActiveWorktrees',
      'removeChangeWorktree'
    ] as const) {
      expect(typeof (worktreeManager as Record<string, unknown>)[fn], `worktree-manager.${fn}`).toBe('function');
    }

    for (const fn of [
      'createChange',
      'listActiveChangeIds',
      'abandonChange',
      'listArchivedChangeIds',
      'findArchivedChangeDir',
      'listLivingSpecs',
      'getChangeSummary',
      'isBlockingDeferItem',
      'recordChangeReview',
      'refreshReviewAfterImportantFix',
      'upgradeChangeMode',
      'archiveChange',
      'syncChangeSpecs',
      'migrateFromOpenSpec'
    ] as const) {
      expect(typeof (changeManager as Record<string, unknown>)[fn], `change-manager.${fn}`).toBe('function');
    }

    for (const fn of [
      'extractScenarioIdFromHeading',
      'extractScenarioIdsFromMarkdown',
      'isNegativeOrBoundaryScenario',
      'normalizeInvariantKey',
      'extractInvariantsFromMarkdown',
      'collectChangeScenarios',
      'collectChangePriorityTestFiles',
      'scanScenarioTraceability',
      'countTestCasesLegacyV1',
      'countTestCases',
      'computeDiffToTestAudit'
    ] as const) {
      expect(typeof (traceability as Record<string, unknown>)[fn], `traceability.${fn}`).toBe('function');
    }

    // 2. Verify table-driven 8-language LanguageDriver registry exists & covers all 8 languages
    const driverModPath = path.join(repoRoot, 'src', 'core', 'red-receipt', 'language-drivers.ts');
    expect(fs.existsSync(driverModPath), 'language-drivers.ts must exist').toBe(true);
    const driverMod = await import('../src/core/red-receipt/language-drivers.js');
    const drivers = driverMod.getAllLanguageDrivers();
    const ids = drivers.map((d: { id: string }) => d.id).sort();
    expect(ids).toEqual(['cpp', 'csharp', 'go', 'java', 'js', 'kotlin', 'python', 'rust']);
    expect(driverMod.getLanguageDriverByExt('.py')?.id).toBe('python');
    expect(driverMod.getLanguageDriverByExt('.rs')?.id).toBe('rust');
    expect(driverMod.getLanguageDriverByExt('.cs')?.id).toBe('csharp');
    expect(driverMod.getLanguageDriverByExt('.java')?.id).toBe('java');
    expect(driverMod.getLanguageDriverByExt('.kt')?.id).toBe('kotlin');
    expect(driverMod.getLanguageDriverByExt('.cpp')?.id).toBe('cpp');
    expect(driverMod.getLanguageDriverByExt('.go')?.id).toBe('go');
    expect(driverMod.getLanguageDriverByExt('.ts')?.id).toBe('js');

    // 3. Invariant: zero native / WASM runtime dependencies in package.json
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const depNames = Object.keys(pkg.dependencies ?? {});
    expect(depNames.some((d) => /tree-sitter|wasm|native|node-gyp/i.test(d))).toBe(false);
  });

  it('[S2] enforces <=800-line modular budget via scripts/check-file-size.mjs and rejects oversized source files', () => {
    const scriptPath = path.join(repoRoot, 'scripts', 'check-file-size.mjs');
    expect(fs.existsSync(scriptPath), 'scripts/check-file-size.mjs must exist').toBe(true);

    // 1. All 5 refactored core facades & every file under their submodule dirs MUST be <=800 lines
    for (const coreName of [
      'red-receipt',
      'probe-runner',
      'worktree-manager',
      'change-manager',
      'traceability'
    ]) {
      const facadePath = path.join(repoRoot, 'src', 'core', `${coreName}.ts`);
      const facadeLines = fs.readFileSync(facadePath, 'utf8').split(/\r?\n/).length;
      expect(facadeLines, `${coreName}.ts thin facade must be <=120 lines`).toBeLessThanOrEqual(120);

      const subDir = path.join(repoRoot, 'src', 'core', coreName);
      expect(fs.existsSync(subDir), `src/core/${coreName}/ submodule dir must exist`).toBe(true);
      const subFiles = fs.readdirSync(subDir).filter((f) => f.endsWith('.ts'));
      expect(subFiles.length, `src/core/${coreName}/ must contain >=3 cohesive submodules`).toBeGreaterThanOrEqual(3);
      for (const f of subFiles) {
        const lines = fs.readFileSync(path.join(subDir, f), 'utf8').split(/\r?\n/).length;
        expect(lines, `src/core/${coreName}/${f} must be <=800 lines`).toBeLessThanOrEqual(800);
      }
    }

    // 2. Live repo check passes exit 0
    const passRes = spawnSync(process.execPath, [scriptPath], { cwd: repoRoot, encoding: 'utf8' });
    expect(passRes.status, `check-file-size failed:\n${passRes.stdout}\n${passRes.stderr}`).toBe(0);

    // 3. Negative check: oversized 850-line file in isolated temp root MUST exit non-zero and cite the filename!
    const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-filesize-')));
    tempDirs.push(tmp);
    fs.mkdirSync(path.join(tmp, 'src', 'core'), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, 'src', 'core', 'too-big.ts'),
      Array.from({ length: 850 }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n',
      'utf8'
    );
    const failRes = spawnSync(process.execPath, [scriptPath, '--root', tmp], {
      cwd: repoRoot,
      encoding: 'utf8'
    });
    expect(failRes.status).not.toBe(0);
    expect(`${failRes.stdout}\n${failRes.stderr}`).toContain('too-big.ts');
    expect(`${failRes.stdout}\n${failRes.stderr}`).toContain('850');

    // 4. Verify CI workflow & package.json wire lint:size
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    expect(pkg.scripts?.['lint:size']).toContain('check-file-size.mjs');
    const ciYml = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ciYml).toContain('lint:size');
  });
});
