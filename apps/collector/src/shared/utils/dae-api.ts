import { isIP } from "node:net";
import { buildGatewayHeaders, getGatewayBaseUrl } from "@neko-master/shared";
import type { Connection, ConnectionsData } from "@neko-master/shared";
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

export function normalizeDaeConnections(
  data: unknown, names: ReadonlyMap<string, string>, type: "dae" | "honk" = "dae",
): ConnectionsData {
  if (!data || typeof data !== "object" || !("tcp" in data) || !Array.isArray(data.tcp)
    || !("udp" in data) || !Array.isArray(data.udp)) {
    throw new Error("Invalid dae connections snapshot");
  }
  if ("truncated" in data && data.truncated === true) {
    throw new Error("Truncated dae connections snapshot");
  }
  const connections: Connection[] = [];
  for (const [network, rows] of [["tcp", data.tcp], ["udp", data.udp]] as const) {
    for (const row of rows) {
      if (!row || typeof row.id !== "string" || !row.id || typeof row.outbound !== "string" || !row.outbound) continue;
      const src = parseAddress(row.src);
      const dst = parseAddress(row.dst);
      if (!src || !dst) continue;
      const outbound = outboundName(row.outbound);
      const chainIds: unknown[] = Array.isArray(row.chain) ? row.chain : [];
      const chains = chainIds
        .flatMap(id => {
          const name = typeof id === "string" ? names.get(id) : undefined;
          return name ? [name] : [];
        })
        .reverse()
        .filter(name => name !== outbound);
      chains.push(outbound);
      const rule = typeof row.rule_expression === "string" && row.rule_expression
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
  return { connections, uploadTotal: 0, downloadTotal: 0 };
}

export function createDaeSnapshotReader(gateway: NativeGateway) {
  let names: ReadonlyMap<string, string> = new Map();
  let refreshAt = 0;
  return async (signal: AbortSignal): Promise<ConnectionsData> => {
    const detail = gateway.type === "honk" ? "&detail=full" : "";
    const data = await daeGet(gateway, `connections?type=all&limit=1000${detail}`, signal);
    if (Date.now() >= refreshAt) {
      try {
        names = (await getDaeInventory(gateway, signal)).names;
        refreshAt = Date.now() + 60_000;
      } catch (error) {
        if (signal.aborted) throw error;
        refreshAt = Date.now() + 10_000;
        console.warn(`[${gateway.type ?? "dae"}] Failed to resolve proxy names:`, error);
      }
    }
    return normalizeDaeConnections(data, names, gateway.type);
  };
}
