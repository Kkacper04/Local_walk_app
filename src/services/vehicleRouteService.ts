/**
 * vehicleRouteService.ts — Resolves a live Warsaw vehicle's direction (headsign),
 * ordered stop sequence, current progress along the route, and map polyline.
 *
 * Resolution priority (strictly real data, zero fabricated stops):
 * 1. On-device Warsaw GTFS SQLite DB (`gtfs_warsaw.db`), when downloaded.
 * 2. Live OpenStreetMap Overpass `route=tram|bus` relations for Warsaw (cached 30 min).
 * 3. Curated `WARSAW_TRAM_LINES` corridor fallback for major tram trunk lines.
 */

import { getDistanceKm, type LatLng } from '../utils/geo';
import { WARSAW_TRAM_LINES } from '../data/warsawTramNetwork';
import {
  WARSAW_TRANSIT_DATA_SOURCES,
  type LiveVehiclePosition,
  type TransitVehicleType,
} from './ztmTransit';
import { getGtfsDbStatus, openExpoGtfsDatabase } from './gtfsDatabase';

export interface VehicleRouteStop {
  id: string;
  name: string;
  coordinate: LatLng;
  sequence: number;
  passed: boolean;
  isNext: boolean;
  etaMinutes?: number;
  etaClock?: string;
  scheduledTime?: string;
}

export interface VehicleRouteDirection {
  id: string;
  from: string;
  to: string;
  stops: Array<{
    id: string;
    name: string;
    coordinate: LatLng;
    scheduledTime?: string;
  }>;
  geometry: LatLng[];
}

export interface ResolvedVehicleRoute {
  line: string;
  vehicleType: TransitVehicleType;
  headsign: string;
  from: string;
  stops: VehicleRouteStop[];
  geometry: LatLng[];
  nextStopIndex: number;
  remainingStops: number;
  etaToTerminusMinutes: number | null;
  source: 'gtfs_sqlite' | 'overpass_osm' | 'curated_tram_network';
  directionIndex: number;
  directionCount: number;
  allDirections: VehicleRouteDirection[];
}

interface CacheEntry {
  fetchedAt: number;
  source: 'gtfs_sqlite' | 'overpass_osm' | 'curated_tram_network';
  directions: VehicleRouteDirection[];
}

const ROUTE_CACHE_TTL_MS = 30 * 60 * 1000;
const OVERPASS_NEGATIVE_CACHE_TTL_MS = 2 * 60 * 1000;
const OVERPASS_TIMEOUT_MS = 10000;
const OVERPASS_USER_AGENT = 'WalkLoop/1.0 (Warsaw Transit Navigator)';
const WARSAW_BBOX = '52.05,20.78,52.40,21.30';

const lineRouteCache = new Map<string, CacheEntry>();
const overpassNegativeCache = new Map<string, number>();

export function clearVehicleRouteCache(): void {
  lineRouteCache.clear();
  overpassNegativeCache.clear();
}

/**
 * Computes initial compass bearing (0..360 deg, 0=North, 90=East) from point A to B.
 */
