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
import { resolveGitProjectContext, toProjectRelPath } from './git-commits.js';
import { getChangeDir, toPosixPath } from './paths.js';
import { computeChangeSpecHash } from './probe-runner/receipt-store.js';
import { collectActiveGuardrailSummaries } from './spec-guardrails.js';
import { querySpecContext } from './spec-index.js';
import { extractMentionedPathsFromText } from './spec-index/helpers.js';
import { listDeltaSpecCapabilities, readChangeMetadata } from './validator.js';
import { collectWorkingAgreements } from './working-agreements.js';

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
  workingAgreements: string[];
  invariants: string[];
  activeGuardrails: string[];
  contextHint: string;
  nextStep: string;
}

const FORBIDDEN_HANDOFF_OUT_RE =
  /(?:^|\/)(?:\.git(?:\/|$)|specrule\/(?:\.stores(?:\/|$)|stores\.lock$|config\.yaml$|protocol\.json$|spec-index\.json$|local-rules\.md$|project\.md$|specs(?:\/|$)|changes(?:\/|$))|\.claude\/(?:hooks(?:\/|$)|commands(?:\/|$)|settings(?:\.local)?\.json$)|\.agents\/plugins\/specrule\/(?:hooks(?:\/|$)|rules(?:\/|$)|plugin\.json$|hooks\.json$)|\.husky(?:\/|$)|\.github\/workflows(?:\/|$)|(?:docs\/plans|docs\/superplans|openspec\/changes)(?:\/|$))/i;

const ANSI_AND_CTRL_RE =
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[ -/]*[@-~]|\x9b[0-9;?]*[ -/]*[@-~]|[\x00-\x1f\x7f-\x9f]/g;

