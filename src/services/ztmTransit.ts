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
import { getDistanceKm, type LatLng } from '../utils/geo';
import { isSafeHttpsUrl, stripHtml } from './metroAlerts';

export type TransitVehicleType = 'metro' | 'tram' | 'bus' | 'skm' | 'wkd';
export type DepartureStatus = 'on_time' | 'delayed' | 'early' | 'scheduled';
export type TransitDataSource =
  | 'ztm_proxy_live'
  | 'wtp_rest_live'
  | 'warsaw_schedule_estimate';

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
  updatedAt: string;
  dataSource: 'ztm_proxy_live';
}

export const WARSAW_TRANSIT_DATA_SOURCES = {
  wtpImpedimentsUrl: 'https://www.wtp.waw.pl/wp-json/wp/v2/impediment?per_page=30',
  ztmStaticGtfsUrl: 'https://gtfs.ztm.waw.pl/last',
  mkuranStaticGtfsUrl: 'https://mkuran.pl/gtfs/warsaw.zip',
  mkuranGtfsRtAlertsUrl: 'https://mkuran.pl/gtfs/warsaw/alerts.pb',
  mkuranGtfsRtVehiclesUrl: 'https://mkuran.pl/gtfs/warsaw/vehicles.pb',
  cityHallOpenDataUrl: 'https://api.um.warszawa.pl',
  overpassEndpoints: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.openstreetmap.fr/api/interpreter',
  ] as const,
} as const;

