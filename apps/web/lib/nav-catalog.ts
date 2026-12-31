import { resolveTab, type TabTarget } from "@/lib/tab-routing";

/** Leaf ids are the legacy tab ids `resolveTab` already understands. */
export const NAV_LEAVES = [
  { id: "overview", keywords: ["总览", "概览", "overview", "home"] },
  { id: "domains", keywords: ["域名", "domains", "domain"] },
  { id: "devices", keywords: ["设备", "devices", "device"] },
  { id: "rules", keywords: ["规则", "rules", "rule", "策略", "策略组"] },
  { id: "errors", keywords: ["错误", "错误日志", "errors", "error", "log"] },
  { id: "ip", keywords: ["ip", "地址"] },
  { id: "regions", keywords: ["地区", "国家", "regions", "countries", "country"] },
  { id: "comparison", keywords: ["时段对比", "对比", "comparison", "compare"] },
  { id: "proxies", keywords: ["代理", "proxies", "proxy", "节点"] },
  { id: "health", keywords: ["健康", "health"] },
  { id: "diagnostics", keywords: ["诊断", "连接诊断", "实时连接", "机场", "机场用量", "honk", "diagnostics", "connection", "live", "airport"] },
  { id: "services", keywords: ["服务用量", "应用", "services", "apps"] },
  { id: "quality", keywords: ["网络质量", "检测", "延迟", "quality", "latency"] },
  { id: "events", keywords: ["事件", "异常", "时间线", "events", "timeline"] },
  { id: "system", keywords: ["系统资源", "接口", "路由器", "wan", "system", "telemetry"] },
  { id: "export", keywords: ["导出", "导出数据", "export"] },
] as const;

export type NavLeafId = (typeof NAV_LEAVES)[number]["id"];

export const NAV_GROUPS = [
  { id: "workspace", leaves: ["overview", "devices", "comparison", "export"] },
  { id: "traffic", leaves: ["domains", "ip", "regions", "services"] },
  { id: "routing", leaves: ["rules", "proxies"] },
  { id: "gateway", leaves: ["health", "diagnostics", "quality", "events", "system", "errors"] },
] as const;

export type NavGroupId = (typeof NAV_GROUPS)[number]["id"];

const LEAF_IDS = new Set<string>(NAV_LEAVES.map((leaf) => leaf.id));

export function isNavLeafId(id: string): id is NavLeafId {
  return LEAF_IDS.has(id);
}

export function leafTarget(id: string): TabTarget {
  return resolveTab(id);
}

/** Each dashboard destination has exactly one parent. */
export function isLeafActive(id: string, active: TabTarget): boolean {
  const target = resolveTab(id);
  if (target.tab !== active.tab) return false;
  if (target.flow) return target.flow === active.flow;
  if (target.routing) return target.routing === active.routing;
  if (target.gateway) return target.gateway === active.gateway;
  return true;
}

export function leafGroupId(id: NavLeafId): NavGroupId {
  return NAV_GROUPS.find(group => group.leaves.some(leaf => leaf === id))!.id;
}

export function activeLeaf(target: TabTarget): NavLeafId {
  switch (target.tab) {
    case "flow": return target.flow ?? "domains";
    case "routing": return target.routing ?? "rules";
    case "gateway": return target.gateway ?? "health";
    default: return target.tab;
  }
}
