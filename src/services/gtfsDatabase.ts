/**
 * gtfsDatabase.ts — Parameterized SQLite schema & atomic-swap helpers for
 * on-device Warsaw GTFS storage (`gtfs_warsaw.db`).
 *
 * Uses lazy `require('expo-sqlite')` / `require('expo-file-system')` inside RN-only
 * helpers so pure SQL/schema/validation functions stay directly testable in Node.
 */

export const GTFS_DB_NAME = 'gtfs_warsaw.db';
export const GTFS_TMP_DB_NAME = 'gtfs_warsaw.tmp.db';

export type GtfsVehicleType = 'metro' | 'tram' | 'bus' | 'skm' | 'wkd';

export interface GtfsStopRow {
  stopId: string;
  name: string;
  lat: number;
  lon: number;
}

export interface GtfsRouteRow {
  routeId: string;
  shortName: string;
  vehicleType: GtfsVehicleType;
}

export interface GtfsTripRow {
  tripId: string;
  routeId: string;
  serviceId: string;
  headsign: string;
  directionId: number;
}

export interface GtfsStopTimeRow {
  tripId: string;
  stopId: string;
  stopSequence: number;
  arrivalSec: number;
  departureSec: number;
}

export interface GtfsCalendarRow {
  serviceId: string;
  monday: number;
  tuesday: number;
  wednesday: number;
  thursday: number;
  friday: number;
  saturday: number;
  sunday: number;
  startDate: string;
  endDate: string;
}

export interface GtfsCalendarDateRow {
  serviceId: string;
  date: string;
  exceptionType: number;
}

export interface GtfsDbMetadata {
  importedAt: string;
  sourceUrl: string;
  etag: string | null;
  lastModified: string | null;
  byteSize: number;
  stopsCount: number;
  routesCount: number;
  tripsCount: number;
  stopTimesCount: number;
  activeDates: string[];
}

export interface GtfsDbStatus {
  exists: boolean;
  ready: boolean;
  meta: GtfsDbMetadata | null;
}

export type SqlParam = string | number | null;

/**
 * Minimal database adapter interface implemented by `expo-sqlite` on device
 * and by `node:sqlite` / mock adapters inside unit tests.
 */
export interface GtfsDbAdapter {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlParam[]): Promise<void>;
  getAll<T extends Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[]
  ): Promise<T[]>;
  withTransaction(fn: () => Promise<void>): Promise<void>;
  close(): Promise<void>;
}

export const GTFS_SCHEMA_SQL = `
PRAGMA journal_mode = DELETE;
PRAGMA synchronous = OFF;
PRAGMA temp_store = MEMORY;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stops (
  stop_id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS routes (
  route_id TEXT PRIMARY KEY NOT NULL,
  short_name TEXT NOT NULL,
  vehicle_type TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trips (
  trip_id TEXT PRIMARY KEY NOT NULL,
  route_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  headsign TEXT NOT NULL,
  direction_id INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS stop_times (
  trip_id TEXT NOT NULL,
  stop_id TEXT NOT NULL,
  stop_sequence INTEGER NOT NULL,
  arrival_sec INTEGER NOT NULL,
  departure_sec INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS calendar (
  service_id TEXT PRIMARY KEY NOT NULL,
  monday INTEGER NOT NULL,
  tuesday INTEGER NOT NULL,
  wednesday INTEGER NOT NULL,
  thursday INTEGER NOT NULL,
  friday INTEGER NOT NULL,
  saturday INTEGER NOT NULL,
  sunday INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS calendar_dates (
  service_id TEXT NOT NULL,
  date TEXT NOT NULL,
  exception_type INTEGER NOT NULL,
  PRIMARY KEY (service_id, date)
);
`;

