/**
 * ztmTransit.ts — Legal, keyless Warsaw ZTM/WTP transit data service.
 *
 * Verified live keyless endpoints (no API keys, no auth bypass):
 * - WTP WP REST impediments: https://www.wtp.waw.pl/wp-json/wp/v2/impediment
 *   (covers metro M1/M2/ZM1/ZM2, trams, buses, SKM, WKD disruptions)
 * - Overpass API public transit stops (bus/tram/rail stops with graceful fallback
 *   to exact static Warsaw Metro M1/M2 station coordinates from warsawMetro.ts)
 *
 * Verified keyless feeds NOT parsed directly on mobile (documented for future backend proxy):
 * - ZTM static GTFS zip (~50 MB): https://gtfs.ztm.waw.pl/last
 * - Enhanced static GTFS zip (~90 MB): https://mkuran.pl/gtfs/warsaw.zip
 * - GTFS-RT alerts protobuf (CC0 1.0): https://mkuran.pl/gtfs/warsaw/alerts.pb
 * - GTFS-RT vehicle positions protobuf: https://mkuran.pl/gtfs/warsaw/vehicles.pb
 *   (Attribution: "Miasto Stołeczne Warszawa", https://api.um.warszawa.pl)
 * - Note: GTFS-RT trip updates (trips.pb / live stop-level delays) are NOT publicly served.
 *
 * Optional user-owned backend proxy:
 * - Set EXPO_PUBLIC_ZTM_PROXY_URL (HTTPS only, no credentials/query/fragment).
 * - Never embed WARSAW_UM_API_KEY in client code.
 */

import { getMetroLine } from '../data/warsawMetro';
import { WARSAW_TRAM_LINES } from '../data/warsawTramNetwork';
import { WARSAW_BUS_LINES } from '../data/warsawBusNetwork';
import { getDistanceKm, type LatLng } from '../utils/geo';
import { isSafeHttpsUrl, stripHtml } from './metroAlerts';
import {
  classifyWarsawLine,
  MAX_GTFS_RT_BYTES,
  parseGtfsRtVehicles,
} from './gtfsRtDecoder';
import {
  clearLocalGtfsRouterCaches,
  enrichVehiclesWithLocalGtfs,
  getLocalStopDepartures,
  withLocalGtfsDb,
} from './gtfsLocalRouter';

export type TransitVehicleType = 'metro' | 'tram' | 'bus' | 'skm' | 'wkd';
export type DepartureStatus =
  | 'on_time'
  | 'delayed'
  | 'early'
  | 'live_gps'
  | 'scheduled'
  | 'unavailable';
export type TransitDataSource =
  | 'ztm_proxy_live'
  | 'warsaw_um_api_live'
  | 'gtfs_sqlite_live_gps'
  | 'gtfs_sqlite_local'
  | 'gtfs_rt_mkuran_live'
  | 'wtp_rest_live'
  | 'unavailable';

export interface TransitAlert {
  id: number;
  vehicleTypes: TransitVehicleType[];
  lines: string[];
  title: string;
  summary: string;
  url: string;
  updatedAt: string;
  isActive: boolean;
  source: 'wtp_rest_live';
}

export interface TransitAlertsSnapshot {
  fetchedAt: number;
  active: TransitAlert[];
  recentEnded: TransitAlert[];
  byVehicleType: Record<TransitVehicleType, TransitAlert[]>;
  offlineFallback?: boolean;
}

export interface TransitStop {
  id: string;
  name: string;
  vehicleTypes: TransitVehicleType[];
  lines: string[];
  coordinate: LatLng;
  distanceKm: number;
  source: 'metro_static' | 'overpass';
}

export interface StopDeparture {
  id: string;
  stopId: string;
  stopName: string;
  line: string;
  vehicleType: TransitVehicleType;
  headsign: string;
  scheduledTime: string;
  expectedTime: string;
  etaMinutes: number;
  delayMinutes: number | null;
  status: DepartureStatus;
  isLive: boolean;
  dataSource: TransitDataSource;
}

export interface StopDeparturesResult {
  stopId: string;
  stopName: string;
  fetchedAt: number;
  departures: StopDeparture[];
  isLive: boolean;
  dataSource: TransitDataSource;
  proxyConfigured: boolean;
  attribution?: string;
}

export interface LiveVehiclePosition {
  id: string;
  line: string;
  vehicleType: TransitVehicleType;
  coordinate: LatLng;
  heading?: number;
  tripId?: string;
  label?: string;
  brigade?: string;
  speedMps?: number;
  delayMinutes?: number | null;
  status?: DepartureStatus;
  nextStopId?: string;
  nextStopName?: string;
  updatedAt: string;
  dataSource:
    | 'ztm_proxy_live'
    | 'warsaw_um_api_live'
    | 'gtfs_sqlite_live_gps'
    | 'gtfs_rt_mkuran_live';
}

export interface LiveVehiclesResult {
  vehicles: LiveVehiclePosition[];
  isLive: boolean;
  feedTimestampMs: number | null;
  dataSource?:
    | 'ztm_proxy_live'
    | 'warsaw_um_api_live'
    | 'gtfs_sqlite_live_gps'
    | 'gtfs_rt_mkuran_live';
  attribution?: string;
}

export const WARSAW_TRANSIT_DATA_SOURCES = {
  wtpImpedimentsUrl: 'https://www.wtp.waw.pl/wp-json/wp/v2/impediment?per_page=30',
  ztmStaticGtfsUrl: 'https://gtfs.ztm.waw.pl/last',
  mkuranStaticGtfsUrl: 'https://mkuran.pl/gtfs/warsaw.zip',
  mkuranGtfsRtAlertsUrl: 'https://mkuran.pl/gtfs/warsaw/alerts.pb',
  mkuranGtfsRtVehiclesUrl: 'https://mkuran.pl/gtfs/warsaw/vehicles.pb',
  cityHallOpenDataUrl: 'https://dane.um.warszawa.pl',
  daneWarsawVehiclesUrl:
    'https://dane.um.warszawa.pl/api/action/get_ztm_lokalizacja_pojazdow',
  cityHallBusesTramsUrl:
    'https://api.um.warszawa.pl/api/action/busestrams_get/?resource_id=f2e5503e-927d-4ad3-9500-4ab9e55deb59',
  overpassEndpoints: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.openstreetmap.fr/api/interpreter',
  ] as const,
} as const;

export const ZTM_DATA_LIMITATIONS = {
  keylessLiveAlerts: true,
  keylessNearbyStops: true,
  keylessLiveStopDelays: false,
  keylessLiveVehicleGpsInClient: true,
  reason:
    'Live Warsaw GPS vehicle positions are fetched keyless via mkuran.pl/gtfs/warsaw/vehicles.pb (City Hall open data). Precomputed stop-level delays require matching GPS positions against static GTFS schedules (supported via optional proxy/ztm-delay-server.mjs and EXPO_PUBLIC_ZTM_PROXY_URL).',
  attribution:
    'WTP / ZTM Warszawa, Miasto Stołeczne Warszawa (api.um.warszawa.pl) via mkuran.pl, OpenStreetMap contributors',
} as const;

const WTP_MOBILE_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const OVERPASS_USER_AGENT = 'LocalWalkApp/1.0';
const ALERTS_TIMEOUT_MS = 6000;
const ALERTS_CACHE_TTL_MS = 60000;
const OVERPASS_TIMEOUT_MS = 4500;
const STOPS_CACHE_TTL_MS = 5 * 60 * 1000;
const PROXY_TIMEOUT_MS = 4500;
const MAX_SUMMARY_LENGTH = 240;

const M1_TAXONOMY_IDS = new Set([10182, 11088]);
const M2_TAXONOMY_IDS = new Set([10183, 11029]);
const SKM_TAXONOMY_TO_LINE: Record<number, string> = {
  9860: 'S1',
  10571: 'S10',
  12408: 'S11',
  10320: 'ZS1',
  9861: 'S2',
  10572: 'S20',
  10181: 'ZS2',
  9862: 'S3',
  10897: 'S30',
  12340: 'S4',
  12343: 'S40',
};
const WKD_TAXONOMY_IDS = new Set([9864]);

const VALID_VEHICLE_TYPES = new Set<TransitVehicleType>([
  'metro',
  'tram',
  'bus',
  'skm',
  'wkd',
]);

let cachedAlerts: TransitAlertsSnapshot | null = null;
const cachedOverpassStops = new Map<string, { fetchedAt: number; stops: TransitStop[] }>();
const cachedTramTrackPaths = new Map<string, { fetchedAt: number; result: SurfaceRouteGeometry }>();
let cachedKeylessVehicles: {
  fetchedAt: number;
  feedTimestampMs: number | null;
  vehicles: LiveVehiclePosition[];
} | null = null;
let cachedUmApiVehicles: {
  fetchedAt: number;
  feedTimestampMs: number | null;
  vehicles: LiveVehiclePosition[];
} | null = null;
let runtimeWarsawApiKey: string | null = null;
let runtimeZtmProxyUrl: string | null = null;
const VEHICLES_CACHE_TTL_MS = 9000;
const UM_API_CACHE_TTL_MS = 8000;
const VEHICLES_TIMEOUT_MS = 6000;
const TRAM_CACHE_TTL_MS = 10 * 60 * 1000;
const TRAM_OVERPASS_TIMEOUT_MS = 5000;
const CAR_GEOM_ROUTER_BASE = 'https://routing.openstreetmap.de/routed-car/route/v1/driving';
const CAR_GEOM_TIMEOUT_MS = 6000;

function emptyByVehicleType(): Record<TransitVehicleType, TransitAlert[]> {
  return { metro: [], tram: [], bus: [], skm: [], wkd: [] };
}

