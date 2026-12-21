/**
 * ztm-delay-server.mjs — Self-contained Warsaw ZTM/WTP live GPS + GTFS delay engine proxy.
 *
 * Zero external npm dependencies (Node.js 22+ built-ins only).
 * - Polls keyless `https://mkuran.pl/gtfs/warsaw/vehicles.pb` (max once per 15s)
 *   OR official `https://api.um.warszawa.pl` when `WARSAW_UM_API_KEY` env var is set
 *   (NEVER hardcoded, NEVER logged, NEVER exposed in responses).
 * - Optionally loads static GTFS zip (`GTFS_ZIP_PATH` or `LOAD_GTFS=1`) to match live
 *   vehicle GPS coordinates against ordered `stop_times` and compute real `delayMinutes`.
 * - Binds `127.0.0.1` by default (`HOST` / `PORT` env vars).
 */

import fs from 'node:fs';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import {
  classifyDelayStatus,
  computeStopDepartures,
  computeTripDelay,
  epochMsToWarsawSecOfDay,
  extractZipEntries,
  haversineMeters,
  parseCsvLine,
  parseGtfsTimeToSec,
  parseWarsawLocalTimestampMs,
} from './delayCalculator.mjs';
import {
  buildActiveServiceIds,
  buildRaptorIndex,
  getWarsawDateParts,
  planGtfsRoutes,
} from './gtfsRouter.mjs';

const MKURAN_VEHICLES_PB_URL = 'https://mkuran.pl/gtfs/warsaw/vehicles.pb';
const MKURAN_STATIC_GTFS_URL = 'https://mkuran.pl/gtfs/warsaw.zip';
const UM_WARSZAWA_BASE_URL = 'https://api.um.warszawa.pl/api/action/busestrams_get/';
const MAX_PB_BYTES = 2 * 1024 * 1024;
const MAX_GTFS_ZIP_BYTES = 140 * 1024 * 1024;
const POLL_CACHE_TTL_MS = 15000;
const UPSTREAM_TIMEOUT_MS = 6000;
const RATE_LIMIT_WINDOW_MS = 60000;
const RATE_LIMIT_MAX_REQUESTS = 120;
const ATTRIBUTION_MKURAN = 'Miasto Stołeczne Warszawa (api.um.warszawa.pl) via mkuran.pl';
const ATTRIBUTION_UM = 'Miasto Stołeczne Warszawa (api.um.warszawa.pl)';

function classifyWarsawLine(rawLine) {
  const line = String(rawLine ?? '').trim().toUpperCase();
  if (/^M[12]$/.test(line)) return 'metro';
  if (/^S(?:1[01]?|20?|30?|40?)$/.test(line)) return 'skm';
  if (line === 'WKD') return 'wkd';
  if (/^(?:L-?\d{1,2}|N\d{2}|E-\d|ZM\d|ZS\d|Z-?\d|C\d{2}|\d{3})$/.test(line)) return 'bus';
  if (/^\d{1,2}$/.test(line) && Number(line) >= 1 && Number(line) <= 79) return 'tram';
  return 'bus';
}

function readVarint(buf, pos, end) {
  let result = 0;
  let mult = 1;
  let count = 0;
  while (pos < end && count < 10) {
    const byte = buf[pos++];
    count++;
    if (count <= 7) {
      result += (byte & 0x7f) * mult;
      mult *= 128;
    }
    if ((byte & 0x80) === 0) return { value: result, next: pos };
  }
  return null;
}

function walkProto(buf, start, end, onField) {
  let pos = start;
  while (pos < end) {
    const tag = readVarint(buf, pos, end);
    if (!tag) return false;
    pos = tag.next;
    const field = Math.floor(tag.value / 8);
    const wt = tag.value % 8;
    if (field <= 0) return false;
    if (wt === 0) {
      const v = readVarint(buf, pos, end);
      if (!v) return false;
      onField(field, wt, pos, v.value);
      pos = v.next;
    } else if (wt === 2) {
      const len = readVarint(buf, pos, end);
      if (!len || len.next + len.value > end) return false;
      onField(field, wt, len.next, len.value);
      pos = len.next + len.value;
    } else if (wt === 5) {
      if (pos + 4 > end) return false;
      onField(field, wt, pos, 4);
      pos += 4;
    } else if (wt === 1) {
      if (pos + 8 > end) return false;
      onField(field, wt, pos, 8);
      pos += 8;
    } else {
      return false;
    }
  }
  return true;
}

