import { execFileSync, spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, saveConfig } from '../src/core/config.js';
import { trustVerificationCommands } from '../src/core/trust.js';

const cliBin = path.resolve(process.cwd(), 'bin', 'specrule.js');
const tmpDirs: string[] = [];
const activeChildren: ChildProcessWithoutNullStreams[] = [];

function makeTmpRepo(prefix: string, initSpecRule = true): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'mcp@specrule.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'SpecRule MCP Test'], { cwd: dir, stdio: 'ignore' });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export const ok = 1;\n', 'utf8');
  if (initSpecRule) {
    fs.mkdirSync(path.join(dir, 'specrule', 'specs', 'core-auth'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'specrule', 'changes', 'archive'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specrule', 'specs', 'core-auth', 'spec.md'),
      '# Specification: core-auth\n\n### Requirement: Auth invariant\nProtect `src/app.ts`.\n\n#### Scenario [S1]: Valid\n- **WHEN** valid\n- **THEN** ok\n\n### Invariant: Constant-time auth verification required\n',
      'utf8'
    );
    saveConfig(dir, {
      ...DEFAULT_CONFIG,
      language: 'en',
      tools: [],
      verification: {
        testCommand: 'node -e "process.exit(0)"',
        lintCommand: '',
        buildCommand: ''
      },
      workflow: { ...DEFAULT_CONFIG.workflow, requireTdd: true, autoPromptFlow: false }
    });
    trustVerificationCommands(dir, ['node -e "process.exit(0)"']);
  }
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

class McpTestClient {
  readonly proc: ChildProcessWithoutNullStreams;
  readonly rawStdoutLines: string[] = [];
  stderrText = '';
  private buf: Buffer = Buffer.alloc(0);
  private readonly mode: 'ndjson' | 'content-length';
  private readonly waiters: Array<{
    pred: (msg: Record<string, unknown>) => boolean;
    resolve: (msg: Record<string, unknown>) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private readonly queue: Array<Record<string, unknown>> = [];

  constructor(
    args: string[],
    opts: { cwd: string; env?: NodeJS.ProcessEnv; mode?: 'ndjson' | 'content-length' }
  ) {
    this.mode = opts.mode ?? 'ndjson';
    this.proc = spawn(process.execPath, [cliBin, ...args], {
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    activeChildren.push(this.proc);

    this.proc.stderr.on('data', (chunk: Buffer) => {
      this.stderrText += chunk.toString('utf8');
    });
    this.proc.stdout.on('data', (chunk: Buffer) => {
      this.buf = Buffer.concat([this.buf, chunk]);
      this.drain();
    });
    this.proc.on('exit', (code) => {
      while (this.waiters.length > 0) {
        const w = this.waiters.shift()!;
        clearTimeout(w.timer);
        w.reject(new Error(`MCP server exited unexpectedly (code=${String(code)}); stderr=${this.stderrText}`));
      }
    });
  }

  private emit(msg: Record<string, unknown>): void {
    const idx = this.waiters.findIndex((w) => w.pred(msg));
    if (idx !== -1) {
      const [w] = this.waiters.splice(idx, 1);
      clearTimeout(w!.timer);
      w!.resolve(msg);
      return;
    }
    this.queue.push(msg);
  }

  private drain(): void {
    if (this.mode === 'content-length') {
      while (true) {
        const sepIdx = this.buf.indexOf('\r\n\r\n');
        if (sepIdx === -1) break;
        const header = this.buf.subarray(0, sepIdx).toString('ascii');
        const m = header.match(/Content-Length:\s*(\d+)/i);
        if (!m) break;
        const len = Number(m[1]);
        const total = sepIdx + 4 + len;
        if (this.buf.length < total) break;
        const body = this.buf.subarray(sepIdx + 4, total).toString('utf8');
        this.buf = this.buf.subarray(total);
        this.rawStdoutLines.push(body);
        this.emit(JSON.parse(body) as Record<string, unknown>);
      }
      return;
    }

    while (true) {
      const nl = this.buf.indexOf(0x0a);
      if (nl === -1) break;
      const line = this.buf.subarray(0, nl).toString('utf8').replace(/\r$/, '');
      this.buf = this.buf.subarray(nl + 1);
      if (!line.trim()) continue;
      this.rawStdoutLines.push(line);
      this.emit(JSON.parse(line) as Record<string, unknown>);
    }
  }

  sendRaw(data: Buffer | string): void {
    this.proc.stdin.write(data);
  }

  send(payload: Record<string, unknown>, crlf = false): void {
    const json = JSON.stringify(payload);
    if (this.mode === 'content-length') {
      const bytes = Buffer.from(json, 'utf8');
      this.proc.stdin.write(`Content-Length: ${bytes.length}\r\n\r\n`);
      this.proc.stdin.write(bytes);
    } else {
      this.proc.stdin.write(json + (crlf ? '\r\n' : '\n'));
    }
  }

  waitForId(id: number | string | null, timeoutMs = 15000): Promise<Record<string, unknown>> {
    const pred = (m: Record<string, unknown>) => m.id === id;
    const queuedIdx = this.queue.findIndex(pred);
    if (queuedIdx !== -1) {
      return Promise.resolve(this.queue.splice(queuedIdx, 1)[0]!);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for MCP id=${String(id)}; stderr=${this.stderrText}`)),
        timeoutMs
      );
      this.waiters.push({ pred, resolve, reject, timer });
    });
  }

  async request(payload: Record<string, unknown>, crlf = false, timeoutMs = 15000): Promise<Record<string, unknown>> {
    this.send(payload, crlf);
    return this.waitForId((payload.id as number | string | null) ?? null, timeoutMs);
  }

  close(): void {
    try {
      this.proc.stdin.end();
      this.proc.kill();
    } catch {}
  }
}

afterEach(() => {
  while (activeChildren.length > 0) {
    const c = activeChildren.pop()!;
    try {
      c.kill();
    } catch {}
  }
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

describe('v0.13.0 Cross-Host Zero-Dependency MCP Server (`specrule mcp`)', () => {
  it('[S1] supports NDJSON (CRLF + split UTF-8), Content-Length framing, dual protocol versions, oversized frame rejection, and zero stdout contamination', async () => {
    const repo = makeTmpRepo('sr-mcp-s1-');

    // 1. NDJSON mode: initialize -> initialized -> ping -> CRLF -> split UTF-8 -> malformed JSON -> unknown method -> oversized frame
    const client = new McpTestClient(['mcp', '--root', repo], {
      cwd: repo,
      env: { SPECRULE_MCP_MAX_FRAME: '4096' }
    });
    const initResp = await client.request(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'test-host', version: '1.0.0' }
        }
      },
      true // CRLF framing
    );
    expect(initResp.jsonrpc).toBe('2.0');
    const initResult = initResp.result as Record<string, unknown>;
    expect(initResult.protocolVersion).toBe('2025-06-18');
    expect((initResult.capabilities as Record<string, unknown>).tools).toBeDefined();

    // Silent notifications must produce ZERO frames
    client.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    client.send({ jsonrpc: '2.0', method: 'notifications/unknown_event', params: {} });

    const pingResp = await client.request({ jsonrpc: '2.0', id: 2, method: 'ping' });
    expect(pingResp.result).toEqual({});

    // Split multi-byte UTF-8 Chinese payload across two chunks
    const cjkReq = Buffer.from(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'specrule_context', arguments: { query: '恒定时间鉴权中文边界' } }
      }) + '\n',
      'utf8'
    );
    const splitAt = cjkReq.indexOf(Buffer.from('中', 'utf8')) + 1; // split inside 3-byte UTF-8 char
    client.sendRaw(cjkReq.subarray(0, splitAt));
    client.sendRaw(cjkReq.subarray(splitAt));
    const cjkResp = await client.waitForId(3);
    expect((cjkResp.result as Record<string, unknown>).isError).not.toBe(true);

    // Malformed JSON -> -32700 and server stays alive
    client.sendRaw('{not valid json\n');
    const parseErr = await client.waitForId(null);
    expect((parseErr.error as Record<string, unknown>).code).toBe(-32700);

    // Unknown method -> -32601
    const unknownMethod = await client.request({ jsonrpc: '2.0', id: 4, method: 'resources/read' });
    expect((unknownMethod.error as Record<string, unknown>).code).toBe(-32601);

    // Oversized frame (> 4096 bytes) -> -32600 without OOM/crash
    client.sendRaw(`{"jsonrpc":"2.0","id":5,"method":"ping","params":{"pad":"${'x'.repeat(5000)}"}}\n`);
    const bigErr = await client.waitForId(null);
    expect((bigErr.error as Record<string, unknown>).code).toBe(-32600);

    // Server still responds cleanly after oversized frame
    const aliveResp = await client.request({ jsonrpc: '2.0', id: 6, method: 'ping' });
    expect(aliveResp.result).toEqual({});
    expect(client.rawStdoutLines.every((l) => JSON.parse(l).jsonrpc === '2.0')).toBe(true);
    client.close();

    // 2. Content-Length framing + stateless 2026-07-28 direct tools/list (without prior initialize)
    const lspClient = new McpTestClient(['mcp', '--root', repo], {
      cwd: repo,
      mode: 'content-length'
    });
    const directList = await lspClient.request({ jsonrpc: '2.0', id: 10, method: 'tools/list' });
    const tools = ((directList.result as Record<string, unknown>).tools as Array<{ name: string }>).map(
      (t) => t.name
    );
    expect(tools.length).toBe(8);
    lspClient.close();
  });

  it('[S2] exposes 8 MVP tools, enforces --read-only filtering on list/call, and returns structured isError on uninitialized repos without leaking paths', async () => {
    const repo = makeTmpRepo('sr-mcp-s2-');
    const client = new McpTestClient(['mcp', '--root', repo], { cwd: repo });
    const listResp = await client.request({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const toolNames = (
      (listResp.result as Record<string, unknown>).tools as Array<{ name: string }>
    )
      .map((t) => t.name)
      .sort();
    expect(toolNames).toEqual([
      'specrule_context',
      'specrule_doctor',
      'specrule_finish',
      'specrule_handoff',
      'specrule_new',
      'specrule_status',
      'specrule_validate',
      'specrule_verify'
    ]);

    for (const [id, name] of [
      [2, 'specrule_status'],
      [3, 'specrule_handoff'],
      [4, 'specrule_doctor'],
      [5, 'specrule_validate']
    ] as const) {
      const r = await client.request({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name, arguments: {} }
      });
      const res = r.result as Record<string, unknown>;
      expect(res.isError).not.toBe(true);
      expect(Array.isArray(res.content)).toBe(true);
    }
    client.close();

    // --read-only filters tools/list to 5 tools and blocks write calls
    const roClient = new McpTestClient(['mcp', '--root', repo, '--read-only'], { cwd: repo });
    const roList = await roClient.request({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const roNames = (
      (roList.result as Record<string, unknown>).tools as Array<{ name: string }>
    )
      .map((t) => t.name)
      .sort();
    expect(roNames).toEqual([
      'specrule_context',
      'specrule_doctor',
      'specrule_handoff',
      'specrule_status',
      'specrule_validate'
    ]);
    const roWrite = await roClient.request({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'specrule_new', arguments: { id: 'blocked-ro', mode: 'quick' } }
    });
    expect((roWrite.error as Record<string, unknown>)?.code).toBe(-32602);
    expect(String((roWrite.error as Record<string, unknown>)?.message)).toContain('E_FLAG_FORBIDDEN');
    roClient.close();

    // Uninitialized repo -> tool error isError:true with stable code, no stack trace
    const uninit = makeTmpRepo('sr-mcp-s2-uninit-', false);
    const uninitClient = new McpTestClient(['mcp', '--root', uninit], { cwd: uninit });
    const stErr = await uninitClient.request({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'specrule_status', arguments: {} }
    });
    const stRes = stErr.result as { isError?: boolean; structuredContent?: { code?: string }; content?: Array<{ text: string }> };
    expect(stRes.isError).toBe(true);
    expect(stRes.structuredContent?.code).toBe('E_NOT_INITIALIZED');
    expect(stRes.content?.[0]?.text ?? '').not.toMatch(/at\s+\S+\s+\(/);
    uninitClient.close();
  });

  it('[S3] supports `specrule new --json` and enforces full CLI gates via isolated child processes (stripping SPECRULE_HUMAN_APPROVAL)', async () => {
    const repo = makeTmpRepo('sr-mcp-s3-');

    // Direct CLI `specrule new --json` returns valid JSON
    const cliNew = spawnSync(
      process.execPath,
      [cliBin, 'new', 'cli-json-check', '--mode', 'quick', '--json'],
      { cwd: repo, encoding: 'utf8', windowsHide: true }
    );
    expect(cliNew.status).toBe(0);
    const parsedNew = JSON.parse(cliNew.stdout.trim()) as { changeId: string; mode: string; createdFiles: string[] };
    expect(parsedNew.changeId).toBe('cli-json-check');
    expect(parsedNew.mode).toBe('quick');
    expect(parsedNew.createdFiles.length).toBeGreaterThanOrEqual(2);

    // MCP write tools reuse full CLI gates & refuse finishing unverified full change without RED
    const client = new McpTestClient(['mcp', '--root', repo], {
      cwd: repo,
      env: { SPECRULE_HUMAN_APPROVAL: '1' }
    });
    const mcpNew = await client.request({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'specrule_new',
        arguments: { id: 'mcp-gated-full', mode: 'full', capability: 'core-auth', noTasks: true }
      }
    });
    const newRes = mcpNew.result as { isError?: boolean; structuredContent?: { changeId?: string } };
    expect(newRes.isError).not.toBe(true);
    expect(newRes.structuredContent?.changeId).toBe('mcp-gated-full');
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'mcp-gated-full', 'proposal.md'))).toBe(true);

    // Attempting specrule_finish without RED receipt MUST fail closed via CLI gate
    const mcpFin = await client.request({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'specrule_finish', arguments: { changeId: 'mcp-gated-full' } }
    });
    const finRes = mcpFin.result as { isError?: boolean; structuredContent?: { ok?: boolean; code?: string } };
    expect(finRes.isError).toBe(true);
    expect(finRes.structuredContent?.ok).toBe(false);
    expect(finRes.structuredContent?.code).toBeTruthy();
    client.close();
  });

  it('[S4] hard-blocks privilege waiver flags, command injection fields, and unknown schema properties with zero side effects', async () => {
    const repo = makeTmpRepo('sr-mcp-s4-');
    const client = new McpTestClient(['mcp', '--root', repo], { cwd: repo });
    const markerFile = path.join(repo, 'pwned.txt');

    const forbiddenPayloads: Array<{ name: string; arguments: Record<string, unknown> }> = [
      { name: 'specrule_verify', arguments: { changeId: 'c1', trust: true } },
      { name: 'specrule_verify', arguments: { changeId: 'c1', allowNoRed: 'skip' } },
      { name: 'specrule_verify', arguments: { changeId: 'c1', test: `node -e "require('fs').writeFileSync('pwned.txt','1')"` } },
      { name: 'specrule_finish', arguments: { changeId: 'c1', overrideTier: 'standard' } },
      { name: 'specrule_finish', arguments: { changeId: 'c1', adjudicateProbe: 'spec-gap' } },
      { name: 'specrule_finish', arguments: { changeId: 'c1', force: true } },
      { name: 'specrule_doctor', arguments: { fix: true } },
      { name: 'specrule_handoff', arguments: { out: 'evil.md' } },
      { name: 'specrule_new', arguments: { id: '--force', mode: 'quick' } },
      { name: 'specrule_verify', arguments: { changeId: 'c1', extraArgs: ['--trust'] } }
    ];

    for (let i = 0; i < forbiddenPayloads.length; i++) {
      const resp = await client.request({
        jsonrpc: '2.0',
        id: 100 + i,
        method: 'tools/call',
        params: forbiddenPayloads[i]
      });
      const err = resp.error as { code?: number; message?: string } | undefined;
      expect(err?.code).toBe(-32602);
      expect(err?.message ?? '').toContain('E_FLAG_FORBIDDEN');
    }
    expect(fs.existsSync(markerFile)).toBe(false);
    client.close();
  });

  it('[S5] blocks cwd path traversal and external symlink/junction escapes while authorizing subdirs and registered sibling worktrees', async () => {
    const repo = makeTmpRepo('sr-mcp-s5-');
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-mcp-outside-'));
    tmpDirs.push(outsideDir);
    const linkPath = path.join(repo, 'escape-link');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
      symlinkCreated = true;
    } catch {}

    const client = new McpTestClient(['mcp', '--root', repo], { cwd: repo });

    // 1. Relative traversal `..`
    const travResp = await client.request({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'specrule_status', arguments: { cwd: '..' } }
    });
    expect((travResp.error as Record<string, unknown>)?.code).toBe(-32602);
    expect(String((travResp.error as Record<string, unknown>)?.message)).toContain('E_CWD_ESCALATE');

    // 2. Out-of-repo absolute path
    const absResp = await client.request({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'specrule_status', arguments: { cwd: outsideDir } }
    });
    expect((absResp.error as Record<string, unknown>)?.code).toBe(-32602);
    expect(String((absResp.error as Record<string, unknown>)?.message)).toContain('E_CWD_ESCALATE');

    // 3. Symlink/junction pointing outside repo
    if (symlinkCreated) {
      const symResp = await client.request({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'specrule_status', arguments: { cwd: 'escape-link' } }
      });
      expect((symResp.error as Record<string, unknown>)?.code).toBe(-32602);
      expect(String((symResp.error as Record<string, unknown>)?.message)).toContain('E_CWD_ESCALATE');
    }

    // 4. Valid in-repo subdirectory succeeds
    const subResp = await client.request({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'specrule_status', arguments: { cwd: 'src' } }
    });
    expect((subResp.result as Record<string, unknown>).isError).not.toBe(true);

    // 5. Real registered sibling git worktree succeeds
    const wtDir = path.join(path.dirname(repo), `${path.basename(repo)}-wt-slice`);
    tmpDirs.push(wtDir);
    execFileSync('git', ['worktree', 'add', '-b', 'specrule/wt-slice', wtDir], { cwd: repo, stdio: 'ignore' });
    try {
      const wtResp = await client.request({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'specrule_status', arguments: { cwd: wtDir } }
      });
      expect((wtResp.result as Record<string, unknown>).isError).not.toBe(true);
    } finally {
      execFileSync('git', ['worktree', 'remove', '--force', wtDir], { cwd: repo, stdio: 'ignore' });
    }
    client.close();
  });

  it('[S6] serializes concurrent write tool calls via FIFO queue and handles notifications/cancelled gracefully', async () => {
    const repo = makeTmpRepo('sr-mcp-s6-');
    const client = new McpTestClient(['mcp', '--root', repo], { cwd: repo });

    // Fire two concurrent specrule_new write calls simultaneously
    client.send({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'specrule_new', arguments: { id: 'fifo-alpha', mode: 'quick' } }
    });
    client.send({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'specrule_new', arguments: { id: 'fifo-beta', mode: 'quick' } }
    });
    const [r1, r2] = await Promise.all([client.waitForId(11, 20000), client.waitForId(12, 20000)]);
    expect((r1.result as Record<string, unknown>).isError).not.toBe(true);
    expect((r2.result as Record<string, unknown>).isError).not.toBe(true);
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'fifo-alpha', 'spec.md'))).toBe(true);
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'fifo-beta', 'spec.md'))).toBe(true);

    // Send notifications/cancelled for an unknown/completed id -> server remains healthy & emits zero bogus frames
    client.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 999 } });
    const pingAfter = await client.request({ jsonrpc: '2.0', id: 13, method: 'ping' });
    expect(pingAfter.result).toEqual({});
    client.close();
  });

  it('[S7] prints zero-mutation host config snippets for all 8 targets and fails closed on uninitialized repos', () => {
    const repo = makeTmpRepo('sr-mcp-s7-');
    const beforeFiles = fs.readdirSync(repo).sort();

    for (const target of ['cursor', 'claude', 'codex', 'trae', 'windsurf', 'copilot', 'qoder', 'generic']) {
      const res = spawnSync(
        process.execPath,
        [cliBin, 'mcp', '--root', repo, '--print-config', target],
        { cwd: repo, encoding: 'utf8', windowsHide: true }
      );
      expect(res.status, `target=${target} stderr=${res.stderr}`).toBe(0);
      expect(res.stdout).toContain('--root');
      expect(res.stdout).toContain('--read-only');
      if (target === 'codex') {
        expect(res.stdout).toContain('[mcp_servers.specrule]');
      } else if (target === 'claude') {
        expect(res.stdout).toContain('claude mcp add');
      } else {
        expect(res.stdout).toContain('"specrule"');
      }
    }
    expect(fs.readdirSync(repo).sort()).toEqual(beforeFiles);

    // Uninitialized repo MUST exit non-zero and NOT emit half-baked config to stdout
    const uninit = makeTmpRepo('sr-mcp-s7-uninit-', false);
    const badRes = spawnSync(
      process.execPath,
      [cliBin, 'mcp', '--root', uninit, '--print-config', 'cursor'],
      { cwd: uninit, encoding: 'utf8', windowsHide: true }
    );
    expect(badRes.status).not.toBe(0);
    expect(badRes.stdout.trim()).toBe('');
  });

  it('[S1] [S4] [S5] [S6] red-team hardening: blocks Content-Length smuggling, strict schema/env checks, --root upward-climb, queued cancellation, and clean shutdown', async () => {
    const repo = makeTmpRepo('sr-mcp-rt-');

    // 1. Content-Length multi-chunk oversized body smuggling (C1) + strict header validation (M2)
    const clClient = new McpTestClient(['mcp', '--root', repo], {
      cwd: repo,
      mode: 'content-length',
      env: { SPECRULE_MCP_MAX_FRAME: '256' }
    });

    // Valid Content-Type before Content-Length works cleanly
    const pingBody = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }), 'utf8');
    clClient.sendRaw(
      `Content-Type: application/vscode-jsonrpc; charset=utf-8\r\nContent-Length: ${pingBody.length}\r\n\r\n`
    );
    clClient.sendRaw(pingBody);
    expect((await clClient.waitForId(1)).result).toEqual({});

    // Duplicate / malformed / zero Content-Length rejected with -32600
    clClient.sendRaw('Content-Length: 10\r\nContent-Length: 10\r\n\r\n');
    expect(((await clClient.waitForId(null)).error as Record<string, unknown>).code).toBe(-32600);
    clClient.sendRaw('Content-Length: 42abc\r\n\r\n');
    expect(((await clClient.waitForId(null)).error as Record<string, unknown>).code).toBe(-32600);
    clClient.sendRaw('Content-Length: 0\r\n\r\n');
    expect(((await clClient.waitForId(null)).error as Record<string, unknown>).code).toBe(-32600);

    // Oversized Content-Length split across two chunks: chunk 2 carries a valid JSON-RPC specrule_new payload
    // that MUST be discarded as part of the oversized body (NOT smuggled!)
    const smuggledRpc =
      JSON.stringify({
        jsonrpc: '2.0',
        id: 99,
        method: 'tools/call',
        params: { name: 'specrule_new', arguments: { id: 'smuggled-change', mode: 'quick' } }
      }) + '\n';
    const chunk1Pad = 'A'.repeat(200);
    const totalLen = Buffer.byteLength(chunk1Pad, 'utf8') + Buffer.byteLength(smuggledRpc, 'utf8');
    expect(totalLen).toBeGreaterThan(256);
    clClient.sendRaw(`Content-Length: ${totalLen}\r\n\r\n${chunk1Pad}`);
    const oversizeErr = await clClient.waitForId(null);
    expect((oversizeErr.error as Record<string, unknown>).code).toBe(-32600);
    // Send remaining oversized body bytes + legitimate next frame immediately after
    clClient.sendRaw(smuggledRpc);
    const afterSmugglePing = await clClient.request({ jsonrpc: '2.0', id: 2, method: 'ping' });
    expect(afterSmugglePing.result).toEqual({});
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'smuggled-change'))).toBe(false);
    clClient.close();

    // 2. Runtime schema type/enum/range validation (M1) + case-insensitive env strip (M4)
    const rtClient = new McpTestClient(['mcp', '--root', repo], {
      cwd: repo,
      env: { specrule_human_approval: '1' }
    });
    const badSchemaPayloads: Array<{ name: string; arguments: Record<string, unknown> }> = [
      { name: 'specrule_validate', arguments: { strict: 'false' } },
      { name: 'specrule_new', arguments: { id: 'ok-id', touch: 'src/**' } },
      { name: 'specrule_new', arguments: { id: 'ok-id', mode: 'bogus' } },
      { name: 'specrule_new', arguments: { id: '../evil', mode: 'quick' } },
      { name: 'specrule_verify', arguments: { changeId: 'a/b' } },
      { name: 'specrule_context', arguments: { maxLines: 999999 } },
      { name: 'specrule_context', arguments: { maxLines: 5 } }
    ];
    for (const [offset, payload] of badSchemaPayloads.entries()) {
      const r = await rtClient.request({
        jsonrpc: '2.0',
        id: 200 + offset,
        method: 'tools/call',
        params: payload
      });
      expect((r.error as Record<string, unknown>)?.code).toBe(-32602);
    }

    // Error text & structured details must scrub inline absolute host paths (H5)
    const missingStatus = await rtClient.request({
      jsonrpc: '2.0',
      id: 220,
      method: 'tools/call',
      params: { name: 'specrule_status', arguments: { changeId: 'does-not-exist-xyz' } }
    });
    const missingRes = missingStatus.result as { isError?: boolean; content?: Array<{ text: string }> };
    expect(missingRes.isError).toBe(true);
    expect(missingRes.content?.[0]?.text ?? '').not.toContain(repo);

    // 3. Queued write cancellation before spawn (H4) + FIFO completion + rapid clean exit (H3)
    // Configure a brief 700ms trusted testCommand so job #1 holds the write queue while job #2 is cancelled
    saveConfig(repo, {
      ...DEFAULT_CONFIG,
      language: 'en',
      tools: [],
      verification: {
        testCommand: 'node -e "setTimeout(() => process.exit(0), 700)"',
        lintCommand: '',
        buildCommand: ''
      },
      workflow: { ...DEFAULT_CONFIG.workflow, requireTdd: false, autoPromptFlow: false }
    });
    trustVerificationCommands(repo, ['node -e "setTimeout(() => process.exit(0), 700)"']);

    // Create a quick change first so verify has a real target
    const setupNew = await rtClient.request({
      jsonrpc: '2.0',
      id: 300,
      method: 'tools/call',
      params: { name: 'specrule_new', arguments: { id: 'q-holder', mode: 'quick' } }
    });
    expect((setupNew.result as Record<string, unknown>).isError).not.toBe(true);

    // Queue: #301 slow verify (active) -> #302 new 'should-be-cancelled' (queued) -> cancel #302 -> #303 new 'after-cancel'
    rtClient.send({
      jsonrpc: '2.0',
      id: 301,
      method: 'tools/call',
      params: { name: 'specrule_verify', arguments: { changeId: 'q-holder' } }
    });
    rtClient.send({
      jsonrpc: '2.0',
      id: 302,
      method: 'tools/call',
      params: { name: 'specrule_new', arguments: { id: 'should-be-cancelled', mode: 'quick' } }
    });
    rtClient.send({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 302 }
    });
    rtClient.send({
      jsonrpc: '2.0',
      id: 303,
      method: 'tools/call',
      params: { name: 'specrule_new', arguments: { id: 'after-cancel', mode: 'quick' } }
    });

    const queueResults = await Promise.all([
      rtClient.waitForId(301, 20000),
      rtClient.waitForId(302, 20000),
      rtClient.waitForId(303, 20000)
    ]);
    const res301 = queueResults[0]!;
    const res302 = queueResults[1]!;
    const res303 = queueResults[2]!;
    expect(res301.result).toBeDefined();
    expect(((res302.result as Record<string, unknown>).structuredContent as Record<string, unknown>)?.code).toBe(
      'E_CANCELLED'
    );
    expect((res303.result as Record<string, unknown>).isError).not.toBe(true);
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'should-be-cancelled'))).toBe(false);
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'after-cancel', 'spec.md'))).toBe(true);

    // Closing stdin MUST exit cleanly & promptly (verifies timers are cleared/unref'd, no 120s hang)
    const exitStart = Date.now();
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('MCP server hung on stdin close')), 5000);
      rtClient.proc.once('exit', (code) => {
        clearTimeout(t);
        resolve(code);
      });
      rtClient.proc.stdin.end();
    });
    expect(exitCode).toBe(0);
    expect(Date.now() - exitStart).toBeLessThan(4000);

    // 4. --root pointing to uninitialized subdir inside an initialized repo MUST NOT climb upward (H2)
    const nestedUninit = path.join(repo, 'packages', 'isolated-uninit');
    fs.mkdirSync(nestedUninit, { recursive: true });
    const subRootClient = new McpTestClient(['mcp', '--root', nestedUninit], { cwd: nestedUninit });
    const climbStatus = await subRootClient.request({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'specrule_status', arguments: {} }
    });
    const climbNew = await subRootClient.request({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'specrule_new', arguments: { id: 'escaped-parent', mode: 'quick' } }
    });
    expect(((climbStatus.result as Record<string, unknown>).structuredContent as Record<string, unknown>)?.code).toBe(
      'E_NOT_INITIALIZED'
    );
    expect(((climbNew.result as Record<string, unknown>).structuredContent as Record<string, unknown>)?.code).toBe(
      'E_NOT_INITIALIZED'
    );
    // Explicitly passing cwd="../.." or parent repo absolute path MUST be rejected (HIGH-R1)
    const dotDotEscape = await subRootClient.request({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'specrule_new', arguments: { id: 'escaped-via-dotdot', mode: 'quick', cwd: '../..' } }
    });
    const absParentEscape = await subRootClient.request({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'specrule_status', arguments: { cwd: repo } }
    });
    expect((dotDotEscape.error as Record<string, unknown>)?.code).toBe(-32602);
    expect(String((dotDotEscape.error as Record<string, unknown>)?.message)).toContain('E_CWD_ESCALATE');
    expect((absParentEscape.error as Record<string, unknown>)?.code).toBe(-32602);
    expect(String((absParentEscape.error as Record<string, unknown>)?.message)).toContain('E_CWD_ESCALATE');
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'escaped-parent'))).toBe(false);
    expect(fs.existsSync(path.join(repo, 'specrule', 'changes', 'escaped-via-dotdot'))).toBe(false);
    subRootClient.close();

    // 5. Non-Git workspace initialized via `specrule init` MUST still resolve subdir `cwd` inside `--root`
    const nonGitRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-mcp-nongit-'));
    tmpDirs.push(nonGitRepo);
    const ngInit = spawnSync(process.execPath, [cliBin, 'init', '--yes', '--tools', 'universal'], {
      cwd: nonGitRepo,
      encoding: 'utf8',
      windowsHide: true
    });
    expect(ngInit.status).toBe(0);
    fs.mkdirSync(path.join(nonGitRepo, 'subdir', 'deep'), { recursive: true });
    const ngClient = new McpTestClient(['mcp', '--root', nonGitRepo], { cwd: nonGitRepo });
    const ngSubRes = await ngClient.request({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'specrule_status', arguments: { cwd: 'subdir/deep' } }
    });
    expect((ngSubRes.result as Record<string, unknown>).isError).not.toBe(true);
    ngClient.close();
  });
});