function isValidLatLng(pt: LatLng | undefined | null): pt is LatLng {
  return Boolean(
    pt &&
      typeof pt.latitude === 'number' &&
      Number.isFinite(pt.latitude) &&
      pt.latitude >= -90 &&
      pt.latitude <= 90 &&
      typeof pt.longitude === 'number' &&
      Number.isFinite(pt.longitude) &&
      pt.longitude >= -180 &&
      pt.longitude <= 180
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function createAbortError(): Error {
  const err = new Error('Request aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * Clears in-memory transit alert and Overpass stop caches (useful for testing).
 */
export function clearZtmTransitCaches(): void {
  cachedAlerts = null;
  cachedOverpassStops.clear();
  cachedTramTrackPaths.clear();
  cachedKeylessVehicles = null;
  cachedUmApiVehicles = null;
  clearLocalGtfsRouterCaches();
}

/**
 * Normalizes a user-pasted `api.um.warszawa.pl` / `dane.um.warszawa.pl` API key:
 * - Strips invisible Unicode format chars (ZWSP, BOM, soft-hyphen) and line breaks/NBSP
 * - Extracts `?key=` or `?apikey=` if the user pasted the full `dane.um.warszawa.pl`
 *   or `api.um.warszawa.pl` success URL
 * - Strips leading `key=` / `apikey=` prefixes and surrounding quotes
 * - Collapses accidental spaces around UUID hyphens (`1234 - 5678` -> `1234-5678`)
 * Returns `null` if the resulting key fails `isSafeWarsawApiKey`.
 */
export function normalizeWarsawApiKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;

  // Strip invisible Unicode formatting/zero-width characters and HTML line-wrap artifacts
  let cleaned = raw
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
    .replace(/[\r\n\t\u00A0]+/g, '')
    .trim();

  if (!cleaned) return null;

  // Strip surrounding quotes if copied from JSON/code/email
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'")) ||
    (cleaned.startsWith('`') && cleaned.endsWith('`'))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  // Extract ?key= or ?apikey= if user pasted the full Warsaw Open Data URL.
  // Avoid URL.searchParams (unimplemented in React Native's Hermes URL polyfill).
  if (/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)*um\.warszawa\.pl\b/i.test(cleaned)) {
    const queryMatch = cleaned.match(/[?&](?:api)?key=([^&#\s]+)/i);
    if (queryMatch?.[1]) {
      try {
        cleaned = decodeURIComponent(queryMatch[1]).trim();
      } catch {
        cleaned = queryMatch[1].trim();
      }
    }
  } else if (/^https?:\/\//i.test(cleaned)) {
    // Reject non-Warsaw URLs outright
    return null;
  }

  // Strip bare `key=` or `apikey=` prefix
  cleaned = cleaned.replace(/^(?:api)?key\s*=\s*/i, '').trim();

  // Collapse spaces around UUID hyphens caused by HTML/PDF copy-paste
  cleaned = cleaned.replace(/\s*-\s*/g, '-');

  if (isSafeWarsawApiKey(cleaned)) {
    return cleaned;
  }

  // If the user copied surrounding label text from dane.um.warszawa.pl
  // (e.g. "Twój klucz API: ..."), extract an embedded JWT or UUID token
  // as long as there are no URL-injection control chars (&, ?, #, /).
  const candidate: string = cleaned;
  if (!/[&?#\\/]/.test(candidate)) {
    const jwtMatch = candidate.match(
      /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/
    );
    if (jwtMatch?.[0] && isSafeWarsawApiKey(jwtMatch[0])) {
      return jwtMatch[0];
    }
    const uuidMatch = candidate.match(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i
    );
    if (uuidMatch?.[0] && isSafeWarsawApiKey(uuidMatch[0])) {
      return uuidMatch[0];
    }
  }

  return null;
}

/**
 * Validates a user-provided `dane.um.warszawa.pl` / `api.um.warszawa.pl` API key
 * (UUID, JWT, or alphanumeric token, 8..2048 chars, no whitespace or URL control chars).
 */
export function isSafeWarsawApiKey(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  const trimmed = key
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
    .trim();
  return trimmed.length >= 8 && trimmed.length <= 2048 && /^[A-Za-z0-9_.~+=-]+$/.test(trimmed);
}

/**
 * Sets or clears the user's in-app runtime `api.um.warszawa.pl` API key.
 * Stored only in memory/user's local device storage; never hardcoded or logged.
 */
export function setRuntimeWarsawApiKey(key: string | null | undefined): void {
  runtimeWarsawApiKey = normalizeWarsawApiKey(key);
  cachedUmApiVehicles = null;
}

export function getConfiguredWarsawApiKey(): string | null {
  return runtimeWarsawApiKey;
}

/**
 * Returns true when the user has configured either a personal Warsaw UM API key
 * or a custom HTTPS ZTM proxy URL.
 */
export function hasConfiguredLiveApi(): boolean {
  return Boolean(getConfiguredWarsawApiKey() || getConfiguredZtmProxyUrl());
}

/**
 * Sets or clears an optional user-supplied HTTPS ZTM proxy URL at runtime.
 */
export function setRuntimeZtmProxyUrl(url: string | null | undefined): void {
  runtimeZtmProxyUrl = isSafeProxyUrl(url) ? url.trim().replace(/\/+$/, '') : null;
  cachedUmApiVehicles = null;
  cachedKeylessVehicles = null;
}

/**
 * Strictly validates an optional ZTM proxy base URL:
 * - HTTPS only
 * - No whitespace or control characters
 * - No embedded credentials (username/password)
 * - No query string or fragment
 */
export function isSafeProxyUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || /[\s\u0000-\u001f\u007f]/.test(trimmed)) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (!parsed.hostname) return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.search || parsed.hash) return false;
  return true;
}

/**
 * Returns the sanitized HTTPS proxy base URL from `EXPO_PUBLIC_ZTM_PROXY_URL`,
 * or `null` when unset or invalid. Never logs or exposes credentials.
 */
export function getConfiguredZtmProxyUrl(): string | null {
  if (runtimeZtmProxyUrl && isSafeProxyUrl(runtimeZtmProxyUrl)) {
    return runtimeZtmProxyUrl;
  }
  const raw =
    typeof process !== 'undefined' && process.env
      ? process.env.EXPO_PUBLIC_ZTM_PROXY_URL
      : undefined;
  if (!isSafeProxyUrl(raw)) return null;
  return raw.trim().replace(/\/+$/, '');
}

/**
 * Returns true when the key is a JWT token issued by the new `dane.um.warszawa.pl` portal.
 */
export function isWarsawJwtApiKey(key: string): boolean {
  return /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key.trim());
}

/**
 * Sends a live vehicle request to either the new `dane.um.warszawa.pl` POST API
 * (for JWT keys via raw `Authorization` header) or legacy `api.um.warszawa.pl` GET API
 * (for older UUID keys).
 */
async function fetchWarsawUmRawFeed(
  cleanKey: string,
  typeNum: 1 | 2,
  signal: AbortSignal
): Promise<Response> {
  if (isWarsawJwtApiKey(cleanKey)) {
    return fetch(WARSAW_TRANSIT_DATA_SOURCES.daneWarsawVehiclesUrl, {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: {
        Authorization: cleanKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': OVERPASS_USER_AGENT,
      },
      body: JSON.stringify({ type: typeNum }),
    });
  }

  const url = `${WARSAW_TRANSIT_DATA_SOURCES.cityHallBusesTramsUrl}&apikey=${encodeURIComponent(cleanKey)}&type=${typeNum}`;
  return fetch(url, {
    signal,
    redirect: 'error',
    headers: { Accept: 'application/json', 'User-Agent': OVERPASS_USER_AGENT },
  });
}

const WARSAW_PARTS_FORMATTER =
  typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function'
    ? (() => {
        try {
          return new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Europe/Warsaw',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          });
        } catch {
          return null;
        }
      })()
    : null;

function getWarsawOffsetMsFallback(utcMs: number): number {
  const d = new Date(utcMs);
  const year = d.getUTCFullYear();
  // EU DST: last Sunday of March 01:00 UTC -> last Sunday of October 01:00 UTC
  const lastSundayUtc = (monthZeroBased: number): number => {
    const lastDay = new Date(Date.UTC(year, monthZeroBased + 1, 0, 1, 0, 0));
    const dayOfWeek = lastDay.getUTCDay();
    return Date.UTC(year, monthZeroBased + 1, -dayOfWeek, 1, 0, 0);
  };
  const dstStart = lastSundayUtc(2); // March
  const dstEnd = lastSundayUtc(9); // October
  return utcMs >= dstStart && utcMs < dstEnd ? 2 * 3600_000 : 1 * 3600_000;
}

function getWarsawOffsetMsAt(utcMs: number): number {
  if (!WARSAW_PARTS_FORMATTER) {
    return getWarsawOffsetMsFallback(utcMs);
  }
  try {
    const parts = WARSAW_PARTS_FORMATTER.formatToParts(new Date(utcMs));
    let year = 0;
    let month = 0;
    let day = 0;
    let hour = 0;
    let minute = 0;
    let second = 0;
    for (const p of parts) {
      if (p.type === 'year') year = Number.parseInt(p.value, 10);
      else if (p.type === 'month') month = Number.parseInt(p.value, 10);
      else if (p.type === 'day') day = Number.parseInt(p.value, 10);
      else if (p.type === 'hour') hour = Number.parseInt(p.value, 10) % 24;
      else if (p.type === 'minute') minute = Number.parseInt(p.value, 10);
      else if (p.type === 'second') second = Number.parseInt(p.value, 10);
    }
    if (year > 0 && month >= 1 && day >= 1) {
      const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
      const offset = asUtc - utcMs;
      if (offset === 3600_000 || offset === 7200_000) {
        return offset;
      }
    }
  } catch {
    // Fall through to deterministic EU DST rule
  }
  return getWarsawOffsetMsFallback(utcMs);
}

/**
 * Parses a Warsaw UM local timestamp (`YYYY-MM-DD HH:mm:ss`, no timezone suffix)
 * explicitly in `Europe/Warsaw` (CET UTC+1 / CEST UTC+2, including DST boundaries)
 * and returns a normalized ISO-8601 UTC string, or `null` if malformed.
 * If `raw` already includes an explicit timezone offset (`Z` or `±HH:MM`), parses it directly.
 */
export function parseWarsawLocalTimestamp(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }

  const m = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/
  );
  if (!m) return null;

  const year = Number.parseInt(m[1], 10);
  const month = Number.parseInt(m[2], 10);
  const day = Number.parseInt(m[3], 10);
  const hour = Number.parseInt(m[4], 10);
  const minute = Number.parseInt(m[5], 10);
  const second = Number.parseInt(m[6], 10);
  const millis = m[7] ? Number.parseInt(m[7].padEnd(3, '0'), 10) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  const guessUtc = Date.UTC(year, month - 1, day, hour, minute, second, millis);
  const check = new Date(guessUtc);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  // Two-pass offset refinement handles CET<->CEST DST transition boundaries cleanly
  const offset1 = getWarsawOffsetMsAt(guessUtc);
  const utc1 = guessUtc - offset1;
  const offset2 = getWarsawOffsetMsAt(utc1);
  const exactUtc = guessUtc - offset2;
  return Number.isFinite(exactUtc) ? new Date(exactUtc).toISOString() : null;
}

/**
 * Parses official Warsaw City Hall (`dane.um.warszawa.pl` direct JSON array or
 * legacy `api.um.warszawa.pl` `{ result: [...] }`) payload into normalized
 * `LiveVehiclePosition` records.
 * Returns `{ ok: false }` when the API responds with an error string (e.g. invalid API key).
 */
export function parseWarsawUmVehicles(
  raw: unknown,
  vehicleType: 'bus' | 'tram',
  nowMs: number = Date.now()
): { ok: true; vehicles: LiveVehiclePosition[]; feedTimestampMs: number | null } | { ok: false } {
  const resultField = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? (raw as { result?: unknown }).result
      : null;
  if (!Array.isArray(resultField)) {
    return { ok: false };
  }

  const vehicles: LiveVehiclePosition[] = [];
  let latestMs: number | null = null;
  // UM Warszawa `Time` strings omit timezone (Warsaw CET/CEST), so allow up to 3h skew
  // while still discarding stale multi-hour / previous-day records.
  const maxStaleMs = 3 * 60 * 60 * 1000;

  for (const item of resultField) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const lat = typeof rec.Lat === 'number' ? rec.Lat : Number(rec.Lat);
    const lon = typeof rec.Lon === 'number' ? rec.Lon : Number(rec.Lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (lat < 51.9 || lat > 52.6 || lon < 20.4 || lon > 21.6) continue;

    const line = typeof rec.Lines === 'string' ? rec.Lines.trim().slice(0, 16) : '';
    if (!line) continue;

    const vehicleNumber =
      typeof rec.VehicleNumber === 'string'
        ? rec.VehicleNumber.trim().slice(0, 32)
        : typeof rec.VehicleNumber === 'number'
          ? String(rec.VehicleNumber)
          : '';
    const brigade =
      typeof rec.Brigade === 'string' ? rec.Brigade.trim().slice(0, 16) : '';

    const rawTime = typeof rec.Time === 'string' ? rec.Time.trim() : '';
    let updatedIso = new Date(nowMs).toISOString();
    if (rawTime) {
      const parsedIso = parseWarsawLocalTimestamp(rawTime);
      const parsedMs = parsedIso ? Date.parse(parsedIso) : Number.NaN;
      if (parsedIso && Number.isFinite(parsedMs)) {
        if (Math.abs(nowMs - parsedMs) > maxStaleMs && parsedMs < nowMs) {
          continue;
        }
        updatedIso = parsedIso;
        if (latestMs === null || parsedMs > latestMs) {
          latestMs = parsedMs;
        }
      }
    }

    const id = vehicleNumber
      ? `um-${vehicleType}-${vehicleNumber}`
      : `um-${vehicleType}-${line}-${brigade || vehicles.length}`;
    vehicles.push({
      id,
      line,
      vehicleType: classifyWarsawLine(line) === 'tram' ? 'tram' : vehicleType,
      coordinate: { latitude: lat, longitude: lon },
      ...(vehicleNumber ? { label: vehicleNumber } : {}),
      ...(brigade ? { brigade } : {}),
      delayMinutes: null,
      status: 'live_gps',
      updatedAt: updatedIso,
      dataSource: 'warsaw_um_api_live',
    });
  }

  return {
    ok: true,
    vehicles,
    feedTimestampMs: latestMs ?? (vehicles.length > 0 ? nowMs : null),
  };
}

