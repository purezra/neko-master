import type { TelemetryBinding, TelemetryGauge, TelemetryPoint, TelemetrySample, WanReading } from '@neko-master/shared';

function metric(value: number | null, ms: number): TelemetryGauge {
  return { current: value, average: ms ? value : null, peak: value, durationMs: value === null ? 0 : ms };
}

function ratio(value?: number | null, limit?: number | null): number | null {
  return value != null && limit ? 100 * value / limit : null;
}

export function measure(binding: TelemetryBinding, sample: TelemetrySample, previous?: TelemetrySample): TelemetryPoint {
  const elapsed = previous ? sample.monotonicMs - previous.monotonicMs : 0;
  const wall = previous ? Date.parse(sample.observedAt) - Date.parse(previous.observedAt) : 0;
  const reason = !previous ? 'baseline' : elapsed <= 0 || Math.abs(elapsed - wall) > 2000 ? 'clock'
    : sample.seq !== previous.seq + 1 ? 'sequence' : elapsed > 30000 ? 'timeout' : null;
  const ms = reason ? 0 : elapsed;
  const interfaces = binding.interfaces.map((spec): WanReading => {
    const current = sample.interfaces.find(i => i.name === spec.name);
    const last = previous?.interfaces.find(i => i.name === spec.name);
    const gap = !current ? 'unavailable' : reason ?? (!last || last.ifIndex !== current.ifIndex ? 'interface' : null);
    const down = current && last ? BigInt(current.rxBytes) - BigInt(last.rxBytes) : 0n;
    const up = current && last ? BigInt(current.txBytes) - BigInt(last.txBytes) : 0n;
    const problem = gap ?? (down < 0n || up < 0n ? 'reset' :
      down > Number.MAX_SAFE_INTEGER || up > Number.MAX_SAFE_INTEGER ? 'overflow' : null);
    const downloadRate = problem ? null : Number(down) * 1000 / ms;
    const uploadRate = problem ? null : Number(up) * 1000 / ms;
    return {
      ...spec, download: problem ? null : Number(down), upload: problem ? null : Number(up),
      durationMs: problem ? 0 : ms, minutes: problem ? 0 : 1, gaps: problem ? [problem] : [],
      downloadRate, uploadRate, peakDownloadRate: downloadRate, peakUploadRate: uploadRate,
    };
  });
  const available = sample.memoryAvailableBytes != null && sample.memoryTotalBytes
    ? ratio(Number(sample.memoryAvailableBytes), Number(sample.memoryTotalBytes)) : null;
  return {
    observedAt: sample.observedAt, at: sample.observedAt, seconds: 0, samples: 1,
    location: binding.location, agentId: binding.agentId, bindingRevision: binding.bindingRevision, interfaces,
    uptimeSeconds: sample.uptimeSeconds ?? null,
    gauges: {
      cpu: metric(sample.cpuBusyPct ?? null, ms),
      memory: metric(available === null ? null : 100 - available, ms),
      temperature: metric(sample.temperatureC ?? null, ms),
      conntrack: metric(ratio(sample.conntrackUsed, sample.conntrackLimit), ms),
    },
  };
}

function peak(a: number | null, b: number | null) {
  return a === null ? b : b === null ? a : Math.max(a, b);
}

function combine(a: TelemetryGauge, b: TelemetryGauge): TelemetryGauge {
  const durationMs = a.durationMs + b.durationMs;
  return {
    current: b.current, peak: peak(a.peak, b.peak), durationMs,
    average: durationMs ? ((a.average ?? 0) * a.durationMs + (b.average ?? 0) * b.durationMs) / durationMs : null,
  };
}

// Append one sample to a single binding's UTC minute or hour. A gauge is never
// copied per interface. Remember the last valid minute independently of gaps.
type StoredWan = WanReading & { lastMinute?: string };
export function appendSample(a: TelemetryPoint, b: TelemetryPoint): TelemetryPoint {
  const interfaces = b.interfaces.map((next, i): StoredWan => {
    const old = a.interfaces[i] as StoredWan;
    const gaps = new Set([...old.gaps, ...next.gaps]);
    const durationMs = old.durationMs + next.durationMs;
    const down = (old.download ?? 0) + (next.download ?? 0);
    const up = (old.upload ?? 0) + (next.upload ?? 0);
    if (!Number.isSafeInteger(down) || !Number.isSafeInteger(up)) gaps.add('overflow');
    const valid = !!durationMs && !gaps.has('overflow');
    const last = old.lastMinute ?? (old.minutes ? a.observedAt.slice(0, 16) : undefined);
    const minute = b.observedAt.slice(0, 16);
    return {
      ...next, durationMs, gaps: [...gaps], download: valid ? down : null, upload: valid ? up : null,
      lastMinute: next.minutes ? minute : last, minutes: old.minutes + (next.minutes && last !== minute ? 1 : 0),
      downloadRate: valid ? down * 1000 / durationMs : null, uploadRate: valid ? up * 1000 / durationMs : null,
      peakDownloadRate: peak(old.peakDownloadRate, next.peakDownloadRate),
      peakUploadRate: peak(old.peakUploadRate, next.peakUploadRate),
    };
  });
  return {
    ...b, samples: a.samples + 1, interfaces,
    gauges: {
      cpu: combine(a.gauges.cpu, b.gauges.cpu), memory: combine(a.gauges.memory, b.gauges.memory),
      temperature: combine(a.gauges.temperature, b.gauges.temperature), conntrack: combine(a.gauges.conntrack, b.gauges.conntrack),
    },
  };
}
