import { isIP } from 'node:net';
import type { LiveDevice, LiveOverview } from '@neko-master/shared';

const WINDOW = 300_000;
const BUCKET = 10_000;
const RATE_WINDOW = 5_000;
const MAX_DEVICES = 4096;
const MAX_METERS = 10_000;

export interface LiveConnection {
  id: string;
  upload: number;
  download: number;
  start: string;
  metadata: {
    sourceIP: string;
    sourcePort?: string;
    destinationIP?: string;
    destinationPort?: string;
    network?: string;
    host?: string;
    sniffHost?: string;
  };
  chains: string[];
}

type Meter = { identity: string; upload: number; download: number };
type Rate = { at: number; span: number; up: number; down: number };
type Device = {
  lastSeen: number;
  buckets: Map<number, number>;
  rates: Rate[];
  since: number;
  host?: string;
  outbound?: string;
};
type Frame = { up: number; down: number; valid: number; active: number; max: number };
type State = {
  instance?: string;
  visibility?: string;
  interval: number;
  meters: Map<string, Meter>;
  devices: Map<string, Device>;
  since: number;
  rates: Rate[];
  overview: LiveOverview;
};

function blank(backendId: number, state: LiveOverview['state'], source: LiveOverview['source']): LiveOverview {
  return { backendId, state, source, sampledAt: null, rateWindowMs: null,
    uploadBps: null, downloadBps: null, activeConnections: null, activeDevices: null, devices: [], reasons: [] };
}

function rate(samples: Rate[], at: number, span: number, frame: Frame) {
  if (!frame.valid) samples.length = 0;
  if (frame.valid && span > 0) samples.push({ at, span, up: frame.up, down: frame.down });
  while (samples.length && (samples[0].at <= at - RATE_WINDOW || samples.length > 32)) samples.shift();
  let up = 0, down = 0, duration = 0;
  for (const sample of samples) {
    duration += sample.span;
    up += sample.up;
    down += sample.down;
  }
  return {
    uploadBps: duration ? up * 1000 / duration : frame.active ? null : 0,
    downloadBps: duration ? down * 1000 / duration : frame.active ? null : 0,
    rateWindowMs: duration || null,
  };
}

function frame(): Frame {
  return { up: 0, down: 0, valid: 0, active: 0, max: -1 };
}

export const deviceSorts = ['upload', 'download', 'active', 'bytes', 'growth'] as const;
export type DeviceSort = typeof deviceSorts[number];
const sortFields = { upload: 'uploadBps', download: 'downloadBps', active: 'active', bytes: 'bytes5m', growth: 'growth5m' } as const;

export function rankDevices(devices: LiveDevice[], sort: DeviceSort, limit: number): LiveDevice[] {
  const field = sortFields[sort];
  return devices.filter(row => row[field] !== null).sort((a, b) =>
    (b[field] ?? 0) - (a[field] ?? 0) || a.sourceIP.localeCompare(b.sourceIP)).slice(0, limit);
}

/** Read-only projection of completed connection snapshots, independent of all historical counters. */
export class LiveObservationStore {
  private states = new Map<number, State>();
  private errors = new Map<number, string>();

  clear(id: number): void {
    this.states.delete(id);
    this.errors.delete(id);
  }

  fail(id: number, reason = 'sample_failed'): void {
    this.errors.set(id, reason);
    const state = this.states.get(id);
    if (state) {
      state.meters.clear();
      state.rates.length = 0;
    }
  }

