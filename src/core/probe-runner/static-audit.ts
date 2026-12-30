import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SpecRuleConfig } from '../../types.js';
import { loadConfig } from '../config.js';
import { SpecRuleError } from '../errors.js';
import {
  detectLexOptions,
  stripCommentsPreservingLiterals,
  stripCommentsPreservingLiteralsChecked
} from '../lexer.js';
import { toPosixPath } from '../paths.js';
import { countAssertionsInTestContent, extractTestBlocks } from '../red-receipt.js';
import { hasForbiddenTestsImport, probeReferencesProdCode } from './import-guard.js';
import { resolveVerifiedProbeFileInProbesDir } from './mount-helpers.js';
import { collectDeclaredSpecTokens } from './receipt-store.js';
import {
  MAX_PROBE_ASSERTIONS,
  MAX_PROBE_CASES,
  MAX_PROBE_FILES,
  MAX_PROBE_LINES,
  TAUTOLOGY_ONLY_REGEX,
  type ProbeHintLang
} from './types.js';

export function assertProbeStackMatchesRepo(projectRoot: string, probeRelPaths: string[]): void {
  const compiledExts = probeRelPaths
    .map((p) => path.extname(p).toLowerCase())
    .filter((ext) => /\.(?:c|cc|cpp|cxx|cs|java|kt|rs|go)$/.test(ext));
  if (compiledExts.length === 0) return;

  const SKIP_SCAN = new Set([
    '.git', 'node_modules', 'specrule', 'dist', 'build', 'target', '.venv', 'venv', '__pycache__'
  ]);

  let hasNativeProd = false;
  const matchedFamilies = new Set<string>();
  const familyOfExt = (ext: string): string => {
    if (ext === '.rs') return 'rust';
    if (ext === '.go') return 'go';
    if (ext === '.cs') return 'csharp';
    if (ext === '.java' || ext === '.kt') return 'jvm';
    return 'cpp';
  };

  const stack: Array<{ dir: string; depth: number }> = [{ dir: projectRoot, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop()!;
    if (depth > 5) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_SCAN.has(entry.name) || entry.name.startsWith('.')) continue;
        stack.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        const rel = toPosixPath(path.relative(projectRoot, path.join(dir, entry.name)));
        if (
          /^(?:src|lib|app|packages)\//.test(rel) &&
          /\.(?:[cm]?[jt]sx?|py)$/.test(lower) &&
          !/(?:\.(?:test|spec)\.[a-z0-9]+$|^test_.*\.py$|_test\.py$)/.test(lower)
        ) {
          hasNativeProd = true;
        }
        if (lower === 'cargo.toml' || lower.endsWith('.rs')) matchedFamilies.add('rust');
        if (lower === 'go.mod' || lower.endsWith('.go')) matchedFamilies.add('go');
        if (/\.(?:cs|csproj|sln|fsproj)$/.test(lower)) matchedFamilies.add('csharp');
        if (
          lower === 'pom.xml' ||
          lower === 'build.gradle' ||
          lower === 'build.gradle.kts' ||
          lower.endsWith('.java') ||
          lower.endsWith('.kt')
        ) {
          matchedFamilies.add('jvm');
        }
        if (
          lower === 'cmakelists.txt' ||
          lower === 'makefile' ||
          /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$/.test(lower)
        ) {
          matchedFamilies.add('cpp');
        }
      }
    }
  }

  if (!hasNativeProd) return;
  for (const rel of probeRelPaths) {
    const ext = path.extname(rel).toLowerCase();
    if (!/\.(?:c|cc|cpp|cxx|cs|java|kt|rs|go)$/.test(ext)) continue;
    const fam = familyOfExt(ext);
    if (!matchedFamilies.has(fam)) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Polyglot probe mismatch — "${rel}" targets compiled stack "${fam}", but this repository contains JS/TS/Python production code with no matching "${fam}" sources or manifests. Write a native probe matching the repository stack.`
      );
    }
  }
}

function stripUnquotedShellComments(command: string): string {
  let inSingle = false;
  let inDouble = false;
  let out = '';
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (ch === '\\' && !inSingle && i + 1 < command.length) {
      out += ch + command[i + 1]!;
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      out += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      out += ch;
      continue;
    }
    // PowerShell `<# ... #>` block comment outside quotes
    if (!inSingle && !inDouble && ch === '<' && command[i + 1] === '#') {
      const endIdx = command.indexOf('#>', i + 2);
      if (endIdx === -1) break;
      i = endIdx + 1;
      out += ' ';
      continue;
    }
    if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(command[i - 1]!))) {
      break;
    }
    out += ch;
  }
  return out.trim();
}

