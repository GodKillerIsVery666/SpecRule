import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { ProbeReceiptSummary } from '../../types.js';
import { writeFileAtomically } from '../atomic-fs.js';
import { loadConfig } from '../config.js';
import { SpecRuleError } from '../errors.js';
import { computeWorkspaceFingerprint } from '../fingerprint.js';
import { CHANGE_META_FILE, getChangeDir, isValidChangeId, toPosixPath } from '../paths.js';
import { readChangeMetadata } from '../validator.js';
import { discoverSingleCSharpTestProject, isDotnetZeroTestOutput } from './csharp-probe.js';
import {
  resolveGradlePromoteDirRel,
  verifyGradleProbeXmlResults,
  verifyGradleStdoutExecution
} from './gradle-probe.js';
import {
  extractJvmTypesWithPackage,
  isMavenSurefireZeroTestOutput,
  resolveMavenPromoteDirRel
} from './jvm-probe.js';
import { cleanupMountedArtifacts, resolveContainedProbeTargetDir } from './mount-helpers.js';
import { listProbeFiles } from './receipt-store.js';
import { detectProbeRunnerCommand, execCommandWithTimeout } from './runner-detect.js';
import { verifyCargoProbeExecution } from './rust-probe.js';
import { assertProbeStackMatchesRepo, staticAuditProbeFiles } from './static-audit.js';
import {
  MAX_PROBE_ATTEMPTS,
  PROBE_RECEIPT_FILE,
  PROBES_DIR_NAME,
  WIN_RESERVED_DEVICE_RE,
  type PromoteProbesResult,
  type RunProbesOptions,
  type RunProbesResult
} from './types.js';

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
  const prevProbe = existingMeta.probe;
  const sameCodeFp = prevProbe?.codeFingerprint === fpBefore;
  // When a previously PASSING probe is invalidated solely because change specs were revised
  // (`specHash` changed), allow re-binding on the new `(codeFingerprint, specHash)` pair so
  // `finish` ("Re-run specrule probe") and `MAX_PROBE_ATTEMPTS` never Catch-22 deadlock.
  // Failing probes (`exitCode !== 0`) stay strictly bound to `codeFingerprint` so tweaking
  // `spec.md` can NEVER reset the 2-attempt anti-rewrite cap.
  const prevPassedAndSpecChanged =
    sameCodeFp &&
    prevProbe?.exitCode === 0 &&
    typeof prevProbe.specHash === 'string' &&
    prevProbe.specHash !== audit.specHash;
  const prevAttempts =
    sameCodeFp && !prevPassedAndSpecChanged ? (prevProbe?.attempts ?? 1) : 0;
  if (prevAttempts >= MAX_PROBE_ATTEMPTS) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Reached hard limit of ${MAX_PROBE_ATTEMPTS} probe attempt(s) on code fingerprint \`${fpBefore}\`. Do NOT loop rewriting probes — either fix production code (changing code fingerprint) or adjudicate the probe finding explicitly in \`specrule review\`.`
    );
  }

  const runnerPlan = detectProbeRunnerCommand(
    projectRoot,
    changeId,
    probeFiles,
    config,
    options.command
  );
  const {
    command,
    runnerKind,
    argv,
    tempFiles,
    createdDirs,
    env,
    isUnittestFallback,
    isDotnetNative,
    isMavenNative,
    isGradleNative,
    isGradleStdoutGuard,
    gradleExpectedFqns,
    rustExpectedStems
  } = runnerPlan;

  let runResult: {
    exitCode: number;
    timedOut: boolean;
    durationMs: number;
    output: string;
    stdout?: string;
    stderr?: string;
  };
  try {
    runResult = await execCommandWithTimeout(
      command,
      projectRoot,
      options.timeoutMs ?? (isGradleNative || isGradleStdoutGuard ? 120_000 : 60_000),
      env,
      argv
    );
  } finally {
    cleanupMountedArtifacts(tempFiles, createdDirs);
  }

  if (isUnittestFallback && runResult.exitCode === 0 && /^Ran 0 tests\b/m.test(runResult.output)) {
    runResult = {
      ...runResult,
      exitCode: 5,
      output: `${runResult.output}\nPROBE_INVALID: unittest discovered 0 tests (use unittest.TestCase subclasses or install pytest).`
    };
  }
  if (isDotnetNative && runResult.exitCode === 0 && isDotnetZeroTestOutput(runResult.output)) {
    runResult = {
      ...runResult,
      exitCode: 5,
      output: `${runResult.output}\nPROBE_INVALID: dotnet test executed 0 matching probe tests (ensure a public non-partial test class with [Fact]/[Test]/[TestMethod] exists).`
    };
  }
  if (isMavenNative && runResult.exitCode === 0 && isMavenSurefireZeroTestOutput(runResult.output)) {
    runResult = {
      ...runResult,
      exitCode: 5,
      output: `${runResult.output}\nPROBE_INVALID: Maven Surefire executed 0 matching probe tests (ensure a top-level concrete test class with @Test methods exists and is not skipped).`
    };
  }
  if (isGradleNative && runResult.exitCode === 0) {
    const gradleXmlCheck = verifyGradleProbeXmlResults(
      projectRoot,
      gradleExpectedFqns ?? [],
      runResult.output
    );
    if (!gradleXmlCheck.ok) {
      runResult = {
        ...runResult,
        exitCode: 5,
        output: `${runResult.output}\nPROBE_INVALID: ${gradleXmlCheck.reason}`
      };
    }
  } else if (isGradleStdoutGuard && runResult.exitCode === 0) {
    const gradleStdCheck = verifyGradleStdoutExecution(runResult.output, false);
    if (!gradleStdCheck.ok) {
      runResult = {
        ...runResult,
        exitCode: 5,
        output: `${runResult.output}\nPROBE_INVALID: ${gradleStdCheck.reason}`
      };
    }
  }
  if (rustExpectedStems && rustExpectedStems.length > 0 && runResult.exitCode === 0) {
    const cargoCheck = verifyCargoProbeExecution(
      runResult.output,
      rustExpectedStems,
      runResult.stderr,
      runResult.stdout
    );
    if (!cargoCheck.ok) {
      runResult = {
        ...runResult,
        exitCode: 5,
        output: `${runResult.output}\nPROBE_INVALID: ${cargoCheck.reason}`
      };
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
    probeFiles,
    command,
    runnerKind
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

function toSnakeIdentifier(raw: string, fallback: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `p_${cleaned}` : cleaned;
}

function capStemLength(stem: string, maxLen: number): string {
  if (stem.length <= maxLen) return stem;
  const suffix = crypto.createHash('sha256').update(stem).digest('hex').slice(0, 8);
  return `${stem.slice(0, Math.max(8, maxLen - 9)).replace(/_+$/, '')}_${suffix}`;
}

function buildPromotedProbeFileName(rel: string, changeId: string, rawContent?: string): string {
  const origBase = path.basename(rel);
  if (/\.py$/i.test(origBase)) {
    const rest = origBase
      .replace(/^(?:__sr_probe_|test_sr_probe_)/i, '')
      .replace(/\.py$/i, '');
    const cid = toSnakeIdentifier(changeId, 'chg');
    const suf = toSnakeIdentifier(rest, 'case');
    return `${capStemLength(`test_probe_${cid}_${suf}`, 96)}.py`;
  }
  if (/\.rs$/i.test(origBase)) {
    const rest = origBase
      .replace(/^(?:__sr_probe_|sr_probe_)/i, '')
      .replace(/(?:_test)?\.rs$/i, '');
    const cid = toSnakeIdentifier(changeId, 'chg');
    const suf = toSnakeIdentifier(rest, 'case');
    return `${capStemLength(`probe_${cid}_${suf}`, 96)}.rs`;
  }
  if (/\.go$/i.test(origBase)) {
    const rest = origBase
      .replace(/^(?:__sr_probe_|sr_probe_)/i, '')
      .replace(/(?:_test)?\.go$/i, '');
    const cid = toSnakeIdentifier(changeId, 'chg');
    const suf = toSnakeIdentifier(rest, 'case');
    return `${capStemLength(`probe_${cid}_${suf}`, 90)}_test.go`;
  }
  if (/\.cs$/i.test(origBase)) {
    const rest = origBase
      .replace(/^(?:__sr_probe_|SrProbe)/i, '')
      .replace(/(?:Tests?)?\.cs$/i, '');
    const toPascal = (raw: string, fallback: string): string => {
      const parts = raw
        .replace(/[^A-Za-z0-9]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((p) => p[0]!.toUpperCase() + p.slice(1));
      const joined = parts.join('') || fallback;
      return /^[0-9]/.test(joined) ? `P${joined}` : joined;
    };
    const cid = toPascal(changeId, 'Chg');
    const suf = toPascal(rest, 'Case');
    return `${capStemLength(`Probe${cid}${suf}Tests`, 96)}.cs`;
  }
  if (/\.(?:java|kt)$/i.test(origBase)) {
    const ext = origBase.toLowerCase().endsWith('.kt') ? '.kt' : '.java';
    if (ext === '.java' && rawContent) {
      const pub = extractJvmTypesWithPackage(rawContent, false).types.find(
        (t) => !t.isNested && t.modifiers.includes('public')
      );
      if (pub && /^[A-Za-z_][A-Za-z0-9_]*$/.test(pub.name)) {
        return `${pub.name}.java`;
      }
    }
    const rest = origBase
      .replace(/^(?:__sr_probe_|SrProbe)/i, '')
      .replace(/(?:Tests?)?\.(?:java|kt)$/i, '');
    const toPascal = (raw: string, fallback: string): string => {
      const parts = raw
        .replace(/[^A-Za-z0-9]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((p) => p[0]!.toUpperCase() + p.slice(1));
      const joined = parts.join('') || fallback;
      return /^[0-9]/.test(joined) ? `P${joined}` : joined;
    };
    const cid = toPascal(changeId, 'Chg');
    const suf = toPascal(rest, 'Case');
    return `${capStemLength(`Probe${cid}${suf}Test`, 96)}${ext}`;
  }
  return origBase.replace(/^__sr_probe_/i, `probe-${changeId}-`);
}

export function promoteChangeProbes(
  projectRoot: string,
  changeId: string
): PromoteProbesResult {
  if (!isValidChangeId(changeId)) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Invalid changeId "${changeId}" for --promote.`
    );
  }
  const probeFiles = listProbeFiles(projectRoot, changeId);
  if (probeFiles.length === 0) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `No probe files found under specrule/changes/${changeId}/${PROBES_DIR_NAME}/ to promote.`
    );
  }

  // Containment & symlink check on target test directory (for single-.csproj C# repos outside `tests/`,
  // promote directly into the discovered test project dir so `dotnet test` compiles it cleanly).
  let promoteTargetRel = 'tests';
  if (probeFiles.every((p) => p.toLowerCase().endsWith('.cs'))) {
    const csProj = discoverSingleCSharpTestProject(projectRoot, null);
    if (csProj) {
      const relProjDir = toPosixPath(path.relative(projectRoot, csProj.targetDir));
      if (relProjDir && relProjDir !== '.') {
        promoteTargetRel = relProjDir;
      }
    }
  } else if (probeFiles.length === 1 && /\.(?:java|kt)$/i.test(probeFiles[0]!)) {
    const jvmDir =
      resolveMavenPromoteDirRel(projectRoot, probeFiles[0]!) ??
      resolveGradlePromoteDirRel(projectRoot, probeFiles[0]!);
    if (jvmDir) {
      promoteTargetRel = jvmDir;
    }
  }
  const { absDir: testsDir, createdDirs } = resolveContainedProbeTargetDir(projectRoot, promoteTargetRel, {
    allowCreate: true
  });

  const existingEntries = new Map<string, string>();
  try {
    for (const name of fs.readdirSync(testsDir)) {
      existingEntries.set(name.toLowerCase(), name);
    }
  } catch (err) {
    cleanupMountedArtifacts([], createdDirs);
    throw err;
  }

  // Pre-flight ALL targets BEFORE writing any file (all-or-nothing, zero partial clobber)
  const plan: Array<{
    from: string;
    toRel: string;
    absDst: string;
    rewritten: string;
    idempotentSkip: boolean;
  }> = [];
  const plannedLowerNames = new Set<string>();

  try {
    for (const rel of probeFiles) {
      const absSrc = path.join(projectRoot, ...rel.split('/'));
      const raw = fs.readFileSync(absSrc, 'utf8');
      const rawBase = buildPromotedProbeFileName(rel, changeId, raw);
      const baseName = path.basename(rawBase);
      const stem = baseName.split('.')[0] ?? '';
      if (
        !baseName ||
        baseName !== rawBase ||
        /[\\/:*?"<>|\0]/.test(baseName) ||
        baseName.includes('..') ||
        WIN_RESERVED_DEVICE_RE.test(stem)
      ) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Refusing unsafe promoted probe filename "${rawBase}".`
        );
      }
      const lowerName = baseName.toLowerCase();
      if (plannedLowerNames.has(lowerName)) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Case-insensitive filename collision while promoting "${baseName}".`
        );
      }
      plannedLowerNames.add(lowerName);

      const absDst = path.join(testsDir, baseName);
      const toRel = toPosixPath(path.relative(projectRoot, absDst));
      // Adjust 4-level deep relative imports (`specrule/changes/<id>/.probes/`) -> 1-level `tests/`
      // Covers static `from`, side-effect `import '...'`, `require(...)`, `require.resolve(...)`,
      // dynamic `import(...)`, and `vi.mock(...)` / `jest.mock(...)`
      const rewritten = raw.replace(
        /((?:\b(?:from|import)\s+|(?:\brequire(?:\.resolve)?|\bimport|\b(?:vi|jest)\.(?:do)?[Mm]ock)\s*\(\s*)['"`])(?:\.\.\/){4}/g,
        '$1../'
      );

      // Check existing entry (exact or case-insensitive) via lstatSync (catches dangling symlinks too!)
      const collidingName = existingEntries.get(lowerName);
      let exactLst: fs.Stats | null = null;
      try {
        exactLst = fs.lstatSync(absDst);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
      }

      if (collidingName && collidingName !== baseName) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Refusing to promote "${rel}" to "${toRel}" because case-conflicting entry "tests/${collidingName}" already exists.`
        );
      }

      let idempotentSkip = false;
      if (exactLst) {
        if (exactLst.isSymbolicLink() || !exactLst.isFile()) {
          throw new SpecRuleError(
            'PROBE_INVALID',
            `PROBE_INVALID: Refusing to overwrite existing symlink or non-file "${toRel}" during --promote.`
          );
        }
        const existingContent = fs.readFileSync(absDst, 'utf8');
        if (existingContent === rewritten) {
          idempotentSkip = true;
        } else {
          throw new SpecRuleError(
            'PROBE_INVALID',
            `PROBE_INVALID: Refusing to overwrite existing user test file "${toRel}" with different content during --promote. Rename or merge manually.`
          );
        }
      }

      plan.push({ from: rel, toRel, absDst, rewritten, idempotentSkip });
    }
  } catch (err) {
    cleanupMountedArtifacts([], createdDirs);
    throw err;
  }

  const createdFiles: string[] = [];
  const promotedFiles: Array<{ from: string; to: string }> = [];
  try {
    for (const item of plan) {
      if (!item.idempotentSkip) {
        fs.writeFileSync(item.absDst, item.rewritten, { encoding: 'utf8', flag: 'wx' });
        createdFiles.push(item.absDst);
      }
      promotedFiles.push({ from: item.from, to: item.toRel });
    }
  } catch (err) {
    cleanupMountedArtifacts(createdFiles, createdDirs);
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Target test file appeared concurrently during --promote; aborted without overwriting.`
      );
    }
    throw err;
  }

  return { changeId, promotedFiles };
}