function decodeVehiclesPb(buffer, nowMs = Date.now()) {
  if (!(buffer instanceof Uint8Array) || buffer.byteLength === 0 || buffer.byteLength > MAX_PB_BYTES) {
    return { vehicles: [], feedTimestampMs: null };
  }
  const td = new TextDecoder('utf-8', { fatal: false });
  const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let feedTimestampMs = null;
  const vehicles = [];
  let entityCount = 0;

  walkProto(buffer, 0, buffer.byteLength, (f, wt, pos, val) => {
    if (f === 1 && wt === 2) {
      walkProto(buffer, pos, pos + val, (hf, hwt, _hp, hv) => {
        if (hf === 3 && hwt === 0 && hv > 0 && hv < 1e12) feedTimestampMs = hv * 1000;
      });
    } else if (f === 2 && wt === 2 && ++entityCount <= 3500) {
      let entityId = '';
      let vehicleId = '';
      let label = '';
      let tripId = '';
      let routeId = '';
      let lat = NaN;
      let lon = NaN;
      let heading;
      let tsSec = 0;

      walkProto(buffer, pos, pos + val, (ef, ewt, ep, ev) => {
        if (ef === 1 && ewt === 2 && ev <= 96) {
          entityId = td.decode(buffer.subarray(ep, ep + ev));
        } else if (ef === 4 && ewt === 2) {
          walkProto(buffer, ep, ep + ev, (vf, vwt, vp, vv) => {
            if (vf === 1 && vwt === 2) {
              walkProto(buffer, vp, vp + vv, (tf, twt, tp, tv) => {
                if (tf === 1 && twt === 2 && tv <= 128) tripId = td.decode(buffer.subarray(tp, tp + tv));
                if (tf === 5 && twt === 2 && tv <= 64) routeId = td.decode(buffer.subarray(tp, tp + tv));
              });
            } else if (vf === 2 && vwt === 2) {
              walkProto(buffer, vp, vp + vv, (pf, pwt, pp) => {
                if (pf === 1 && pwt === 5) lat = dv.getFloat32(pp, true);
                if (pf === 2 && pwt === 5) lon = dv.getFloat32(pp, true);
                if (pf === 3 && pwt === 5) {
                  const b = dv.getFloat32(pp, true);
                  if (Number.isFinite(b)) heading = ((Math.round(b) % 360) + 360) % 360;
                }
              });
            } else if (vf === 5 && vwt === 0 && vv > 0 && vv < 1e12) {
              tsSec = vv;
            } else if (vf === 8 && vwt === 2) {
              walkProto(buffer, vp, vp + vv, (uf, uwt, up, uv) => {
                if (uf === 1 && uwt === 2 && uv <= 96) vehicleId = td.decode(buffer.subarray(up, up + uv));
                if (uf === 2 && uwt === 2 && uv <= 48) label = td.decode(buffer.subarray(up, up + uv));
              });
            }
          });
        }
      });

      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < 51.9 || lat > 52.6 || lon < 20.55 || lon > 21.55) {
        return;
      }

      const id = (vehicleId || entityId).trim().slice(0, 64);
      let line = routeId.trim().toUpperCase();
      if (!line) {
        const vp = id.split('/');
        if (vp.length >= 2 && vp[0].toUpperCase() === 'V') line = vp[1].toUpperCase();
      }
      if (!line && tripId) {
        const tp = tripId.split(':');
        if (tp.length >= 2 && /^\d{4}-\d{2}-\d{2}$/.test(tp[0])) line = tp[1].toUpperCase();
      }
      if (!id || !line) return;

      const tsMs = tsSec > 0 ? tsSec * 1000 : feedTimestampMs ?? 0;
      if (tsMs <= 0 || nowMs - tsMs > 5 * 60 * 1000 || tsMs - nowMs > 2 * 60 * 1000) return;

      vehicles.push({
        id,
        line,
        vehicleType: classifyWarsawLine(line),
        lat: Math.round(lat * 100000) / 100000,
        lon: Math.round(lon * 100000) / 100000,
        ...(heading !== undefined ? { heading } : {}),
        ...(tripId ? { tripId } : {}),
        ...(label ? { label } : {}),
        timestampMs: tsMs,
        updatedAt: new Date(tsMs).toISOString(),
      });
    }
  });

  return { vehicles, feedTimestampMs };
}

