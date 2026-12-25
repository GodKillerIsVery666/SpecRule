import util from 'node:util';

export type WireMode = 'ndjson' | 'content-length';

export const DEFAULT_MAX_FRAME_BYTES = 4 * 1024 * 1024; // 4 MiB
const MIN_MAX_FRAME_BYTES = 256;
const HARD_MAX_FRAME_BYTES = 32 * 1024 * 1024;
const MAX_HEADER_BYTES = 8 * 1024;

export interface StdioIsolationHandle {
  writeRawStdout: (data: string | Uint8Array) => void;
  restore: () => void;
}

export function resolveMaxFrameBytes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.SPECRULE_MCP_MAX_FRAME?.trim();
  if (!raw) return DEFAULT_MAX_FRAME_BYTES;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_MAX_FRAME_BYTES;
  return Math.max(MIN_MAX_FRAME_BYTES, Math.min(HARD_MAX_FRAME_BYTES, Math.floor(parsed)));
}

function safeFormatConsoleArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return arg.message || arg.name;
  try {
    return JSON.stringify(arg);
  } catch {
    return util.inspect(arg, { depth: 2, breakLength: Infinity });
  }
}

/**
 * Captures the genuine fd1 stdout writer BEFORE redirecting `process.stdout.write` and all
 * `console.*` writers to `process.stderr`, guaranteeing zero accidental non-JSON-RPC bytes on stdout.
 */
export function installStdoutIsolation(): StdioIsolationHandle {
  const origStdoutWrite = process.stdout.write.bind(process.stdout);
  const origConsoleLog = console.log;
  const origConsoleInfo = console.info;
  const origConsoleWarn = console.warn;
  const origConsoleDebug = console.debug;

  const stderrForward = (...args: unknown[]): void => {
    const rendered = args.map(safeFormatConsoleArg).join(' ');
    process.stderr.write(`${rendered}\n`);
  };

  process.stdout.write = ((
    chunk: string | Uint8Array,
    encodingOrCb?: BufferEncoding | ((err?: Error | null) => void),
    cb?: (err?: Error | null) => void
  ): boolean => {
    if (typeof encodingOrCb === 'function') {
      return process.stderr.write(chunk, encodingOrCb);
    }
    return process.stderr.write(chunk, encodingOrCb, cb);
  }) as typeof process.stdout.write;

  console.log = stderrForward;
  console.info = stderrForward;
  console.warn = stderrForward;
  console.debug = stderrForward;

  return {
    writeRawStdout: (data: string | Uint8Array) => {
      origStdoutWrite(data);
    },
    restore: () => {
      process.stdout.write = origStdoutWrite as typeof process.stdout.write;
      console.log = origConsoleLog;
      console.info = origConsoleInfo;
      console.warn = origConsoleWarn;
      console.debug = origConsoleDebug;
    }
  };
}

export interface FramerCallbacks {
  onMessage: (rawJson: string, wireMode: WireMode) => void;
  onFrameError: (code: -32600 | -32700, message: string, wireMode: WireMode) => void;
}

function parseStrictContentLengthHeader(headerText: string): { ok: true; length: number } | { ok: false; reason: string } {
  const lines = headerText.replace(/\r\n/g, '\n').split('\n');
  let foundLength: number | null = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) {
      return { ok: false, reason: 'Malformed MCP header line' };
    }
    const name = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();
    if (name === 'content-length') {
      if (foundLength !== null) {
        return { ok: false, reason: 'Duplicate Content-Length header rejected' };
      }
      if (!/^\d+$/.test(val)) {
        return { ok: false, reason: 'Invalid non-integer Content-Length value' };
      }
      // Reject absurdly long decimal strings cleanly before Number() loses precision
      if (val.length > 15) {
        return { ok: false, reason: 'Content-Length value exceeds safe integer range' };
      }
      const parsed = Number(val);
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        return { ok: false, reason: 'Content-Length must be a positive safe integer' };
      }
      foundLength = parsed;
    }
  }
  if (foundLength === null) {
    return { ok: false, reason: 'Missing Content-Length header' };
  }
  return { ok: true, length: foundLength };
}

