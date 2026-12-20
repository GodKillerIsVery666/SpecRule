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
    requireVerificationEvidence: true,
    guardMode: 'warn',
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

export function createDefaultConfig(overrides?: Partial<SpecRuleConfig>): SpecRuleConfig {
  const {
    stores: rawStores,
    workflow: rawWorkflow,
    verification: rawVerification,
    ...restOverrides
  } = overrides ?? {};
  const {
    riskGlobs: rawRiskGlobs,
    quickForbiddenPaths: rawQuickForbiddenPaths,
    storesOnMissing: rawStoresOnMissing,
    ...restWorkflow
  } = rawWorkflow ?? {};
  const {
    probeTargetDir: rawProbeTargetDir,
    probeCommand: rawProbeCommand,
    ...restVerification
  } = rawVerification ?? {};
  const normalizedProbeTargetDir =
    typeof rawProbeTargetDir === 'string' && rawProbeTargetDir.trim()
      ? rawProbeTargetDir.trim()
      : undefined;
  const normalizedProbeCommand =
    typeof rawProbeCommand === 'string' && rawProbeCommand.trim()
      ? rawProbeCommand.trim()
      : undefined;
  const normalizedStores = Array.isArray(rawStores)
    ? normalizeStoresConfig(rawStores)
    : undefined;
  return {
    ...DEFAULT_CONFIG,
    ...restOverrides,
    ...(normalizedStores && normalizedStores.length > 0 ? { stores: normalizedStores } : {}),
    workflow: {
      ...DEFAULT_CONFIG.workflow,
      ...restWorkflow,
      guardMode: isGuardMode(rawWorkflow?.guardMode)
        ? rawWorkflow.guardMode
        : DEFAULT_CONFIG.workflow.guardMode,
      autoPromptFlow:
        typeof rawWorkflow?.autoPromptFlow === 'boolean'
          ? rawWorkflow.autoPromptFlow
          : DEFAULT_CONFIG.workflow.autoPromptFlow,
      gitignoreAdapters:
        typeof rawWorkflow?.gitignoreAdapters === 'boolean'
          ? rawWorkflow.gitignoreAdapters
          : DEFAULT_CONFIG.workflow.gitignoreAdapters,
      localOnly:
        typeof rawWorkflow?.localOnly === 'boolean'
          ? rawWorkflow.localOnly
          : DEFAULT_CONFIG.workflow.localOnly,
      ...(typeof rawWorkflow?.staleDays === 'number' &&
      Number.isFinite(rawWorkflow.staleDays) &&
      rawWorkflow.staleDays >= 1
        ? { staleDays: Math.floor(rawWorkflow.staleDays) }
        : {}),
      ...(isStoresMissingPolicy(rawStoresOnMissing)
        ? { storesOnMissing: rawStoresOnMissing }
        : {}),
      ...(Array.isArray(rawRiskGlobs)
        ? {
            riskGlobs: rawRiskGlobs.filter(
              (g): g is string => typeof g === 'string' && Boolean(g.trim())
            )
          }
        : {}),
      ...(Array.isArray(rawQuickForbiddenPaths)
        ? {
            quickForbiddenPaths: rawQuickForbiddenPaths.filter(
              (g): g is string => typeof g === 'string' && Boolean(g.trim())
            )
          }
        : {}),
      extraArtifacts: Array.isArray(rawWorkflow?.extraArtifacts)
        ? normalizeExtraArtifacts(rawWorkflow.extraArtifacts)
        : DEFAULT_CONFIG.workflow.extraArtifacts
    },
    verification: {
      ...DEFAULT_CONFIG.verification,
      ...restVerification,
      ...(normalizedProbeTargetDir ? { probeTargetDir: normalizedProbeTargetDir } : {}),
      ...(normalizedProbeCommand ? { probeCommand: normalizedProbeCommand } : {}),
      idleTimeoutMs:
        typeof rawVerification?.idleTimeoutMs === 'number' &&
        Number.isFinite(rawVerification.idleTimeoutMs) &&
        rawVerification.idleTimeoutMs >= 0
          ? rawVerification.idleTimeoutMs
          : DEFAULT_CONFIG.verification.idleTimeoutMs,
      maxTimeoutMs:
        typeof rawVerification?.maxTimeoutMs === 'number' &&
        Number.isFinite(rawVerification.maxTimeoutMs) &&
        rawVerification.maxTimeoutMs >= 0
          ? rawVerification.maxTimeoutMs
          : typeof rawVerification?.timeoutMs === 'number' &&
              Number.isFinite(rawVerification.timeoutMs) &&
              rawVerification.timeoutMs > 0
            ? rawVerification.timeoutMs
            : DEFAULT_CONFIG.verification.maxTimeoutMs,
      inputs: Array.isArray(rawVerification?.inputs)
        ? rawVerification.inputs.filter((p): p is string => typeof p === 'string' && Boolean(p.trim()))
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
}

export function loadConfigSafe(projectRoot: string): ConfigLoadResult {
  const filePath = getConfigPath(projectRoot);
  if (!fs.existsSync(filePath)) {
    return { config: createDefaultConfig(), parseError: null };
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  let parsed: Partial<SpecRuleConfig>;
  try {
    parsed = (YAML.parse(raw) ?? {}) as Partial<SpecRuleConfig>;
  } catch (err) {
    return {
      config: createDefaultConfig(),
      parseError: err instanceof Error ? err.message : String(err)
    };
  }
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
    parseError: null
  };
}

export function loadConfig(projectRoot: string): SpecRuleConfig {
  return loadConfigSafe(projectRoot).config;
}

export function saveConfig(projectRoot: string, config: SpecRuleConfig): string {
  const filePath = getConfigPath(projectRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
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
  fs.writeFileSync(filePath, `${header}${body}`, 'utf8');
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
    if (!file || file.includes('..') || path.isAbsolute(file)) continue;
    const req = rec.requiredIn;
    const requiredIn: 'full' | 'quick' | 'all' =
      req === 'full' || req === 'quick' || req === 'all' ? req : 'full';
    const description =
      typeof rec.description === 'string' ? rec.description.trim() : undefined;
    result.push({ file, requiredIn, ...(description ? { description } : {}) });
  }
  return result;
}
