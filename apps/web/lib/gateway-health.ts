import { observationBoundary, type LiveOverview, type ObservationScope } from "@neko-master/shared";
import type { Backend } from "./api";
import type { BackendStatus } from "./types/dashboard";

type Gateway = Pick<Backend, "listening" | "health"> & { enabled?: boolean };

export function controlStatus(gateways: Gateway[], now = Date.now()): BackendStatus {
  if (!gateways.length) return "unknown";
  const states = gateways.map(({ health, enabled, listening }) => {
    if (!listening || (enabled !== undefined && !enabled) || !health || !(health.lastChecked > 0)
      || now - health.lastChecked > 90_000 || now < health.lastChecked - 5_000) return "unknown";
    return health.status;
  });
  return states.every(s => s === "healthy") ? "healthy"
    : states.every(s => s === "unhealthy") ? "unhealthy" : "unknown";
}

export function liveTotals(ids: number[], live: (LiveOverview | undefined)[]) {
  const readings = ids.map(id => live.find(row => row?.backendId === id));
  const sum = (field: "uploadBps" | "downloadBps" | "activeConnections" | "activeDevices") => {
    let total = 0;
    for (const value of readings) {
      if (!value || !["ok", "partial"].includes(value.state) || value[field] === null) return null;
      total += value[field];
    }
    return readings.length ? total : null;
  };
  const aligned = (field: "uploadBps" | "downloadBps") => {
    const raw = sum(field);
    if (readings.length <= 1 || raw === null) return raw;
    const streams = readings.flatMap(r => r?.rateSamples?.length ? [r.rateSamples] : []);
    if (!streams.length) return raw === 0 ? 0 : null;
    if (readings.some(r => !r?.rateSamples?.length && r?.activeConnections !== 0)) return null;
    const start = Math.max(...streams.map(s => s[0].at - s[0].span));
    const end = Math.min(...streams.map(s => s[s.length - 1].at));
    if (start >= end || readings.some(r => r?.sampledAt == null || r.sampledAt < start)) return null;
    // Interpolate only the clipped edge deltas. Do not extrapolate over gaps.
    let bytes = 0;
    for (const samples of streams) {
      let covered = 0;
      for (const { at, span, up, down } of samples) {
        const overlap = Math.min(end, at) - Math.max(start, at - span);
        if (overlap <= 0) continue;
        bytes += (field === "uploadBps" ? up : down) * overlap / span;
        covered += overlap;
      }
      if (covered !== end - start) return null;
    }
    return bytes * 1000 / (end - start);
  };
  const uploadBps = aligned("uploadBps"), downloadBps = aligned("downloadBps");
  return {
    uploadBps, downloadBps,
    activeConnections: sum("activeConnections"), activeDevices: sum("activeDevices"),
    partial: uploadBps === null || downloadBps === null || readings.some(r => r?.state !== "ok"),
  };
}

/** Only add a whole series when the included set is stable across its full window. */
export function periodBoundary(ids: number[], topology: Omit<ObservationScope, "bindings">[], start: number) {
  const selected = topology.filter(s => ids.includes(s.backendId));
  const scopes = new Map<number, ObservationScope>();
  const times = new Set([start, ...selected.map(s => s.effectiveFrom).filter(at => at > start)]);
  let included: number[] | undefined;
  for (const time of [...times].sort((a, b) => a - b)) {
    for (const s of selected) {
      if (s.effectiveFrom <= time && s.revision >= (scopes.get(s.backendId)?.revision ?? 0))
        scopes.set(s.backendId, { ...s, bindings: [] });
    }
    const boundary = observationBoundary(ids, [...scopes.values()]);
    if (boundary.unverified || (included && boundary.ids.join() !== included.join())) return null;
    included = boundary.ids;
  }
  return included ?? null;
}
