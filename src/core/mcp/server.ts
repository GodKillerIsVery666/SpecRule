import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SpecRuleError } from '../errors.js';
import { McpToolExecutor } from './executor.js';
import { installStdoutIsolation, StdioFramer, type WireMode } from './framing.js';
import {
  McpProtocolError,
  resolveAuthorizedCwd,
  sanitizeErrorText,
  validateToolArguments
} from './security.js';
import { getMcpToolDef, listPublicMcpTools } from './tools.js';

export const SUPPORTED_MCP_PROTOCOL_VERSIONS = [
  '2024-11-05',
  '2025-03-26',
  '2025-06-18',
  '2025-11-25',
  '2026-07-28'
] as const;

export const LATEST_MCP_PROTOCOL_VERSION =
  SUPPORTED_MCP_PROTOCOL_VERSIONS[SUPPORTED_MCP_PROTOCOL_VERSIONS.length - 1]!;

const MAX_INFLIGHT_REQUESTS = 64;

export interface McpServerOptions {
  projectRoot: string;
  readOnly?: boolean;
}

function readPackageVersion(): string {
  try {
    const req = createRequire(import.meta.url);
    const pkg = req('../../../package.json') as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

export async function startMcpStdioServer(options: McpServerOptions): Promise<void> {
  const resolvedInput = path.resolve(options.projectRoot);
  let rootReal: string;
  try {
    const st = fs.statSync(resolvedInput);
    if (!st.isDirectory()) {
      throw new SpecRuleError('INVALID_ARGUMENT', 'MCP --root must point to an existing directory.');
    }
    rootReal = fs.realpathSync.native(resolvedInput);
  } catch (err) {
    if (err instanceof SpecRuleError) throw err;
    throw new SpecRuleError('INVALID_ARGUMENT', 'MCP --root directory does not exist or is unreadable.');
  }

  const readOnly = Boolean(options.readOnly);
  const version = readPackageVersion();
  const isolation = installStdoutIsolation();
  const executor = new McpToolExecutor(rootReal);

  let framer!: StdioFramer;
  let inflight = 0;

  const sendResult = (id: string | number | null, result: Record<string, unknown>, mode: WireMode) => {
    framer.writeFrame({ jsonrpc: '2.0', id, result }, mode);
  };

  const sendError = (
    id: string | number | null,
    code: number,
    message: string,
    mode: WireMode
  ) => {
    framer.writeFrame(
      {
        jsonrpc: '2.0',
        id,
        error: { code, message: sanitizeErrorText(message) }
      },
      mode
    );
  };

  const handleRequest = async (req: JsonRpcRequest, mode: WireMode): Promise<void> => {
    const hasId = Object.prototype.hasOwnProperty.call(req, 'id');
    const id =
      hasId && (typeof req.id === 'string' || typeof req.id === 'number' || req.id === null)
        ? req.id
        : null;

    if (req.jsonrpc !== '2.0' || typeof req.method !== 'string' || !req.method.trim()) {
      if (hasId) sendError(id, -32600, 'Invalid JSON-RPC 2.0 request.', mode);
      return;
    }

    const method = req.method;
    const params =
      req.params && typeof req.params === 'object' && !Array.isArray(req.params)
        ? (req.params as Record<string, unknown>)
        : {};

    // Notifications (no id or `notifications/*`): never emit a response frame
    if (method === 'notifications/initialized') return;
    if (method === 'notifications/cancelled') {
      executor.cancelRequest(params.requestId);
      return;
    }
    if (!hasId || method.startsWith('notifications/')) {
      return;
    }

    if (inflight >= MAX_INFLIGHT_REQUESTS) {
      sendError(id, -32603, 'E_BUSY: Too many concurrent MCP requests.', mode);
      return;
    }

    inflight++;
    try {
      if (method === 'initialize') {
        const clientVer =
          typeof params.protocolVersion === 'string' ? params.protocolVersion.trim() : '';
        const negotiated = (SUPPORTED_MCP_PROTOCOL_VERSIONS as readonly string[]).includes(clientVer)
          ? clientVer
          : LATEST_MCP_PROTOCOL_VERSION;
        sendResult(
          id,
          {
            protocolVersion: negotiated,
            capabilities: {
              tools: {}
            },
            serverInfo: {
              name: 'specrule',
              version,
              supportedProtocolVersions: [...SUPPORTED_MCP_PROTOCOL_VERSIONS]
            }
          },
          mode
        );
        return;
      }

      if (method === 'ping') {
        sendResult(id, {}, mode);
        return;
      }

      if (method === 'tools/list') {
        sendResult(id, { tools: listPublicMcpTools(readOnly) }, mode);
        return;
      }

      if (method === 'tools/call') {
        const toolName = typeof params.name === 'string' ? params.name.trim() : '';
        const def = getMcpToolDef(toolName);
        if (!def) {
          sendError(id, -32601, `Unknown MCP tool "${toolName}".`, mode);
          return;
        }
        if (readOnly && !def.readOnly) {
          sendError(
            id,
            -32602,
            `E_FLAG_FORBIDDEN: Write tool "${toolName}" is disabled in --read-only MCP mode.`,
            mode
          );
          return;
        }

        const validatedArgs = validateToolArguments(def, params.arguments);
        const requestedCwd =
          typeof validatedArgs.cwd === 'string' ? validatedArgs.cwd : undefined;
        const cwdRes = resolveAuthorizedCwd(rootReal, requestedCwd);

        const execResult = def.readOnly
          ? executor.executeReadOnly(toolName, validatedArgs, cwdRes)
          : await executor.executeGovernedWrite(toolName, validatedArgs, cwdRes, id);

        sendResult(
          id,
          {
            content: [{ type: 'text', text: execResult.text }],
            structuredContent: execResult.structuredContent,
            ...(execResult.isError ? { isError: true } : {})
          },
          mode
        );
        return;
      }

      sendError(id, -32601, `Method not found: "${method}".`, mode);
    } catch (err) {
      if (err instanceof McpProtocolError) {
        sendError(id, err.rpcCode, err.message, mode);
        return;
      }
      sendError(id, -32603, err instanceof Error ? err.message : 'Internal MCP server error', mode);
    } finally {
      inflight--;
    }
  };

  framer = new StdioFramer(isolation.writeRawStdout, {
    onMessage: (rawJson, wireMode) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        sendError(null, -32700, 'Parse error: invalid JSON payload.', wireMode);
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        sendError(null, -32600, 'Invalid Request: expected JSON-RPC 2.0 object.', wireMode);
        return;
      }
      void handleRequest(parsed as JsonRpcRequest, wireMode);
    },
    onFrameError: (code, message, wireMode) => {
      sendError(null, code, message, wireMode);
    }
  });

  await new Promise<void>((resolve) => {
    let settled = false;
    const shutdown = () => {
      if (settled) return;
      settled = true;
      executor.dispose();
      isolation.restore();
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
      resolve();
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    process.stdin.on('data', (chunk: Buffer | string) => {
      framer.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
    });
    process.stdin.on('end', shutdown);
    process.stdin.on('close', shutdown);
    process.stdin.resume();
  });
}
