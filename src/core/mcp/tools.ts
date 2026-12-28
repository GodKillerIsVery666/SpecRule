export interface McpToolSchema {
  type: 'object';
  properties: Record<string, Record<string, unknown>>;
  required?: string[];
  additionalProperties: false;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  readOnly: boolean;
  allowedKeys: ReadonlySet<string>;
  inputSchema: McpToolSchema;
}

const CWD_PROP = {
  type: 'string',
  description: 'Optional relative subdirectory or registered Git worktree path within the anchored repository.'
};

export const MCP_TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  {
    name: 'specrule_context',
    description: 'Query SpecRule living specs, top invariants, active guardrails, and change overlaps for given files or keywords (read-only).',
    readOnly: true,
    allowedKeys: new Set(['files', 'query', 'maxLines', 'cwd']),
    inputSchema: {
      type: 'object',
      properties: {
        files: { type: 'array', items: { type: 'string' }, description: 'Repository-relative file paths to match against living specs.' },
        query: { type: 'string', description: 'Optional keyword or domain term to query living specs.' },
        maxLines: { type: 'integer', minimum: 20, maximum: 200, description: 'Maximum summary lines to return (default 80).' },
        cwd: CWD_PROP
      },
      additionalProperties: false
    }
  },
  {
    name: 'specrule_status',
    description: 'Inspect active SpecRule changes, current SDD×TDD phase, artifacts, verification freshness, and review state (read-only).',
    readOnly: true,
    allowedKeys: new Set(['changeId', 'cwd']),
    inputSchema: {
      type: 'object',
      properties: {
        changeId: { type: 'string', description: 'Optional specific active change ID to inspect.' },
        cwd: CWD_PROP
      },
      additionalProperties: false
    }
  },
  {
    name: 'specrule_handoff',
    description: 'Generate a compact read-only post-compaction session handoff summary (active changes, dirty files, invariants, guardrails).',
    readOnly: true,
    allowedKeys: new Set(['changeId', 'cwd']),
    inputSchema: {
      type: 'object',
      properties: {
        changeId: { type: 'string', description: 'Optional specific active change ID.' },
        cwd: CWD_PROP
      },
      additionalProperties: false
    }
  },
  {
    name: 'specrule_doctor',
    description: 'Run SpecRule read-only workspace health diagnostics, spec hygiene checks, and multi-module probe advice (no auto-fix).',
    readOnly: true,
    allowedKeys: new Set(['cwd']),
    inputSchema: {
      type: 'object',
      properties: {
        cwd: CWD_PROP
      },
      additionalProperties: false
    }
  },
  {
    name: 'specrule_validate',
    description: 'Validate SpecRule living specs and active changes for structural, scenario, invariant, and conflict rules (read-only).',
    readOnly: true,
    allowedKeys: new Set(['target', 'strict', 'cwd']),
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Optional change ID to validate (omit to validate all specs and active changes).' },
        strict: { type: 'boolean', description: 'Treat warnings as errors.' },
        cwd: CWD_PROP
      },
      additionalProperties: false
    }
  },
  {
    name: 'specrule_new',
    description: 'Create a new SpecRule change (quick or full) under specrule/changes/<id>/ with active invariant injection.',
    readOnly: false,
    allowedKeys: new Set(['id', 'mode', 'capability', 'title', 'noTasks', 'touch', 'cwd']),
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Kebab-case change ID (e.g. "add-rate-limit").' },
        mode: { type: 'string', enum: ['quick', 'full'], description: 'Workflow mode (quick or full).' },
        capability: { type: 'string', description: 'Target living spec capability name (full mode).' },
        title: { type: 'string', description: 'Optional human-readable title.' },
        noTasks: {
          type: 'boolean',
          description:
            'Omit optional tasks.md scaffold in full mode (recommended: true for lean full changes; when omitted/false, check off tasks.md before specrule_finish).'
        },
        touch: { type: 'array', items: { type: 'string' }, description: 'Optional write-set globs for worktree conflict checks.' },
        cwd: CWD_PROP
      },
      required: ['id'],
      additionalProperties: false
    }
  },
  {
    name: 'specrule_verify',
    description: 'Run deterministic SpecRule verification gates (configured test/lint/build commands, RED receipt recording, or quick --close / --refresh-review) without privilege waivers.',
    readOnly: false,
    allowedKeys: new Set(['changeId', 'red', 'close', 'notes', 'refreshReview', 'strict', 'cwd']),
    inputSchema: {
      type: 'object',
      properties: {
        changeId: { type: 'string', description: 'Active change ID to verify.' },
        red: { type: 'boolean', description: 'Record a mechanically verifiable TDD RED receipt using configured testCommand.' },
        close: { type: 'boolean', description: 'Quick mode only: verify + light review + archive in 1 step.' },
        notes: { type: 'string', description: 'Concise boundary summary (for --close).' },
        refreshReview: { type: 'boolean', description: 'Non-strict only: refresh prior passing review after bounded fix (<=2 files, <=40 lines).' },
        strict: { type: 'boolean', description: 'Run strict spec validation as Gate A.' },
        cwd: CWD_PROP
      },
      required: ['changeId'],
      additionalProperties: false
    }
  },
  {
    name: 'specrule_finish',
    description:
      'Run single-command SpecRule closure (verify + auto-review on light/standard + archive); stops fail-closed at strict blind-probe gate (strict changes require terminal or independent blind-subagent `specrule probe <id>` — MCP intentionally does not execute probes).',
    readOnly: false,
    allowedKeys: new Set(['changeId', 'notes', 'strict', 'cwd']),
    inputSchema: {
      type: 'object',
      properties: {
        changeId: { type: 'string', description: 'Active change ID to verify, review, and archive.' },
        notes: { type: 'string', description: 'Optional review summary notes.' },
        strict: { type: 'boolean', description: 'Run strict spec validation as Gate A.' },
        cwd: CWD_PROP
      },
      required: ['changeId'],
      additionalProperties: false
    }
  }
];

const TOOL_MAP = new Map<string, McpToolDefinition>(
  MCP_TOOL_DEFINITIONS.map((def) => [def.name, def])
);

export function getMcpToolDef(name: string): McpToolDefinition | undefined {
  return TOOL_MAP.get(name);
}

export function listPublicMcpTools(readOnly: boolean): Array<{
  name: string;
  description: string;
  inputSchema: McpToolSchema;
}> {
  return MCP_TOOL_DEFINITIONS.filter((t) => (!readOnly ? true : t.readOnly)).map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema
  }));
}
