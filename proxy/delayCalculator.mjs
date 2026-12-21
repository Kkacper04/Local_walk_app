/**
 * delayCalculator.mjs — Pure Node.js GTFS schedule matcher & real delay calculator.
 *
 * Zero external dependencies (uses Node.js built-in `node:zlib` only).
 * Computes real vehicle delays by matching live GPS coordinates against ordered
 * static GTFS `stop_times` segments.
 */

import zlib from 'node:zlib';

const EARTH_RADIUS_METERS = 6371000;
const METERS_PER_DEG_LAT = 111320;
const DAY_SECONDS = 86400;

export const DEFAULT_MAX_OFF_ROUTE_METERS = 400;
export const DEFAULT_MAX_ABS_DELAY_SECONDS = 7200; // ±120 min sanity bound

/**
 * Parses a GTFS `HH:MM:SS` time string (supports >= 24:00:00 post-midnight trips).
 */
export function parseGtfsTimeToSec(timeStr) {
  if (typeof timeStr !== 'string') return null;
  const parts = timeStr.trim().split(':');
  if (parts.length !== 3) return null;
  const h = Number.parseInt(parts[0], 10);
  const m = Number.parseInt(parts[1], 10);
  const s = Number.parseInt(parts[2], 10);
  if (
    !Number.isInteger(h) ||
    !Number.isInteger(m) ||
    !Number.isInteger(s) ||
    h < 0 ||
    h > 48 ||
    m < 0 ||
    m > 59 ||
    s < 0 ||
    s > 59
  ) {
    return null;
  }
  return h * 3600 + m * 60 + s;
}

/**
 * Computes Haversine distance in meters between two WGS84 points.
 */
