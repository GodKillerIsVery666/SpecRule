import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type {
  ExtraArtifactRule,
  GuardMode,
  LanguageCode,
  SpecRuleConfig,
  SpecStoreConfig,
  StoresMissingPolicy,
  VerificationConfig,
  WorkflowMode
} from '../types.js';
import { writeFileAtomically } from './atomic-fs.js';
import { getConfigPath } from './paths.js';
import { assertSafeProjectPath } from './safe-path.js';

export const DEFAULT_CONFIG: SpecRuleConfig = {
  version: 1,
  language: 'auto',
  defaultMode: 'full',
  tools: ['claude', 'codex', 'antigravity'],
  workflow: {
    requireTdd: true,
    requireWorktree: false,
    requireTwoStageReview: true,
    requireVerificationEvidence: true,
    guardMode: 'warn',
    guardDestructiveGit: false,
    autoPromptFlow: true,
    gitignoreAdapters: false,
    localOnly: false,
    extraArtifacts: []
  },
  verification: {
    testCommand: '',
    lintCommand: '',
    buildCommand: '',
    idleTimeoutMs: 300000,
    maxTimeoutMs: 0,
    inputs: []
  }
};

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeYamlValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeYamlValue(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>)) {
      if (UNSAFE_OBJECT_KEYS.has(key)) continue;
      out[key] = sanitizeYamlValue((value as Record<string, unknown>)[key]);
    }
    return out as T;
  }
  return value;
}

export interface NormalizedRiskGlobsResult {
  globs: string[] | undefined;
  errors: string[];
  warnings: string[];
}

/**
 * Validates and normalizes `workflow.riskGlobs` strictly (fail-closed):
 * - Flat `string[]` (non-empty strings without NUL): valid.
 * - Deprecated single-key object `{ strict: string[] }`: normalized to `string[]` with deprecation warning.
 * - Any other shape (extra keys, non-array, non-string/blank/NUL items): records hard `errors` so
 *   callers NEVER silently drop `riskGlobs` and downgrade `strict` review tiers to `light`.
 */
export function normalizeRiskGlobsConfig(raw: unknown): NormalizedRiskGlobsResult {
  if (raw === undefined) {
    return { globs: undefined, errors: [], warnings: [] };
  }
  const validateArray = (arr: unknown[], label: string): { globs: string[]; errors: string[] } => {
    const globs: string[] = [];
    const errors: string[] = [];
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      if (typeof item !== 'string' || !item.trim() || item.includes('\0')) {
        errors.push(
          `${label}[${i}] must be a non-empty string without NUL bytes (got ${JSON.stringify(item)}).`
        );
        continue;
      }
      globs.push(item.trim());
    }
    return { globs, errors };
  };

  if (Array.isArray(raw)) {
    const { globs, errors } = validateArray(raw, 'workflow.riskGlobs');
    return { globs, errors, warnings: [] };
  }

  if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    const keys = Object.keys(rec);
    if (keys.length === 1 && keys[0] === 'strict' && Array.isArray(rec.strict)) {
      const { globs, errors } = validateArray(rec.strict, 'workflow.riskGlobs.strict');
      return {
        globs,
        errors,
        warnings: [
          'workflow.riskGlobs object form (`{ strict: [...] }`) is deprecated; migrate to a flat string array `workflow.riskGlobs: [...]`.'
        ]
      };
    }
    return {
      globs: undefined,
      errors: [
        `workflow.riskGlobs must be a string array (or legacy single-key \`{ strict: [...] }\`); received object with key(s): ${keys.join(', ') || '(empty)'}.`
      ],
      warnings: []
    };
  }

  return {
    globs: undefined,
    errors: [
      `workflow.riskGlobs must be a string array (e.g. \`["src/auth/**"]\`); received ${JSON.stringify(raw)}.`
    ],
    warnings: []
  };
}