export const GTFS_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_stops_coords ON stops (lat, lon);
CREATE INDEX IF NOT EXISTS idx_trips_route ON trips (route_id);
CREATE INDEX IF NOT EXISTS idx_trips_service ON trips (service_id);
CREATE INDEX IF NOT EXISTS idx_stop_times_stop_dep ON stop_times (stop_id, departure_sec);
CREATE INDEX IF NOT EXISTS idx_stop_times_trip_seq ON stop_times (trip_id, stop_sequence);
PRAGMA synchronous = FULL;
`;

// Parameterized SQL statements (100% `?` placeholders — zero string interpolation!)
export const SQL_INSERT_META =
  'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)';
export const SQL_INSERT_STOP =
  'INSERT OR REPLACE INTO stops (stop_id, name, lat, lon) VALUES (?, ?, ?, ?)';
export const SQL_INSERT_ROUTE =
  'INSERT OR REPLACE INTO routes (route_id, short_name, vehicle_type) VALUES (?, ?, ?)';
export const SQL_INSERT_TRIP =
  'INSERT OR REPLACE INTO trips (trip_id, route_id, service_id, headsign, direction_id) VALUES (?, ?, ?, ?, ?)';
export const SQL_INSERT_STOP_TIME =
  'INSERT INTO stop_times (trip_id, stop_id, stop_sequence, arrival_sec, departure_sec) VALUES (?, ?, ?, ?, ?)';
export const SQL_INSERT_CALENDAR =
  'INSERT OR REPLACE INTO calendar (service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday, start_date, end_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
export const SQL_INSERT_CALENDAR_DATE =
  'INSERT OR REPLACE INTO calendar_dates (service_id, date, exception_type) VALUES (?, ?, ?)';

export const SQL_SELECT_META = 'SELECT key, value FROM meta';

/**
 * Classifies a Warsaw GTFS `route_short_name` (and optional `route_type`) into a vehicle type.
 */
export function classifyGtfsRouteType(
  shortName: string,
  gtfsRouteType?: number
): GtfsVehicleType {
  const line = shortName.trim().toUpperCase();
  if (/^M[12]$/.test(line) || gtfsRouteType === 1) return 'metro';
  if (/^S(?:1[01]?|20?|30?|40?)$/.test(line)) return 'skm';
  if (line === 'WKD') return 'wkd';
  if (gtfsRouteType === 2) return 'skm';
  if (gtfsRouteType === 0) return 'tram';
  if (gtfsRouteType === 3) return 'bus';
  if (/^(?:L-?\d{1,2}|N\d{2}|E-\d|ZM\d|ZS\d|Z-?\d|C\d{2}|\d{3})$/.test(line)) {
    return 'bus';
  }
  if (/^\d{1,2}$/.test(line) && Number(line) >= 1 && Number(line) <= 79) {
    return 'tram';
  }
  return 'bus';
}

/**
 * Parses a GTFS `HH:MM:SS` time string (supports >= 24:00:00 overnight trips).
 */
export function parseGtfsTimeSec(raw: string): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  const s = Number(match[3]);
  if (h < 0 || h > 48 || m > 59 || s > 59) return null;
  return h * 3600 + m * 60 + s;
}

export function sanitizeStopRow(
  stopId: string,
  name: string,
  latRaw: string,
  lonRaw: string
): GtfsStopRow | null {
  const id = stopId.trim().slice(0, 64);
  const cleanName = name.trim().slice(0, 120);
  const lat = Number(latRaw);
  const lon = Number(lonRaw);
  if (
    !id ||
    !cleanName ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    return null;
  }
  return { stopId: id, name: cleanName, lat, lon };
}

export function sanitizeRouteRow(
  routeId: string,
  shortName: string,
  routeTypeRaw?: string
): GtfsRouteRow | null {
  const id = routeId.trim().slice(0, 64);
  const cleanShort = (shortName.trim() || id).slice(0, 24);
  if (!id || !cleanShort) return null;
  const parsedType =
    routeTypeRaw !== undefined && routeTypeRaw.trim() !== ''
      ? Number.parseInt(routeTypeRaw, 10)
      : undefined;
  return {
    routeId: id,
    shortName: cleanShort,
    vehicleType: classifyGtfsRouteType(
      cleanShort,
      Number.isFinite(parsedType) ? parsedType : undefined
    ),
  };
}

export function sanitizeTripRow(
  tripId: string,
  routeId: string,
  serviceId: string,
  headsign: string,
  directionRaw?: string
): GtfsTripRow | null {
  const id = tripId.trim().slice(0, 128);
  const rId = routeId.trim().slice(0, 64);
  const sId = serviceId.trim().slice(0, 64);
  if (!id || !rId) return null;
  const dir = directionRaw === '1' ? 1 : 0;
  return {
    tripId: id,
    routeId: rId,
    serviceId: sId,
    headsign: headsign.trim().slice(0, 120),
    directionId: dir,
  };
}

export function sanitizeStopTimeRow(
  tripId: string,
  stopId: string,
  seqRaw: string,
  arrivalRaw: string,
  departureRaw: string
): GtfsStopTimeRow | null {
  const tId = tripId.trim().slice(0, 128);
  const sId = stopId.trim().slice(0, 64);
  const seq = Number.parseInt(seqRaw, 10);
  const arr = parseGtfsTimeSec(arrivalRaw);
  const dep = parseGtfsTimeSec(departureRaw) ?? arr;
  if (!tId || !sId || !Number.isInteger(seq) || seq < 0 || dep === null) {
    return null;
  }
  return {
    tripId: tId,
    stopId: sId,
    stopSequence: seq,
    arrivalSec: arr ?? dep,
    departureSec: dep,
  };
}

export function sanitizeCalendarRow(cols: {
  serviceId: string;
  monday: string;
  tuesday: string;
  wednesday: string;
  thursday: string;
  friday: string;
  saturday: string;
  sunday: string;
  startDate: string;
  endDate: string;
}): GtfsCalendarRow | null {
  const serviceId = cols.serviceId.trim().slice(0, 64);
  const startDate = cols.startDate.trim();
  const endDate = cols.endDate.trim();
  if (!serviceId || !/^\d{8}$/.test(startDate) || !/^\d{8}$/.test(endDate)) {
    return null;
  }
  const bit = (v: string) => (v.trim() === '1' ? 1 : 0);
  return {
    serviceId,
    monday: bit(cols.monday),
    tuesday: bit(cols.tuesday),
    wednesday: bit(cols.wednesday),
    thursday: bit(cols.thursday),
    friday: bit(cols.friday),
    saturday: bit(cols.saturday),
    sunday: bit(cols.sunday),
    startDate,
    endDate,
  };
}

export function sanitizeCalendarDateRow(
  serviceId: string,
  date: string,
  exceptionTypeRaw: string
): GtfsCalendarDateRow | null {
  const id = serviceId.trim().slice(0, 64);
  const cleanDate = date.trim();
  const ex = Number.parseInt(exceptionTypeRaw, 10);
  if (!id || !/^\d{8}$/.test(cleanDate) || (ex !== 1 && ex !== 2)) {
    return null;
  }
  return { serviceId: id, date: cleanDate, exceptionType: ex };
}

/**
 * Initializes the GTFS schema on an empty temp database.
 */
export async function initializeGtfsSchema(db: GtfsDbAdapter): Promise<void> {
  await db.exec(GTFS_SCHEMA_SQL);
}

/**
 * Creates lookup indexes and restores safe synchronous pragma after bulk import.
 */
export async function finalizeGtfsIndexes(db: GtfsDbAdapter): Promise<void> {
  await db.exec(GTFS_INDEX_SQL);
}

/**
 * Writes import metadata using parameterized INSERT statements.
 */
export async function writeGtfsMetadata(
  db: GtfsDbAdapter,
  meta: GtfsDbMetadata
): Promise<void> {
  const pairs: [string, string][] = [
    ['importedAt', meta.importedAt],
    ['sourceUrl', meta.sourceUrl],
    ['etag', meta.etag ?? ''],
    ['lastModified', meta.lastModified ?? ''],
    ['byteSize', String(Math.max(0, Math.round(meta.byteSize)))],
    ['stopsCount', String(Math.max(0, Math.round(meta.stopsCount)))],
    ['routesCount', String(Math.max(0, Math.round(meta.routesCount)))],
    ['tripsCount', String(Math.max(0, Math.round(meta.tripsCount)))],
    ['stopTimesCount', String(Math.max(0, Math.round(meta.stopTimesCount)))],
    ['activeDates', JSON.stringify(meta.activeDates)],
  ];
  await db.withTransaction(async () => {
    for (const [key, value] of pairs) {
      await db.run(SQL_INSERT_META, [key, value]);
    }
  });
}

/**
 * Reads metadata rows from an opened GTFS database.
 */
export async function readGtfsMetadata(
  db: GtfsDbAdapter
): Promise<GtfsDbMetadata | null> {
  try {
    const rows = await db.getAll<{ key: string; value: string }>(SQL_SELECT_META);
    if (!rows || rows.length === 0) return null;
    const map = new Map<string, string>();
    for (const row of rows) {
      if (typeof row.key === 'string' && typeof row.value === 'string') {
        map.set(row.key, row.value);
      }
    }
    const importedAt = map.get('importedAt') ?? '';
    const sourceUrl = map.get('sourceUrl') ?? '';
    if (!importedAt || !sourceUrl) return null;

    let activeDates: string[] = [];
    try {
      const parsed = JSON.parse(map.get('activeDates') ?? '[]');
      if (Array.isArray(parsed)) {
        activeDates = parsed.filter((d): d is string => typeof d === 'string' && /^\d{8}$/.test(d));
      }
    } catch {
      activeDates = [];
    }

    return {
      importedAt,
      sourceUrl,
      etag: map.get('etag') || null,
      lastModified: map.get('lastModified') || null,
      byteSize: Number.parseInt(map.get('byteSize') ?? '0', 10) || 0,
      stopsCount: Number.parseInt(map.get('stopsCount') ?? '0', 10) || 0,
      routesCount: Number.parseInt(map.get('routesCount') ?? '0', 10) || 0,
      tripsCount: Number.parseInt(map.get('tripsCount') ?? '0', 10) || 0,
      stopTimesCount: Number.parseInt(map.get('stopTimesCount') ?? '0', 10) || 0,
      activeDates,
    };
  } catch {
    return null;
  }
}

/**
 * File operations contract used by atomic DB swap (injectable for unit testing).
 */
export interface GtfsSwapFileOps {
  exists(name: string): boolean;
  removeIfExists(name: string): void;
  move(fromName: string, toName: string): void;
}

const SIDECAR_SUFFIXES = ['-wal', '-shm', '-journal'] as const;
const dbInvalidationListeners = new Set<() => void>();

/**
 * Registers a callback invoked whenever the on-device GTFS SQLite database
 * is swapped or deleted (e.g. to clear in-memory `stop_times` caches without
 * creating circular imports).
 */
export function registerGtfsDbInvalidationListener(
  listener: () => void
): () => void {
  dbInvalidationListeners.add(listener);
  return () => {
    dbInvalidationListeners.delete(listener);
  };
}

/**
 * Notifies registered listeners that the on-device GTFS SQLite database
 * has been replaced or removed.
 */
export function notifyGtfsDbInvalidated(): void {
  for (const listener of dbInvalidationListeners) {
    try {
      listener();
    } catch {
      // Best-effort listener notification
    }
  }
}

/**
 * Atomically swaps `tmpName` into `finalName`, removing stale SQLite sidecar files
 * so a crashed or interrupted import never corrupts the active database.
 */
export function swapTempDatabaseFiles(
  ops: GtfsSwapFileOps,
  tmpName: string = GTFS_TMP_DB_NAME,
  finalName: string = GTFS_DB_NAME
): void {
  if (!ops.exists(tmpName)) {
    throw new Error('Temp GTFS database does not exist for swap');
  }
  for (const suffix of SIDECAR_SUFFIXES) {
    ops.removeIfExists(`${tmpName}${suffix}`);
    ops.removeIfExists(`${finalName}${suffix}`);
  }
  ops.removeIfExists(finalName);
  ops.move(tmpName, finalName);
  notifyGtfsDbInvalidated();
}

/**
 * Removes temp DB and its SQLite sidecars cleanly (best-effort).
 */
export function cleanupTempDatabaseFiles(
  ops: GtfsSwapFileOps,
  tmpName: string = GTFS_TMP_DB_NAME
): void {
  for (const suffix of ['', ...SIDECAR_SUFFIXES]) {
    try {
      ops.removeIfExists(`${tmpName}${suffix}`);
    } catch {
      // Best effort cleanup
    }
  }
}

/**
 * Prepares a database safely for closing and file replacement.
 */
export async function checkpointAndCloseDb(db: GtfsDbAdapter): Promise<void> {
  try {
    await db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // Expected when journal_mode = DELETE
  }
  await db.close();
}

// ---------------------------------------------------------------------------
// React Native / Expo 54 adapters (lazy-loaded so Node unit tests never fail)
// ---------------------------------------------------------------------------

function loadExpoSqlite(): typeof import('expo-sqlite') {
  return require('expo-sqlite');
}

function loadExpoFileSystem(): typeof import('expo-file-system') {
  return require('expo-file-system');
}

export function createExpoSwapFileOps(): GtfsSwapFileOps {
  const fs = loadExpoFileSystem();
  const baseDir = new fs.Directory(fs.Paths.document, 'SQLite');
  if (!baseDir.exists) {
    baseDir.create({ intermediates: true, idempotent: true });
  }
  const fileFor = (name: string) => new fs.File(baseDir, name);

  return {
    exists: (name) => fileFor(name).exists,
    removeIfExists: (name) => {
      const f = fileFor(name);
      if (f.exists) f.delete();
    },
    move: (fromName, toName) => {
      const src = fileFor(fromName);
      const dst = fileFor(toName);
      src.move(dst);
    },
  };
}

export async function openExpoGtfsDatabase(
  dbName: string = GTFS_DB_NAME
): Promise<GtfsDbAdapter> {
  const sqlite = loadExpoSqlite();
  const db = await sqlite.openDatabaseAsync(dbName);

  return {
    async exec(sql: string) {
      await db.execAsync(sql);
    },
    async run(sql: string, params: readonly SqlParam[] = []) {
      await db.runAsync(sql, params as (string | number | null)[]);
    },
    async getAll<T extends Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ) {
      return (await db.getAllAsync(sql, params as (string | number | null)[])) as T[];
    },
    async withTransaction(fn: () => Promise<void>) {
      await db.withTransactionAsync(fn);
    },
    async close() {
      await db.closeAsync();
    },
  };
}

/**
 * Checks whether the on-device Warsaw GTFS SQLite database exists and is ready.
 */
export async function getGtfsDbStatus(): Promise<GtfsDbStatus> {
  try {
    const ops = createExpoSwapFileOps();
    if (!ops.exists(GTFS_DB_NAME)) {
      return { exists: false, ready: false, meta: null };
    }
    const db = await openExpoGtfsDatabase(GTFS_DB_NAME);
    try {
      const meta = await readGtfsMetadata(db);
      const ready = Boolean(
        meta &&
          meta.stopsCount > 0 &&
          meta.routesCount > 0 &&
          meta.tripsCount > 0 &&
          meta.stopTimesCount > 0
      );
      return { exists: true, ready, meta };
    } finally {
      await db.close();
    }
  } catch {
    return { exists: false, ready: false, meta: null };
  }
}

/**
 * Deletes the on-device Warsaw GTFS SQLite database and any sidecars.
 */
export async function deleteGtfsDb(): Promise<void> {
  const ops = createExpoSwapFileOps();
  cleanupTempDatabaseFiles(ops, GTFS_DB_NAME);
  cleanupTempDatabaseFiles(ops, GTFS_TMP_DB_NAME);
  notifyGtfsDbInvalidated();
}
