import { describe, expect, it } from "vitest";
import { NAV_GROUPS, NAV_LEAVES, activeLeaf, isLeafActive, leafGroupId, leafTarget } from "@/lib/nav-catalog";
import { resolveTab } from "@/lib/tab-routing";

describe("nav catalog", () => {
  it("points every leaf at a real dashboard view", () => {
    const expected: Record<string, ReturnType<typeof resolveTab>> = {
      overview: { tab: "overview" },
      domains: { tab: "flow", flow: "domains" },
      ip: { tab: "flow", flow: "ip" },
      regions: { tab: "flow", flow: "regions" },
      services: { tab: "flow", flow: "services" },
      comparison: { tab: "comparison" },
      devices: { tab: "devices" },
      rules: { tab: "routing", routing: "rules" },
      proxies: { tab: "routing", routing: "proxies" },
      health: { tab: "gateway", gateway: "health" },
      diagnostics: { tab: "gateway", gateway: "diagnostics" },
      errors: { tab: "gateway", gateway: "errors" },
      quality: { tab: "gateway", gateway: "quality" },
      events: { tab: "gateway", gateway: "events" },
      system: { tab: "gateway", gateway: "system" },
      export: { tab: "export" },
    };
    expect(NAV_LEAVES.map((leaf) => leaf.id).sort()).toEqual(Object.keys(expected).sort());
    for (const leaf of NAV_LEAVES) {
      expect(leafTarget(leaf.id)).toEqual(expected[leaf.id]);
    }
  });

  it("gives every destination a single parent and an unambiguous active path", () => {
    const ids = NAV_GROUPS.flatMap(group => [...group.leaves]);
    expect(ids.sort()).toEqual(NAV_LEAVES.map(leaf => leaf.id).sort());
    for (const id of ids) {
      expect(activeLeaf(leafTarget(id))).toBe(id);
      expect(ids.filter(key => isLeafActive(key, leafTarget(id)))).toEqual([id]);
    }
  });

  it("keeps every grouped leaf in the catalog", () => {
    const ids = new Set(NAV_LEAVES.map((leaf) => leaf.id));
    for (const group of NAV_GROUPS) {
      for (const id of group.leaves) expect(ids.has(id)).toBe(true);
    }
  });

  it("highlights the matching sub-view and names its topical group", () => {
    expect(isLeafActive("domains", { tab: "flow", flow: "domains" })).toBe(true);
    expect(isLeafActive("ip", { tab: "flow", flow: "domains" })).toBe(false);
    expect(isLeafActive("overview", { tab: "overview" })).toBe(true);
    expect(leafGroupId("domains")).toBe("traffic");
    expect(leafGroupId("errors")).toBe("gateway");
  });
});