export function createDefaultConfig(overrides?: Partial<SpecRuleConfig>): SpecRuleConfig {
  const safeOverrides = sanitizeYamlValue(overrides ?? {}) as Partial<SpecRuleConfig>;
  const {
    stores: rawStores,
    workflow: rawWorkflow,
    verification: rawVerification,
    version: rawVersion,
    language: rawLanguage,
    defaultMode: rawDefaultMode,
    tools: rawTools
  } = safeOverrides;
  const safeWorkflow =
    rawWorkflow && typeof rawWorkflow === 'object' && !Array.isArray(rawWorkflow)
      ? (rawWorkflow as Partial<SpecRuleConfig['workflow']>)
      : {};
  const safeVerification =
    rawVerification && typeof rawVerification === 'object' && !Array.isArray(rawVerification)
      ? (rawVerification as Partial<SpecRuleConfig['verification']>)
      : {};
  const {
    riskGlobs: rawRiskGlobs,
    quickForbiddenPaths: rawQuickForbiddenPaths,
    storesOnMissing: rawStoresOnMissing,
    staleDays: rawStaleDays,
    extraArtifacts: rawExtraArtifacts,
    guardMode: rawGuardMode,
    guardDestructiveGit: rawGuardDestructiveGit,
    autoPromptFlow: rawAutoPromptFlow,
    gitignoreAdapters: rawGitignoreAdapters,
    localOnly: rawLocalOnly,
    requireTdd: rawRequireTdd,
    requireWorktree: rawRequireWorktree,
    requireTwoStageReview: rawRequireTwoStageReview,
    requireVerificationEvidence: rawRequireVerificationEvidence
  } = safeWorkflow;
  const {
    probeTargetDir: rawProbeTargetDir,
    probeCommand: rawProbeCommand,
    extraAssertionPatterns: rawExtraAssertionPatterns,
    testCommand: rawTestCommand,
    lintCommand: rawLintCommand,
    buildCommand: rawBuildCommand,
    idleTimeoutMs: rawIdleTimeoutMs,
    maxTimeoutMs: rawMaxTimeoutMs,
    timeoutMs: rawLegacyTimeoutMs,
    inputs: rawInputs
  } = safeVerification;
  const normalizedProbeTargetDir =
    typeof rawProbeTargetDir === 'string' && rawProbeTargetDir.trim()
      ? rawProbeTargetDir.trim()
      : undefined;
  const normalizedProbeCommand =
    typeof rawProbeCommand === 'string' && rawProbeCommand.trim()
      ? rawProbeCommand.trim()
      : undefined;
  const normalizedExtraAssertionPatterns = Array.isArray(rawExtraAssertionPatterns)
    ? rawExtraAssertionPatterns
        .filter((p): p is string => typeof p === 'string' && Boolean(p.trim()) && p.trim().length <= 200)
        .map((p) => p.trim())
        .slice(0, 32)
    : undefined;
  const normalizedStores = Array.isArray(rawStores)
    ? normalizeStoresConfig(rawStores)
    : undefined;
  const normalizedRiskGlobs = normalizeRiskGlobsConfig(rawRiskGlobs);
  const normalizedStaleDays =
    typeof rawStaleDays === 'number' &&
    Number.isFinite(rawStaleDays) &&
    rawStaleDays >= 1
      ? Math.floor(rawStaleDays)
      : undefined;
  return {
    version:
      typeof rawVersion === 'number' && Number.isFinite(rawVersion) && rawVersion >= 1
        ? Math.floor(rawVersion)
        : DEFAULT_CONFIG.version,
    language: isLanguageCode(rawLanguage) ? rawLanguage : DEFAULT_CONFIG.language,
    defaultMode: isWorkflowMode(rawDefaultMode) ? rawDefaultMode : DEFAULT_CONFIG.defaultMode,
    tools: Array.isArray(rawTools)
      ? rawTools.filter((t): t is string => typeof t === 'string' && Boolean(t.trim()))
      : DEFAULT_CONFIG.tools,
    ...(normalizedStores && normalizedStores.length > 0 ? { stores: normalizedStores } : {}),
    workflow: {
      requireTdd:
        typeof rawRequireTdd === 'boolean' ? rawRequireTdd : DEFAULT_CONFIG.workflow.requireTdd,
      requireWorktree:
        typeof rawRequireWorktree === 'boolean'
          ? rawRequireWorktree
          : DEFAULT_CONFIG.workflow.requireWorktree,
      requireTwoStageReview:
        typeof rawRequireTwoStageReview === 'boolean'
          ? rawRequireTwoStageReview
          : DEFAULT_CONFIG.workflow.requireTwoStageReview,
      requireVerificationEvidence:
        typeof rawRequireVerificationEvidence === 'boolean'
          ? rawRequireVerificationEvidence
          : DEFAULT_CONFIG.workflow.requireVerificationEvidence,
      guardMode: isGuardMode(rawGuardMode) ? rawGuardMode : DEFAULT_CONFIG.workflow.guardMode,
      guardDestructiveGit:
        typeof rawGuardDestructiveGit === 'boolean'
          ? rawGuardDestructiveGit
          : Boolean(DEFAULT_CONFIG.workflow.guardDestructiveGit),
      autoPromptFlow:
        typeof rawAutoPromptFlow === 'boolean'
          ? rawAutoPromptFlow
          : DEFAULT_CONFIG.workflow.autoPromptFlow,
      gitignoreAdapters:
        typeof rawGitignoreAdapters === 'boolean'
          ? rawGitignoreAdapters
          : DEFAULT_CONFIG.workflow.gitignoreAdapters,
      localOnly:
        typeof rawLocalOnly === 'boolean' ? rawLocalOnly : DEFAULT_CONFIG.workflow.localOnly,
      ...(normalizedStaleDays !== undefined ? { staleDays: normalizedStaleDays } : {}),
      ...(isStoresMissingPolicy(rawStoresOnMissing)
        ? { storesOnMissing: rawStoresOnMissing }
        : {}),
      ...(normalizedRiskGlobs.globs !== undefined
        ? { riskGlobs: normalizedRiskGlobs.globs }
        : {}),
      ...(Array.isArray(rawQuickForbiddenPaths)
        ? {
            quickForbiddenPaths: rawQuickForbiddenPaths.filter(
              (g): g is string => typeof g === 'string' && Boolean(g.trim())
            )
          }
        : {}),
      extraArtifacts: Array.isArray(rawExtraArtifacts)
        ? normalizeExtraArtifacts(rawExtraArtifacts)
        : DEFAULT_CONFIG.workflow.extraArtifacts
    },
    verification: {
      testCommand:
        typeof rawTestCommand === 'string' ? rawTestCommand : DEFAULT_CONFIG.verification.testCommand,
      lintCommand:
        typeof rawLintCommand === 'string' ? rawLintCommand : DEFAULT_CONFIG.verification.lintCommand,
      buildCommand:
        typeof rawBuildCommand === 'string'
          ? rawBuildCommand
          : DEFAULT_CONFIG.verification.buildCommand,
      ...(normalizedProbeTargetDir ? { probeTargetDir: normalizedProbeTargetDir } : {}),
      ...(normalizedProbeCommand ? { probeCommand: normalizedProbeCommand } : {}),
      ...(normalizedExtraAssertionPatterns && normalizedExtraAssertionPatterns.length > 0
        ? { extraAssertionPatterns: normalizedExtraAssertionPatterns }
        : {}),
      idleTimeoutMs:
        typeof rawIdleTimeoutMs === 'number' &&
        Number.isFinite(rawIdleTimeoutMs) &&
        rawIdleTimeoutMs >= 0
          ? rawIdleTimeoutMs === 0
            ? 0
            : rawIdleTimeoutMs
          : DEFAULT_CONFIG.verification.idleTimeoutMs,
      maxTimeoutMs:
        typeof rawMaxTimeoutMs === 'number' &&
        Number.isFinite(rawMaxTimeoutMs) &&
        rawMaxTimeoutMs >= 0
          ? rawMaxTimeoutMs === 0
            ? 0
            : rawMaxTimeoutMs
          : typeof rawLegacyTimeoutMs === 'number' &&
              Number.isFinite(rawLegacyTimeoutMs) &&
              rawLegacyTimeoutMs > 0
            ? rawLegacyTimeoutMs
            : DEFAULT_CONFIG.verification.maxTimeoutMs,
      inputs: Array.isArray(rawInputs)
        ? rawInputs.filter((p): p is string => typeof p === 'string' && Boolean(p.trim()))
        : DEFAULT_CONFIG.verification.inputs
    }
  };
}

