/**
 * Database Schema Definition
 * 
 * This file contains all CREATE TABLE statements for the SQLite database.
 * Used for initializing the database schema in a modular way.
 */

export const SCHEMA = {
  QUALITY_TARGETS: `
    CREATE TABLE IF NOT EXISTS quality_targets (
      backend_id INTEGER NOT NULL, path_id TEXT NOT NULL, target_id TEXT NOT NULL,
      revision TEXT NOT NULL, fingerprint TEXT NOT NULL, config TEXT NOT NULL,
      generation INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(backend_id, path_id, target_id)
    );
  `,
  QUALITY_SAMPLES: `
    CREATE TABLE IF NOT EXISTS quality_samples (
      backend_id INTEGER NOT NULL, run_id TEXT NOT NULL, path_id TEXT NOT NULL,
      target_id TEXT NOT NULL, revision TEXT NOT NULL, observed_ms INTEGER NOT NULL, sample TEXT NOT NULL,
      PRIMARY KEY(backend_id, run_id)
    );
  `,
  QUALITY_HOURLY: `
    CREATE TABLE IF NOT EXISTS quality_hourly (
      backend_id INTEGER NOT NULL, path_id TEXT NOT NULL, target_id TEXT NOT NULL,
      revision TEXT NOT NULL, hour_ms INTEGER NOT NULL, batch_id TEXT NOT NULL UNIQUE,
      version INTEGER NOT NULL, payload TEXT NOT NULL, synced_ms INTEGER,
      PRIMARY KEY(backend_id, hour_ms, path_id, target_id, revision)
    );
  `,
  QUALITY_PURGE: `
    CREATE TABLE IF NOT EXISTS quality_purge (
      batch_id TEXT PRIMARY KEY
    );
  `,
  QUALITY_STATE: `
    CREATE TABLE IF NOT EXISTS quality_state (
      backend_id INTEGER NOT NULL, identity TEXT NOT NULL, observed_ms INTEGER NOT NULL, state TEXT NOT NULL,
      PRIMARY KEY(backend_id, identity)
    );
  `,
  OBSERVABILITY_EVENTS: `
    CREATE TABLE IF NOT EXISTS observability_events (
      backend_id INTEGER NOT NULL, id TEXT NOT NULL, opened_ms INTEGER NOT NULL, resolved_ms INTEGER,
      severity TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(backend_id,id)
    );
  `,
  EVENT_TRANSITIONS: `
    CREATE TABLE IF NOT EXISTS event_transitions (
      seq INTEGER PRIMARY KEY, backend_id INTEGER NOT NULL, event_id TEXT NOT NULL,
      at_ms INTEGER NOT NULL, change TEXT NOT NULL, severity TEXT NOT NULL, detail TEXT
    );
  `,
  // Local Honk inventory, no counters. One interval per stable set of identities.
  PROVIDER_EVIDENCE: `
    CREATE TABLE IF NOT EXISTS provider_evidence (
      backend_id INTEGER NOT NULL,
      since_ms INTEGER NOT NULL,
      through_ms INTEGER NOT NULL,
      sealed INTEGER NOT NULL DEFAULT 0,
      identities TEXT NOT NULL,
      PRIMARY KEY (backend_id, since_ms)
    );
  `,
  OBSERVATION_SCOPES: `
    CREATE TABLE IF NOT EXISTS observation_scopes (
      backend_id INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      effective_from INTEGER NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('unknown', 'independent', 'reference')),
      parent_id INTEGER,
      bindings TEXT NOT NULL DEFAULT '[]',
      PRIMARY KEY (backend_id, revision)
    );
  `,
  // Core subscription metadata, not traffic facts. One latest sample per UTC hour.
  AIRPORT_USAGE_SNAPSHOTS: `
    CREATE TABLE IF NOT EXISTS airport_usage_snapshots (
      backend_id INTEGER NOT NULL,
      provider TEXT NOT NULL,
      hour TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      used REAL,
      total REAL,
      expire REAL,
      nodes TEXT NOT NULL,
      ambiguous_nodes INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (backend_id, provider, hour)
    );
  `,

  // A single owner per gateway prevents overlapping interface streams.
  TELEMETRY_BINDINGS: `
    CREATE TABLE IF NOT EXISTS telemetry_bindings (
      backend_id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, config TEXT NOT NULL,
      token_hash TEXT NOT NULL, valid_from INTEGER NOT NULL
    );
  `,
  TELEMETRY_STATE: `
    CREATE TABLE IF NOT EXISTS telemetry_state (
      backend_id INTEGER PRIMARY KEY, payload TEXT NOT NULL
    );
  `,
  TELEMETRY_SESSIONS: `
    CREATE TABLE IF NOT EXISTS telemetry_sessions (
      backend_id INTEGER NOT NULL, session TEXT NOT NULL, retired_at INTEGER NOT NULL,
      PRIMARY KEY (backend_id, session)
    );
  `,
  TELEMETRY_BUCKETS: `
    CREATE TABLE IF NOT EXISTS telemetry_buckets (
      backend_id INTEGER NOT NULL, seconds INTEGER NOT NULL, at TEXT NOT NULL,
      revision INTEGER NOT NULL, version INTEGER NOT NULL, payload TEXT NOT NULL,
      synced_at INTEGER, PRIMARY KEY (backend_id, seconds, at, revision)
    );
  `,
  TELEMETRY_PURGES: `
    CREATE TABLE IF NOT EXISTS telemetry_purges (
      backend_id INTEGER NOT NULL, seconds INTEGER NOT NULL, revision INTEGER NOT NULL,
      before_key TEXT NOT NULL, PRIMARY KEY (backend_id, seconds, revision)
    );
  `,
  // Honk provider quota metadata, one latest snapshot per provider per UTC hour.
  HONK_PROVIDER_SNAPSHOTS: `
    CREATE TABLE IF NOT EXISTS honk_provider_snapshots (
      backend_id INTEGER NOT NULL,
      provider_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      hour TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      node_count INTEGER NOT NULL DEFAULT 0,
      upload_bytes INTEGER,
      download_bytes INTEGER,
      total_bytes INTEGER,
      expires_at TEXT,
      status TEXT NOT NULL DEFAULT 'ok',
      PRIMARY KEY (backend_id, provider_id, hour)
    );
  `,
  // Latest auditable node -> subscription/provider mapping (never inferred from node names).
  HONK_NODES: `
    CREATE TABLE IF NOT EXISTS honk_nodes (
      backend_id INTEGER NOT NULL,
      node_id TEXT NOT NULL,
      name TEXT NOT NULL,
      protocol TEXT,
      subscription_tag TEXT,
      provider_id TEXT,
      provider TEXT NOT NULL DEFAULT '',
      group_ids TEXT NOT NULL DEFAULT '[]',
      observed_at TEXT NOT NULL,
      PRIMARY KEY (backend_id, node_id)
    );
  `,
  // Latest Honk policy-group metadata (membership is derived from honk_nodes.group_ids).
  HONK_GROUPS: `
    CREATE TABLE IF NOT EXISTS honk_groups (
      backend_id INTEGER NOT NULL,
      group_id TEXT NOT NULL,
      name TEXT NOT NULL,
      exit TEXT,
      tcp_member_id TEXT,
      udp_member_id TEXT,
      observed_at TEXT NOT NULL,
      PRIMARY KEY (backend_id, group_id)
    );
  `,
  // Last cumulative outbound counters per backend; used to compute monotonic deltas.
  HONK_OUTBOUND_STATE: `
    CREATE TABLE IF NOT EXISTS honk_outbound_state (
      backend_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      counter_since TEXT,
      instance_id TEXT,
      upload_bytes INTEGER NOT NULL DEFAULT 0,
      download_bytes INTEGER NOT NULL DEFAULT 0,
      total_connections INTEGER NOT NULL DEFAULT 0,
      active_connections INTEGER NOT NULL DEFAULT 0,
      observed_at TEXT NOT NULL,
      PRIMARY KEY (backend_id, kind, name)
    );
  `,
  // Minute buckets of attributed Honk usage deltas.
  HONK_USAGE_MINUTES: `
    CREATE TABLE IF NOT EXISTS honk_usage_minutes (
      backend_id INTEGER NOT NULL,
      minute TEXT NOT NULL,
      source TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT '',
      policy_group TEXT NOT NULL DEFAULT '',
      outbound_kind TEXT NOT NULL DEFAULT '',
      attribution TEXT NOT NULL,
      upload INTEGER NOT NULL DEFAULT 0,
      download INTEGER NOT NULL DEFAULT 0,
      connections INTEGER NOT NULL DEFAULT 0,
      resets INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (backend_id, minute, source, provider, policy_group, outbound_kind, attribution)
    );
  `,
  // Per-minute sampler coverage and partial/reset markers.
  HONK_USAGE_COVERAGE: `
    CREATE TABLE IF NOT EXISTS honk_usage_coverage (
      backend_id INTEGER NOT NULL,
      minute TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      status TEXT NOT NULL,
      reset INTEGER NOT NULL DEFAULT 0,
      partial INTEGER NOT NULL DEFAULT 0,
      reason TEXT,
      PRIMARY KEY (backend_id, minute)
    );
  `,
  // Latest sampler status per backend.
  HONK_SAMPLER_STATE: `
    CREATE TABLE IF NOT EXISTS honk_sampler_state (
      backend_id INTEGER PRIMARY KEY,
      observed_at TEXT,
      counter_since TEXT,
      instance_id TEXT,
      last_error TEXT,
      updated_at TEXT NOT NULL
    );
  `,
  // User metadata, retained independently of traffic retention. Never written by probes.
  DEVICE_PROFILES: `
    CREATE TABLE IF NOT EXISTS device_profiles (
      backend_id INTEGER NOT NULL,
      source_ip TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      group_name TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (backend_id, source_ip),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,
  // Domain statistics - aggregated by domain per backend
  DOMAIN_STATS: `
    CREATE TABLE IF NOT EXISTS domain_stats (
      backend_id INTEGER NOT NULL,
      domain TEXT NOT NULL,
      ips TEXT,
      total_upload INTEGER DEFAULT 0,
      total_download INTEGER DEFAULT 0,
      total_connections INTEGER DEFAULT 0,
      last_seen DATETIME,
      rules TEXT,
      chains TEXT,
      PRIMARY KEY (backend_id, domain),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // IP statistics per backend
  IP_STATS: `
    CREATE TABLE IF NOT EXISTS ip_stats (
      backend_id INTEGER NOT NULL,
      ip TEXT NOT NULL,
      domains TEXT,
      total_upload INTEGER DEFAULT 0,
      total_download INTEGER DEFAULT 0,
      total_connections INTEGER DEFAULT 0,
      last_seen DATETIME,
      asn TEXT,
      geoip TEXT,
      chains TEXT,
      rules TEXT,
      PRIMARY KEY (backend_id, ip),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Proxy/Chain statistics per backend
  PROXY_STATS: `
    CREATE TABLE IF NOT EXISTS proxy_stats (
      backend_id INTEGER NOT NULL,
      chain TEXT NOT NULL,
      total_upload INTEGER DEFAULT 0,
      total_download INTEGER DEFAULT 0,
      total_connections INTEGER DEFAULT 0,
      last_seen DATETIME,
      PRIMARY KEY (backend_id, chain),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Rule statistics per backend
  RULE_STATS: `
    CREATE TABLE IF NOT EXISTS rule_stats (
      backend_id INTEGER NOT NULL,
      rule TEXT NOT NULL,
      final_proxy TEXT,
      total_upload INTEGER DEFAULT 0,
      total_download INTEGER DEFAULT 0,
      total_connections INTEGER DEFAULT 0,
      last_seen DATETIME,
      PRIMARY KEY (backend_id, rule),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Rule to proxy mapping per backend
  RULE_PROXY_MAP: `
    CREATE TABLE IF NOT EXISTS rule_proxy_map (
      backend_id INTEGER NOT NULL,
      rule TEXT,
      proxy TEXT,
      PRIMARY KEY (backend_id, rule, proxy),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // ASN cache
  ASN_CACHE: `
    CREATE TABLE IF NOT EXISTS asn_cache (
      ip TEXT PRIMARY KEY,
      asn TEXT,
      org TEXT,
      queried_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `,

  // GeoIP cache
  GEOIP_CACHE: `
    CREATE TABLE IF NOT EXISTS geoip_cache (
      ip TEXT PRIMARY KEY,
      country TEXT,
      country_name TEXT,
      city TEXT,
      asn TEXT,
      as_name TEXT,
      as_domain TEXT,
      continent TEXT,
      continent_name TEXT,
      queried_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `,

  // Country traffic statistics per backend
  COUNTRY_STATS: `
    CREATE TABLE IF NOT EXISTS country_stats (
      backend_id INTEGER NOT NULL,
      country TEXT NOT NULL,
      country_name TEXT,
      continent TEXT,
      total_upload INTEGER DEFAULT 0,
      total_download INTEGER DEFAULT 0,
      total_connections INTEGER DEFAULT 0,
      last_seen DATETIME,
      PRIMARY KEY (backend_id, country),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Device statistics per backend
  DEVICE_STATS: `
    CREATE TABLE IF NOT EXISTS device_stats (
      backend_id INTEGER NOT NULL,
      source_ip TEXT NOT NULL,
      total_upload INTEGER DEFAULT 0,
      total_download INTEGER DEFAULT 0,
      total_connections INTEGER DEFAULT 0,
      last_seen DATETIME,
      PRIMARY KEY (backend_id, source_ip),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Device×domain traffic aggregation
  DEVICE_DOMAIN_STATS: `
    CREATE TABLE IF NOT EXISTS device_domain_stats (
      backend_id INTEGER NOT NULL,
      source_ip TEXT NOT NULL,
      domain TEXT NOT NULL,
      total_upload INTEGER DEFAULT 0,
      total_download INTEGER DEFAULT 0,
      total_connections INTEGER DEFAULT 0,
      last_seen DATETIME,
      PRIMARY KEY (backend_id, source_ip, domain),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Device×IP traffic aggregation
  DEVICE_IP_STATS: `
    CREATE TABLE IF NOT EXISTS device_ip_stats (
      backend_id INTEGER NOT NULL,
      source_ip TEXT NOT NULL,
      ip TEXT NOT NULL,
      total_upload INTEGER DEFAULT 0,
      total_download INTEGER DEFAULT 0,
      total_connections INTEGER DEFAULT 0,
      last_seen DATETIME,
      PRIMARY KEY (backend_id, source_ip, ip),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Hourly aggregation per backend
  HOURLY_STATS: `
    CREATE TABLE IF NOT EXISTS hourly_stats (
      backend_id INTEGER NOT NULL,
      hour TEXT NOT NULL,
      upload INTEGER DEFAULT 0,
      download INTEGER DEFAULT 0,
      connections INTEGER DEFAULT 0,
      PRIMARY KEY (backend_id, hour),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Connection log per backend
  CONNECTION_LOGS: `
    CREATE TABLE IF NOT EXISTS connection_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      backend_id INTEGER NOT NULL,
      domain TEXT,
      ip TEXT,
      chain TEXT,
      upload INTEGER DEFAULT 0,
      download INTEGER DEFAULT 0,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Minute-level traffic aggregation
  MINUTE_STATS: `
    CREATE TABLE IF NOT EXISTS minute_stats (
      backend_id INTEGER NOT NULL,
      minute TEXT NOT NULL,
      upload INTEGER DEFAULT 0,
      download INTEGER DEFAULT 0,
      connections INTEGER DEFAULT 0,
      PRIMARY KEY (backend_id, minute),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Minute-level fact table for accurate range queries
  MINUTE_DIM_STATS: `
    CREATE TABLE IF NOT EXISTS minute_dim_stats (
      backend_id INTEGER NOT NULL,
      minute TEXT NOT NULL,
      domain TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL DEFAULT '',
      source_ip TEXT NOT NULL DEFAULT '',
      chain TEXT NOT NULL,
      rule TEXT NOT NULL,
      matched_rule TEXT NOT NULL DEFAULT '',
      rule_payload TEXT NOT NULL DEFAULT '',
      upload INTEGER DEFAULT 0,
      download INTEGER DEFAULT 0,
      connections INTEGER DEFAULT 0,
      PRIMARY KEY (backend_id, minute, domain, ip, source_ip, chain, rule, matched_rule, rule_payload),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Minute-level country facts for range-based country queries
  MINUTE_COUNTRY_STATS: `
    CREATE TABLE IF NOT EXISTS minute_country_stats (
      backend_id INTEGER NOT NULL,
      minute TEXT NOT NULL,
      country TEXT NOT NULL,
      country_name TEXT,
      continent TEXT,
      upload INTEGER DEFAULT 0,
      download INTEGER DEFAULT 0,
      connections INTEGER DEFAULT 0,
      PRIMARY KEY (backend_id, minute, country),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Hourly-level fact table for efficient long-range queries (>2h)
  HOURLY_DIM_STATS: `
    CREATE TABLE IF NOT EXISTS hourly_dim_stats (
      backend_id INTEGER NOT NULL,
      hour TEXT NOT NULL,
      domain TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL DEFAULT '',
      source_ip TEXT NOT NULL DEFAULT '',
      chain TEXT NOT NULL,
      rule TEXT NOT NULL,
      matched_rule TEXT NOT NULL DEFAULT '',
      rule_payload TEXT NOT NULL DEFAULT '',
      upload INTEGER DEFAULT 0,
      download INTEGER DEFAULT 0,
      connections INTEGER DEFAULT 0,
      PRIMARY KEY (backend_id, hour, domain, ip, source_ip, chain, rule, matched_rule, rule_payload),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Hourly-level country facts for efficient long-range queries
  HOURLY_COUNTRY_STATS: `
    CREATE TABLE IF NOT EXISTS hourly_country_stats (
      backend_id INTEGER NOT NULL,
      hour TEXT NOT NULL,
      country TEXT NOT NULL,
      country_name TEXT,
      continent TEXT,
      upload INTEGER DEFAULT 0,
      download INTEGER DEFAULT 0,
      connections INTEGER DEFAULT 0,
      PRIMARY KEY (backend_id, hour, country),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Domain×proxy traffic aggregation
  DOMAIN_PROXY_STATS: `
    CREATE TABLE IF NOT EXISTS domain_proxy_stats (
      backend_id INTEGER NOT NULL,
      domain TEXT NOT NULL,
      chain TEXT NOT NULL,
      total_upload INTEGER DEFAULT 0,
      total_download INTEGER DEFAULT 0,
      total_connections INTEGER DEFAULT 0,
      last_seen DATETIME,
      PRIMARY KEY (backend_id, domain, chain),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // IP×proxy traffic aggregation
  IP_PROXY_STATS: `
    CREATE TABLE IF NOT EXISTS ip_proxy_stats (
      backend_id INTEGER NOT NULL,
      ip TEXT NOT NULL,
      chain TEXT NOT NULL,
      total_upload INTEGER DEFAULT 0,
      total_download INTEGER DEFAULT 0,
      total_connections INTEGER DEFAULT 0,
      last_seen DATETIME,
      domains TEXT,
      PRIMARY KEY (backend_id, ip, chain),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Rule-specific cross-reference tables
  RULE_CHAIN_TRAFFIC: `
    CREATE TABLE IF NOT EXISTS rule_chain_traffic (
      backend_id INTEGER NOT NULL,
      rule TEXT NOT NULL,
      chain TEXT NOT NULL,
      total_upload INTEGER DEFAULT 0,
      total_download INTEGER DEFAULT 0,
      total_connections INTEGER DEFAULT 0,
      last_seen DATETIME,
      PRIMARY KEY (backend_id, rule, chain),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  RULE_DOMAIN_TRAFFIC: `
    CREATE TABLE IF NOT EXISTS rule_domain_traffic (
      backend_id INTEGER NOT NULL,
      rule TEXT NOT NULL,
      domain TEXT NOT NULL,
      total_upload INTEGER DEFAULT 0,
      total_download INTEGER DEFAULT 0,
      total_connections INTEGER DEFAULT 0,
      last_seen DATETIME,
      PRIMARY KEY (backend_id, rule, domain),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  RULE_IP_TRAFFIC: `
    CREATE TABLE IF NOT EXISTS rule_ip_traffic (
      backend_id INTEGER NOT NULL,
      rule TEXT NOT NULL,
      ip TEXT NOT NULL,
      total_upload INTEGER DEFAULT 0,
      total_download INTEGER DEFAULT 0,
      total_connections INTEGER DEFAULT 0,
      last_seen DATETIME,
      PRIMARY KEY (backend_id, rule, ip),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Backend configurations
  BACKEND_CONFIGS: `
    CREATE TABLE IF NOT EXISTS backend_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      token TEXT DEFAULT '',
      type TEXT DEFAULT 'clash',
      enabled BOOLEAN DEFAULT 1,
      is_active BOOLEAN DEFAULT 0,
      listening BOOLEAN DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `,

  // Agent heartbeat status per backend (for agent:// passive mode)
  AGENT_HEARTBEATS: `
    CREATE TABLE IF NOT EXISTS agent_heartbeats (
      backend_id INTEGER PRIMARY KEY,
      agent_id TEXT NOT NULL,
      hostname TEXT,
      version TEXT,
      gateway_type TEXT,
      gateway_url TEXT,
      remote_ip TEXT,
      gateway_latency_ms INTEGER,
      server_latency_ms INTEGER,
      last_seen DATETIME NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // App configuration
  APP_CONFIG: `
    CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `,

  // Surge policy cache
  SURGE_POLICY_CACHE: `
    CREATE TABLE IF NOT EXISTS surge_policy_cache (
      backend_id INTEGER NOT NULL,
      policy_group TEXT NOT NULL,
      selected_policy TEXT,
      policy_type TEXT DEFAULT 'Select',
      all_policies TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (backend_id, policy_group),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Auth configuration
  AUTH_CONFIG: `
    CREATE TABLE IF NOT EXISTS auth_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `,

  // Agent config snapshot - persists agent configuration across restarts
  AGENT_SNAPSHOTS: `
    CREATE TABLE IF NOT EXISTS agent_snapshots (
      backend_id INTEGER PRIMARY KEY,
      config_json TEXT NOT NULL,
      policy_state_json TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Gateway failure log - one row per warning line from the gateway /logs stream.
  // Survives the router's 1MB /tmp/openclash.log rotation, which is why it exists.
  // PK doubles as the dedupe key: the same ts+message replayed after a reconnect is ignored.
  GATEWAY_LOGS: `
    CREATE TABLE IF NOT EXISTS gateway_logs (
      backend_id INTEGER NOT NULL,
      ts TEXT NOT NULL,            -- UTC ISO
      level TEXT NOT NULL,
      group_name TEXT,
      match_rule TEXT,
      device_ip TEXT,
      target TEXT,
      error_kind TEXT,
      error_owner TEXT,
      message TEXT NOT NULL,
      PRIMARY KEY (backend_id, ts, message),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,

  // Backend health check log - one row per minute per backend
  BACKEND_HEALTH_LOGS: `
    CREATE TABLE IF NOT EXISTS backend_health_logs (
      backend_id INTEGER NOT NULL,
      minute TEXT NOT NULL,
      status TEXT NOT NULL,
      latency_ms INTEGER,
      server_latency_ms INTEGER,
      message TEXT,
      PRIMARY KEY (backend_id, minute),
      FOREIGN KEY (backend_id) REFERENCES backend_configs(id) ON DELETE CASCADE
    );
  `,
} as const;

// Index definitions
export const INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_quality_samples_time ON quality_samples(backend_id, observed_ms);`,
  `CREATE INDEX IF NOT EXISTS idx_quality_path ON quality_samples(backend_id, path_id, target_id, revision, observed_ms);`,
  `CREATE INDEX IF NOT EXISTS idx_quality_sync ON quality_hourly(synced_ms, hour_ms);`,
  `CREATE INDEX IF NOT EXISTS idx_events_window ON observability_events(backend_id, opened_ms, id);`,
  `CREATE INDEX IF NOT EXISTS idx_events_active ON observability_events(backend_id, resolved_ms);`,
  `CREATE INDEX IF NOT EXISTS idx_transition_event ON event_transitions(backend_id, event_id, seq);`,
  `CREATE INDEX IF NOT EXISTS idx_transition_time ON event_transitions(backend_id, at_ms);`,
  `CREATE INDEX IF NOT EXISTS idx_observation_scopes_time ON observation_scopes(backend_id, effective_from);`,
  // Device stats indexes
  `CREATE INDEX IF NOT EXISTS idx_device_domain_source_ip ON device_domain_stats(backend_id, source_ip);`,
  `CREATE INDEX IF NOT EXISTS idx_device_ip_source_ip ON device_ip_stats(backend_id, source_ip);`,

  // Domain proxy stats index
  `CREATE INDEX IF NOT EXISTS idx_domain_proxy_chain ON domain_proxy_stats(backend_id, chain);`,

  // IP proxy stats index
  `CREATE INDEX IF NOT EXISTS idx_ip_proxy_chain ON ip_proxy_stats(backend_id, chain);`,

  // Rule traffic indexes
  `CREATE INDEX IF NOT EXISTS idx_rule_chain_traffic ON rule_chain_traffic(backend_id, rule);`,
  `CREATE INDEX IF NOT EXISTS idx_rule_domain_traffic ON rule_domain_traffic(backend_id, rule);`,
  `CREATE INDEX IF NOT EXISTS idx_rule_ip_traffic ON rule_ip_traffic(backend_id, rule);`,

  // Stats indexes.
  // No expression indexes on (total_download + total_upload): every hot query
  // filters by backend_id first, so SQLite never used them for the ORDER BY —
  // they only added write amplification on the four hottest tables.
  `CREATE INDEX IF NOT EXISTS idx_domain_stats_backend ON domain_stats(backend_id);`,
  `CREATE INDEX IF NOT EXISTS idx_ip_stats_backend ON ip_stats(backend_id);`,
  `CREATE INDEX IF NOT EXISTS idx_proxy_stats_backend ON proxy_stats(backend_id);`,
  `CREATE INDEX IF NOT EXISTS idx_rule_stats_backend ON rule_stats(backend_id);`,
  `CREATE INDEX IF NOT EXISTS idx_rule_proxy_map ON rule_proxy_map(backend_id, rule, proxy);`,
  `CREATE INDEX IF NOT EXISTS idx_country_stats_backend ON country_stats(backend_id);`,
  `CREATE INDEX IF NOT EXISTS idx_hourly_stats_backend ON hourly_stats(backend_id);`,

  // Minute stats indexes
  `CREATE INDEX IF NOT EXISTS idx_minute_stats_backend_minute ON minute_stats(backend_id, minute);`,
  `CREATE INDEX IF NOT EXISTS idx_minute_dim_backend_minute ON minute_dim_stats(backend_id, minute);`,
  `CREATE INDEX IF NOT EXISTS idx_minute_dim_backend_minute_domain ON minute_dim_stats(backend_id, minute, domain);`,
  `CREATE INDEX IF NOT EXISTS idx_minute_dim_backend_minute_ip ON minute_dim_stats(backend_id, minute, ip);`,
  `CREATE INDEX IF NOT EXISTS idx_minute_dim_backend_minute_chain ON minute_dim_stats(backend_id, minute, chain);`,
  `CREATE INDEX IF NOT EXISTS idx_minute_dim_backend_minute_rule ON minute_dim_stats(backend_id, minute, rule);`,
  `CREATE INDEX IF NOT EXISTS idx_minute_dim_backend_minute_source ON minute_dim_stats(backend_id, minute, source_ip);`,
  `CREATE INDEX IF NOT EXISTS idx_minute_country_backend_minute ON minute_country_stats(backend_id, minute);`,

  // Hourly dim stats indexes
  `CREATE INDEX IF NOT EXISTS idx_hourly_dim_backend_hour ON hourly_dim_stats(backend_id, hour);`,
  `CREATE INDEX IF NOT EXISTS idx_hourly_dim_backend_hour_domain ON hourly_dim_stats(backend_id, hour, domain);`,
  `CREATE INDEX IF NOT EXISTS idx_hourly_dim_backend_hour_ip ON hourly_dim_stats(backend_id, hour, ip);`,
  `CREATE INDEX IF NOT EXISTS idx_hourly_dim_backend_hour_chain ON hourly_dim_stats(backend_id, hour, chain);`,
  `CREATE INDEX IF NOT EXISTS idx_hourly_dim_backend_hour_rule ON hourly_dim_stats(backend_id, hour, rule);`,
  `CREATE INDEX IF NOT EXISTS idx_hourly_dim_backend_hour_source ON hourly_dim_stats(backend_id, hour, source_ip);`,
  `CREATE INDEX IF NOT EXISTS idx_hourly_country_backend_hour ON hourly_country_stats(backend_id, hour);`,

  // Connection logs indexes
  `CREATE INDEX IF NOT EXISTS idx_connection_logs_backend ON connection_logs(backend_id);`,
  `CREATE INDEX IF NOT EXISTS idx_connection_logs_timestamp ON connection_logs(timestamp);`,
  `CREATE INDEX IF NOT EXISTS idx_connection_logs_domain ON connection_logs(domain);`,
  `CREATE INDEX IF NOT EXISTS idx_connection_logs_chain ON connection_logs(chain);`,

  // Backend configs unique index
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_backend_configs_name ON backend_configs(name);`,

  // Agent heartbeat indexes
  `CREATE INDEX IF NOT EXISTS idx_agent_heartbeats_last_seen ON agent_heartbeats(last_seen);`,

  // Backend health log indexes
  `CREATE INDEX IF NOT EXISTS idx_backend_health_logs_backend_minute ON backend_health_logs(backend_id, minute);`,
  `CREATE INDEX IF NOT EXISTS idx_backend_health_logs_minute ON backend_health_logs(minute);`,

  // Surge policy cache indexes
  `CREATE INDEX IF NOT EXISTS idx_surge_policy_backend ON surge_policy_cache(backend_id);`,
  `CREATE INDEX IF NOT EXISTS idx_surge_policy_updated ON surge_policy_cache(updated_at);`,


  `CREATE INDEX IF NOT EXISTS idx_telemetry_expiry ON telemetry_buckets(seconds, at);`,
  `CREATE INDEX IF NOT EXISTS idx_telemetry_pending ON telemetry_buckets(at) WHERE synced_at IS NULL;`,
  // Honk usage indexes
  `CREATE INDEX IF NOT EXISTS idx_honk_usage_minutes_backend_minute ON honk_usage_minutes(backend_id, minute);`,
  `CREATE INDEX IF NOT EXISTS idx_honk_usage_minutes_backend_provider ON honk_usage_minutes(backend_id, provider, minute);`,
  `CREATE INDEX IF NOT EXISTS idx_honk_usage_coverage_backend_minute ON honk_usage_coverage(backend_id, minute);`,
  `CREATE INDEX IF NOT EXISTS idx_honk_provider_snapshots_backend_hour ON honk_provider_snapshots(backend_id, hour);`,
  // Gateway failure log indexes
  `CREATE INDEX IF NOT EXISTS idx_gateway_logs_backend_ts ON gateway_logs(backend_id, ts);`,
  `CREATE INDEX IF NOT EXISTS idx_gateway_logs_backend_group ON gateway_logs(backend_id, group_name);`,
] as const;

// Default app config values
export const DEFAULT_APP_CONFIG = `
  INSERT OR IGNORE INTO app_config (key, value) VALUES 
    ('retention.connection_logs_days', '7'),
    ('retention.hourly_stats_days', '30'),
    ('retention.gateway_log_days', '7'),
    ('retention.auto_cleanup', '1'),
    ('geoip.lookup_provider', 'online'),
    ('geoip.online_api_url', 'https://api.ipinfo.es/ipinfo');
`;

// Default auth config values
export const DEFAULT_AUTH_CONFIG = `
  INSERT OR IGNORE INTO auth_config (key, value) VALUES 
    ('enabled', '0'),
    ('token_hash', '');
`;

// Get all schema creation statements in order
export function getAllSchemaStatements(): string[] {
  return [
    SCHEMA.AIRPORT_USAGE_SNAPSHOTS,
    SCHEMA.QUALITY_TARGETS,
    SCHEMA.QUALITY_SAMPLES,
    SCHEMA.QUALITY_HOURLY,
    SCHEMA.QUALITY_PURGE,
    SCHEMA.QUALITY_STATE,
    SCHEMA.OBSERVABILITY_EVENTS,
    SCHEMA.EVENT_TRANSITIONS,
    SCHEMA.OBSERVATION_SCOPES,
    SCHEMA.PROVIDER_EVIDENCE,
    SCHEMA.TELEMETRY_BINDINGS,
    SCHEMA.TELEMETRY_STATE,
    SCHEMA.TELEMETRY_SESSIONS,
    SCHEMA.TELEMETRY_BUCKETS,
    SCHEMA.TELEMETRY_PURGES,
    SCHEMA.HONK_PROVIDER_SNAPSHOTS,
    SCHEMA.HONK_NODES,
    SCHEMA.HONK_GROUPS,
    SCHEMA.HONK_OUTBOUND_STATE,
    SCHEMA.HONK_USAGE_MINUTES,
    SCHEMA.HONK_USAGE_COVERAGE,
    SCHEMA.HONK_SAMPLER_STATE,
    SCHEMA.DOMAIN_STATS,
    SCHEMA.IP_STATS,
    SCHEMA.PROXY_STATS,
    SCHEMA.RULE_STATS,
    SCHEMA.RULE_PROXY_MAP,
    SCHEMA.ASN_CACHE,
    SCHEMA.GEOIP_CACHE,
    SCHEMA.COUNTRY_STATS,
    SCHEMA.DEVICE_STATS,
    SCHEMA.DEVICE_DOMAIN_STATS,
    SCHEMA.DEVICE_IP_STATS,
    SCHEMA.HOURLY_STATS,
    SCHEMA.CONNECTION_LOGS,
    SCHEMA.MINUTE_STATS,
    SCHEMA.MINUTE_DIM_STATS,
    SCHEMA.MINUTE_COUNTRY_STATS,
    SCHEMA.HOURLY_DIM_STATS,
    SCHEMA.HOURLY_COUNTRY_STATS,
    SCHEMA.DOMAIN_PROXY_STATS,
    SCHEMA.IP_PROXY_STATS,
    SCHEMA.RULE_CHAIN_TRAFFIC,
    SCHEMA.RULE_DOMAIN_TRAFFIC,
    SCHEMA.RULE_IP_TRAFFIC,
    SCHEMA.BACKEND_CONFIGS,
    SCHEMA.DEVICE_PROFILES,
    SCHEMA.AGENT_HEARTBEATS,
    SCHEMA.AGENT_SNAPSHOTS,
    SCHEMA.BACKEND_HEALTH_LOGS,
    SCHEMA.GATEWAY_LOGS,
    SCHEMA.APP_CONFIG,
    SCHEMA.SURGE_POLICY_CACHE,
    SCHEMA.AUTH_CONFIG,
    ...INDEXES,
    DEFAULT_APP_CONFIG,
    DEFAULT_AUTH_CONFIG,
  ];
}
