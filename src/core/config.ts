import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { LanguageCode, SpecRuleConfig, WorkflowMode } from '../types.js';
import { getConfigPath } from './paths.js';

export const DEFAULT_CONFIG: SpecRuleConfig = {
  version: 1,
  language: 'auto',
  defaultMode: 'full',
  tools: ['claude', 'codex', 'antigravity'],
  workflow: {
    requireTdd: true,
    requireWorktree: false,
    requireTwoStageReview: true,
    requireVerificationEvidence: true
  },
  verification: {
    testCommand: '',
    lintCommand: '',
    buildCommand: ''
  }
};

export function createDefaultConfig(overrides?: Partial<SpecRuleConfig>): SpecRuleConfig {
  return {
    ...DEFAULT_CONFIG,
    ...overrides,
    workflow: {
      ...DEFAULT_CONFIG.workflow,
      ...(overrides?.workflow ?? {})
    },
    verification: {
      ...DEFAULT_CONFIG.verification,
      ...(overrides?.verification ?? {})
    }
  };
}

export function configExists(projectRoot: string): boolean {
  return fs.existsSync(getConfigPath(projectRoot));
}

export function loadConfig(projectRoot: string): SpecRuleConfig {
  const filePath = getConfigPath(projectRoot);
  if (!fs.existsSync(filePath)) {
    return createDefaultConfig();
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = (YAML.parse(raw) ?? {}) as Partial<SpecRuleConfig>;
  return createDefaultConfig({
    version: typeof parsed.version === 'number' ? parsed.version : 1,
    language: isLanguageCode(parsed.language) ? parsed.language : 'auto',
    defaultMode: isWorkflowMode(parsed.defaultMode) ? parsed.defaultMode : 'full',
    tools: Array.isArray(parsed.tools)
      ? parsed.tools.filter((t): t is string => typeof t === 'string')
      : DEFAULT_CONFIG.tools,
    workflow: parsed.workflow,
    verification: parsed.verification
  });
}

export function saveConfig(projectRoot: string, config: SpecRuleConfig): string {
  const filePath = getConfigPath(projectRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const header = [
    '# SpecRule Configuration',
    '# Spec-Driven Governance (OpenSpec) x Disciplined Agentic Execution (Superpowers)',
    '# language: "zh-CN" | "en" | "auto" (Skills run English logic internally; agent responds & writes docs in this language)',
    '# defaultMode: "full" (Proposal + Delta Specs + Design + Tasks) | "quick" (Lightweight Proposal + Tasks)',
    ''
  ].join('\n');
  const body = YAML.stringify(config, { indent: 2 });
  fs.writeFileSync(filePath, `${header}${body}`, 'utf8');
  return filePath;
}

function isLanguageCode(value: unknown): value is LanguageCode {
  return value === 'en' || value === 'zh-CN' || value === 'auto';
}

function isWorkflowMode(value: unknown): value is WorkflowMode {
  return value === 'full' || value === 'quick';
}