/**
 * Dual-mode Buffer-level JSON-RPC 2.0 stdio framer supporting:
 * - Standard MCP NDJSON (`\n` / `\r\n`, multibyte UTF-8 chunk-safe);
 * - Legacy LSP-style `Content-Length: <bytes>\r\n\r\n<body>` (including `Content-Type` header ordering).
 * Enforces strict O(1) discard counters across chunk boundaries for oversized NDJSON lines,
 * oversized headers, and oversized Content-Length bodies (zero smuggling / zero OOM).
 */
export class StdioFramer {
  private buf: Buffer = Buffer.alloc(0);
  private discardingOversizedLine = false;
  private discardingOversizedHeader = false;
  private discardingContentLengthBytes = 0;
  private lastWireMode: WireMode = 'ndjson';
  private readonly maxFrameBytes: number;
  private readonly writeRaw: (data: string | Uint8Array) => void;
  private readonly callbacks: FramerCallbacks;

  constructor(
    writeRaw: (data: string | Uint8Array) => void,
    callbacks: FramerCallbacks,
    maxFrameBytes = resolveMaxFrameBytes()
  ) {
    this.writeRaw = writeRaw;
    this.callbacks = callbacks;
    this.maxFrameBytes = maxFrameBytes;
  }

  getWireMode(): WireMode {
    return this.lastWireMode;
  }

  writeFrame(payload: Record<string, unknown>, mode: WireMode = this.lastWireMode): void {
    const json = JSON.stringify(payload);
    if (mode === 'content-length') {
      const bodyBytes = Buffer.from(json, 'utf8');
      this.writeRaw(`Content-Length: ${bodyBytes.length}\r\n\r\n`);
      this.writeRaw(bodyBytes);
      return;
    }
    this.writeRaw(`${json}\n`);
  }

  push(chunk: Buffer): void {
    if (chunk.length === 0) return;

    let incoming = chunk;

    if (this.discardingContentLengthBytes > 0) {
      if (incoming.length <= this.discardingContentLengthBytes) {
        this.discardingContentLengthBytes -= incoming.length;
        return;
      }
      incoming = incoming.subarray(this.discardingContentLengthBytes);
      this.discardingContentLengthBytes = 0;
    }

    if (this.discardingOversizedHeader) {
      this.buf = this.buf.length === 0 ? incoming : Buffer.concat([this.buf, incoming]);
      const sepCr = this.buf.indexOf('\r\n\r\n');
      const sepLf = this.buf.indexOf('\n\n');
      let cut = -1;
      if (sepCr !== -1 && (sepLf === -1 || sepCr < sepLf)) cut = sepCr + 4;
      else if (sepLf !== -1) cut = sepLf + 2;
      if (cut === -1) {
        // Retain only last 3 bytes to detect split separator across chunks in O(1) memory
        this.buf = this.buf.subarray(Math.max(0, this.buf.length - 3));
        return;
      }
      this.discardingOversizedHeader = false;
      this.buf = this.buf.subarray(cut);
      this.drain();
      return;
    }

    if (this.discardingOversizedLine) {
      const nl = incoming.indexOf(0x0a);
      if (nl === -1) return;
      this.discardingOversizedLine = false;
      this.buf = incoming.subarray(nl + 1);
    } else {
      this.buf = this.buf.length === 0 ? incoming : Buffer.concat([this.buf, incoming]);
    }

    this.drain();
  }

