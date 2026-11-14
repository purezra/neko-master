import WebSocket from 'ws';
import {
  buildGatewayHeaders,
  getGatewayBaseUrl,
  isAgentBackendUrl,
  type BackendConfig,
  type GatewayLogEntry,
} from '@neko-master/shared';
import type { StatsDatabase } from '../db/db.js';
import { calculateBackoffDelay } from '../../shared/utils/backoff.js';
import { gatewayWsTlsOptions } from '../../shared/utils/gateway-fetch.js';

/**
 * Gateway failure log collector (mihomo / OpenClash).
 *
 * OpenClash only writes failed connections to /tmp/openclash.log at
 * `log-level=warning`, and its watchdog wipes the whole file at 1MB. Instead of
 * reading that file (impossible from the collector anyway), we subscribe to the
 * mihomo external controller's `/logs?level=warning` WebSocket stream. The frame
 * schema is `{"type":"<level>","payload":"<line>"}` — i.e. `type` carries the
 * log level (`info` / `warning` / `error` / `debug`), not the word "log". Older
 * or proxying implementations may still send `{"type":"log","payload":…}`, so
 * both shapes are accepted and the frame's level is used whenever the payload
 * itself has no `level=` field.
 */

export const GATEWAY_LOG_MAX_MESSAGE_LENGTH = 4000;

export type GatewayLogErrorKind =
  | 'timeout'
  | 'connect_error'
  | 'dns'
  | 'x509'
  | 'refused'
  | 'reset'
  | 'other';

export type GatewayLogErrorOwner = 'dns' | 'node' | 'unknown';

/**
 * Parse one mihomo warning line into structured fields.
 *
 * Sample:
 * time="2026-11-14T09:56:46Z" level=warning msg="[TCP] dial 🧠 OpenAI/Codex
 * (match DomainSuffix/chatgpt.com) 192.168.1.195:51430 --> ws.chatgpt.com:443
 * error: cs2b.yiyonex.com:34591 connect error: dial tcp 183.61.173.114:34591:
 * i/o timeout"
 *
 * Unparsable lines are still returned (nullable fields stay null) so nothing is
 * dropped on the floor — a line we cannot classify is still evidence.
 */
export function parseGatewayLogLine(
  payload: string,
  fallbackTs: Date | string = new Date(),
  frameLevel: string | null = null,
): GatewayLogEntry {
  const message = payload.length > GATEWAY_LOG_MAX_MESSAGE_LENGTH
    ? payload.slice(0, GATEWAY_LOG_MAX_MESSAGE_LENGTH)
    : payload;

  const time = /time="([^"]+)"/.exec(message)?.[1];
  const parsedTime = time ? Date.parse(time) : Number.NaN;
  const fallback = fallbackTs instanceof Date ? fallbackTs.getTime() : Date.parse(fallbackTs);
  const ts = new Date(
    Number.isFinite(parsedTime) ? parsedTime : Number.isFinite(fallback) ? fallback : Date.now(),
  ).toISOString();

  const level = normalizeLogLevel(/level=([a-zA-Z]+)/.exec(message)?.[1]) ?? normalizeLogLevel(frameLevel) ?? 'warning';
  const groupName = /dial\s+(.*?)\s+\(match\s/.exec(message)?.[1] ?? null;
  const matchRule = /\(match\s+([^)]+)\)/.exec(message)?.[1] ?? null;
  // Source address is IPv4 or a bracketed IPv6 literal: `[2001:db8::195]:51430`.
  const deviceIp = /\(match\s+[^)]*\)\s+(?:\[([0-9a-fA-F:]+)\]|(\d{1,3}(?:\.\d{1,3}){3})):\d+/.exec(message);
  const deviceAddress = deviceIp?.[1] ?? deviceIp?.[2] ?? null;
  const target = /-->\s+(\S+)/.exec(message)?.[1] ?? null;

  const errorKind = classifyErrorKind(message);
  return {
    ts,
    level,
    groupName,
    matchRule,
    deviceIp: deviceAddress,
    target,
    errorKind,
    errorOwner: classifyErrorOwner(message, errorKind),
    message,
  };
}

/** mihomo levels are debug/info/warning/error; `warn` is a common alias. */
function normalizeLogLevel(value: string | null | undefined): string | null {
  const level = value?.trim().toLowerCase();
  if (!level) return null;
  return level === 'warn' ? 'warning' : level;
}

