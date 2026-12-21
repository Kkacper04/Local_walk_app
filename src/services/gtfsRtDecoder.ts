/**
 * gtfsRtDecoder.ts — Pure-TypeScript, zero-dependency minimal GTFS-RT protobuf decoder
 * for live Warsaw vehicle positions (`https://mkuran.pl/gtfs/warsaw/vehicles.pb`).
 *
 * Strictly validates bounds, wire types, varint lengths, entity count, staleness,
 * and Warsaw bounding box. Never throws on malformed/truncated payloads.
 */

import type { LatLng } from '../utils/geo';

export type DecodedVehicleType = 'metro' | 'tram' | 'bus' | 'skm' | 'wkd';

export interface DecodedVehiclePosition {
  id: string;
  line: string;
  vehicleType: DecodedVehicleType;
  coordinate: LatLng;
  heading?: number;
  tripId?: string;
  label?: string;
  speedMps?: number;
  timestampMs: number;
  updatedAt: string;
}

export interface DecodedGtfsRtVehicles {
  vehicles: DecodedVehiclePosition[];
  feedTimestampMs: number | null;
  totalEntities: number;
  truncated?: boolean;
}

export const MAX_GTFS_RT_BYTES = 2 * 1024 * 1024; // 2 MB hard cap
export const MAX_GTFS_RT_ENTITIES = 3500;
export const MAX_VEHICLE_AGE_MS = 5 * 60 * 1000; // ignore positions older than 5 min
const MAX_FUTURE_SKEW_MS = 2 * 60 * 1000;

// Greater Warsaw metropolitan area bounding box
const WARSAW_MIN_LAT = 51.9;
const WARSAW_MAX_LAT = 52.6;
const WARSAW_MIN_LON = 20.55;
const WARSAW_MAX_LON = 21.55;

/**
 * Classifies a Warsaw ZTM/WTP line code into a transit vehicle type.
 * Verified against live `mkuran.pl/gtfs/warsaw/vehicles.pb` (e.g. `1..33` trams,
 * `L-1..L-9`, `L10..L85`, `100..599`, `700..999`, `N01..N95`, `E-2` buses).
 */
export function classifyWarsawLine(rawLine: string): DecodedVehicleType {
  const line = rawLine.trim().toUpperCase();
  if (/^M[12]$/.test(line)) return 'metro';
  if (/^S(?:1[01]?|20?|30?|40?)$/.test(line)) return 'skm';
  if (line === 'WKD') return 'wkd';
  if (/^(?:L-?\d{1,2}|N\d{2}|E-\d|ZM\d|ZS\d|Z-?\d|C\d{2}|\d{3})$/.test(line)) {
    return 'bus';
  }
  if (/^\d{1,2}$/.test(line)) {
    const num = Number(line);
    if (num >= 1 && num <= 79) return 'tram';
  }
  return 'bus';
}

/**
 * Extracts a Warsaw line code from GTFS-RT fields.
 * Live Warsaw `vehicles.pb` leaves `trip.route_id` empty and puts the line inside
 * `vehicle.id` (`V/514/4`) and `trip.trip_id` (`2026-12-21:514:PcS:4:1303`).
 */
export function extractLineFromVehicleOrTrip(
  entityId: string,
  vehicleId: string,
  tripId: string,
  routeId: string
): string {
  const cleanRoute = routeId.trim().toUpperCase();
  if (cleanRoute && /^[A-Z0-9-]{1,12}$/.test(cleanRoute)) {
    return cleanRoute;
  }

  for (const candidate of [vehicleId, entityId]) {
    const parts = candidate.trim().split('/');
    if (parts.length >= 2 && parts[0].toUpperCase() === 'V' && parts[1]) {
      const token = parts[1].trim().toUpperCase();
      if (/^[A-Z0-9-]{1,12}$/.test(token)) return token;
    }
  }

  const tripParts = tripId.trim().split(':');
  if (tripParts.length >= 2 && /^\d{4}-\d{2}-\d{2}$/.test(tripParts[0]) && tripParts[1]) {
    const token = tripParts[1].trim().toUpperCase();
    if (/^[A-Z0-9-]{1,12}$/.test(token)) return token;
  }

  return '';
}

function decodeUtf8(bytes: Uint8Array, start: number, end: number): string {
  const slice = bytes.subarray(start, end);
  if (typeof TextDecoder !== 'undefined') {
    try {
      return new TextDecoder('utf-8', { fatal: false }).decode(slice);
    } catch {
      // Fall through to manual decoder
    }
  }

  let out = '';
  for (let i = 0; i < slice.length; i++) {
    const b0 = slice[i];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i + 1 < slice.length) {
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (slice[++i] & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 2 < slice.length) {
      out += String.fromCharCode(
        ((b0 & 0x0f) << 12) | ((slice[++i] & 0x3f) << 6) | (slice[++i] & 0x3f)
      );
    } else {
      out += '?';
    }
  }
  return out;
}

