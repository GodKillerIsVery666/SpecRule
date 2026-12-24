import fs from 'node:fs';
import path from 'node:path';
import type { ValidationIssue, ValidationResult, WorkflowMode } from '../../types.js';
import { loadConfigSafe } from '../config.js';
import { mergeDeltaSpec } from '../delta-merger.js';
import { computeWorkspaceFingerprint } from '../fingerprint.js';
import { computeFencedLineMask, maskMarkdownFencedCodeBlocks } from '../markdown-fence.js';
import {
  getChangeDir,
  getChangesDir,
  getLivingSpecsDir,
  isValidChangeId,
  toPosixPath
} from '../paths.js';
import {
  parseDeltaSpec,
  parseEvidenceStatus,
  parseLivingSpec,
  parseTasks
} from '../spec-parser.js';
import {
  auditCompetingPlanDirs,
  buildCrossChangeConflictIndex,
  findCrossChangeConflicts
} from './conflicts.js';
import {
  DEFAULT_STALE_CHANGE_DAYS,
  getChangeStaleDays,
  listDeltaSpecCapabilities,
  readChangeMetadata,
  type ValidateOptions
} from './metadata.js';

const PLACEHOLDER_PATTERNS = [
  /示例能力需求/,
  /Example Capability Behavior/,
  /path\/to\/file/i
];

const SCENARIO_HEADING_RE = /^####\s+(?:Scenario\b|场景(?=\s|\[|:|：|$))/i;
const EXPLICIT_SCENARIO_ID_RE = /\[([A-Za-z][A-Za-z0-9_-]{0,15})(?::[a-z]+)?\]/;

function collectDuplicateScenarioIssues(
  markdown: string,
  relFile: string
): ValidationIssue[] {
  const counts = new Map<string, { count: number; firstLine: number }>();
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const { mask } = computeFencedLineMask(lines);
  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const line = lines[i]!;
    if (!SCENARIO_HEADING_RE.test(line)) continue;
    const match = line.match(EXPLICIT_SCENARIO_ID_RE);
    if (!match) continue;
    const id = match[1]!.toUpperCase();
    const prev = counts.get(id);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(id, { count: 1, firstLine: i + 1 });
    }
  }
  const dupIssues: ValidationIssue[] = [];
  for (const [id, info] of counts) {
    if (info.count > 1) {
      dupIssues.push({
        severity: 'error',
        code: 'DUPLICATE_SCENARIO_ID',
        file: relFile,
        line: info.firstLine,
        message: `Duplicate scenario ID [${id}] appears ${info.count} times in ${relFile}. Assign a unique ascending ID per scenario (e.g. [S1], [S2], [S3]...).`
      });
    }
  }
  return dupIssues;
}