function sanitizeHandoffText(raw: string, preserveSpaces = false): string {
  if (preserveSpaces) {
    return raw
      .replace(/\t/g, '\\t')
      .replace(/\r?\n/g, ' ')
      .replace(ANSI_AND_CTRL_RE, ' ');
  }
  return raw
    .replace(ANSI_AND_CTRL_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatMarkdownCodeSpan(raw: string): string {
  const safe = sanitizeHandoffText(raw);
  let maxRun = 0;
  for (const m of safe.matchAll(/`+/g)) {
    if (m[0].length > maxRun) maxRun = m[0].length;
  }
  const fence = '`'.repeat(maxRun + 1);
  const needsPad = safe.startsWith('`') || safe.endsWith('`');
  return needsPad ? `${fence} ${safe} ${fence}` : `${fence}${safe}${fence}`;
}

function unescapeGitQuotedPath(quoted: string): string {
  const inner = quoted.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === '\\' && i + 1 < inner.length) {
      const next = inner[i + 1]!;
      if (next >= '0' && next <= '7' && /^[0-7]{3}/.test(inner.slice(i + 1, i + 4))) {
        bytes.push(parseInt(inner.slice(i + 1, i + 4), 8));
        i += 3;
        continue;
      }
      const map: Record<string, number> = {
        '"': 0x22,
        '\\': 0x5c,
        n: 0x0a,
        r: 0x0d,
        t: 0x09
      };
      if (map[next] !== undefined) {
        bytes.push(map[next]!);
        i++;
        continue;
      }
    }
    const encoded = Buffer.from(ch, 'utf8');
    for (const b of encoded) bytes.push(b);
  }
  return Buffer.from(bytes).toString('utf8');
}

function parsePorcelainPath(rawLine: string, relPrefix: string): string | null {
  if (rawLine.length <= 3) return null;
  const statusXY = rawLine.slice(0, 2);
  let body = rawLine.slice(3).trim();
  if (!body) return null;
  if (statusXY.includes('R') || statusXY.includes('C')) {
    const arrowIdx = body.lastIndexOf(' -> ');
    if (arrowIdx !== -1) {
      body = body.slice(arrowIdx + 4).trim();
    }
  }
  if (body.length >= 2 && body.startsWith('"') && body.endsWith('"')) {
    body = unescapeGitQuotedPath(body);
  }
  const gitRel = toPosixPath(body).replace(/^\.\//, '').replace(/\/+$/, '');
  if (!gitRel) return null;
  const projRel = relPrefix ? toProjectRelPath(gitRel, relPrefix) : gitRel;
  if (!projRel || projRel.startsWith('..') || path.isAbsolute(projRel)) return null;
  return projRel;
}

function readGitReadOnlySnapshot(projectRoot: string): {
  branch: string | null;
  dirtyFiles: string[];
  dirtyPaths: string[];
} {
  let branch: string | null = null;
  const dirtyFiles: string[] = [];
  const dirtyPaths: string[] = [];
  const gitCtx = resolveGitProjectContext(projectRoot);
  if (!gitCtx.isGit) {
    return { branch: null, dirtyFiles: [], dirtyPaths: [] };
  }
  try {
    const b = execFileSync('git', ['branch', '--show-current'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    branch = b || '(detached HEAD)';
  } catch {
    return { branch: null, dirtyFiles: [], dirtyPaths: [] };
  }
  try {
    const raw = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    for (const rawLine of raw.split('\n')) {
      const line = rawLine.replace(/\r$/, '');
      if (!line.trim()) continue;
      const p = parsePorcelainPath(line, gitCtx.relPrefix);
      if (!gitCtx.relPrefix || p) {
        dirtyFiles.push(line.trim());
      }
      if (p) dirtyPaths.push(p);
    }
  } catch {}
  return {
    branch,
    dirtyFiles: dirtyFiles.slice(0, 30),
    dirtyPaths: Array.from(new Set(dirtyPaths)).slice(0, 20)
  };
}

function collectFocusContextTargets(
  projectRoot: string,
  dirtyPaths: string[],
  targetId: string
): string[] {
  const focus = new Set<string>(
    dirtyPaths.filter((p) => !p.startsWith('specrule/'))
  );
  if (targetId) {
    const changeDir = getChangeDir(projectRoot, targetId);
    for (const cap of listDeltaSpecCapabilities(changeDir)) {
      focus.add(cap);
      const deltaPath = path.join(changeDir, 'specs', cap, 'spec.md');
      if (fs.existsSync(deltaPath)) {
        try {
          for (const mp of extractMentionedPathsFromText(fs.readFileSync(deltaPath, 'utf8'))) {
            focus.add(mp);
          }
        } catch {}
      }
    }
    for (const doc of ['proposal.md', 'spec.md']) {
      const docAbs = path.join(changeDir, doc);
      if (fs.existsSync(docAbs)) {
        try {
          for (const mp of extractMentionedPathsFromText(fs.readFileSync(docAbs, 'utf8'))) {
            focus.add(mp);
          }
        } catch {}
      }
    }
  }
  return Array.from(focus).slice(0, 20);
}

export function buildHandoffSummary(
  projectRoot: string,
  requestedChangeId?: string,
  lang: ResolvedLanguage = 'en'
): HandoffSummary {
  const activeChanges = listActiveChangeIds(projectRoot);
  const gitSnap = readGitReadOnlySnapshot(projectRoot);

  let targetId = requestedChangeId?.trim() || '';
  if (targetId) {
    if (!fs.existsSync(getChangeDir(projectRoot, targetId))) {
      throw new SpecRuleError('CHANGE_NOT_FOUND', `Change "${targetId}" not found.`);
    }
  } else if (activeChanges.length === 1) {
    targetId = activeChanges[0]!;
  }

  const focusPaths = collectFocusContextTargets(projectRoot, gitSnap.dirtyPaths, targetId);
  let ctx = querySpecContext(projectRoot, focusPaths, { lang, maxLines: 40 });
  // Never drop to zero invariants when dirty files (e.g., README.md) do not match a specific living spec
  if (focusPaths.length > 0 && ctx.matchedSpecs.length === 0) {
    ctx = querySpecContext(projectRoot, [], { lang, maxLines: 40 });
  }
  const invariants = ctx.matchedSpecs
    .flatMap((m) =>
      m.invariants
        .slice(0, 3)
        .map((inv) => `[${sanitizeHandoffText(m.capability)}] ${sanitizeHandoffText(inv)}`)
    )
    .slice(0, 12);
  const matchedCaps = new Set(ctx.matchedSpecs.map((m) => m.capability));
  // Surface BOTH matched-capability guardrails AND global scope-free guardrails across all living specs
  const allGuardrails = collectActiveGuardrailSummaries(projectRoot);
  const relevantGuardrails = allGuardrails.filter(
    (g) => matchedCaps.size === 0 || matchedCaps.has(g.capability) || g.scopes.length === 0
  );
  const activeGuardrails = relevantGuardrails
    .map((g) => {
      const cap = sanitizeHandoffText(g.capability);
      const pat = sanitizeHandoffText(g.pattern, true);
      const flags = sanitizeHandoffText(g.flags);
      const scope =
        g.scopes.length > 0
          ? ` in ${g.scopes.map((s) => sanitizeHandoffText(s)).join(',')}`
          : '';
      const reason = sanitizeHandoffText(g.reason);
      return `[${g.kind}:${cap}] /${pat}/${flags}${scope} — ${reason}`;
    })
    .slice(0, 8);
  const formatHintArg = (p: string) => {
    const clean = sanitizeHandoffText(p);
    return /[\s"'`]/.test(clean) ? JSON.stringify(clean) : clean;
  };
  const safeFocusArgs = focusPaths
    .slice(0, 5)
    .map(formatHintArg)
    .filter(Boolean);
  const contextHint =
    safeFocusArgs.length > 0
      ? `specrule context ${safeFocusArgs.join(' ')}`
      : 'specrule context';

  const safeDirtyFiles = gitSnap.dirtyFiles.map((df) => sanitizeHandoffText(df));
  const safeBranch = gitSnap.branch ? sanitizeHandoffText(gitSnap.branch) : null;
  const safeActiveChanges = activeChanges.map((id) => sanitizeHandoffText(id));
  const workingAgreements = collectWorkingAgreements(projectRoot, { maxItems: 8 }).map(
    (item) => `[${item.source}] ${sanitizeHandoffText(item.text)}`
  );

  if (!targetId) {
    const nextStep =
      safeActiveChanges.length === 0
        ? 'No active changes; start one with `specrule new <id>` or review living specs via `specrule context`.'
        : `Multiple active changes (${safeActiveChanges.join(', ')}); pass an explicit change ID to \`specrule handoff <id>\`.`;
    return {
      generatedAt: new Date().toISOString(),
      projectRoot,
      branch: safeBranch,
      dirtyFiles: safeDirtyFiles,
      activeChanges: safeActiveChanges,
      changeId: null,
      verificationFreshness: 'unverified',
      specHash: null,
      redStatus: 'n/a',
      probeStatus: 'n/a',
      reviewStatus: 'n/a',
      workingAgreements,
      invariants,
      activeGuardrails,
      contextHint,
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
    branch: safeBranch,
    dirtyFiles: safeDirtyFiles,
    activeChanges: safeActiveChanges,
    changeId: targetId,
    title: sanitizeHandoffText(summary.title),
    mode: summary.mode,
    phase: summary.phase,
    tasks: { completed: summary.tasks.completed, total: summary.tasks.total },
    evidenceStatus: summary.evidenceStatus,
    verificationFreshness,
    specHash,
    redStatus,
    probeStatus,
    reviewStatus,
    workingAgreements,
    invariants,
    activeGuardrails,
    contextHint,
    nextStep: sanitizeHandoffText(summary.recommendedNext)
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

  lines.push(
    `- **${isZh ? '建议下一步' : 'Next Step'}**: ${summary.nextStep}`,
    `- **${isZh ? '上下文雷达命令' : 'Context Radar'}**: ${formatMarkdownCodeSpan(summary.contextHint)}`
  );

  if (summary.workingAgreements.length > 0) {
    lines.push(
      '',
      isZh
        ? '## 用户硬约定与工作纪律（跨压缩必守）'
        : '## Working Agreements (MUST Survive Compaction)'
    );
    for (const wa of summary.workingAgreements) {
      lines.push(`- ${wa}`);
    }
  }

  if (summary.activeGuardrails.length > 0) {
    lines.push('', isZh ? '## 生效中的活规范护栏' : '## Active Living-Spec Guardrails');
    for (const g of summary.activeGuardrails) {
      lines.push(`- ${g}`);
    }
  }

  if (summary.invariants.length > 0) {
    lines.push('', isZh ? '## 必须守住的活规范不变量' : '## Living-Spec Invariants (MUST Preserve)');
    for (const inv of summary.invariants) {
      lines.push(`- ${inv}`);
    }
  }

  if (summary.dirtyFiles.length > 0) {
    lines.push('', isZh ? '## 当前工作区未提交文件' : '## Working Tree Status');
    for (const df of summary.dirtyFiles.slice(0, 20)) {
      lines.push(`- ${formatMarkdownCodeSpan(df)}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function stripWinExtendedPrefix(p: string): string {
  if (process.platform !== 'win32') return p;
  if (p.startsWith('\\\\?\\UNC\\')) return `\\\\${p.slice(8)}`;
  if (p.startsWith('\\\\?\\')) return p.slice(4);
  return p;
}

function resolveRealThroughExistingAncestor(targetAbs: string): string {
  const abs = path.resolve(stripWinExtendedPrefix(targetAbs));
  const trailing: string[] = [];
  let cur = abs;
  while (true) {
    try {
      const realBase = stripWinExtendedPrefix(fs.realpathSync.native(cur));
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
    const realTmp = resolveRealThroughExistingAncestor(os.tmpdir());
    const handoffDir = path.join(realTmp, 'specrule-handoff');
    targetAbs = path.join(handoffDir, `${repoKey}-${label}.md`);
    for (const checkPath of [handoffDir, targetAbs]) {
      try {
        if (fs.lstatSync(checkPath).isSymbolicLink()) {
          throw new SpecRuleError(
            'INVALID_ARGUMENT',
            `Refusing to write temp handoff through symlink/junction "${checkPath}".`
          );
        }
      } catch (err) {
        if (err instanceof SpecRuleError) throw err;
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
      }
    }
  } else if (options.out) {
    targetAbs = path.isAbsolute(options.out)
      ? path.resolve(options.out)
      : path.resolve(projectRoot, options.out);
    try {
      if (fs.lstatSync(targetAbs).isSymbolicLink()) {
        throw new SpecRuleError(
          'INVALID_ARGUMENT',
          `Refusing to write handoff into symbolic link "${options.out}".`
        );
      }
    } catch (err) {
      if (err instanceof SpecRuleError) throw err;
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    }
    const realRoot = resolveRealThroughExistingAncestor(projectRoot);
    const realTarget = resolveRealThroughExistingAncestor(targetAbs);
    const cmp = (p: string) =>
      process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p;
    const cmpRoot = cmp(realRoot);
    const cmpTarget = cmp(realTarget);
    if (cmpTarget === cmpRoot || cmpTarget.startsWith(cmpRoot.endsWith(path.sep) ? cmpRoot : cmpRoot + path.sep)) {
      const relPosix = toPosixPath(path.relative(realRoot, realTarget));
      if (
        process.platform === 'win32' &&
        (relPosix.includes(':') || relPosix.split('/').some((seg) => /[. ]$/.test(seg)))
      ) {
        throw new SpecRuleError(
          'INVALID_ARGUMENT',
          `Refusing to write handoff into unsafe Windows path "${relPosix}". Use stdout or --temp instead.`
        );
      }
      if (FORBIDDEN_HANDOFF_OUT_RE.test(relPosix)) {
        throw new SpecRuleError(
          'INVALID_ARGUMENT',
          `Refusing to write handoff into protected repository path "${relPosix}". Use stdout or --temp instead.`
        );
      }
    }
    targetAbs = realTarget;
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
