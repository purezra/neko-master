import { describe, expect, it, vi } from "vitest";
import { createDaeSnapshotReader, daeGet, normalizeDaeConnections } from "./dae-api.js";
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
    expect(logins).toBe(1);
    expect(await Promise.all([daeGet(gateway, "version"), daeGet(gateway, "version")]))
      .toEqual([{ ok: true }, { ok: true }]);
    expect(logins).toBe(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
