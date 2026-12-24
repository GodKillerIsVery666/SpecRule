import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { VerificationConfig } from '../types.js';
import { tokenizeCommandLine, unwrapStrictQuotedValue } from './red-receipt/test-discovery.js';

export interface InitVerificationFilterResult {
  verification: {
    testCommand: string;
    lintCommand: string;
    buildCommand: string;
  };
  notices: string[];
}

export interface MissingVerificationBinary {
  label: 'test' | 'lint' | 'build';
  command: string;
  binary: string;
  hint?: string;
}

export interface VerificationBinariesReport {
  ok: boolean;
  missing: MissingVerificationBinary[];
}

const SHELL_BUILTINS = new Set(['echo', 'true', 'false', 'exit', 'cd', 'test', 'set', 'export']);

function isExecutableFileOnPath(exeName: string): boolean {
  const pathEnv = process.env.PATH ?? process.env.Path ?? '';
  if (!pathEnv) return false;
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const hasExt = Boolean(path.extname(exeName));
  const exts =
    process.platform === 'win32'
      ? hasExt
        ? ['']
        : (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM')
            .split(';')
            .map((e) => e.trim())
            .filter(Boolean)
      : [''];
  for (const dir of dirs) {
    if (!path.isAbsolute(dir)) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, `${exeName}${ext}`);
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        if (process.platform !== 'win32') {
          fs.accessSync(candidate, fs.constants.X_OK);
        }
        return true;
      } catch {
        // Continue searching PATH
      }
    }
  }
  return false;
}

/**
 * Strictly read-only, shell-free availability check for a local CLI binary (and fixed
 * read-only subcommand probe for `cargo clippy`).
 */
export function probeLocalBinaryAvailable(
  binary: string,
  subcommand?: string,
  projectRoot?: string
): boolean {
  const clean = binary.trim();
  if (!clean) return false;
  if (SHELL_BUILTINS.has(clean.toLowerCase())) return true;

  if (clean.includes('/') || clean.includes('\\') || clean.includes(':')) {
    const resolved = projectRoot && !path.isAbsolute(clean) ? path.resolve(projectRoot, clean) : path.resolve(clean);
    try {
      return fs.statSync(resolved).isFile();
    } catch {
      return false;
    }
  }

  if (!isExecutableFileOnPath(clean)) {
    return false;
  }

  const bareLower = clean.toLowerCase().replace(/\.exe$/, '');
  if (bareLower === 'cargo' && subcommand?.toLowerCase() === 'clippy') {
    try {
      const res = spawnSync('cargo', ['clippy', '--version'], {
        encoding: 'utf8',
        stdio: 'ignore',
        shell: false,
        timeout: 3000,
        windowsHide: true
      });
      return res.status === 0;
    } catch {
      return false;
    }
  }

  return true;
}

/**
 * Read-only local `.venv` pytest detector. Never writes local paths into shared `config.yaml`;
 * returns a displayable relative path hint only.
 */
export function detectLocalVenvPytestHint(projectRoot: string): string | null {
  const candidates =
    process.platform === 'win32'
      ? ['.venv/Scripts/pytest.exe', 'venv/Scripts/pytest.exe', '.venv/Scripts/pytest']
      : ['.venv/bin/pytest', 'venv/bin/pytest'];
  for (const rel of candidates) {
    const abs = path.join(projectRoot, ...rel.split('/'));
    try {
      const lst = fs.lstatSync(abs);
      if (!lst.isSymbolicLink() && lst.isFile()) {
        return rel;
      }
    } catch {
      // Continue
    }
  }
  return null;
}

/**
 * Filters auto-detected verification commands during `specrule init` so missing optional linters
 * (`ruff check .`, `cargo clippy --all-targets`) are omitted with a clear notice rather than
 * causing immediate first-verify crashes. Never writes machine-local `.venv` paths into shared config.
 */