  private drain(): void {
    while (this.buf.length > 0) {
      if (this.discardingContentLengthBytes > 0) {
        if (this.buf.length <= this.discardingContentLengthBytes) {
          this.discardingContentLengthBytes -= this.buf.length;
          this.buf = Buffer.alloc(0);
          return;
        }
        this.buf = this.buf.subarray(this.discardingContentLengthBytes);
        this.discardingContentLengthBytes = 0;
      }

      // Skip leading blank CR/LF lines between frames
      let lead = 0;
      while (lead < this.buf.length && (this.buf[lead] === 0x0a || this.buf[lead] === 0x0d)) {
        lead++;
      }
      if (lead > 0) {
        this.buf = this.buf.subarray(lead);
        if (this.buf.length === 0) return;
      }

      // Auto-detect LSP Content-Length / Content-Type header framing
      const headProbe = this.buf.subarray(0, Math.min(this.buf.length, 32)).toString('ascii');
      if (/^(?:content-length|content-type)\s*:/i.test(headProbe)) {
        this.lastWireMode = 'content-length';
        const sepCr = this.buf.indexOf('\r\n\r\n');
        const sepLf = this.buf.indexOf('\n\n');
        let sepIdx = -1;
        let sepLen = 4;
        if (sepCr !== -1 && (sepLf === -1 || sepCr < sepLf)) {
          sepIdx = sepCr;
          sepLen = 4;
        } else if (sepLf !== -1) {
          sepIdx = sepLf;
          sepLen = 2;
        }
        if (sepIdx === -1) {
          if (this.buf.length > MAX_HEADER_BYTES) {
            this.buf = this.buf.subarray(Math.max(0, this.buf.length - 3));
            this.discardingOversizedHeader = true;
            this.callbacks.onFrameError(-32600, 'MCP header exceeded maximum allowed size', 'content-length');
          }
          return;
        }
        if (sepIdx > MAX_HEADER_BYTES) {
          this.buf = this.buf.subarray(sepIdx + sepLen);
          this.callbacks.onFrameError(-32600, 'MCP header exceeded maximum allowed size', 'content-length');
          continue;
        }
        const headerText = this.buf.subarray(0, sepIdx).toString('ascii');
        const parsedHeader = parseStrictContentLengthHeader(headerText);
        if (!parsedHeader.ok) {
          this.buf = this.buf.subarray(sepIdx + sepLen);
          this.callbacks.onFrameError(-32600, parsedHeader.reason, 'content-length');
          continue;
        }
        const contentLen = parsedHeader.length;
        const bodyStart = sepIdx + sepLen;
        if (contentLen > this.maxFrameBytes) {
          const availableBody = this.buf.length - bodyStart;
          if (availableBody >= contentLen) {
            this.buf = this.buf.subarray(bodyStart + contentLen);
          } else {
            this.discardingContentLengthBytes = contentLen - availableBody;
            this.buf = Buffer.alloc(0);
          }
          this.callbacks.onFrameError(
            -32600,
            `Frame size ${contentLen} exceeds limit (${this.maxFrameBytes} bytes)`,
            'content-length'
          );
          continue;
        }
        const frameEnd = bodyStart + contentLen;
        if (this.buf.length < frameEnd) return;
        const body = this.buf.subarray(bodyStart, frameEnd).toString('utf8');
        this.buf = this.buf.subarray(frameEnd);
        this.callbacks.onMessage(body, 'content-length');
        continue;
      }

      // Standard MCP NDJSON framing (`\n` delimited, optional `\r`)
      const nlIdx = this.buf.indexOf(0x0a);
      if (nlIdx === -1) {
        if (this.buf.length > this.maxFrameBytes) {
          this.buf = Buffer.alloc(0);
          this.discardingOversizedLine = true;
          this.callbacks.onFrameError(
            -32600,
            `Frame exceeded limit (${this.maxFrameBytes} bytes)`,
            'ndjson'
          );
        }
        return;
      }

      const lineBytes = nlIdx > 0 && this.buf[nlIdx - 1] === 0x0d ? nlIdx - 1 : nlIdx;
      if (lineBytes > this.maxFrameBytes) {
        this.buf = this.buf.subarray(nlIdx + 1);
        this.callbacks.onFrameError(
          -32600,
          `Frame size ${lineBytes} exceeds limit (${this.maxFrameBytes} bytes)`,
          'ndjson'
        );
        continue;
      }

      const line = this.buf.subarray(0, lineBytes).toString('utf8').replace(/^\uFEFF/, '');
      this.buf = this.buf.subarray(nlIdx + 1);
      if (!line.trim()) continue;
      this.lastWireMode = 'ndjson';
      this.callbacks.onMessage(line, 'ndjson');
    }
  }
}
