import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as installerMod from '../src/adapters/installer.js';
import * as finishMod from '../src/commands/finish.js';
import * as verifyMod from '../src/commands/verify.js';
import * as reviewPlannerMod from '../src/core/review-planner.js';
import * as specIndexMod from '../src/core/spec-index.js';
import * as validatorMod from '../src/core/validator.js';

const repoRoot = path.resolve(process.cwd());

function countLines(absPath: string): number {
  const normalized = fs.readFileSync(absPath, 'utf8').replace(/\r\n/g, '\n');
  const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  return trimmed.length === 0 ? 0 : trimmed.split('\n').length;
}

describe('v0.10.2 zero-behavior-change decomposition: zero legacy src/ file-size ratchets', () => {
  it('[S1] removes all 6 legacy src/ ceilings from check-file-size.mjs and enforces 100% src/ <= 800 lines with thin facades', async () => {
    const scriptSrc = fs.readFileSync(path.join(repoRoot, 'scripts', 'check-file-size.mjs'), 'utf8');
    const ratchetMatch = scriptSrc.match(/const LEGACY_RATCHET_CEILINGS\s*=\s*\{([\s\S]*?)\};/);
    expect(ratchetMatch).not.toBeNull();
    const ratchetBody = ratchetMatch![1] ?? '';

    // Zero `src/` entries may remain in LEGACY_RATCHET_CEILINGS; only standalone `hooks/pre-tool-guard.mjs` stays
    expect(ratchetBody).not.toMatch(/['"]src\//);
    expect(ratchetBody).toContain("'hooks/pre-tool-guard.mjs'");

    const sizeGuard = (await import('../scripts/check-file-size.mjs')) as {
      checkFileSizes: (root: string, maxLines?: number) => {
        ok: boolean;
        checked: number;
        maxModularLines: number;
        violations: Array<{ rel: string; lines: number; ceiling: number }>;
      };
    };
    const res = sizeGuard.checkFileSizes(repoRoot, 800);
    expect(res.ok, JSON.stringify(res.violations)).toBe(true);
    expect(res.maxModularLines).toBeLessThanOrEqual(800);

    // All 6 decomposed files must now be thin facades (<= 80 lines each)
    const facades = [
      'src/core/review-planner.ts',
      'src/core/spec-index.ts',
      'src/adapters/installer.ts',
      'src/commands/verify.ts',
      'src/core/validator.ts',
      'src/commands/finish.ts'
    ];
    for (const rel of facades) {
      const lines = countLines(path.join(repoRoot, ...rel.split('/')));
      expect(lines, `Facade ${rel} should be <= 80 lines, got ${lines}`).toBeLessThanOrEqual(80);
    }
  });

  it('[S2] preserves 100% backward-compatible runtime exports across all 6 decomposed facades', () => {
    for (const fn of [
      'compareReviewTier',
      'maxReviewTier',
      'detectBehaviorDomains',
      'matchesSimpleGlob',
      'isProductionSourcePath',
      'isTestSourcePath',
      'hasStrictRiskSignal',
      'computeReviewPlan',
      'isHostPytestAvailable',
      'buildReviewBrief',
      'writeReviewBriefFile'
    ] as const) {
      expect(typeof (reviewPlannerMod as Record<string, unknown>)[fn], `review-planner.${fn}`).toBe(
        'function'
      );
    }
    expect(typeof reviewPlannerMod.PYTHON_NO_PYTEST_PROBE_HINT).toBe('string');
    expect(typeof reviewPlannerMod.REVIEW_BRIEF_FILE).toBe('string');

    for (const fn of [
      'getSpecIndexPath',
      'loadSpecIndex',
      'validateChangeContractDirectives',
      'updateSpecIndex',
      'syncExternalStoresIntoSpecIndex',
      'querySpecContext',
      'checkLivingContractIntegrity',
      'renderTopInvariantsBanner',
      'findUncoveredSpecWarnings'
    ] as const) {
      expect(typeof (specIndexMod as Record<string, unknown>)[fn], `spec-index.${fn}`).toBe(
        'function'
      );
    }
    expect(typeof specIndexMod.SPEC_INDEX_FILE).toBe('string');

    for (const fn of [
      'resolveGitInfoExcludePath',
      'resolveGitRepoPrefix',
      'isGitTrackedFile',
      'installToolAdapters',
      'uninstallToolAdapters'
    ] as const) {
      expect(typeof (installerMod as Record<string, unknown>)[fn], `installer.${fn}`).toBe(
        'function'
      );
    }

    expect(typeof verifyMod.runVerifyCommand).toBe('function');
    expect(typeof finishMod.runFinishCommand).toBe('function');

    for (const fn of [
      'getChangeStaleDays',
      'listDeltaSpecCapabilities',
      'readChangeMetadata',
      'auditCompetingPlanDirs',
      'buildCrossChangeConflictIndex',
      'findCrossChangeConflicts',
      'validateChange',
      'validateLivingSpec',
      'validateAll'
    ] as const) {
      expect(typeof (validatorMod as Record<string, unknown>)[fn], `validator.${fn}`).toBe(
        'function'
      );
    }
    expect(typeof validatorMod.DEFAULT_STALE_CHANGE_DAYS).toBe('number');
  });

  it('[S3] locks v0.10.2 version metadata and ARCHITECTURE.md zero-legacy-src documentation', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version: string;
    };
    const plugin = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')
    ) as { version: string };
    const market = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'marketplace.json'), 'utf8')
    ) as { metadata: { version: string }; plugins: Array<{ version: string }> };

    expect(pkg.version).toMatch(/^0\.(?:10\.(?:[2-9]|\d{2,})|(?:1[1-9]|[2-9]\d)\.\d+)$/);
    expect(plugin.version).toBe(pkg.version);
    expect(market.metadata.version).toBe(pkg.version);
    expect(market.plugins[0]?.version).toBe(pkg.version);

    const changelog = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain('## [0.10.2]');

    const archMd = fs.readFileSync(path.join(repoRoot, 'ARCHITECTURE.md'), 'utf8');
    expect(archMd).toContain('review-planner/');
    expect(archMd).toContain('spec-index/');
    expect(archMd).toContain('validator/');
    expect(archMd).toContain('installer/');
  });
});
