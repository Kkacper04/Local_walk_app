/**
 * gtfsLocalRouter.ts — On-device SQLite GTFS departures, live GPS delay matching,
 * and bounded RAPTOR routing (0..5 transfers).
 *
 * Uses pure `GtfsDbAdapter` so unit tests execute directly against real `node:sqlite`
 * while production uses `expo-sqlite` (`gtfs_warsaw.db`). 100% parameterized SQL (`?`).
 */

import type { LatLng } from '../utils/geo';
import {
  createExpoSwapFileOps,
  GTFS_DB_NAME,
  openExpoGtfsDatabase,
  readGtfsMetadata,
  registerGtfsDbInvalidationListener,
  type GtfsDbAdapter,
  type GtfsVehicleType,
  type SqlParam,
} from './gtfsDatabase';
import type {
  DepartureStatus,
  LiveVehiclePosition,
  StopDeparture,
  StopDeparturesResult,
  TransitDataSource,
  TransitStop,
  TransitVehicleType,
} from './ztmTransit';
import type {
  PlannedRoute,
  TransitLeg,
  TransitRoutePreference,
  TransitStep,
} from './transitRouting';

const EARTH_RADIUS_METERS = 6371000;
const METERS_PER_DEG_LAT = 111320;
const DAY_SECONDS = 86400;
const OVERNIGHT_WINDOW_CUTOFF_SEC = 4 * 3600; // 00:00–04:00 Warsaw time
const MAX_SQL_SERVICE_IDS = 200;
const WALK_SPEED_MPS = 1.33; // ~4.8 km/h
const MAX_OFF_ROUTE_METERS = 400;
const MAX_ABS_DELAY_SECONDS = 7200; // ±120 min
const MAX_ACCESS_WALK_METERS = 1200;
const MAX_TRANSFER_WALK_METERS = 400;
const TRANSFER_BUFFER_SEC = 120;
const MAX_FRONTIER_STOPS = 24;
const MAX_TRIPS_PER_ROUND = 48;
const MAX_TRIP_CACHE_ENTRIES = 1500;

const LEG_COLORS: Record<string, string> = {
  metro_M1: '#0052A5',
  metro_M2: '#D52B1E',
  tram: '#E07A2F',
  bus: '#2B7A9E',
  skm: '#2E7D32',
  wkd: '#00838F',
  walk: '#8F9890',
};

function legColor(vt: GtfsVehicleType, line: string): string {
  if (vt === 'metro') {
    return line.trim().toUpperCase() === 'M2' ? LEG_COLORS.metro_M2 : LEG_COLORS.metro_M1;
  }
  return LEG_COLORS[vt] ?? LEG_COLORS.bus;
}

function haversineMeters(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = Math.max(
    0,
    Math.min(
      1,
      sinLat * sinLat +
        Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * sinLon * sinLon
    )
  );
  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function projectPointOnSegment(
  pt: LatLng,
  a: LatLng,
  b: LatLng
): { t: number; distanceMeters: number } {
  const refLatRad = (((a.latitude + b.latitude) * 0.5) * Math.PI) / 180;
  const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos(refLatRad);
  const bx = (b.longitude - a.longitude) * metersPerDegLon;
  const by = (b.latitude - a.latitude) * METERS_PER_DEG_LAT;
  const px = (pt.longitude - a.longitude) * metersPerDegLon;
  const py = (pt.latitude - a.latitude) * METERS_PER_DEG_LAT;
  const segLenSq = bx * bx + by * by;
  const t =
    segLenSq > 1e-6 ? Math.max(0, Math.min(1, (px * bx + py * by) / segLenSq)) : 0;
  return {
    t,
    distanceMeters: Math.hypot(t * bx - px, t * by - py),
  };
}

function closestMidnightShift(targetSec: number, refSec: number): number {
  const diff = targetSec - refSec;
  if (diff > DAY_SECONDS / 2) return diff - DAY_SECONDS;
  if (diff < -DAY_SECONDS / 2) return diff + DAY_SECONDS;
  return diff;
}

export function classifyLocalDelayStatus(delayMinutes: number | null): DepartureStatus {
  if (delayMinutes === null || !Number.isFinite(delayMinutes)) return 'scheduled';
  if (delayMinutes >= 2) return 'delayed';
  if (delayMinutes <= -1) return 'early';
  return 'on_time';
}

export function epochMsToWarsawDateInfo(epochMs: number): {
  yyyymmdd: string;
  weekday: number;
  secOfDay: number;
} {
  const wdMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Warsaw',
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const m: Record<string, string> = {};
    for (const p of fmt.formatToParts(new Date(epochMs))) {
      m[p.type] = p.value;
    }
    if (m.year && m.month && m.day && m.weekday in wdMap && m.hour && m.minute && m.second) {
      return {
        yyyymmdd: `${m.year}${m.month}${m.day}`,
        weekday: wdMap[m.weekday],
        secOfDay:
          (Number.parseInt(m.hour, 10) % 24) * 3600 +
          Number.parseInt(m.minute, 10) * 60 +
          Number.parseInt(m.second, 10),
      };
    }
  } catch {
    // Fallback to UTC+1
  }
  const d = new Date(epochMs + 3600 * 1000);
  return {
    yyyymmdd: `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`,
    weekday: d.getUTCDay(),
    secOfDay: d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds(),
  };
}

export interface LocalStopTimeEntry {
  stopId: string;
  stopName: string;
  lat: number;
  lon: number;
  stopSequence: number;
  arrivalSec: number;
  departureSec: number;
}

export interface LocalDelayMatch {
  matched: true;
  tripId: string;
  delaySeconds: number;
  delayMinutes: number;
  status: DepartureStatus;
  nextStopId: string;
  nextStopName: string;
  etaToNextStopMinutes: number;
}

const tripStopTimesCache = new Map<string, LocalStopTimeEntry[]>();
let testAdapterOverride: GtfsDbAdapter | null = null;

export function clearLocalGtfsRouterCaches(): void {
  tripStopTimesCache.clear();
}

registerGtfsDbInvalidationListener(clearLocalGtfsRouterCaches);