/**
 * Tests a user-supplied `api.um.warszawa.pl` API key against the live bus feed.
 * Never logs or exposes the key.
 */
export async function testWarsawApiKey(
  apiKey: string,
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  vehicleCount: number;
  error?: 'invalid_format' | 'invalid_key' | 'network';
}> {
  const cleanKey = normalizeWarsawApiKey(apiKey);
  if (!cleanKey) {
    return { ok: false, vehicleCount: 0, error: 'invalid_format' };
  }
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), VEHICLES_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const res = await fetchWarsawUmRawFeed(cleanKey, 1, controller.signal);
    if (res.status === 401 || res.status === 403) {
      return { ok: false, vehicleCount: 0, error: 'invalid_key' };
    }
    if (!res.ok) {
      return { ok: false, vehicleCount: 0, error: 'network' };
    }
    const json = (await res.json()) as unknown;
    const parsed = parseWarsawUmVehicles(json, 'bus', Date.now());
    if (!parsed.ok) {
      return { ok: false, vehicleCount: 0, error: 'invalid_key' };
    }
    return { ok: true, vehicleCount: parsed.vehicles.length };
  } catch {
    if (signal?.aborted) throw createAbortError();
    return { ok: false, vehicleCount: 0, error: 'network' };
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

function extractLinesFromText(text: string): string[] {
  const found = new Set<string>();

  for (const m of text.matchAll(/\b(Z?M[12])\b/gi)) {
    found.add(m[1].toUpperCase());
  }
  for (const m of text.matchAll(/\b(Z?S(?:1[01]?|20?|30?|40?))\b/gi)) {
    found.add(m[1].toUpperCase());
  }
  if (/\bWKD\b/i.test(text)) {
    found.add('WKD');
  }
  for (const m of text.matchAll(/\b(L\d{1,2}|N\d{2}|E-\d)\b/gi)) {
    found.add(m[1].toUpperCase());
  }

  // Extract lists like "linii: 140, 156, 190" or "linii 17 i 33"
  for (const m of text.matchAll(
    /\blinii[:\s]+([0-9A-Za-z\-]+(?:\s*(?:,|i|oraz)\s*[0-9A-Za-z\-]+)*)/gi
  )) {
    const tokens = m[1].split(/\s*(?:,|i|oraz)\s*/i);
    for (const rawToken of tokens) {
      const token = rawToken.trim().toUpperCase().replace(/[.;:)]+$/, '');
      if (/^(?:\d{1,3}|[A-Z]{1,2}\d{1,2}|E-\d)$/.test(token)) {
        found.add(token);
      }
    }
  }

  return Array.from(found);
}

function classifyVehicleTypes(
  lineNumbers: unknown,
  title: string,
  summary: string,
  extractedLines: string[]
): TransitVehicleType[] {
  const types = new Set<TransitVehicleType>();

  if (Array.isArray(lineNumbers)) {
    for (const rawId of lineNumbers) {
      const id = typeof rawId === 'number' ? rawId : Number(rawId);
      if (M1_TAXONOMY_IDS.has(id) || M2_TAXONOMY_IDS.has(id)) {
        types.add('metro');
      }
      if (id in SKM_TAXONOMY_TO_LINE) {
        types.add('skm');
      }
      if (WKD_TAXONOMY_IDS.has(id)) {
        types.add('wkd');
      }
    }
  }

  const combined = `${title} ${summary}`;
  if (/\bmetr(?:a|o|ze|em)\b|\bpoci[ąa]g[óo]w\s+metra\b|\bZ?M[12]\b/i.test(combined)) {
    types.add('metro');
  }
  if (/\btramwaj(?:e|ów|ow|em|ach)?\b/i.test(combined)) {
    types.add('tram');
  }
  if (/\bautobus(?:y|ów|ow|em|ach)?\b|\bkomunikacj[ai]\s+zast[ęe]pcz/i.test(combined)) {
    types.add('bus');
  }
  if (/\bSKM\b|\bZ?S(?:1[01]?|20?|30?|40?)\b/i.test(combined)) {
    types.add('skm');
  }
  if (/\bWKD\b/i.test(combined)) {
    types.add('wkd');
  }

  for (const line of extractedLines) {
    if (/^Z?M[12]$/.test(line)) {
      types.add(line.startsWith('Z') ? 'bus' : 'metro');
    } else if (/^Z?S(?:1[01]?|20?|30?|40?)$/.test(line)) {
      types.add(line.startsWith('Z') ? 'bus' : 'skm');
    } else if (line === 'WKD') {
      types.add('wkd');
    } else if (/^(?:L\d+|N\d{2}|E-\d|\d{3})$/.test(line)) {
      types.add('bus');
    } else if (/^\d{1,2}$/.test(line)) {
      const n = Number(line);
      if (n >= 1 && n <= 79 && types.size === 0) {
        types.add('tram');
      }
    }
  }

  return Array.from(types);
}

/**
 * Parses raw WTP WP REST `/wp/v2/impediment` JSON items into categorized active
 * and recently ended disruption alerts across metro, tram, bus, SKM, and WKD.
 * HTML tags/entities are stripped safely and URLs are restricted to HTTPS.
 */
export function parseWtpServiceAlerts(
  raw: unknown,
  nowMs: number = Date.now()
): TransitAlertsSnapshot {
  const active: TransitAlert[] = [];
  const recentEnded: TransitAlert[] = [];
  const byVehicleType = emptyByVehicleType();

  if (!Array.isArray(raw)) {
    return { fetchedAt: nowMs, active, recentEnded, byVehicleType };
  }

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;

    const id = typeof record.id === 'number' ? record.id : Number(record.id);
    if (!Number.isFinite(id)) continue;

    const titleObj =
      record.title && typeof record.title === 'object'
        ? (record.title as Record<string, unknown>)
        : undefined;
    const contentObj =
      record.content && typeof record.content === 'object'
        ? (record.content as Record<string, unknown>)
        : undefined;

    const title = stripHtml(titleObj?.rendered ?? record.title);
    const fullSummary = stripHtml(contentObj?.rendered ?? record.content);
    if (!title) continue;

    const summary =
      fullSummary.length > MAX_SUMMARY_LENGTH
        ? `${fullSummary.slice(0, MAX_SUMMARY_LENGTH - 3).trim()}…`
        : fullSummary;

    const lineSet = new Set<string>(extractLinesFromText(`${title} ${fullSummary}`));
    if (Array.isArray(record.line_number)) {
      for (const rawTaxId of record.line_number) {
        const taxId = typeof rawTaxId === 'number' ? rawTaxId : Number(rawTaxId);
        if (taxId === 10182) lineSet.add('M1');
        if (taxId === 11088) lineSet.add('ZM1');
        if (taxId === 10183) lineSet.add('M2');
        if (taxId === 11029) lineSet.add('ZM2');
        if (taxId in SKM_TAXONOMY_TO_LINE) lineSet.add(SKM_TAXONOMY_TO_LINE[taxId]);
        if (WKD_TAXONOMY_IDS.has(taxId)) lineSet.add('WKD');
      }
    }

    const lines = Array.from(lineSet);
    const vehicleTypes = classifyVehicleTypes(
      record.line_number,
      title,
      fullSummary,
      lines
    );

    const meta =
      record.meta && typeof record.meta === 'object'
        ? (record.meta as Record<string, unknown>)
        : {};
    const archivedVal = meta._ztm_is_archived;
    const isArchived =
      archivedVal === '1' || archivedVal === 1 || archivedVal === true;
    const startsEnded =
      /^(?:["„'»\s]*)(?:zako[nń]czon[eyo]|odwo[łl]an[eyo]|przywr[oó]cono\s+(?:ruch|kursowanie|podstawow))\b/i.test(
        title
      ) ||
      /^(?:zako[nń]czon[eyo]\s+utrudnieni|przywr[oó]cono\s+ruch)/i.test(fullSummary);
    const isActive = !isArchived && !startsEnded;

    const rawLink = typeof record.link === 'string' ? record.link.trim() : '';
    const alert: TransitAlert = {
      id,
      vehicleTypes,
      lines,
      title,
      summary,
      url: isSafeHttpsUrl(rawLink) ? rawLink : '',
      updatedAt:
        typeof record.modified === 'string'
          ? record.modified
          : typeof record.date === 'string'
            ? record.date
            : '',
      isActive,
      source: 'wtp_rest_live',
    };

    if (isActive) {
      active.push(alert);
      for (const vt of vehicleTypes) {
        byVehicleType[vt].push(alert);
      }
    } else {
      recentEnded.push(alert);
    }
  }

  return { fetchedAt: nowMs, active, recentEnded, byVehicleType };
}

/**
 * Fetches live Warsaw WTP disruption alerts across all transit modes (keyless HTTPS).
 * Uses a 60s in-memory cache (bypassed via `forceRefresh`), 6s timeout, and falls back
 * gracefully with `offlineFallback: true` without throwing.
 */