export function computeBearingDeg(from: LatLng, to: LatLng): number {
  const lat1 = (from.latitude * Math.PI) / 180;
  const lat2 = (to.latitude * Math.PI) / 180;
  const dLon = ((to.longitude - from.longitude) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function angularDiffDeg(a: number, b: number): number {
  const diff = Math.abs(((a - b + 540) % 360) - 180);
  return diff;
}

function formatClockHHMM(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function getVehicleSpeedProfile(vehicleType: TransitVehicleType): {
  speedKmPerMin: number;
  dwellMin: number;
  minKmh: number;
  maxKmh: number;
} {
  switch (vehicleType) {
    case 'metro':
      return { speedKmPerMin: 34 / 60, dwellMin: 0.45, minKmh: 18, maxKmh: 60 };
    case 'skm':
    case 'wkd':
      return { speedKmPerMin: 38 / 60, dwellMin: 0.5, minKmh: 20, maxKmh: 70 };
    case 'tram':
      return { speedKmPerMin: 18.5 / 60, dwellMin: 0.45, minKmh: 10, maxKmh: 38 };
    case 'bus':
    default:
      return { speedKmPerMin: 20.0 / 60, dwellMin: 0.4, minKmh: 10, maxKmh: 45 };
  }
}

const POLYLINE_SNAP_MAX_KM = 0.15;

interface PolylineMetricIndex {
  points: readonly LatLng[];
  segKm: number[];
  cumKm: number[];
  kmPerDegLon: number;
}

function buildPolylineMetricIndex(polyline: readonly LatLng[]): PolylineMetricIndex | null {
  if (!Array.isArray(polyline) || polyline.length < 2) return null;
  const segKm: number[] = [];
  const cumKm: number[] = [0];
  let total = 0;
  for (let i = 1; i < polyline.length; i++) {
    const d = getDistanceKm(polyline[i - 1], polyline[i]);
    segKm.push(d);
    total += d;
    cumKm.push(total);
  }
  if (total <= 0) return null;
  const refLatRad = (polyline[0].latitude * Math.PI) / 180;
  return {
    points: polyline,
    segKm,
    cumKm,
    kmPerDegLon: 111.32 * Math.max(0.1, Math.cos(refLatRad)),
  };
}

function projectOntoPolylineKm(
  pt: LatLng,
  index: PolylineMetricIndex
): { alongKm: number; distKm: number } {
  const kmPerDegLat = 111.32;
  const kmPerDegLon = index.kmPerDegLon;
  let bestDistKm = Infinity;
  let bestAlongKm = 0;

  for (let i = 0; i < index.segKm.length; i++) {
    const a = index.points[i];
    const b = index.points[i + 1];
    const abx = (b.longitude - a.longitude) * kmPerDegLon;
    const aby = (b.latitude - a.latitude) * kmPerDegLat;
    const apx = (pt.longitude - a.longitude) * kmPerDegLon;
    const apy = (pt.latitude - a.latitude) * kmPerDegLat;
    const abLenSq = abx * abx + aby * aby;
    const t =
      abLenSq > 0 ? Math.max(0, Math.min(1, (apx * abx + apy * aby) / abLenSq)) : 0;
    const distKm = Math.hypot(apx - abx * t, apy - aby * t);
    if (distKm < bestDistKm) {
      bestDistKm = distKm;
      bestAlongKm = index.cumKm[i] + index.segKm[i] * t;
    }
  }

  return { alongKm: bestAlongKm, distKm: bestDistKm };
}

/**
 * Projects a vehicle's position onto an ordered list of stops to determine
 * which stops are already passed, which stop is next, and estimated arrival
 * minutes + clock times (`etaMinutes`, `etaClock`) for every upcoming stop.
 * Measures distances along `direction.geometry` when available and blends
 * live `speedMps` (1.5..25 m/s) with baseline mode speed for sharper ETAs.
 */
export function resolveVehicleProgress(
  vehicleCoord: LatLng,
  direction: VehicleRouteDirection,
  headingDeg?: number,
  vehicleType: TransitVehicleType = 'tram',
  nowMs: number = Date.now(),
  speedMps?: number
): {
  stops: VehicleRouteStop[];
  nextStopIndex: number;
  remainingStops: number;
  etaToTerminusMinutes: number | null;
  nearestDistanceKm: number;
  headingAlignmentScore: number;
} {
  const rawStops = direction.stops;
  if (rawStops.length === 0) {
    return {
      stops: [],
      nextStopIndex: 0,
      remainingStops: 0,
      etaToTerminusMinutes: null,
      nearestDistanceKm: Infinity,
      headingAlignmentScore: 0,
    };
  }

  let nearestIdx = 0;
  let nearestDist = Infinity;
  for (let i = 0; i < rawStops.length; i++) {
    const d = getDistanceKm(vehicleCoord, rawStops[i].coordinate);
    if (d < nearestDist) {
      nearestDist = d;
      nearestIdx = i;
    }
  }

  // Decide whether the vehicle is approaching nearestIdx or has just passed it
  let nextStopIndex = nearestIdx;
  let headingAlignmentScore = 0;

  const hasNext = nearestIdx + 1 < rawStops.length;
  const hasPrev = nearestIdx - 1 >= 0;

  if (hasNext) {
    const segBearing = computeBearingDeg(
      rawStops[nearestIdx].coordinate,
      rawStops[nearestIdx + 1].coordinate
    );
    const vehToNextBearing = computeBearingDeg(
      vehicleCoord,
      rawStops[nearestIdx + 1].coordinate
    );
    const vehToNearestBearing = computeBearingDeg(
      vehicleCoord,
      rawStops[nearestIdx].coordinate
    );

    if (typeof headingDeg === 'number' && Number.isFinite(headingDeg)) {
      const diff = angularDiffDeg(headingDeg, segBearing);
      // +1 = perfectly aligned with direction, -1 = opposite direction
      headingAlignmentScore = Math.cos((diff * Math.PI) / 180);
    }

    // If vehicle is past nearestIdx toward nearestIdx+1 (angle between nearest->next and vehicle->nearest is obtuse)
    if (
      nearestDist > 0.04 &&
      angularDiffDeg(segBearing, vehToNearestBearing) > 105 &&
      angularDiffDeg(segBearing, vehToNextBearing) < 75
    ) {
      nextStopIndex = nearestIdx + 1;
    }
  } else if (hasPrev && typeof headingDeg === 'number' && Number.isFinite(headingDeg)) {
    const segBearing = computeBearingDeg(
      rawStops[nearestIdx - 1].coordinate,
      rawStops[nearestIdx].coordinate
    );
    const diff = angularDiffDeg(headingDeg, segBearing);
    headingAlignmentScore = Math.cos((diff * Math.PI) / 180);
  }

  const { speedKmPerMin, dwellMin, minKmh, maxKmh } = getVehicleSpeedProfile(vehicleType);
  const hasLiveSpeed =
    typeof speedMps === 'number' &&
    Number.isFinite(speedMps) &&
    speedMps >= 1.5 &&
    speedMps <= 25;
  const clampedLiveKmPerMin = hasLiveSpeed
    ? Math.max(minKmh, Math.min(maxKmh, speedMps * 3.6)) / 60
    : speedKmPerMin;
  const nextLegSpeedKmPerMin = hasLiveSpeed
    ? 0.55 * clampedLiveKmPerMin + 0.45 * speedKmPerMin
    : speedKmPerMin;
  const laterLegSpeedKmPerMin = hasLiveSpeed
    ? 0.3 * clampedLiveKmPerMin + 0.7 * speedKmPerMin
    : speedKmPerMin;

  const polyIndex = buildPolylineMetricIndex(direction.geometry);
  const vehProj = polyIndex ? projectOntoPolylineKm(vehicleCoord, polyIndex) : null;
  const stopProjs = polyIndex
    ? rawStops.map((s) => projectOntoPolylineKm(s.coordinate, polyIndex))
    : null;

  const measureLegKm = (
    fromCoord: LatLng,
    toCoord: LatLng,
    fromProj: { alongKm: number; distKm: number } | null,
    toProj: { alongKm: number; distKm: number } | null
  ): number => {
    if (
      fromProj &&
      toProj &&
      fromProj.distKm <= POLYLINE_SNAP_MAX_KM &&
      toProj.distKm <= POLYLINE_SNAP_MAX_KM &&
      toProj.alongKm > fromProj.alongKm
    ) {
      return toProj.alongKm - fromProj.alongKm;
    }
    return getDistanceKm(fromCoord, toCoord) * 1.15;
  };

  let cumMin = 0;
  let lastEtaMin: number | null = null;

  const stops: VehicleRouteStop[] = rawStops.map((s, idx) => {
    const passed = idx < nextStopIndex;
    const isNext = idx === nextStopIndex;
    let etaMinutes: number | undefined;
    let etaClock: string | undefined;

    if (!passed) {
      if (isNext) {
        const legKm = measureLegKm(
          vehicleCoord,
          s.coordinate,
          vehProj,
          stopProjs ? stopProjs[idx] : null
        );
        cumMin = legKm / nextLegSpeedKmPerMin;
      } else {
        const segKm = measureLegKm(
          rawStops[idx - 1].coordinate,
          s.coordinate,
          stopProjs ? stopProjs[idx - 1] : null,
          stopProjs ? stopProjs[idx] : null
        );
        cumMin += dwellMin + segKm / laterLegSpeedKmPerMin;
      }
      const rounded = Math.max(0, Math.round(cumMin));
      etaMinutes = lastEtaMin !== null ? Math.max(lastEtaMin, rounded) : rounded;
      etaClock = formatClockHHMM(nowMs + etaMinutes * 60_000);
      lastEtaMin = etaMinutes;
    }

    return {
      id: s.id,
      name: s.name,
      coordinate: s.coordinate,
      sequence: idx + 1,
      passed,
      isNext,
      ...(etaMinutes !== undefined ? { etaMinutes } : {}),
      ...(etaClock !== undefined ? { etaClock } : {}),
      ...(s.scheduledTime ? { scheduledTime: s.scheduledTime } : {}),
    };
  });

  return {
    stops,
    nextStopIndex,
    remainingStops: Math.max(0, rawStops.length - nextStopIndex),
    etaToTerminusMinutes: lastEtaMin,
    nearestDistanceKm: nearestDist,
    headingAlignmentScore,
  };
}

/**
 * Selects the best-matching direction index for a vehicle given its position
 * and optional compass heading (or movement bearing).
 */
export function selectBestDirectionIndex(
  vehicleCoord: LatLng,
  directions: readonly VehicleRouteDirection[],
  headingDeg?: number
): number {
  if (directions.length <= 1) return 0;

  let bestIdx = 0;
  let bestScore = -Infinity;

  for (let i = 0; i < directions.length; i++) {
    const dir = directions[i];
    if (dir.stops.length < 2) continue;
    const prog = resolveVehicleProgress(vehicleCoord, dir, headingDeg);
    // Closer to route + aligned with heading wins
    const proximityScore = -Math.min(prog.nearestDistanceKm, 5) * 2.5;
    const headingScore =
      typeof headingDeg === 'number' && Number.isFinite(headingDeg)
        ? prog.headingAlignmentScore * 4
        : 0;
    // Slight preference for directions where the vehicle isn't already at the very last stop
    const notAtEndBonus = prog.nextStopIndex < dir.stops.length - 1 ? 0.35 : 0;
    const total = proximityScore + headingScore + notAtEndBonus;
    if (total > bestScore) {
      bestScore = total;
      bestIdx = i;
    }
  }

  return bestIdx;
}

/**
 * Builds a `ResolvedVehicleRoute` for a specific direction index (used both for
 * initial auto-selection and when the user taps "Switch direction").
 */
export function buildResolvedVehicleRoute(
  line: string,
  vehicleType: TransitVehicleType,
  vehicleCoord: LatLng,
  directions: VehicleRouteDirection[],
  source: 'gtfs_sqlite' | 'overpass_osm' | 'curated_tram_network',
  directionIndex: number,
  headingDeg?: number,
  speedMps?: number
): ResolvedVehicleRoute | null {
  if (directions.length === 0) return null;
  const safeIdx = ((directionIndex % directions.length) + directions.length) % directions.length;
  const dir = directions[safeIdx];
  const progress = resolveVehicleProgress(
    vehicleCoord,
    dir,
    headingDeg,
    vehicleType,
    Date.now(),
    speedMps
  );
  const geometry =
    dir.geometry.length >= 2
      ? dir.geometry
      : dir.stops.map((s) => s.coordinate);

  return {
    line,
    vehicleType,
    headsign: dir.to,
    from: dir.from,
    stops: progress.stops,
    geometry,
    nextStopIndex: progress.nextStopIndex,
    remainingStops: progress.remainingStops,
    etaToTerminusMinutes: progress.etaToTerminusMinutes,
    source,
    directionIndex: safeIdx,
    directionCount: directions.length,
    allDirections: directions,
  };
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  tags?: Record<string, string>;
  members?: Array<{
    type: 'node' | 'way' | 'relation';
    ref: number;
    role: string;
  }>;
}

/**
 * Parses an Overpass JSON payload containing `route=tram|bus` relations into
 * deduplicated ordered `VehicleRouteDirection` objects.
 */
export function parseOverpassLineRoutes(
  raw: unknown,
  line: string
): VehicleRouteDirection[] {
  if (!raw || typeof raw !== 'object') return [];
  const elements = (raw as { elements?: unknown }).elements;
  if (!Array.isArray(elements)) return [];

  const nodesById = new Map<number, { lat: number; lon: number; name?: string }>();
  const waysById = new Map<number, { nodes: number[]; name?: string }>();
  const relations: OverpassElement[] = [];

  for (const el of elements as OverpassElement[]) {
    if (!el || typeof el !== 'object') continue;
    if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      nodesById.set(el.id, {
        lat: el.lat,
        lon: el.lon,
        name: el.tags?.name?.trim() || undefined,
      });
    } else if (el.type === 'way' && Array.isArray(el.nodes)) {
      waysById.set(el.id, {
        nodes: el.nodes,
        name: el.tags?.name?.trim() || undefined,
      });
    } else if (el.type === 'relation' && Array.isArray(el.members)) {
      relations.push(el);
    }
  }

  const normalizedLine = line.trim().toUpperCase();
  const directions: VehicleRouteDirection[] = [];
  const seenKey = new Set<string>();

  for (const rel of relations) {
    const tags = rel.tags ?? {};
    const ref = (tags.ref ?? '').trim().toUpperCase();
    if (ref && ref !== normalizedLine) continue;

    const stops: VehicleRouteDirection['stops'] = [];
    const seenStopNames = new Set<string>();
    const rawWayPolylines: LatLng[][] = [];

    for (const member of rel.members ?? []) {
      const role = (member.role ?? '').toLowerCase();
      const isStopRole =
        role === 'stop' ||
        role === 'stop_entry_only' ||
        role === 'stop_exit_only' ||
        role === 'platform' ||
        role === 'platform_entry_only' ||
        role === 'platform_exit_only';

      if (isStopRole) {
        let coord: LatLng | null = null;
        let stopName: string | undefined;

        if (member.type === 'node') {
          const n = nodesById.get(member.ref);
          if (n) {
            coord = { latitude: n.lat, longitude: n.lon };
            stopName = n.name;
          }
        } else if (member.type === 'way') {
          const w = waysById.get(member.ref);
          if (w && w.nodes.length > 0) {
            stopName = w.name;
            const midNode = nodesById.get(w.nodes[Math.floor(w.nodes.length / 2)]);
            if (midNode) {
              coord = { latitude: midNode.lat, longitude: midNode.lon };
              if (!stopName) stopName = midNode.name;
            }
          }
        }

        if (coord && stopName) {
          // Deduplicate adjacent platform + stop_position pairs with the same name
          const prev = stops[stops.length - 1];
          const normName = stopName.toLowerCase();
          if (prev && prev.name.toLowerCase() === normName) {
            continue;
          }
          // Skip exact duplicate node refs
          const stopKey = `${normName}@${stops.length}`;
          if (!seenStopNames.has(stopKey)) {
            seenStopNames.add(stopKey);
            stops.push({
              id: `osm-${rel.id}-${member.type}-${member.ref}`,
              name: stopName,
              coordinate: coord,
            });
          }
        }
      } else if (member.type === 'way' && (role === '' || role === 'forward' || role === 'backward')) {
        const w = waysById.get(member.ref);
        if (w && w.nodes.length >= 2) {
          const pts: LatLng[] = [];
          for (const nid of w.nodes) {
            const n = nodesById.get(nid);
            if (n) pts.push({ latitude: n.lat, longitude: n.lon });
          }
          if (pts.length >= 2) {
            rawWayPolylines.push(pts);
          }
        }
      }
    }

    if (stops.length < 2) continue;

    // Stitch sequential way segments cleanly into a continuous polyline
    const geometry: LatLng[] = [];
    for (const seg of rawWayPolylines) {
      if (geometry.length === 0) {
        geometry.push(...seg);
        continue;
      }
      const tail = geometry[geometry.length - 1];
      const dStart = getDistanceKm(tail, seg[0]);
      const dEnd = getDistanceKm(tail, seg[seg.length - 1]);
      const ordered = dEnd < dStart ? [...seg].reverse() : seg;
      // Avoid large teleport jumps; only append ordered points
      if (Math.min(dStart, dEnd) < 0.02) {
        geometry.push(...ordered.slice(1));
      } else {
        geometry.push(...ordered);
      }
    }

    const from = (tags.from ?? stops[0].name).trim();
    const to = (tags.to ?? stops[stops.length - 1].name).trim();
    const dedupeKey = `${from.toLowerCase()}->${to.toLowerCase()}`;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);

    directions.push({
      id: `osm-rel-${rel.id}`,
      from,
      to,
      stops,
      geometry: geometry.length >= 2 ? geometry : stops.map((s) => s.coordinate),
    });
  }

  return directions;
}

async function fetchDirectionsFromLocalGtfs(
  line: string,
  preferredTripId?: string
): Promise<VehicleRouteDirection[]> {
  try {
    const status = await getGtfsDbStatus();
    if (!status.ready) return [];
    const db = await openExpoGtfsDatabase();
    if (!db) return [];
    try {
      const candidateTrips: Array<{
        trip_id: string;
        headsign: string;
        direction_id: number;
      }> = [];

      const cleanTripId = preferredTripId?.trim();
      if (cleanTripId) {
        const matched = await db.getAll<{
          trip_id: string;
          headsign: string;
          direction_id: number;
        }>(
          `SELECT t.trip_id, t.headsign, t.direction_id
           FROM trips t
           WHERE t.trip_id = ?
           LIMIT 1`,
          [cleanTripId]
        );
        if (matched.length > 0) {
          candidateTrips.push(matched[0]);
        }
      }

      // Pick the longest trip per (direction_id, headsign) by stop count so
      // short-turn / depot pull-in trips are never chosen over full line runs.
      const longestRows = await db.getAll<{
        trip_id: string;
        headsign: string;
        direction_id: number;
        stop_cnt: number;
      }>(
        `SELECT t.trip_id, t.headsign, t.direction_id, COUNT(st.stop_sequence) AS stop_cnt
         FROM trips t
         JOIN routes r ON r.route_id = t.route_id
         JOIN stop_times st ON st.trip_id = t.trip_id
         WHERE UPPER(r.short_name) = UPPER(?)
         GROUP BY t.trip_id
         ORDER BY stop_cnt DESC
         LIMIT 24`,
        [line.trim()]
      );

      for (const row of longestRows) {
        if (!candidateTrips.some((c) => c.trip_id === row.trip_id)) {
          candidateTrips.push({
            trip_id: row.trip_id,
            headsign: row.headsign,
            direction_id: row.direction_id,
          });
        }
      }

      if (candidateTrips.length === 0) return [];

      const directions: VehicleRouteDirection[] = [];
      const seenDirHeadsign = new Set<string>();

      for (const tr of candidateTrips) {
        if (directions.length >= 4) break;
        const hs = (tr.headsign ?? '').trim();
        const dedupeKey = `${tr.direction_id}:${hs.toLowerCase()}`;
        if (!hs || seenDirHeadsign.has(dedupeKey)) continue;

        const stopRows = await db.getAll<{
          stop_id: string;
          name: string;
          lat: number;
          lon: number;
          departure_sec: number;
        }>(
          `SELECT s.stop_id, s.name, s.lat, s.lon, st.departure_sec
           FROM stop_times st
           JOIN stops s ON s.stop_id = st.stop_id
           WHERE st.trip_id = ?
           ORDER BY st.stop_sequence ASC`,
          [tr.trip_id]
        );

        if (stopRows.length < 2) continue;
        seenDirHeadsign.add(dedupeKey);

        const stops = stopRows.map((s) => ({
          id: s.stop_id,
          name: s.name,
          coordinate: { latitude: s.lat, longitude: s.lon },
        }));

        directions.push({
          id: `gtfs-${tr.trip_id}`,
          from: stops[0].name,
          to: hs,
          stops,
          geometry: stops.map((s) => s.coordinate),
        });
      }

      return directions;
    } finally {
      await db.close();
    }
  } catch {
    return [];
  }
}

async function fetchDirectionsFromOverpass(
  line: string,
  vehicleType: TransitVehicleType,
  signal?: AbortSignal
): Promise<VehicleRouteDirection[]> {
  const safeRef = line.trim().replace(/[^A-Za-z0-9-]/g, '');
  if (!safeRef) return [];

  const osmRouteType = vehicleType === 'tram' ? 'tram' : 'bus';
  const negKey = `${osmRouteType}:${safeRef.toUpperCase()}`;
  const cachedNegAt = overpassNegativeCache.get(negKey);
  if (cachedNegAt !== undefined && Date.now() - cachedNegAt < OVERPASS_NEGATIVE_CACHE_TTL_MS) {
    return [];
  }

  const query = `[out:json][timeout:10];
relation["type"="route"]["route"="${osmRouteType}"]["ref"="${safeRef}"](${WARSAW_BBOX});
out body;
>;
out body qt;`;

  let anyHttpSuccess = false;
  for (const endpoint of WARSAW_TRANSIT_DATA_SOURCES.overpassEndpoints) {
    if (signal?.aborted) return [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json',
          'User-Agent': OVERPASS_USER_AGENT,
        },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!res.ok) continue;
      anyHttpSuccess = true;
      const json = (await res.json()) as unknown;
      const dirs = parseOverpassLineRoutes(json, safeRef);
      if (dirs.length > 0) {
        overpassNegativeCache.delete(negKey);
        return dirs;
      }
    } catch {
      if (signal?.aborted) return [];
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  if (anyHttpSuccess && !signal?.aborted) {
    overpassNegativeCache.set(negKey, Date.now());
  }

  return [];
}

function getCuratedTramDirections(line: string): VehicleRouteDirection[] {
  const norm = line.trim().toUpperCase();
  const corridor = WARSAW_TRAM_LINES.find((c) => c.line.toUpperCase() === norm);
  if (!corridor || corridor.stops.length < 2) return [];

  const fwdStops = corridor.stops.map((s) => ({
    id: s.id,
    name: s.name,
    coordinate: s.coordinate,
  }));
  const revStops = [...fwdStops].reverse();

  return [
    {
      id: `curated-${corridor.line}-fwd`,
      from: fwdStops[0].name,
      to: fwdStops[fwdStops.length - 1].name,
      stops: fwdStops,
      geometry: fwdStops.map((s) => s.coordinate),
    },
    {
      id: `curated-${corridor.line}-rev`,
      from: revStops[0].name,
      to: revStops[revStops.length - 1].name,
      stops: revStops,
      geometry: revStops.map((s) => s.coordinate),
    },
  ];
}

/**
 * Resolves the active direction, headsign, ordered stop list, and route geometry
 * for a live Warsaw tram or bus.
 */
export async function fetchVehicleLineRoute(
  vehicle: Pick<LiveVehiclePosition, 'line' | 'vehicleType' | 'coordinate' | 'heading' | 'tripId' | 'speedMps'>,
  options?: {
    headingOverrideDeg?: number;
    signal?: AbortSignal;
  }
): Promise<ResolvedVehicleRoute | null> {
  const line = vehicle.line.trim();
  if (!line) return null;

  const headingDeg =
    typeof options?.headingOverrideDeg === 'number' &&
    Number.isFinite(options.headingOverrideDeg)
      ? options.headingOverrideDeg
      : vehicle.heading;

  const cacheKey = `${vehicle.vehicleType}:${line.toUpperCase()}`;
  const now = Date.now();
  const cached = lineRouteCache.get(cacheKey);

  if (cached && now - cached.fetchedAt < ROUTE_CACHE_TTL_MS) {
    const dirIdx = selectBestDirectionIndex(
      vehicle.coordinate,
      cached.directions,
      headingDeg
    );
    return buildResolvedVehicleRoute(
      line,
      vehicle.vehicleType,
      vehicle.coordinate,
      cached.directions,
      cached.source,
      dirIdx,
      headingDeg,
      vehicle.speedMps
    );
  }

  // 1. Try local GTFS SQLite DB first (instant, offline, exact Warsaw stops)
  const gtfsDirs = await fetchDirectionsFromLocalGtfs(line, vehicle.tripId);
  if (gtfsDirs.length > 0) {
    lineRouteCache.set(cacheKey, {
      fetchedAt: now,
      source: 'gtfs_sqlite',
      directions: gtfsDirs,
    });
    const dirIdx = selectBestDirectionIndex(vehicle.coordinate, gtfsDirs, headingDeg);
    return buildResolvedVehicleRoute(
      line,
      vehicle.vehicleType,
      vehicle.coordinate,
      gtfsDirs,
      'gtfs_sqlite',
      dirIdx,
      headingDeg,
      vehicle.speedMps
    );
  }

  // 2. Query live Overpass OSM route=tram|bus relations for Warsaw
  const osmDirs = await fetchDirectionsFromOverpass(
    line,
    vehicle.vehicleType,
    options?.signal
  );
  if (osmDirs.length > 0) {
    lineRouteCache.set(cacheKey, {
      fetchedAt: now,
      source: 'overpass_osm',
      directions: osmDirs,
    });
    const dirIdx = selectBestDirectionIndex(vehicle.coordinate, osmDirs, headingDeg);
    return buildResolvedVehicleRoute(
      line,
      vehicle.vehicleType,
      vehicle.coordinate,
      osmDirs,
      'overpass_osm',
      dirIdx,
      headingDeg,
      vehicle.speedMps
    );
  }

  // 3. Curated Warsaw tram corridor fallback
  if (vehicle.vehicleType === 'tram') {
    const curatedDirs = getCuratedTramDirections(line);
    if (curatedDirs.length > 0) {
      lineRouteCache.set(cacheKey, {
        fetchedAt: now,
        source: 'curated_tram_network',
        directions: curatedDirs,
      });
      const dirIdx = selectBestDirectionIndex(
        vehicle.coordinate,
        curatedDirs,
        headingDeg
      );
      return buildResolvedVehicleRoute(
        line,
        vehicle.vehicleType,
        vehicle.coordinate,
        curatedDirs,
        'curated_tram_network',
        dirIdx,
        headingDeg,
        vehicle.speedMps
      );
    }
  }

  return null;
}
