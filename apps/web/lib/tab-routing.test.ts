import { describe, expect, it } from "vitest";
import {
  buildTabQuery,
  resolveSubView,
  resolveTab,
} from "@/lib/tab-routing";

describe("tab-routing", () => {
  it("maps legacy tab ids onto the merged tabs", () => {
    expect(resolveTab("domains")).toEqual({ tab: "flow", flow: "domains" });
    expect(resolveTab("countries")).toEqual({ tab: "flow", flow: "regions" });
    expect(resolveTab("rules")).toEqual({ tab: "routing", routing: "rules" });
    expect(resolveTab("proxies")).toEqual({ tab: "routing", routing: "proxies" });
    expect(resolveTab("diagnostics")).toEqual({
      tab: "gateway",
      gateway: "diagnostics",
    });
    expect(resolveTab("network")).toEqual({ tab: "overview" });
  });

  it("falls back to overview for unknown and prototype keys", () => {
    expect(resolveTab(null)).toEqual({ tab: "overview" });
    expect(resolveTab("")).toEqual({ tab: "overview" });
    expect(resolveTab("does-not-exist")).toEqual({ tab: "overview" });
    // Plain object lookups would return Object.prototype members here.
    for (const key of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      const target = resolveTab(key);
      expect(target).toEqual({ tab: "overview" });
      expect(buildTabQuery(target)).toBe("tab=overview");
    }
  });

  it("narrows sub-views per tab and ignores mismatched ones", () => {
    const flow = resolveTab("flow");
    expect(resolveSubView(flow, "ip")).toEqual({ tab: "flow", flow: "ip" });
    expect(resolveSubView(flow, "rules")).toEqual(flow);
    expect(resolveSubView(flow, null)).toEqual(flow);
  });

  it("restores device detail links and ignores inactive subviews", () => {
    const target = resolveSubView(resolveTab("devices"), "details");
    expect(buildTabQuery({ ...target, flow: "ip", gateway: "health" })).toBe("tab=devices&view=details");
    expect(buildTabQuery({ ...target, tab: "overview" })).toBe("tab=overview");
    expect(resolveSubView(resolveTab("devices"), "ip")).toEqual({ tab: "devices" });
  });

  it("round-trips the current selection through the query string", () => {
    expect(buildTabQuery({ tab: "routing", routing: "proxies" })).toBe(
      "tab=routing&view=proxies",
    );
    expect(buildTabQuery({ tab: "devices" })).toBe("tab=devices");
  });
});
