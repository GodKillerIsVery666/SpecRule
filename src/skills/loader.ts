import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { LanguageCode, SkillDocument } from '../types.js';
import { getBundledSkillsDir } from '../core/paths.js';

export interface WorkflowCommandSpec {
  id: string;
  skillName: string;
  summary: string;
  promptBody: string;
}

export const WORKFLOW_COMMANDS: WorkflowCommandSpec[] = [
  {
    id: 'explore',
    skillName: 'specrule-explore',
    summary: 'Explore codebase, clarify requirements, and compare 2-3 approaches before coding',
    promptBody:
      'Load and strictly follow the `specrule-explore` skill (and `specrule-using` language protocol). Explore the codebase and living specs, ask one focused clarifying question at a time, and present 2-3 trade-off options before writing any code.'
  },
  {
    id: 'propose',
    skillName: 'specrule-propose',
    summary: 'Create & validate specrule/changes/<id>/ (proposal, delta specs, design, micro-tasks)',
    promptBody:
      'Load and strictly follow the `specrule-propose` skill. Scaffold `specrule/changes/<change-id>/`, author proposal.md, delta specs, design.md, and bite-sized TDD-ready tasks.md, run `specrule validate <change-id> --strict` and `specrule diff <change-id>`, and wait for user approval.'
  },
  {
    id: 'execute',
    skillName: 'specrule-execute',
    summary: 'Implement approved tasks.md using strict TDD, optional worktree, and evidence logging',
    promptBody:
      'Load and strictly follow `specrule-execute` and `specrule-tdd`. Implement tasks in `specrule/changes/<change-id>/tasks.md` with RED -> GREEN -> REFACTOR discipline, checking off tasks only after fresh verification passes and logging progress in `evidence.md`.'
  },
  {
    id: 'debug',
    skillName: 'specrule-debug',
    summary: 'Run 4-phase systematic root-cause debugging before applying any fix',
    promptBody:
      'Load and strictly follow the `specrule-debug` skill. Reproduce with evidence, trace the root cause, test a single falsifiable hypothesis, and write a failing regression test before applying the minimal fix.'
  },
  {
    id: 'verify',
    skillName: 'specrule-verify',
    summary: 'Run deterministic verification (`specrule verify`) and trace all delta spec scenarios',
    promptBody:
      'Load and strictly follow the `specrule-verify` skill. Run `specrule verify <change-id> --strict` after the final edit to capture fresh test/lint/build evidence in `evidence.md`.'
  },
  {
    id: 'review',
    skillName: 'specrule-review',
    summary: 'Run Two-Stage Review: Stage 1 Spec Compliance -> Stage 2 Code Quality',
    promptBody:
      'Load and strictly follow the `specrule-review` skill. Execute Stage 1 (Spec Compliance against proposal/design/delta specs and `specrule diff`) first, then Stage 2 (Code Quality, edge cases, security, tests), and log results in `evidence.md`.'
  },
  {
    id: 'archive',
    skillName: 'specrule-archive',
    summary: 'Preview diff, merge delta specs into specrule/specs/, archive change, and finish branch',
    promptBody:
      'Load and strictly follow the `specrule-archive` skill. Confirm verification & review gates passed, run `specrule diff <change-id>` and `specrule archive <change-id> --dry-run`, archive & merge delta specs, and guide clean branch/worktree completion.'
  }
];

export function parseSkillFrontmatter(raw: string): {
  name: string;
  description: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    return { name: '', description: '' };
  }
  const parsed = (YAML.parse(match[1] ?? '') ?? {}) as Record<string, unknown>;
  return {
    name: typeof parsed.name === 'string' ? parsed.name.trim() : '',
    description: typeof parsed.description === 'string' ? parsed.description.trim() : ''
  };
}

export function loadBundledSkills(): SkillDocument[] {
  const root = getBundledSkillsDir();
  if (!fs.existsSync(root)) {
    throw new Error(`Bundled skills directory not found: ${root}`);
  }

  const entries = fs.readdirSync(root, { withFileTypes: true });
  const skills: SkillDocument[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillFile = path.join(root, entry.name, 'SKILL.md');
    if (!fs.existsSync(skillFile)) continue;
    const content = fs.readFileSync(skillFile, 'utf8');
    const fm = parseSkillFrontmatter(content);
    skills.push({
      id: entry.name,
      name: fm.name || entry.name,
      description: fm.description,
      content,
      sourcePath: skillFile
    });
  }

  return skills.sort((a, b) => a.id.localeCompare(b.id));
}

export function renderCommandFile(
  cmd: WorkflowCommandSpec,
  style: 'claude-nested' | 'prefixed-md' | 'copilot-prompt',
  language: LanguageCode
): string {
  const langHint =
    language === 'zh-CN'
      ? 'Respond and write all documentation/specs in Simplified Chinese (简体中文) while strictly enforcing the English engineering protocol.'
      : language === 'en'
        ? 'Respond and write all documentation/specs in English.'
        : 'Follow `specrule/config.yaml` language setting (or mirror the user conversation language).';

  if (style === 'copilot-prompt') {
    return [
      '---',
      `description: "${cmd.summary}"`,
      '---',
      '',
      `# SpecRule: ${cmd.id}`,
      '',
      cmd.promptBody,
      '',
      `> Language Protocol: ${langHint}`,
      '',
      'User request / target change: ${input:target}'
    ].join('\n');
  }

  return [
    '---',
    `description: "${cmd.summary}"`,
    '---',
    '',
    `# /sr:${cmd.id}`,
    '',
    cmd.promptBody,
    '',
    `> Language Protocol: ${langHint}`,
    '',
    'Arguments: $ARGUMENTS'
  ].join('\n');
}
