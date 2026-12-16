import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type {
  ChangeMetadata,
  ValidationIssue,
  ValidationResult,
  WorkflowMode
} from '../types.js';
import { mergeDeltaSpec } from './delta-merger.js';
import {
  CHANGE_META_FILE,
  getChangeDir,
  getChangesDir,
  getLivingSpecsDir,
  isValidChangeId,
  toPosixPath
} from './paths.js';
import {
  hasRealEvidence,
  parseDeltaSpec,
  parseLivingSpec,
  parseTasks
} from './spec-parser.js';

export interface ValidateOptions {
  strict?: boolean;
}

const PLACEHOLDER_PATTERNS = [
  /示例能力需求/,
  /Example Capability Behavior/,
  /path\/to\/file/i
];

export function listDeltaSpecCapabilities(changeDir: string): string[] {
  const specsDir = path.join(changeDir, 'specs');
  if (!fs.existsSync(specsDir)) return [];
  const entries = fs.readdirSync(specsDir, { withFileTypes: true });
  const capabilities: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const specFile = path.join(specsDir, entry.name, 'spec.md');
      if (fs.existsSync(specFile)) {
        capabilities.push(entry.name);
      }
    }
  }
  return capabilities.sort();
}

export function readChangeMetadata(changeDir: string, changeId: string): ChangeMetadata {
  const metaPath = path.join(changeDir, CHANGE_META_FILE);
  if (fs.existsSync(metaPath)) {
    const raw = fs.readFileSync(metaPath, 'utf8');
    const parsed = (YAML.parse(raw) ?? {}) as Partial<ChangeMetadata>;
    return {
      id: parsed.id ?? changeId,
      title: parsed.title ?? changeId,
      mode: parsed.mode === 'quick' ? 'quick' : 'full',
      phase: parsed.phase ?? 'propose',
      createdAt: parsed.createdAt ?? new Date().toISOString(),
      updatedAt: parsed.updatedAt ?? new Date().toISOString(),
      branch: parsed.branch,
      worktree: parsed.worktree
    };
  }
  return {
    id: changeId,
    title: changeId,
    mode: 'full',
    phase: 'propose',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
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

  const proposalPath = path.join(changeDir, 'proposal.md');
  const designPath = path.join(changeDir, 'design.md');
  const tasksPath = path.join(changeDir, 'tasks.md');
  const evidencePath = path.join(changeDir, 'evidence.md');

  if (!fs.existsSync(proposalPath)) {
    issues.push({
      severity: 'error',
      code: 'MISSING_PROPOSAL',
      file: toPosixPath(path.relative(projectRoot, proposalPath)),
      message: 'Missing required proposal.md artifact.'
    });
  }

  if (mode === 'full' && !fs.existsSync(designPath)) {
    issues.push({
      severity: strict ? 'error' : 'warning',
      code: 'MISSING_DESIGN',
      file: toPosixPath(path.relative(projectRoot, designPath)),
      message: 'Full workflow mode recommends design.md documenting architecture and brainstorm trade-offs.'
    });
  }

  if (!fs.existsSync(tasksPath)) {
    issues.push({
      severity: 'error',
      code: 'MISSING_TASKS',
      file: toPosixPath(path.relative(projectRoot, tasksPath)),
      message: 'Missing required tasks.md artifact.'
    });
  } else {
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
    if (strict && PLACEHOLDER_PATTERNS.some((re) => re.test(tasksRaw))) {
      issues.push({
        severity: 'warning',
        code: 'PLACEHOLDER_TEXT',
        file: toPosixPath(path.relative(projectRoot, tasksPath)),
        message: 'tasks.md still contains template placeholder paths.'
      });
    }
  }

  const deltaCaps = listDeltaSpecCapabilities(changeDir);
  if (mode === 'full' && deltaCaps.length === 0) {
    issues.push({
      severity: strict ? 'error' : 'warning',
      code: 'MISSING_DELTA_SPECS',
      file: toPosixPath(path.relative(projectRoot, path.join(changeDir, 'specs'))),
      message: 'Full workflow mode expects at least one delta spec under specs/<capability>/spec.md.'
    });
  }

  for (const cap of deltaCaps) {
    const deltaPath = path.join(changeDir, 'specs', cap, 'spec.md');
    const relDeltaPath = toPosixPath(path.relative(projectRoot, deltaPath));
    const deltaRaw = fs.readFileSync(deltaPath, 'utf8');
    const parsedDelta = parseDeltaSpec(deltaRaw);

    if (strict && PLACEHOLDER_PATTERNS.some((re) => re.test(deltaRaw))) {
      issues.push({
        severity: 'error',
        code: 'PLACEHOLDER_SPEC',
        file: relDeltaPath,
        message: `Delta spec "${cap}" still contains template placeholder text.`
      });
    }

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
    }

    // Dry-run merge against current living spec to detect drift or broken references early
    const livingPath = path.join(getLivingSpecsDir(projectRoot), cap, 'spec.md');
    const baseMarkdown = fs.existsSync(livingPath) ? fs.readFileSync(livingPath, 'utf8') : null;
    const mergeCheck = mergeDeltaSpec(baseMarkdown, deltaRaw, cap);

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

  if (fs.existsSync(evidencePath)) {
    const evidenceRaw = fs.readFileSync(evidencePath, 'utf8');
    if (strict && meta.phase === 'archive' && !hasRealEvidence(evidenceRaw)) {
      issues.push({
        severity: 'error',
        code: 'MISSING_EVIDENCE',
        file: toPosixPath(path.relative(projectRoot, evidencePath)),
        message: 'evidence.md has no recorded verification command output or review pass status.'
      });
    }
  } else if (strict) {
    issues.push({
      severity: 'warning',
      code: 'MISSING_EVIDENCE_FILE',
      file: toPosixPath(path.relative(projectRoot, evidencePath)),
      message: 'evidence.md is missing; verification logs will not be persisted across sessions.'
    });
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

  const changesDir = getChangesDir(projectRoot);
  if (fs.existsSync(changesDir)) {
    const entries = fs.readdirSync(changesDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name !== 'archive') {
        results.push(validateChange(projectRoot, entry.name, options));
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

  return results;
}