export async function fetchWtpServiceAlerts(options?: {
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<TransitAlertsSnapshot> {
  const now = Date.now();
  if (
    !options?.forceRefresh &&
    cachedAlerts &&
    now - cachedAlerts.fetchedAt < ALERTS_CACHE_TTL_MS
  ) {
    return cachedAlerts;
  }

  if (options?.signal?.aborted) {
    return cachedAlerts
      ? { ...cachedAlerts, offlineFallback: true }
      : {
          fetchedAt: now,
          active: [],
          recentEnded: [],
          byVehicleType: emptyByVehicleType(),
          offlineFallback: true,
        };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ALERTS_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(WARSAW_TRANSIT_DATA_SOURCES.wtpImpedimentsUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': WTP_MOBILE_USER_AGENT,
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`WTP API HTTP ${response.status}`);
    }

    const data = await response.json();
    const snapshot = parseWtpServiceAlerts(data, Date.now());
    cachedAlerts = snapshot;
    return snapshot;
  } catch (error) {
    console.warn('WTP service alerts fetch failed:', error instanceof Error ? error.message : 'unknown');
    if (cachedAlerts) {
      return { ...cachedAlerts, offlineFallback: true };
    }
    return {
      fetchedAt: Date.now(),
      active: [],
      recentEnded: [],
      byVehicleType: emptyByVehicleType(),
      offlineFallback: true,
    };
  } finally {
    clearTimeout(timeoutId);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}

function getStaticMetroStopsNear(point: LatLng, radiusKm: number): TransitStop[] {
  const byName = new Map<string, TransitStop>();
  const allStations = [
    ...getMetroLine('M1').stations,
    ...getMetroLine('M2').stations,
  ];

  for (const station of allStations) {
    const distanceKm = getDistanceKm(point, station.coordinate);
    if (distanceKm > radiusKm) continue;

    // Combine transfer hub Świętokrzyska into a single multi-line Metro stop
    const key = station.name.toLowerCase();
    const existing = byName.get(key);
    if (existing) {
      if (!existing.lines.includes(station.line)) {
        existing.lines.push(station.line);
      }
      if (distanceKm < existing.distanceKm) {
        existing.distanceKm = distanceKm;
      }
    } else {
      byName.set(key, {
        id: station.id,
        name: station.name,
        vehicleTypes: ['metro'],
        lines: [station.line],
        coordinate: station.coordinate,
        distanceKm,
        source: 'metro_static',
      });
    }
  }

  return Array.from(byName.values());
}

function getCuratedLinesNearStop(
  coord: LatLng,
  vehicleTypes: ReadonlySet<TransitVehicleType>,
  maxRadiusKm: number = 0.16
): string[] {
  const lines = new Set<string>();
  if (vehicleTypes.has('tram')) {
    for (const corridor of WARSAW_TRAM_LINES) {
      if (corridor.stops.some((s) => getDistanceKm(coord, s.coordinate) <= maxRadiusKm)) {
        lines.add(corridor.line.toUpperCase());
      }
    }
  }
  if (vehicleTypes.has('bus')) {
    for (const corridor of WARSAW_BUS_LINES) {
      if (corridor.stops.some((s) => getDistanceKm(coord, s.coordinate) <= maxRadiusKm)) {
        lines.add(corridor.line.toUpperCase());
      }
    }
  }
  return Array.from(lines);
}

function parseOverpassStopElements(
  raw: unknown,
  origin: LatLng
): TransitStop[] {
  if (!raw || typeof raw !== 'object') return [];
  const elements = (raw as { elements?: unknown }).elements;
  if (!Array.isArray(elements)) return [];

  // Map stop node ID -> line numbers from parent OSM route relations (since Warsaw
  // OSM stop nodes frequently omit `route_ref` and store line refs on `type=route`).
  const nodeLinesFromRels = new Map<number, Set<string>>();
  for (const item of elements) {
    if (!item || typeof item !== 'object') continue;
    const el = item as Record<string, unknown>;
    if (el.type !== 'relation' || !Array.isArray(el.members)) continue;
    const tags =
      el.tags && typeof el.tags === 'object'
        ? (el.tags as Record<string, unknown>)
        : {};
    if (tags.type !== 'route') continue;
    const refRaw = typeof tags.ref === 'string' ? tags.ref.trim().toUpperCase() : '';
    if (!/^(?:M[12]|S\d{1,2}|WKD|L-?\d{1,2}|N\d{2}|E-\d|\d{1,3})$/.test(refRaw)) continue;
    for (const m of el.members) {
      if (!m || typeof m !== 'object') continue;
      const member = m as Record<string, unknown>;
      if (member.type !== 'node' || typeof member.ref !== 'number') continue;
      let set = nodeLinesFromRels.get(member.ref);
      if (!set) {
        set = new Set<string>();
        nodeLinesFromRels.set(member.ref, set);
      }
      set.add(refRaw);
    }
  }

  const stops: TransitStop[] = [];
  const seenKey = new Set<string>();

  for (const item of elements) {
    if (!item || typeof item !== 'object') continue;
    const el = item as Record<string, unknown>;
    if (el.type && el.type !== 'node') continue;
    const lat = typeof el.lat === 'number' ? el.lat : Number.NaN;
    const lon = typeof el.lon === 'number' ? el.lon : Number.NaN;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      continue;
    }

    const tags =
      el.tags && typeof el.tags === 'object'
        ? (el.tags as Record<string, unknown>)
        : {};
    const name = typeof tags.name === 'string' ? tags.name.trim() : '';
    if (!name) continue;

    const vehicleTypes = new Set<TransitVehicleType>();
    if (tags.subway === 'yes' || tags.station === 'subway') vehicleTypes.add('metro');
    if (tags.tram === 'yes' || tags.railway === 'tram_stop') vehicleTypes.add('tram');
    if (tags.bus === 'yes' || tags.highway === 'bus_stop') vehicleTypes.add('bus');
    if (tags.railway === 'station' || tags.railway === 'halt' || tags.train === 'yes') {
      if (/\bWKD\b/i.test(name) || String(tags.operator ?? '').toUpperCase().includes('WKD')) {
        vehicleTypes.add('wkd');
      } else {
        vehicleTypes.add('skm');
      }
    }
    if (vehicleTypes.size === 0) {
      // Skip uncategorized platforms
      continue;
    }

    const lines = new Set<string>();
    // Inspect route_ref, lines, and network:ref (do NOT treat pole ref like '01'/'02' as line numbers)
    for (const field of ['route_ref', 'lines', 'network:ref'] as const) {
      const rawRefs = typeof tags[field] === 'string' ? (tags[field] as string) : '';
      if (!rawRefs) continue;
      for (const token of rawRefs.split(/[;,/\s]+/)) {
        const cleaned = token.trim().toUpperCase();
        if (/^(?:M[12]|S\d{1,2}|WKD|L-?\d{1,2}|N\d{2}|E-\d|\d{1,3})$/.test(cleaned)) {
          lines.add(cleaned);
        }
      }
    }
    if (typeof tags.ref === 'string') {
      const refUpper = tags.ref.trim().toUpperCase();
      if (/^(?:M[12]|S\d{1,2}|WKD|L-?\d{1,2}|N\d{2}|E-\d)$/.test(refUpper)) {
        lines.add(refUpper);
      }
    }
    if (typeof el.id === 'number') {
      const relLines = nodeLinesFromRels.get(el.id);
      if (relLines) {
        for (const rl of relLines) lines.add(rl);
      }
    }

    const coord = { latitude: lat, longitude: lon };
    // Enrich Overpass stops whose OSM node omitted `route_ref` using curated Warsaw stop proximity
    if (lines.size === 0 && (vehicleTypes.has('tram') || vehicleTypes.has('bus'))) {
      for (const curatedLine of getCuratedLinesNearStop(coord, vehicleTypes)) {
        lines.add(curatedLine);
      }
    }

    const dedupeKey = `${name.toLowerCase()}|${lat.toFixed(4)}|${lon.toFixed(4)}`;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);

    stops.push({
      id: `osm-${String(el.id ?? `${lat.toFixed(5)}-${lon.toFixed(5)}`)}`,
      name,
      vehicleTypes: Array.from(vehicleTypes),
      lines: Array.from(lines).slice(0, 12),
      coordinate: coord,
      distanceKm: getDistanceKm(origin, coord),
      source: 'overpass',
    });
  }

  return stops;
}

async function fetchOverpassStops(
  point: LatLng,
  radiusMeters: number,
  externalSignal?: AbortSignal
): Promise<TransitStop[]> {
  const safeRadius = Math.round(clamp(radiusMeters, 100, 2000));
  const cacheKey = `${point.latitude.toFixed(3)},${point.longitude.toFixed(3)}:${Math.round(safeRadius / 100) * 100}`;
  const now = Date.now();
  const cached = cachedOverpassStops.get(cacheKey);
  if (cached && now - cached.fetchedAt < STOPS_CACHE_TTL_MS) {
    return cached.stops.map((stop) => ({
      ...stop,
      distanceKm: getDistanceKm(point, stop.coordinate),
    }));
  }

  const latStr = point.latitude.toFixed(5);
  const lonStr = point.longitude.toFixed(5);
  const query =
    `[out:json][timeout:4];(` +
    `node["highway"="bus_stop"](around:${safeRadius},${latStr},${lonStr});` +
    `node["railway"="tram_stop"](around:${safeRadius},${latStr},${lonStr});` +
    `node["railway"~"^(station|halt)$"](around:${safeRadius},${latStr},${lonStr});` +
    `)->.stops;.stops out body 30;` +
    `rel(bn.stops)["type"="route"]["route"~"^(tram|bus)$"];out body;`;
  const body = `data=${encodeURIComponent(query)}`;

  for (const endpoint of WARSAW_TRANSIT_DATA_SOURCES.overpassEndpoints) {
    if (externalSignal?.aborted) {
      throw createAbortError();
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS);
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': OVERPASS_USER_AGENT,
        },
        body,
      });

      if (!response.ok) continue;
      const json = await response.json();
      const parsed = parseOverpassStopElements(json, point);
      const savedAt = Date.now();
      for (const [k, v] of cachedOverpassStops) {
        if (savedAt - v.fetchedAt >= STOPS_CACHE_TTL_MS) {
          cachedOverpassStops.delete(k);
        }
      }
      if (cachedOverpassStops.size >= 40) {
        const oldestKey = cachedOverpassStops.keys().next().value;
        if (oldestKey !== undefined) cachedOverpassStops.delete(oldestKey);
      }
      cachedOverpassStops.set(cacheKey, { fetchedAt: savedAt, stops: parsed });
      return parsed;
    } catch {
      if (externalSignal?.aborted) {
        throw createAbortError();
      }
      // Try next Overpass mirror; fall back gracefully after loop.
    } finally {
      clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }

  return [];
}

/**
 * Finds nearby Warsaw transit stops combining exact static Metro M1/M2 stations
 * with optional Overpass bus/tram/rail stops. Falls back gracefully to Metro
 * stations if Overpass times out or fails. Never logs raw GPS coordinates.
 */
export async function findNearbyTransitStops(
  point: LatLng,
  options?: {
    radiusMeters?: number;
    limit?: number;
    includeOverpass?: boolean;
    signal?: AbortSignal;
  }
): Promise<TransitStop[]> {
  if (!isValidLatLng(point)) {
    return [];
  }
  if (options?.signal?.aborted) {
    throw createAbortError();
  }

  const radiusMeters = clamp(options?.radiusMeters ?? 900, 100, 2000);
  const limit = Math.round(clamp(options?.limit ?? 12, 1, 30));
  const includeOverpass = options?.includeOverpass !== false;

  const metroStops = getStaticMetroStopsNear(point, radiusMeters / 1000);
  let osmStops: TransitStop[] = [];

  if (includeOverpass) {
    try {
      osmStops = await fetchOverpassStops(point, radiusMeters, options?.signal);
    } catch (err) {
      if (options?.signal?.aborted) throw err;
      osmStops = [];
    }
  }

  const combined: TransitStop[] = [...metroStops];
  const metroNames = new Set(metroStops.map((s) => s.name.toLowerCase()));

  for (const osmStop of osmStops) {
    // Avoid duplicating a Metro station that is already represented with exact coordinates
    if (
      osmStop.vehicleTypes.length === 1 &&
      osmStop.vehicleTypes[0] === 'metro' &&
      metroNames.has(osmStop.name.toLowerCase())
    ) {
      continue;
    }
    combined.push(osmStop);
  }

  combined.sort((a, b) => a.distanceKm - b.distanceKm);
  return combined.slice(0, limit);
}

function getWarsawLocalHour(nowMs: number): number {
  try {
    const formatted = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Warsaw',
      hour: '2-digit',
      hour12: false,
    }).format(new Date(nowMs));
    const parsed = Number.parseInt(formatted, 10);
    if (Number.isFinite(parsed)) return parsed % 24;
  } catch {
    // Fallback to UTC+1 if Intl timezone database is unavailable
  }
  return (new Date(nowMs).getUTCHours() + 1) % 24;
}

function getHeadwayMinutes(vehicleType: TransitVehicleType, hour: number): number {
  const isPeak = (hour >= 7 && hour < 10) || (hour >= 15 && hour < 19);
  const isNight = hour >= 23 || hour < 5;

  switch (vehicleType) {
    case 'metro':
      if (isNight) return 15;
      return isPeak ? 4 : 6;
    case 'tram':
      if (isNight) return 30;
      return isPeak ? 6 : 10;
    case 'bus':
      if (isNight) return 30;
      return isPeak ? 10 : 15;
    case 'skm':
      if (isNight) return 60;
      return isPeak ? 15 : 30;
    case 'wkd':
      if (isNight) return 60;
      return isPeak ? 15 : 20;
  }
}

/**
 * Returns Warsaw Metro's honest typical scheduled headway in minutes for the
 * current Warsaw local time (peak ~4 min, off-peak ~6 min, late night ~15 min).
 * Used on the Metro overlay where live underground GPS is unavailable.
 */
export function getMetroTypicalHeadwayMinutes(nowMs: number = Date.now()): number {
  return getHeadwayMinutes('metro', getWarsawLocalHour(nowMs));
}

