import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { ProbeReceiptSummary } from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { loadConfig } from './config.js';
import { SpecRuleError } from './errors.js';
import { computeWorkspaceFingerprint } from './fingerprint.js';
import { CHANGE_META_FILE, getChangeDir, toPosixPath } from './paths.js';
import { terminateProcessTree } from './process-monitor.js';
import { countAssertionsInTestContent, extractTestBlocks } from './red-receipt.js';
import { readChangeMetadata } from './validator.js';

export const PROBES_DIR_NAME = '.probes';
export const PROBE_RECEIPT_FILE = 'receipt.json';

export interface RunProbesOptions {
  command?: string;
  timeoutMs?: number;
}

export interface RunProbesResult {
  changeId: string;
  receipt: ProbeReceiptSummary;
  passed: boolean;
  command: string;
  outputTail: string;
  receiptPath: string;
  evidencePath: string;
}

export interface PromoteProbesResult {
  changeId: string;
  promotedFiles: Array<{ from: string; to: string }>;
}

const PROBE_FILE_REGEX = /(?:^__sr_probe_.*\.(?:test|spec)\.[a-z0-9]+$|^test_sr_probe_.*\.py$|^sr_probe_.*_test\.go$)/i;
const FORBIDDEN_TESTS_IMPORT_REGEX = /(?:from\s+['"][^'"]*(?:^|\/)tests\/|require\s*\(\s*['"][^'"]*(?:^|\/)tests\/)/i;
const TAUTOLOGY_ONLY_REGEX = /expect\s*\(\s*(?:true|1|'[^']*')\s*\)\s*\.\s*toBe\s*\(\s*(?:true|1|'[^']*')\s*\)/g;

export function listProbeFiles(projectRoot: string, changeId: string): string[] {
  const probesDir = path.join(getChangeDir(projectRoot, changeId), PROBES_DIR_NAME);
  if (!fs.existsSync(probesDir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(probesDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (PROBE_FILE_REGEX.test(entry.name)) {
      results.push(toPosixPath(path.relative(projectRoot, path.join(probesDir, entry.name))));
    }
  }
  return results.sort();
}

function staticAuditProbeFiles(
  projectRoot: string,
  probeRelPaths: string[]
): { probeHash: string; caseCount: number; assertionCount: number } {
  if (probeRelPaths.length === 0) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      'PROBE_INVALID: No probe files found under specrule/changes/<id>/.probes/ (expected __sr_probe_*.test.*).'
    );
  }

  const hash = crypto.createHash('sha256');
  let totalCases = 0;
  let totalAssertions = 0;
  let referencesProdCode = false;

  for (const rel of probeRelPaths) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    const raw = fs.readFileSync(abs, 'utf8');
    hash.update(`PR:${rel}:${raw.replace(/\r\n/g, '\n')}\0`);

    if (FORBIDDEN_TESTS_IMPORT_REGEX.test(raw)) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Probe "${rel}" imports from tests/. Adversarial probes MUST test public production APIs independently without sharing implementer test helpers.`
      );
    }

    const blocks = extractTestBlocks(raw);
    const assertions = countAssertionsInTestContent(raw);
    totalCases += blocks.length;
    totalAssertions += assertions;

    // Detect trivial tautology-only probes
    const tautologies = raw.match(TAUTOLOGY_ONLY_REGEX)?.length ?? 0;
    if (assertions > 0 && tautologies >= assertions) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Probe "${rel}" contains only trivial tautology assertions (e.g. expect(true).toBe(true)). Write real adversarial assertions against production code.`
      );
    }

    if (
      /(?:from\s+['"][^'"]*(?:\/src\/|\/lib\/|\/dist\/|\/app\/)|import\s+[a-zA-Z0-9_.]+\s+from|require\s*\(\s*['"][^'"]*(?:\/src\/|\/lib\/|\/dist\/))/i.test(
        raw
      )
    ) {
      referencesProdCode = true;
    }
  }

  if (totalCases < 2) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Found only ${totalCases} probe test case(s) (minimum 2 required for adversarial probe evidence).`
    );
  }
  if (totalAssertions < 2) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Found only ${totalAssertions} assertion(s) across probe files (minimum 2 real assertions required).`
    );
  }
  if (!referencesProdCode) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      'PROBE_INVALID: Probe files do not appear to import any production module (src/lib/dist/app). Probes must exercise real production APIs.'
    );
  }

  return {
    probeHash: hash.digest('hex').slice(0, 16),
    caseCount: totalCases,
    assertionCount: totalAssertions
  };
}

