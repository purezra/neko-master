import type { DeviceProfile, DeviceTrafficDetail, DeviceStats, DeviceTrafficFilters } from "@neko-master/shared";

export function deviceScopeFilters(scope: string): DeviceTrafficFilters {
  if (scope.startsWith("ip:")) return { sourceIP: scope.slice(3) };
  if (scope.startsWith("group:")) return { groupName: scope.slice(6) };
  return scope === "ungrouped" ? { ungrouped: true } : {};
}

export function buildDeviceCatalog(devices: DeviceStats[], profiles: DeviceProfile[]) {
  const byIP = new Map(devices.map(device => [device.sourceIP, {
    sourceIP: device.sourceIP,
    displayName: device.displayName ?? "",
    groupName: device.groupName ?? "",
    hasTraffic: true,
  }]));
  for (const profile of profiles) {
    byIP.set(profile.sourceIP, { ...profile, hasTraffic: byIP.get(profile.sourceIP)?.hasTraffic ?? false });
  }
  return [...byIP.values()].sort((a, b) => a.sourceIP.localeCompare(b.sourceIP));
}

export function summarizeDeviceDetails(rows: DeviceTrafficDetail[]): DeviceStats[] {
  const devices = new Map<string, DeviceStats>();
  for (const row of rows) {
    const existing = devices.get(row.sourceIP);
    if (existing) {
      existing.totalUpload += row.totalUpload;
      existing.totalDownload += row.totalDownload;
      existing.totalConnections += row.totalConnections;
      if (row.lastSeen > existing.lastSeen) existing.lastSeen = row.lastSeen;
    } else devices.set(row.sourceIP, { sourceIP: row.sourceIP, displayName: row.displayName, groupName: row.groupName,
      totalUpload: row.totalUpload, totalDownload: row.totalDownload, totalConnections: row.totalConnections, lastSeen: row.lastSeen });
  }
  return [...devices.values()];
}