export function validateChange(
  projectRoot: string,
  changeId: string,
  options: ValidateOptions = {}
): ValidationResult {
  const strict = Boolean(options.strict);
  const issues: ValidationIssue[] = [];

  if (!isValidChangeId(changeId)) {
    issues.push({
      severity: 'error',
      code: 'INVALID_CHANGE_ID',
      message: `Invalid change ID "${changeId}". Use lowercase kebab-case (e.g. add-user-auth).`
    });
    return { target: `change:${changeId}`, valid: false, issues };
  }

  const changeDir = getChangeDir(projectRoot, changeId);
  if (!fs.existsSync(changeDir)) {
    issues.push({
      severity: 'error',
      code: 'CHANGE_NOT_FOUND',
      message: `Change directory does not exist: ${toPosixPath(path.relative(projectRoot, changeDir))}`
    });
    return { target: `change:${changeId}`, valid: false, issues };
  }

  const meta = readChangeMetadata(changeDir, changeId);
  const mode: WorkflowMode = meta.mode;
  const { config, parseError, configErrors } = loadConfigSafe(projectRoot);
  if (parseError || configErrors.length > 0) {
    issues.push({
      severity: 'error',
      code: 'INVALID_CONFIG',
      file: 'specrule/config.yaml',
      message: `Invalid specrule/config.yaml: ${parseError ?? configErrors.join('; ')}`
    });
  }
  const syncedCaps = new Set(meta.syncedCapabilities ?? []);

  const proposalPath = path.join(changeDir, 'proposal.md');
  const tasksPath = path.join(changeDir, 'tasks.md');
  const evidencePath = path.join(changeDir, 'evidence.md');

  // Quick mode tolerates lazy-omitted proposal.md & tasks.md; full mode requires them (design.md is optional)
  if (mode === 'full' && !fs.existsSync(proposalPath)) {
    issues.push({
      severity: 'error',
      code: 'MISSING_PROPOSAL',
      file: toPosixPath(path.relative(projectRoot, proposalPath)),
      message: 'Missing required proposal.md artifact.'
    });
  }

  // v0.5.1: tasks.md is optional across all modes (validated when present; never blocks when omitted)
  if (fs.existsSync(tasksPath)) {
    const tasksRaw = fs.readFileSync(tasksPath, 'utf8');
    const summary = parseTasks(tasksRaw);
    if (summary.total === 0) {
      issues.push({
        severity: 'error',
        code: 'EMPTY_TASKS',
        file: toPosixPath(path.relative(projectRoot, tasksPath)),
        message: 'tasks.md must contain at least one Markdown checklist item (- [ ] ...).'
      });
    }
    if (strict && PLACEHOLDER_PATTERNS.some((re) => re.test(maskMarkdownFencedCodeBlocks(tasksRaw)))) {
      issues.push({
        severity: 'warning',
        code: 'PLACEHOLDER_TEXT',
        file: toPosixPath(path.relative(projectRoot, tasksPath)),
        message: 'tasks.md still contains template placeholder paths.'
      });
    }
  }

  // Quick mode: validate optional 10-line micro spec.md (tolerates omitted proposal.md & tasks.md)
  const microSpecPath = path.join(changeDir, 'spec.md');
  if (mode === 'quick' && fs.existsSync(microSpecPath)) {
    const relMicro = toPosixPath(path.relative(projectRoot, microSpecPath));
    const microRaw = fs.readFileSync(microSpecPath, 'utf8');
    const microLines = microRaw.split(/\r?\n/);
    const microFence = computeFencedLineMask(microLines);
    if (microFence.hasUnclosedFence) {
      issues.push({
        severity: 'error',
        code: 'SPEC_UNCLOSED_FENCE',
        file: relMicro,
        line: microFence.unclosedFenceLine ?? undefined,
        message: `Unclosed Markdown fenced code block starting at line ${microFence.unclosedFenceLine ?? '?'} in ${relMicro}. Close the fence so subsequent scenarios/invariants are not swallowed.`
      });
    }
    if (strict && /<!--\s*(?:1 句话|1-line|不可破坏|1 non-negotiable)/i.test(maskMarkdownFencedCodeBlocks(microRaw))) {
      issues.push({
        severity: 'warning',
        code: 'PLACEHOLDER_MICRO_SPEC',
        file: relMicro,
        message: 'Quick micro spec.md still contains template placeholder comments; fill in your goal & invariant.'
      });
    }
    if (microLines.length > 30) {
      issues.push({
        severity: 'warning',
        code: 'BLOATED_QUICK_SPEC',
        file: relMicro,
        message: `Quick micro spec.md is ${microLines.length} lines (guideline <= 15 lines). Consider \`specrule mode ${changeId} full\` if scope grew.`
      });
    }
    const scenarioHeadings =
      maskMarkdownFencedCodeBlocks(microRaw).match(
        /^####\s+(?:Scenario\b|场景(?=\s|\[|:|：|$)).+$/gim
      ) ?? [];
    if (scenarioHeadings.length === 0) {
      issues.push({
        severity: 'warning',
        code: 'MISSING_SCENARIO',
        file: relMicro,
        message: 'Quick micro spec.md should define unique ascending [S1], [S2]... scenarios covering happy and negative/boundary paths.'
      });
    }
    issues.push(...collectDuplicateScenarioIssues(microRaw, relMicro));
  }

  const deltaCaps = listDeltaSpecCapabilities(changeDir);
  if (mode === 'full' && deltaCaps.length === 0) {
    issues.push({
      severity: strict ? 'error' : 'warning',
      code: 'MISSING_DELTA_SPECS',
      file: toPosixPath(path.relative(projectRoot, path.join(changeDir, 'specs'))),
      message:
        'Full workflow mode expects at least one delta spec under specs/<capability>/spec.md.'
    });
  }

  for (const cap of deltaCaps) {
    const deltaPath = path.join(changeDir, 'specs', cap, 'spec.md');
    const relDeltaPath = toPosixPath(path.relative(projectRoot, deltaPath));
    const deltaRaw = fs.readFileSync(deltaPath, 'utf8');
    const deltaFence = computeFencedLineMask(deltaRaw.split(/\r?\n/));
    if (deltaFence.hasUnclosedFence) {
      issues.push({
        severity: 'error',
        code: 'SPEC_UNCLOSED_FENCE',
        file: relDeltaPath,
        line: deltaFence.unclosedFenceLine ?? undefined,
        message: `Unclosed Markdown fenced code block starting at line ${deltaFence.unclosedFenceLine ?? '?'} in delta spec "${cap}". Close the fence so subsequent requirements/scenarios are not swallowed.`
      });
    }
    const parsedDelta = parseDeltaSpec(deltaRaw);
    issues.push(...collectDuplicateScenarioIssues(deltaRaw, relDeltaPath));

    if (PLACEHOLDER_PATTERNS.some((re) => re.test(maskMarkdownFencedCodeBlocks(deltaRaw)))) {
      issues.push({
        severity: strict ? 'error' : 'warning',
        code: 'PLACEHOLDER_SPEC',
        file: relDeltaPath,
        message: `Delta spec "${cap}" still contains template placeholder text.`
      });
    }

    let capHasNegativeScenario = false;
    const negRe =
      /\b(?:error|invalid|reject|rejects|throw|throws|fail|fails|failure|empty|null|undefined|negative|overflow|unclosed|malformed|illegal|forbidden|unauthorized|conflict|duplicate|timeout|crash|race|concurrent|exceed|missing|boundary|edge|zero|nan|infinity|idor|leak|redact|tamper|deny|block|rollback|corrupt)\b|(?:非法|无效|错误|异常|拒绝|抛出|失败|空串|空值|负数|越界|边界|未闭合|并发|冲突|重复|越权|崩溃|脱敏|超额|回滚|伪造|拦截|阻断|畸形)/i;

    for (const req of [...parsedDelta.added, ...parsedDelta.modified]) {
      if (req.scenarios.length === 0) {
        issues.push({
          severity: 'error',
          code: 'MISSING_SCENARIO',
          file: relDeltaPath,
          line: req.line,
          message: `Requirement "${req.name}" must define at least one "#### Scenario: ..." block.`
        });
      }
      for (const sc of req.scenarios) {
        if (negRe.test(`${sc.name}\n${sc.body}`)) {
          capHasNegativeScenario = true;
        }
      }
    }

    if (
      strict &&
      parsedDelta.added.length + parsedDelta.modified.length > 0 &&
      !capHasNegativeScenario
    ) {
      issues.push({
        severity: 'warning',
        code: 'MISSING_NEGATIVE_SCENARIO',
        file: relDeltaPath,
        message: `Delta spec "${cap}" only defines happy-path scenario(s). Add at least one negative/boundary/error scenario (e.g. #### Scenario [S2]: ...) so edge cases are specified before TDD.`
      });
    }

    const livingPath = path.join(getLivingSpecsDir(projectRoot), cap, 'spec.md');
    const baseMarkdown = fs.existsSync(livingPath)
      ? fs.readFileSync(livingPath, 'utf8')
      : null;
    const mergeCheck = mergeDeltaSpec(baseMarkdown, deltaRaw, cap, {
      idempotent: true,
      allowAlreadyRemoved: syncedCaps.has(cap)
    });

    for (const err of mergeCheck.errors) {
      issues.push({
        severity: 'error',
        code: 'DELTA_MERGE_ERROR',
        file: relDeltaPath,
        message: err
      });
    }
    for (const warn of mergeCheck.warnings) {
      issues.push({
        severity: 'warning',
        code: 'DELTA_MERGE_WARNING',
        file: relDeltaPath,
        message: warn
      });
    }
  }

  // Cross-change conflict detection directly inside single-change validation
  const conflicts =
    options.precomputedConflicts !== undefined
      ? options.precomputedConflicts.filter((c) => c.changeIds.includes(changeId))
      : findCrossChangeConflicts(projectRoot, changeId);
  const staleThreshold =
    typeof config.workflow.staleDays === 'number' && config.workflow.staleDays >= 1
      ? Math.floor(config.workflow.staleDays)
      : DEFAULT_STALE_CHANGE_DAYS;
  for (const conflict of conflicts) {
    const others = conflict.changeIds.filter((id) => id !== changeId);
    const staleHints: string[] = [];
    const formattedOthers = others.map((otherId) => {
      const staleDays = getChangeStaleDays(projectRoot, otherId);
      if (staleDays >= staleThreshold) {
        staleHints.push(`\`specrule abandon ${otherId} --reason "superseded by ${changeId}"\``);
        return `${otherId} [STALE: ${staleDays}d]`;
      }
      return otherId;
    });
    const abandonNote =
      staleHints.length > 0
        ? ` Stale change(s) detected — isolate cleanly via ${staleHints.join(' or ')}.`
        : '';
    issues.push({
      severity: strict ? 'error' : 'warning',
      code: 'CROSS_CHANGE_CONFLICT',
      file: `specrule/changes/${changeId}/specs/${conflict.capability}/spec.md`,
      message: `Requirement "${conflict.requirement}" in capability "${conflict.capability}" is also touched by active change(s): ${formattedOthers.join(', ')}. Coordinate merge order or run \`specrule sync\`.${abandonNote}`
    });
  }

  for (const extra of config.workflow.extraArtifacts) {
    if (extra.requiredIn === 'all' || extra.requiredIn === mode) {
      const extraPath = path.join(changeDir, extra.file);
      if (!fs.existsSync(extraPath)) {
        issues.push({
          severity: 'error',
          code: 'MISSING_EXTRA_ARTIFACT',
          file: toPosixPath(path.relative(projectRoot, extraPath)),
          message: `Missing required custom artifact "${extra.file}" configured in specrule/config.yaml.`
        });
      }
    }
  }

  if (!options.ignoreEvidenceState) {
    if (fs.existsSync(evidencePath)) {
      const evidenceRaw = fs.readFileSync(evidencePath, 'utf8');
      const fingerprint =
        options.precomputedFingerprint ??
        computeWorkspaceFingerprint(projectRoot, {
          extraInputs: config.verification.inputs
        });
      const ev = parseEvidenceStatus(evidenceRaw, fingerprint, {
        strictFingerprint: strict,
        metaVerifiedFingerprint: meta.verifiedFingerprint
      });

      if (ev.status === 'failed') {
        issues.push({
          severity: 'error',
          code: 'VERIFICATION_FAILED',
          file: toPosixPath(path.relative(projectRoot, evidencePath)),
          message:
            'Latest verification run in evidence.md FAILED. Fix issues and re-run `specrule verify`.'
        });
      } else if (ev.status === 'stale') {
        issues.push({
          severity: strict ? 'error' : 'warning',
          code: 'STALE_EVIDENCE',
          file: toPosixPath(path.relative(projectRoot, evidencePath)),
          message:
            'Workspace files changed after the last verification run. Re-run `specrule verify` for fresh evidence.'
        });
      } else if (ev.status === 'unverified') {
        issues.push({
          severity: 'warning',
          code: 'UNVERIFIED_EVIDENCE',
          file: toPosixPath(path.relative(projectRoot, evidencePath)),
          message:
            'evidence.md contains only manual notes without a deterministic `specrule verify` fingerprint.'
        });
      }
    } else if (strict && mode === 'full') {
      issues.push({
        severity: 'warning',
        code: 'MISSING_EVIDENCE_FILE',
        file: toPosixPath(path.relative(projectRoot, evidencePath)),
        message: 'evidence.md is missing; verification logs will not be persisted across sessions.'
      });
    }
  }

  const hasError = issues.some((i) => i.severity === 'error');
  return {
    target: `change:${changeId}`,
    valid: !hasError,
    issues
  };
}

