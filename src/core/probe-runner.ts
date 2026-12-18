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
import {
  extractInvariantsFromMarkdown,
  extractScenarioIdsFromMarkdown
} from './traceability.js';
import { listDeltaSpecCapabilities, readChangeMetadata } from './validator.js';

export const PROBES_DIR_NAME = '.probes';
export const PROBE_RECEIPT_FILE = 'receipt.json';
export const MAX_PROBE_FILES = 1;
export const MAX_PROBE_CASES = 4;
export const MAX_PROBE_ASSERTIONS = 12;
export const MAX_PROBE_LINES = 150;
export const MAX_PROBE_ATTEMPTS = 2;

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

const PROBE_FILE_REGEX =
  /(?:^__sr_probe_.*\.(?:test|spec)\.[a-z0-9]+$|^test_sr_probe_.*\.py$|^sr_probe_.*_test\.(?:go|rs|c|cc|cpp|cxx)$|^SrProbe.*Tests?\.(?:cs|java|kt)$)/i;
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

function collectDeclaredSpecTokens(
  changeDir: string
): { specHash: string; scenarioIds: Set<string>; hasInvariants: boolean } {
  const hash = crypto.createHash('sha256');
  const scenarioIds = new Set<string>();
  let hasInvariants = false;

  const microPath = path.join(changeDir, 'spec.md');
  if (fs.existsSync(microPath)) {
    const raw = fs.readFileSync(microPath, 'utf8');
    hash.update(`M:${raw.replace(/\r\n/g, '\n')}\0`);
    for (const id of extractScenarioIdsFromMarkdown(raw)) scenarioIds.add(id.toUpperCase());
    if (extractInvariantsFromMarkdown(raw).length > 0) hasInvariants = true;
  }

  for (const cap of listDeltaSpecCapabilities(changeDir)) {
    const sp = path.join(changeDir, 'specs', cap, 'spec.md');
    if (!fs.existsSync(sp)) continue;
    const raw = fs.readFileSync(sp, 'utf8');
    hash.update(`D:${cap}:${raw.replace(/\r\n/g, '\n')}\0`);
    for (const id of extractScenarioIdsFromMarkdown(raw)) scenarioIds.add(id.toUpperCase());
    if (extractInvariantsFromMarkdown(raw).length > 0) hasInvariants = true;
  }

  return {
    specHash: hash.digest('hex').slice(0, 16),
    scenarioIds,
    hasInvariants
  };
}

export function computeChangeSpecHash(changeDir: string): string {
  return collectDeclaredSpecTokens(changeDir).specHash;
}

function countEffectiveCodeLines(normalized: string): number {
  let count = 0;
  let inBlockComment = false;
  for (const rawLine of normalized.split('\n')) {
    let line = rawLine.trim();
    if (!line) continue;
    if (inBlockComment) {
      const endIdx = line.indexOf('*/');
      if (endIdx === -1) continue;
      inBlockComment = false;
      line = line.slice(endIdx + 2).trim();
      if (!line) continue;
    }
    if (line.startsWith('/*')) {
      const endIdx = line.indexOf('*/', 2);
      if (endIdx === -1) {
        inBlockComment = true;
        continue;
      }
      line = line.slice(endIdx + 2).trim();
      if (!line) continue;
    }
    if (line.startsWith('//') || line.startsWith('#')) continue;
    count += 1;
  }
  return count;
}

const PY_STDLIB_OR_TEST =
  /^(?:pytest|unittest|os|sys|re|json|math|time|pathlib|typing|datetime|collections|itertools|functools|dataclasses|tempfile|subprocess|shutil|io|abc|enum|copy|random|hashlib|hmac|base64|uuid|decimal|fractions|asyncio|concurrent|threading|multiprocessing|logging|warnings|inspect|contextlib|tests?)(?:\.|$)/i;