/**
 * Parses extracted GTFS text buffers into fast in-memory trip/stop lookup maps.
 */
export function buildGtfsIndex(entries) {
  const stops = new Map();
  const routes = new Map();
  const trips = new Map();
  const tripStopTimes = new Map();
  const stopDepartures = new Map();

  const readLines = (name) => {
    const buf = entries.get(name);
    if (!buf) return [];
    return buf.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  };

  const stopLines = readLines('stops.txt');
  if (stopLines.length > 1) {
    const hdr = parseCsvLine(stopLines[0]);
    const iId = hdr.indexOf('stop_id');
    const iName = hdr.indexOf('stop_name');
    const iLat = hdr.indexOf('stop_lat');
    const iLon = hdr.indexOf('stop_lon');
    for (let i = 1; i < stopLines.length; i++) {
      const cols = parseCsvLine(stopLines[i]);
      const id = cols[iId];
      const lat = Number(cols[iLat]);
      const lon = Number(cols[iLon]);
      if (id && Number.isFinite(lat) && Number.isFinite(lon)) {
        stops.set(id, { id, name: cols[iName] || id, lat, lon });
      }
    }
  }

  const routeLines = readLines('routes.txt');
  if (routeLines.length > 1) {
    const hdr = parseCsvLine(routeLines[0]);
    const iId = hdr.indexOf('route_id');
    const iShort = hdr.indexOf('route_short_name');
    for (let i = 1; i < routeLines.length; i++) {
      const cols = parseCsvLine(routeLines[i]);
      const id = cols[iId];
      if (id) routes.set(id, { line: cols[iShort] || id });
    }
  }

  const tripLines = readLines('trips.txt');
  if (tripLines.length > 1) {
    const hdr = parseCsvLine(tripLines[0]);
    const iTrip = hdr.indexOf('trip_id');
    const iRoute = hdr.indexOf('route_id');
    const iHead = hdr.indexOf('trip_headsign');
    const iSvc = hdr.indexOf('service_id');
    for (let i = 1; i < tripLines.length; i++) {
      const cols = parseCsvLine(tripLines[i]);
      const tripId = cols[iTrip];
      if (!tripId) continue;
      const route = routes.get(cols[iRoute]);
      const line = route?.line || cols[iRoute] || '';
      trips.set(tripId, {
        tripId,
        line,
        vehicleType: classifyWarsawLine(line),
        headsign: cols[iHead] || '',
        serviceId: iSvc >= 0 ? cols[iSvc] || '' : '',
      });
    }
  }

  const stLines = readLines('stop_times.txt');
  if (stLines.length > 1) {
    const hdr = parseCsvLine(stLines[0]);
    const iTrip = hdr.indexOf('trip_id');
    const iArr = hdr.indexOf('arrival_time');
    const iDep = hdr.indexOf('departure_time');
    const iStop = hdr.indexOf('stop_id');
    const iSeq = hdr.indexOf('stop_sequence');

    for (let i = 1; i < stLines.length; i++) {
      const cols = parseCsvLine(stLines[i]);
      const tripId = cols[iTrip];
      const stopId = cols[iStop];
      const stop = stops.get(stopId);
      const trip = trips.get(tripId);
      if (!tripId || !stop || !trip) continue;
      const arrivalSec = parseGtfsTimeToSec(cols[iArr]);
      const departureSec = parseGtfsTimeToSec(cols[iDep]) ?? arrivalSec;
      if (departureSec === null) continue;
      const seq = Number.parseInt(cols[iSeq], 10) || 0;

      let list = tripStopTimes.get(tripId);
      if (!list) {
        list = [];
        tripStopTimes.set(tripId, list);
      }
      list.push({
        stopId,
        stopName: stop.name,
        lat: stop.lat,
        lon: stop.lon,
        seq,
        arrivalSec: arrivalSec ?? departureSec,
        departureSec,
      });

      let sDeps = stopDepartures.get(stopId);
      if (!sDeps) {
        sDeps = [];
        stopDepartures.set(stopId, sDeps);
      }
      sDeps.push({
        tripId,
        stopId,
        stopName: stop.name,
        line: trip.line,
        vehicleType: trip.vehicleType,
        headsign: trip.headsign,
        departureSec,
      });
    }

    for (const list of tripStopTimes.values()) {
      list.sort((a, b) => a.seq - b.seq);
    }
  }

  const { yyyymmdd, weekday } = getWarsawDateParts();
  const activeServices = buildActiveServiceIds(entries, yyyymmdd, weekday);

  const index = {
    loaded: tripStopTimes.size > 0,
    stops,
    trips,
    tripStopTimes,
    stopDepartures,
    activeServices,
    raptor: null,
  };
  if (index.loaded) {
    index.raptor = buildRaptorIndex(index);
  }
  return index;
}