  observe(id: number, rows: readonly LiveConnection[], now: number, options: {
    instanceId?: string;
    requireInstance?: boolean;
    intervalMs?: number;
    visibility?: string;
    source?: 'connection' | 'request';
    truncated?: boolean;
  } = {}): void {
    if (options.truncated) return this.fail(id, 'upstream_truncated');
    const source = options.source ?? 'connection';
    const interval = options.intervalMs ?? 1000;
    const previous = this.states.get(id);
    const last = previous?.overview.sampledAt;
    if (last != null && now <= last) {
      this.fail(id, 'non_monotonic_time');
      return;
    }
    const span = last == null ? 0 : now - last;
    const continuous = previous && previous.instance === options.instanceId && previous.overview.source === source &&
      previous.visibility === options.visibility && span <= 3 * interval && !this.errors.has(id);
    this.errors.delete(id);
    const state: State = continuous ? previous : {
      interval, instance: options.instanceId, visibility: options.visibility, since: now, meters: new Map(), devices: new Map(), rates: [],
      overview: blank(id, 'unknown', source),
    };
    const reasons = new Set<string>();
    if (options.visibility && options.visibility !== 'full') reasons.add('visibility_limited');
    const instanceValid = !options.requireInstance || !!options.instanceId;
    if (!instanceValid) reasons.add('instance_missing');
    const meters = new Map<string, Meter>();
    const frames = new Map<string, Frame>();
    const total = frame();
    const bucket = Math.ceil(now / BUCKET) * BUCKET;
    for (const row of rows) {
      if (!row?.id || !row.metadata || meters.has(row.id)) {
        reasons.add('invalid_row');
        continue;
      }
      if (meters.size >= MAX_METERS) {
        reasons.add('memory_evicted');
        break;
      }
      total.active++;
      const m = row.metadata;
      const ip = m.sourceIP;
      const host = m.host || m.sniffHost || m.destinationIP;
      const identity = JSON.stringify([row.start, ip, m.sourcePort, m.network, m.destinationIP || host, m.destinationPort]);
      const old = state.meters.get(row.id);
      const safe = Number.isSafeInteger(row.upload) && Number.isSafeInteger(row.download) && row.upload >= 0 && row.download >= 0;
      if (!safe) reasons.add('invalid_counter');
      meters.set(row.id, { identity, upload: safe ? row.upload : -1, download: safe ? row.download : -1 });
      const stable = row.start || (ip && m.sourcePort && m.network && (m.destinationIP || host) && m.destinationPort);
      const valid = instanceValid && safe && stable && old && old.identity === identity && old.upload >= 0 &&
        row.upload >= old.upload && row.download >= old.download;
      const up = valid && old ? row.upload - old.upload : 0;
      const down = valid && old ? row.download - old.download : 0;
      if (valid) {
        total.up += up;
        total.down += down;
        total.valid++;
      } else if (old && instanceValid) reasons.add('counter_reset');

      // Unidentified clients contribute to gateway throughput only.
      if (!isIP(ip) || ip === '0.0.0.0' || ip === '::') continue;
      let device = state.devices.get(ip);
      if (!device) {
        if (state.devices.size >= MAX_DEVICES) {
          reasons.add('memory_evicted');
          continue;
        }
        device = { buckets: new Map(), rates: [], lastSeen: now, since: state.since };
        state.devices.set(ip, device);
      }
      const current = frames.get(ip) ?? frame();
      frames.set(ip, current);
      current.active++;
      if (valid) {
        current.up += up;
        current.down += down;
        current.valid++;
      } else if (old) device.since = now;
      device.lastSeen = now;
      if (current.max < up + down) {
        current.max = up + down;
        device.host = host;
        device.outbound = row.chains?.at(-1);
      }
    }
    // A stable user-space visibility boundary can still support like-for-like growth.
    if (reasons.has('memory_evicted') || reasons.has('invalid_row') ||
        reasons.has('invalid_counter') || reasons.has('instance_missing')) state.since = now;
    const devices: LiveDevice[] = [];
    for (const [sourceIP, device] of state.devices) {
      if (device.lastSeen <= now - WINDOW * 2) {
        state.devices.delete(sourceIP);
        continue;
      }
      const current = frames.get(sourceIP) ?? frame();
      const { uploadBps, downloadBps } = rate(device.rates, now, span, current);
      if (current.up || current.down) {
        device.buckets.set(bucket, (device.buckets.get(bucket) ?? 0) + current.up + current.down);
      }
      let bytes5m = 0, prior = 0;
      for (const [time, bytes] of device.buckets) {
        if (time <= bucket - 2 * WINDOW) device.buckets.delete(time);
        else if (time <= bucket - WINDOW) prior += bytes;
        else bytes5m += bytes;
      }
      if (device.lastSeen <= now - WINDOW) continue;
      devices.push({
        sourceIP, uploadBps, downloadBps, bytes5m,
        growth5m: now - Math.max(device.since, state.since) >= WINDOW * 2 ? bytes5m - prior : null,
        active: current.active, lastSeen: device.lastSeen, leadingHost: device.host, outbound: device.outbound,
      });
    }
    const leaders = new Set<LiveDevice>();
    for (const sort of deviceSorts) for (const row of rankDevices(devices, sort, 50)) leaders.add(row);
    state.meters = meters;
    state.overview = {
      backendId: id, sampledAt: now, state: reasons.size ? 'partial' : 'ok', source,
      reasons: [...reasons], ...rate(state.rates, now, span, total),
      rateSamples: state.rates.slice(),
      activeConnections: total.active, activeDevices: devices.length, devices: [...leaders],
    };
    this.states.set(id, state);
  }

  read(id: number, now = Date.now(), source: LiveOverview['source'] = 'connection', paused = false): LiveOverview {
    const state = this.states.get(id);
    const reason = this.errors.get(id);
    if (paused) return blank(id, 'paused', source);
    if (source === 'agent') return blank(id, 'unsupported', source);
    const sampledAt = state?.overview.sampledAt ?? null;
    if (reason) return { ...blank(id, 'error', source), sampledAt, reasons: [reason] };
    if (!state || sampledAt === null) return blank(id, 'unknown', source);
    if (now - sampledAt > Math.max(5000, state.interval * 3)) {
      return { ...blank(id, 'stale', source), sampledAt, reasons: ['stale'] };
    }
    return state.overview;
  }
}