function readVarintNumber(
  buf: Uint8Array,
  pos: number,
  end: number
): { value: number; next: number } | null {
  let result = 0;
  let multiplier = 1;
  let bytesRead = 0;

  while (pos < end && bytesRead < 10) {
    const byte = buf[pos++];
    bytesRead++;
    // Guard against losing integer precision past 2^53 (sufficient for timestamps/lengths)
    if (bytesRead <= 7) {
      result += (byte & 0x7f) * multiplier;
      multiplier *= 128;
    }
    if ((byte & 0x80) === 0) {
      if (!Number.isFinite(result) || result < 0) return null;
      return { value: result, next: pos };
    }
  }
  return null;
}

function skipWireValue(
  buf: Uint8Array,
  pos: number,
  end: number,
  wireType: number
): number | null {
  if (wireType === 0) {
    const v = readVarintNumber(buf, pos, end);
    return v ? v.next : null;
  }
  if (wireType === 1) {
    return pos + 8 <= end ? pos + 8 : null;
  }
  if (wireType === 2) {
    const len = readVarintNumber(buf, pos, end);
    if (!len || len.next + len.value > end) return null;
    return len.next + len.value;
  }
  if (wireType === 5) {
    return pos + 4 <= end ? pos + 4 : null;
  }
  return null;
}

function forEachField(
  buf: Uint8Array,
  start: number,
  end: number,
  handler: (fieldNumber: number, wireType: number, pos: number, valueLen: number) => boolean
): boolean {
  let pos = start;
  while (pos < end) {
    const tag = readVarintNumber(buf, pos, end);
    if (!tag) return false;
    pos = tag.next;
    const fieldNumber = Math.floor(tag.value / 8);
    const wireType = tag.value % 8;
    if (fieldNumber <= 0) return false;

    if (wireType === 2) {
      const len = readVarintNumber(buf, pos, end);
      if (!len || len.value < 0 || len.next + len.value > end) return false;
      if (!handler(fieldNumber, wireType, len.next, len.value)) return false;
      pos = len.next + len.value;
    } else if (wireType === 0) {
      const v = readVarintNumber(buf, pos, end);
      if (!v) return false;
      if (!handler(fieldNumber, wireType, pos, v.value)) return false;
      pos = v.next;
    } else if (wireType === 5) {
      if (pos + 4 > end) return false;
      if (!handler(fieldNumber, wireType, pos, 4)) return false;
      pos += 4;
    } else if (wireType === 1) {
      if (pos + 8 > end) return false;
      if (!handler(fieldNumber, wireType, pos, 8)) return false;
      pos += 8;
    } else {
      const skipped = skipWireValue(buf, pos, end, wireType);
      if (skipped === null) return false;
      pos = skipped;
    }
  }
  return true;
}

function isInsideWarsawBbox(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= WARSAW_MIN_LAT &&
    lat <= WARSAW_MAX_LAT &&
    lon >= WARSAW_MIN_LON &&
    lon <= WARSAW_MAX_LON
  );
}

/**
 * Decodes a GTFS-RT `FeedMessage` protobuf payload into validated live Warsaw
 * vehicle positions. Safely handles truncated, corrupt, oversized, or stale feeds.
 */
