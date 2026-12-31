export interface LiveDevice {
  sourceIP: string;
  uploadBps: number | null;
  downloadBps: number | null;
  active: number;
  bytes5m: number;
  growth5m: number | null;
  leadingHost?: string;
  outbound?: string;
  lastSeen: number;
}

export interface LiveOverview {
  backendId: number;
  sampledAt: number | null;
  state: 'ok' | 'partial' | 'stale' | 'paused' | 'unsupported' | 'unknown' | 'error';
  uploadBps: number | null;
  downloadBps: number | null;
  activeConnections: number | null;
  activeDevices: number | null;
  devices: LiveDevice[];
  rateWindowMs: number | null;
  /** Valid adjacent deltas only, for aligning multiple collectors to a shared interval. */
  rateSamples?: Array<{ at: number; span: number; up: number; down: number }>;
  reasons: string[];
  source: 'connection' | 'request' | 'agent';
}