export function filterDetectedInitVerification(
  projectRoot: string,
  detected: Partial<Pick<VerificationConfig, 'testCommand' | 'lintCommand' | 'buildCommand'>>,
  options?: { probeBinary?: (binary: string, subcommand?: string) => boolean }
): InitVerificationFilterResult {
  const probe =
    options?.probeBinary ??
    ((binary: string, subcommand?: string) => probeLocalBinaryAvailable(binary, subcommand, projectRoot));

  const next = {
    testCommand: detected.testCommand ?? '',
    lintCommand: detected.lintCommand ?? '',
    buildCommand: detected.buildCommand ?? ''
  };
  const notices: string[] = [];

  if (next.lintCommand === 'ruff check .' && !probe('ruff')) {
    next.lintCommand = '';
    notices.push(
      'Skipped auto-setting lintCommand="ruff check ." because `ruff` is not installed on PATH (install ruff or set verification.lintCommand manually).'
    );
  }
  if (next.lintCommand === 'cargo clippy --all-targets' && !probe('cargo', 'clippy')) {
    next.lintCommand = '';
    notices.push(
      'Skipped auto-setting lintCommand="cargo clippy --all-targets" because `cargo-clippy` is not installed (run `rustup component add clippy` to enable).'
    );
  }

  if (next.testCommand === 'pytest' && !probe('pytest')) {
    const venvHint = detectLocalVenvPytestHint(projectRoot);
    if (venvHint) {
      notices.push(
        `Global \`pytest\` was not found on PATH, but local virtualenv test runner "${venvHint}" exists — activate your venv before running \`specrule verify\` (shared config.yaml stays portable as "pytest").`
      );
    } else {
      notices.push(
        '`pytest` was not found on PATH — activate your Python virtualenv or install pytest before running `specrule verify`.'
      );
    }
  }

  return { verification: next, notices };
}

function extractLeadingInvocation(rawCommand: string): { binary: string; subcommand?: string } | null {
  const trimmed = rawCommand.trim();
  if (!trimmed) return null;
  const rawTokens = tokenizeCommandLine(trimmed);
  if (rawTokens.length === 0 || rawTokens.some((t) => t.unclosedQuote)) return null;
  const tokens: string[] = [];
  for (const tok of rawTokens) {
    if (tok.raw === '&&' || tok.raw === '||' || tok.raw === ';') break;
    const val = unwrapStrictQuotedValue(tok.raw);
    if (!val) return null;
    tokens.push(val);
  }
  // Skip leading POSIX KEY=VAL env prefixes
  let idx = 0;
  while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx]!)) {
    idx++;
  }
  const binary = tokens[idx];
  if (!binary) return null;
  const subcommand = tokens[idx + 1];
  return { binary, subcommand };
}

/**
 * Inspects configured `verification.{test,lint,build}Command` executables via strictly read-only
 * probes so `specrule doctor` warns instead of reporting false-green health on missing binaries.
 */
export function inspectConfiguredVerificationBinaries(
  projectRoot: string,
  verification: VerificationConfig,
  options?: { probeBinary?: (binary: string, subcommand?: string) => boolean }
): VerificationBinariesReport {
  const probe =
    options?.probeBinary ??
    ((binary: string, subcommand?: string) => probeLocalBinaryAvailable(binary, subcommand, projectRoot));

  const missing: MissingVerificationBinary[] = [];
  const entries: Array<{ label: 'test' | 'lint' | 'build'; command: string | undefined }> = [
    { label: 'test', command: verification.testCommand },
    { label: 'lint', command: verification.lintCommand },
    { label: 'build', command: verification.buildCommand }
  ];

  for (const entry of entries) {
    const cmd = entry.command?.trim() ?? '';
    if (!cmd) continue;
    const inv = extractLeadingInvocation(cmd);
    if (!inv) continue;
    const isCargoClippy =
      inv.binary.toLowerCase().replace(/\.exe$/, '') === 'cargo' &&
      inv.subcommand?.toLowerCase() === 'clippy';
    const available = isCargoClippy
      ? probe('cargo', 'clippy')
      : probe(inv.binary);
    if (!available) {
      let hint: string | undefined;
      if (inv.binary.toLowerCase() === 'pytest') {
        const venv = detectLocalVenvPytestHint(projectRoot);
        if (venv) hint = `activate venv (${venv})`;
      } else if (isCargoClippy) {
        hint = 'run `rustup component add clippy` or clear lintCommand';
      }
      missing.push({
        label: entry.label,
        command: cmd,
        binary: isCargoClippy ? 'cargo clippy' : inv.binary,
        ...(hint ? { hint } : {})
      });
    }
  }

  return {
    ok: missing.length === 0,
    missing
  };
}
