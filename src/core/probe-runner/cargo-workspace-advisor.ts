import fs from 'node:fs';
import path from 'node:path';
import { listSafeCargoWorkspaceMembers } from '../red-receipt/cargo-workspace.js';
import type { MultiModuleCandidate, MultiModuleManualProbeAdvice } from './multimodule-advisor.js';

export interface CargoWorkspaceAdvisorHelpers {
  maxCandidates: number;
  scanSkipDirs: ReadonlySet<string>;
  readSafeRootManifest: (projectRoot: string, relFile: string) => string | null;
  sanitizeSafeRelModulePath: (projectRoot: string, rawPath: string) => string | null;
  isSafeExistingDir: (projectRoot: string, relDir: string) => boolean;
  buildYamlSnippet: (
    candidates: MultiModuleCandidate[],
    kind: 'cargo-virtual-workspace'
  ) => string;
}

export function detectCargoVirtualWorkspace(
  projectRoot: string,
  helpers: CargoWorkspaceAdvisorHelpers
): MultiModuleManualProbeAdvice | null {
  const raw = helpers.readSafeRootManifest(projectRoot, 'Cargo.toml');
  if (!raw) return null;

  let canonicalRoot: string;
  try {
    canonicalRoot = fs.realpathSync.native(path.resolve(projectRoot));
  } catch {
    return null;
  }

  const members = listSafeCargoWorkspaceMembers(projectRoot, canonicalRoot);
  // Root Cargo.toml defining `[package]` or dotted `package.name` is NOT a virtual workspace
  if (members.length === 0 || members.some((m) => m.relDir === '')) {
    return null;
  }

  const resolved: Array<{ pkgName: string; relDir: string }> = [];
  for (const m of members) {
    const safeMember = helpers.sanitizeSafeRelModulePath(projectRoot, m.relDir);
    if (!safeMember || !helpers.isSafeExistingDir(projectRoot, safeMember)) continue;
    const segs = safeMember.split('/');
    if (segs.some((seg) => helpers.scanSkipDirs.has(seg) || seg.startsWith('.'))) continue;
    resolved.push({ pkgName: m.pkgName, relDir: safeMember });
  }
  if (resolved.length === 0) return null;
  resolved.sort((a, b) => a.pkgName.localeCompare(b.pkgName));

  const candidates: MultiModuleCandidate[] = resolved
    .slice(0, helpers.maxCandidates)
    .map((m) => ({
      label: m.pkgName,
      probeTargetDir: `${m.relDir}/tests`,
      probeCommand: `cargo test -p ${m.pkgName} --tests`
    }));
  return {
    detected: true,
    kind: 'cargo-virtual-workspace',
    sourceFile: 'Cargo.toml',
    candidates,
    yamlSnippet: helpers.buildYamlSnippet(candidates, 'cargo-virtual-workspace'),
    summary: `Rust virtual [workspace] detected in Cargo.toml (${resolved.length} crate member(s); native zero-config probes work via \`// specrule-probe-dir: <member>/tests\`, or configure a default manual-cmd snippet)`
  };
}
