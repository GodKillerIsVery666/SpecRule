import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { writeFileAtomically } from '../core/atomic-fs.js';
import { parseConfigYamlText } from '../core/config.js';
import { isSpecRuleError, SpecRuleError } from '../core/errors.js';
import { getConfigPath, getSpecRuleRoot } from '../core/paths.js';
import {
  FORBIDDEN_MODULE_SEGMENTS,
  WIN_RESERVED_DEVICE_RE,
  type MultiModuleCandidate
} from '../core/probe-runner/multimodule-advisor.js';
import { assertSafeProjectPath } from '../core/safe-path.js';

export interface MultiModuleProbeConfigState {
  state: 'complete' | 'partial' | 'empty';
  hasDir: boolean;
  hasCmd: boolean;
  missingField: 'probeTargetDir' | 'probeCommand' | null;
}

const SAFE_DIR_SEGMENT_RE = /^[A-Za-z0-9_@+][A-Za-z0-9._@+-]*$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f\u0085\u2028\u2029]/;
const UNSAFE_YAML_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Shared completeness check for manual-cmd multi-module probe settings across
 * `doctor`, `doctor --setup-probe`, and `init`.
 */
export function inspectMultiModuleProbeConfigState(ver: {
  probeTargetDir?: string;
  probeCommand?: string;
}): MultiModuleProbeConfigState {
  const hasDir = Boolean(ver.probeTargetDir?.trim());
  const hasCmd = Boolean(ver.probeCommand?.trim());
  if (hasDir && hasCmd) {
    return { state: 'complete', hasDir, hasCmd, missingField: null };
  }
  if (!hasDir && !hasCmd) {
    return { state: 'empty', hasDir, hasCmd, missingField: null };
  }
  return {
    state: 'partial',
    hasDir,
    hasCmd,
    missingField: hasDir ? 'probeCommand' : 'probeTargetDir'
  };
}

function validateCandidateForConfigWrite(
  projectRoot: string,
  candidate: MultiModuleCandidate
): { probeTargetDir: string; probeCommand: string } {
  const cleanDir = typeof candidate.probeTargetDir === 'string' ? candidate.probeTargetDir.trim() : '';
  const cleanCmd = typeof candidate.probeCommand === 'string' ? candidate.probeCommand.trim() : '';

  if (
    !cleanDir ||
    CONTROL_CHAR_RE.test(cleanDir) ||
    cleanDir.includes('\\') ||
    path.isAbsolute(cleanDir) ||
    /^[A-Za-z]:/.test(cleanDir) ||
    cleanDir.startsWith('/') ||
    cleanDir.endsWith('/')
  ) {
    throw new SpecRuleError(
      'INVALID_CONFIG',
      `INVALID_CONFIG: Refusing unsafe probeTargetDir "${cleanDir}".`
    );
  }
  const segs = cleanDir.split('/');
  for (const seg of segs) {
    if (
      !seg ||
      seg === '.' ||
      seg === '..' ||
      seg.startsWith('-') ||
      /[. ]$/.test(seg) ||
      !SAFE_DIR_SEGMENT_RE.test(seg) ||
      FORBIDDEN_MODULE_SEGMENTS.has(seg.toLowerCase()) ||
      WIN_RESERVED_DEVICE_RE.test(seg)
    ) {
      throw new SpecRuleError(
        'INVALID_CONFIG',
        `INVALID_CONFIG: Refusing invalid or reserved probeTargetDir segment "${seg}" in "${cleanDir}".`
      );
    }
  }
  assertSafeProjectPath(projectRoot, path.join(projectRoot, ...segs));

  if (!cleanCmd || CONTROL_CHAR_RE.test(cleanCmd)) {
    throw new SpecRuleError(
      'INVALID_CONFIG',
      'INVALID_CONFIG: Refusing empty or control-character probeCommand.'
    );
  }
  return { probeTargetDir: cleanDir, probeCommand: cleanCmd };
}

function getNodeAnchor(node: unknown): string | undefined {
  if (!node || typeof node !== 'object') return undefined;
  const anchor = (node as { anchor?: unknown }).anchor;
  return typeof anchor === 'string' && anchor.length > 0 ? anchor : undefined;
}

