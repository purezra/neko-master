import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestBackend, createTestDatabase } from '../../__tests__/helpers.js';
import type { StatsDatabase } from '../../modules/db/db.js';
import type { AirportUsageSnapshot } from '@neko-master/shared';

const WIDE = { start: '2000-01-01T00:00:00.000Z', end: '2100-01-01T00:00:00.000Z' };

function seedAirport(db: StatsDatabase, backendId: number, observedAt: string, provider = 'airport1') {
  const snapshot: AirportUsageSnapshot = { observedAt, used: 1, total: 2, expire: 0, nodes: [], ambiguousNodes: 0 };
  db.repos.airport.save(backendId, [{ name: provider, snapshot }]);
}

function airportRows(db: StatsDatabase, backendId: number) {
  return db.repos.airport.history(backendId, WIDE.start, WIDE.end);
}

function seedGatewayLog(db: StatsDatabase, backendId: number, ts: string, message = 'dial G (match RuleSet/x) 1.1.1.1:1 --> a.com:443 error: connection refused') {
  db.repos.gatewayLog.insertMany(backendId, [{
    ts,
    level: 'warning',
    groupName: 'G',
    matchRule: 'RuleSet/x',
    deviceIp: '1.1.1.1',
    target: 'a.com:443',
    errorKind: 'refused',
    errorOwner: 'unknown',
    message,
  }]);
}

describe('cleanup clears gateway logs and airport snapshots', () => {
  let db: StatsDatabase;
  let cleanup: () => void;
  let backendId: number;

  beforeEach(() => {
    ({ db, cleanup } = createTestDatabase());
    backendId = createTestBackend(db);
  });

  afterEach(() => cleanup());

  // P0 regression guard: clearing data used to leave airport_usage_snapshots and
  // gateway_logs behind, so the dashboard kept showing pre-clear history.
  it('per-backend full clear empties gateway_logs and airport_usage_snapshots', () => {
    seedGatewayLog(db, backendId, '2026-11-14T09:56:46.000Z');
    seedAirport(db, backendId, '2026-11-14T09:12:00.000Z');

    db.cleanupOldData(backendId, 0);

    expect(db.repos.gatewayLog.count({ backendId, ...WIDE })).toBe(0);
    expect(airportRows(db, backendId)).toHaveLength(0);
  });

  it('global full clear empties both tables for every backend', () => {
    const other = createTestBackend(db, 'other', 'http://127.0.0.1:9091');
    seedGatewayLog(db, backendId, '2026-11-14T09:56:46.000Z');
    seedGatewayLog(db, other, '2026-11-14T09:57:46.000Z');
    seedAirport(db, backendId, '2026-11-14T09:12:00.000Z');
    seedAirport(db, other, '2026-11-14T09:12:00.000Z');

    db.cleanupOldData(null, 0);

    expect(db.repos.gatewayLog.count({ backendId, ...WIDE })).toBe(0);
    expect(db.repos.gatewayLog.count({ backendId: other, ...WIDE })).toBe(0);
    expect(airportRows(db, backendId)).toHaveLength(0);
    expect(airportRows(db, other)).toHaveLength(0);
  });

  it('day-based cleanup keeps rows inside the window and deletes older ones', () => {
    seedGatewayLog(db, backendId, '2020-01-01T00:00:00.000Z', 'old line');
    seedGatewayLog(db, backendId, new Date().toISOString(), 'recent line');
    seedAirport(db, backendId, '2020-01-01T05:12:00.000Z');
    seedAirport(db, backendId, new Date().toISOString());

    db.cleanupOldData(backendId, 7);

    const remaining = db.repos.gatewayLog.page({ backendId, ...WIDE }, 10, 0).entries;
    expect(remaining.map((row) => row.message)).toEqual(['recent line']);
    expect(airportRows(db, backendId)).toHaveLength(1);
  });

  it('retention cutoff uses the hour key format and keeps the boundary hour', () => {
    seedAirport(db, backendId, '2026-11-13T00:03:00.000Z'); // hour = 2026-11-13T00:00:00 (boundary)
    seedAirport(db, backendId, '2026-11-13T05:03:00.000Z', 'airport2');
    seedAirport(db, backendId, '2026-11-12T23:03:00.000Z', 'airport3'); // older hour

    // A full ISO cutoff here would compare as a prefix and drop the boundary hour.
    db.repos.config.deleteOldHourlyStats('2026-11-13T00:00:00');

    // The boundary hour compares equal (kept) and older hours are deleted.
    const rows = airportRows(db, backendId);
    expect(rows.map((row) => row.name)).toEqual(['airport1', 'airport2']);
  });

  it('deleteBackendData removes gateway logs', () => {
    seedGatewayLog(db, backendId, '2026-11-14T09:56:46.000Z');
    db.deleteBackendData(backendId);
    expect(db.repos.gatewayLog.count({ backendId, ...WIDE })).toBe(0);
  });
});