/**
 * Auto-detects standard test, lint/typecheck, and build commands from common project manifests.
 * Supports polyglot repos without early-returning on an empty package.json.
 */
export function detectProjectVerificationCommands(projectRoot: string): VerificationConfig {
  let testCommand = '';
  let lintCommand = '';
  let buildCommand = '';

  const pkgPath = path.join(projectRoot, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        scripts?: Record<string, string>;
      };
      const scripts = pkg.scripts ?? {};
      const runner = fs.existsSync(path.join(projectRoot, 'pnpm-lock.yaml'))
        ? 'pnpm'
        : fs.existsSync(path.join(projectRoot, 'yarn.lock'))
          ? 'yarn'
          : fs.existsSync(path.join(projectRoot, 'bun.lock')) ||
              fs.existsSync(path.join(projectRoot, 'bun.lockb'))
            ? 'bun'
            : 'npm';
      const runScript = (name: string): string =>
        runner === 'npm'
          ? name === 'test'
            ? 'npm test'
            : `npm run ${name}`
          : runner === 'bun'
            ? `bun run ${name}`
            : `${runner} ${name}`;

      const rawTest = scripts.test ?? '';
      const hasRealTest =
        Boolean(rawTest.trim()) && !/no test specified/i.test(rawTest);

      if (hasRealTest) testCommand = runScript('test');
      if (scripts.lint && scripts.typecheck) {
        lintCommand = `${runScript('lint')} && ${runScript('typecheck')}`;
      } else if (scripts.lint) {
        lintCommand = runScript('lint');
      } else if (scripts.typecheck) {
        lintCommand = runScript('typecheck');
      }
      if (scripts.build) buildCommand = runScript('build');
    } catch {
      // Ignore malformed package.json
    }
  }

  const pyprojectPath = path.join(projectRoot, 'pyproject.toml');
  if ((!testCommand || !lintCommand) && fs.existsSync(pyprojectPath)) {
    const raw = fs.readFileSync(pyprojectPath, 'utf8');
    if (!testCommand) testCommand = 'pytest';
    if (!lintCommand && /\[tool\.ruff\]/i.test(raw)) lintCommand = 'ruff check .';
  }

  if ((!testCommand || !lintCommand || !buildCommand) && fs.existsSync(path.join(projectRoot, 'Cargo.toml'))) {
    if (!testCommand) testCommand = 'cargo test';
    if (!lintCommand) lintCommand = 'cargo clippy --all-targets';
    if (!buildCommand) buildCommand = 'cargo build';
  }

  if ((!testCommand || !lintCommand || !buildCommand) && fs.existsSync(path.join(projectRoot, 'go.mod'))) {
    if (!testCommand) testCommand = 'go test ./...';
    if (!lintCommand) lintCommand = 'go vet ./...';
    if (!buildCommand) buildCommand = 'go build ./...';
  }

  // C / C++ (CMake)
  if ((!testCommand || !buildCommand) && fs.existsSync(path.join(projectRoot, 'CMakeLists.txt'))) {
    if (!testCommand) testCommand = 'ctest --test-dir build --output-on-failure';
    if (!buildCommand) buildCommand = 'cmake --build build';
  }

  // C# / .NET (*.sln or *.csproj at root)
  if (!testCommand || !buildCommand) {
    try {
      const rootEntries = fs.readdirSync(projectRoot);
      const hasDotnet = rootEntries.some((f) => /\.(?:sln|csproj|fsproj)$/i.test(f));
      if (hasDotnet) {
        if (!testCommand) testCommand = 'dotnet test';
        if (!buildCommand) buildCommand = 'dotnet build';
      }
    } catch {
      // Ignore unreadable root
    }
  }

  // Java Maven (pom.xml)
  if ((!testCommand || !buildCommand) && fs.existsSync(path.join(projectRoot, 'pom.xml'))) {
    if (!testCommand) testCommand = 'mvn test';
    if (!buildCommand) buildCommand = 'mvn compile';
  }

  // Java / Kotlin Gradle (build.gradle / build.gradle.kts)
  if (
    (!testCommand || !buildCommand) &&
    (fs.existsSync(path.join(projectRoot, 'build.gradle')) ||
      fs.existsSync(path.join(projectRoot, 'build.gradle.kts')))
  ) {
    const hasWrapper =
      fs.existsSync(path.join(projectRoot, 'gradlew')) ||
      fs.existsSync(path.join(projectRoot, 'gradlew.bat'));
    const gradleCmd = hasWrapper
      ? process.platform === 'win32'
        ? 'gradlew.bat'
        : './gradlew'
      : 'gradle';
    if (!testCommand) testCommand = `${gradleCmd} test`;
    if (!buildCommand) buildCommand = `${gradleCmd} build -x test`;
  }

  return { testCommand, lintCommand, buildCommand };
}

