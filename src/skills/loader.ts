import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { LanguageCode, SkillDocument, SkillReferenceFile } from '../types.js';
import { getBundledSkillsDir, toPosixPath } from '../core/paths.js';
import { renderLanguageProtocol } from '../core/protocol.js';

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
    id: 'sync',
    skillName: 'specrule-archive',
    summary: 'Sync verified Delta Specs into specrule/specs/ mid-flight without archiving',
    promptBody:
      'Run `specrule diff <change-id>` and `specrule sync <change-id>` to merge stable Delta Specs into `specrule/specs/` while keeping the active change open for continued implementation. Always present the updated Chat-UI flow banner and next-step options afterward.'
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
  try {
    const parsed = (YAML.parse(match[1] ?? '') ?? {}) as Record<string, unknown>;
    return {
      name: typeof parsed.name === 'string' ? parsed.name.trim() : '',
      description: typeof parsed.description === 'string' ? parsed.description.trim() : ''
    };
  } catch {
    return { name: '', description: '' };
  }
}

function collectSkillReferences(skillDir: string, currentDir: string = skillDir): SkillReferenceFile[] {
  const refs: SkillReferenceFile[] = [];
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      refs.push(...collectSkillReferences(skillDir, abs));
    } else if (entry.isFile() && !(currentDir === skillDir && entry.name === 'SKILL.md')) {
      refs.push({
        relPath: toPosixPath(path.relative(skillDir, abs)),
        content: fs.readFileSync(abs, 'utf8')
      });
    }
  }
  return refs.sort((a, b) => a.relPath.localeCompare(b.relPath));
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
    const skillDir = path.join(root, entry.name);
    const skillFile = path.join(skillDir, 'SKILL.md');
    if (!fs.existsSync(skillFile)) continue;
    const content = fs.readFileSync(skillFile, 'utf8');
    const fm = parseSkillFrontmatter(content);
    skills.push({
      id: entry.name,
      name: fm.name || entry.name,
      description: fm.description,
      content,
      sourcePath: skillFile,
      references: collectSkillReferences(skillDir)
    });
  }

  return skills.sort((a, b) => a.id.localeCompare(b.id));
}

export function renderCommandFile(
  cmd: WorkflowCommandSpec,
  style: 'claude-nested' | 'prefixed-md' | 'copilot-prompt',
  language: LanguageCode
): string {
  const langHint = renderLanguageProtocol(language);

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

  if (style === 'claude-nested') {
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

  // Non-Claude prefixed-md tools (Cursor, Trae, Qoder, Windsurf, OpenCode, iFlow):
  // avoid Claude-only `/sr:` headings and `$ARGUMENTS` syntax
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
    'Target change ID or user request: infer from the user message or run `specrule status`.'
  ].join('\n');
}