export function haversineMeters(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = Math.max(
    0,
    Math.min(
      1,
      sinLat * sinLat +
        Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLon * sinLon
    )
  );
  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Projects point `pt` onto line segment `a -> b` in local planar meters.
 * Returns `{ t, distanceMeters }` with `t` clamped to `[0, 1]`.
 */
export function projectPointOnSegment(pt, a, b) {
  const refLatRad = ((a.lat + b.lat) * 0.5 * Math.PI) / 180;
  const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos(refLatRad);

  const ax = 0;
  const ay = 0;
  const bx = (b.lon - a.lon) * metersPerDegLon;
  const by = (b.lat - a.lat) * METERS_PER_DEG_LAT;
  const px = (pt.lon - a.lon) * metersPerDegLon;
  const py = (pt.lat - a.lat) * METERS_PER_DEG_LAT;

  const segLenSq = bx * bx + by * by;
  const t =
    segLenSq > 1e-6
      ? Math.max(0, Math.min(1, ((px - ax) * bx + (py - ay) * by) / segLenSq))
      : 0;
  const dx = ax + t * bx - px;
  const dy = ay + t * by - py;

  return { t, distanceMeters: Math.hypot(dx, dy) };
}

/**
 * Classifies delay minutes into an honest departure status.
 */
export function classifyDelayStatus(delayMinutes) {
  if (delayMinutes === null || delayMinutes === undefined || !Number.isFinite(delayMinutes)) {
    return 'scheduled';
  }
  if (delayMinutes >= 2) return 'delayed';
  if (delayMinutes <= -1) return 'early';
  return 'on_time';
}

function closestMidnightShift(vehicleSec, scheduledSec) {
  const diff = vehicleSec - scheduledSec;
  if (diff > DAY_SECONDS / 2) return diff - DAY_SECONDS;
  if (diff < -DAY_SECONDS / 2) return diff + DAY_SECONDS;
  return diff;
}

/**
 * Matches a live vehicle GPS report against an ordered GTFS trip `stopTimes` list.
 *
 * `stopTimes` items: `{ stopId, stopName?, lat, lon, seq, arrivalSec, departureSec }`
 * `vehicle`: `{ lat, lon, timestampSec }` (seconds since local midnight in Warsaw, or epoch seconds when `isEpochSec: true`)
 */
export function computeTripDelay(stopTimes, vehicle, options = {}) {
  const maxOffRouteMeters =
    options.maxOffRouteMeters ?? DEFAULT_MAX_OFF_ROUTE_METERS;
  const maxAbsDelaySeconds =
    options.maxAbsDelaySeconds ?? DEFAULT_MAX_ABS_DELAY_SECONDS;

  if (!Array.isArray(stopTimes) || stopTimes.length < 2) {
    return { matched: false, reason: 'insufficient_stops' };
  }
  if (
    !vehicle ||
    !Number.isFinite(vehicle.lat) ||
    !Number.isFinite(vehicle.lon) ||
    !Number.isFinite(vehicle.timestampSec)
  ) {
    return { matched: false, reason: 'invalid_vehicle' };
  }

  let bestIdx = -1;
  let bestT = 0;
  let bestDistMeters = Infinity;

  for (let i = 0; i < stopTimes.length - 1; i++) {
    const a = stopTimes[i];
    const b = stopTimes[i + 1];
    if (
      !Number.isFinite(a.lat) ||
      !Number.isFinite(a.lon) ||
      !Number.isFinite(b.lat) ||
      !Number.isFinite(b.lon)
    ) {
      continue;
    }
    const proj = projectPointOnSegment(vehicle, a, b);
    if (proj.distanceMeters < bestDistMeters) {
      bestDistMeters = proj.distanceMeters;
      bestIdx = i;
      bestT = proj.t;
    }
  }

  if (bestIdx === -1 || bestDistMeters > maxOffRouteMeters) {
    return {
      matched: false,
      reason: 'off_route',
      distanceToRouteMeters: Math.round(bestDistMeters),
    };
  }

  const stopA = stopTimes[bestIdx];
  const stopB = stopTimes[bestIdx + 1];
  const depA = Number.isFinite(stopA.departureSec) ? stopA.departureSec : stopA.arrivalSec;
  const arrB = Number.isFinite(stopB.arrivalSec) ? stopB.arrivalSec : stopB.departureSec;
  if (!Number.isFinite(depA) || !Number.isFinite(arrB)) {
    return { matched: false, reason: 'missing_schedule_times' };
  }

  const scheduledSec = depA + bestT * Math.max(0, arrB - depA);
  const delaySeconds = Math.round(closestMidnightShift(vehicle.timestampSec, scheduledSec));

  if (Math.abs(delaySeconds) > maxAbsDelaySeconds) {
    return {
      matched: false,
      reason: 'delay_out_of_bounds',
      delaySeconds,
    };
  }

  const delayMinutes = Math.round(delaySeconds / 60);
  const atFirstStop = bestT < 0.02 && bestIdx === 0;
  const remainingToNextSec = atFirstStop ? 0 : Math.max(0, arrB - scheduledSec);
  const nextStop = atFirstStop ? stopA : stopB;

  return {
    matched: true,
    delaySeconds,
    delayMinutes,
    status: classifyDelayStatus(delayMinutes),
    nextStopId: nextStop.stopId,
    nextStopName: nextStop.stopName ?? nextStop.stopId,
    nextStopSequence: nextStop.seq ?? bestIdx + 1,
    segmentIndex: bestIdx,
    segmentProgress: Math.round(bestT * 1000) / 1000,
    distanceToRouteMeters: Math.round(bestDistMeters),
    scheduledSec: Math.round(scheduledSec),
    etaToNextStopMinutes: Math.max(0, Math.round(remainingToNextSec / 60)),
  };
}

/**
 * Parses a Warsaw local timestamp string (`"YYYY-MM-DD HH:mm:ss"` from `api.um.warszawa.pl`)
 * into UTC epoch milliseconds, accurately applying CET (+01:00) or CEST (+02:00).
 */
export function parseWarsawLocalTimestampMs(timeStr) {
  if (typeof timeStr !== 'string') return null;
  const match = timeStr
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (
    month < 1 || month > 12 ||
    day < 1 || day > 31 ||
    hour > 23 || minute > 59 || second > 59
  ) {
    return null;
  }

  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  if (!Number.isFinite(utcGuess)) return null;

  try {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Warsaw',
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const toMap = (ms) => {
      const m = {};
      for (const p of fmt.formatToParts(new Date(ms))) {
        m[p.type] = Number.parseInt(p.value, 10);
      }
      return m;
    };
    const asLocal = (ms) => {
      const p = toMap(ms);
      return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
    };
    // Single-pass + refinement handles DST boundary hours cleanly
    const offset1 = asLocal(utcGuess) - utcGuess;
    const candidate = utcGuess - offset1;
    const offset2 = asLocal(candidate) - candidate;
    return utcGuess - offset2;
  } catch {
    return utcGuess - 3600 * 1000;
  }
}

/**
 * Converts a UTC epoch millisecond timestamp into seconds since local midnight in Europe/Warsaw.
 */
export function epochMsToWarsawSecOfDay(epochMs) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Warsaw',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(epochMs));
    const map = {};
    for (const p of parts) map[p.type] = Number.parseInt(p.value, 10);
    if (Number.isFinite(map.hour) && Number.isFinite(map.minute) && Number.isFinite(map.second)) {
      return (map.hour % 24) * 3600 + map.minute * 60 + map.second;
    }
  } catch {
    // Fallback to UTC+1
  }
  const d = new Date(epochMs);
  return ((d.getUTCHours() + 1) % 24) * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds();
}

/**
 * Merges scheduled GTFS departures at a stop with live trip delay matches.
 * Matched trips return `isLive: true` with real computed `delayMinutes` and `expectedTime`.
 * Unmatched trips remain honestly `isLive: false`, `delayMinutes: null`, `status: 'scheduled'`.
 */
