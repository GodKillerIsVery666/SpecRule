import fs from 'node:fs';
import path from 'node:path';
import { getChangeDir, toPosixPath } from '../paths.js';
import { extractScenarioIdsFromMarkdown } from '../traceability.js';
import { listDeltaSpecCapabilities } from '../validator.js';
import { resolvePythonImportSpec } from './python-paths.js';
import { detectProjectProbeLang, probeFileHint } from './static-audit.js';
import { PROBES_DIR_NAME } from './types.js';

type ChosenProbeStack = 'py' | 'rs' | 'go' | 'cs' | 'java' | 'kt' | 'js' | 'other';

function readPackageTypeModule(projectRoot: string): { isEsm: boolean; hasTsOrVitest: boolean } {
  const pkgPath = path.join(projectRoot, 'package.json');
  if (!fs.existsSync(pkgPath)) return { isEsm: false, hasTsOrVitest: false };
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      type?: unknown;
      dependencies?: Record<string, unknown>;
      devDependencies?: Record<string, unknown>;
    };
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    const hasTsOrVitest =
      Boolean(deps.vitest || deps.typescript || deps.tsx || deps['ts-node']) ||
      fs.existsSync(path.join(projectRoot, 'tsconfig.json'));
    return { isEsm: pkg.type === 'module', hasTsOrVitest };
  } catch {
    return { isEsm: false, hasTsOrVitest: false };
  }
}