export function validateLivingSpec(projectRoot: string, capability: string): ValidationResult {
  const specPath = path.join(getLivingSpecsDir(projectRoot), capability, 'spec.md');
  const relPath = toPosixPath(path.relative(projectRoot, specPath));
  const issues: ValidationIssue[] = [];

  if (!fs.existsSync(specPath)) {
    issues.push({
      severity: 'error',
      code: 'SPEC_NOT_FOUND',
      file: relPath,
      message: `Living spec not found: ${relPath}`
    });
    return { target: `spec:${capability}`, valid: false, issues };
  }

  const raw = fs.readFileSync(specPath, 'utf8');
  const livingFence = computeFencedLineMask(raw.split(/\r?\n/));
  if (livingFence.hasUnclosedFence) {
    issues.push({
      severity: 'error',
      code: 'SPEC_UNCLOSED_FENCE',
      file: relPath,
      line: livingFence.unclosedFenceLine ?? undefined,
      message: `Unclosed Markdown fenced code block starting at line ${livingFence.unclosedFenceLine ?? '?'} in living spec "${capability}".`
    });
  }
  const parsed = parseLivingSpec(raw);

  if (parsed.requirements.length === 0) {
    issues.push({
      severity: 'warning',
      code: 'EMPTY_SPEC',
      file: relPath,
      message: `Living spec "${capability}" contains no "### Requirement:" entries under "## Requirements".`
    });
  }

  const seen = new Set<string>();
  for (const req of parsed.requirements) {
    const key = req.name.trim().toLowerCase();
    if (seen.has(key)) {
      issues.push({
        severity: 'error',
        code: 'DUPLICATE_REQUIREMENT',
        file: relPath,
        line: req.line,
        message: `Duplicate requirement "${req.name}" in living spec "${capability}".`
      });
    }
    seen.add(key);

    if (req.scenarios.length === 0) {
      issues.push({
        severity: 'warning',
        code: 'MISSING_SCENARIO',
        file: relPath,
        line: req.line,
        message: `Requirement "${req.name}" has no "#### Scenario:" blocks.`
      });
    }
  }

  return {
    target: `spec:${capability}`,
    valid: !issues.some((i) => i.severity === 'error'),
    issues
  };
}

