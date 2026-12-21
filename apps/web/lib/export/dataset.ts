import type {
  CountryStats,
  DeviceStats,
  DeviceTrafficDetail,
  DomainStats,
  EntityChainStatRow,
  IPStats,
  ProxyStats,
  RuleStats,
  StatsSummary,
} from "@neko-master/shared";
import type { TimeRange } from "@/lib/api";
import { getLocalizedCountryName } from "@/lib/i18n-country";
import { parseApiTimestamp } from "@/lib/utils";

export const EXPORT_DATASET_IDS = [
  "summary",
  "domains",
  "ips",
  "domainChains",
  "ipChains",
  "rules",
  "countries",
  "proxies",
  "devices",
  "deviceDetails",
] as const;

export type ExportDatasetId = (typeof EXPORT_DATASET_IDS)[number];

export const EXPORT_TOP_N_OPTIONS = [10, 20, 50, 100, 200] as const;

export type ExportTopN = (typeof EXPORT_TOP_N_OPTIONS)[number];

export const EXPORT_DEVICE_DETAIL_LIMIT_OPTIONS = [100, 200, 500, "all"] as const;

export type ExportDeviceDetailLimit = (typeof EXPORT_DEVICE_DETAIL_LIMIT_OPTIONS)[number];

export type ExportColumnKind = "text" | "number" | "bytes" | "datetime";

export interface ExportColumn {
  key: string;
  label: { zh: string; en: string };
  kind?: ExportColumnKind;
}

export type ExportCellValue = string | number | Date | null;

export interface ExportDataset {
  id: ExportDatasetId;
  label: { zh: string; en: string };
  columns: ExportColumn[];
  rows: Array<Record<string, ExportCellValue>>;
  /** Rows whose mixed-type summary value is a byte count. */
  byteRows?: number[];
}

export interface ExportSourceData {
  summary?: StatsSummary | null;
  countries: CountryStats[];
  rules: RuleStats[];
  proxies: ProxyStats[];
  devices: DeviceStats[];
  domains: DomainStats[];
  ips: IPStats[];
  domainChains?: EntityChainStatRow[];
  ipChains?: EntityChainStatRow[];
  ruleChains?: EntityChainStatRow[];
  deviceDetails?: DeviceTrafficDetail[];
}

export interface BuildExportDatasetsParams {
  sources: ExportSourceData;
  enabled: Partial<Record<ExportDatasetId, boolean>>;
  topN: number;
  timeRange: TimeRange;
  backendName: string;
  locale: string;
  deviceDetailLimit?: number | "all";
}

const COUNTRY_COLUMN: ExportColumn = {
  key: "countryName",
  label: { zh: "国家/地区", en: "Country/Region" },
};

const TOTAL_BYTES_COLUMN: ExportColumn = {
  key: "totalBytes",
  label: { zh: "总流量", en: "Total Traffic" },
  kind: "bytes",
};

const DOWNLOAD_BYTES_COLUMN: ExportColumn = {
  key: "downloadBytes",
  label: { zh: "下载", en: "Download" },
  kind: "bytes",
};

const UPLOAD_BYTES_COLUMN: ExportColumn = {
  key: "uploadBytes",
  label: { zh: "上传", en: "Upload" },
  kind: "bytes",
};

const CONNECTIONS_COLUMN: ExportColumn = {
  key: "connections",
  label: { zh: "连接数", en: "Connections" },
  kind: "number",
};

const LAST_SEEN_COLUMN: ExportColumn = {
  key: "lastSeen",
  label: { zh: "最后活动", en: "Last Seen" },
  kind: "datetime",
};

const MAIN_CHAIN_COLUMN: ExportColumn = {
  key: "mainChain",
  label: { zh: "主要代理链", en: "Main Proxy Chain" },
};

const CHAIN_COUNT_COLUMN: ExportColumn = {
  key: "chainCount",
  label: { zh: "代理链数", en: "Proxy Chains" },
  kind: "number",
};

export function getDatasetLabel(
  dataset: ExportDataset,
  locale: string,
): string {
  return locale.startsWith("zh") ? dataset.label.zh : dataset.label.en;
}