function detectProbeRunnerCommand(
  projectRoot: string,
  changeId: string,
  probeRelPaths: string[],
  customCmd?: string
): { command: string; tempConfigPath: string | null } {
  if (customCmd?.trim()) {
    return { command: customCmd.trim(), tempConfigPath: null };
  }

  const hasPy = probeRelPaths.some((p) => p.endsWith('.py'));
  if (hasPy) {
    return { command: `pytest ${probeRelPaths.join(' ')}`, tempConfigPath: null };
  }

  // Detect Vitest in package.json (write an ephemeral probe-only vitest config so user include=['tests/**'] never blocks .probes/)
  const pkgPath = path.join(projectRoot, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        scripts?: Record<string, string>;
        devDependencies?: Record<string, string>;
        dependencies?: Record<string, string>;
      };
      const usesVitest =
        Boolean(pkg.devDependencies?.vitest) ||
        Boolean(pkg.dependencies?.vitest) ||
        /vitest/i.test(pkg.scripts?.test ?? '');
      if (usesVitest) {
        const probesDir = path.join(getChangeDir(projectRoot, changeId), PROBES_DIR_NAME);
        const tempConfigPath = path.join(probesDir, '.vitest.probe.config.mjs');
        const probeGlob = `specrule/changes/${changeId}/${PROBES_DIR_NAME}/**/*.{test,spec}.{ts,tsx,js,mjs,cjs}`;
        fs.writeFileSync(
          tempConfigPath,
          `export default { test: { include: [${JSON.stringify(probeGlob)}] } };\n`,
          'utf8'
        );
        const relCfg = toPosixPath(path.relative(projectRoot, tempConfigPath));
        return {
          command: `npx vitest run --config "${relCfg}"`,
          tempConfigPath
        };
      }
    } catch {}
  }

  // Fallback: Node built-in test runner
  return {
    command: `"${process.execPath}" --test ${probeRelPaths.map((p) => `"${p}"`).join(' ')}`,
    tempConfigPath: null
  };
}

function execCommandWithTimeout(
  command: string,
  cwd: string,
  timeoutMs: number
): Promise<{ exitCode: number; timedOut: boolean; durationMs: number; output: string }> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(async () => {
      if (settled) return;
      timedOut = true;
      await terminateProcessTree(child.pid, 1500);
      if (!settled) {
        settled = true;
        resolve({ exitCode: 124, timedOut: true, durationMs: Date.now() - t0, output });
      }
    }, timeoutMs);
    timer.unref?.();

    const onData = (c: Buffer | string) => {
      output += typeof c === 'string' ? c : c.toString('utf8');
      if (output.length > 128 * 1024) output = output.slice(-64 * 1024);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: 1,
        timedOut: false,
        durationMs: Date.now() - t0,
        output: `${output}\n${err.message}`
      });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: code ?? 1,
        timedOut,
        durationMs: Date.now() - t0,
        output
      });
    });
  });
}

/**
 * CLI-owned adversarial probe runner (`specrule probe <change-id>`):
 * 1. Static anti-empty & isolation audit (forbids tests/ imports, requires >=2 cases & >=2 real assertions);
 * 2. Verifies production code fingerprint is identical before and after probe execution;
 * 3. Writes tamper-evident receipt to `.probes/receipt.json`, `.specrule.yaml`, and `evidence.md`.
 */
