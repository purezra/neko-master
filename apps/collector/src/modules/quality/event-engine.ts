import type { EventChange, QualityEvent, QualityRule, QualitySeverity } from '@neko-master/shared';

export interface Signal {
  backendId: number;
  ruleId: QualityRule;
  subjectKey: string;
  pathId: string;
  revision?: string;
  at: number;
  verdict: 'bad' | 'good' | 'missing' | 'hold';
  severity?: QualitySeverity;
  detail?: string;
  confirm?: number;
  recover?: number;
  latencyThreshold?: number;
}

export interface RuleState {
  at: number;
  failures: number;
  successes: number;
  lastAlert?: number;
  event?: QualityEvent;
  previous?: string;
  latencyThreshold?: number;
}

const thresholds: Record<QualityRule, [number, number]> = {
  collector: [3, 2], control: [3, 2], service: [3, 2], latency: [2, 2],
  upload: [1, 1], quota: [2, 1], route: [2, 2], selection: [1, 1],
};

// Clock and identity come from the caller so replay has no implicit side effects.
export function advanceEvent(previous: RuleState | undefined, signal: Signal, id: string):
  { next: RuleState; change?: EventChange } | undefined {
  if (previous && signal.at <= previous.at) return;
  const { at, backendId, subjectKey, ruleId, pathId, revision = '' } = signal;
  const next: RuleState = { failures: 0, successes: 0, ...previous, at };
  const stamp = new Date(at).toISOString();
  const severity = signal.severity ?? 'warning';
  if (next.event?.resolvedAt) delete next.event;
  if (next.event) next.event = { ...next.event, uncertain: signal.verdict === 'missing' };
  if (signal.verdict === 'missing') return { next };
  if (signal.verdict === 'hold') {
    if (!next.event) delete next.latencyThreshold;
    next.failures = next.successes = 0;
    if (next.event) next.event.state = 'open';
    return { next };
  }
  if (signal.verdict === 'bad') {
    if (signal.latencyThreshold !== undefined) next.latencyThreshold ??= signal.latencyThreshold;
    next.successes = 0;
    next.failures++;
    if (!next.event) {
      if (next.failures < (signal.confirm ?? thresholds[ruleId][0])) return { next };
      const notify = next.lastAlert === undefined || at - next.lastAlert >= 900_000;
      if (notify) next.lastAlert = at;
      const instant = ruleId === 'selection';
      next.event = {
        id, backendId, subjectKey, ruleId, pathId, revision, severity, openedAt: stamp, lastAt: stamp,
        resolvedAt: instant ? stamp : null, acknowledgedAt: null, uncertain: false,
        state: instant ? 'resolved' : 'open', count: next.failures, notify,
      };
      return { next, change: instant ? 'changed' : 'opened' };
    }
    const changed = severity !== next.event.severity;
    next.event = { ...next.event, count: next.event.count + 1, lastAt: stamp, state: 'open', severity };
    return { next, change: changed ? 'severity' : undefined };
  }
  next.failures = 0;
  if (!next.event) {
    delete next.latencyThreshold;
    return { next };
  }
  next.event.lastAt = stamp;
  next.event.state = 'recovering';
  if (++next.successes < (signal.recover ?? thresholds[ruleId][1])) return { next };
  next.event.state = 'resolved';
  next.event.resolvedAt = stamp;
  delete next.latencyThreshold;
  return { next, change: 'resolved' };
}