function defaultHeadsignsForLine(vehicleType: TransitVehicleType, line: string): string[] {
  if (line === 'M1') return ['Młociny', 'Kabaty'];
  if (line === 'M2') return ['Bródno', 'Bemowo'];
  if (vehicleType === 'skm') return ['Warszawa Śródmieście', 'Lotnisko Chopina'];
  if (vehicleType === 'wkd') return ['Warszawa Śródmieście WKD', 'Grodzisk Maz.'];
  return [];
}

function inferVehicleTypeForLine(stop: TransitStop, line: string): TransitVehicleType {
  if (/^M[12]$/.test(line)) return 'metro';
  if (/^S\d{1,2}$/.test(line)) return 'skm';
  if (line === 'WKD') return 'wkd';
  if (/^\d{1,2}$/.test(line) && stop.vehicleTypes.includes('tram')) return 'tram';
  if (/^(?:L\d+|N\d{2}|E-\d|\d{3})$/.test(line)) return 'bus';
  return stop.vehicleTypes[0] ?? 'bus';
}

function urbanSpeedKmh(vehicleType: TransitVehicleType): number {
  switch (vehicleType) {
    case 'metro':
      return 34;
    case 'skm':
    case 'wkd':
      return 38;
    case 'tram':
      return 18;
    case 'bus':
    default:
      return 19;
  }
}

function parseProxyDepartures(
  raw: unknown,
  stop: TransitStop,
  nowMs: number,
  maxCount: number
): StopDeparturesResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.departures)) return null;

  const isLiveFeed = obj.isLive === true;
  const parsed: StopDeparture[] = [];

  for (let i = 0; i < obj.departures.length && parsed.length < maxCount; i++) {
    const item = obj.departures[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;

    const line = typeof rec.line === 'string' ? rec.line.trim().slice(0, 16) : '';
    const scheduledTime =
      typeof rec.scheduledTime === 'string' ? rec.scheduledTime : '';
    if (!line || !scheduledTime) continue;

    const scheduledMs = Date.parse(scheduledTime);
    if (!Number.isFinite(scheduledMs)) continue;

    const rawVt = typeof rec.vehicleType === 'string' ? rec.vehicleType : '';
    const vehicleType: TransitVehicleType = VALID_VEHICLE_TYPES.has(
      rawVt as TransitVehicleType
    )
      ? (rawVt as TransitVehicleType)
      : inferVehicleTypeForLine(stop, line);

    const itemIsLive = isLiveFeed && rec.isLive !== false;
    const rawDelay =
      itemIsLive &&
      typeof rec.delayMinutes === 'number' &&
      Number.isFinite(rec.delayMinutes)
        ? Math.round(clamp(rec.delayMinutes, -30, 180))
        : null;

    const expectedTime =
      itemIsLive &&
      typeof rec.expectedTime === 'string' &&
      Number.isFinite(Date.parse(rec.expectedTime))
        ? rec.expectedTime
        : rawDelay !== null
          ? new Date(scheduledMs + rawDelay * 60000).toISOString()
          : scheduledTime;

    const expectedMs = Date.parse(expectedTime);
    const etaMinutes = Math.max(0, Math.round((expectedMs - nowMs) / 60000));

    let status: DepartureStatus = 'scheduled';
    if (itemIsLive && rawDelay !== null) {
      if (rawDelay >= 2) status = 'delayed';
      else if (rawDelay <= -1) status = 'early';
      else status = 'on_time';
    }

    const headsign =
      typeof rec.headsign === 'string' && rec.headsign.trim()
        ? stripHtml(rec.headsign).slice(0, 80)
        : stop.name;

    parsed.push({
      id:
        typeof rec.id === 'string' && rec.id.trim()
          ? rec.id.trim().slice(0, 80)
          : `proxy-${stop.id}-${line}-${i}`,
      stopId: stop.id,
      stopName: stop.name,
      line,
      vehicleType,
      headsign,
      scheduledTime,
      expectedTime,
      etaMinutes,
      delayMinutes: rawDelay,
      status,
      isLive: itemIsLive,
      dataSource: 'ztm_proxy_live',
    });
  }

  if (parsed.length === 0) return null;

  const anyLive = parsed.some((d) => d.isLive);
  return {
    stopId: stop.id,
    stopName: stop.name,
    fetchedAt: nowMs,
    departures: parsed,
    isLive: anyLive,
    dataSource: 'ztm_proxy_live',
    proxyConfigured: true,
    attribution:
      typeof obj.attribution === 'string' && obj.attribution.trim()
        ? stripHtml(obj.attribution).slice(0, 160)
        : 'Miasto Stołeczne Warszawa (api.um.warszawa.pl)',
  };
}

/**
 * Fetches live departures for a stop — ZERO hardcoded headway tables.
 *
 * 1. When `EXPO_PUBLIC_ZTM_PROXY_URL` is configured: queries `/v1/departures`
 *    for real GTFS `stop_times` + real GPS-computed delays (`ztm_proxy_live`).
 * 2. Otherwise (keyless): checks live approaching GPS vehicles near the stop
 *    via `fetchLiveVehicles()` (`mkuran.pl/gtfs/warsaw/vehicles.pb`), returning
 *    ONLY genuinely nearby vehicles (`status: 'live_gps'`, `delayMinutes: null`).
 * 3. If neither returns anything: returns `departures: []`, `isLive: false`,
 *    `dataSource: 'unavailable'`.
 */
export async function fetchStopDepartures(
  stop: TransitStop,
  options?: { maxCount?: number; nowMs?: number; signal?: AbortSignal }
): Promise<StopDeparturesResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const maxCount = Math.round(clamp(options?.maxCount ?? 6, 1, 20));
  const proxyUrl = getConfiguredZtmProxyUrl();

  if (options?.signal?.aborted) {
    throw createAbortError();
  }

  if (proxyUrl && isValidLatLng(stop.coordinate)) {
    const params = new URLSearchParams({
      stopId: stop.id,
      stopName: stop.name,
      lat: stop.coordinate.latitude.toFixed(5),
      lon: stop.coordinate.longitude.toFixed(5),
      limit: String(maxCount),
    });
    if (stop.lines.length > 0) {
      params.set('lines', stop.lines.join(','));
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);
    const onExternalAbort = () => controller.abort();
    options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const response = await fetch(`${proxyUrl}/v1/departures?${params.toString()}`, {
        signal: controller.signal,
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          'User-Agent': OVERPASS_USER_AGENT,
        },
      });

      if (response.ok) {
        const data = await response.json();
        const parsed = parseProxyDepartures(data, stop, nowMs, maxCount);
        if (parsed) return parsed;
      }
    } catch {
      if (options?.signal?.aborted) {
        throw createAbortError();
      }
      // Fall through to live keyless GPS vehicle proximity lookup
    } finally {
      clearTimeout(timeoutId);
      options?.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  // 2. Local SQLite GTFS DB + live vehicles.pb GPS delay overlay (zero proxy needed!)
  if (isValidLatLng(stop.coordinate)) {
    const liveFeed = await fetchLiveVehicles({
      near: stop.coordinate,
      radiusKm: 4.5,
      maxCount: 60,
      signal: options?.signal,
    }).catch(() => null);
    if (options?.signal?.aborted) {
      throw createAbortError();
    }

    const localResult = await withLocalGtfsDb(async (db) => {
      const enriched =
        liveFeed && liveFeed.vehicles.length > 0
          ? await enrichVehiclesWithLocalGtfs(db, liveFeed.vehicles)
          : null;
      return getLocalStopDepartures(db, stop, {
        maxCount,
        nowMs,
        tripDelayMap: enriched?.tripDelayMap,
      });
    });

    if (localResult) {
      return localResult;
    }

    // 3. Keyless fallback: real approaching live GPS vehicles only (NEVER fake headways!)
    if (liveFeed && liveFeed.isLive && liveFeed.vehicles.length > 0) {
      const lineFilterSet =
        stop.lines.length > 0
          ? new Set(stop.lines.map((l) => l.trim().toUpperCase()))
          : null;
      const typeFilterSet = new Set(stop.vehicleTypes);

      const approaching: StopDeparture[] = [];
      for (const v of liveFeed.vehicles) {
        const distKm = getDistanceKm(stop.coordinate, v.coordinate);
        if (distKm > 1.5) continue;
        if (lineFilterSet && !lineFilterSet.has(v.line.toUpperCase())) continue;
        if (!lineFilterSet && typeFilterSet.size > 0 && !typeFilterSet.has(v.vehicleType)) {
          continue;
        }
        const etaMinutes = Math.max(
          0,
          Math.round((distKm * 1.2 / urbanSpeedKmh(v.vehicleType)) * 60)
        );
        const etaIso = new Date(nowMs + etaMinutes * 60000).toISOString();

        approaching.push({
          id: `gps-${v.id}-${stop.id}`,
          stopId: stop.id,
          stopName: stop.name,
          line: v.line,
          vehicleType: v.vehicleType,
          headsign: v.nextStopName || stop.name,
          scheduledTime: etaIso,
          expectedTime: etaIso,
          etaMinutes,
          delayMinutes: v.delayMinutes ?? null,
          status: v.delayMinutes !== null && v.delayMinutes !== undefined ? v.status ?? 'live_gps' : 'live_gps',
          isLive: true,
          dataSource: v.dataSource,
        });
      }

      approaching.sort((a, b) => a.etaMinutes - b.etaMinutes || a.line.localeCompare(b.line));
      const trimmed = approaching.slice(0, maxCount);
      if (trimmed.length > 0) {
        const anyMatchedDelay = trimmed.some((d) => d.delayMinutes !== null);
        return {
          stopId: stop.id,
          stopName: stop.name,
          fetchedAt: nowMs,
          departures: trimmed,
          isLive: true,
          dataSource: anyMatchedDelay ? 'gtfs_sqlite_live_gps' : 'gtfs_rt_mkuran_live',
          proxyConfigured: Boolean(proxyUrl),
          attribution: liveFeed.attribution,
        };
      }
    }
  }

  return {
    stopId: stop.id,
    stopName: stop.name,
    fetchedAt: nowMs,
    departures: [],
    isLive: false,
    dataSource: 'unavailable',
    proxyConfigured: Boolean(proxyUrl),
  };
}

function filterAndLimitVehicles(
  vehicles: LiveVehiclePosition[],
  options?: {
    line?: string;
    vehicleType?: TransitVehicleType;
    vehicleTypes?: readonly TransitVehicleType[];
    near?: LatLng;
    radiusKm?: number;
    maxCount?: number;
  }
): LiveVehiclePosition[] {
  const lineFilter = options?.line?.trim().toUpperCase();
  const typeFilter = options?.vehicleType;
  const typesFilter =
    Array.isArray(options?.vehicleTypes) && options.vehicleTypes.length > 0
      ? new Set(options.vehicleTypes.filter((t) => VALID_VEHICLE_TYPES.has(t)))
      : null;
  const maxCount = Math.round(clamp(options?.maxCount ?? 120, 1, 2500));
  const near = options?.near && isValidLatLng(options.near) ? options.near : null;
  const radiusKm = clamp(options?.radiusKm ?? 5, 0.2, 60);

  let out = vehicles;
  if (lineFilter) {
    out = out.filter((v) => v.line.toUpperCase() === lineFilter);
  }
  if (typeFilter && VALID_VEHICLE_TYPES.has(typeFilter)) {
    out = out.filter((v) => v.vehicleType === typeFilter);
  } else if (typesFilter && typesFilter.size > 0) {
    out = out.filter((v) => typesFilter.has(v.vehicleType));
  }
  if (near) {
    out = out
      .map((v) => ({ v, distKm: getDistanceKm(near, v.coordinate) }))
      .filter((item) => item.distKm <= radiusKm)
      .sort((a, b) => a.distKm - b.distKm)
      .map((item) => item.v);
  }
  return out.slice(0, maxCount);
}