/** Payload-level value used by the WS handler to recognise level-named frames. */
const GATEWAY_LOG_LEVELS = new Set(['debug', 'info', 'warning', 'warn', 'error']);

/** Readable bucket for the `error:` payload; order matters (timeout beats connect_error). */
function classifyErrorKind(message: string): GatewayLogErrorKind | null {
  if (!/error:/i.test(message)) return null;
  if (/i\/o timeout|context deadline exceeded|timed out/i.test(message)) return 'timeout';
  if (/lookup\s|no such host|server misbehaving/i.test(message)) return 'dns';
  if (/x509|certificate/i.test(message)) return 'x509';
  if (/connection refused/i.test(message)) return 'refused';
  if (/connection reset|reset by peer/i.test(message)) return 'reset';
  if (/connect error/i.test(message)) return 'connect_error';
  return 'other';
}

/** Known sinkhole / DNS-pollution ranges seen in OpenClash error lines. */
const POLLUTED_IP_PREFIXES = ['46.82.', '8.7.198.', '31.13.83.'];

/**
 * Heuristic blame attribution. Deliberately conservative and *only a hint*:
 * the UI must label it as heuristic. cert/polluted-IP → DNS, a node host:port
 * right after `connect error` → the proxy node, otherwise unknown.
 */
function classifyErrorOwner(
  message: string,
  errorKind: GatewayLogErrorKind | null,
): GatewayLogErrorOwner | null {
  if (errorKind === null) return null;
  if (/x509|certificate/i.test(message)) return 'dns';
  if (POLLUTED_IP_PREFIXES.some((prefix) => message.includes(prefix))) return 'dns';
  if (/connect error:\s*(?:dial\s+\w+\s+)?[a-z0-9.-]+:\d+/i.test(message)) return 'node';
  return 'unknown';
}

export interface GatewayLogCollectorOptions {
  url: string;
  token?: string;
  reconnectInterval?: number;
  /** Flush cadence in ms (default 5s); tests lower it. */
  flushIntervalMs?: number;
  /** Flush early once the buffer holds this many entries (default 200). */
  maxBufferSize?: number;
  onError?: (error: Error) => void;
}

