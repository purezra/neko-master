import { describe, expect, it, vi } from "vitest";
import { createDaeSnapshotReader, daeGet, getHonkOutbounds, normalizeDaeConnections, parseHonkConnectionsSnapshot, parseHonkGroups, parseHonkNodesPage, parseHonkProvidersPage, parseHonkRuntimeUsage, parseHonkTrafficHistory } from "./dae-api.js";
import { buildRuleName } from "./rule-name.js";

const names = new Map([["g_web", "Web"], ["n_node", "Node A"]]);
const tcp = {
  id: "connection-1",
  src: "[::ffff:192.168.1.15]:31337",
  dst: "[2001:db8::5]:443",
  domain: "example.org",
  outbound: "Web",
  chain: ["g_web", "n_node"],
  started_at: "2026-11-30T01:00:00Z",
  upload_bytes: "123",
  download_bytes: "456",
  rule_expression: null,
};

describe("dae native snapshots", () => {
  it("keeps device addresses, counters and the top-level group in the existing format", () => {
    const { connections: [connection] } = normalizeDaeConnections({ tcp: [tcp], udp: [] }, names);
    expect(connection).toMatchObject({
      id: tcp.id, start: tcp.started_at, chains: ["Node A", "Web"], upload: 123, download: 456,
      metadata: {
        network: "tcp", sourceIP: "192.168.1.15", sourcePort: "31337",
        destinationIP: "2001:db8::5", destinationPort: "443", host: "example.org",
      },
      rule: "Web", rulePayload: "",
    });
    expect(buildRuleName(connection)).toBe("Web");
  });

  it("keeps unmetered connections visible without adding traffic", () => {
    const { connections } = normalizeDaeConnections({
      tcp: [null, { ...tcp, src: "bad address" }],
      udp: [{ ...tcp, outbound: "direct", chain: [], upload_bytes: null, download_bytes: null }],
    }, names);
    expect(connections).toHaveLength(1);
    expect(connections[0]).toMatchObject({
      chains: ["DIRECT"], upload: 0, download: 0, metadata: { network: "udp" },
    });
  });

  it("rejects incomplete snapshots instead of treating hidden connections as closed", () => {
    expect(() => normalizeDaeConnections({ tcp: [tcp], udp: [], truncated: true }, names))
      .toThrow("Truncated dae connections snapshot");
    expect(() => normalizeDaeConnections({}, names)).toThrow("Invalid dae connections snapshot");
  });
});