function readRustCrateName(projectRoot: string): string | null {
  const cargoPath = path.join(projectRoot, 'Cargo.toml');
  if (!fs.existsSync(cargoPath)) return null;
  try {
    const raw = fs.readFileSync(cargoPath, 'utf8');
    const pkgSec = raw.match(/\[package\][\s\S]*?(?=\n\[|$)/);
    const nameMatch = (pkgSec?.[0] ?? raw).match(/^\s*name\s*=\s*"([A-Za-z0-9_-]+)"/m);
    return nameMatch ? nameMatch[1]!.replace(/-/g, '_') : null;
  } catch {
    return null;
  }
}

function selectProbeStackAndFilename(
  projectRoot: string,
  productionFiles: readonly string[]
): { stack: ChosenProbeStack; filename: string } {
  const normFiles = productionFiles.map((f) => toPosixPath(f).toLowerCase());
  if (normFiles.some((f) => f.endsWith('.py'))) {
    return { stack: 'py', filename: '__sr_probe_adversarial.py' };
  }
  if (normFiles.some((f) => f.endsWith('.rs'))) {
    return { stack: 'rs', filename: '__sr_probe_adversarial.rs' };
  }
  if (normFiles.some((f) => f.endsWith('.go'))) {
    return { stack: 'go', filename: 'sr_probe_adversarial_test.go' };
  }
  if (normFiles.some((f) => f.endsWith('.cs'))) {
    return { stack: 'cs', filename: 'SrProbeAdversarialTests.cs' };
  }
  if (normFiles.some((f) => f.endsWith('.java'))) {
    return { stack: 'java', filename: 'SrProbeAdversarialTest.java' };
  }
  if (normFiles.some((f) => f.endsWith('.kt'))) {
    return { stack: 'kt', filename: 'SrProbeAdversarialTest.kt' };
  }
  if (normFiles.some((f) => /\.(?:[cm]?ts|tsx)$/.test(f))) {
    return { stack: 'js', filename: '__sr_probe_adversarial.test.ts' };
  }
  if (normFiles.some((f) => f.endsWith('.mjs'))) {
    return { stack: 'js', filename: '__sr_probe_adversarial.test.mjs' };
  }
  if (normFiles.some((f) => f.endsWith('.cjs'))) {
    return { stack: 'js', filename: '__sr_probe_adversarial.test.cjs' };
  }
  if (normFiles.some((f) => f.endsWith('.js') || f.endsWith('.jsx'))) {
    const { isEsm, hasTsOrVitest } = readPackageTypeModule(projectRoot);
    if (hasTsOrVitest) return { stack: 'js', filename: '__sr_probe_adversarial.test.ts' };
    return {
      stack: 'js',
      filename: isEsm ? '__sr_probe_adversarial.test.mjs' : '__sr_probe_adversarial.test.js'
    };
  }
  const fallback = probeFileHint(detectProjectProbeLang(projectRoot));
  return {
    stack: 'other',
    filename: path.posix.basename(fallback.split(' ')[0] ?? '__sr_probe_adversarial.test.ts')
  };
}

function prioritizeSrcTargets(files: string[]): string[] {
  return [...files].sort((a, b) => {
    const aSrc = a.toLowerCase().startsWith('src/') ? 0 : 1;
    const bSrc = b.toLowerCase().startsWith('src/') ? 0 : 1;
    return aSrc !== bSrc ? aSrc - bSrc : a.localeCompare(b);
  });
}

function buildImportHint(
  projectRoot: string,
  stack: ChosenProbeStack,
  productionFiles: readonly string[]
): string | null {
  const allTargets = productionFiles.map((f) => toPosixPath(f).replace(/^\.\//, '')).filter(Boolean);
  if (allTargets.length === 0) return null;

  if (stack === 'js') {
    const jsTargets = prioritizeSrcTargets(
      allTargets.filter((t) => /\.(?:[cm]?[jt]sx?)$/i.test(t))
    ).slice(0, 3);
    if (jsTargets.length > 0) {
      return `import prod target directly via ${jsTargets.map((t) => `"../../../../${t}"`).join(', ')}`;
    }
  }
  if (stack === 'py') {
    const pyTargets = prioritizeSrcTargets(allTargets.filter((t) => /\.py$/i.test(t))).slice(0, 2);
    if (pyTargets.length > 0) {
      const resolved = resolvePythonImportSpec(projectRoot, pyTargets[0]!);
      if (resolved) {
        return `import prod target directly via \`from ${resolved.dottedModule} import ...\` (unittest.TestCase)`;
      }
      return `target production Python file(s): ${pyTargets.join(', ')} (unittest.TestCase)`;
    }
  }
  if (stack === 'rs') {
    const crate = readRustCrateName(projectRoot);
    return crate
      ? `import prod target directly via \`use ${crate}::...;\` using \`#[test]\` functions (no \`fn main\`)`
      : 'import prod crate directly via `use <crate_name>::...;` using `#[test]` functions (no `fn main`)';
  }
  if (stack === 'go') {
    const goTargets = prioritizeSrcTargets(allTargets.filter((t) => /\.go$/i.test(t)));
    if (goTargets.length > 0) {
      const dir = path.posix.dirname(goTargets[0]!);
      return `add \`// specrule-probe-dir: ${dir === '.' ? '.' : dir}\` at top of probe`;
    }
  }
  if (stack === 'cs') {
    return 'declare `public class SrProbeAdversarialTests` (non-partial) with `[Fact]`/`[Test]`/`[TestMethod]` targeting your production namespace';
  }
  if (stack === 'java') {
    return 'declare `public class SrProbeAdversarialTest` in the matching `package` with JUnit `@Test` methods targeting your production class';
  }
  if (stack === 'kt') {
    return 'declare `class SrProbeAdversarialTest` in the matching `package` with JUnit `@Test` methods targeting your production class';
  }
  return `target production file(s): ${prioritizeSrcTargets(allTargets).slice(0, 3).join(', ')}`;
}

function extractChangeScenarioIds(projectRoot: string, changeId: string): string[] {
  const changeDir = getChangeDir(projectRoot, changeId);
  const ids = new Set<string>();
  const caps = listDeltaSpecCapabilities(changeDir);
  for (const cap of caps) {
    const specPath = path.join(changeDir, 'specs', cap, 'spec.md');
    if (!fs.existsSync(specPath)) continue;
    try {
      for (const scId of extractScenarioIdsFromMarkdown(fs.readFileSync(specPath, 'utf8'))) {
        if (scId) ids.add(scId);
      }
    } catch {
      // Ignore malformed spec during hint extraction
    }
  }
  return Array.from(ids).slice(0, 6);
}

export interface StrictProbeGuidanceParams {
  projectRoot: string;
  changeId: string;
  relBrief: string;
  productionFiles: readonly string[];
  finishRerunMd: string;
}

export function buildStrictProbeActionGuidance(params: StrictProbeGuidanceParams): {
  probeRelPath: string;
  scenarioIds: string[];
  nextCmd: string;
} {
  const { projectRoot, changeId, relBrief, productionFiles, finishRerunMd } = params;
  const { stack, filename } = selectProbeStackAndFilename(projectRoot, productionFiles);
  const probeRelPath = `specrule/changes/${changeId}/${PROBES_DIR_NAME}/${filename}`;
  const importHint = buildImportHint(projectRoot, stack, productionFiles);
  const scenarioIds = extractChangeScenarioIds(projectRoot, changeId);
  const tagList =
    scenarioIds.length > 0
      ? scenarioIds.map((id) => `[${id}]`).join(', ') + ' (or [Invariant])'
      : '[S1], [S2] (or [Invariant])';

  const contractParts = [
    `file: \`${probeRelPath}\``,
    ...(importHint ? [importHint] : []),
    `tag every test title with ${tagList}`,
    `2-4 cases, 2-12 assertions, <=150 code lines, NEVER import tests/`
  ];

  const nextCmd = `1) Dispatch 1 blind subagent on ${relBrief} to write 1 probe (${contractParts.join('; ')}) & run \`specrule probe ${changeId}\`  2) If PASS -> re-run ${finishRerunMd}; if FAIL -> fix prod bug & re-run probe + ${finishRerunMd} (or adjudicate spec-gap via \`specrule review ${changeId} --stage1 pass --stage2 pass --tier strict --reviewer subagent --adjudicate-probe spec-gap --probe-note "UNSPECIFIED: ..."\`).`;

  return { probeRelPath, scenarioIds, nextCmd };
}