export async function runChangeProbes(
  projectRoot: string,
  changeId: string,
  options: RunProbesOptions = {}
): Promise<RunProbesResult> {
  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${changeId}" not found.`);
  }

  const config = loadConfig(projectRoot);
  const probeFiles = listProbeFiles(projectRoot, changeId);
  const audit = staticAuditProbeFiles(projectRoot, probeFiles);

  const fpBefore = computeWorkspaceFingerprint(projectRoot, {
    extraInputs: config.verification.inputs
  });

  const { command, tempConfigPath } = detectProbeRunnerCommand(
    projectRoot,
    changeId,
    probeFiles,
    options.command
  );

  let runResult: { exitCode: number; timedOut: boolean; durationMs: number; output: string };
  try {
    runResult = await execCommandWithTimeout(command, projectRoot, options.timeoutMs ?? 60_000);
  } finally {
    if (tempConfigPath && fs.existsSync(tempConfigPath)) {
      fs.rmSync(tempConfigPath, { force: true });
    }
  }

  const fpAfter = computeWorkspaceFingerprint(projectRoot, {
    extraInputs: config.verification.inputs
  });
  if (fpAfter !== fpBefore) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Production workspace fingerprint changed during probe execution (${fpBefore} -> ${fpAfter}). Adversarial probes MUST NOT mutate production files.`
    );
  }

  const now = new Date().toISOString();
  const receipt: ProbeReceiptSummary = {
    probeHash: audit.probeHash,
    codeFingerprint: fpBefore,
    exitCode: runResult.exitCode,
    caseCount: audit.caseCount,
    assertionCount: audit.assertionCount,
    durationMs: runResult.durationMs,
    updatedAt: now,
    probeFiles
  };

  const receiptPath = path.join(changeDir, PROBES_DIR_NAME, PROBE_RECEIPT_FILE);
  writeFileAtomically(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);

  const meta = readChangeMetadata(changeDir, changeId);
  meta.probe = receipt;
  meta.updatedAt = now;
  writeFileAtomically(
    path.join(changeDir, CHANGE_META_FILE),
    YAML.stringify(meta, { indent: 2 })
  );

  const tail = runResult.output
    .trim()
    .split(/\r?\n/)
    .slice(-15)
    .join('\n');

  const evidencePath = path.join(changeDir, 'evidence.md');
  const block = [
    '',
    `### Adversarial Probe Receipt — ${now}`,
    `- Code Fingerprint: \`${fpBefore}\` (unchanged before/after probe)`,
    `- Probe Hash: \`${audit.probeHash}\` | Cases: ${audit.caseCount} | Assertions: ${audit.assertionCount} | Result: **${runResult.exitCode === 0 ? 'PASS' : 'FAIL'}** (exit ${runResult.exitCode}, ${runResult.durationMs}ms)`,
    `- Files: ${probeFiles.join(', ')}`,
    '```text',
    tail || '(no output)',
    '```'
  ].join('\n');

  if (fs.existsSync(evidencePath)) {
    const existing = fs.readFileSync(evidencePath, 'utf8');
    writeFileAtomically(evidencePath, `${existing.trimEnd()}\n${block}\n`);
  } else {
    writeFileAtomically(evidencePath, `# Verification Evidence: ${changeId}\n${block}\n`);
  }

  return {
    changeId,
    receipt,
    passed: runResult.exitCode === 0 && !runResult.timedOut,
    command,
    outputTail: tail || '(no output)',
    receiptPath,
    evidencePath
  };
}

/**
 * Promotes `.probes/__sr_probe_*.test.*` into permanent `tests/probe-<changeId>-*.test.*`
 * regression tests, rewriting `../../../../src/` relative imports cleanly to `../src/`.
 */
export function promoteChangeProbes(
  projectRoot: string,
  changeId: string
): PromoteProbesResult {
  const probeFiles = listProbeFiles(projectRoot, changeId);
  if (probeFiles.length === 0) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `No probe files found under specrule/changes/${changeId}/${PROBES_DIR_NAME}/ to promote.`
    );
  }

  const testsDir = path.join(projectRoot, 'tests');
  fs.mkdirSync(testsDir, { recursive: true });
  const promotedFiles: Array<{ from: string; to: string }> = [];

  for (const rel of probeFiles) {
    const absSrc = path.join(projectRoot, ...rel.split('/'));
    const baseName = path.basename(rel).replace(/^__sr_probe_/i, `probe-${changeId}-`);
    const absDst = path.join(testsDir, baseName);
    const raw = fs.readFileSync(absSrc, 'utf8');
    // Adjust 4-level deep relative imports (`specrule/changes/<id>/.probes/`) -> 1-level `tests/`
    const rewritten = raw.replace(
      /(from\s+['"]|require\s*\(\s*['"])(?:\.\.\/){4}/g,
      '$1../'
    );
    writeFileAtomically(absDst, rewritten);
    promotedFiles.push({
      from: rel,
      to: toPosixPath(path.relative(projectRoot, absDst))
    });
  }

  return { changeId, promotedFiles };
}