export function configExists(projectRoot: string): boolean {
  return fs.existsSync(getConfigPath(projectRoot));
}

export interface ConfigLoadResult {
  config: SpecRuleConfig;
  parseError: string | null;
  configErrors: string[];
  configWarnings: string[];
}

export function parseConfigYamlText(raw: string): ConfigLoadResult {
  const cleanRaw = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
  let rawParsed: unknown;
  try {
    rawParsed = YAML.parse(cleanRaw);
  } catch (err) {
    return {
      config: createDefaultConfig(),
      parseError: err instanceof Error ? err.message : String(err),
      configErrors: [],
      configWarnings: []
    };
  }

  // Fail closed when config.yaml root is a non-object (e.g. array, scalar, null)
  if (!rawParsed || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
    return {
      config: createDefaultConfig(),
      parseError: null,
      configErrors: ['specrule/config.yaml root must be a YAML mapping/object (not an array, scalar, or null).'],
      configWarnings: []
    };
  }

  const rawRootRec = rawParsed as Record<string, unknown>;
  const configErrors: string[] = [];
  const configWarnings: string[] = [];

  // Fail closed when `workflow` is explicitly present as a non-object (e.g. string/array/null)
  if (
    Object.prototype.hasOwnProperty.call(rawRootRec, 'workflow') &&
    rawRootRec.workflow !== undefined
  ) {
    const rawWf = rawRootRec.workflow;
    if (!rawWf || typeof rawWf !== 'object' || Array.isArray(rawWf)) {
      configErrors.push(
        `workflow must be a YAML mapping/object (received ${Array.isArray(rawWf) ? 'array' : JSON.stringify(rawWf)}).`
      );
    } else {
      // Inspect raw riskGlobs BEFORE sanitizeYamlValue strips __proto__/constructor/prototype keys!
      const rawRiskGlobs = (rawWf as Record<string, unknown>).riskGlobs;
      if (rawRiskGlobs && typeof rawRiskGlobs === 'object' && !Array.isArray(rawRiskGlobs)) {
        const unsafeKeys = Object.keys(rawRiskGlobs as Record<string, unknown>).filter((k) =>
          UNSAFE_OBJECT_KEYS.has(k)
        );
        if (unsafeKeys.length > 0) {
          configErrors.push(
            `workflow.riskGlobs contains forbidden prototype key(s): ${unsafeKeys.join(', ')}.`
          );
        }
      }
      const riskCheck = normalizeRiskGlobsConfig(rawRiskGlobs);
      configErrors.push(...riskCheck.errors);
      configWarnings.push(...riskCheck.warnings);
    }
  }

  const parsed = sanitizeYamlValue(rawParsed) as Partial<SpecRuleConfig>;
  return {
    config: createDefaultConfig({
      version: typeof parsed.version === 'number' ? parsed.version : 1,
      language: isLanguageCode(parsed.language) ? parsed.language : 'auto',
      defaultMode: isWorkflowMode(parsed.defaultMode) ? parsed.defaultMode : 'full',
      tools: Array.isArray(parsed.tools)
        ? parsed.tools.filter((t): t is string => typeof t === 'string')
        : DEFAULT_CONFIG.tools,
      workflow: parsed.workflow,
      verification: parsed.verification,
      ...(Array.isArray(parsed.stores) ? { stores: parsed.stores } : {})
    }),
    parseError: null,
    configErrors,
    configWarnings
  };
}

