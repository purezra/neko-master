import { describe, expect, it } from "vitest";
import { filterNavLeaves, pushNavHistory } from "@/lib/nav-search";

describe("nav search", () => {
  it("matches chinese and english names", () => {
    expect(filterNavLeaves("错误")).toEqual(["errors"]);
    expect(filterNavLeaves("domain")).toEqual(["domains"]);
    expect(filterNavLeaves("")).toEqual([]);
  });

  it("keeps the latest pick first and drops duplicates", () => {
    expect(pushNavHistory(["domains", "rules"], "errors")).toEqual(["errors", "domains", "rules"]);
    expect(pushNavHistory(["domains", "rules"], "rules")).toEqual(["rules", "domains"]);
    expect(pushNavHistory(["a", "b", "c", "d", "e", "f", "g", "h"], "z")).toHaveLength(8);
    expect(pushNavHistory(["a", "b", "c", "d", "e", "f", "g", "h"], "z")[0]).toBe("z");
  });
});