export function getColumnLabel(column: ExportColumn, locale: string): string {
  return locale.startsWith("zh") ? column.label.zh : column.label.en;
}

function totalOf(stats: {
  totalUpload: number;
  totalDownload: number;
}): number {
  return stats.totalUpload + stats.totalDownload;
}

function byTotalDesc<T extends { totalUpload: number; totalDownload: number }>(
  rows: T[],
): T[] {
  return [...rows].sort((a, b) => totalOf(b) - totalOf(a));
}

function takeTop<T>(rows: T[], topN: number): T[] {
  return rows.slice(0, Math.max(0, topN));
}

function compactList(values: string[] | undefined, limit = 5): string {
  const list = (values ?? []).filter(Boolean);
  if (list.length <= limit) return list.join(", ");
  return `${list.slice(0, limit).join(", ")} … (+${list.length - limit})`;
}

function chainForEntity(
  breakdown: EntityChainStatRow[] | undefined,
  entity: string,
  fallbackChains: string[] = [],
): { mainChain: string; chainCount: number } {
  const matching = (breakdown ?? []).filter(row => row.entity === entity);
  if (matching.length) {
    const sorted = [...matching].sort((a, b) =>
      totalOf(b) - totalOf(a) || a.chain.localeCompare(b.chain));
    return { mainChain: sorted[0].chain, chainCount: matching.length };
  }
  return { mainChain: fallbackChains[0] ?? "", chainCount: fallbackChains.length };
}

function buildChainDetailRows(
  breakdown: EntityChainStatRow[] | undefined,
  limit: number,
): Array<Record<string, ExportCellValue>> {
  const list = breakdown ?? [];
  const totals = new Map<string, number>();
  for (const row of list) {
    totals.set(row.entity, (totals.get(row.entity) ?? 0) + totalOf(row));
  }
  const entityOrder = new Map(
    [...totals.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, Math.max(0, limit))
      .map(([entity], index) => [entity, index]),
  );
  return list
    .filter(row => entityOrder.has(row.entity))
    .sort((a, b) =>
      (entityOrder.get(a.entity)! - entityOrder.get(b.entity)!) ||
      totalOf(b) - totalOf(a) ||
      a.chain.localeCompare(b.chain))
    .map(row => ({
      entity: row.entity,
      chain: row.chain,
      totalBytes: totalOf(row),
      downloadBytes: row.totalDownload,
      uploadBytes: row.totalUpload,
      connections: row.totalConnections,
      lastSeen: row.lastSeen ? parseApiTimestamp(row.lastSeen) : null,
    }));
}

