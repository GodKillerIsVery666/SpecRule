import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ResolvedLanguage } from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { getChangeSummary, listActiveChangeIds } from './change-manager/lifecycle.js';
import { SpecRuleError } from './errors.js';
import { computeArtifactsFingerprint, computeWorkspaceFingerprint } from './fingerprint.js';
import { getChangeDir, toPosixPath } from './paths.js';
import { computeChangeSpecHash } from './probe-runner/receipt-store.js';
import { querySpecContext } from './spec-index.js';
import { readChangeMetadata } from './validator.js';

export type VerificationFreshness = 'fresh' | 'stale' | 'unverified';

export interface HandoffSummary {
  generatedAt: string;
  projectRoot: string;
  branch: string | null;
  dirtyFiles: string[];
  activeChanges: string[];
  changeId: string | null;
  title?: string;
  mode?: 'full' | 'quick';
  phase?: string;
  tasks?: { completed: number; total: number };
  evidenceStatus?: string;
  verificationFreshness: VerificationFreshness;
  specHash: string | null;
  redStatus: string;
  probeStatus: string;
  reviewStatus: string;
  invariants: string[];
  nextStep: string;
}

const FORBIDDEN_HANDOFF_OUT_RE =
  /(?:^|\/)(?:\.git(?:\/|$)|specrule\/(?:\.stores(?:\/|$)|stores\.lock$|config\.yaml$|changes\/[^/]+\/(?:\.probes(?:\/|$)|\.specrule\.yaml$))|(?:docs\/plans|docs\/superplans|openspec\/changes)(?:\/|$))/i;