function nodeContainsAnchor(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  if (getNodeAnchor(node)) return true;
  if (YAML.isMap(node)) {
    return node.items.some(
      (pair) => nodeContainsAnchor(pair.key) || nodeContainsAnchor(pair.value)
    );
  }
  if (YAML.isSeq(node)) {
    return node.items.some((item) => nodeContainsAnchor(item));
  }
  return false;
}

function assertMapFreeOfPrototypeKeys(map: YAML.YAMLMap, label: string): void {
  for (const item of map.items) {
    if (YAML.isScalar(item.key) && typeof item.key.value === 'string') {
      if (UNSAFE_YAML_KEYS.has(item.key.value)) {
        throw new SpecRuleError(
          'INVALID_CONFIG',
          `INVALID_CONFIG: ${label} contains forbidden prototype key "${item.key.value}".`
        );
      }
    }
  }
}

function setScalarPreservingComments(
  doc: YAML.Document.Parsed,
  verMap: YAML.YAMLMap,
  key: string,
  value: string
): void {
  const existingPair = verMap.items.find(
    (item) => YAML.isScalar(item.key) && item.key.value === key
  );
  if (existingPair) {
    if (YAML.isAlias(existingPair.value) || nodeContainsAnchor(existingPair.value)) {
      throw new SpecRuleError(
        'INVALID_CONFIG',
        `INVALID_CONFIG: Refusing to overwrite aliased or anchored YAML key "verification.${key}". Edit specrule/config.yaml manually.`
      );
    }
    const nextNode = doc.createNode(value);
    if (existingPair.value && typeof existingPair.value === 'object') {
      const prevNode = existingPair.value as { comment?: string | null; commentBefore?: string | null };
      if (prevNode.comment) nextNode.comment = prevNode.comment;
      if (prevNode.commentBefore) nextNode.commentBefore = prevNode.commentBefore;
    }
    existingPair.value = nextNode;
    return;
  }
  verMap.set(key, doc.createNode(value));
}

/**
 * Safely updates `verification.probeTargetDir` and `verification.probeCommand` inside
 * `specrule/config.yaml` using a single-read snapshot + YAML AST editing (`YAML.parseDocument`)
 * + atomic write, preserving comments, BOM, CRLF, and unrelated fields while failing closed
 * on symlinks, corrupt YAML, prototype keys, or aliased/anchored `verification` nodes.
 */