/**
 * Fetches live Warsaw transit vehicle GPS positions.
 *
 * - When `EXPO_PUBLIC_ZTM_PROXY_URL` is configured: queries the proxy first so
 *   vehicles include real GTFS-matched `delayMinutes`, `status`, and `nextStopName`.
 * - Without a proxy (or on proxy failure): fetches keyless live GPS directly from
 *   `https://mkuran.pl/gtfs/warsaw/vehicles.pb` (cached 20s, 6s timeout, 2 MB cap)
 *   with `delayMinutes: null` (never fabricating delays without a GTFS schedule).
 */
export async function fetchLiveVehicles(options?: {
  line?: string;
  vehicleType?: TransitVehicleType;
  vehicleTypes?: readonly TransitVehicleType[];
  near?: LatLng;
  radiusKm?: number;
  maxCount?: number;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<LiveVehiclesResult> {
  if (options?.signal?.aborted) {
    throw createAbortError();
  }

  const proxyUrl = getConfiguredZtmProxyUrl();

  // 1. Optional GTFS-matching proxy (provides real delayMinutes + nextStopName)
  if (proxyUrl) {
    const params = new URLSearchParams();
    if (options?.line) params.set('line', options.line.trim().slice(0, 16));
    if (options?.vehicleType && VALID_VEHICLE_TYPES.has(options.vehicleType)) {
      params.set('vehicleType', options.vehicleType);
    }
    if (options?.near && isValidLatLng(options.near)) {
      params.set('lat', options.near.latitude.toFixed(5));
      params.set('lon', options.near.longitude.toFixed(5));
      params.set('radiusKm', String(clamp(options.radiusKm ?? 5, 0.2, 30)));
    }
    if (options?.maxCount) {
      params.set('limit', String(Math.round(clamp(options.maxCount, 1, 500))));
    }
    const qs = params.toString();
    const url = `${proxyUrl}/v1/vehicles${qs ? `?${qs}` : ''}`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);
    const onExternalAbort = () => controller.abort();
    options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        redirect: 'error',
        headers: { Accept: 'application/json', 'User-Agent': OVERPASS_USER_AGENT },
      });
      if (response.ok) {
        const data = (await response.json()) as Record<string, unknown>;
        if (data && Array.isArray(data.vehicles)) {
          const vehicles: LiveVehiclePosition[] = [];
          for (const item of data.vehicles) {
            if (!item || typeof item !== 'object') continue;
            const rec = item as Record<string, unknown>;
            const lat = typeof rec.lat === 'number' ? rec.lat : Number.NaN;
            const lon = typeof rec.lon === 'number' ? rec.lon : Number.NaN;
            const line = typeof rec.line === 'string' ? rec.line.trim().slice(0, 16) : '';
            const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 64) : '';
            if (!id || !line || !isValidLatLng({ latitude: lat, longitude: lon })) continue;

            const rawVt = typeof rec.vehicleType === 'string' ? rec.vehicleType : '';
            const vehicleType: TransitVehicleType = VALID_VEHICLE_TYPES.has(
              rawVt as TransitVehicleType
            )
              ? (rawVt as TransitVehicleType)
              : classifyWarsawLine(line);

            const delayMinutes =
              typeof rec.delayMinutes === 'number' && Number.isFinite(rec.delayMinutes)
                ? Math.round(clamp(rec.delayMinutes, -30, 180))
                : null;
            const status: DepartureStatus | undefined =
              delayMinutes === null
                ? 'scheduled'
                : delayMinutes >= 2
                  ? 'delayed'
                  : delayMinutes <= -1
                    ? 'early'
                    : 'on_time';

            vehicles.push({
              id,
              line,
              vehicleType,
              coordinate: { latitude: lat, longitude: lon },
              heading:
                typeof rec.heading === 'number' && Number.isFinite(rec.heading)
                  ? ((Math.round(rec.heading) % 360) + 360) % 360
                  : undefined,
              tripId:
                typeof rec.tripId === 'string' && rec.tripId.trim()
                  ? rec.tripId.trim().slice(0, 96)
                  : undefined,
              label:
                typeof rec.label === 'string' && rec.label.trim()
                  ? rec.label.trim().slice(0, 32)
                  : undefined,
              speedMps:
                typeof rec.speedMps === 'number' && Number.isFinite(rec.speedMps) && rec.speedMps >= 0
                  ? Math.round(rec.speedMps * 100) / 100
                  : undefined,
              delayMinutes,
              status,
              nextStopId:
                typeof rec.nextStopId === 'string' && rec.nextStopId.trim()
                  ? rec.nextStopId.trim().slice(0, 64)
                  : undefined,
              nextStopName:
                typeof rec.nextStopName === 'string' && rec.nextStopName.trim()
                  ? stripHtml(rec.nextStopName).slice(0, 80)
                  : undefined,
              updatedAt:
                typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
              dataSource: 'ztm_proxy_live',
            });
          }

          const feedTimestampMs =
            typeof data.feedTimestampMs === 'number' && Number.isFinite(data.feedTimestampMs)
              ? data.feedTimestampMs
              : null;
          return {
            vehicles: filterAndLimitVehicles(vehicles, options),
            isLive: vehicles.length > 0,
            feedTimestampMs,
            dataSource: 'ztm_proxy_live',
            attribution:
              typeof data.attribution === 'string' && data.attribution.trim()
                ? stripHtml(data.attribution).slice(0, 160)
                : 'Miasto Stołeczne Warszawa (api.um.warszawa.pl)',
          };
        }
      }
    } catch {
      if (options?.signal?.aborted) throw createAbortError();
      // Fall back to keyless GTFS-RT vehicles.pb
    } finally {
      clearTimeout(timeoutId);
      options?.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  // 2. Direct official Warsaw City Hall API (api.um.warszawa.pl) when user entered their own key
  const enrichIfLocalDb = async (
    filtered: LiveVehiclePosition[],
    feedTimestampMs: number | null,
    fallbackSource: 'warsaw_um_api_live' | 'gtfs_rt_mkuran_live' = 'gtfs_rt_mkuran_live',
    attribution: string = 'Miasto Stołeczne Warszawa (api.um.warszawa.pl) via mkuran.pl'
  ): Promise<LiveVehiclesResult> => {
    if (filtered.length > 0) {
      const enriched = await withLocalGtfsDb((db) =>
        enrichVehiclesWithLocalGtfs(db, filtered)
      );
      if (enriched && enriched.tripDelayMap.size > 0) {
        return {
          vehicles: enriched.vehicles,
          isLive: true,
          feedTimestampMs,
          dataSource: 'gtfs_sqlite_live_gps',
          attribution,
        };
      }
    }
    return {
      vehicles: filtered,
      isLive: filtered.length > 0,
      feedTimestampMs,
      dataSource: fallbackSource,
      attribution,
    };
  };

  const userUmApiKey = getConfiguredWarsawApiKey();
  if (userUmApiKey) {
    const umAttribution = isWarsawJwtApiKey(userUmApiKey)
      ? 'Miasto Stołeczne Warszawa (dane.um.warszawa.pl — własny klucz)'
      : 'Miasto Stołeczne Warszawa (api.um.warszawa.pl — własny klucz)';
    const nowUm = Date.now();
    if (
      !options?.forceRefresh &&
      cachedUmApiVehicles &&
      nowUm - cachedUmApiVehicles.fetchedAt < UM_API_CACHE_TTL_MS
    ) {
      const filtered = filterAndLimitVehicles(cachedUmApiVehicles.vehicles, options);
      return enrichIfLocalDb(
        filtered,
        cachedUmApiVehicles.feedTimestampMs,
        'warsaw_um_api_live',
        umAttribution
      );
    }

    const umController = new AbortController();
    const umTimeoutId = setTimeout(() => umController.abort(), VEHICLES_TIMEOUT_MS);
    const onUmExternalAbort = () => umController.abort();
    options?.signal?.addEventListener('abort', onUmExternalAbort, { once: true });

    try {
      const [busRes, tramRes] = await Promise.all([
        fetchWarsawUmRawFeed(userUmApiKey, 1, umController.signal),
        fetchWarsawUmRawFeed(userUmApiKey, 2, umController.signal),
      ]);

      const combined: LiveVehiclePosition[] = [];
      let latestFeedMs: number | null = null;
      let anyValid = false;

      if (busRes.ok) {
        const parsedBus = parseWarsawUmVehicles(await busRes.json(), 'bus', Date.now());
        if (parsedBus.ok) {
          anyValid = true;
          combined.push(...parsedBus.vehicles);
          if (parsedBus.feedTimestampMs !== null) {
            latestFeedMs = parsedBus.feedTimestampMs;
          }
        }
      }
      if (tramRes.ok) {
        const parsedTram = parseWarsawUmVehicles(await tramRes.json(), 'tram', Date.now());
        if (parsedTram.ok) {
          anyValid = true;
          combined.push(...parsedTram.vehicles);
          if (
            parsedTram.feedTimestampMs !== null &&
            (latestFeedMs === null || parsedTram.feedTimestampMs > latestFeedMs)
          ) {
            latestFeedMs = parsedTram.feedTimestampMs;
          }
        }
      }

      if (anyValid) {
        cachedUmApiVehicles = {
          fetchedAt: Date.now(),
          feedTimestampMs: latestFeedMs,
          vehicles: combined,
        };
        const filtered = filterAndLimitVehicles(combined, options);
        return enrichIfLocalDb(
          filtered,
          latestFeedMs,
          'warsaw_um_api_live',
          umAttribution
        );
      }
    } catch {
      if (options?.signal?.aborted) throw createAbortError();
      // Gracefully fall back to keyless mkuran.pl vehicles.pb
    } finally {
      clearTimeout(umTimeoutId);
      options?.signal?.removeEventListener('abort', onUmExternalAbort);
    }
  }

  // 3. Keyless live GTFS-RT protobuf feed (enriched with local SQLite GTFS delays when DB exists!)

  const now = Date.now();
  if (
    !options?.forceRefresh &&
    cachedKeylessVehicles &&
    now - cachedKeylessVehicles.fetchedAt < VEHICLES_CACHE_TTL_MS
  ) {
    const filtered = filterAndLimitVehicles(cachedKeylessVehicles.vehicles, options);
    return enrichIfLocalDb(filtered, cachedKeylessVehicles.feedTimestampMs);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), VEHICLES_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(WARSAW_TRANSIT_DATA_SOURCES.mkuranGtfsRtVehiclesUrl, {
      signal: controller.signal,
      redirect: 'error',
      headers: {
        Accept: 'application/octet-stream',
        'User-Agent': OVERPASS_USER_AGENT,
      },
    });
    if (!response.ok) {
      return { vehicles: [], isLive: false, feedTimestampMs: null };
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(contentLength) && contentLength > MAX_GTFS_RT_BYTES) {
        return { vehicles: [], isLive: false, feedTimestampMs: null };
      }
    }

    const ab = await response.arrayBuffer();
    if (ab.byteLength === 0 || ab.byteLength > MAX_GTFS_RT_BYTES) {
      return { vehicles: [], isLive: false, feedTimestampMs: null };
    }

    const decoded = parseGtfsRtVehicles(new Uint8Array(ab), Date.now());
    const mapped: LiveVehiclePosition[] = decoded.vehicles.map((v) => ({
      id: v.id,
      line: v.line,
      vehicleType: v.vehicleType,
      coordinate: v.coordinate,
      ...(v.heading !== undefined ? { heading: v.heading } : {}),
      ...(v.tripId ? { tripId: v.tripId } : {}),
      ...(v.label ? { label: v.label } : {}),
      ...(v.speedMps !== undefined ? { speedMps: v.speedMps } : {}),
      delayMinutes: null,
      status: 'live_gps',
      updatedAt: v.updatedAt,
      dataSource: 'gtfs_rt_mkuran_live',
    }));

    cachedKeylessVehicles = {
      fetchedAt: Date.now(),
      feedTimestampMs: decoded.feedTimestampMs,
      vehicles: mapped,
    };

    const filtered = filterAndLimitVehicles(mapped, options);
    return enrichIfLocalDb(filtered, decoded.feedTimestampMs);
  } catch {
    if (options?.signal?.aborted) throw createAbortError();
    if (cachedKeylessVehicles) {
      const filtered = filterAndLimitVehicles(cachedKeylessVehicles.vehicles, options);
      return {
        vehicles: filtered,
        isLive: filtered.length > 0,
        feedTimestampMs: cachedKeylessVehicles.feedTimestampMs,
        dataSource: 'gtfs_rt_mkuran_live',
        attribution: 'Miasto Stołeczne Warszawa (api.um.warszawa.pl) via mkuran.pl',
      };
    }
    return { vehicles: [], isLive: false, feedTimestampMs: null };
  } finally {
    clearTimeout(timeoutId);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}