function buildSummaryDataset(
  summary: StatsSummary | null | undefined,
  params: BuildExportDatasetsParams,
): ExportDataset {
  const rows: Array<Record<string, ExportCellValue>> = [];
  const byteRows: number[] = [];
  const push = (label: ExportColumn["label"], value: ExportCellValue, bytes = false) => {
    if (bytes) byteRows.push(rows.length);
    rows.push({
      metric: params.locale.startsWith("zh") ? label.zh : label.en,
      value,
    });
  };

  const totalDownload = summary?.totalDownload ?? 0;
  const totalUpload = summary?.totalUpload ?? 0;
  const totalTraffic = totalDownload + totalUpload;
  const zh = params.locale.startsWith("zh");
  const topN = Math.max(0, params.topN);

  push({ zh: "网关", en: "Backend" }, params.backendName);
  push({ zh: "开始时间", en: "Start Time" }, new Date(params.timeRange.start));
  push({ zh: "结束时间（不含）", en: "End Time (exclusive)" }, new Date(params.timeRange.end));
  push({ zh: "总下载", en: "Total Download" }, totalDownload, true);
  push({ zh: "总上传", en: "Total Upload" }, totalUpload, true);
  push({ zh: "总流量", en: "Total Traffic" }, totalTraffic, true);
  push({ zh: "总连接数", en: "Total Connections" }, summary?.totalConnections ?? 0);
  push({ zh: "独立域名", en: "Unique Domains" }, summary?.totalDomains ?? 0);
  push({ zh: "独立 IP", en: "Unique IPs" }, summary?.totalIPs ?? 0);
  push({ zh: "代理节点", en: "Proxies" }, summary?.totalProxies ?? 0);
  push({ zh: "规则数", en: "Rules" }, summary?.totalRules ?? 0);

  const pushTopCoverage = (
    zhLabel: string,
    enLabel: string,
    items: Array<{ totalUpload: number; totalDownload: number }>,
    totalCount: number | undefined,
  ) => {
    if (!items.length || !totalCount || totalCount <= topN || totalTraffic <= 0) return;
    const topBytes = takeTop(byTotalDesc(items), topN).reduce((sum, item) => sum + totalOf(item), 0);
    const share = totalTraffic > 0 ? (topBytes / totalTraffic) * 100 : 0;
    push({ zh: `${zhLabel} Top ${topN} 合计`, en: `${enLabel} Top ${topN} Sum` }, topBytes, true);
    push({ zh: `${zhLabel} Top ${topN} 占比`, en: `${enLabel} Top ${topN} Share` }, `${share.toFixed(1)}%`);
  };

  pushTopCoverage(zh ? "域名" : "Domains", "Domains", params.sources.domains, summary?.totalDomains);
  pushTopCoverage(zh ? "IP" : "IPs", "IPs", params.sources.ips, summary?.totalIPs);
  pushTopCoverage(zh ? "规则" : "Rules", "Rules", params.sources.rules, summary?.totalRules);
  pushTopCoverage(zh ? "代理" : "Proxies", "Proxies", params.sources.proxies, summary?.totalProxies);

  return {
    id: "summary",
    byteRows,
    label: { zh: "汇总", en: "Summary" },
    columns: [
      { key: "metric", label: { zh: "指标", en: "Metric" } },
      { key: "value", label: { zh: "数值", en: "Value" } },
    ],
    rows,
  };
}

function limitDeviceDetails(
  details: DeviceTrafficDetail[],
  limit: number | "all" | undefined,
): DeviceTrafficDetail[] {
  const grouped = new Map<string, DeviceTrafficDetail[]>();
  for (const item of details) {
    const key = item.sourceIP || "";
    const list = grouped.get(key) ?? [];
    list.push(item);
    grouped.set(key, list);
  }
  const devices = [...grouped.entries()].map(([sourceIP, rows]) => {
    const sortedRows = [...rows].sort((a, b) =>
      totalOf(b) - totalOf(a) ||
      (a.domain || "").localeCompare(b.domain || "") ||
      (a.ip || "").localeCompare(b.ip || "") ||
      a.chain.localeCompare(b.chain));
    const total = rows.reduce((sum, row) => sum + totalOf(row), 0);
    return { sourceIP, rows: sortedRows, total };
  }).sort((a, b) => b.total - a.total || a.sourceIP.localeCompare(b.sourceIP));

  return devices.flatMap(device =>
    limit && limit !== "all" ? device.rows.slice(0, limit) : device.rows);
}