export function validateAll(
  projectRoot: string,
  options: ValidateOptions = {}
): ValidationResult[] {
  const results: ValidationResult[] = [];
  const { config, parseError, configErrors } = loadConfigSafe(projectRoot);
  if (parseError || configErrors.length > 0) {
    results.push({
      target: 'config:specrule/config.yaml',
      valid: false,
      issues: [
        {
          severity: 'error',
          code: 'INVALID_CONFIG',
          file: 'specrule/config.yaml',
          message: `Invalid specrule/config.yaml: ${parseError ?? configErrors.join('; ')}`
        }
      ]
    });
  }

  const changesDir = getChangesDir(projectRoot);
  if (fs.existsSync(changesDir)) {
    const activeEntries = fs
      .readdirSync(changesDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== 'archive' && entry.name !== 'abandoned')
      .sort((a, b) => a.name.localeCompare(b.name));

    if (activeEntries.length > 0) {
      // Single O(N) conflict pass across all active changes
      const conflictIndex =
        options.precomputedConflicts !== undefined
          ? null
          : buildCrossChangeConflictIndex(projectRoot);

      // Compute workspace code fingerprint at most once across all active changes
      let sharedFingerprint = options.precomputedFingerprint;
      if (
        !options.ignoreEvidenceState &&
        sharedFingerprint === undefined &&
        activeEntries.some((entry) =>
          fs.existsSync(path.join(changesDir, entry.name, 'evidence.md'))
        )
      ) {
        sharedFingerprint = computeWorkspaceFingerprint(projectRoot, {
          extraInputs: config.verification.inputs
        });
      }

      for (const entry of activeEntries) {
        const changeConflicts =
          options.precomputedConflicts !== undefined
            ? options.precomputedConflicts.filter((c) =>
                c.changeIds.includes(entry.name)
              )
            : (conflictIndex?.byChangeId.get(entry.name) ?? []);
        results.push(
          validateChange(projectRoot, entry.name, {
            ...options,
            precomputedConflicts: changeConflicts,
            precomputedFingerprint: sharedFingerprint
          })
        );
      }
    }
  }

  const specsDir = getLivingSpecsDir(projectRoot);
  if (fs.existsSync(specsDir)) {
    const entries = fs.readdirSync(specsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const specFile = path.join(specsDir, entry.name, 'spec.md');
        if (fs.existsSync(specFile)) {
          results.push(validateLivingSpec(projectRoot, entry.name));
        }
      }
    }
  }

  const competingFiles = auditCompetingPlanDirs(projectRoot);
  if (competingFiles.length > 0) {
    const isBlocking = config.workflow.guardMode === 'block' || Boolean(options.strict);
    results.push({
      target: 'workspace:single-source-of-truth',
      valid: !isBlocking,
      issues: [
        {
          severity: isBlocking ? 'error' : 'warning',
          code: 'COMPETING_PLANS_DETECTED',
          file: competingFiles[0],
          message: `Detected ${competingFiles.length} file(s) in competing plan/change directory (${competingFiles.slice(0, 3).join(', ')}). Consolidate into \`specrule/changes/\`.`
        }
      ]
    });
  }

  return results;
}