function readGitReadOnlySnapshot(projectRoot: string): {
  branch: string | null;
  dirtyFiles: string[];
} {
  let branch: string | null = null;
  const dirtyFiles: string[] = [];
  try {
    const b = execFileSync('git', ['branch', '--show-current'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    branch = b || '(detached HEAD)';
  } catch {
    return { branch: null, dirtyFiles: [] };
  }
  try {
    const raw = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    for (const line of raw.split(/\r?\n/)) {
      if (line.trim()) dirtyFiles.push(line.trim());
    }
  } catch {}
  return { branch, dirtyFiles: dirtyFiles.slice(0, 30) };
}

export function buildHandoffSummary(
  projectRoot: string,
  requestedChangeId?: string,
  lang: ResolvedLanguage = 'en'
): HandoffSummary {
  const activeChanges = listActiveChangeIds(projectRoot);
  const gitSnap = readGitReadOnlySnapshot(projectRoot);
  const ctx = querySpecContext(projectRoot, [], { lang, maxLines: 25 });
  const invariants = ctx.matchedSpecs
    .flatMap((m) => m.invariants.slice(0, 2).map((inv) => `[${m.capability}] ${inv}`))
    .slice(0, 8);

  let targetId = requestedChangeId?.trim() || '';
  if (targetId) {
    if (!fs.existsSync(getChangeDir(projectRoot, targetId))) {
      throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${targetId}" not found.`);
    }
  } else if (activeChanges.length === 1) {
    targetId = activeChanges[0]!;
  }

  if (!targetId) {
    const nextStep =
      activeChanges.length === 0
        ? 'No active changes; start one with `specrule new <id>` or review living specs via `specrule context`.'
        : `Multiple active changes (${activeChanges.join(', ')}); pass an explicit change ID to \`specrule handoff <id>\`.`;
    return {
      generatedAt: new Date().toISOString(),
      projectRoot,
      branch: gitSnap.branch,
      dirtyFiles: gitSnap.dirtyFiles,
      activeChanges,
      changeId: null,
      verificationFreshness: 'unverified',
      specHash: null,
      redStatus: 'n/a',
      probeStatus: 'n/a',
      reviewStatus: 'n/a',
      invariants,
      nextStep
    };
  }

  const changeDir = getChangeDir(projectRoot, targetId);
  const meta = readChangeMetadata(changeDir, targetId);
  const summary = getChangeSummary(projectRoot, targetId);
  const specHash = computeChangeSpecHash(changeDir);
  const liveCodeFp = computeWorkspaceFingerprint(projectRoot);
  const liveArtFp = computeArtifactsFingerprint(projectRoot, targetId);

  let verificationFreshness: VerificationFreshness = 'unverified';
  if (meta.verifiedFingerprint) {
    const codeFresh = meta.verifiedFingerprint === liveCodeFp;
    const artFresh =
      !meta.verifiedArtifactsFingerprint || meta.verifiedArtifactsFingerprint === liveArtFp;
    verificationFreshness = codeFresh && artFresh ? 'fresh' : 'stale';
  }

  const redStatus = meta.redEvidence
    ? `${meta.redEvidence.quality} (${meta.redEvidence.testFiles.length} test file(s), failed=${meta.redEvidence.failedCount})`
    : meta.mode === 'quick'
      ? 'not-required (quick)'
      : 'missing';

  const probeStatus = meta.probe
    ? `${meta.probe.exitCode === 0 ? 'pass' : 'fail'} (cases=${meta.probe.caseCount}, assertions=${meta.probe.assertionCount}, hash=${meta.probe.probeHash}, specFresh=${meta.probe.specHash === specHash})`
    : 'none';

  const reviewStatus = meta.review
    ? `stage1=${meta.review.stage1 ?? 'pending'}, stage2=${meta.review.stage2 ?? 'pending'}, tier=${meta.review.tier ?? meta.review.computedTier ?? 'unknown'}`
    : 'pending';

  return {
    generatedAt: new Date().toISOString(),
    projectRoot,
    branch: gitSnap.branch,
    dirtyFiles: gitSnap.dirtyFiles,
    activeChanges,
    changeId: targetId,
    title: summary.title,
    mode: summary.mode,
    phase: summary.phase,
    tasks: { completed: summary.tasks.completed, total: summary.tasks.total },
    evidenceStatus: summary.evidenceStatus,
    verificationFreshness,
    specHash,
    redStatus,
    probeStatus,
    reviewStatus,
    invariants,
    nextStep: summary.recommendedNext
  };
}

export function renderHandoffMarkdown(
  summary: HandoffSummary,
  lang: ResolvedLanguage = 'en'
): string {
  const isZh = lang === 'zh-CN';
  const lines: string[] = [
    isZh
      ? `# SpecRule 会话交接摘要${summary.changeId ? ` — ${summary.changeId}` : ''}`
      : `# SpecRule Session Handoff${summary.changeId ? ` — ${summary.changeId}` : ''}`,
    '',
    `- **${isZh ? '生成时间' : 'Generated'}**: ${summary.generatedAt}`,
    `- **${isZh ? '分支' : 'Branch'}**: ${summary.branch ?? 'N/A'}`,
    `- **${isZh ? '活跃变更' : 'Active Changes'}**: ${summary.activeChanges.length > 0 ? summary.activeChanges.join(', ') : 'none'}`
  ];

  if (summary.changeId) {
    lines.push(
      `- **${isZh ? '模式与阶段' : 'Mode & Phase'}**: ${summary.mode} / ${summary.phase} (${isZh ? '任务' : 'tasks'} ${summary.tasks?.completed ?? 0}/${summary.tasks?.total ?? 0})`,
      `- **${isZh ? '验证新鲜度' : 'Verification Freshness'}**: ${summary.verificationFreshness} (evidence=${summary.evidenceStatus}, specHash=\`${summary.specHash ?? 'none'}\`)`,
      `- **TDD RED**: ${summary.redStatus}`,
      `- **Probe**: ${summary.probeStatus}`,
      `- **Review**: ${summary.reviewStatus}`
    );
  }

  lines.push(`- **${isZh ? '建议下一步' : 'Next Step'}**: ${summary.nextStep}`);

  if (summary.invariants.length > 0) {
    lines.push('', isZh ? '## 必须守住的活规范不变量' : '## Living-Spec Invariants (MUST Preserve)');
    for (const inv of summary.invariants) {
      lines.push(`- ${inv}`);
    }
  }

  if (summary.dirtyFiles.length > 0) {
    lines.push('', isZh ? '## 当前工作区未提交文件' : '## Working Tree Status');
    for (const df of summary.dirtyFiles.slice(0, 20)) {
      lines.push(`- \`${df}\``);
    }
  }

  return `${lines.join('\n')}\n`;
}

function resolveRealThroughExistingAncestor(targetAbs: string): string {
  const abs = path.resolve(targetAbs);
  const trailing: string[] = [];
  let cur = abs;
  while (true) {
    try {
      const realBase = fs.realpathSync.native(cur);
      return trailing.length > 0 ? path.join(realBase, ...trailing.reverse()) : realBase;
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      trailing.push(path.basename(cur));
      cur = parent;
    }
  }
}

export function writeHandoffFileSafely(
  projectRoot: string,
  markdown: string,
  options: { temp?: boolean; out?: string; changeId?: string | null }
): string {
  if (options.temp && options.out) {
    throw new SpecRuleError('INVALID_ARGUMENT', 'Options --temp and --out are mutually exclusive.');
  }

  let targetAbs: string;
  if (options.temp) {
    const realProjectRoot = resolveRealThroughExistingAncestor(projectRoot);
    const normRoot =
      process.platform === 'win32' || process.platform === 'darwin'
        ? realProjectRoot.toLowerCase()
        : realProjectRoot;
    const repoKey = crypto.createHash('sha256').update(normRoot).digest('hex').slice(0, 12);
    const label = (options.changeId ?? 'workspace').replace(/[^A-Za-z0-9_-]/g, '_');
    targetAbs = path.join(os.tmpdir(), 'specrule-handoff', `${repoKey}-${label}.md`);
  } else if (options.out) {
    targetAbs = path.isAbsolute(options.out)
      ? path.resolve(options.out)
      : path.resolve(projectRoot, options.out);
    const realRoot = resolveRealThroughExistingAncestor(projectRoot);
    const realTarget = resolveRealThroughExistingAncestor(targetAbs);
    const cmp = (p: string) =>
      process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p;
    const cmpRoot = cmp(realRoot);
    const cmpTarget = cmp(realTarget);
    if (cmpTarget === cmpRoot || cmpTarget.startsWith(cmpRoot + path.sep)) {
      const relPosix = toPosixPath(path.relative(realRoot, realTarget));
      if (FORBIDDEN_HANDOFF_OUT_RE.test(relPosix)) {
        throw new SpecRuleError(
          'INVALID_ARGUMENT',
          `Refusing to write handoff into protected repository path "${relPosix}". Use stdout or --temp instead.`
        );
      }
    }
    try {
      const commonDirRaw = execFileSync('git', ['rev-parse', '--git-common-dir'], {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      }).trim();
      if (commonDirRaw) {
        const realCommon = resolveRealThroughExistingAncestor(path.resolve(projectRoot, commonDirRaw));
        const cmpCommon = cmp(realCommon);
        if (cmpTarget === cmpCommon || cmpTarget.startsWith(cmpCommon + path.sep)) {
          throw new SpecRuleError(
            'INVALID_ARGUMENT',
            'Refusing to write handoff into Git metadata directory. Use stdout or --temp instead.'
          );
        }
      }
    } catch (err) {
      if (err instanceof SpecRuleError) throw err;
    }
  } else {
    throw new SpecRuleError('INVALID_ARGUMENT', 'Either --temp or --out must be specified.');
  }

  writeFileAtomically(targetAbs, markdown);
  return targetAbs;
}