it("shares a Honk login across full snapshots and inventory, then renews an invalidated session", async () => {
  let logins = 0;
  const upstream = vi.fn(async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/auth/login")) {
      expect(JSON.parse(String(init?.body))).toEqual({ username: "admin", password: "pass:word" });
      return Response.json({ token: `session-${++logins}`, expires_at: new Date(Date.now() + 60_000).toISOString() });
    }
    const auth = new Headers(init?.headers).get("Authorization");
    if (pathname.endsWith("/flows")) return Response.json({ flows: [] });
    if (pathname.endsWith("/connections")) {
      expect(searchParams.get("detail")).toBe("full");
      return Response.json({ tcp: [], udp: [tcp] });
    }
    if (pathname.endsWith("/groups")) return Response.json([]);
    if (pathname.endsWith("/nodes")) return Response.json({ nodes: [], next_cursor: null });
    return auth === "Bearer session-1" ? new Response(null, { status: 401 }) : Response.json({ ok: true });
  });
  vi.stubGlobal("fetch", upstream);
  try {
    const gateway = { url: "http://honk.test", token: "admin:pass:word", type: "honk" as const };
    const reader = createDaeSnapshotReader(gateway);
    const signal = new AbortController().signal;
    const [snapshot] = await Promise.all([reader(signal), reader(signal)]);
    expect(snapshot.connections[0]).toMatchObject({ upload: 123, metadata: { type: "honk", network: "udp" } });
    expect(upstream.mock.calls.filter(([url]) => url.endsWith("/flows?limit=1"))).toHaveLength(1);
    expect(logins).toBe(1);
    expect(await Promise.all([daeGet(gateway, "version"), daeGet(gateway, "version")]))
      .toEqual([{ ok: true }, { ok: true }]);
    expect(logins).toBe(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps observed Honk routing evidence after eviction and clears it on engine restart", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(60_000);
  const captured = {
    ...tcp, rule_expression: "domain(suffix:example.org)", rule_source: "recomputed",
  };
  const unknown = { ...captured, chain: [], started_at: null, rule_expression: null, rule_source: "unknown" };
  const snapshots = [
    { instance_id: "one", tcp: [captured], udp: [] },
    { instance_id: "one", tcp: [{ ...unknown, download_bytes: "500" }], udp: [] },
    { instance_id: "two", tcp: [unknown], udp: [] },
  ];
  const fetch = vi.fn(async (url: string) => {
    if (url.includes("/groups")) return Response.json([{ id: "g_web", name: "Web", policy: { kind: "score" } }]);
    if (url.includes("/nodes?")) return Response.json({ nodes: [{ id: "n_node", name: "Node A", group_ids: ["g_web"] }] });
    if (url.includes("/flows?")) return Response.json({ flows: [] });
    return Response.json(snapshots.shift());
  });
  vi.stubGlobal("fetch", fetch);
  try {
    const reader = createDaeSnapshotReader({ url: "http://routing.test", type: "honk" });
    const signal = new AbortController().signal;
    const expected = { chains: ["Node A", "Web"], honkRouting: { chainComplete: true, ruleSource: "recomputed" } };
    expect((await reader(signal)).connections[0]).toMatchObject(expected);
    now.mockReturnValue(89_000);
    expect((await reader(signal)).connections[0]).toMatchObject({ ...expected, download: 500, start: tcp.started_at });
    expect(fetch.mock.calls.filter(([url]) => url.includes("/flows?"))).toHaveLength(1);
    now.mockReturnValue(90_000);
    expect((await reader(signal)).connections[0]).toMatchObject({
      chains: ["Web"], honkRouting: { chainComplete: false, ruleSource: "unknown" }, start: "",
    });
    expect(fetch.mock.calls.filter(([url]) => url.includes("/flows?"))).toHaveLength(2);
  } finally {
    now.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("does not attribute Honk bytes to an intermediate group when no leaf was observed", () => {
  const { connections: [connection] } = normalizeDaeConnections({
    tcp: [{ ...tcp, chain: ["g_web", "g_intermediate"], rule_expression: "domain(example.org)" }],
    udp: [],
  }, new Map([...names, ["g_intermediate", "Nested"]]), "honk", new Set(["n_node"]));

  expect(connection.chains).toEqual(["Web"]);
  expect(buildRuleName(connection)).toBe("Web");
});


describe("Honk native API parsers", () => {
  it("parses provider quota metadata, node subscription tags and group selections", () => {
    expect(parseHonkProvidersPage({
      providers: [{
        id: "p1", name: "Airport1", kind: "subscription", status: "ok", node_count: 2,
        updated_at: "2026-12-20T10:00:00Z", expires_at: "2027-02-24T00:00:00Z",
        traffic: { upload_bytes: "10", download_bytes: "20", total_bytes: "1000" }, url_redacted: "https://example.test/sub",
      }],
      next_cursor: null,
    })).toEqual([{
      id: "p1", name: "Airport1", kind: "subscription", status: "ok", node_count: 2,
      updated_at: "2026-12-20T10:00:00Z", expires_at: "2027-02-24T00:00:00Z",
      traffic: { upload_bytes: "10", download_bytes: "20", total_bytes: "1000" }, url_redacted: "https://example.test/sub",
    }]);
    expect(() => parseHonkProvidersPage({ providers: [{ id: "p", name: "x", kind: "subscription", status: "ok", node_count: -1 }] }))
      .toThrow("Invalid Honk provider response");
    expect(parseHonkProvidersPage({ providers: [{ id: "p", name: "x", kind: "subscription", status: "ok", node_count: 0, updated_at: null, expires_at: null, traffic: null }] })[0].traffic).toBeNull();
    expect(parseHonkNodesPage({ nodes: [{ id: "n1", name: "HK 01", protocol: "vless", subscription_tag: "Airport1", provider_id: "p1", group_ids: ["g1"] }] }))
      .toEqual([{ id: "n1", name: "HK 01", protocol: "vless", subscription_tag: "Airport1", provider_id: "p1", group_ids: ["g1"] }]);
    expect(() => parseHonkNodesPage({ nodes: [{ id: "n1", name: "HK", group_ids: [1] }] })).toThrow("Invalid Honk node response");
    expect(parseHonkGroups([{ id: "g1", name: "proxy", exit: "node", selection: { tcp_member_id: "n1", udp_member_id: null } }]))
      .toEqual([{ id: "g1", name: "proxy", exit: "node", selection: { tcp_member_id: "n1", udp_member_id: null } }]);
    // Honk v0.1.0-beta.7 omits exit/member_count/policy on groups returned by /groups.
    expect(parseHonkGroups([{ id: "g2", name: "google", member_count: 55, policy: { kind: "selector" }, selection: { tcp_member_id: "g1", udp_member_id: "g1" } }]))
      .toEqual([{ id: "g2", name: "google", exit: null, selection: { tcp_member_id: "g1", udp_member_id: "g1" } }]);
  });

  it("parses runtime usage, traffic history and full-detail connection snapshots", () => {
    const usage = {
      observed_at: "2026-12-20T10:00:00Z", granularity: "day", tz_offset_minutes: 480, retention_days: 90,
      buckets: [{ bucket_start: "2026-12-20T00:00:00Z", date: "2026-12-20", upload_bytes: "100", download_bytes: "200" }],
    };
    expect(parseHonkRuntimeUsage(usage)).toEqual(usage);
    expect(() => parseHonkRuntimeUsage({ ...usage, granularity: "week" })).toThrow("Invalid Honk runtime usage response");
    const history = {
      observed_at: "2026-12-20T10:00:00Z", window_seconds: 60, sampled_every_seconds: 1,
      peak_upload_bytes_per_second: "5", peak_download_bytes_per_second: null,
      samples: [{ sampled_at: "2026-12-20T09:59:59Z", upload_bytes_per_second: "5", download_bytes_per_second: null, connections: 2 }],
    };
    expect(parseHonkTrafficHistory(history)).toEqual(history);
    // The beta.7 response has no peak fields; absent peaks must not reject it.
    const minimalHistory = {
      observed_at: "2026-12-20T10:00:00Z", window_seconds: 60, sampled_every_seconds: 12,
      samples: [{ sampled_at: "2026-12-20T09:59:59Z", upload_bytes_per_second: "5", download_bytes_per_second: null, connections: 2 }],
    };
    expect(parseHonkTrafficHistory(minimalHistory)).toEqual({
      ...minimalHistory, peak_upload_bytes_per_second: null, peak_download_bytes_per_second: null,
    });
    expect(() => parseHonkTrafficHistory({ ...history, samples: [{ sampled_at: "bad", upload_bytes_per_second: "1" }] }))
      .toThrow("Invalid Honk traffic history sample");
    const snapshot = parseHonkConnectionsSnapshot({
      observed_at: "2026-12-20T10:00:00Z", instance_id: "inst-1", visibility: "full", truncated: false,
      tcp: [{ id: "c1", outbound: "gemini", chain: ["g1", "n1"], chain_source: "evaluation", started_at: "2026-12-20T09:59:00Z", upload_bytes: "10", download_bytes: "20" }],
      udp: [{ id: "c2", outbound: null, chain: [], chain_source: "unknown", started_at: null, upload_bytes: null, download_bytes: "0" }],
    });
    expect(snapshot).toMatchObject({ instanceId: "inst-1", visibility: "full", truncated: false });
    expect(snapshot.rows).toEqual([
      { id: "c1", outbound: "gemini", chainIds: ["g1", "n1"], chainSource: "evaluation", startedAt: "2026-12-20T09:59:00Z", uploadBytes: "10", downloadBytes: "20" },
      { id: "c2", outbound: "", chainIds: [], chainSource: "unknown", startedAt: null, uploadBytes: null, downloadBytes: "0" },
    ]);
    expect(() => parseHonkConnectionsSnapshot({ tcp: [], udp: [{ id: "x", outbound: null, chain: [], upload_bytes: "bad" }] }))
      .toThrow("Invalid Honk connection");
    expect(() => parseHonkConnectionsSnapshot({ tcp: [] })).toThrow("Invalid Honk connections snapshot");
  });

  it("accepts optional Honk outbound errors and rejects malformed counters", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      counter_since: "2026-12-20T10:00:00Z", observed_at: "2026-12-20T10:00:10Z",
      outbounds: [{ name: "direct", kind: "builtin", active_connections: 1, total_connections: "2", upload_bytes: "3", download_bytes: "4", errors: "0" }],
    })));
    try {
      await expect(getHonkOutbounds({ url: "http://honk.test", type: "honk" })).resolves.toMatchObject({ outbounds: [{ errors: "0" }] });
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({
        counter_since: null, observed_at: "2026-12-20T10:00:10Z",
        outbounds: [{ name: "x", kind: "node", active_connections: 0, total_connections: "2", upload_bytes: "-1", download_bytes: "4" }],
      })));
      await expect(getHonkOutbounds({ url: "http://honk.test", type: "honk" })).rejects.toThrow("Invalid Honk outbound counters");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