export function loadConfigSafe(projectRoot: string): ConfigLoadResult {
  const filePath = getConfigPath(projectRoot);
  if (!fs.existsSync(filePath)) {
    return { config: createDefaultConfig(), parseError: null, configErrors: [], configWarnings: [] };
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  return parseConfigYamlText(raw);
}

export function loadConfig(projectRoot: string): SpecRuleConfig {
  return loadConfigSafe(projectRoot).config;
}

export function saveConfig(projectRoot: string, config: SpecRuleConfig): string {
  const filePath = getConfigPath(projectRoot);
  assertSafeProjectPath(projectRoot, filePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  assertSafeProjectPath(projectRoot, filePath);
  const header = [
    '# SpecRule Configuration',
    '# SDD (Spec-Driven Development) x TDD (Test-Driven Development) Engineering Framework',
    '# language: "zh-CN" | "en" | "auto" (English commands & logic core; docs/specs/plans & chat in this language)',
    '# defaultMode: "full" (Proposal + Delta Specs + Design + Tasks) | "quick" (Lightweight Proposal + Tasks)',
    '# workflow.guardMode: "off" | "warn" | "block" (PreToolUse guard for conflicting docs/plans/ or openspec/changes/ writes)',
    '# workflow.autoPromptFlow: true | false (Automatically show phase tracker & next-step prompt in chat UI)',
    ''
  ].join('\n');
  const body = YAML.stringify(config, { indent: 2 });
  writeFileAtomically(filePath, `${header}${body}`);
  return filePath;
}

function isLanguageCode(value: unknown): value is LanguageCode {
  return value === 'en' || value === 'zh-CN' || value === 'auto';
}

function isWorkflowMode(value: unknown): value is WorkflowMode {
  return value === 'full' || value === 'quick';
}

function isGuardMode(value: unknown): value is GuardMode {
  return value === 'off' || value === 'warn' || value === 'block';
}

function isStoresMissingPolicy(value: unknown): value is StoresMissingPolicy {
  return value === 'warn' || value === 'error';
}

function normalizeStoresConfig(raw: unknown[]): SpecStoreConfig[] {
  const result: SpecStoreConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    const localPath = typeof rec.path === 'string' ? rec.path.trim() : '';
    const git = typeof rec.git === 'string' ? rec.git.trim() : '';
    const ref = typeof rec.ref === 'string' ? rec.ref.trim() : '';
    const subdir = typeof rec.subdir === 'string' ? rec.subdir.trim() : '';
    if (!name || (!localPath && !git)) continue;
    result.push({
      name,
      ...(localPath ? { path: localPath } : {}),
      ...(git ? { git } : {}),
      ...(ref ? { ref } : {}),
      ...(subdir ? { subdir } : {})
    });
  }
  return result;
}

function normalizeExtraArtifacts(raw: unknown[]): ExtraArtifactRule[] {
  const result: ExtraArtifactRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const file = typeof rec.file === 'string' ? rec.file.trim() : '';
    if (
      !file ||
      file.includes('\0') ||
      file.includes('..') ||
      path.isAbsolute(file) ||
      /^[A-Za-z]:/.test(file) ||
      file.startsWith('/') ||
      file.startsWith('\\')
    ) {
      continue;
    }
    const req = rec.requiredIn;
    const requiredIn: 'full' | 'quick' | 'all' =
      req === 'full' || req === 'quick' || req === 'all' ? req : 'full';
    const description =
      typeof rec.description === 'string' ? rec.description.trim() : undefined;
    result.push({ file, requiredIn, ...(description ? { description } : {}) });
  }
  return result;
}