export function computeStopDepartures(
  stopId,
  scheduledDepartures,
  tripDelayMap,
  nowMs,
  maxCount = 6
) {
  if (!Array.isArray(scheduledDepartures) || scheduledDepartures.length === 0) {
    return [];
  }

  const nowSec = epochMsToWarsawSecOfDay(nowMs);
  const results = [];

  for (const dep of scheduledDepartures) {
    if (!dep || dep.stopId !== stopId || !Number.isFinite(dep.departureSec)) continue;

    const match = tripDelayMap instanceof Map ? tripDelayMap.get(dep.tripId) : null;
    const isLive = Boolean(match && match.matched);
    const delaySeconds = isLive ? match.delaySeconds : 0;
    const delayMinutes = isLive ? match.delayMinutes : null;

    const schedDeltaSec = closestMidnightShift(dep.departureSec, nowSec);
    const expectedDeltaSec = schedDeltaSec + delaySeconds;

    // Skip departures that already left more than 60s ago
    if (expectedDeltaSec < -60 || expectedDeltaSec > 3 * 3600) continue;

    const scheduledMs = nowMs + schedDeltaSec * 1000;
    const expectedMs = nowMs + expectedDeltaSec * 1000;
    const etaMinutes = Math.max(0, Math.round(expectedDeltaSec / 60));

    results.push({
      id: `${stopId}-${dep.tripId}-${dep.departureSec}`,
      stopId,
      stopName: dep.stopName ?? stopId,
      line: dep.line,
      vehicleType: dep.vehicleType ?? 'bus',
      headsign: dep.headsign ?? dep.stopName ?? '',
      tripId: dep.tripId,
      scheduledTime: new Date(scheduledMs).toISOString(),
      expectedTime: new Date(expectedMs).toISOString(),
      etaMinutes,
      delayMinutes,
      status: isLive ? classifyDelayStatus(delayMinutes) : 'scheduled',
      isLive,
      dataSource: isLive ? 'ztm_proxy_live' : 'warsaw_schedule_estimate',
    });
  }

  results.sort((a, b) => a.etaMinutes - b.etaMinutes || a.line.localeCompare(b.line));
  return results.slice(0, Math.max(1, Math.min(20, maxCount)));
}

/**
 * RFC 4180 quote-safe CSV line parser (handles commas inside quotes and escaped `""`).
 */
export function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/**
 * Pure Node.js selective ZIP extractor (supports Store method 0 & Deflate method 8)
 * with zip-bomb `maxUncompressedBytes` guard.
 */
export function extractZipEntries(
  zipBuffer,
  wantedNames,
  maxUncompressedBytes = 120 * 1024 * 1024
) {
  const wanted = new Set(wantedNames);
  const extracted = new Map();
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) return extracted;

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const minEocdOffset = Math.max(0, zipBuffer.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= minEocdOffset; i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP: EOCD signature not found');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  let pos = cdOffset;
  let totalDecoded = 0;

  for (let i = 0; i < totalEntries && pos + 46 <= zipBuffer.length; i++) {
    if (zipBuffer.readUInt32LE(pos) !== 0x02014b50) break;

    const method = zipBuffer.readUInt16LE(pos + 10);
    const compSize = zipBuffer.readUInt32LE(pos + 20);
    const uncompSize = zipBuffer.readUInt32LE(pos + 24);
    const nameLen = zipBuffer.readUInt16LE(pos + 28);
    const extraLen = zipBuffer.readUInt16LE(pos + 30);
    const commentLen = zipBuffer.readUInt16LE(pos + 32);
    const localOffset = zipBuffer.readUInt32LE(pos + 42);

    const name = zipBuffer.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    // Sanitize entry name (reject path traversal) and skip unwanted files
    const baseName = name.includes('/') ? name.slice(name.lastIndexOf('/') + 1) : name;
    if (!wanted.has(baseName) || name.includes('..')) continue;
    if (uncompSize > maxUncompressedBytes || totalDecoded + uncompSize > maxUncompressedBytes) {
      throw new Error(`ZIP entry exceeds maxUncompressedBytes limit: ${baseName}`);
    }
    if (localOffset + 30 > zipBuffer.length || zipBuffer.readUInt32LE(localOffset) !== 0x04034b50) {
      continue;
    }

    const lNameLen = zipBuffer.readUInt16LE(localOffset + 26);
    const lExtraLen = zipBuffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > zipBuffer.length) continue;

    const compressed = zipBuffer.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) {
      data = Buffer.from(compressed);
    } else if (method === 8) {
      data = zlib.inflateRawSync(compressed, { maxOutputLength: maxUncompressedBytes - totalDecoded });
    } else {
      continue;
    }

    totalDecoded += data.length;
    extracted.set(baseName, data);
    if (extracted.size === wanted.size) break;
  }

  return extracted;
}