export interface RailStation {
  id: string;
  name: string;
  coordinate: LatLng;
}

export interface RailCorridor {
  line: string;
  vehicleType: 'skm' | 'wkd';
  color: string;
  avgMinutesPerStop: number;
  stations: RailStation[];
}

export interface RailItineraryCandidate {
  id: string;
  line: string;
  vehicleType: 'skm' | 'wkd';
  color: string;
  headsign: string;
  fromStation: RailStation;
  toStation: RailStation;
  stations: RailStation[];
  coordinates: LatLng[];
  stops: number;
  distanceKm: number;
  estimatedMinutes: number;
  accessWalkKm: number;
  egressWalkKm: number;
  estimatedTotalMin: number;
}

export interface SurfaceRouteGeometry {
  coordinates: LatLng[];
  distanceKm: number;
  isRealGeometry: boolean;
}

/**
 * Curated Warsaw SKM (S1/S2/S3) and WKD rail corridors with real station coordinates
 * so rail transit legs follow actual corridors instead of 2-point straight lines.
 */
export const WARSAW_RAIL_CORRIDORS: readonly RailCorridor[] = [
  {
    line: 'S1',
    vehicleType: 'skm',
    color: '#2E7D32',
    avgMinutesPerStop: 3.1,
    stations: [
      { id: 's1-pruszkow', name: 'Pruszków', coordinate: { latitude: 52.1672, longitude: 20.8056 } },
      { id: 's1-piastow', name: 'Piastów', coordinate: { latitude: 52.1816, longitude: 20.8404 } },
      { id: 's1-ursus-niedzwiadek', name: 'Warszawa Ursus Niedźwiadek', coordinate: { latitude: 52.1932, longitude: 20.8698 } },
      { id: 's1-ursus', name: 'Warszawa Ursus', coordinate: { latitude: 52.1991, longitude: 20.8810 } },
      { id: 's1-wlochy', name: 'Warszawa Włochy', coordinate: { latitude: 52.2072, longitude: 20.9098 } },
      { id: 's1-zachodnia', name: 'Warszawa Zachodnia', coordinate: { latitude: 52.2197, longitude: 20.9656 } },
      { id: 's1-ochota', name: 'Warszawa Ochota', coordinate: { latitude: 52.2255, longitude: 20.9899 } },
      { id: 's1-srodmiescie', name: 'Warszawa Śródmieście', coordinate: { latitude: 52.2292, longitude: 21.0079 } },
      { id: 's1-powisle', name: 'Warszawa Powiśle', coordinate: { latitude: 52.2355, longitude: 21.0282 } },
      { id: 's1-stadion', name: 'Warszawa Stadion', coordinate: { latitude: 52.2427, longitude: 21.0449 } },
      { id: 's1-wschodnia', name: 'Warszawa Wschodnia', coordinate: { latitude: 52.2516, longitude: 21.0522 } },
      { id: 's1-olszynka', name: 'Warszawa Olszynka Grochowska', coordinate: { latitude: 52.2367, longitude: 21.1038 } },
      { id: 's1-goclawek', name: 'Warszawa Gocławek', coordinate: { latitude: 52.2302, longitude: 21.1243 } },
      { id: 's1-wawer', name: 'Warszawa Wawer', coordinate: { latitude: 52.2165, longitude: 21.1636 } },
    ],
  },
  {
    line: 'S2',
    vehicleType: 'skm',
    color: '#2E7D32',
    avgMinutesPerStop: 3.0,
    stations: [
      { id: 's2-lotnisko', name: 'Warszawa Lotnisko Chopina', coordinate: { latitude: 52.1656, longitude: 20.9675 } },
      { id: 's2-sluzewiec', name: 'Warszawa Służewiec', coordinate: { latitude: 52.1763, longitude: 20.9923 } },
      { id: 's2-zwirki', name: 'Warszawa Żwirki i Wigury', coordinate: { latitude: 52.1899, longitude: 20.9810 } },
      { id: 's2-rakowiec', name: 'Warszawa Rakowiec', coordinate: { latitude: 52.2016, longitude: 20.9718 } },
      { id: 's2-al-jerozolimskie', name: 'Warszawa Al. Jerozolimskie', coordinate: { latitude: 52.2055, longitude: 20.9469 } },
      { id: 's2-zachodnia', name: 'Warszawa Zachodnia', coordinate: { latitude: 52.2197, longitude: 20.9656 } },
      { id: 's2-ochota', name: 'Warszawa Ochota', coordinate: { latitude: 52.2255, longitude: 20.9899 } },
      { id: 's2-srodmiescie', name: 'Warszawa Śródmieście', coordinate: { latitude: 52.2292, longitude: 21.0079 } },
      { id: 's2-powisle', name: 'Warszawa Powiśle', coordinate: { latitude: 52.2355, longitude: 21.0282 } },
      { id: 's2-stadion', name: 'Warszawa Stadion', coordinate: { latitude: 52.2427, longitude: 21.0449 } },
      { id: 's2-wschodnia', name: 'Warszawa Wschodnia', coordinate: { latitude: 52.2516, longitude: 21.0522 } },
      { id: 's2-rembertow', name: 'Warszawa Rembertów', coordinate: { latitude: 52.2587, longitude: 21.1604 } },
    ],
  },
  {
    line: 'S3',
    vehicleType: 'skm',
    color: '#2E7D32',
    avgMinutesPerStop: 3.1,
    stations: [
      { id: 's3-lotnisko', name: 'Warszawa Lotnisko Chopina', coordinate: { latitude: 52.1656, longitude: 20.9675 } },
      { id: 's3-sluzewiec', name: 'Warszawa Służewiec', coordinate: { latitude: 52.1763, longitude: 20.9923 } },
      { id: 's3-zwirki', name: 'Warszawa Żwirki i Wigury', coordinate: { latitude: 52.1899, longitude: 20.9810 } },
      { id: 's3-rakowiec', name: 'Warszawa Rakowiec', coordinate: { latitude: 52.2016, longitude: 20.9718 } },
      { id: 's3-al-jerozolimskie', name: 'Warszawa Al. Jerozolimskie', coordinate: { latitude: 52.2055, longitude: 20.9469 } },
      { id: 's3-zachodnia', name: 'Warszawa Zachodnia', coordinate: { latitude: 52.2197, longitude: 20.9656 } },
      { id: 's3-wola', name: 'Warszawa Wola', coordinate: { latitude: 52.2330, longitude: 20.9598 } },
      { id: 's3-mlynow', name: 'Warszawa Młynów', coordinate: { latitude: 52.2383, longitude: 20.9600 } },
      { id: 's3-kolo', name: 'Warszawa Koło', coordinate: { latitude: 52.2481, longitude: 20.9562 } },
      { id: 's3-powazki', name: 'Warszawa Powązki', coordinate: { latitude: 52.2571, longitude: 20.9685 } },
      { id: 's3-gdanska', name: 'Warszawa Gdańska', coordinate: { latitude: 52.2587, longitude: 20.9953 } },
      { id: 's3-zoo', name: 'Warszawa ZOO', coordinate: { latitude: 52.2621, longitude: 21.0156 } },
      { id: 's3-praga', name: 'Warszawa Praga', coordinate: { latitude: 52.2738, longitude: 21.0273 } },
      { id: 's3-torunska', name: 'Warszawa Toruńska', coordinate: { latitude: 52.2881, longitude: 21.0161 } },
      { id: 's3-zeran', name: 'Warszawa Żerań', coordinate: { latitude: 52.3019, longitude: 21.0075 } },
    ],
  },
  {
    line: 'WKD',
    vehicleType: 'wkd',
    color: '#00838F',
    avgMinutesPerStop: 2.8,
    stations: [
      { id: 'wkd-srodmiescie', name: 'Warszawa Śródmieście WKD', coordinate: { latitude: 52.2279, longitude: 21.0019 } },
      { id: 'wkd-ochota', name: 'Warszawa Ochota WKD', coordinate: { latitude: 52.2254, longitude: 20.9891 } },
      { id: 'wkd-zachodnia', name: 'Warszawa Zachodnia WKD', coordinate: { latitude: 52.2194, longitude: 20.9652 } },
      { id: 'wkd-reduta', name: 'Warszawa Reduta Ordona', coordinate: { latitude: 52.2141, longitude: 20.9481 } },
      { id: 'wkd-al-jerozolimskie', name: 'Warszawa Al. Jerozolimskie WKD', coordinate: { latitude: 52.2052, longitude: 20.9465 } },
      { id: 'wkd-rakow', name: 'Warszawa Raków', coordinate: { latitude: 52.1952, longitude: 20.9355 } },
      { id: 'wkd-salomea', name: 'Warszawa Salomea', coordinate: { latitude: 52.1897, longitude: 20.9228 } },
      { id: 'wkd-opacz', name: 'Opacz', coordinate: { latitude: 52.1817, longitude: 20.8998 } },
      { id: 'wkd-michalowice', name: 'Michałowice', coordinate: { latitude: 52.1766, longitude: 20.8780 } },
      { id: 'wkd-pruszkow', name: 'Pruszków WKD', coordinate: { latitude: 52.1645, longitude: 20.8124 } },
    ],
  },
];

/**
 * Pure graph solver finding Warsaw SKM (S1/S2/S3) and WKD corridor itineraries
 * using curated real station sequences.
 */
export function findRailItineraries(
  origin: LatLng,
  destination: LatLng,
  allowedTypes?: readonly TransitVehicleType[],
  maxAccessWalkKm: number = 2.6
): RailItineraryCandidate[] {
  if (!isValidLatLng(origin) || !isValidLatLng(destination)) return [];

  const allowSkm = !allowedTypes || allowedTypes.length === 0 || allowedTypes.includes('skm');
  const allowWkd = !allowedTypes || allowedTypes.length === 0 || allowedTypes.includes('wkd');
  if (!allowSkm && !allowWkd) return [];

  const candidates: RailItineraryCandidate[] = [];

  for (const corridor of WARSAW_RAIL_CORRIDORS) {
    if (corridor.vehicleType === 'skm' && !allowSkm) continue;
    if (corridor.vehicleType === 'wkd' && !allowWkd) continue;

    let startIdx = 0;
    let startDist = Infinity;
    let endIdx = 0;
    let endDist = Infinity;

    for (let i = 0; i < corridor.stations.length; i++) {
      const s = corridor.stations[i];
      const dStart = getDistanceKm(origin, s.coordinate);
      if (dStart < startDist) {
        startDist = dStart;
        startIdx = i;
      }
      const dEnd = getDistanceKm(destination, s.coordinate);
      if (dEnd < endDist) {
        endDist = dEnd;
        endIdx = i;
      }
    }

    if (
      startIdx === endIdx ||
      startDist > maxAccessWalkKm ||
      endDist > maxAccessWalkKm
    ) {
      continue;
    }

    const forward = endIdx > startIdx;
    const segmentStations = forward
      ? corridor.stations.slice(startIdx, endIdx + 1)
      : corridor.stations.slice(endIdx, startIdx + 1).reverse();
    const coordinates = segmentStations.map((s) => s.coordinate);

    let distanceKm = 0;
    for (let i = 1; i < coordinates.length; i++) {
      distanceKm += getDistanceKm(coordinates[i - 1], coordinates[i]);
    }
    const stops = segmentStations.length - 1;
    const estimatedMinutes = Math.max(2, Math.round(stops * corridor.avgMinutesPerStop));
    const accessWalkMin = (startDist * 1.25 / 4.8) * 60;
    const egressWalkMin = (endDist * 1.25 / 4.8) * 60;
    const headsign = forward
      ? corridor.stations[corridor.stations.length - 1].name
      : corridor.stations[0].name;

    candidates.push({
      id: `rail-${corridor.line}-${segmentStations[0].id}-${segmentStations[segmentStations.length - 1].id}`,
      line: corridor.line,
      vehicleType: corridor.vehicleType,
      color: corridor.color,
      headsign,
      fromStation: segmentStations[0],
      toStation: segmentStations[segmentStations.length - 1],
      stations: segmentStations,
      coordinates,
      stops,
      distanceKm,
      estimatedMinutes,
      accessWalkKm: startDist,
      egressWalkKm: endDist,
      estimatedTotalMin: Math.round(accessWalkMin + 6 + estimatedMinutes + egressWalkMin),
    });
  }

  candidates.sort((a, b) => a.estimatedTotalMin - b.estimatedTotalMin || b.stops - a.stops);
  return candidates;
}