export function buildExportDatasets(
  params: BuildExportDatasetsParams,
): ExportDataset[] {
  const { sources, enabled, topN, locale } = params;
  const datasets: ExportDataset[] = [];

  if (enabled.summary) {
    datasets.push(buildSummaryDataset(sources.summary, params));
  }

  const sortedDomains = byTotalDesc(sources.domains);
  const topDomains = takeTop(sortedDomains, topN);

  if (enabled.domains) {
    const rows = topDomains.map((item) => {
      const chain = chainForEntity(sources.domainChains, item.domain, item.chains ?? []);
      return {
        domain: item.domain,
        totalBytes: totalOf(item),
        downloadBytes: item.totalDownload,
        uploadBytes: item.totalUpload,
        connections: item.totalConnections,
        rules: item.rules?.join(", ") ?? "",
        mainChain: chain.mainChain,
        chainCount: chain.chainCount,
        ipCount: item.ips?.length ?? 0,
        lastSeen: item.lastSeen ? parseApiTimestamp(item.lastSeen) : null,
      };
    });
    datasets.push({
      id: "domains",
      label: { zh: "热门域名", en: "Top Domains" },
      columns: [
        { key: "domain", label: { zh: "域名", en: "Domain" } },
        TOTAL_BYTES_COLUMN,
        DOWNLOAD_BYTES_COLUMN,
        UPLOAD_BYTES_COLUMN,
        CONNECTIONS_COLUMN,
        { key: "rules", label: { zh: "规则", en: "Rules" } },
        MAIN_CHAIN_COLUMN,
        CHAIN_COUNT_COLUMN,
        { key: "ipCount", label: { zh: "IP 数", en: "IP Count" }, kind: "number" },
        LAST_SEEN_COLUMN,
      ],
      rows,
    });
  }

  const sortedIps = byTotalDesc(sources.ips);
  const topIps = takeTop(sortedIps, topN);

  if (enabled.ips) {
    const rows = topIps.map((item) => {
      const chain = chainForEntity(sources.ipChains, item.ip, item.chains ?? []);
      const geoName = item.geoIP
        ? (locale.startsWith("zh")
          ? (getLocalizedCountryName(item.geoIP.countryCode, locale) || item.geoIP.countryName)
          : (item.geoIP.countryName || getLocalizedCountryName(item.geoIP.countryCode, locale)))
        : "";
      return {
        ip: item.ip,
        totalBytes: totalOf(item),
        downloadBytes: item.totalDownload,
        uploadBytes: item.totalUpload,
        connections: item.totalConnections,
        countryName: geoName ?? "",
        city: item.geoIP?.city ?? "",
        asOrganization: item.geoIP?.asOrganization ?? item.asn ?? "",
        domains: compactList(item.domains, 5),
        mainChain: chain.mainChain,
        chainCount: chain.chainCount,
        lastSeen: item.lastSeen ? parseApiTimestamp(item.lastSeen) : null,
      };
    });
    datasets.push({
      id: "ips",
      label: { zh: "热门 IP", en: "Top IPs" },
      columns: [
        { key: "ip", label: { zh: "IP 地址", en: "IP Address" } },
        TOTAL_BYTES_COLUMN,
        DOWNLOAD_BYTES_COLUMN,
        UPLOAD_BYTES_COLUMN,
        CONNECTIONS_COLUMN,
        COUNTRY_COLUMN,
        { key: "city", label: { zh: "城市", en: "City" } },
        { key: "asOrganization", label: { zh: "AS 组织", en: "AS Organization" } },
        { key: "domains", label: { zh: "关联域名", en: "Domains" } },
        MAIN_CHAIN_COLUMN,
        CHAIN_COUNT_COLUMN,
        LAST_SEEN_COLUMN,
      ],
      rows,
    });
  }

  if (enabled.domainChains) {
    const rows = buildChainDetailRows(sources.domainChains, topN).map(row => ({
      domain: row.entity,
      chain: row.chain,
      totalBytes: row.totalBytes,
      downloadBytes: row.downloadBytes,
      uploadBytes: row.uploadBytes,
      connections: row.connections,
      lastSeen: row.lastSeen,
    }));
    datasets.push({
      id: "domainChains",
      label: { zh: "域名 × 代理链明细", en: "Domain × Proxy Chain Details" },
      columns: [
        { key: "domain", label: { zh: "域名", en: "Domain" } },
        { key: "chain", label: { zh: "代理链", en: "Proxy Chain" } },
        TOTAL_BYTES_COLUMN,
        DOWNLOAD_BYTES_COLUMN,
        UPLOAD_BYTES_COLUMN,
        CONNECTIONS_COLUMN,
        LAST_SEEN_COLUMN,
      ],
      rows,
    });
  }

  if (enabled.ipChains) {
    const rows = buildChainDetailRows(sources.ipChains, topN).map(row => ({
      ip: row.entity,
      chain: row.chain,
      totalBytes: row.totalBytes,
      downloadBytes: row.downloadBytes,
      uploadBytes: row.uploadBytes,
      connections: row.connections,
      lastSeen: row.lastSeen,
    }));
    datasets.push({
      id: "ipChains",
      label: { zh: "IP × 代理链明细", en: "IP × Proxy Chain Details" },
      columns: [
        { key: "ip", label: { zh: "IP 地址", en: "IP Address" } },
        { key: "chain", label: { zh: "代理链", en: "Proxy Chain" } },
        TOTAL_BYTES_COLUMN,
        DOWNLOAD_BYTES_COLUMN,
        UPLOAD_BYTES_COLUMN,
        CONNECTIONS_COLUMN,
        LAST_SEEN_COLUMN,
      ],
      rows,
    });
  }

  if (enabled.rules) {
    const rows = takeTop(byTotalDesc(sources.rules), topN).map((item) => {
      const chain = chainForEntity(sources.ruleChains, item.rule);
      return {
        rule: item.rule,
        mainChain: chain.chainCount ? chain.mainChain : item.finalProxy,
        chainCount: chain.chainCount ? chain.chainCount : (item.finalProxy ? 1 : 0),
        totalBytes: totalOf(item),
        downloadBytes: item.totalDownload,
        uploadBytes: item.totalUpload,
        connections: item.totalConnections,
        lastSeen: item.lastSeen ? parseApiTimestamp(item.lastSeen) : null,
      };
    });
    datasets.push({
      id: "rules",
      label: { zh: "规则流量", en: "Top Rules" },
      columns: [
        { key: "rule", label: { zh: "规则", en: "Rule" } },
        MAIN_CHAIN_COLUMN,
        CHAIN_COUNT_COLUMN,
        TOTAL_BYTES_COLUMN,
        DOWNLOAD_BYTES_COLUMN,
        UPLOAD_BYTES_COLUMN,
        CONNECTIONS_COLUMN,
        LAST_SEEN_COLUMN,
      ],
      rows,
    });
  }

  if (enabled.countries) {
    const rows = takeTop(byTotalDesc(sources.countries), topN).map((item) => ({
      countryName: locale.startsWith("zh")
        ? (getLocalizedCountryName(item.country || item.countryName, locale) || item.countryName)
        : (item.countryName || getLocalizedCountryName(item.country || item.countryName, locale)),
      countryCode: item.country,
      continent: item.continent,
      totalBytes: totalOf(item),
      downloadBytes: item.totalDownload,
      uploadBytes: item.totalUpload,
      connections: item.totalConnections,
      lastSeen: item.lastSeen ? parseApiTimestamp(item.lastSeen) : null,
    }));
    datasets.push({
      id: "countries",
      label: { zh: "热门地区", en: "Top Regions" },
      columns: [
        COUNTRY_COLUMN,
        { key: "countryCode", label: { zh: "地区代码", en: "Country Code" } },
        { key: "continent", label: { zh: "大洲", en: "Continent" } },
        TOTAL_BYTES_COLUMN,
        DOWNLOAD_BYTES_COLUMN,
        UPLOAD_BYTES_COLUMN,
        CONNECTIONS_COLUMN,
        LAST_SEEN_COLUMN,
      ],
      rows,
    });
  }

  if (enabled.proxies) {
    const rows = takeTop(byTotalDesc(sources.proxies), topN).map((item) => ({
      chain: item.chain,
      totalBytes: totalOf(item),
      downloadBytes: item.totalDownload,
      uploadBytes: item.totalUpload,
      connections: item.totalConnections,
      lastSeen: item.lastSeen ? parseApiTimestamp(item.lastSeen) : null,
    }));
    datasets.push({
      id: "proxies",
      label: { zh: "热门代理", en: "Top Proxies" },
      columns: [
        { key: "chain", label: { zh: "代理节点", en: "Proxy" } },
        TOTAL_BYTES_COLUMN,
        DOWNLOAD_BYTES_COLUMN,
        UPLOAD_BYTES_COLUMN,
        CONNECTIONS_COLUMN,
        LAST_SEEN_COLUMN,
      ],
      rows,
    });
  }

  if (enabled.devices) {
    const topDevices = takeTop(byTotalDesc(sources.devices), topN);
    const hasDisplayName = topDevices.some(item => (item.displayName ?? "").trim() !== "");
    const hasGroupName = topDevices.some(item => (item.groupName ?? "").trim() !== "");
    const rows = topDevices.map((item) => ({
      sourceIP: item.sourceIP,
      displayName: item.displayName ?? "",
      groupName: item.groupName ?? "",
      totalBytes: totalOf(item),
      downloadBytes: item.totalDownload,
      uploadBytes: item.totalUpload,
      connections: item.totalConnections,
      lastSeen: item.lastSeen ? parseApiTimestamp(item.lastSeen) : null,
    }));
    datasets.push({
      id: "devices",
      label: { zh: "设备使用统计", en: "Device Usage" },
      columns: [
        { key: "sourceIP", label: { zh: "设备 IP", en: "Device IP" } },
        ...(hasDisplayName ? [{ key: "displayName", label: { zh: "设备备注", en: "Device Name" } }] : []),
        ...(hasGroupName ? [{ key: "groupName", label: { zh: "分组", en: "Group" } }] : []),
        TOTAL_BYTES_COLUMN,
        DOWNLOAD_BYTES_COLUMN,
        UPLOAD_BYTES_COLUMN,
        CONNECTIONS_COLUMN,
        LAST_SEEN_COLUMN,
      ],
      rows,
    });
  }

  if (enabled.deviceDetails) {
    const details = limitDeviceDetails(sources.deviceDetails ?? [], params.deviceDetailLimit);
    const hasDisplayName = details.some(item => (item.displayName ?? "").trim() !== "");
    const hasGroupName = details.some(item => (item.groupName ?? "").trim() !== "");
    datasets.push({
      id: "deviceDetails",
      label: { zh: "设备访问明细", en: "Device Traffic Details" },
      columns: [
        { key: "sourceIP", label: { zh: "设备 IP", en: "Device IP" } },
        ...(hasDisplayName ? [{ key: "displayName", label: { zh: "设备备注", en: "Device Name" } }] : []),
        ...(hasGroupName ? [{ key: "groupName", label: { zh: "设备分组", en: "Device Group" } }] : []),
        { key: "domain", label: { zh: "域名", en: "Domain" } },
        { key: "ip", label: { zh: "目标 IP", en: "Destination IP" } },
        { key: "rule", label: { zh: "统计规则", en: "Statistics Rule" } },
        { key: "matchedRule", label: { zh: "原始命中规则", en: "Matched Rule" } },
        { key: "rulePayload", label: { zh: "规则参数", en: "Rule Payload" } },
        { key: "policyGroup", label: { zh: "策略组", en: "Policy Group" } },
        { key: "proxy", label: { zh: "出口代理", en: "Outbound Proxy" } },
        { key: "chain", label: { zh: "完整代理链", en: "Full Proxy Chain" } },
        TOTAL_BYTES_COLUMN, DOWNLOAD_BYTES_COLUMN, UPLOAD_BYTES_COLUMN, CONNECTIONS_COLUMN, LAST_SEEN_COLUMN,
      ],
      // Complete for the retained rows; per-device limit is applied above.
      rows: details.map(item => {
        const hops = item.chain.split(" > ").map(hop => hop.trim()).filter(Boolean);
        const matchedRuleRaw = (item.matchedRule ?? "").trim();
        const matchedRule = matchedRuleRaw.toLowerCase() === "honk"
          ? (item.rulePayload ?? "").trim()
          : matchedRuleRaw;
        const policyGroup = hops.length > 1 ? hops[hops.length - 1] : (hops[0] ?? "");
        return {
          sourceIP: item.sourceIP, displayName: item.displayName ?? "", groupName: item.groupName ?? "",
          domain: item.domain, ip: item.ip, rule: item.rule, matchedRule, rulePayload: item.rulePayload ?? "",
          policyGroup, proxy: hops[0] ?? "", chain: item.chain,
          totalBytes: totalOf(item), downloadBytes: item.totalDownload, uploadBytes: item.totalUpload,
          connections: item.totalConnections, lastSeen: item.lastSeen ? parseApiTimestamp(item.lastSeen) : null,
        };
      }),
    });
  }

  return datasets;
}