export function parseGtfsRtVehicles(
  buffer: Uint8Array,
  nowMs: number = Date.now()
): DecodedGtfsRtVehicles {
  if (!(buffer instanceof Uint8Array) || buffer.byteLength === 0) {
    return { vehicles: [], feedTimestampMs: null, totalEntities: 0 };
  }
  if (buffer.byteLength > MAX_GTFS_RT_BYTES) {
    return { vehicles: [], feedTimestampMs: null, totalEntities: 0, truncated: true };
  }

  const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let feedTimestampMs: number | null = null;
  let totalEntities = 0;
  let truncated = false;
  const vehicles: DecodedVehiclePosition[] = [];

  const ok = forEachField(buffer, 0, buffer.byteLength, (fieldNum, wireType, pos, valOrLen) => {
    // FeedHeader (field 1)
    if (fieldNum === 1 && wireType === 2) {
      forEachField(buffer, pos, pos + valOrLen, (hf, hwt, _hPos, hVal) => {
        if (hf === 3 && hwt === 0 && hVal > 0 && hVal < 1e12) {
          feedTimestampMs = hVal * 1000;
        }
        return true;
      });
      return true;
    }

    // FeedEntity (field 2)
    if (fieldNum === 2 && wireType === 2) {
      totalEntities++;
      if (totalEntities > MAX_GTFS_RT_ENTITIES) {
        truncated = true;
        return false;
      }

      let entityId = '';
      let vehicleId = '';
      let vehicleLabel = '';
      let tripId = '';
      let routeId = '';
      let lat = Number.NaN;
      let lon = Number.NaN;
      let bearing: number | undefined;
      let speedMps: number | undefined;
      let vehicleTsSec = 0;
      let hasVehiclePosition = false;

      const entityOk = forEachField(buffer, pos, pos + valOrLen, (ef, ewt, ePos, eVal) => {
        if (ef === 1 && ewt === 2 && eVal <= 96) {
          entityId = decodeUtf8(buffer, ePos, ePos + eVal);
        } else if (ef === 4 && ewt === 2) {
          hasVehiclePosition = true;
          return forEachField(buffer, ePos, ePos + eVal, (vf, vwt, vPos, vVal) => {
            if (vf === 1 && vwt === 2) {
              return forEachField(buffer, vPos, vPos + vVal, (tf, twt, tPos, tLen) => {
                if (tf === 1 && twt === 2 && tLen <= 128) {
                  tripId = decodeUtf8(buffer, tPos, tPos + tLen);
                } else if (tf === 5 && twt === 2 && tLen <= 64) {
                  routeId = decodeUtf8(buffer, tPos, tPos + tLen);
                }
                return true;
              });
            }
            if (vf === 2 && vwt === 2) {
              return forEachField(buffer, vPos, vPos + vVal, (pf, pwt, pPos) => {
                if (pf === 1 && pwt === 5) lat = dv.getFloat32(pPos, true);
                else if (pf === 2 && pwt === 5) lon = dv.getFloat32(pPos, true);
                else if (pf === 3 && pwt === 5) {
                  const rawB = dv.getFloat32(pPos, true);
                  if (Number.isFinite(rawB)) {
                    bearing = ((Math.round(rawB) % 360) + 360) % 360;
                  }
                } else if (pf === 5 && pwt === 5) {
                  const rawS = dv.getFloat32(pPos, true);
                  if (Number.isFinite(rawS) && rawS >= 0 && rawS <= 60) {
                    speedMps = Math.round(rawS * 100) / 100;
                  }
                }
                return true;
              });
            }
            if (vf === 5 && vwt === 0 && vVal > 0 && vVal < 1e12) {
              vehicleTsSec = vVal;
            } else if (vf === 8 && vwt === 2) {
              return forEachField(buffer, vPos, vPos + vVal, (uf, uwt, uPos, uLen) => {
                if (uf === 1 && uwt === 2 && uLen <= 96) {
                  vehicleId = decodeUtf8(buffer, uPos, uPos + uLen);
                } else if (uf === 2 && uwt === 2 && uLen <= 48) {
                  vehicleLabel = decodeUtf8(buffer, uPos, uPos + uLen);
                }
                return true;
              });
            }
            return true;
          });
        }
        return true;
      });

      if (!entityOk) {
        truncated = true;
        return false;
      }

      if (!hasVehiclePosition || !isInsideWarsawBbox(lat, lon)) return true;

      const line = extractLineFromVehicleOrTrip(entityId, vehicleId, tripId, routeId);
      const id = (vehicleId || entityId).trim().slice(0, 64);
      if (!id || !line) return true;

      const tsMs =
        vehicleTsSec > 0 ? vehicleTsSec * 1000 : feedTimestampMs ?? 0;
      if (tsMs <= 0) return true;

      const ageMs = nowMs - tsMs;
      if (ageMs > MAX_VEHICLE_AGE_MS || ageMs < -MAX_FUTURE_SKEW_MS) {
        return true;
      }

      vehicles.push({
        id,
        line,
        vehicleType: classifyWarsawLine(line),
        coordinate: {
          latitude: Math.round(lat * 100000) / 100000,
          longitude: Math.round(lon * 100000) / 100000,
        },
        ...(bearing !== undefined ? { heading: bearing } : {}),
        ...(tripId ? { tripId: tripId.slice(0, 96) } : {}),
        ...(vehicleLabel ? { label: vehicleLabel.slice(0, 32) } : {}),
        ...(speedMps !== undefined ? { speedMps } : {}),
        timestampMs: tsMs,
        updatedAt: new Date(tsMs).toISOString(),
      });
    }

    return true;
  });

  if (!ok && totalEntities <= MAX_GTFS_RT_ENTITIES) {
    truncated = true;
  }

  return {
    vehicles,
    feedTimestampMs,
    totalEntities,
    ...(truncated ? { truncated: true } : {}),
  };
}
