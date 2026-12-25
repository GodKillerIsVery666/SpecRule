import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ProbeReceiptSummary, SpecRuleConfig } from '../../types.js';
import { SpecRuleError } from '../errors.js';
import { getChangeDir, toPosixPath } from '../paths.js';
import { extractInvariantsFromMarkdown, extractScenarioIdsFromMarkdown } from '../traceability.js';
import { listDeltaSpecCapabilities } from '../validator.js';
import { PROBE_FILE_REGEX, PROBE_RECEIPT_FILE, PROBES_DIR_NAME } from './types.js';

export function listProbeFiles(projectRoot: string, changeId: string): string[] {
  const probesDir = path.join(getChangeDir(projectRoot, changeId), PROBES_DIR_NAME);
  if (!fs.existsSync(probesDir)) return [];
  const dirLst = fs.lstatSync(probesDir);
  if (dirLst.isSymbolicLink() || !dirLst.isDirectory()) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Refusing non-directory or symlinked .probes path for "${changeId}".`
    );
  }
  const probesReal = fs.realpathSync(probesDir);
  const results: string[] = [];
  for (const entry of fs.readdirSync(probesDir, { withFileTypes: true })) {
    if (!PROBE_FILE_REGEX.test(entry.name)) continue;
    const abs = path.join(probesDir, entry.name);
    const lst = fs.lstatSync(abs);
    if (lst.isSymbolicLink()) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Refusing symlink probe file "${entry.name}" under .probes/.`
      );
    }
    if (!lst.isFile()) continue;
    const fileReal = fs.realpathSync(abs);
    const relFromProbes = path.relative(probesReal, fileReal);
    if (!relFromProbes || relFromProbes.startsWith('..') || path.isAbsolute(relFromProbes)) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Probe file "${entry.name}" escapes .probes/ directory.`
      );
    }
    results.push(toPosixPath(path.relative(projectRoot, abs)));
  }
  return results.sort();
}

/**
 * Verifies that `.probes/receipt.json` exists as a regular file inside `changeDir`,
 * matches `meta.probe` across all integrity fields, that every recorded probe source file
 * still exists as a regular non-symlink file inside `.probes/` with matching `probeHash`,
 * and that configured `probeCommand` has not drifted since probe execution.
 */
export function verifyProbeReceiptConsistency(
  projectRoot: string,
  changeDir: string,
  metaProbe: ProbeReceiptSummary | undefined,
  config: SpecRuleConfig
): { ok: boolean; reason?: string } {
  if (!metaProbe) {
    return { ok: false, reason: 'Missing probe metadata in .specrule.yaml.' };
  }
  const probesDir = path.join(changeDir, PROBES_DIR_NAME);
  let probesDirLst: fs.Stats;
  try {
    probesDirLst = fs.lstatSync(probesDir);
  } catch {
    return { ok: false, reason: 'Missing .probes directory.' };
  }
  if (probesDirLst.isSymbolicLink() || !probesDirLst.isDirectory()) {
    return { ok: false, reason: '.probes must be a real directory (not a symlink).' };
  }
  const probesReal = fs.realpathSync(probesDir);

  const receiptPath = path.join(probesDir, PROBE_RECEIPT_FILE);
  let lst: fs.Stats;
  try {
    lst = fs.lstatSync(receiptPath);
  } catch {
    return {
      ok: false,
      reason: 'Missing .probes/receipt.json matching .specrule.yaml probe metadata.'
    };
  }
  if (lst.isSymbolicLink() || !lst.isFile()) {
    return { ok: false, reason: '.probes/receipt.json must be a regular file.' };
  }
  let disk: Partial<ProbeReceiptSummary>;
  try {
    disk = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as Partial<ProbeReceiptSummary>;
  } catch {
    return { ok: false, reason: '.probes/receipt.json is unreadable or corrupt JSON.' };
  }
  const sameFiles =
    Array.isArray(disk.probeFiles) &&
    disk.probeFiles.length > 0 &&
    disk.probeFiles.length === metaProbe.probeFiles.length &&
    disk.probeFiles.every((f, idx) => f === metaProbe.probeFiles[idx]);
  if (
    disk.probeHash !== metaProbe.probeHash ||
    disk.codeFingerprint !== metaProbe.codeFingerprint ||
    disk.exitCode !== metaProbe.exitCode ||
    disk.caseCount !== metaProbe.caseCount ||
    disk.assertionCount !== metaProbe.assertionCount ||
    (metaProbe.specHash ?? '') !== (disk.specHash ?? '') ||
    (metaProbe.command ?? '') !== (disk.command ?? '') ||
    (metaProbe.runnerKind ?? '') !== (disk.runnerKind ?? '') ||
    !sameFiles
  ) {
    return {
      ok: false,
      reason: '.probes/receipt.json does not match .specrule.yaml probe metadata.'
    };
  }

  // Re-verify on-disk probe source files exist inside .probes/ and match recorded probeHash
  const recomputed = crypto.createHash('sha256');
  for (const rel of metaProbe.probeFiles) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    let fileLst: fs.Stats;
    try {
      fileLst = fs.lstatSync(abs);
    } catch {
      return {
        ok: false,
        reason: `Recorded probe source file "${rel}" is missing on disk.`
      };
    }
    if (fileLst.isSymbolicLink() || !fileLst.isFile()) {
      return {
        ok: false,
        reason: `Recorded probe source file "${rel}" is not a regular file.`
      };
    }
    const fileReal = fs.realpathSync(abs);
    const relFromProbes = path.relative(probesReal, fileReal);
    if (!relFromProbes || relFromProbes.startsWith('..') || path.isAbsolute(relFromProbes)) {
      return {
        ok: false,
        reason: `Recorded probe source file "${rel}" escapes .probes/ directory.`
      };
    }
    const normalized = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
    recomputed.update(`PR:${rel}:${normalized}\0`);
  }
  const actualHash = recomputed.digest('hex').slice(0, 16);
  if (actualHash !== metaProbe.probeHash) {
    return {
      ok: false,
      reason: `On-disk probe source hash (${actualHash}) differs from receipt probeHash (${metaProbe.probeHash}).`
    };
  }

  if (metaProbe.runnerKind === 'configured') {
    const cfgCmd = config.verification.probeCommand?.trim() ?? '';
    if (!cfgCmd || metaProbe.command !== cfgCmd) {
      return {
        ok: false,
        reason: 'Configured verification.probeCommand changed after the last probe execution.'
      };
    }
  }
  return { ok: true };
}

export function collectDeclaredSpecTokens(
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

export interface FreshProbeEvaluation {
  receiptSync: { ok: boolean; reason?: string };
  matchesFingerprint: boolean;
  codeDrifted: boolean;
  specDrifted: boolean;
  passed: boolean;
}

/**
 * Single source-of-truth freshness & integrity evaluation for a STRICT adversarial probe receipt.
 * Enforces full-tree `codeFingerprint`, `.probes/receipt.json` consistency, `specHash`, and case/assertion minimums.
 */
export function evaluateFreshProbeReceipt(
  projectRoot: string,
  changeDir: string,
  metaProbe: ProbeReceiptSummary | undefined,
  config: SpecRuleConfig,
  currentCodeFp: string,
  currentSpecHash?: string
): FreshProbeEvaluation {
  const effectiveSpecHash = currentSpecHash ?? computeChangeSpecHash(changeDir);
  const receiptSync = verifyProbeReceiptConsistency(projectRoot, changeDir, metaProbe, config);
  const hasProbe = Boolean(metaProbe);
  const codeDrifted = hasProbe && metaProbe!.codeFingerprint !== currentCodeFp;
  const specDrifted =
    hasProbe && (!metaProbe!.specHash?.trim() || metaProbe!.specHash !== effectiveSpecHash);
  const matchesFingerprint =
    receiptSync.ok &&
    hasProbe &&
    !codeDrifted &&
    metaProbe!.caseCount >= 2 &&
    metaProbe!.assertionCount >= 2;
  const passed = matchesFingerprint && metaProbe!.exitCode === 0 && !specDrifted;
  return {
    receiptSync,
    matchesFingerprint,
    codeDrifted,
    specDrifted,
    passed
  };
}
