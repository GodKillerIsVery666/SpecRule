import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getPackageRoot } from '../src/core/paths.js';

const tmpDirs: string[] = [];
const cliBin = path.join(getPackageRoot(), 'bin', 'specrule.js');

function runBin(args: string[], cwd: string): string {
  return execFileSync(process.execPath, [cliBin, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' }
  });
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('specrule CLI end-to-end', () => {
  it('executes init, tools, new, status, list, validate, diff, verify, doctor, update, and uninstall cleanly', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrule-cli-'));
    tmpDirs.push(dir);

    // 1. init with flagship trio + ZCode + Trae in Chinese + --gitignore-adapters
    const initOut = runBin(
      ['init', '--yes', '--tools', 'flagship,zcode,trae', '--lang', 'zh-CN', '--gitignore-adapters'],
      dir
    );
    expect(initOut).toContain('SpecRule 初始化完成');
    expect(fs.existsSync(path.join(dir, 'specrule', 'config.yaml'))).toBe(true);
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toContain('# SPECRULE:ADAPTERS:START');
    expect(fs.existsSync(path.join(dir, '.agents', 'skills', 'specrule-using', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.claude', 'commands', 'sr', 'propose.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.zcode', 'skills', 'specrule-tdd', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.trae', 'rules', 'specrule.md'))).toBe(true);

    // 2. tools --json includes maturity badges
    const toolsJson = JSON.parse(runBin(['tools', '--json'], dir)) as {
      tools: Array<{ id: string; configured: boolean; maturity: string }>;
    };
    expect(toolsJson.tools).toHaveLength(24);
    expect(toolsJson.tools.find((t) => t.id === 'claude')?.maturity).toBe('verified');
    expect(toolsJson.tools.find((t) => t.id === 'trae')?.maturity).toBe('verified');
    expect(toolsJson.tools.find((t) => t.id === 'cursor')?.maturity).toBe('community');
    const configuredIds = toolsJson.tools.filter((t) => t.configured).map((t) => t.id);
    expect(configuredIds).toEqual(['claude', 'codex', 'antigravity', 'zcode', 'trae']);

    // 3. new (echoes single-screen Phase Card) + list --json + status --json + diff --json
    const newOut = runBin(
      ['new', 'add-search-api', '--mode', 'full', '--capability', 'search', '--title', 'Add Search API'],
      dir
    );
    expect(newOut).toContain('SpecRule 单屏阶段卡');
    const listJson = JSON.parse(runBin(['list', '--json'], dir)) as {
      activeChanges: Array<{ id: string; mode: string }>;
    };
    expect(listJson.activeChanges).toHaveLength(1);
    expect(listJson.activeChanges[0]?.id).toBe('add-search-api');

    const diffJson = JSON.parse(runBin(['diff', 'add-search-api', '--json'], dir)) as {
      capabilities: Array<{ capability: string; isNewSpec: boolean }>;
    };
    expect(diffJson.capabilities[0]?.capability).toBe('search');
    expect(diffJson.capabilities[0]?.isNewSpec).toBe(true);

    // 3b. status --banner & phase --brief / --json
    const bannerOut = runBin(['status', 'add-search-api', '--banner'], dir).trim();
    const bannerLines = bannerOut.split(/\r?\n/);
    expect(bannerLines).toHaveLength(3);
    expect(bannerLines[0]).toContain('SpecRule 流程');
    expect(bannerLines[1]).toContain('进度：');
    expect(bannerLines[2]).toContain('下一步：');

    const phaseOut = runBin(['phase', 'add-search-api', '--brief'], dir).trim();
    expect(phaseOut).toContain('SpecRule 单屏阶段卡');
    expect(phaseOut.split(/\r?\n/).length).toBeLessThanOrEqual(30);
    const phaseJson = JSON.parse(runBin(['phase', 'add-search-api', '--brief', '--json'], dir)) as {
      changeId: string;
      phase: string;
    };
    expect(phaseJson.changeId).toBe('add-search-api');
    expect(phaseJson.phase).toBe('execute');

    // 3c. idempotent sync (twice in a row with exit 0)
    const sync1 = JSON.parse(runBin(['sync', 'add-search-api', '--json'], dir)) as {
      mergedCapabilities: Array<{ capability: string; stats: { added: number } }>;
    };
    expect(sync1.mergedCapabilities[0]?.stats.added).toBe(1);
    const sync2 = JSON.parse(runBin(['sync', 'add-search-api', '--json'], dir)) as {
      mergedCapabilities: Array<{ capability: string; stats: { added: number; unchanged?: number } }>;
    };
    expect(sync2.mergedCapabilities[0]?.stats.added).toBe(0);
    expect(sync2.mergedCapabilities[0]?.stats.unchanged).toBe(1);

    // 4. verify (text echoes Next Review Tier) + verify --json & review --json
    const verifyTextOut = runBin(
      [
        'verify',
        'add-search-api',
        '--trust',
        '--test',
        `"${process.execPath}" -e "console.log('cli-verify-ok')"`
      ],
      dir
    );
    expect(verifyTextOut).toContain('Next Review Tier:');
    expect(verifyTextOut).toContain('Next: specrule review add-search-api');

    const verifyJson = JSON.parse(
      runBin(
        [
          'verify',
          'add-search-api',
          '--trust',
          '--test',
          `"${process.execPath}" -e "console.log('cli-verify-ok')"`,
          '--json'
        ],
        dir
      )
    ) as { allPassed: boolean };
    expect(verifyJson.allPassed).toBe(true);
    expect(
      fs.readFileSync(
        path.join(dir, 'specrule', 'changes', 'add-search-api', 'evidence.md'),
        'utf8'
      )
    ).toContain('cli-verify-ok');

    const planJson = JSON.parse(
      runBin(['review', 'add-search-api', '--plan', '--json'], dir)
    ) as { computedTier: string; outputBudgetLines: number };
    expect(['light', 'standard', 'strict']).toContain(planJson.computedTier);
    expect(planJson.outputBudgetLines).toBeGreaterThanOrEqual(40);

    const briefJson = JSON.parse(
      runBin(['review', 'add-search-api', '--plan', '--brief', '--json'], dir)
    ) as { maxLines: number; truncated: boolean; text: string };
    expect(briefJson.maxLines).toBe(250);
    expect(briefJson.text).toContain('SpecRule Review Brief');

    const reviewJson = JSON.parse(
      runBin(
        [
          'review',
          'add-search-api',
          '--stage1',
          'pass',
          '--stage2',
          'pass',
          '--defer',
          'minor: extract query helper',
          '--notes',
          '0 CRITICAL/BLOCKING findings',
          '--json'
        ],
        dir
      )
    ) as {
      review: {
        stage1: string;
        stage2: string;
        artifactsFingerprint?: string;
        deferred?: string[];
      };
    };
    expect(reviewJson.review.stage1).toBe('pass');
    expect(reviewJson.review.stage2).toBe('pass');
    expect(reviewJson.review.artifactsFingerprint).toBeTruthy();
    expect(reviewJson.review.deferred).toEqual(['minor: extract query helper']);

    // Quick change -> mode upgrade CLI check
    runBin(['new', 'quick-fix', '--mode', 'quick'], dir);
    const modeJson = JSON.parse(runBin(['mode', 'quick-fix', 'full', '--json'], dir)) as {
      previousMode: string;
      mode: string;
    };
    expect(modeJson.previousMode).toBe('quick');
    expect(modeJson.mode).toBe('full');
    fs.rmSync(path.join(dir, 'specrule', 'changes', 'quick-fix'), {
      recursive: true,
      force: true
    });

    // 5. view (terminal, json, offline HTML), validate --all --json & doctor --json
    const viewTerm = runBin(['view'], dir);
    expect(viewTerm).toContain('SpecRule 全局工程看板');
    expect(viewTerm).toContain('add-search-api');

    const viewJson = JSON.parse(runBin(['view', '--json'], dir)) as {
      activeChanges: Array<{ summary: { id: string } }>;
      livingSpecs: Array<{ capability: string }>;
    };
    expect(viewJson.activeChanges).toHaveLength(1);
    expect(viewJson.livingSpecs).toHaveLength(1);

    const htmlOut = runBin(['view', '--html'], dir);
    expect(htmlOut).toContain('specrule/.view.html');
    const htmlContent = fs.readFileSync(path.join(dir, 'specrule', '.view.html'), 'utf8');
    expect(htmlContent).toContain('<!doctype html>');
    expect(htmlContent).toContain('add-search-api');

    const validateJson = JSON.parse(runBin(['validate', '--all', '--json'], dir)) as {
      valid: boolean;
    };
    expect(validateJson.valid).toBe(true);

    const doctorJson = JSON.parse(runBin(['doctor', '--json'], dir)) as {
      healthy: boolean;
    };
    expect(doctorJson.healthy).toBe(true);

    // 6. update
    const updateOut = runBin(['update'], dir);
    expect(updateOut).toContain('同步更新');

    // 7. uninstall preserves specrule/ while removing adapters
    const uninstallJson = JSON.parse(runBin(['uninstall', '--json'], dir)) as {
      purgedSpecsDir: boolean;
      removedPaths: string[];
    };
    expect(uninstallJson.purgedSpecsDir).toBe(false);
    expect(uninstallJson.removedPaths.length).toBeGreaterThan(5);
    expect(fs.existsSync(path.join(dir, 'specrule', 'config.yaml'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.trae', 'rules', 'specrule.md'))).toBe(false);
  });
});
