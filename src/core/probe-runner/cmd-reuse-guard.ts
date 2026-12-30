import path from 'node:path';
import type { SpecRuleConfig } from '../../types.js';
import { SpecRuleError } from '../errors.js';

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

function normalizeCmdForReuseCheck(raw: string): string {
  let s = raw.replace(/\s+/g, ' ').trim();
  for (let pass = 0; pass < 4; pass++) {
    const prev = s;
    s = s
      .replace(/^(?:env|cross-env)(?:\s+(?:-[uSCi]|--[a-z-]+(?:=\S+)?|[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S+)|--))*\s+/i, '')
      .replace(/^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S+)\s+/, '')
      .replace(/^(?:cmd(?:\.exe)?\s+\/[ck]|(?:powershell|pwsh)(?:\.exe)?\s+-(?:command|c)|(?:sh|bash|zsh)\s+-[lc]+)\s+/i, '')
      .trim();
    if (s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'"))) {
      s = s.slice(1, -1).replace(/\s+/g, ' ').trim();
    }
    if (s === prev) break;
  }
  return s;
}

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
  const escId = changeId ? changeId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : null;
  const probeDirRe = escId
    ? new RegExp(`(?:^|[\\s"'=/\\\\])(?:\\.[/\\\\])?specrule[/\\\\]changes[/\\\\]${escId}[/\\\\]\\.probes(?:$|[\\s"'/\\\\])`, 'i')
    : /(?:^|[\s"'=/\\])\.probes(?:$|[\s"'/\\])/i;
  const changeDirRe = escId
    ? new RegExp(`^(?:\\.[/\\\\])?specrule[/\\\\]changes[/\\\\]${escId}[/\\\\]?$`, 'i')
    : null;
  const probeDirDestRe = escId
    ? new RegExp(`^(?:\\.[/\\\\])?specrule[/\\\\]changes[/\\\\]${escId}[/\\\\]\\.probes[/\\\\]?$`, 'i')
    : /^(?:\.[/\\])?(?:.*[/\\])?\.probes[/\\]?$/i;
  const ordinaryCmds = [
    config.verification.testCommand,
    config.verification.lintCommand,
    config.verification.buildCommand
  ]
    .map((c) => (c ? normalizeCmdForReuseCheck(c) : ''))
    .filter(Boolean);
  if (ordinaryCmds.length === 0) return;

  const matchesOrdinary = (normSc: string): boolean =>
    ordinaryCmds.some(
      (ord) => normSc === ord || (normSc.startsWith(ord) && /^[\s;|&]/.test(normSc.slice(ord.length)))
    );

  let cwdState: 'root' | 'changeDir' | 'probesDir' = 'root';
  for (const sc of targetSubcommands) {
    const cdMatch = sc.match(/^(?:cd|chdir|pushd|set-location|sl)\s+(?:\/d\s+)?(?:-[a-z]+\s+)*(.+)$/i);
    if (cdMatch) {
      const dest = cdMatch[1]!.trim().replace(/^["']|["']$/g, '');
      if (probeDirDestRe.test(dest) || (cwdState === 'changeDir' && /^(?:\.[/\\])?\.probes[/\\]?$/i.test(dest))) {
        cwdState = 'probesDir';
      } else if (changeDirRe && changeDirRe.test(dest)) {
        cwdState = 'changeDir';
      } else {
        cwdState = 'root';
      }
      continue;
    }

    const normSc = normalizeCmdForReuseCheck(sc);
    if (!matchesOrdinary(normSc)) continue;
    const hasExplicitProbeDir = probeDirRe.test(sc);
    const hasRelProbeDir =
      cwdState === 'changeDir' && /(?:^|[\s"'])(?:\.[/\\])?\.probes(?:$|[\s"'/\\])/i.test(sc);
    const isPkgMgrRootScript = /^(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s+(?:test|t|run)\b/i.test(normSc);
    const hasStandaloneProbeFile =
      cwdState === 'probesDir' &&
      !isPkgMgrRootScript &&
      probeRelPaths.some((p) => {
        const base = path.basename(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(?:^|[\\s"'])(?:\\.[/\\\\])?${base}(?:$|[\\s"'])`).test(sc);
      });
    if (!hasExplicitProbeDir && !hasRelProbeDir && !hasStandaloneProbeFile) {
      throw new SpecRuleError(
        'PROBE_INVALID',
        `PROBE_INVALID: Refusing to reuse ordinary verification command ("${trimmed}") as a probe command when no probe file was mounted and the command does not target .probes/.`
      );
    }
  }
}