export function setLocalGtfsDbAdapterForTesting(adapter: GtfsDbAdapter | null): void {
  testAdapterOverride = adapter;
  tripStopTimesCache.clear();
}

/**
 * Lightweight check indicating whether an on-device GTFS SQLite database
 * exists (without keeping a database handle open during network I/O).
 */
export function hasLocalGtfsDb(): boolean {
  if (testAdapterOverride) return true;
  try {
    return createExpoSwapFileOps().exists(GTFS_DB_NAME);
  } catch {
    return false;
  }
}

/**
 * Safely runs a callback against the on-device `gtfs_warsaw.db` (or injected test adapter).
 * Returns `null` when the offline DB does not exist, is empty, or fails to open.
 * Never leaks open DB handles.
 */
export async function withLocalGtfsDb<T>(
  fn: (db: GtfsDbAdapter) => Promise<T>
): Promise<T | null> {
  if (testAdapterOverride) {
    try {
      return await fn(testAdapterOverride);
    } catch {
      return null;
    }
  }

  let db: GtfsDbAdapter | null = null;
  try {
    const ops = createExpoSwapFileOps();
    if (!ops.exists(GTFS_DB_NAME)) return null;
    db = await openExpoGtfsDatabase(GTFS_DB_NAME);
    const meta = await readGtfsMetadata(db);
    if (!meta || meta.stopsCount <= 0 || meta.stopTimesCount <= 0) {
      return null;
    }
    return await fn(db);
  } catch {
    return null;
  } finally {
    if (db) {
      try {
        await db.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

/**
 * Returns active GTFS `service_id` values for `nowMs` (`Europe/Warsaw`),
 * or `null` when calendar tables are empty.
 */
export async function getActiveServicesFromDb(
  db: GtfsDbAdapter,
  nowMs: number = Date.now()
): Promise<Set<string> | null> {
  const { yyyymmdd, weekday } = epochMsToWarsawDateInfo(nowMs);
  const dayCols = [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
  ] as const;
  const todayCol = dayCols[weekday] ?? 'monday';

  const calCountRows = await db.getAll<{ c: number }>('SELECT COUNT(*) AS c FROM calendar');
  const cdCountRows = await db.getAll<{ c: number }>('SELECT COUNT(*) AS c FROM calendar_dates');
  const hasCal = Number(calCountRows[0]?.c ?? 0) > 0;
  const hasCd = Number(cdCountRows[0]?.c ?? 0) > 0;
  if (!hasCal && !hasCd) return null;

  const active = new Set<string>();
  if (hasCal) {
    // Column name strictly comes from static `dayCols` tuple above
    const rows = await db.getAll<{ service_id: string }>(
      `SELECT service_id FROM calendar WHERE ${todayCol} = 1 AND start_date <= ? AND end_date >= ?`,
      [yyyymmdd, yyyymmdd]
    );
    for (const r of rows) {
      if (typeof r.service_id === 'string' && r.service_id) active.add(r.service_id);
    }
  }
  if (hasCd) {
    const rows = await db.getAll<{ service_id: string; exception_type: number }>(
      'SELECT service_id, exception_type FROM calendar_dates WHERE date = ?',
      [yyyymmdd]
    );
    for (const r of rows) {
      if (typeof r.service_id !== 'string' || !r.service_id) continue;
      if (Number(r.exception_type) === 1) active.add(r.service_id);
      else if (Number(r.exception_type) === 2) active.delete(r.service_id);
    }
  }
  return active.size > 0 ? active : null;
}

function buildServiceFilterSql(
  services: Set<string> | null,
  paramsOut: SqlParam[]
): string {
  if (!services || services.size === 0 || services.size > MAX_SQL_SERVICE_IDS) {
    return '';
  }
  const list = Array.from(services);
  for (const id of list) {
    paramsOut.push(id);
  }
  return ` AND t.service_id IN (${list.map(() => '?').join(',')})`;
}

async function fetchTripStopTimes(
  db: GtfsDbAdapter,
  tripId: string
): Promise<LocalStopTimeEntry[]> {
  const cached = tripStopTimesCache.get(tripId);
  if (cached) return cached;

  const rows = await db.getAll<{
    stop_id: string;
    name: string;
    lat: number;
    lon: number;
    stop_sequence: number;
    arrival_sec: number;
    departure_sec: number;
  }>(
    `SELECT st.stop_id, s.name, s.lat, s.lon, st.stop_sequence, st.arrival_sec, st.departure_sec
     FROM stop_times st
     JOIN stops s ON s.stop_id = st.stop_id
     WHERE st.trip_id = ?
     ORDER BY st.stop_sequence ASC
     LIMIT 120`,
    [tripId]
  );

  const mapped: LocalStopTimeEntry[] = rows.map((r) => ({
    stopId: String(r.stop_id),
    stopName: String(r.name),
    lat: Number(r.lat),
    lon: Number(r.lon),
    stopSequence: Number(r.stop_sequence),
    arrivalSec: Number(r.arrival_sec),
    departureSec: Number(r.departure_sec),
  }));

  if (tripStopTimesCache.size >= MAX_TRIP_CACHE_ENTRIES) {
    const oldest = tripStopTimesCache.keys().next().value;
    if (oldest !== undefined) tripStopTimesCache.delete(oldest);
  }
  tripStopTimesCache.set(tripId, mapped);
  return mapped;
}

/**
 * Computes real GPS delay by projecting a live vehicle position onto its
 * ordered SQLite GTFS `stop_times` segments.
 */
export function computeLocalTripDelay(
  tripId: string,
  stopTimes: readonly LocalStopTimeEntry[],
  coordinate: LatLng,
  vehicleTimestampMs: number
): LocalDelayMatch | null {
  if (stopTimes.length < 2) return null;
  let bestIdx = -1;
  let bestT = 0;
  let bestDistMeters = Infinity;

  for (let i = 0; i < stopTimes.length - 1; i++) {
    const a = stopTimes[i];
    const b = stopTimes[i + 1];
    const proj = projectPointOnSegment(
      coordinate,
      { latitude: a.lat, longitude: a.lon },
      { latitude: b.lat, longitude: b.lon }
    );
    if (proj.distanceMeters < bestDistMeters) {
      bestDistMeters = proj.distanceMeters;
      bestIdx = i;
      bestT = proj.t;
    }
  }

  if (bestIdx === -1 || bestDistMeters > MAX_OFF_ROUTE_METERS) {
    return null;
  }

  const stopA = stopTimes[bestIdx];
  const stopB = stopTimes[bestIdx + 1];
  const scheduledSec =
    stopA.departureSec + bestT * Math.max(0, stopB.arrivalSec - stopA.departureSec);
  const { secOfDay } = epochMsToWarsawDateInfo(vehicleTimestampMs);
  const delaySeconds = Math.round(closestMidnightShift(secOfDay, scheduledSec));

  if (Math.abs(delaySeconds) > MAX_ABS_DELAY_SECONDS) {
    return null;
  }

  const delayMinutes = Math.round(delaySeconds / 60);
  const atFirstStop = bestT < 0.02 && bestIdx === 0;
  const nextStop = atFirstStop ? stopA : stopB;
  const remainingSec = atFirstStop ? 0 : Math.max(0, stopB.arrivalSec - scheduledSec);

  return {
    matched: true,
    tripId,
    delaySeconds,
    delayMinutes,
    status: classifyLocalDelayStatus(delayMinutes),
    nextStopId: nextStop.stopId,
    nextStopName: nextStop.stopName,
    etaToNextStopMinutes: Math.max(0, Math.round(remainingSec / 60)),
  };
}

/**
 * Enriches keyless live `vehicles.pb` positions with real GPS-computed delays
 * matched against local SQLite `stop_times` (bounded to <= 200 vehicles per call).
 */
export async function enrichVehiclesWithLocalGtfs(
  db: GtfsDbAdapter,
  vehicles: readonly LiveVehiclePosition[]
): Promise<{
  vehicles: LiveVehiclePosition[];
  tripDelayMap: Map<string, LocalDelayMatch>;
}> {
  const tripDelayMap = new Map<string, LocalDelayMatch>();
  const enriched: LiveVehiclePosition[] = [];
  const cap = Math.min(vehicles.length, 200);

  for (let i = 0; i < cap; i++) {
    const v = vehicles[i];
    if (!v.tripId) {
      enriched.push(v);
      continue;
    }

    const stopTimes = await fetchTripStopTimes(db, v.tripId);
    const tsMs = Date.parse(v.updatedAt);
    if (stopTimes.length < 2 || !Number.isFinite(tsMs)) {
      enriched.push(v);
      continue;
    }

    const match = computeLocalTripDelay(v.tripId, stopTimes, v.coordinate, tsMs);
    if (!match) {
      enriched.push(v);
      continue;
    }

    tripDelayMap.set(v.tripId, match);
    enriched.push({
      ...v,
      delayMinutes: match.delayMinutes,
      status: match.status,
      nextStopId: match.nextStopId,
      nextStopName: match.nextStopName,
      dataSource: 'gtfs_sqlite_live_gps',
    });
  }

  for (let i = cap; i < vehicles.length; i++) {
    enriched.push(vehicles[i]);
  }

  return { vehicles: enriched, tripDelayMap };
}

interface StopRowDb {
  [key: string]: unknown;
  stop_id: string;
  name: string;
  lat: number;
  lon: number;
}

async function queryNearbyStops(
  db: GtfsDbAdapter,
  coord: LatLng,
  maxMeters: number,
  limit: number = 16
): Promise<{ stop: StopRowDb; distM: number; walkSec: number }[]> {
  const dLat = maxMeters / METERS_PER_DEG_LAT;
  const dLon = maxMeters / (METERS_PER_DEG_LAT * Math.max(0.2, Math.cos((coord.latitude * Math.PI) / 180)));
  const rows = await db.getAll<StopRowDb>(
    `SELECT stop_id, name, lat, lon
     FROM stops
     WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?
     LIMIT 120`,
    [
      coord.latitude - dLat,
      coord.latitude + dLat,
      coord.longitude - dLon,
      coord.longitude + dLon,
    ]
  );

  const out: { stop: StopRowDb; distM: number; walkSec: number }[] = [];
  for (const stop of rows) {
    const distM = haversineMeters(coord, { latitude: Number(stop.lat), longitude: Number(stop.lon) });
    if (distM <= maxMeters) {
      out.push({ stop, distM, walkSec: Math.round(distM / WALK_SPEED_MPS) });
    }
  }
  out.sort((a, b) => a.distM - b.distM);
  return out.slice(0, limit);
}

/**
 * Returns real GTFS SQLite stop departures filtered by today's active services,
 * overlaying real live GPS `delayMinutes` whenever a matching vehicle is active.
 */
export async function getLocalStopDepartures(
  db: GtfsDbAdapter,
  stop: TransitStop,
  options?: {
    maxCount?: number;
    nowMs?: number;
    tripDelayMap?: Map<string, LocalDelayMatch>;
  }
): Promise<StopDeparturesResult | null> {
  const nowMs = options?.nowMs ?? Date.now();
  const maxCount = Math.max(1, Math.min(20, Math.round(options?.maxCount ?? 6)));
  const { secOfDay } = epochMsToWarsawDateInfo(nowMs);
  const activeServices = await getActiveServicesFromDb(db, nowMs);

  // Match by exact stop_id first, otherwise by proximity within 150 m
  let targetStops = await db.getAll<StopRowDb>(
    'SELECT stop_id, name, lat, lon FROM stops WHERE stop_id = ? LIMIT 1',
    [stop.id]
  );
  if (targetStops.length === 0) {
    const nearby = await queryNearbyStops(db, stop.coordinate, 150, 6);
    targetStops = nearby.map((n) => n.stop);
  }
  if (targetStops.length === 0) return null;

  const stopIds = targetStops.map((s) => s.stop_id);
  const placeholders = stopIds.map(() => '?').join(',');
  const isEarlyMorning = secOfDay < OVERNIGHT_WINDOW_CUTOFF_SEC;
  const prevActiveServices = isEarlyMorning
    ? await getActiveServicesFromDb(db, nowMs - DAY_SECONDS * 1000)
    : null;
  const winStart = Math.max(0, secOfDay - 300);
  const winEnd = secOfDay + 3 * 3600;

  const params: SqlParam[] = [...stopIds];
  let timeAndServiceClause: string;
  if (isEarlyMorning) {
    const todaySvcParams: SqlParam[] = [];
    const todaySvcSql = buildServiceFilterSql(activeServices, todaySvcParams);
    const prevSvcParams: SqlParam[] = [];
    const prevSvcSql = buildServiceFilterSql(prevActiveServices, prevSvcParams);
    const ovStart = secOfDay + DAY_SECONDS - 300;
    const ovEnd = secOfDay + DAY_SECONDS + 3 * 3600;
    timeAndServiceClause = `((st.departure_sec BETWEEN ? AND ?${todaySvcSql}) OR (st.departure_sec BETWEEN ? AND ?${prevSvcSql}))`;
    params.push(winStart, winEnd, ...todaySvcParams, ovStart, ovEnd, ...prevSvcParams);
  } else {
    const todaySvcParams: SqlParam[] = [];
    const todaySvcSql = buildServiceFilterSql(activeServices, todaySvcParams);
    timeAndServiceClause = `st.departure_sec BETWEEN ? AND ?${todaySvcSql}`;
    params.push(winStart, winEnd, ...todaySvcParams);
  }

  let lineClause = '';
  if (stop.lines.length > 0 && stop.lines.length <= 20) {
    lineClause = ` AND UPPER(r.short_name) IN (${stop.lines.map(() => '?').join(',')})`;
    for (const l of stop.lines) params.push(l.trim().toUpperCase());
  }

  const orderByClause = isEarlyMorning
    ? 'CASE WHEN st.departure_sec >= 86400 THEN st.departure_sec - 86400 ELSE st.departure_sec END ASC'
    : 'st.departure_sec ASC';

  const rows = await db.getAll<{
    trip_id: string;
    stop_id: string;
    stop_name: string;
    departure_sec: number;
    short_name: string;
    vehicle_type: string;
    headsign: string;
    service_id: string;
  }>(
    `SELECT st.trip_id, st.stop_id, s.name AS stop_name, st.departure_sec,
            r.short_name, r.vehicle_type, t.headsign, t.service_id
     FROM stop_times st
     JOIN trips t ON t.trip_id = st.trip_id
     JOIN routes r ON r.route_id = t.route_id
     JOIN stops s ON s.stop_id = st.stop_id
     WHERE st.stop_id IN (${placeholders})
       AND ${timeAndServiceClause}${lineClause}
     ORDER BY ${orderByClause}
     LIMIT 120`,
    params
  );

  if (rows.length === 0) return null;

  const departures: StopDeparture[] = [];
  const delayMap = options?.tripDelayMap;

  for (const r of rows) {
    const isOvernightRow = isEarlyMorning && Number(r.departure_sec) >= DAY_SECONDS;
    const relevantServices = isOvernightRow ? prevActiveServices : activeServices;
    if (relevantServices && r.service_id && !relevantServices.has(r.service_id)) {
      continue;
    }
    const match = delayMap?.get(r.trip_id);
    const isLive = Boolean(match?.matched);
    const delaySec = isLive ? match!.delaySeconds : 0;
    const delayMin = isLive ? match!.delayMinutes : null;

    const schedDeltaSec = closestMidnightShift(Number(r.departure_sec), secOfDay);
    const expectedDeltaSec = schedDeltaSec + delaySec;
    if (expectedDeltaSec < -60) continue;

    const etaMinutes = Math.max(0, Math.round(expectedDeltaSec / 60));
    departures.push({
      id: `sqlite-${r.stop_id}-${r.trip_id}-${r.departure_sec}`,
      stopId: String(r.stop_id),
      stopName: String(r.stop_name),
      line: String(r.short_name),
      vehicleType: (r.vehicle_type as TransitVehicleType) || 'bus',
      headsign: String(r.headsign || r.stop_name),
      scheduledTime: new Date(nowMs + schedDeltaSec * 1000).toISOString(),
      expectedTime: new Date(nowMs + expectedDeltaSec * 1000).toISOString(),
      etaMinutes,
      delayMinutes: delayMin,
      status: isLive ? classifyLocalDelayStatus(delayMin) : 'scheduled',
      isLive,
      dataSource: isLive ? 'gtfs_sqlite_live_gps' : 'gtfs_sqlite_local',
    });
  }

  departures.sort((a, b) => a.etaMinutes - b.etaMinutes || a.line.localeCompare(b.line));
  const trimmed = departures.slice(0, maxCount);
  if (trimmed.length === 0) return null;

  const anyLive = trimmed.some((d) => d.isLive);
  return {
    stopId: stop.id,
    stopName: stop.name,
    fetchedAt: nowMs,
    departures: trimmed,
    isLive: anyLive,
    dataSource: anyLive ? 'gtfs_sqlite_live_gps' : 'gtfs_sqlite_local',
    proxyConfigured: false,
    attribution: 'ZTM Warszawa (gtfs.ztm.waw.pl — offline GTFS)',
  };
}

interface RaptorParent {
  kind: 'ride' | 'walk_transfer';
  prevRound: number;
  fromStopId: string;
  toStopId: string;
  tripId?: string;
  line?: string;
  vehicleType?: GtfsVehicleType;
  headsign?: string;
  boardSeq?: number;
  alightSeq?: number;
  boardSec?: number;
  alightSec?: number;
  delaySec?: number;
  isLive?: boolean;
  distanceM?: number;
  walkSec?: number;
}

interface RaptorEntry {
  timeSec: number;
  parent: RaptorParent | null;
  walkAccessM?: number;
  walkAccessSec?: number;
}

/**
 * Runs a fast, bounded SQLite-backed RAPTOR search (`0..5` transfers) over
 * on-device `gtfs_warsaw.db`, overlaying real live GPS delays from `tripDelayMap`.
 */
export async function planLocalGtfsRoutes(
  db: GtfsDbAdapter,
  origin: LatLng,
  destination: LatLng,
  options?: {
    departureMs?: number;
    preferredVehicleTypes?: TransitVehicleType[];
    maxTransfers?: number;
    maxOptions?: number;
    routePreference?: TransitRoutePreference;
    tripDelayMap?: Map<string, LocalDelayMatch>;
  }
): Promise<PlannedRoute[]> {
  const departureMs = options?.departureMs ?? Date.now();
  const maxTransfers = Math.max(0, Math.min(5, Math.round(options?.maxTransfers ?? 5)));
  const maxOptions = Math.max(1, Math.min(8, Math.round(options?.maxOptions ?? 6)));
  const routePreference: TransitRoutePreference = options?.routePreference ?? 'fastest';
  const typeSet =
    options?.preferredVehicleTypes && options.preferredVehicleTypes.length > 0
      ? new Set(options.preferredVehicleTypes)
      : null;

  const { secOfDay: depSecOfDay } = epochMsToWarsawDateInfo(departureMs);
  const isEarlyMorning = depSecOfDay < OVERNIGHT_WINDOW_CUTOFF_SEC;
  const activeServices = await getActiveServicesFromDb(db, departureMs);
  const prevActiveServices = isEarlyMorning
    ? await getActiveServicesFromDb(db, departureMs - DAY_SECONDS * 1000)
    : null;
  const delayMap = options?.tripDelayMap;

  const [originStops, destStops] = await Promise.all([
    queryNearbyStops(db, origin, MAX_ACCESS_WALK_METERS, 16),
    queryNearbyStops(db, destination, MAX_ACCESS_WALK_METERS, 16),
  ]);
  if (originStops.length === 0 || destStops.length === 0) return [];

  const destWalkMap = new Map(destStops.map((d) => [d.stop.stop_id, d]));
  const bestAtStop = new Map<string, number>();
  const rounds: Map<string, RaptorEntry>[] = [];
  const r0 = new Map<string, RaptorEntry>();
  let markedStops = new Set<string>();

  for (const o of originStops) {
    const arrSec = depSecOfDay + o.walkSec;
    r0.set(o.stop.stop_id, {
      timeSec: arrSec,
      parent: null,
      walkAccessM: o.distM,
      walkAccessSec: o.walkSec,
    });
    bestAtStop.set(o.stop.stop_id, arrSec);
    markedStops.add(o.stop.stop_id);
  }
  rounds.push(r0);

  const stopMetaCache = new Map<string, StopRowDb>();
  for (const o of originStops) stopMetaCache.set(o.stop.stop_id, o.stop);
  for (const d of destStops) stopMetaCache.set(d.stop.stop_id, d.stop);

  for (let k = 1; k <= maxTransfers + 1; k++) {
    const prevRound = rounds[k - 1];
    const currRound = new Map<string, RaptorEntry>();
    const nextMarked = new Set<string>();

    const frontier = Array.from(markedStops)
      .map((stopId) => ({ stopId, timeSec: prevRound.get(stopId)?.timeSec ?? Infinity }))
      .filter((x) => Number.isFinite(x.timeSec))
      .sort((a, b) => a.timeSec - b.timeSec)
      .slice(0, MAX_FRONTIER_STOPS);
    if (frontier.length === 0) break;

    const minTime = frontier[0].timeSec + (k > 1 ? TRANSFER_BUFFER_SEC : 0);
    const maxTime = frontier[frontier.length - 1].timeSec + 3600;
    const stopPlaceholders = frontier.map(() => '?').join(',');
    const includeOvernight = isEarlyMorning && minTime < OVERNIGHT_WINDOW_CUTOFF_SEC;
    const params: SqlParam[] = [...frontier.map((f) => f.stopId)];

    let timeAndServiceClause: string;
    if (includeOvernight) {
      const todaySvcParams: SqlParam[] = [];
      const todaySvcSql = buildServiceFilterSql(activeServices, todaySvcParams);
      const prevSvcParams: SqlParam[] = [];
      const prevSvcSql = buildServiceFilterSql(prevActiveServices, prevSvcParams);
      timeAndServiceClause = `((st.departure_sec BETWEEN ? AND ?${todaySvcSql}) OR (st.departure_sec BETWEEN ? AND ?${prevSvcSql}))`;
      params.push(
        Math.max(0, minTime - 1200),
        maxTime,
        ...todaySvcParams,
        minTime + DAY_SECONDS - 1200,
        maxTime + DAY_SECONDS,
        ...prevSvcParams
      );
    } else {
      const todaySvcParams: SqlParam[] = [];
      const todaySvcSql = buildServiceFilterSql(activeServices, todaySvcParams);
      timeAndServiceClause = `st.departure_sec BETWEEN ? AND ?${todaySvcSql}`;
      params.push(Math.max(0, minTime - 1200), maxTime, ...todaySvcParams);
    }

    let typeClause = '';
    if (typeSet) {
      typeClause = ` AND r.vehicle_type IN (${Array.from(typeSet).map(() => '?').join(',')})`;
      for (const vt of typeSet) params.push(vt);
    }

    const orderByClause = includeOvernight
      ? 'CASE WHEN st.departure_sec >= 86400 THEN st.departure_sec - 86400 ELSE st.departure_sec END ASC'
      : 'st.departure_sec ASC';

    const boardings = await db.getAll<{
      trip_id: string;
      stop_id: string;
      stop_sequence: number;
      departure_sec: number;
      route_id: string;
      short_name: string;
      vehicle_type: string;
      headsign: string;
      service_id: string;
    }>(
      `SELECT st.trip_id, st.stop_id, st.stop_sequence, st.departure_sec,
              t.route_id, r.short_name, r.vehicle_type, t.headsign, t.service_id
       FROM stop_times st
       JOIN trips t ON t.trip_id = st.trip_id
       JOIN routes r ON r.route_id = t.route_id
       WHERE st.stop_id IN (${stopPlaceholders})
         AND ${timeAndServiceClause}${typeClause}
       ORDER BY ${orderByClause}
       LIMIT 220`,
      params
    );

    // Pick earliest valid trip per (stop_id, route_id, headsign)
    const chosenTrips = new Map<
      string,
      {
        tripId: string;
        fromStopId: string;
        boardSeq: number;
        boardSec: number;
        line: string;
        vehicleType: GtfsVehicleType;
        headsign: string;
        delaySec: number;
        isLive: boolean;
        isOvernight: boolean;
      }
    >();

    for (const b of boardings) {
      const rawDepSec = Number(b.departure_sec);
      const isOvernightBoarding = includeOvernight && rawDepSec >= DAY_SECONDS;
      const relevantServices = isOvernightBoarding ? prevActiveServices : activeServices;
      if (relevantServices && b.service_id && !relevantServices.has(b.service_id)) continue;
      const entry = prevRound.get(b.stop_id);
      if (!entry) continue;
      const liveMatch = delayMap?.get(b.trip_id);
      const delaySec = liveMatch?.matched ? liveMatch.delaySeconds : 0;
      const normalizedDepSec = isOvernightBoarding ? rawDepSec - DAY_SECONDS : rawDepSec;
      const depSec = normalizedDepSec + delaySec;
      const needBy = entry.timeSec + (k > 1 ? TRANSFER_BUFFER_SEC : 0);
      if (depSec < needBy) continue;
      // Cap single-stop wait time to 35 min (60 min overnight) so multi-transfer "Any"
      // searches never sit for hours waiting at a transfer stop and turn a 50m trip into 3h.
      const maxWaitSec = includeOvernight ? 3600 : 2100;
      if (depSec - needBy > maxWaitSec) continue;

      const groupKey = `${b.stop_id}|${b.route_id}|${b.headsign}`;
      const existing = chosenTrips.get(groupKey);
      if (!existing || depSec < existing.boardSec) {
        chosenTrips.set(groupKey, {
          tripId: String(b.trip_id),
          fromStopId: String(b.stop_id),
          boardSeq: Number(b.stop_sequence),
          boardSec: depSec,
          line: String(b.short_name),
          vehicleType: (b.vehicle_type as GtfsVehicleType) || 'bus',
          headsign: String(b.headsign || ''),
          delaySec,
          isLive: Boolean(liveMatch?.matched),
          isOvernight: isOvernightBoarding,
        });
      }
      if (chosenTrips.size >= MAX_TRIPS_PER_ROUND) break;
    }

    for (const chosen of chosenTrips.values()) {
      const stopTimes = await fetchTripStopTimes(db, chosen.tripId);
      for (const st of stopTimes) {
        if (st.stopSequence <= chosen.boardSeq) continue;
        stopMetaCache.set(st.stopId, {
          stop_id: st.stopId,
          name: st.stopName,
          lat: st.lat,
          lon: st.lon,
        });
        const normalizedArrSec =
          chosen.isOvernight && st.arrivalSec >= DAY_SECONDS
            ? st.arrivalSec - DAY_SECONDS
            : st.arrivalSec;
        const arrSec = normalizedArrSec + chosen.delaySec;
        if (arrSec < (bestAtStop.get(st.stopId) ?? Infinity)) {
          bestAtStop.set(st.stopId, arrSec);
          currRound.set(st.stopId, {
            timeSec: arrSec,
            parent: {
              kind: 'ride',
              prevRound: k - 1,
              fromStopId: chosen.fromStopId,
              toStopId: st.stopId,
              tripId: chosen.tripId,
              line: chosen.line,
              vehicleType: chosen.vehicleType,
              headsign: chosen.headsign || st.stopName,
              boardSeq: chosen.boardSeq,
              alightSeq: st.stopSequence,
              boardSec: chosen.boardSec,
              alightSec: arrSec,
              delaySec: chosen.delaySec,
              isLive: chosen.isLive,
            },
          });
          nextMarked.add(st.stopId);
        }
      }
    }

    // Relax local footpath transfers for a bounded subset of improved stops
    const xferSeeds = Array.from(nextMarked).slice(0, 20);
    for (const stopId of xferSeeds) {
      const base = currRound.get(stopId);
      const stopMeta = stopMetaCache.get(stopId);
      if (!base || !stopMeta) continue;
      const nearby = await queryNearbyStops(
        db,
        { latitude: Number(stopMeta.lat), longitude: Number(stopMeta.lon) },
        MAX_TRANSFER_WALK_METERS,
        6
      );
      for (const n of nearby) {
        if (n.stop.stop_id === stopId) continue;
        stopMetaCache.set(n.stop.stop_id, n.stop);
        const arrSec = base.timeSec + n.walkSec;
        if (arrSec < (bestAtStop.get(n.stop.stop_id) ?? Infinity)) {
          bestAtStop.set(n.stop.stop_id, arrSec);
          currRound.set(n.stop.stop_id, {
            timeSec: arrSec,
            parent: {
              kind: 'walk_transfer',
              prevRound: k,
              fromStopId: stopId,
              toStopId: n.stop.stop_id,
              distanceM: n.distM,
              walkSec: n.walkSec,
            },
          });
          nextMarked.add(n.stop.stop_id);
        }
      }
    }

    rounds.push(currRound);
    if (nextMarked.size === 0) break;
    markedStops = nextMarked;
  }

  // Reconstruct journeys ending at destination-adjacent stops
  const candidates: PlannedRoute[] = [];
  const seenSig = new Set<string>();
  const secToIso = (secOfDay: number) =>
    new Date(departureMs + (secOfDay - depSecOfDay) * 1000).toISOString();

  for (let k = 1; k < rounds.length; k++) {
    for (const [stopId, dInfo] of destWalkMap) {
      const entry = rounds[k].get(stopId);
      if (!entry) continue;

      const rawLegs: RaptorParent[] = [];
      let cursor: RaptorEntry | undefined = entry;
      let guard = 0;
      while (cursor && cursor.parent && guard++ < 20) {
        const p: RaptorParent = cursor.parent;
        rawLegs.push(p);
        cursor = rounds[p.prevRound]?.get(p.fromStopId);
      }
      if (rawLegs.length === 0 || !cursor) continue;
      rawLegs.reverse();

      const rideLegs = rawLegs.filter((l) => l.kind === 'ride');
      if (rideLegs.length === 0) continue;

      const sig = rideLegs.map((l) => `${l.line}:${l.fromStopId}->${l.toStopId}`).join('|');
      if (seenSig.has(sig)) continue;
      seenSig.add(sig);

      const legs: TransitLeg[] = [];
      const steps: TransitStep[] = [];
      let totalDistanceKm = 0;
      let walkingMinutes = 0;
      let anyLive = false;
      let firstDelayMin: number | null = null;
      let firstStatus: DepartureStatus = 'scheduled';
      let nextDepartureInMinutes: number | null = null;

      // Access walk
      const accessDistKm = (cursor.walkAccessM ?? 0) / 1000;
      const accessMin = Math.round((cursor.walkAccessSec ?? 0) / 60);
      const firstStop = stopMetaCache.get(rawLegs[0].fromStopId);
      if (accessDistKm >= 0.04 && firstStop) {
        legs.push({
          id: `sqlite-walk-access-${firstStop.stop_id}`,
          mode: 'walk',
          color: LEG_COLORS.walk,
          fromName: 'Start',
          toName: firstStop.name,
          fromCoord: origin,
          toCoord: { latitude: Number(firstStop.lat), longitude: Number(firstStop.lon) },
          distanceKm: accessDistKm,
          durationMinutes: Math.max(1, accessMin),
          departureTime: new Date(departureMs).toISOString(),
          arrivalTime: secToIso(depSecOfDay + (cursor.walkAccessSec ?? 0)),
          delayMinutes: null,
          status: 'scheduled',
          isLive: false,
          dataSource: 'gtfs_sqlite_local',
          coordinates: [
            origin,
            { latitude: Number(firstStop.lat), longitude: Number(firstStop.lon) },
          ],
          alerts: [],
        });
        totalDistanceKm += accessDistKm;
        walkingMinutes += Math.max(1, accessMin);
      }

      for (let i = 0; i < rawLegs.length; i++) {
        const seg = rawLegs[i];
        const sFrom = stopMetaCache.get(seg.fromStopId);
        const sTo = stopMetaCache.get(seg.toStopId);
        if (!sFrom || !sTo) continue;

        if (seg.kind === 'walk_transfer') {
          const distKm = (seg.distanceM ?? 0) / 1000;
          const mins = Math.max(1, Math.round((seg.walkSec ?? 0) / 60));
          legs.push({
            id: `sqlite-xfer-${i}-${seg.fromStopId}`,
            mode: 'walk',
            color: LEG_COLORS.walk,
            fromName: sFrom.name,
            toName: sTo.name,
            fromCoord: { latitude: Number(sFrom.lat), longitude: Number(sFrom.lon) },
            toCoord: { latitude: Number(sTo.lat), longitude: Number(sTo.lon) },
            distanceKm: distKm,
            durationMinutes: mins,
            delayMinutes: null,
            status: 'scheduled',
            isLive: false,
            dataSource: 'gtfs_sqlite_local',
            coordinates: [
              { latitude: Number(sFrom.lat), longitude: Number(sFrom.lon) },
              { latitude: Number(sTo.lat), longitude: Number(sTo.lon) },
            ],
            alerts: [],
          });
          steps.push({
            id: `sqlite-xfer-step-${i}`,
            mode: 'walk',
            instruction: `Przesiadka: ${sFrom.name} → ${sTo.name}`,
            fromName: sFrom.name,
            toName: sTo.name,
            distanceMeters: Math.round(seg.distanceM ?? 0),
            durationMinutes: mins,
            coordinate: { latitude: Number(sFrom.lat), longitude: Number(sFrom.lon) },
          });
          totalDistanceKm += distKm;
          walkingMinutes += mins;
          continue;
        }

        const allSt = seg.tripId ? await fetchTripStopTimes(db, seg.tripId) : [];
        const slice = allSt.filter(
          (st) =>
            st.stopSequence >= (seg.boardSeq ?? 0) &&
            st.stopSequence <= (seg.alightSeq ?? Number.MAX_SAFE_INTEGER)
        );
        const interStops =
          slice.length >= 2
            ? slice.map((st) => ({
                id: st.stopId,
                name: st.stopName,
                coordinate: { latitude: st.lat, longitude: st.lon },
              }))
            : [
                {
                  id: sFrom.stop_id,
                  name: sFrom.name,
                  coordinate: { latitude: Number(sFrom.lat), longitude: Number(sFrom.lon) },
                },
                {
                  id: sTo.stop_id,
                  name: sTo.name,
                  coordinate: { latitude: Number(sTo.lat), longitude: Number(sTo.lon) },
                },
              ];
        const coords = interStops.map((s) => s.coordinate);
        let segDistKm = 0;
        for (let c = 1; c < coords.length; c++) {
          segDistKm += haversineMeters(coords[c - 1], coords[c]) / 1000;
        }
        const durMin = Math.max(1, Math.round(((seg.alightSec ?? 0) - (seg.boardSec ?? 0)) / 60));
        const delayMin = seg.isLive ? Math.round((seg.delaySec ?? 0) / 60) : null;
        const status: DepartureStatus = seg.isLive
          ? classifyLocalDelayStatus(delayMin)
          : 'scheduled';
        const etaMin = Math.max(0, Math.round(((seg.boardSec ?? depSecOfDay) - depSecOfDay) / 60));
        const vt = seg.vehicleType ?? 'bus';
        const line = seg.line ?? '';
        const legSource: TransitDataSource = seg.isLive
          ? 'gtfs_sqlite_live_gps'
          : 'gtfs_sqlite_local';

        if (nextDepartureInMinutes === null) {
          nextDepartureInMinutes = etaMin;
          firstDelayMin = delayMin;
          firstStatus = status;
        }
        if (seg.isLive) anyLive = true;

        legs.push({
          id: `sqlite-ride-${i}-${line}-${seg.tripId}`,
          mode: vt,
          line,
          vehicleType: vt,
          color: legColor(vt, line),
          headsign: seg.headsign || sTo.name,
          fromName: sFrom.name,
          toName: sTo.name,
          fromCoord: { latitude: Number(sFrom.lat), longitude: Number(sFrom.lon) },
          toCoord: { latitude: Number(sTo.lat), longitude: Number(sTo.lon) },
          stops: Math.max(1, interStops.length - 1),
          intermediateStops: interStops,
          distanceKm: segDistKm,
          durationMinutes: durMin,
          departureTime: secToIso(seg.boardSec ?? depSecOfDay),
          arrivalTime: secToIso(seg.alightSec ?? depSecOfDay + durMin * 60),
          etaMinutes: etaMin,
          delayMinutes: delayMin,
          status,
          isLive: Boolean(seg.isLive),
          dataSource: legSource,
          coordinates: coords,
          alerts: [],
        });

        steps.push({
          id: `sqlite-step-${i}-${line}`,
          mode: vt,
          instruction: `${line} → ${seg.headsign || sTo.name}`,
          line,
          headsign: seg.headsign || sTo.name,
          fromName: sFrom.name,
          toName: sTo.name,
          stopsCount: Math.max(1, interStops.length - 1),
          distanceMeters: Math.round(segDistKm * 1000),
          durationMinutes: durMin,
          coordinate: { latitude: Number(sFrom.lat), longitude: Number(sFrom.lon) },
        });
        totalDistanceKm += segDistKm;
      }

      // Egress walk
      const egressDistKm = dInfo.distM / 1000;
      const egressMin = Math.round(dInfo.walkSec / 60);
      const finalArrSec = entry.timeSec + dInfo.walkSec;
      if (egressDistKm >= 0.04) {
        legs.push({
          id: `sqlite-walk-egress-${dInfo.stop.stop_id}`,
          mode: 'walk',
          color: LEG_COLORS.walk,
          fromName: dInfo.stop.name,
          toName: 'Cel',
          fromCoord: { latitude: Number(dInfo.stop.lat), longitude: Number(dInfo.stop.lon) },
          toCoord: destination,
          distanceKm: egressDistKm,
          durationMinutes: Math.max(1, egressMin),
          departureTime: secToIso(entry.timeSec),
          arrivalTime: secToIso(finalArrSec),
          delayMinutes: null,
          status: 'scheduled',
          isLive: false,
          dataSource: 'gtfs_sqlite_local',
          coordinates: [
            { latitude: Number(dInfo.stop.lat), longitude: Number(dInfo.stop.lon) },
            destination,
          ],
          alerts: [],
        });
        totalDistanceKm += egressDistKm;
        walkingMinutes += Math.max(1, egressMin);
      }

      const totalDurationMinutes = Math.max(1, Math.round((finalArrSec - depSecOfDay) / 60));
      candidates.push({
        id: `sqlite-${rideLegs.map((l) => l.line).join('-')}-${rideLegs[0].fromStopId}-${rideLegs[rideLegs.length - 1].toStopId}-${totalDurationMinutes}`,
        mode: 'transit',
        label: 'alternative',
        hasTransitLeg: true,
        hasLiveSchedule: true,
        badges: rideLegs.map((l) => l.line ?? ''),
        totalDurationMinutes,
        totalDistanceKm,
        departureTime: new Date(departureMs).toISOString(),
        arrivalTime: secToIso(finalArrSec),
        nextDepartureInMinutes,
        transfers: Math.max(0, rideLegs.length - 1),
        walkingMinutes,
        delayMinutes: firstDelayMin,
        status: firstStatus,
        isLive: anyLive,
        dataSource: anyLive ? 'gtfs_sqlite_live_gps' : 'gtfs_sqlite_local',
        legs,
        steps,
        alerts: [],
        warnings: [],
      });
    }
  }

  if (routePreference === 'least_walking') {
    candidates.sort(
      (a, b) =>
        a.walkingMinutes - b.walkingMinutes ||
        a.totalDurationMinutes - b.totalDurationMinutes ||
        a.transfers - b.transfers
    );
  } else {
    candidates.sort(
      (a, b) =>
        a.totalDurationMinutes - b.totalDurationMinutes ||
        a.transfers - b.transfers ||
        a.walkingMinutes - b.walkingMinutes
    );
  }

  // Prune absurdly slow multi-transfer detours (e.g. 3h when a 50m route exists)
  // and strictly dominated routes with more transfers + slower time.
  const fastestMin = candidates.reduce(
    (min, c) => Math.min(min, c.totalDurationMinutes),
    Infinity
  );
  const maxAllowedMin = Number.isFinite(fastestMin)
    ? Math.max(Math.round(fastestMin * 1.65), fastestMin + 25)
    : Infinity;
  const pruned: PlannedRoute[] = [];
  for (const c of candidates) {
    if (c.totalDurationMinutes > maxAllowedMin) continue;
    if (
      c.transfers > 0 &&
      pruned.some(
        (better) =>
          better.transfers < c.transfers &&
          c.totalDurationMinutes >= better.totalDurationMinutes + 3 &&
          c.walkingMinutes >= better.walkingMinutes - 4
      )
    ) {
      continue;
    }
    pruned.push(c);
  }

  if (pruned.length > 0) {
    pruned[0].label = 'fastest';
    const fewest = pruned.find(
      (r) => r.id !== pruned[0].id && r.transfers < pruned[0].transfers
    );
    if (fewest) fewest.label = 'fewest_transfers';
  }

  const sliced = pruned.slice(0, maxOptions);
  // Preserve the best least_walking candidate when slicing if it saves >= 3 min walking vs top route
  if (pruned.length > maxOptions && sliced.length >= 2) {
    let bestWalk: PlannedRoute | null = null;
    for (const c of pruned) {
      if (
        !bestWalk ||
        c.walkingMinutes < bestWalk.walkingMinutes ||
        (c.walkingMinutes === bestWalk.walkingMinutes &&
          c.totalDurationMinutes < bestWalk.totalDurationMinutes)
      ) {
        bestWalk = c;
      }
    }
    if (
      bestWalk &&
      !sliced.some((r) => r.id === bestWalk!.id) &&
      bestWalk.walkingMinutes <= sliced[0].walkingMinutes - 3
    ) {
      sliced[sliced.length - 1] = bestWalk;
    }
  }

  return sliced;
}