function measurePolylineKm(coords: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += getDistanceKm(coords[i - 1], coords[i]);
  }
  return total;
}

function solveTramTrackShortestPath(
  raw: unknown,
  from: LatLng,
  to: LatLng,
  maxSnapKm: number = 0.3
): SurfaceRouteGeometry | null {
  if (!raw || typeof raw !== 'object') return null;
  const elements = (raw as { elements?: unknown }).elements;
  if (!Array.isArray(elements) || elements.length === 0) return null;

  const nodes = new Map<string, LatLng>();
  const adjacency = new Map<string, { id: string; weight: number }[]>();
  const toKey = (pt: LatLng) => `${pt.latitude.toFixed(5)},${pt.longitude.toFixed(5)}`;

  const addEdge = (a: string, b: string, weight: number) => {
    if (a === b) return;
    let listA = adjacency.get(a);
    if (!listA) {
      listA = [];
      adjacency.set(a, listA);
    }
    listA.push({ id: b, weight });
    let listB = adjacency.get(b);
    if (!listB) {
      listB = [];
      adjacency.set(b, listB);
    }
    listB.push({ id: a, weight });
  };

  for (const el of elements) {
    if (!el || typeof el !== 'object') continue;
    const geom = (el as { geometry?: unknown }).geometry;
    if (!Array.isArray(geom) || geom.length < 2) continue;

    let prevKey: string | null = null;
    let prevCoord: LatLng | null = null;
    for (const pt of geom) {
      if (!pt || typeof pt !== 'object') continue;
      const lat = (pt as { lat?: unknown }).lat;
      const lon = (pt as { lon?: unknown }).lon;
      if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) {
        prevKey = null;
        prevCoord = null;
        continue;
      }
      const coord: LatLng = { latitude: lat, longitude: lon };
      const key = toKey(coord);
      if (!nodes.has(key)) nodes.set(key, coord);
      if (prevKey && prevCoord) {
        addEdge(prevKey, key, getDistanceKm(prevCoord, coord));
      }
      prevKey = key;
      prevCoord = coord;
    }
  }

  if (nodes.size < 2) return null;

  let startKey: string | null = null;
  let startBest = Infinity;
  let endKey: string | null = null;
  let endBest = Infinity;

  for (const [key, coord] of nodes) {
    const dStart = getDistanceKm(from, coord);
    if (dStart < startBest) {
      startBest = dStart;
      startKey = key;
    }
    const dEnd = getDistanceKm(to, coord);
    if (dEnd < endBest) {
      endBest = dEnd;
      endKey = key;
    }
  }

  if (!startKey || !endKey || startKey === endKey || startBest > maxSnapKm || endBest > maxSnapKm) {
    return null;
  }

  // Dijkstra shortest path over OSM tramway nodes (small local subgraph)
  const dist = new Map<string, number>([[startKey, 0]]);
  const prev = new Map<string, string>();
  const visited = new Set<string>();
  const queue: { id: string; d: number }[] = [{ id: startKey, d: 0 }];

  while (queue.length > 0 && visited.size < 2500) {
    let minIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].d < queue[minIdx].d) minIdx = i;
    }
    const current = queue.splice(minIdx, 1)[0];
    if (visited.has(current.id)) continue;
    visited.add(current.id);
    if (current.id === endKey) break;

    const neighbors = adjacency.get(current.id);
    if (!neighbors) continue;
    for (const edge of neighbors) {
      if (visited.has(edge.id)) continue;
      const nd = current.d + edge.weight;
      if (nd < (dist.get(edge.id) ?? Infinity)) {
        dist.set(edge.id, nd);
        prev.set(edge.id, current.id);
        queue.push({ id: edge.id, d: nd });
      }
    }
  }

  if (!prev.has(endKey)) return null;

  const path: LatLng[] = [];
  let cursor: string | undefined = endKey;
  while (cursor) {
    const coord = nodes.get(cursor);
    if (coord) path.push(coord);
    if (cursor === startKey) break;
    cursor = prev.get(cursor);
  }
  path.reverse();
  if (path.length < 2) return null;

  return {
    coordinates: path,
    distanceKm: measurePolylineKm(path),
    isRealGeometry: true,
  };
}

async function fetchOsrmRoadGeometry(
  from: LatLng,
  to: LatLng,
  intermediateStops: readonly LatLng[] = [],
  externalSignal?: AbortSignal
): Promise<SurfaceRouteGeometry | null> {
  if (externalSignal?.aborted) throw createAbortError();
  const points = [from, ...intermediateStops.filter(isValidLatLng), to];
  const coordStr = points.map((p) => `${p.longitude},${p.latitude}`).join(';');
  const url = `${CAR_GEOM_ROUTER_BASE}/${coordStr}?overview=full&geometries=geojson`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CAR_GEOM_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': OVERPASS_USER_AGENT },
    });
    if (!response.ok) return null;

    const json = (await response.json()) as Record<string, unknown>;
    if (!json || json.code !== 'Ok' || !Array.isArray(json.routes) || !json.routes[0]) {
      return null;
    }
    const route = json.routes[0] as Record<string, unknown>;
    const geom = route.geometry as Record<string, unknown> | undefined;
    if (!geom || !Array.isArray(geom.coordinates)) return null;

    const coords: LatLng[] = geom.coordinates
      .filter(
        (pt: unknown): pt is [number, number] =>
          Array.isArray(pt) &&
          pt.length >= 2 &&
          Number.isFinite(pt[0]) &&
          Number.isFinite(pt[1])
      )
      .map(([lng, lat]) => ({ latitude: lat, longitude: lng }));

    if (coords.length < 2) return null;
    const distanceKm =
      typeof route.distance === 'number' && Number.isFinite(route.distance)
        ? Math.max(0.05, route.distance / 1000)
        : measurePolylineKm(coords);
    return { coordinates: coords, distanceKm, isRealGeometry: true };
  } catch {
    if (externalSignal?.aborted) throw createAbortError();
    return null;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Fetches real Warsaw track/street geometry for tram, bus, SKM, or WKD legs so
 * transit polylines follow actual tracks, streets, and bridges instead of 2-point lines.
 *
 * - `tram`: tries cached Overpass `way["railway"="tram"]` shortest path first, then OSRM `routed-car`.
 * - `bus`: uses OSRM `routed-car` between ordered stops.
 * - `skm` / `wkd`: prefers curated rail corridor stations when matched, else OSRM `routed-car`.
 */
export async function fetchSurfaceRouteGeometry(
  mode: 'tram' | 'bus' | 'skm' | 'wkd',
  from: LatLng,
  to: LatLng,
  options?: {
    line?: string;
    intermediateStops?: LatLng[];
    signal?: AbortSignal;
  }
): Promise<SurfaceRouteGeometry> {
  if (!isValidLatLng(from) || !isValidLatLng(to)) {
    return { coordinates: [], distanceKm: 0, isRealGeometry: false };
  }
  if (options?.signal?.aborted) {
    throw createAbortError();
  }

  // 1. For tram legs, try Overpass railway=tram track graph in padded bbox.
  // Trams MUST NEVER fall back to car-road OSRM routing (which draws trams off tracks).
  if (mode === 'tram') {
    const cacheKey = `${from.latitude.toFixed(3)},${from.longitude.toFixed(3)}->${to.latitude.toFixed(3)},${to.longitude.toFixed(3)}`;
    const cached = cachedTramTrackPaths.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < TRAM_CACHE_TTL_MS) {
      return cached.result;
    }

    const pad = 0.012;
    const allPts = [from, ...(options?.intermediateStops ?? []).filter(isValidLatLng), to];
    let minLat = from.latitude;
    let maxLat = from.latitude;
    let minLon = from.longitude;
    let maxLon = from.longitude;
    for (const pt of allPts) {
      if (pt.latitude < minLat) minLat = pt.latitude;
      if (pt.latitude > maxLat) maxLat = pt.latitude;
      if (pt.longitude < minLon) minLon = pt.longitude;
      if (pt.longitude > maxLon) maxLon = pt.longitude;
    }
    const south = Math.max(-90, minLat - pad).toFixed(5);
    const north = Math.min(90, maxLat + pad).toFixed(5);
    const west = Math.max(-180, minLon - pad).toFixed(5);
    const east = Math.min(180, maxLon + pad).toFixed(5);
    const query = `[out:json][timeout:5];way["railway"="tram"](${south},${west},${north},${east});out geom;`;
    const body = `data=${encodeURIComponent(query)}`;

    for (const endpoint of WARSAW_TRANSIT_DATA_SOURCES.overpassEndpoints) {
      if (options?.signal?.aborted) throw createAbortError();
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), TRAM_OVERPASS_TIMEOUT_MS + 1500);
      const onExternalAbort = () => controller.abort();
      options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
            'User-Agent': OVERPASS_USER_AGENT,
          },
          body,
        });
        if (!response.ok) continue;
        const json = await response.json();
        const solved = solveTramTrackShortestPath(json, from, to);
        if (solved) {
          if (cachedTramTrackPaths.size >= 24) {
            const oldestKey = cachedTramTrackPaths.keys().next().value;
            if (oldestKey !== undefined) cachedTramTrackPaths.delete(oldestKey);
          }
          cachedTramTrackPaths.set(cacheKey, { fetchedAt: Date.now(), result: solved });
          return solved;
        }
      } catch {
        if (options?.signal?.aborted) throw createAbortError();
      } finally {
        clearTimeout(timeoutId);
        options?.signal?.removeEventListener('abort', onExternalAbort);
      }
    }

    // Do NOT route trams onto car streets via OSRM routed-car: return ordered tram stops instead
    const stopCoords = allPts.length >= 2 ? allPts : [from, to];
    const approxKm = Math.max(0.05, measurePolylineKm(stopCoords));
    return {
      coordinates: stopCoords,
      distanceKm: approxKm,
      isRealGeometry: false,
    };
  }

  // 2. Street/bridge geometry via OSRM routed-car (for bus, tram fallback, or unmapped rail)
  const roadGeom = await fetchOsrmRoadGeometry(
    from,
    to,
    options?.intermediateStops ?? [],
    options?.signal
  );
  if (roadGeom) {
    return roadGeom;
  }

  // 3. Final offline fallback (explicitly flagged isRealGeometry: false)
  const straightKm = Math.max(0.05, getDistanceKm(from, to) * 1.22);
  return {
    coordinates: [from, to],
    distanceKm: straightKm,
    isRealGeometry: false,
  };
}
