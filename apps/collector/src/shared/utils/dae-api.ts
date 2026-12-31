import { isIP } from "node:net";
import { buildGatewayHeaders, getGatewayBaseUrl } from "@neko-master/shared";
import type { Connection, ConnectionsData, HonkGroup, HonkNode, HonkOutbounds, HonkProvider, HonkProviderTraffic, HonkRuntimeUsage, HonkTrafficHistory } from "@neko-master/shared";
import { gatewayFetch } from "./gateway-fetch.js";

type NativeGateway = { url: string; token?: string; type?: "dae" | "honk" };
type DaeNode = {
  id: string;
  name: string;
  protocol: string;
  provider_id: string | null;
  group_ids: string[];
};
type DaeGroup = {
  id: string;
  name: string;
  policy: { kind: string };
  selection: { tcp_member_id: string | null } | null;
};
type DaeRule = { expression: string; outbound: string; must: boolean };

type HonkSession = { token: string; expiresAt: number };
const honkSessions = new Map<string, Promise<HonkSession>>();

async function loginHonk(baseUrl: string, credential: string, separator: number): Promise<HonkSession> {
  const response = await gatewayFetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: credential.slice(0, separator), password: credential.slice(separator + 1) }),
    signal: AbortSignal.timeout(5_000),
    redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Honk login returned HTTP ${response.status}`);
  }
  const { token, expires_at } = await response.json() as { token?: string; expires_at?: string };
  const expiresAt = Date.parse(expires_at ?? "");
  if (!token || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new Error("Invalid Honk login response");
  }
  return { token, expiresAt };
}

// Share one session across polling, inventory and logs. Back off after failed logins.
function startHonkSession(key: string, baseUrl: string, credential: string, separator: number) {
  if (honkSessions.size >= 32 && !honkSessions.has(key)) {
    const oldest = honkSessions.keys().next().value;
    if (oldest !== undefined) honkSessions.delete(oldest);
  }
  const session = loginHonk(baseUrl, credential, separator).catch(error => {
    setTimeout(() => {
      if (honkSessions.get(key) === session) honkSessions.delete(key);
    }, 60_000).unref();
    throw error;
  });
  honkSessions.set(key, session);
  return session;
}

export async function nativeGatewayFetch(
  gateway: NativeGateway, path: string, signal?: AbortSignal, extraHeaders?: Record<string, string>,
): Promise<Response> {
  const baseUrl = getGatewayBaseUrl(gateway.url);
  const type = gateway.type ?? "dae";
  const credential = gateway.token ?? "";
  const request = (token: string) => gatewayFetch(`${baseUrl}/api/v1/${path}`, {
    headers: buildGatewayHeaders({ type, token }, extraHeaders),
    signal,
    redirect: "error",
  });
  const separator = credential.indexOf(":");
  if (type !== "honk" || separator <= 0) return request(credential);

  const key = JSON.stringify([baseUrl, credential]);
  const current = () => honkSessions.get(key) ?? startHonkSession(key, baseUrl, credential, separator);
  const session = current();
  const auth = await session;
  if (auth.expiresAt <= Date.now() && honkSessions.get(key) === session) honkSessions.delete(key);
  const active = current();
  const response = await request((await active).token);
  if (response.status !== 401 || signal?.aborted) return response;

  await response.body?.cancel();
  if (honkSessions.get(key) === active) honkSessions.delete(key);
  return request((await current()).token);
}

export async function daeGet<T>(gateway: NativeGateway, path: string, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(5_000);
  const response = await nativeGatewayFetch(gateway, path, signal ? AbortSignal.any([signal, timeout]) : timeout);
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`${gateway.type ?? "dae"} ${path.split("?")[0]} returned HTTP ${response.status}`);
  }
  return await response.json() as T;
}

export async function getHonkOutbounds(gateway: NativeGateway, signal?: AbortSignal): Promise<HonkOutbounds> {
  const data = await daeGet<HonkOutbounds>(gateway, "runtime/outbounds", signal);
  if (!Array.isArray(data?.outbounds) ||
    data.outbounds.some(row => !row || typeof row.name !== "string" ||
      !["builtin", "group", "node"].includes(row.kind) ||
      !Number.isSafeInteger(row.active_connections) || row.active_connections < 0 ||
      ![row.total_connections, row.upload_bytes, row.download_bytes]
        .every(value => typeof value === "string" && /^\d{1,20}$/.test(value)) ||
      (row.errors !== undefined && (typeof row.errors !== "string" || !/^\d{1,20}$/.test(row.errors))))) {
    throw new Error("Invalid Honk outbound counters");
  }
  return data;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const nullableTimestamp = (value: unknown, field: string): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new Error(`Invalid Honk ${field}`);
  }
  return value;
};
const decimalCounter = (value: unknown, field: string): string => {
  if (typeof value !== "string" || !/^\d{1,20}$/.test(value)) throw new Error(`Invalid Honk ${field}`);
  return value;
};
const nullableDecimalCounter = (value: unknown, field: string): string | null => {
  if (value === null || value === undefined) return null;
  return decimalCounter(value, field);
};

function parseHonkProviderTraffic(value: unknown): HonkProviderTraffic | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) throw new Error("Invalid Honk provider traffic");
  return {
    upload_bytes: nullableDecimalCounter(value.upload_bytes, "provider upload_bytes"),
    download_bytes: nullableDecimalCounter(value.download_bytes, "provider download_bytes"),
    total_bytes: nullableDecimalCounter(value.total_bytes, "provider total_bytes"),
  };
}

export function parseHonkProviderRow(raw: unknown): HonkProvider {
  if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id ||
    typeof raw.name !== "string" || !raw.name ||
    !["subscription", "file", "inline"].includes(String(raw.kind)) ||
    !["ok", "stale", "error"].includes(String(raw.status)) ||
    !Number.isSafeInteger(raw.node_count) || (raw.node_count as number) < 0) {
    throw new Error("Invalid Honk provider response");
  }
  return {
    id: raw.id,
    name: raw.name,
    kind: raw.kind as HonkProvider["kind"],
    status: raw.status as HonkProvider["status"],
    node_count: raw.node_count as number,
    updated_at: nullableTimestamp(raw.updated_at, "provider updated_at"),
    expires_at: nullableTimestamp(raw.expires_at, "provider expires_at"),
    traffic: parseHonkProviderTraffic(raw.traffic),
    ...(typeof raw.url_redacted === "string" || raw.url_redacted === null
      ? { url_redacted: raw.url_redacted as string | null } : {}),
  };
}

export function parseHonkProvidersPage(data: unknown): HonkProvider[] {
  if (!isRecord(data) || !Array.isArray(data.providers)) throw new Error("Invalid Honk providers response");
  return data.providers.map(parseHonkProviderRow);
}

export function parseHonkNodesPage(data: unknown): HonkNode[] {
  if (!isRecord(data) || !Array.isArray(data.nodes)) throw new Error("Invalid Honk nodes response");
  return data.nodes.map(raw => {
    if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id ||
      typeof raw.name !== "string" || !raw.name ||
      !Array.isArray(raw.group_ids) || raw.group_ids.some(id => typeof id !== "string")) {
      throw new Error("Invalid Honk node response");
    }
    const optionalString = (value: unknown): string | null =>
      value === null || value === undefined ? null : typeof value === "string" ? value : (() => { throw new Error("Invalid Honk node field"); })();
    return {
      id: raw.id,
      name: raw.name,
      protocol: optionalString(raw.protocol),
      subscription_tag: optionalString(raw.subscription_tag),
      provider_id: optionalString(raw.provider_id),
      group_ids: raw.group_ids as string[],
    };
  });
}

export function parseHonkGroups(data: unknown): HonkGroup[] {
  if (!Array.isArray(data)) throw new Error("Invalid Honk groups response");
  return data.map(raw => {
    if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id || typeof raw.name !== "string" || !raw.name) {
      throw new Error("Invalid Honk group response");
    }
    const optionalId = (value: unknown): string | null =>
      value === null || value === undefined ? null : typeof value === "string" ? value : (() => { throw new Error("Invalid Honk group selection"); })();
    const selection = isRecord(raw.selection) ? {
      tcp_member_id: optionalId(raw.selection.tcp_member_id),
      udp_member_id: optionalId(raw.selection.udp_member_id),
    } : null;
    return {
      id: raw.id,
      name: raw.name,
      exit: optionalId(raw.exit),
      selection,
    };
  });
}

export function parseHonkRuntimeUsage(data: unknown): HonkRuntimeUsage {
  if (!isRecord(data) || typeof data.observed_at !== "string" || !Number.isFinite(Date.parse(data.observed_at)) ||
    !["hour", "day"].includes(String(data.granularity)) ||
    !Number.isSafeInteger(data.tz_offset_minutes) ||
    !Number.isSafeInteger(data.retention_days) || !Array.isArray(data.buckets)) {
    throw new Error("Invalid Honk runtime usage response");
  }
  return {
    observed_at: data.observed_at,
    granularity: data.granularity as HonkRuntimeUsage["granularity"],
    tz_offset_minutes: data.tz_offset_minutes as number,
    retention_days: data.retention_days as number,
    buckets: data.buckets.map(raw => {
      if (!isRecord(raw) || typeof raw.bucket_start !== "string" || !Number.isFinite(Date.parse(raw.bucket_start)) ||
        (raw.date !== null && raw.date !== undefined && typeof raw.date !== "string")) {
        throw new Error("Invalid Honk runtime usage bucket");
      }
      return {
        bucket_start: raw.bucket_start,
        date: typeof raw.date === "string" ? raw.date : null,
        upload_bytes: decimalCounter(raw.upload_bytes, "runtime usage upload_bytes"),
        download_bytes: decimalCounter(raw.download_bytes, "runtime usage download_bytes"),
      };
    }),
  };
}

export function parseHonkTrafficHistory(data: unknown): HonkTrafficHistory {
  if (!isRecord(data) || typeof data.observed_at !== "string" || !Number.isFinite(Date.parse(data.observed_at)) ||
    !Number.isSafeInteger(data.window_seconds) || !Number.isFinite(data.sampled_every_seconds) ||
    !Array.isArray(data.samples)) {
    throw new Error("Invalid Honk traffic history response");
  }
  return {
    observed_at: data.observed_at,
    window_seconds: data.window_seconds as number,
    sampled_every_seconds: data.sampled_every_seconds as number,
    peak_upload_bytes_per_second: nullableDecimalCounter(data.peak_upload_bytes_per_second, "traffic history peak upload"),
    peak_download_bytes_per_second: nullableDecimalCounter(data.peak_download_bytes_per_second, "traffic history peak download"),
    samples: data.samples.map(raw => {
      if (!isRecord(raw) || typeof raw.sampled_at !== "string" || !Number.isFinite(Date.parse(raw.sampled_at)) ||
        (raw.connections !== null && raw.connections !== undefined &&
          (!Number.isSafeInteger(raw.connections) || (raw.connections as number) < 0))) {
        throw new Error("Invalid Honk traffic history sample");
      }
      return {
        sampled_at: raw.sampled_at,
        upload_bytes_per_second: nullableDecimalCounter(raw.upload_bytes_per_second, "traffic history upload rate"),
        download_bytes_per_second: nullableDecimalCounter(raw.download_bytes_per_second, "traffic history download rate"),
        connections: typeof raw.connections === "number" ? raw.connections : null,
      };
    }),
  };
}

export interface HonkConnectionObservation {
  id: string;
  outbound: string;
  chainIds: string[];
  chainSource: string;
  startedAt: string | null;
  uploadBytes: string | null;
  downloadBytes: string | null;
}

export interface HonkConnectionsSnapshot {
  observedAt: string | null;
  instanceId: string | null;
  visibility: string;
  truncated: boolean;
  rows: HonkConnectionObservation[];
}

function isTruncated(data: object & { tcp: unknown[]; udp: unknown[] }): boolean {
  return ("truncated" in data && data.truncated === true) ||
    ("total_tcp" in data && typeof data.total_tcp === "number" && data.total_tcp > data.tcp.length) ||
    ("total_udp" in data && typeof data.total_udp === "number" && data.total_udp > data.udp.length);
}

export function parseHonkConnectionsSnapshot(data: unknown): HonkConnectionsSnapshot {
  if (!isRecord(data) || !Array.isArray(data.tcp) || !Array.isArray(data.udp)) {
    throw new Error("Invalid Honk connections snapshot");
  }
  const rows: HonkConnectionObservation[] = [];
  for (const raw of [...data.tcp, ...data.udp]) {
    if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id ||
      (raw.outbound !== null && raw.outbound !== undefined && typeof raw.outbound !== "string") ||
      !Array.isArray(raw.chain) || raw.chain.some(id => typeof id !== "string")) {
      throw new Error("Invalid Honk connection row");
    }
    rows.push({
      id: raw.id,
      outbound: typeof raw.outbound === "string" ? raw.outbound : "",
      chainIds: raw.chain as string[],
      chainSource: typeof raw.chain_source === "string" ? raw.chain_source : "unknown",
      startedAt: typeof raw.started_at === "string" && Number.isFinite(Date.parse(raw.started_at)) ? raw.started_at : null,
      uploadBytes: nullableDecimalCounter(raw.upload_bytes, "connection upload_bytes"),
      downloadBytes: nullableDecimalCounter(raw.download_bytes, "connection download_bytes"),
    });
  }
  return {
    observedAt: typeof data.observed_at === "string" && Number.isFinite(Date.parse(data.observed_at)) ? data.observed_at : null,
    instanceId: typeof data.instance_id === "string" && data.instance_id ? data.instance_id : null,
    visibility: typeof data.visibility === "string" ? data.visibility : "unknown",
    truncated: isTruncated({ ...data, tcp: data.tcp, udp: data.udp }),
    rows,
  };
}

export async function getHonkProviders(gateway: NativeGateway, signal?: AbortSignal): Promise<HonkProvider[]> {
  return (await readPages<unknown>(gateway, "providers", signal)).map(parseHonkProviderRow);
}

export async function getHonkNodes(gateway: NativeGateway, signal?: AbortSignal): Promise<HonkNode[]> {
  return parseHonkNodesPage({ nodes: await readPages<unknown>(gateway, "nodes", signal) });
}

export async function getHonkGroups(gateway: NativeGateway, signal?: AbortSignal): Promise<HonkGroup[]> {
  return parseHonkGroups(await daeGet<unknown>(gateway, "groups", signal));
}

export async function getHonkRuntimeUsage(
  gateway: NativeGateway,
  query: { granularity?: "hour" | "day"; tzOffsetMinutes?: number } = {},
  signal?: AbortSignal,
): Promise<HonkRuntimeUsage> {
  const params = new URLSearchParams({ granularity: query.granularity ?? "day" });
  params.set("tz_offset_minutes", String(query.tzOffsetMinutes ?? 0));
  return parseHonkRuntimeUsage(await daeGet<unknown>(gateway, `x-honk/runtime/usage?${params}`, signal));
}

export async function getHonkTrafficHistory(
  gateway: NativeGateway,
  query: { windowSeconds?: number; maxPoints?: number } = {},
  signal?: AbortSignal,
): Promise<HonkTrafficHistory> {
  const params = new URLSearchParams({
    window_seconds: String(query.windowSeconds ?? 60),
    max_points: String(query.maxPoints ?? 60),
  });
  return parseHonkTrafficHistory(await daeGet<unknown>(gateway, `runtime/traffic/history?${params}`, signal));
}

export async function getHonkConnectionsSnapshot(
  gateway: NativeGateway,
  signal?: AbortSignal,
): Promise<HonkConnectionsSnapshot> {
  return parseHonkConnectionsSnapshot(await daeGet<unknown>(gateway, "connections?type=all&limit=1000&detail=full", signal));
}

async function readPages<T>(gateway: NativeGateway, resource: string, signal?: AbortSignal): Promise<T[]> {
  const rows: T[] = [];
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: "1000" });
    if (cursor) query.set("cursor", cursor);
    const page: Record<string, unknown> = await daeGet(gateway, `${resource}?${query}`, signal);
    const items = page[resource];
    if (!Array.isArray(items)) throw new Error(`Invalid dae ${resource} response`);
    rows.push(...items as T[]);
    cursor = typeof page.next_cursor === "string" ? page.next_cursor : null;
    if (cursor && cursors.has(cursor)) throw new Error(`Repeated dae ${resource} cursor`);
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return rows;
}

function outboundName(name: string): string {
  if (name === "direct") return "DIRECT";
  if (name === "block") return "REJECT";
  return name;
}

export async function getDaeInventory(gateway: NativeGateway, signal?: AbortSignal) {
  const [groups, nodes] = await Promise.all([
    daeGet<DaeGroup[]>(gateway, "groups", signal),
    readPages<DaeNode>(gateway, "nodes", signal),
  ]);
  if (!Array.isArray(groups)) throw new Error("Invalid dae groups response");
  const names = new Map([...groups, ...nodes].map(item => [item.id, item.name]));
  const proxies = Object.fromEntries([
    ["DIRECT", { name: "DIRECT", type: "Direct" }],
    ["REJECT", { name: "REJECT", type: "Reject" }],
    ...nodes.map(node => [node.name, { name: node.name, type: node.protocol }]),
    ...groups.map(group => [group.name, {
      name: group.name,
      type: group.policy.kind === "urltest" ? "URLTest" : "Selector",
      now: names.get(group.selection?.tcp_member_id ?? ""),
      all: nodes.filter(node => node.group_ids.includes(group.id)).map(node => node.name),
    }]),
  ]) as Record<string, { name: string; type: string; now?: string; all?: string[] }>;
  return { names, nodes, proxies };
}

export async function getDaeProviders(gateway: NativeGateway) {
  const [providers, { nodes }] = await Promise.all([
    readPages<{ id: string; name: string; updated_at: string | null }>(gateway, "providers"),
    getDaeInventory(gateway),
  ]);
  return Object.fromEntries(providers.map(provider => [provider.name, {
    updatedAt: provider.updated_at ?? undefined,
    proxies: nodes.filter(node => node.provider_id === provider.id)
      .map(node => ({ name: node.name, type: node.protocol })),
  }]));
}

export async function getDaeRules(gateway: NativeGateway) {
  const { rules } = await daeGet<{ rules: DaeRule[] }>(gateway, "rules");
  return rules.map(rule => ({
    type: gateway.type ?? "dae",
    payload: rule.expression,
    proxy: outboundName(rule.must ? rule.outbound.replace(/\(.*\)$/, "") : rule.outbound),
    size: 0,
  }));
}

function parseAddress(value: unknown): [string, string] | null {
  if (typeof value !== "string") return null;
  const separator = value.lastIndexOf(":");
  if (separator === -1) return null;
  const ip = value.slice(0, separator).replace(/^\[|\]$/g, "").replace(/^::ffff:(?=\d)/i, "");
  const port = value.slice(separator + 1);
  return isIP(ip) && /^\d+$/.test(port) && Number(port) <= 65535 ? [ip, port] : null;
}

function counter(value: unknown): number {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value))) return 0;
  const bytes = Number(value);
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error("Invalid dae byte counter");
  return bytes;
}

export class TruncatedSnapshotError extends Error {
  constructor() { super("Truncated dae connections snapshot"); }
}

export function normalizeDaeConnections(
  data: unknown, names: ReadonlyMap<string, string>, type: "dae" | "honk" = "dae",
  nodeIds?: ReadonlySet<string>,
): ConnectionsData {
  if (!data || typeof data !== "object" || !("tcp" in data) || !Array.isArray(data.tcp)
    || !("udp" in data) || !Array.isArray(data.udp)) {
    throw new Error("Invalid dae connections snapshot");
  }
  if (isTruncated({ ...data, tcp: data.tcp, udp: data.udp })) {
    throw new TruncatedSnapshotError();
  }
  const connections: Connection[] = [];
  for (const [network, rows] of [["tcp", data.tcp], ["udp", data.udp]] as const) {
    for (const row of rows) {
      if (!row || typeof row.id !== "string" || !row.id || typeof row.outbound !== "string" || !row.outbound) continue;
      const src = parseAddress(row.src);
      const dst = parseAddress(row.dst);
      if (!src || !dst) continue;
      const outbound = outboundName(row.outbound);
      const builtin = outbound === "DIRECT" || outbound === "REJECT";
      const chainIds: unknown[] = Array.isArray(row.chain) ? row.chain : [];
      const resolvedChain = chainIds
        .flatMap(id => {
          const name = typeof id === "string" ? names.get(id) : undefined;
          return name ? [type === "honk" && typeof id === "string" && nodeIds?.has(id) ? outboundName(name) : name] : [];
        });
      const leafId = chainIds.at(-1);
      const chainComplete = chainIds.length > 0 && resolvedChain.length === chainIds.length &&
        (!nodeIds || (typeof leafId === "string" && nodeIds.has(leafId)));
      // The final Honk ID is the actual leaf. If it is unavailable, keep just
      // the routed outbound rather than attributing bytes to an intermediate hop.
      const chain = type === "honk" && (builtin || !chainComplete) ? [] : resolvedChain;
      const chains = type === "honk"
        ? (chain[0] === outbound ? [...chain].reverse() : [...chain].reverse().concat(outbound))
        : [...chain].reverse().filter(name => name !== outbound).concat(outbound);
      const rule = typeof row.rule_expression === "string" && row.rule_expression &&
        (type !== "honk" || row.rule_source !== "unknown")
        ? { rule: type, rulePayload: row.rule_expression }
        : { rule: outbound, rulePayload: "" };
      connections.push({
        id: row.id,
        start: typeof row.started_at === "string" ? row.started_at : "",
        upload: counter(row.upload_bytes),
        download: counter(row.download_bytes),
        chains,
        providerChains: [],
        ...rule,
        ...(type === "honk" && { honkRouting: {
          chainComplete: chainComplete || builtin,
          ruleSource: !rule.rulePayload || row.rule_source === "unknown" ? "unknown"
            : row.rule_source === "recomputed" ? "recomputed" : "reported",
        } }),
        metadata: {
          network, type, sourceIP: src[0], sourcePort: src[1],
          destinationIP: dst[0], destinationPort: dst[1], sourceGeoIP: null,
          destinationGeoIP: null, sourceIPASN: "", destinationIPASN: "",
          inboundIP: "", inboundPort: "", inboundName: "", inboundUser: "",
          host: typeof row.domain === "string" ? row.domain : "",
          dnsMode: "", uid: 0, process: typeof row.pname === "string" ? row.pname : "",
          processPath: "", specialProxy: "", specialRules: "", remoteDestination: "",
          dscp: 0, sniffHost: "",
        },
      });
    }
  }
  return {
    connections, uploadTotal: 0, downloadTotal: 0,
    instanceId: "instance_id" in data && typeof data.instance_id === "string" ? data.instance_id : undefined,
    visibility: "visibility" in data && typeof data.visibility === "string" ? data.visibility : undefined,
    truncated: false,
  };
}

export function createDaeSnapshotReader(gateway: NativeGateway) {
  let names: ReadonlyMap<string, string> = new Map();
  let nodeIds: ReadonlySet<string> | undefined;
  let refreshAt = 0;
  let renewFlowDemandAt = 0;
  let instanceId: string | undefined;
  let recentEvidence = new Map<string, Connection>();
  return async (signal: AbortSignal): Promise<ConnectionsData> => {
    if (gateway.type === "honk" && Date.now() >= renewFlowDemandAt) {
      // A successful flow read renews Honk's Auto flow-recording demand for 60s.
      renewFlowDemandAt = Date.now() + 30_000;
      void daeGet(gateway, "flows?limit=1", signal).catch(() => {
        // Some Honk versions or configurations do not offer flow diagnostics.
        // Connection byte collection can continue without that evidence.
      });
    }
    const detail = gateway.type === "honk" ? "&detail=full" : "";
    const data = await daeGet<{ instance_id?: string }>(gateway, `connections?type=all&limit=1000${detail}`, signal);
    if (Date.now() >= refreshAt) {
      try {
        const inventory = await getDaeInventory(gateway, signal);
        names = inventory.names;
        if (gateway.type === "honk") nodeIds = new Set(inventory.nodes.map(node => node.id));
        refreshAt = Date.now() + 60_000;
      } catch (error) {
        if (signal.aborted) throw error;
        refreshAt = Date.now() + 10_000;
        console.warn(`[${gateway.type ?? "dae"}] Failed to resolve proxy names:`, error);
      }
    }
    const snapshot = normalizeDaeConnections(data, names, gateway.type, nodeIds);
    if (gateway.type !== "honk") return snapshot;

    if (!data.instance_id || instanceId !== data.instance_id) recentEvidence.clear();
    instanceId = data.instance_id;
    const current = new Map<string, Connection>();
    for (const connection of snapshot.connections) {
      const previous = recentEvidence.get(connection.id);
      if (previous && previous.chains.at(-1) === connection.chains.at(-1) &&
        previous.metadata.network === connection.metadata.network &&
        previous.metadata.sourceIP === connection.metadata.sourceIP &&
        previous.metadata.sourcePort === connection.metadata.sourcePort &&
        previous.metadata.destinationIP === connection.metadata.destinationIP &&
        previous.metadata.destinationPort === connection.metadata.destinationPort &&
        (!connection.start || !previous.start || connection.start === previous.start) &&
        connection.upload >= previous.upload && connection.download >= previous.download) {
        connection.start ||= previous.start;
        connection.metadata.host ||= previous.metadata.host;
        if (connection.honkRouting && previous.honkRouting) {
          if (!connection.honkRouting.chainComplete && previous.honkRouting.chainComplete) {
            connection.chains = previous.chains;
            connection.honkRouting.chainComplete = true;
          }
          if (connection.honkRouting.ruleSource === "unknown" && previous.honkRouting.ruleSource !== "unknown") {
            connection.rule = previous.rule;
            connection.rulePayload = previous.rulePayload;
            connection.honkRouting.ruleSource = previous.honkRouting.ruleSource;
          }
        }
      }
      current.set(connection.id, connection);
    }
    recentEvidence = current;
    return snapshot;
  };
}