function probeReferencesProdCode(raw: string): boolean {
  // JS / TS imports or require targeting prod directories
  if (
    /(?:from\s+['"][^'"]*(?:\/src\/|\/lib\/|\/dist\/|\/app\/)|import\s+[a-zA-Z0-9_.]+\s+from|require\s*\(\s*['"][^'"]*(?:\/src\/|\/lib\/|\/dist\/))/i.test(
      raw
    )
  ) {
    return true;
  }
  // Python imports (`from pkg.mod import x` or `import pkg.mod`), excluding stdlib/test frameworks
  for (const m of raw.matchAll(
    /^\s*(?:from\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s+import\b|import\s+([a-zA-Z_][a-zA-Z0-9_.]*))/gm
  )) {
    const mod = (m[1] ?? m[2] ?? '').trim();
    if (mod && !PY_STDLIB_OR_TEST.test(mod)) return true;
  }
  // Go single-line or grouped imports referencing a module/package path (contains `/`, not `/tests`)
  for (const m of raw.matchAll(/^\s*import\s+(?:[a-zA-Z_][a-zA-Z0-9_]*\s+)?"([^"]+)"/gm)) {
    const pkg = m[1] ?? '';
    if (pkg.includes('/') && !/(?:^|\/)tests?(?:\/|$)/i.test(pkg)) return true;
  }
  for (const block of raw.matchAll(/\bimport\s*\(([\s\S]*?)\)/g)) {
    for (const m of (block[1] ?? '').matchAll(/"([^"]+)"/g)) {
      const pkg = m[1] ?? '';
      if (pkg.includes('/') && !/(?:^|\/)tests?(?:\/|$)/i.test(pkg)) return true;
    }
  }
  // Rust (`use crate::...`, `use super::...`, `extern crate ...`)
  if (/^\s*(?:use\s+(?:crate|super)::[a-zA-Z0-9_:]+|extern\s+crate\s+[a-zA-Z0-9_]+)/m.test(raw)) {
    return true;
  }
  // C / C++ local header includes (`#include "foo.h"` / `#include "src/..."`)
  for (const m of raw.matchAll(/^\s*#\s*include\s*"([^"]+)"/gm)) {
    const hdr = m[1] ?? '';
    if (hdr && !/(?:^|\/)tests?(?:\/|$)|(?:gtest|catch|unity)/i.test(hdr)) return true;
  }
  // C# `using AppNamespace;` (excluding System / Xunit / NUnit / Microsoft.VisualStudio)
  for (const m of raw.matchAll(/^\s*using\s+(?:static\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*;/gm)) {
    const ns = m[1] ?? '';
    if (ns && !/^(?:System|Xunit|NUnit|Microsoft\.VisualStudio|FluentAssertions|Moq)(?:\.|$)/i.test(ns)) {
      return true;
    }
  }
  // Java / Kotlin `import com.example.app...;` (excluding java/javax/org.junit/org.assertj/org.mockito)
  for (const m of raw.matchAll(/^\s*import\s+(?:static\s+)?([A-Za-z_][A-Za-z0-9_.*]*)\s*;?/gm)) {
    const imp = m[1] ?? '';
    if (
      imp.includes('.') &&
      !/^(?:java|javax|jakarta|kotlin|org\.junit|org\.assertj|org\.mockito|org\.hamcrest)(?:\.|$)/i.test(imp)
    ) {
      return true;
    }
  }
  return false;
}

function staticAuditProbeFiles(
  projectRoot: string,
  changeDir: string,
  probeRelPaths: string[]
): { probeHash: string; specHash: string; caseCount: number; assertionCount: number } {
  if (probeRelPaths.length === 0) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      'PROBE_INVALID: No probe files found under specrule/changes/<id>/.probes/ (expected __sr_probe_*.test.*).'
    );
  }

  if (probeRelPaths.length > MAX_PROBE_FILES) {
    throw new SpecRuleError(
      'PROBE_TOO_LARGE',
      `PROBE_TOO_LARGE: Found ${probeRelPaths.length} probe files (hard limit <= ${MAX_PROBE_FILES}). Consolidate into 1 focused __sr_probe_adversarial.test.* file (<= ${MAX_PROBE_CASES} cases, <= ${MAX_PROBE_ASSERTIONS} assertions, <= ${MAX_PROBE_LINES} lines).`
    );
  }

  const specInfo = collectDeclaredSpecTokens(changeDir);
  const hash = crypto.createHash('sha256');
  let totalCases = 0;
  let totalAssertions = 0;
  let totalLines = 0;
  let referencesProdCode = false;
  const untaggedCases: string[] = [];
  const unknownTags: string[] = [];

  for (const rel of probeRelPaths) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    const raw = fs.readFileSync(abs, 'utf8');
    const normalized = raw.replace(/\r\n/g, '\n');
    totalLines += countEffectiveCodeLines(normalized);
    hash.update(`PR:${rel}:${normalized}\0`);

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

    // Validate probe case titles (plus adjacent comment context for Go/Rust/C/C++/C#/Java/Python)
    // cite declared [Sn] / Invariant tags when the change's spec defines explicit IDs
    if (specInfo.scenarioIds.size > 0) {
      for (const b of blocks) {
        const tagSource = `${b.id} ${b.headerContext ?? ''}`;
        const rawBracketTokens = Array.from(tagSource.matchAll(/\[([A-Za-z][A-Za-z0-9_-]*)\]/g)).map(
          (m) => m[1]!.toUpperCase()
        );
        const declaredTagHits = rawBracketTokens.filter(
          (tag) => /^I\d+$/.test(tag) || specInfo.scenarioIds.has(tag)
        );
        const unknownScenarioLikeTags = rawBracketTokens.filter(
          (tag) =>
            !/^I\d+$/.test(tag) &&
            !specInfo.scenarioIds.has(tag) &&
            /^[A-Z]+\d+$/.test(tag)
        );
        const hasInvariantTag = /\bInvariant\b|不变量|\bI\d+\b/i.test(tagSource);
        const hasUnspecifiedTag = /\bUNSPECIFIED\b/i.test(tagSource);
        for (const tag of unknownScenarioLikeTags) {
          unknownTags.push(`[${tag}] in "${b.id}"`);
        }
        if (
          declaredTagHits.length === 0 &&
          unknownScenarioLikeTags.length === 0 &&
          !hasInvariantTag &&
          !hasUnspecifiedTag
        ) {
          untaggedCases.push(b.id);
        }
      }
    }

    // Detect trivial tautology-only probes
    const tautologies = raw.match(TAUTOLOGY_ONLY_REGEX)?.length ?? 0;
    if (assertions > 0 && tautologies >= assertions) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Probe "${rel}" contains only trivial tautology assertions (e.g. expect(true).toBe(true)). Write real adversarial assertions against production code.`
      );
    }

    if (probeReferencesProdCode(raw)) {
      referencesProdCode = true;
    }
  }

  if (totalLines > MAX_PROBE_LINES) {
    throw new SpecRuleError(
      'PROBE_TOO_LARGE',
      `PROBE_TOO_LARGE: Probe file has ${totalLines} non-blank/non-comment code lines (hard limit <= ${MAX_PROBE_LINES}). Keep probes razor-focused.`
    );
  }
  if (totalCases > MAX_PROBE_CASES) {
    throw new SpecRuleError(
      'PROBE_TOO_LARGE',
      `PROBE_TOO_LARGE: Probe defines ${totalCases} test case(s) (hard limit <= ${MAX_PROBE_CASES}). Focus only on highest-risk failure classes.`
    );
  }
  if (totalAssertions > MAX_PROBE_ASSERTIONS) {
    throw new SpecRuleError(
      'PROBE_TOO_LARGE',
      `PROBE_TOO_LARGE: Probe contains ${totalAssertions} assertion(s) (hard limit <= ${MAX_PROBE_ASSERTIONS}).`
    );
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
  if (unknownTags.length > 0) {
    throw new SpecRuleError(
      'PROBE_TAG_UNSPECIFIED',
      `PROBE_TAG_UNSPECIFIED: Probe references scenario tag(s) not declared in current spec: ${unknownTags.join(', ')}. Do NOT invent requirements outside the spec.`
    );
  }
  if (untaggedCases.length > 0) {
    const validHint = Array.from(specInfo.scenarioIds).slice(0, 6).map((s) => `[${s}]`).join(', ');
    throw new SpecRuleError(
      'PROBE_TAG_UNSPECIFIED',
      `PROBE_TAG_UNSPECIFIED: Probe case(s) must cite a declared spec scenario (${validHint}) or "Invariant" in their title: ${untaggedCases.join('; ')}.`
    );
  }

  return {
    probeHash: hash.digest('hex').slice(0, 16),
    specHash: specInfo.specHash,
    caseCount: totalCases,
    assertionCount: totalAssertions
  };
}

function resolveGoProbeTargetDir(projectRoot: string, probeAbsPath: string): string | null {
  const raw = fs.readFileSync(probeAbsPath, 'utf8');
  const directive = raw.match(/\/\/\s*specrule-probe-dir\s*:\s*([^\r\n]+)/i);
  if (directive) {
    const relDir = directive[1]!.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (relDir && !relDir.includes('..')) {
      const absDir = path.join(projectRoot, ...relDir.split('/'));
      if (fs.existsSync(absDir) && fs.statSync(absDir).isDirectory()) {
        return absDir;
      }
    }
  }
  const pkgMatch = raw.match(/^\s*package\s+([a-zA-Z0-9_]+)/m);
  const pkgName = pkgMatch?.[1]?.replace(/_test$/, '');
  if (!pkgName || !fs.existsSync(path.join(projectRoot, 'go.mod'))) {
    return null;
  }
  const candidates: string[] = [projectRoot];
  const walk = (dir: string, depth: number) => {
    if (depth > 4) return;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (['.git', 'node_modules', 'vendor', 'specrule', 'dist', 'build'].includes(entry.name)) continue;
        const sub = path.join(dir, entry.name);
        candidates.push(sub);
        walk(sub, depth + 1);
      }
    } catch {
      // Ignore unreadable directory
    }
  };
  walk(projectRoot, 0);
  for (const dir of candidates) {
    try {
      const goFiles = fs.readdirSync(dir).filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'));
      for (const gf of goFiles) {
        const head = fs.readFileSync(path.join(dir, gf), 'utf8').slice(0, 512);
        const m = head.match(/^\s*package\s+([a-zA-Z0-9_]+)/m);
        if (m && m[1] === pkgName) return dir;
      }
    } catch {
      // Ignore unreadable dir
    }
  }
  return null;
}

function detectProbeRunnerCommand(
  projectRoot: string,
  changeId: string,
  probeRelPaths: string[],
  customCmd?: string
): { command: string; tempFiles: string[] } {
  if (customCmd?.trim()) {
    return { command: customCmd.trim(), tempFiles: [] };
  }

  const hasPy = probeRelPaths.some((p) => p.endsWith('.py'));
  if (hasPy) {
    return { command: `pytest ${probeRelPaths.join(' ')}`, tempFiles: [] };
  }

  const goProbes = probeRelPaths.filter((p) => p.endsWith('.go'));
  if (goProbes.length > 0) {
    const tempFiles: string[] = [];
    const pkgTargets = new Set<string>();
    for (const rel of goProbes) {
      const abs = path.join(projectRoot, ...rel.split('/'));
      const targetDir = resolveGoProbeTargetDir(projectRoot, abs);
      if (!targetDir) {
        throw new SpecRuleError(
          'PROBE_RUNNER_REQUIRED',
          `PROBE_RUNNER_REQUIRED: Cannot resolve target Go package directory for "${rel}". Add \`// specrule-probe-dir: <pkg-dir>\` at the top of the probe file (with go.mod present) or pass \`specrule probe ${changeId} --cmd "go test ..."\`.`
        );
      }
      const tmpName = `sr_probe_exec_${crypto.randomBytes(3).toString('hex')}_test.go`;
      const tmpAbs = path.join(targetDir, tmpName);
      fs.copyFileSync(abs, tmpAbs);
      tempFiles.push(tmpAbs);
      const relPkg = toPosixPath(path.relative(projectRoot, targetDir));
      pkgTargets.add(relPkg ? `./${relPkg}` : '.');
    }
    return {
      command: `go test -run TestSRProbe -v ${Array.from(pkgTargets).join(' ')}`,
      tempFiles
    };
  }

  const nonJsProbe = probeRelPaths.find((p) => /\.(?:rs|cs|c|cc|cpp|cxx|java|kt)$/i.test(p));
  if (nonJsProbe) {
    const ext = path.extname(nonJsProbe).toLowerCase();
    const hint =
      ext === '.rs'
        ? 'cargo test'
        : ext === '.cs'
          ? 'dotnet test --filter SrProbe'
          : ext === '.java' || ext === '.kt'
            ? 'mvn test -Dtest=SrProbe*'
            : 'ctest --test-dir build --output-on-failure';
    throw new SpecRuleError(
      'PROBE_RUNNER_REQUIRED',
      `PROBE_RUNNER_REQUIRED: Native runner required for "${nonJsProbe}" (never falls back to node --test). Run \`specrule probe ${changeId} --cmd "${hint}"\`.`
    );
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
          tempFiles: [tempConfigPath]
        };
      }
    } catch {}
  }

  // Fallback: Node built-in test runner (JS/TS only)
  return {
    command: `"${process.execPath}" --test ${probeRelPaths.map((p) => `"${p}"`).join(' ')}`,
    tempFiles: []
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
  const audit = staticAuditProbeFiles(projectRoot, changeDir, probeFiles);

  const fpBefore = computeWorkspaceFingerprint(projectRoot, {
    extraInputs: config.verification.inputs
  });

  const existingMeta = readChangeMetadata(changeDir, changeId);
  const prevAttempts =
    existingMeta.probe?.codeFingerprint === fpBefore ? (existingMeta.probe.attempts ?? 1) : 0;
  if (prevAttempts >= MAX_PROBE_ATTEMPTS) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Reached hard limit of ${MAX_PROBE_ATTEMPTS} probe attempt(s) on code fingerprint \`${fpBefore}\`. Do NOT loop rewriting probes — either fix production code (changing code fingerprint) or adjudicate the probe finding explicitly in \`specrule review\`.`
    );
  }

  const { command, tempFiles } = detectProbeRunnerCommand(
    projectRoot,
    changeId,
    probeFiles,
    options.command
  );

  let runResult: { exitCode: number; timedOut: boolean; durationMs: number; output: string };
  try {
    runResult = await execCommandWithTimeout(command, projectRoot, options.timeoutMs ?? 60_000);
  } finally {
    for (const tmpPath of tempFiles) {
      if (tmpPath && fs.existsSync(tmpPath)) {
        fs.rmSync(tmpPath, { force: true });
      }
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
    specHash: audit.specHash,
    exitCode: runResult.exitCode,
    caseCount: audit.caseCount,
    assertionCount: audit.assertionCount,
    durationMs: runResult.durationMs,
    attempts: prevAttempts + 1,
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
export const runProbes = runChangeProbes;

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