export function applyMultiModuleProbeToConfigYaml(
  projectRoot: string,
  candidate: MultiModuleCandidate
): { configPath: string; probeTargetDir: string; probeCommand: string } {
  const { probeTargetDir, probeCommand } = validateCandidateForConfigWrite(projectRoot, candidate);

  const specRoot = getSpecRuleRoot(projectRoot);
  const configPath = getConfigPath(projectRoot);
  assertSafeProjectPath(projectRoot, specRoot);
  assertSafeProjectPath(projectRoot, configPath);

  let raw: string;
  try {
    const lst = fs.lstatSync(configPath);
    if (!lst.isFile()) {
      throw new SpecRuleError(
        'INVALID_CONFIG',
        'INVALID_CONFIG: specrule/config.yaml must be a regular file.'
      );
    }
    raw = fs.readFileSync(configPath, 'utf8');
  } catch (err) {
    if (isSpecRuleError(err)) throw err;
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      throw new SpecRuleError(
        'NOT_INITIALIZED',
        'NOT_INITIALIZED: specrule/config.yaml is missing — run `specrule init` first.'
      );
    }
    throw new SpecRuleError(
      'INVALID_CONFIG',
      `INVALID_CONFIG: Unable to read specrule/config.yaml: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  // Validate the exact single-read snapshot (eliminates double-read TOCTOU window)
  const loaded = parseConfigYamlText(raw);
  if (loaded.parseError) {
    throw new SpecRuleError(
      'INVALID_CONFIG',
      `INVALID_CONFIG: Invalid YAML syntax in specrule/config.yaml: ${loaded.parseError}`
    );
  }
  if (loaded.configErrors.length > 0) {
    throw new SpecRuleError(
      'INVALID_CONFIG',
      `INVALID_CONFIG: ${loaded.configErrors.join('; ')}`
    );
  }

  const hasBom = raw.startsWith('\uFEFF');
  const bodyRaw = hasBom ? raw.slice(1) : raw;
  const hadCrlf = bodyRaw.includes('\r\n');
  const doc = YAML.parseDocument(bodyRaw);
  if (doc.errors.length > 0) {
    throw new SpecRuleError(
      'INVALID_CONFIG',
      `INVALID_CONFIG: Invalid YAML document in specrule/config.yaml: ${doc.errors[0]!.message}`
    );
  }
  if (!YAML.isMap(doc.contents)) {
    throw new SpecRuleError(
      'INVALID_CONFIG',
      'INVALID_CONFIG: specrule/config.yaml root must be a YAML mapping.'
    );
  }
  assertMapFreeOfPrototypeKeys(doc.contents, 'specrule/config.yaml');

  const verPair = doc.contents.items.find(
    (item) => YAML.isScalar(item.key) && item.key.value === 'verification'
  );
  const verNode = verPair?.value;
  let verMap: YAML.YAMLMap;
  if (!verPair) {
    verMap = new YAML.YAMLMap();
    doc.set('verification', verMap);
  } else if (
    verNode === null ||
    verNode === undefined ||
    (YAML.isScalar(verNode) && verNode.value === null && !getNodeAnchor(verNode))
  ) {
    verMap = new YAML.YAMLMap();
    if (verNode && typeof verNode === 'object') {
      const oldMeta = verNode as { comment?: string | null; commentBefore?: string | null };
      if (oldMeta.comment && YAML.isScalar(verPair.key)) {
        verPair.key.comment = verPair.key.comment
          ? `${verPair.key.comment} ${oldMeta.comment}`
          : oldMeta.comment;
      }
      if (oldMeta.commentBefore) {
        verMap.commentBefore = oldMeta.commentBefore;
      }
    }
    verPair.value = verMap as unknown as typeof verPair.value;
  } else if (YAML.isMap(verNode) && !getNodeAnchor(verNode)) {
    assertMapFreeOfPrototypeKeys(verNode, 'verification');
    verMap = verNode;
  } else {
    throw new SpecRuleError(
      'INVALID_CONFIG',
      'INVALID_CONFIG: Refusing to patch specrule/config.yaml because "verification" is an alias, anchored node, or non-mapping value. Edit specrule/config.yaml manually.'
    );
  }

  setScalarPreservingComments(doc, verMap, 'probeTargetDir', probeTargetDir);
  setScalarPreservingComments(doc, verMap, 'probeCommand', probeCommand);

  let nextYaml: string;
  try {
    nextYaml = doc.toString();
  } catch (err) {
    throw new SpecRuleError(
      'INVALID_CONFIG',
      `INVALID_CONFIG: Failed to serialize updated specrule/config.yaml: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!nextYaml.endsWith('\n')) nextYaml += '\n';
  if (hadCrlf) nextYaml = nextYaml.replace(/\r?\n/g, '\r\n');

  let roundTrip: { verification?: { probeTargetDir?: unknown; probeCommand?: unknown } } | null;
  try {
    roundTrip = YAML.parse(nextYaml) as {
      verification?: { probeTargetDir?: unknown; probeCommand?: unknown };
    } | null;
  } catch (err) {
    throw new SpecRuleError(
      'INVALID_CONFIG',
      `INVALID_CONFIG: Post-edit YAML parse failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (
    !roundTrip ||
    typeof roundTrip !== 'object' ||
    roundTrip.verification?.probeTargetDir !== probeTargetDir ||
    roundTrip.verification?.probeCommand !== probeCommand
  ) {
    throw new SpecRuleError(
      'INVALID_CONFIG',
      'INVALID_CONFIG: Post-edit YAML verification failed; aborting without modifying specrule/config.yaml.'
    );
  }

  const finalPayload = hasBom ? `\uFEFF${nextYaml}` : nextYaml;
  assertSafeProjectPath(projectRoot, specRoot);
  assertSafeProjectPath(projectRoot, configPath);
  writeFileAtomically(configPath, finalPayload);
  return { configPath, probeTargetDir, probeCommand };
}
