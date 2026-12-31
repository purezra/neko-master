import { countsTowardTotal, honkBuiltin, type HonkUsageRow, type HonkUsageSource } from "@neko-master/shared";

type Entry = { backend: { id: number; name: string }; row: HonkUsageRow };
type FlowNode = { id: string; label: string; value: number; group?: string; entries: Entry[] };
type FlowLink = { source: string; target: string; value: number };

export function buildHonkFlow(
  entries: Entry[], source: HonkUsageSource, labels: { other: string; unknown: string; ambiguous: string; builtin: string },
  maxGroups = 18,
) {
  const rows = entries.filter(({ row }) => countsTowardTotal(row, source) && row.totalBytes > 0);
  const groupKey = ({ backend, row }: Entry) => JSON.stringify(["group", backend.id, row.kind, row.group]);
  const totals = new Map<string, number>();
  for (const entry of rows) {
    const key = groupKey(entry);
    totals.set(key, (totals.get(key) ?? 0) + entry.row.totalBytes);
  }
  const visible = new Set([...totals].sort((a, b) => b[1] - a[1]).slice(0, maxGroups).map(([id]) => id));
  const columns = [new Map<string, FlowNode>(), new Map<string, FlowNode>(), new Map<string, FlowNode>()];
  const links = new Map<string, FlowLink>();
  const addNode = (column: number, id: string, label: string, entry: Entry, group?: string) => {
    const node = columns[column].get(id) ?? { id, label, value: 0, entries: [] as Entry[], group };
    node.value += entry.row.totalBytes;
    node.entries.push(entry);
    columns[column].set(id, node);
    return id;
  };
  const addLink = (source: string, target: string, value: number) => {
    const key = JSON.stringify([source, target]);
    const link = links.get(key) ?? { source, target, value: 0 };
    link.value += value;
    links.set(key, link);
  };
  for (const entry of rows) {
    const { backend, row } = entry;
    const router = addNode(0, JSON.stringify(["router", backend.id]), backend.name, entry);
    const builtin = row.attribution === "builtin" ? honkBuiltin(row.group) : undefined;
    const category = row.provider ? "provider" : builtin ?? row.attribution;
    const providerName = row.provider || (builtin === "OTHER" ? labels.builtin : builtin)
      || (row.attribution === "ambiguous" ? labels.ambiguous : labels.unknown);
    const provider = addNode(1, JSON.stringify(["provider", backend.id, category, row.provider]), providerName, entry);
    const key = groupKey(entry);
    const group = visible.has(key)
      ? addNode(2, key, row.group || labels.unknown, entry, row.group)
      : addNode(2, JSON.stringify(["other", backend.id]), labels.other, entry);
    addLink(router, provider, row.totalBytes);
    addLink(provider, group, row.totalBytes);
  }
  return {
    columns: columns.map(column => [...column.values()]),
    links: [...links.values()].sort((a, b) => b.value - a.value),
  };
}

export type SummaryStateKind = "provider" | "unknown" | "ambiguous" | "builtin";

export function providerKey(backendId: number, provider: string): string {
  return JSON.stringify([backendId, "provider", provider]);
}

export function summarizeAirports(entries: Entry[], source: HonkUsageSource) {
  type Bucket = {
    kind: SummaryStateKind;
    provider: string;
    backend: Entry["backend"];
    upload: number;
    download: number;
    connections: number;
    builtin?: ReturnType<typeof honkBuiltin>;
    groups: Map<string, number>;
  };
  const byKey = new Map<string, Bucket>();
  for (const { backend, row } of entries) {
    if (!countsTowardTotal(row, source)) continue;
    const kind = row.provider ? "provider" : row.attribution === "builtin" ? "builtin"
      : row.attribution === "ambiguous" ? "ambiguous" : "unknown";
    const builtin = kind === "builtin" ? honkBuiltin(row.group) : undefined;
    if (row.totalBytes <= 0 && !(builtin && row.connections > 0)) continue;
    const key = row.provider ? providerKey(backend.id, row.provider) : JSON.stringify([backend.id, kind, builtin]);
    const bucket: Bucket = byKey.get(key) ?? {
      kind, provider: row.provider, backend, builtin, upload: 0, download: 0, connections: 0, groups: new Map(),
    };
    bucket.upload += row.upload;
    bucket.download += row.download;
    bucket.connections += row.connections;
    if (row.group) bucket.groups.set(row.group, (bucket.groups.get(row.group) ?? 0) + row.totalBytes);
    byKey.set(key, bucket);
  }
  const rank: Record<SummaryStateKind, number> = { provider: 0, unknown: 1, ambiguous: 2, builtin: 3 };
  return [...byKey].map(([key, item]) => ({
    ...item, key, totalBytes: item.upload + item.download,
    groups: [...item.groups].map(([name, totalBytes]) => ({ name, totalBytes }))
      .sort((a, b) => b.totalBytes - a.totalBytes || a.name.localeCompare(b.name)),
  })).sort((a, b) => rank[a.kind] - rank[b.kind] || b.totalBytes - a.totalBytes || a.key.localeCompare(b.key));
}

export type AirportSummaryItem = ReturnType<typeof summarizeAirports>[number];