function splitTopLevelShellSubcommands(command: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (ch === '\\' && !inSingle && i + 1 < command.length) {
      cur += ch + command[i + 1]!;
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      cur += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      cur += ch;
      continue;
    }
    if (!inSingle && !inDouble) {
      if ((ch === '&' && command[i + 1] === '&') || (ch === '|' && command[i + 1] === '|')) {
        if (cur.trim()) parts.push(cur.trim());
        cur = '';
        i++;
        continue;
      }
      if (ch === ';' || ch === '|' || ch === '&') {
        if (cur.trim()) parts.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

const DECOY_NOOP_CMD_RE =
  /^(?:(?:echo|printf|true|rem|write-output|write-host|noop|cat|type|findstr)\b|::|:(\s|$))/i;

export function assertProbeCommandNotReusingOrdinaryTestCmd(
  config: SpecRuleConfig,
  command: string,
  probeRelPaths: string[],
  mountedCount: number,
  changeId?: string
): void {
  if (mountedCount > 0) return;
  const trimmed = stripUnquotedShellComments(command.trim());
  const subcommands = splitTopLevelShellSubcommands(trimmed);
  const effectiveSubcommands = subcommands.filter((sc) => !DECOY_NOOP_CMD_RE.test(sc));
  const targetSubcommands = effectiveSubcommands.length > 0 ? effectiveSubcommands : [trimmed];
  const probeDirRe = changeId
    ? new RegExp(`specrule[/\\\\]changes[/\\\\]${changeId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[/\\\\]\\.probes(?:$|[\\s"'=/\\\\])`, 'i')
    : /(?:^|[\s"'=/\\])\.probes(?:$|[\s"'=/\\])/i;
  const cdProbeIdx = targetSubcommands.findIndex(
    (sc) => /^(?:cd|chdir|pushd|set-location|sl)\s+/i.test(sc) && probeDirRe.test(sc)
  );
  const referencesProbe =
    targetSubcommands.some((sc) => !/^(?:cd|chdir|pushd|set-location|sl)\s+/i.test(sc) && probeDirRe.test(sc)) ||
    (cdProbeIdx >= 0 &&
      targetSubcommands.slice(cdProbeIdx + 1).some((sc) =>
        probeRelPaths.some((p) => sc.includes(path.basename(p)))
      ));
  if (referencesProbe) return;
  const ordinaryCmds = [
    config.verification.testCommand,
    config.verification.lintCommand,
    config.verification.buildCommand
  ]
    .map((c) => c?.trim())
    .filter((c): c is string => Boolean(c));
  const matchesOrdinary = (sc: string): boolean =>
    ordinaryCmds.some(
      (ord) => sc === ord || (sc.startsWith(ord) && /^[\s;|&]/.test(sc.slice(ord.length)))
    );
  if (matchesOrdinary(trimmed) || targetSubcommands.some(matchesOrdinary)) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Refusing to reuse ordinary verification command ("${trimmed}") as a probe command when no probe file was mounted and the command does not target .probes/.`
    );
  }
}

function countEffectiveCodeLines(normalized: string, relPath: string): number {
  const lex = detectLexOptions(relPath);
  const checked = stripCommentsPreservingLiteralsChecked(normalized, lex.style, lex);
  // Fail closed on unclosed block comment / string so an unclosed token can never hide code lines
  const textToCount = checked.safe ? checked.text : normalized;
  let count = 0;
  for (const rawLine of textToCount.split('\n')) {
    if (rawLine.trim().length > 0) count += 1;
  }
  return count;
}

export function probeFileHint(lang: ProbeHintLang, changeId?: string): string {
  const prefix = changeId ? `specrule/changes/${changeId}/` : '';
  switch (lang) {
    case 'python': return `${prefix}.probes/__sr_probe_adversarial.py (unittest.TestCase)`;
    case 'go': return `${prefix}.probes/sr_probe_adversarial_test.go`;
    case 'rust': return `${prefix}.probes/__sr_probe_adversarial.rs`;
    case 'csharp': return `${prefix}.probes/SrProbeAdversarialTests.cs`;
    case 'java': return `${prefix}.probes/SrProbeAdversarialTest.java`;
    case 'kotlin': return `${prefix}.probes/SrProbeAdversarialTest.kt`;
    case 'cpp': return `${prefix}.probes/__sr_probe_adversarial.cpp`;
    default: return `${prefix}.probes/__sr_probe_adversarial.test.ts`;
  }
}

export function detectProjectProbeLang(projectRoot: string): ProbeHintLang {
  try {
    const cfg = loadConfig(projectRoot);
    const cmds = `${cfg.verification.testCommand ?? ''} ${cfg.verification.probeCommand ?? ''}`.toLowerCase();
    if (/\bcargo\b/.test(cmds)) return 'rust';
    if (/\bgo\s+test\b/.test(cmds)) return 'go';
    if (/\bdotnet\b/.test(cmds)) return 'csharp';
    if (/\b(?:mvn|gradle|gradlew|javac)\b|\bjava\s+(?:-|[a-z0-9_./\\])/.test(cmds)) {
      if (
        fs.existsSync(path.join(projectRoot, 'src', 'main', 'kotlin')) ||
        fs.existsSync(path.join(projectRoot, 'src', 'test', 'kotlin'))
      ) {
        return 'kotlin';
      }
      return 'java';
    }
    if (/\bctest\b/.test(cmds)) return 'cpp';
    if (/(?:^|[;&|]\s*|\s)(?:pytest|python3?|py)(?:\.exe)?(?:\s|$)|\bunittest\b/.test(cmds)) {
      return 'python';
    }
  } catch {
    // Fallback to manifest probing
  }
  if (fs.existsSync(path.join(projectRoot, 'Cargo.toml'))) return 'rust';
  if (fs.existsSync(path.join(projectRoot, 'go.mod'))) return 'go';
  if (
    fs.existsSync(path.join(projectRoot, 'pyproject.toml')) ||
    fs.existsSync(path.join(projectRoot, 'setup.py')) ||
    fs.existsSync(path.join(projectRoot, 'requirements.txt'))
  ) {
    return 'python';
  }
  if (
    fs.existsSync(path.join(projectRoot, 'pom.xml')) ||
    fs.existsSync(path.join(projectRoot, 'build.gradle')) ||
    fs.existsSync(path.join(projectRoot, 'build.gradle.kts'))
  ) {
    if (
      fs.existsSync(path.join(projectRoot, 'src', 'main', 'kotlin')) ||
      fs.existsSync(path.join(projectRoot, 'src', 'test', 'kotlin'))
    ) {
      return 'kotlin';
    }
    return 'java';
  }
  if (fs.existsSync(path.join(projectRoot, 'CMakeLists.txt'))) return 'cpp';
  try {
    const rootEntries = fs.readdirSync(projectRoot);
    if (rootEntries.some((f) => /\.(?:sln|csproj|fsproj)$/i.test(f))) return 'csharp';
  } catch {
    // Ignore unreadable root
  }
  const counts: Record<ProbeHintLang, number> = {
    java: 0,
    kotlin: 0,
    rust: 0,
    go: 0,
    csharp: 0,
    cpp: 0,
    python: 0,
    js: 0
  };
  const LANG_SCAN_SKIP_DIRS = new Set([
    '.git', 'node_modules', 'specrule', 'dist', 'build', 'out', 'target', 'coverage',
    '.venv', 'venv', '__pycache__', '.agents', '.claude', '.cursor', '.github',
    'tests', 'test', '__tests__', 'docs', 'scripts', 'bin'
  ]);
  const tallyFileName = (fileName: string) => {
    const lower = fileName.toLowerCase();
    if (
      /(?:\.(?:test|spec)\.[a-z0-9]+$|^test_.*\.py$|_test\.(?:py|go|rs|c|cc|cpp|cxx)$|(?:tests?|spec)\.cs$|(?:tests?|it)\.(?:java|kt)$|tests?\.(?:c|cc|cpp|cxx)$|\.config\.[cm]?[jt]s$)/i.test(
        lower
      )
    ) {
      return;
    }
    if (lower.endsWith('.java')) counts.java++;
    else if (lower.endsWith('.kt')) counts.kotlin++;
    else if (lower.endsWith('.rs')) counts.rust++;
    else if (lower.endsWith('.go')) counts.go++;
    else if (lower.endsWith('.cs')) counts.csharp++;
    else if (/\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx)$/.test(lower)) counts.cpp++;
    else if (lower.endsWith('.py')) counts.python++;
    else if (/\.[cm]?[jt]sx?$/.test(lower)) counts.js++;
  };
  let realProjectRoot: string;
  try {
    realProjectRoot = fs.realpathSync.native(projectRoot);
  } catch {
    realProjectRoot = path.resolve(projectRoot);
  }
  const cmpRoot =
    process.platform === 'win32' || process.platform === 'darwin'
      ? realProjectRoot.toLowerCase()
      : realProjectRoot;
  const isInsideRealProjectRoot = (candidate: string): boolean => {
    try {
      const real = fs.realpathSync.native(candidate);
      const cmp = process.platform === 'win32' || process.platform === 'darwin' ? real.toLowerCase() : real;
      if (cmp === cmpRoot) return true;
      return cmpRoot.endsWith(path.sep) ? cmp.startsWith(cmpRoot) : cmp.startsWith(cmpRoot + path.sep);
    } catch {
      return false;
    }
  };
  const hasSymlinkSegmentFromRoot = (targetDir: string): boolean => {
    const rel = path.relative(projectRoot, targetDir);
    if (!rel || rel === '.') return false;
    if (rel.startsWith('..') || path.isAbsolute(rel)) return true;
    let cur = projectRoot;
    for (const seg of rel.split(path.sep)) {
      if (!seg || seg === '.') continue;
      cur = path.join(cur, seg);
      try {
        const st = fs.lstatSync(cur);
        if (st.isSymbolicLink() || !st.isDirectory()) return true;
      } catch {
        return true;
      }
    }
    return false;
  };
  const scanDirTree = (startDir: string, maxDepth: number) => {
    if (!fs.existsSync(startDir)) return;
    if (hasSymlinkSegmentFromRoot(startDir) || !isInsideRealProjectRoot(startDir)) return;
    try {
      const stack: Array<{ dir: string; depth: number }> = [{ dir: startDir, depth: 0 }];
      while (stack.length > 0) {
        const { dir, depth } = stack.pop()!;
        if (depth > maxDepth) continue;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isSymbolicLink()) continue;
          if (entry.isDirectory()) {
            if (entry.name.startsWith('.') || LANG_SCAN_SKIP_DIRS.has(entry.name.toLowerCase())) {
              continue;
            }
            const nextDir = path.join(dir, entry.name);
            if (!isInsideRealProjectRoot(nextDir)) continue;
            stack.push({ dir: nextDir, depth: depth + 1 });
            continue;
          }
          if (!entry.isFile()) continue;
          tallyFileName(entry.name);
        }
      }
    } catch {
      // Ignore unreadable directory
    }
  };

  // Scan prioritized source roots (src/, Go cmd/pkg/internal/, Unity Assets/Scripts/, lib/, app/, packages/)
  const preferredRoots = [
    path.join(projectRoot, 'src'),
    path.join(projectRoot, 'cmd'),
    path.join(projectRoot, 'pkg'),
    path.join(projectRoot, 'internal'),
    path.join(projectRoot, 'Assets', 'Scripts'),
    path.join(projectRoot, 'lib'),
    path.join(projectRoot, 'app'),
    path.join(projectRoot, 'packages')
  ];
  for (const r of preferredRoots) {
    scanDirTree(r, 5);
  }
  const pickBestLang = (): ProbeHintLang | null => {
    const priorityOrder: ProbeHintLang[] = [
      'java',
      'kotlin',
      'rust',
      'go',
      'csharp',
      'cpp',
      'python',
      'js'
    ];
    let bestLang: ProbeHintLang | null = null;
    let bestCount = 0;
    for (const lang of priorityOrder) {
      if (counts[lang] > bestCount) {
        bestCount = counts[lang];
        bestLang = lang;
      }
    }
    return bestCount > 0 ? bestLang : null;
  };
  const preferredHit = pickBestLang();
  if (preferredHit) return preferredHit;

  // Fallback: scan repository root & non-excluded top-level packages (depth <= 4)
  scanDirTree(projectRoot, 4);
  return pickBestLang() ?? 'js';
}

export function splitIdentifierWords(text: string): string[] {
  const tokens: string[] = [];
  for (const rawWord of text.split(/[^A-Za-z0-9]+/)) {
    if (!rawWord) continue;
    // Split CamelCase ONLY when uppercase starts a lowercase word (`TestInvariantAuth` -> `Test`, `Invariant`, `Auth`),
    // keeping trailing single uppercase suffixes like `InvariantX` intact so `InvariantX` never falsely matches `Invariant`.
    const parts = rawWord
      .replace(/([a-z])([A-Z]+\d+)/g, '$1 $2')
      .replace(/([a-z0-9])([A-Z][a-z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .split(' ');
    for (const p of parts) {
      if (p) tokens.push(p);
    }
  }
  return tokens;
}

export function staticAuditProbeFiles(
  projectRoot: string,
  changeDir: string,
  probeRelPaths: string[]
): { probeHash: string; specHash: string; caseCount: number; assertionCount: number } {
  const changeId = path.basename(changeDir);
  const expectedHint = probeFileHint(detectProjectProbeLang(projectRoot), changeId);
  if (probeRelPaths.length === 0) {
    const strayRootProbes = fs.existsSync(path.join(projectRoot, '.probes'));
    const strayNote = strayRootProbes
      ? ` Detected stray repo-root \`.probes/\` — move your probe file into \`specrule/changes/${changeId}/.probes/\` and delete the repo-root \`.probes/\`.`
      : '';
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: No probe files found under specrule/changes/${changeId}/.probes/ (expected ${expectedHint}).${strayNote}`
    );
  }

  if (probeRelPaths.length > MAX_PROBE_FILES) {
    const foundNames = probeRelPaths.map((p) => path.posix.basename(p)).join(', ');
    throw new SpecRuleError(
      'PROBE_TOO_LARGE',
      `PROBE_TOO_LARGE: Found ${probeRelPaths.length} probe files (${foundNames}; hard limit <= ${MAX_PROBE_FILES}). Delete extra files and consolidate into 1 focused ${expectedHint} file (2-${MAX_PROBE_CASES} cases, <= ${MAX_PROBE_ASSERTIONS} assertions, <= ${MAX_PROBE_LINES} lines).`
    );
  }

  const extraAssertionPatterns = loadConfig(projectRoot).verification.extraAssertionPatterns;
  const specInfo = collectDeclaredSpecTokens(changeDir);
  const hash = crypto.createHash('sha256');
  let totalCases = 0;
  let totalAssertions = 0;
  let totalLines = 0;
  let referencesProdCode = false;
  const untaggedCases: string[] = [];
  const unknownTags: string[] = [];

  for (const rel of probeRelPaths) {
    const abs = resolveVerifiedProbeFileInProbesDir(projectRoot, changeDir, rel);
    const raw = fs.readFileSync(abs, 'utf8');
    const normalized = raw.replace(/\r\n/g, '\n');
    totalLines += countEffectiveCodeLines(normalized, rel);
    hash.update(`PR:${rel}:${normalized}\0`);

    if (hasForbiddenTestsImport(raw, rel)) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Probe "${rel}" imports from tests/. Adversarial probes MUST test public production APIs independently without sharing implementer test helpers.`
      );
    }

    const blocks = extractTestBlocks(raw, { extraAssertionPatterns, filePath: rel });
    const rawAssertions = countAssertionsInTestContent(raw, { extraAssertionPatterns, filePath: rel });
    const probeExt = path.extname(rel).toLowerCase();
    const hasValidExpectedExceptionAttr = (b: (typeof blocks)[number]): boolean => {
      if (
        probeExt !== '.rs' &&
        probeExt !== '.cs' &&
        probeExt !== '.java' &&
        probeExt !== '.kt' &&
        probeExt !== '.kts'
      ) {
        return false;
      }
      const rawHdr = `${b.headerContext ?? ''}\n${b.normalizedBody.split('{')[0] ?? ''}`;
      const cleanHdr = stripCommentsPreservingLiterals(rawHdr, 'c-family', detectLexOptions(rel));
      if (probeExt === '.rs') return /#\[should_panic(?:\s*\([^\]]*\))?\]/.test(cleanHdr);
      if (probeExt === '.cs') return /\[ExpectedException(?:\s*\([^\]]*\))?\]/.test(cleanHdr);
      return /@Test\s*\([^)]*\bexpected\s*=/.test(cleanHdr);
    };
    let attrAssertionBonus = 0;
    for (const b of blocks) {
      const hasExplicitAssert =
        (b.assertionTokens?.length ?? 0) > 0 ||
        countAssertionsInTestContent(b.normalizedBody, { extraAssertionPatterns, filePath: rel }) > 0;
      const hasExpectedExcAttr = hasValidExpectedExceptionAttr(b);
      if (!hasExplicitAssert && !hasExpectedExcAttr) {
        throw new SpecRuleError(
          'PROBE_INVALID',
          `PROBE_INVALID: Probe "${rel}" defines case "${b.id}" with 0 assertions. Every adversarial probe case must assert observable behavior.`
        );
      }
      if (!hasExplicitAssert && hasExpectedExcAttr) {
        attrAssertionBonus += 1;
      }
    }
    const assertions = rawAssertions + attrAssertionBonus;
    totalCases += blocks.length;
    totalAssertions += assertions;

    // Validate probe case titles (plus adjacent comment context for Go/Rust/C/C++/C#/Java/Python)
    // cite declared [Sn] / Invariant tags when the change's spec defines explicit IDs
    if (specInfo.scenarioIds.size > 0) {
      for (const b of blocks) {
        const tagSource = `${b.id} ${b.headerContext ?? ''}`;
        const rawBracketTokens = Array.from(
          new Set(
            Array.from(tagSource.matchAll(/\[([A-Za-z][A-Za-z0-9_-]*)\]/g)).map((m) =>
              m[1]!.toUpperCase()
            )
          )
        );
        const identWords = splitIdentifierWords(tagSource);
        const identWordsUpper = new Set(identWords.map((w) => w.toUpperCase()));
        const declaredTagHits = rawBracketTokens.filter(
          (tag) => /^I\d+$/.test(tag) || specInfo.scenarioIds.has(tag)
        );
        const hasDeclaredIdentScenario = Array.from(specInfo.scenarioIds).some((id) =>
          identWordsUpper.has(id)
        );
        const unknownScenarioLikeTags = rawBracketTokens.filter(
          (tag) =>
            !/^I\d+$/.test(tag) &&
            !specInfo.scenarioIds.has(tag) &&
            /^(?:(?:S|SC|REQ|CASE|AC|TC|FR|NFR|BR|SPEC)[-_]?\d+[A-Z0-9_-]*|P[1-9]\d*[A-Z0-9_-]*)$/.test(
              tag
            )
        );
        const hasInvariantTag =
          identWordsUpper.has('INVARIANT') ||
          /不变量/.test(tagSource) ||
          rawBracketTokens.some((tag) => /^I\d+$/.test(tag));
        const hasUnspecifiedTag = identWordsUpper.has('UNSPECIFIED');
        for (const tag of unknownScenarioLikeTags) {
          unknownTags.push(`[${tag}] in "${b.id}"`);
        }
        if (
          declaredTagHits.length === 0 &&
          !hasDeclaredIdentScenario &&
          unknownScenarioLikeTags.length === 0 &&
          !hasInvariantTag &&
          !hasUnspecifiedTag
        ) {
          untaggedCases.push(b.id);
        }
      }
    }

    // Detect trivial tautology-only probes
    const tautologies = raw.match(TAUTOLOGY_ONLY_REGEX)?.length ?? 0;
    if (assertions > 0 && tautologies >= assertions) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Probe "${rel}" contains only trivial tautology assertions (e.g. expect(true).toBe(true)). Write real adversarial assertions against production code.`
      );
    }

    if (probeReferencesProdCode(raw, projectRoot, rel)) {
      referencesProdCode = true;
    }
  }

  if (totalLines > MAX_PROBE_LINES) {
    throw new SpecRuleError(
      'PROBE_TOO_LARGE',
      `PROBE_TOO_LARGE: Probe file has ${totalLines} non-blank/non-comment code lines (hard limit <= ${MAX_PROBE_LINES}). Keep probes razor-focused.`
    );
  }
  if (totalCases > MAX_PROBE_CASES) {
    throw new SpecRuleError(
      'PROBE_TOO_LARGE',
      `PROBE_TOO_LARGE: Probe defines ${totalCases} test case(s) (hard limit <= ${MAX_PROBE_CASES}). Focus only on highest-risk failure classes.`
    );
  }
  if (totalAssertions > MAX_PROBE_ASSERTIONS) {
    throw new SpecRuleError(
      'PROBE_TOO_LARGE',
      `PROBE_TOO_LARGE: Probe contains ${totalAssertions} assertion(s) (hard limit <= ${MAX_PROBE_ASSERTIONS}).`
    );
  }
  if (totalCases < 2) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Found only ${totalCases} probe test case(s) (minimum 2 required for adversarial probe evidence).`
    );
  }
  if (totalAssertions < 2) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      `PROBE_INVALID: Found only ${totalAssertions} assertion(s) across probe files (minimum 2 real assertions required).`
    );
  }
  if (!referencesProdCode) {
    throw new SpecRuleError(
      'PROBE_INVALID',
      'PROBE_INVALID: Probe files do not appear to import any production module (src/lib/dist/app). Probes must exercise real production APIs.'
    );
  }
  if (unknownTags.length > 0) {
    throw new SpecRuleError(
      'PROBE_TAG_UNSPECIFIED',
      `PROBE_TAG_UNSPECIFIED: Probe references scenario tag(s) not declared in current spec: ${unknownTags.join(', ')}. Do NOT invent requirements outside the spec.`
    );
  }
  if (untaggedCases.length > 0) {
    const validHint = Array.from(specInfo.scenarioIds).slice(0, 6).map((s) => `[${s}]`).join(', ');
    throw new SpecRuleError(
      'PROBE_TAG_UNSPECIFIED',
      `PROBE_TAG_UNSPECIFIED: Probe case(s) must cite a declared spec scenario (${validHint}) or "Invariant" in their title: ${untaggedCases.join('; ')}.`
    );
  }

  return {
    probeHash: hash.digest('hex').slice(0, 16),
    specHash: specInfo.specHash,
    caseCount: totalCases,
    assertionCount: totalAssertions
  };
}