/**
 * Loads a GTFS static zip from local file path or HTTPS URL.
 */
export async function loadGtfsZip(source) {
  let zipBuf;
  if (source.startsWith('https://')) {
    const res = await fetch(source, {
      redirect: 'error',
      signal: AbortSignal.timeout(45000),
      headers: { 'User-Agent': 'LocalWalkAppDelayProxy/1.0' },
    });
    if (!res.ok) throw new Error(`GTFS zip HTTP ${res.status}`);
    const ab = await res.arrayBuffer();
    if (ab.byteLength > MAX_GTFS_ZIP_BYTES) throw new Error('GTFS zip too large');
    zipBuf = Buffer.from(ab);
  } else {
    const stat = fs.statSync(source);
    if (stat.size > MAX_GTFS_ZIP_BYTES) throw new Error('GTFS zip too large');
    zipBuf = fs.readFileSync(source);
  }

  const entries = extractZipEntries(zipBuf, [
    'stops.txt',
    'routes.txt',
    'trips.txt',
    'stop_times.txt',
    'calendar.txt',
    'calendar_dates.txt',
  ]);
  return buildGtfsIndex(entries);
}

/**
 * Creates the HTTP delay engine server without binding immediately (test-friendly).
 */
export function createDelayServer(options = {}) {
  const umApiKey = options.umApiKey ?? (process.env.WARSAW_UM_API_KEY || '').trim();
  const corsOrigin = options.corsOrigin ?? (process.env.CORS_ORIGIN || '*');
  const pollTtlMs = options.pollTtlMs ?? POLL_CACHE_TTL_MS;
  const fetchFn = options.fetchFn ?? globalThis.fetch;

  let gtfs = options.gtfsIndex ?? {
    loaded: false,
    stops: new Map(),
    trips: new Map(),
    tripStopTimes: new Map(),
    stopDepartures: new Map(),
  };

  let cachedFeed = {
    fetchedAt: 0,
    feedTimestampMs: null,
    source: umApiKey ? 'um_warszawa_api' : 'mkuran_vehicles_pb',
    attribution: umApiKey ? ATTRIBUTION_UM : ATTRIBUTION_MKURAN,
    vehicles: [],
    tripDelayMap: new Map(),
  };

  const rateBuckets = new Map();
  const isRateLimited = (ip) => {
    const now = Date.now();
    const bucket = rateBuckets.get(ip);
    if (!bucket || now - bucket.start >= RATE_LIMIT_WINDOW_MS) {
      if (rateBuckets.size > 500) {
        for (const [k, v] of rateBuckets) {
          if (now - v.start >= RATE_LIMIT_WINDOW_MS) rateBuckets.delete(k);
        }
      }
      rateBuckets.set(ip, { start: now, count: 1 });
      return false;
    }
    bucket.count++;
    return bucket.count > RATE_LIMIT_MAX_REQUESTS;
  };

  async function refreshVehiclesIfNeeded() {
    const now = Date.now();
    if (cachedFeed.fetchedAt > 0 && now - cachedFeed.fetchedAt < pollTtlMs) {
      return cachedFeed;
    }

    try {
      let decoded;
      if (umApiKey) {
        // Optional official Warsaw City Hall endpoint (requires user's own env key)
        const resourceId = 'f2e5503e-927d-4ad3-9500-4ab9e55deb59';
        const results = [];
        for (const type of ['1', '2']) {
          const url = `${UM_WARSZAWA_BASE_URL}?resource_id=${resourceId}&apikey=${encodeURIComponent(umApiKey)}&type=${type}`;
          const res = await fetchFn(url, {
            redirect: 'error',
            signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
          });
          if (!res.ok) continue;
          const json = await res.json();
          const list = Array.isArray(json?.result) ? json.result : [];
          for (const rec of list) {
            const lat = Number(rec?.Lat);
            const lon = Number(rec?.Lon);
            const line = String(rec?.Lines ?? '').trim().toUpperCase();
            const vid = String(rec?.VehicleNumber ?? '').trim();
            if (!line || !vid || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
            const parsedTs = rec?.Time ? parseWarsawLocalTimestampMs(String(rec.Time)) : null;
            const tsMs = parsedTs !== null ? parsedTs : now;
            results.push({
              id: `UM/${line}/${vid}`,
              line,
              vehicleType: type === '2' ? 'tram' : 'bus',
              lat: Math.round(lat * 100000) / 100000,
              lon: Math.round(lon * 100000) / 100000,
              label: vid,
              timestampMs: tsMs,
              updatedAt: new Date(tsMs).toISOString(),
            });
          }
        }
        decoded = { vehicles: results, feedTimestampMs: now };
      } else {
        const res = await fetchFn(MKURAN_VEHICLES_PB_URL, {
          redirect: 'error',
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
          headers: { 'User-Agent': 'LocalWalkAppDelayProxy/1.0' },
        });
        if (!res.ok) throw new Error(`Upstream HTTP ${res.status}`);
        const clHeader = res.headers?.get?.('content-length');
        if (clHeader && Number.parseInt(clHeader, 10) > MAX_PB_BYTES) {
          throw new Error('Upstream protobuf exceeds MAX_PB_BYTES');
        }
        const ab = await res.arrayBuffer();
        if (ab.byteLength === 0 || ab.byteLength > MAX_PB_BYTES) {
          throw new Error('Upstream protobuf size out of bounds');
        }
        decoded = decodeVehiclesPb(new Uint8Array(ab), now);
      }

      const tripDelayMap = new Map();
      const enriched = decoded.vehicles.map((v) => {
        if (!gtfs.loaded || !v.tripId) {
          return { ...v, delayMinutes: null, status: 'scheduled' };
        }
        const stopTimes = gtfs.tripStopTimes.get(v.tripId);
        if (!stopTimes) {
          return { ...v, delayMinutes: null, status: 'scheduled' };
        }
        const match = computeTripDelay(stopTimes, {
          lat: v.lat,
          lon: v.lon,
          timestampSec: epochMsToWarsawSecOfDay(v.timestampMs),
        });
        if (!match.matched) {
          return { ...v, delayMinutes: null, status: 'scheduled' };
        }
        tripDelayMap.set(v.tripId, match);
        return {
          ...v,
          delayMinutes: match.delayMinutes,
          status: classifyDelayStatus(match.delayMinutes),
          nextStopId: match.nextStopId,
          nextStopName: match.nextStopName,
        };
      });

      cachedFeed = {
        fetchedAt: now,
        feedTimestampMs: decoded.feedTimestampMs,
        source: umApiKey ? 'um_warszawa_api' : 'mkuran_vehicles_pb',
        attribution: umApiKey ? ATTRIBUTION_UM : ATTRIBUTION_MKURAN,
        vehicles: enriched,
        tripDelayMap,
      };
    } catch {
      // Keep stale cache if available, never leak upstream keys or stack traces
      if (cachedFeed.fetchedAt === 0) {
        cachedFeed = { ...cachedFeed, fetchedAt: now };
      }
    }
    return cachedFeed;
  }

  const sendJson = (res, statusCode, payload) => {
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    };
    if (corsOrigin) {
      headers['Access-Control-Allow-Origin'] = corsOrigin;
      headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
    }
    res.writeHead(statusCode, headers);
    res.end(JSON.stringify(payload));
  };

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      sendJson(res, 204, {});
      return;
    }
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'method_not_allowed' });
      return;
    }

    const clientIp = req.socket?.remoteAddress || 'unknown';
    if (isRateLimited(clientIp)) {
      sendJson(res, 429, { error: 'rate_limited' });
      return;
    }

    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      sendJson(res, 400, { error: 'invalid_url' });
      return;
    }

    try {
      if (url.pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          gtfsLoaded: gtfs.loaded,
          gtfsTrips: gtfs.tripStopTimes.size,
          gtfsStops: gtfs.stops.size,
          liveVehicles: cachedFeed.vehicles.length,
          matchedDelays: cachedFeed.tripDelayMap.size,
          feedSource: cachedFeed.source,
          feedTimestampMs: cachedFeed.feedTimestampMs,
          usingCustomApiKey: Boolean(umApiKey),
        });
        return;
      }

      if (url.pathname === '/v1/vehicles') {
        const feed = await refreshVehiclesIfNeeded();
        const lineFilter = (url.searchParams.get('line') || '').trim().toUpperCase().slice(0, 16);
        const typeFilter = (url.searchParams.get('vehicleType') || '').trim().toLowerCase();
        const nearLat = url.searchParams.has('lat') ? Number(url.searchParams.get('lat')) : NaN;
        const nearLon = url.searchParams.has('lon') ? Number(url.searchParams.get('lon')) : NaN;
        const radiusKm = Math.max(0.2, Math.min(30, Number(url.searchParams.get('radiusKm') || 5) || 5));
        const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit') || 150) || 150));

        let list = feed.vehicles;
        if (lineFilter) list = list.filter((v) => v.line === lineFilter);
        if (typeFilter) list = list.filter((v) => v.vehicleType === typeFilter);
        if (Number.isFinite(nearLat) && Number.isFinite(nearLon)) {
          const origin = { lat: nearLat, lon: nearLon };
          list = list
            .map((v) => ({ v, d: haversineMeters(origin, { lat: v.lat, lon: v.lon }) }))
            .filter((x) => x.d <= radiusKm * 1000)
            .sort((a, b) => a.d - b.d)
            .map((x) => x.v);
        }

        const out = list.slice(0, limit);
        sendJson(res, 200, {
          isLive: out.length > 0,
          feedTimestampMs: feed.feedTimestampMs,
          attribution: feed.attribution,
          gtfsMatched: gtfs.loaded,
          vehicles: out,
        });
        return;
      }

      if (url.pathname === '/v1/departures') {
        const feed = await refreshVehiclesIfNeeded();
        const stopId = (url.searchParams.get('stopId') || '').trim().slice(0, 64);
        const linesRaw = (url.searchParams.get('lines') || '').trim();
        const lineSet = linesRaw
          ? new Set(linesRaw.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))
          : null;
        const limit = Math.max(1, Math.min(20, Number(url.searchParams.get('limit') || 6) || 6));

        if (!stopId) {
          sendJson(res, 400, { error: 'missing_stop_id' });
          return;
        }
        if (!gtfs.loaded) {
          sendJson(res, 503, { error: 'gtfs_not_loaded', isLive: false, departures: [] });
          return;
        }

        let scheduled = gtfs.stopDepartures.get(stopId) || [];
        if (lineSet) scheduled = scheduled.filter((d) => lineSet.has(d.line.toUpperCase()));
        const departures = computeStopDepartures(
          stopId,
          scheduled,
          feed.tripDelayMap,
          Date.now(),
          limit
        );
        const anyLive = departures.some((d) => d.isLive);

        sendJson(res, 200, {
          stopId,
          isLive: anyLive,
          feedTimestampMs: feed.feedTimestampMs,
          attribution: feed.attribution,
          departures,
        });
        return;
      }

      if (url.pathname === '/v1/plan') {
        const fromLat = Number(url.searchParams.get('fromLat'));
        const fromLon = Number(url.searchParams.get('fromLon'));
        const toLat = Number(url.searchParams.get('toLat'));
        const toLon = Number(url.searchParams.get('toLon'));
        const mode = (url.searchParams.get('mode') || 'transit').trim().toLowerCase();
        const typesRaw = (url.searchParams.get('types') || '').trim();
        const allowedTypes = typesRaw
          ? typesRaw.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean)
          : null;
        const departureMsRaw = url.searchParams.has('departureMs')
          ? Number(url.searchParams.get('departureMs'))
          : Date.now();
        const departureMs =
          Number.isFinite(departureMsRaw) && departureMsRaw > 0
            ? departureMsRaw
            : Date.now();
        const maxOptions = Math.max(
          1,
          Math.min(8, Number(url.searchParams.get('maxOptions') || 6) || 6)
        );
        const maxTransfers = Math.max(
          0,
          Math.min(5, Number(url.searchParams.get('maxTransfers') || 5))
        );

        const inBbox = (lat, lon) =>
          Number.isFinite(lat) &&
          Number.isFinite(lon) &&
          lat >= 51.8 &&
          lat <= 52.7 &&
          lon >= 20.4 &&
          lon <= 21.7;

        if (mode !== 'transit') {
          sendJson(res, 400, { error: 'unsupported_mode' });
          return;
        }
        if (!inBbox(fromLat, fromLon) || !inBbox(toLat, toLon)) {
          sendJson(res, 400, { error: 'invalid_coordinates' });
          return;
        }
        if (!gtfs.loaded) {
          sendJson(res, 503, { error: 'gtfs_not_loaded', gtfsLoaded: false, isLive: false, routes: [] });
          return;
        }

        const feed = await refreshVehiclesIfNeeded();
        const routes = planGtfsRoutes(gtfs, {
          fromLat,
          fromLon,
          toLat,
          toLon,
          departureMs,
          allowedTypes,
          maxTransfers: Number.isFinite(maxTransfers) ? maxTransfers : 5,
          maxOptions,
          tripDelayMap: feed.tripDelayMap,
          activeServices: gtfs.activeServices ?? null,
        });

        sendJson(res, 200, {
          gtfsLoaded: true,
          isLive: routes.some((r) => r.isLive),
          feedTimestampMs: feed.feedTimestampMs,
          attribution: feed.attribution,
          routes,
        });
        return;
      }

      sendJson(res, 404, { error: 'not_found' });
    } catch {
      sendJson(res, 500, { error: 'internal_error' });
    }
  });

  return {
    server,
    setGtfsIndex(nextIndex) {
      gtfs = nextIndex;
    },
    refreshVehiclesIfNeeded,
  };
}

// Run standalone when executed directly: `node proxy/ztm-delay-server.mjs`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Math.max(1, Math.min(65535, Number(process.env.PORT || 8787) || 8787));
  const app = createDelayServer();

  app.server.listen(port, host, () => {
    console.log(`ZTM delay proxy listening on http://${host}:${port}`);
    if (process.env.GTFS_ZIP_PATH) {
      loadGtfsZip(process.env.GTFS_ZIP_PATH)
        .then((idx) => {
          app.setGtfsIndex(idx);
          console.log(`Loaded local GTFS: ${idx.stops.size} stops, ${idx.tripStopTimes.size} trips`);
        })
        .catch(() => console.warn('Failed to load GTFS_ZIP_PATH'));
    } else if (process.env.LOAD_GTFS === '1') {
      loadGtfsZip(MKURAN_STATIC_GTFS_URL)
        .then((idx) => {
          app.setGtfsIndex(idx);
          console.log(`Loaded remote GTFS: ${idx.stops.size} stops, ${idx.tripStopTimes.size} trips`);
        })
        .catch(() => console.warn('Failed to load remote GTFS archive'));
    }
  });
}