export class GatewayLogCollector {
  private ws: WebSocket | null = null;
  private buffer: GatewayLogEntry[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private maxReconnectInterval: number;
  private reconnectInterval: number;
  private flushIntervalMs: number;
  private maxBufferSize: number;
  private isClosing = false;

  constructor(
    private database: StatsDatabase,
    private backendId: number,
    private options: GatewayLogCollectorOptions,
  ) {
    this.reconnectInterval = options.reconnectInterval ?? 5000;
    this.maxReconnectInterval = Math.max(
      this.reconnectInterval,
      parseInt(process.env.WS_MAX_RECONNECT_INTERVAL_MS || '60000', 10) || 60000,
    );
    this.flushIntervalMs = options.flushIntervalMs ?? 5000;
    this.maxBufferSize = options.maxBufferSize ?? 200;
  }

  connect(): void {
    if (this.isClosing) return;

    const baseUrl = getGatewayBaseUrl(this.options.url);
    const wsUrl = `${baseUrl.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:')}/logs?level=warning`;
    const headers = buildGatewayHeaders(
      { type: 'clash', token: this.options.token ?? '' },
      { Origin: baseUrl },
    );

    console.info(`[GatewayLog:${this.backendId}] Connecting to ${wsUrl}...`);
    this.ws = new WebSocket(wsUrl, {
      headers,
      followRedirects: true,
      ...gatewayWsTlsOptions(),
    });

    this.ws.on('open', () => {
      console.info(`[GatewayLog:${this.backendId}] WebSocket connected`);
      this.reconnectAttempts = 0;
      this.startFlushTimer();
    });

    this.ws.on('message', (data: WebSocket.Data) => {
      this.handleMessage(data.toString());
    });

    this.ws.on('error', (error) => {
      console.warn(`[GatewayLog:${this.backendId}] WebSocket error:`, error.message);
      this.options.onError?.(error);
    });

    this.ws.on('close', (code, reason) => {
      this.ws = null;
      console.info(`[GatewayLog:${this.backendId}] WebSocket closed: ${code} ${reason}`);
      this.stopFlushTimer();
      // Persist whatever is still buffered before the reconnect delay.
      this.flush();
      if (!this.isClosing) {
        this.scheduleReconnect();
      }
    });
  }

  /** Write buffered entries now. Returns the number of newly inserted rows. */
  flush(): number {
    if (this.buffer.length === 0) return 0;
    const batch = this.buffer.splice(0, this.buffer.length);
    try {
      return this.database.repos.gatewayLog.insertMany(this.backendId, batch);
    } catch (error: unknown) {
      // Dropping is deliberate: keeping a failing batch would grow without
      // bound while the gateway keeps streaming. The error is loud instead.
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[GatewayLog:${this.backendId}] Failed to persist ${batch.length} entries:`, message);
      return 0;
    }
  }

  stop(): void {
    this.isClosing = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopFlushTimer();
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      // A graceful close() keeps delivering frames until the handshake finishes,
      // which during shutdown would buffer rows flushed after the database is
      // already closed. Drop the listener and tear the socket down instead.
      socket.removeAllListeners('message');
      socket.removeAllListeners('close');
      socket.on('error', () => {});
      socket.terminate();
    }
    // Flush last, once no further frame can arrive — tests and shutdown keep the tail.
    this.flush();
    console.info(`[GatewayLog:${this.backendId}] Stopped`);
  }

  private handleMessage(raw: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    const { type, payload } = parsed as { type?: unknown; payload?: unknown };
    if (typeof payload !== 'string' || payload.length === 0) return;
    const frameType = typeof type === 'string' ? type.toLowerCase() : '';
    // mihomo sends the level as `type`; `'log'` is the legacy shape. Anything
    // else (config payloads, hello frames) is not a log line.
    const frameLevel = frameType === 'log' ? null : GATEWAY_LOG_LEVELS.has(frameType) ? frameType : undefined;
    if (frameLevel === undefined) return;
    this.buffer.push(parseGatewayLogLine(payload, new Date(), frameLevel));
    if (this.buffer.length >= this.maxBufferSize) {
      this.flush();
    }
  }

  private startFlushTimer(): void {
    this.stopFlushTimer();
    this.flushTimer = setInterval(() => this.flush(), this.flushIntervalMs);
    this.flushTimer.unref();
  }

  private stopFlushTimer(): void {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    const delay = calculateBackoffDelay(
      this.reconnectAttempts,
      this.reconnectInterval,
      this.maxReconnectInterval,
    );
    this.reconnectAttempts++;
    console.info(`[GatewayLog:${this.backendId}] Reconnecting in ${delay}ms`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
    this.reconnectTimer.unref();
  }
}

/** A backend we can read failure logs from: Clash-family, and reachable over HTTP. */
export function supportsGatewayLogs(backend: Pick<BackendConfig, 'type' | 'url'>): boolean {
  return backend.type === 'clash' && !isAgentBackendUrl(backend.url);
}

/**
 * Keeps one collector per listening Clash backend and reconciles periodically so
 * enable/disable/url/token changes apply without restarting the process.
 */
export class GatewayLogCollectorManager {
  private collectors = new Map<number, { collector: GatewayLogCollector; key: string }>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private database: StatsDatabase) {}

  start(): void {
    if (this.timer) return;
    this.reconcile();
    this.timer = setInterval(() => this.reconcile(), 60_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const { collector } of this.collectors.values()) {
      collector.stop();
    }
    this.collectors.clear();
  }

  private reconcile(): void {
    const backends = this.database.repos.backend.getListeningBackends();
    const seen = new Set<number>();

    for (const backend of backends) {
      if (!supportsGatewayLogs(backend)) continue;
      seen.add(backend.id);
      const key = `${backend.url}|${backend.token ?? ''}`;
      const existing = this.collectors.get(backend.id);
      if (existing && existing.key === key) continue;

      if (existing) existing.collector.stop();
      const collector = new GatewayLogCollector(this.database, backend.id, {
        url: backend.url,
        token: backend.token,
      });
      this.collectors.set(backend.id, { collector, key });
      collector.connect();
    }

    for (const [backendId, entry] of this.collectors) {
      if (seen.has(backendId)) continue;
      entry.collector.stop();
      this.collectors.delete(backendId);
    }
  }
}
