/**
 * Database Repositories
 *
 * This module exports all repository classes for database operations.
 * Use these repositories to perform specific domain operations.
 */

export { BaseRepository } from './base.repository.js';
export { QualityRepository } from './quality.repository.js';
export { TelemetryRepository } from './telemetry.repository.js';
export { HonkUsageRepository, type HonkCoverageRow, type HonkOutboundStateRow, type HonkUsageDeltaRow, type HonkUsageQueryFilters, type HonkProviderSnapshotInput, type HonkSamplerStateRow } from './honk-usage.repository.js';
export { ComparisonRepository } from './comparison.repository.js';
export { DomainRepository } from './domain.repository.js';
export { BackendRepository, type BackendConfig } from './backend.repository.js';
export { AuthRepository } from './auth.repository.js';
export { SurgeRepository } from './surge.repository.js';
export { TimeseriesRepository } from './timeseries.repository.js';
export { CountryRepository } from './country.repository.js';
export { DeviceRepository } from './device.repository.js';
export { ProxyRepository } from './proxy.repository.js';
export { RuleRepository } from './rule.repository.js';
export { IPRepository } from './ip.repository.js';
export { ConfigRepository, type GeoLookupConfig, type GeoLookupProvider } from './config.repository.js';
export { TrafficWriterRepository, type TrafficUpdate } from './traffic-writer.repository.js';
export { HealthRepository, type HealthLogRow, type HealthStatus } from './health.repository.js';
export { GatewayLogRepository, type GatewayLogFilters, type GatewayLogPage } from './gateway-log.repository.js';
export { ObservationRepository } from './observation.repository.js';