export const ZTM_DATA_LIMITATIONS = {
  keylessLiveAlerts: true,
  keylessNearbyStops: true,
  keylessLiveStopDelays: false,
  keylessLiveVehicleGpsInClient: false,
  reason:
    'Warsaw City Hall live GPS API (api.um.warszawa.pl) requires a personal API key and does not expose live stop-level delay predictions without schedule matching. Without EXPO_PUBLIC_ZTM_PROXY_URL, departures honestly show scheduled cadence estimates only.',
  attribution:
    'WTP / ZTM Warszawa, Miasto Stołeczne Warszawa (api.um.warszawa.pl), OpenStreetMap contributors',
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
  const raw =
    typeof process !== 'undefined' && process.env
      ? process.env.EXPO_PUBLIC_ZTM_PROXY_URL
      : undefined;
  if (!isSafeProxyUrl(raw)) return null;
  return raw.trim().replace(/\/+$/, '');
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
    const startsEnded = /^zako[nń]czon[ey]\b/i.test(title);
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

function parseOverpassStopElements(
  raw: unknown,
  origin: LatLng
): TransitStop[] {
  if (!raw || typeof raw !== 'object') return [];
  const elements = (raw as { elements?: unknown }).elements;
  if (!Array.isArray(elements)) return [];

  const stops: TransitStop[] = [];
  const seenKey = new Set<string>();

  for (const item of elements) {
    if (!item || typeof item !== 'object') continue;
    const el = item as Record<string, unknown>;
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
    const rawRefs = typeof tags.route_ref === 'string' ? tags.route_ref : '';
    for (const token of rawRefs.split(/[;,/\s]+/)) {
      const cleaned = token.trim().toUpperCase();
      if (/^(?:M[12]|S\d{1,2}|WKD|L\d{1,2}|N\d{2}|E-\d|\d{1,3})$/.test(cleaned)) {
        lines.add(cleaned);
      }
    }

    const coord = { latitude: lat, longitude: lon };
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
    `);out body 30;`;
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

/**
 * Generates honest scheduled cadence estimates based on typical Warsaw ZTM/WTP
 * headways. Always sets `isLive: false`, `status: 'scheduled'`, and `delayMinutes: null`.
 * Never fabricates live delays or claims real-time GPS accuracy.
 */
export function estimateScheduledDepartures(
  stop: TransitStop,
  nowMs: number = Date.now(),
  maxCount: number = 6
): StopDeparture[] {
  const safeMax = Math.round(clamp(maxCount, 1, 20));
  const hour = getWarsawLocalHour(nowMs);
  const lines =
    stop.lines.length > 0
      ? stop.lines
      : [
          stop.vehicleTypes[0] === 'metro'
            ? 'M1'
            : stop.vehicleTypes[0] === 'tram'
              ? 'TRAM'
              : stop.vehicleTypes[0] === 'skm'
                ? 'SKM'
                : stop.vehicleTypes[0] === 'wkd'
                  ? 'WKD'
                  : 'BUS',
        ];

  const departures: StopDeparture[] = [];

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const vehicleType = inferVehicleTypeForLine(stop, line);
    const headway = getHeadwayMinutes(vehicleType, hour);
    const headsigns = defaultHeadsignsForLine(vehicleType, line);
    const slots = Math.max(1, Math.ceil(safeMax / lines.length));
    const phaseMinutes = (lineIdx * 2) % headway;

    const nowMinute = Math.floor(nowMs / 60000);
    const nextSlotOffset = headway - ((nowMinute - phaseMinutes + headway) % headway);
    const firstEta = nextSlotOffset === 0 ? headway : nextSlotOffset;

    for (let s = 0; s < slots; s++) {
      const etaMinutes = firstEta + s * headway;
      const scheduledMs = nowMs + etaMinutes * 60000;
      const scheduledIso = new Date(scheduledMs).toISOString();
      const headsign =
        headsigns.length > 0 ? headsigns[s % headsigns.length] : stop.name;

      departures.push({
        id: `est-${stop.id}-${line}-${s}-${scheduledMs}`,
        stopId: stop.id,
        stopName: stop.name,
        line,
        vehicleType,
        headsign,
        scheduledTime: scheduledIso,
        expectedTime: scheduledIso,
        etaMinutes,
        delayMinutes: null,
        status: 'scheduled',
        isLive: false,
        dataSource: 'warsaw_schedule_estimate',
      });
    }
  }

  departures.sort((a, b) => a.etaMinutes - b.etaMinutes || a.line.localeCompare(b.line));
  return departures.slice(0, safeMax);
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
      dataSource: itemIsLive ? 'ztm_proxy_live' : 'warsaw_schedule_estimate',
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
    dataSource: anyLive ? 'ztm_proxy_live' : 'warsaw_schedule_estimate',
    proxyConfigured: true,
    attribution:
      typeof obj.attribution === 'string' && obj.attribution.trim()
        ? stripHtml(obj.attribution).slice(0, 160)
        : 'Miasto Stołeczne Warszawa (api.um.warszawa.pl)',
  };
}

/**
 * Fetches departures for a stop. Uses optional `EXPO_PUBLIC_ZTM_PROXY_URL`
 * (strictly HTTPS validated) when configured for real-time arrivals & delays.
 * Otherwise falls back gracefully to honest scheduled cadence estimates
 * (`isLive: false`, `status: 'scheduled'`, `delayMinutes: null`).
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
      // Fall back honestly to scheduled estimates
    } finally {
      clearTimeout(timeoutId);
      options?.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  return {
    stopId: stop.id,
    stopName: stop.name,
    fetchedAt: nowMs,
    departures: estimateScheduledDepartures(stop, nowMs, maxCount),
    isLive: false,
    dataSource: 'warsaw_schedule_estimate',
    proxyConfigured: Boolean(proxyUrl),
  };
}

/**
 * Fetches live vehicle GPS positions when `EXPO_PUBLIC_ZTM_PROXY_URL` is configured.
 * Without a proxy, returns `{ vehicles: [], isLive: false }` — never fabricates GPS positions.
 */
export async function fetchLiveVehicles(options?: {
  line?: string;
  vehicleType?: TransitVehicleType;
  signal?: AbortSignal;
}): Promise<{ vehicles: LiveVehiclePosition[]; isLive: boolean; attribution?: string }> {
  const proxyUrl = getConfiguredZtmProxyUrl();
  if (!proxyUrl) {
    return { vehicles: [], isLive: false };
  }
  if (options?.signal?.aborted) {
    throw createAbortError();
  }

  const params = new URLSearchParams();
  if (options?.line) params.set('line', options.line.trim().slice(0, 16));
  if (options?.vehicleType && VALID_VEHICLE_TYPES.has(options.vehicleType)) {
    params.set('vehicleType', options.vehicleType);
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
      headers: { Accept: 'application/json', 'User-Agent': OVERPASS_USER_AGENT },
    });
    if (!response.ok) return { vehicles: [], isLive: false };

    const data = (await response.json()) as Record<string, unknown>;
    if (!data || !Array.isArray(data.vehicles)) return { vehicles: [], isLive: false };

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
        : 'bus';

      vehicles.push({
        id,
        line,
        vehicleType,
        coordinate: { latitude: lat, longitude: lon },
        heading:
          typeof rec.heading === 'number' && Number.isFinite(rec.heading)
            ? ((rec.heading % 360) + 360) % 360
            : undefined,
        updatedAt:
          typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
        dataSource: 'ztm_proxy_live',
      });
    }

    return {
      vehicles,
      isLive: vehicles.length > 0,
      attribution: 'Miasto Stołeczne Warszawa (api.um.warszawa.pl)',
    };
  } catch {
    if (options?.signal?.aborted) throw createAbortError();
    return { vehicles: [], isLive: false };
  } finally {
    clearTimeout(timeoutId);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}
