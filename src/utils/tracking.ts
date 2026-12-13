import type { LatLng } from './geo';

const EARTH_RADIUS_METERS = 6371000;
const METERS_PER_DEG_LAT = 111320;

export interface RouteTrackIndex {
  coordinates: LatLng[];
  cumDistMeters: number[];
  totalDistMeters: number;
}

export interface ProgressMatch {
  matchedDistMeters: number;
  distanceToRouteMeters: number;
  remainingMeters: number;
  progressRatio: number;
  matchedPoint: LatLng;
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = degToRad(b.latitude - a.latitude);
  const dLon = degToRad(b.longitude - a.longitude);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = clamp(
    sinLat * sinLat +
      Math.cos(degToRad(a.latitude)) *
        Math.cos(degToRad(b.latitude)) *
        sinLon *
        sinLon,
    0,
    1
  );
  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Precomputes cumulative route distances in meters for fast progress matching and splitting.
 */
export function buildRouteTrackIndex(coordinates: LatLng[]): RouteTrackIndex {
  if (!Array.isArray(coordinates) || coordinates.length === 0) {
    return { coordinates: [], cumDistMeters: [], totalDistMeters: 0 };
  }

  const cumDistMeters: number[] = new Array(coordinates.length);
  cumDistMeters[0] = 0;

  for (let i = 1; i < coordinates.length; i++) {
    cumDistMeters[i] =
      cumDistMeters[i - 1] + haversineMeters(coordinates[i - 1], coordinates[i]);
  }

  return {
    coordinates,
    cumDistMeters,
    totalDistMeters: cumDistMeters[coordinates.length - 1],
  };
}

function interpolatePointAtDistance(
  index: RouteTrackIndex,
  distMeters: number
): LatLng {
  const { coordinates, cumDistMeters, totalDistMeters } = index;
  if (coordinates.length === 0) {
    return { latitude: 0, longitude: 0 };
  }
  if (coordinates.length === 1 || totalDistMeters <= 0) {
    return coordinates[0];
  }

  const d = clamp(distMeters, 0, totalDistMeters);
  for (let i = 0; i < coordinates.length - 1; i++) {
    const segStart = cumDistMeters[i];
    const segEnd = cumDistMeters[i + 1];
    if (d <= segEnd || i === coordinates.length - 2) {
      const segLen = segEnd - segStart;
      const t = segLen > 0 ? clamp((d - segStart) / segLen, 0, 1) : 0;
      const p1 = coordinates[i];
      const p2 = coordinates[i + 1];
      return {
        latitude: p1.latitude + (p2.latitude - p1.latitude) * t,
        longitude: p1.longitude + (p2.longitude - p1.longitude) * t,
      };
    }
  }

  return coordinates[coordinates.length - 1];
}

interface SegmentMatch {
  distToRouteMeters: number;
  segMatchedDistMeters: number;
  point: LatLng;
}

function findBestSegmentMatch(
  index: RouteTrackIndex,
  userPosition: LatLng,
  minAllowedDistMeters: number,
  maxAllowedDistMeters: number,
  maxAllowedSegStartMeters: number,
  enforceWindowOnMatch: boolean
): SegmentMatch | null {
  const { coordinates, cumDistMeters } = index;
  const metersPerDegLon =
    METERS_PER_DEG_LAT * Math.cos(degToRad(userPosition.latitude));

  let best: SegmentMatch | null = null;

  for (let i = 0; i < coordinates.length - 1; i++) {
    const segStart = cumDistMeters[i];
    const segEnd = cumDistMeters[i + 1];

    if (segStart > maxAllowedSegStartMeters) {
      continue;
    }
    if (segEnd < minAllowedDistMeters || segStart > maxAllowedDistMeters) {
      continue;
    }

    const p1 = coordinates[i];
    const p2 = coordinates[i + 1];

    const ax = (p1.longitude - userPosition.longitude) * metersPerDegLon;
    const ay = (p1.latitude - userPosition.latitude) * METERS_PER_DEG_LAT;
    const bx = (p2.longitude - userPosition.longitude) * metersPerDegLon;
    const by = (p2.latitude - userPosition.latitude) * METERS_PER_DEG_LAT;

    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 0 ? clamp(-(ax * dx + ay * dy) / lenSq, 0, 1) : 0;

    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const distToRouteMeters = Math.hypot(cx, cy);
    const segMatchedDistMeters = segStart + t * (segEnd - segStart);

    if (
      enforceWindowOnMatch &&
      (segMatchedDistMeters < minAllowedDistMeters - 1 ||
        segMatchedDistMeters > maxAllowedDistMeters + 1)
    ) {
      continue;
    }

    if (segMatchedDistMeters > maxAllowedSegStartMeters && segStart < maxAllowedSegStartMeters) {
      // Allow matching up to maxAllowedSegStartMeters only if we're past the 70% threshold;
      // otherwise skip tail matches near Start === End.
      if (maxAllowedSegStartMeters < index.totalDistMeters) {
        continue;
      }
    }

    if (
      !best ||
      distToRouteMeters < best.distToRouteMeters - 0.5 ||
      (Math.abs(distToRouteMeters - best.distToRouteMeters) <= 0.5 &&
        segMatchedDistMeters < best.segMatchedDistMeters)
    ) {
      best = {
        distToRouteMeters,
        segMatchedDistMeters,
        point: {
          latitude: p1.latitude + t * (p2.latitude - p1.latitude),
          longitude: p1.longitude + t * (p2.longitude - p1.longitude),
        },
      };
    }
  }

  return best;
}

/**
 * Matches `userPosition` onto the route using monotonic windowed segment projection
 * with a loop-closure guard so Start/End overlap never jumps progress to 100%.
 */
export function computeRouteProgress(
  index: RouteTrackIndex,
  userPosition: LatLng,
  lastMatchedDistMeters: number
): ProgressMatch {
  const { coordinates, totalDistMeters } = index;
  if (coordinates.length === 0) {
    return {
      matchedDistMeters: 0,
      distanceToRouteMeters: 0,
      remainingMeters: 0,
      progressRatio: 0,
      matchedPoint: userPosition,
    };
  }

  if (coordinates.length === 1 || totalDistMeters <= 0) {
    const distanceToRouteMeters = haversineMeters(userPosition, coordinates[0]);
    return {
      matchedDistMeters: 0,
      distanceToRouteMeters,
      remainingMeters: 0,
      progressRatio: 0,
      matchedPoint: coordinates[0],
    };
  }

  const safeLast = clamp(
    Number.isFinite(lastMatchedDistMeters) ? lastMatchedDistMeters : 0,
    0,
    totalDistMeters
  );

  const excludeTail = safeLast < 0.70 * totalDistMeters;
  const maxAllowedDist = excludeTail ? 0.85 * totalDistMeters : totalDistMeters;

  const winStart = Math.max(0, safeLast - 150);
  const winEnd = Math.min(maxAllowedDist, safeLast + 350);

  let best = findBestSegmentMatch(
    index,
    userPosition,
    winStart,
    winEnd,
    maxAllowedDist,
    true
  );

  if (!best || best.distToRouteMeters > 120) {
    const fallbackBest = findBestSegmentMatch(
      index,
      userPosition,
      0,
      maxAllowedDist,
      maxAllowedDist,
      false
    );
    if (fallbackBest && (!best || fallbackBest.distToRouteMeters < best.distToRouteMeters)) {
      best = fallbackBest;
    }
  }

  if (!best) {
    const matchedPoint = interpolatePointAtDistance(index, safeLast);
    return {
      matchedDistMeters: safeLast,
      distanceToRouteMeters: haversineMeters(userPosition, matchedPoint),
      remainingMeters: Math.max(0, totalDistMeters - safeLast),
      progressRatio: clamp(safeLast / totalDistMeters, 0, 1),
      matchedPoint,
    };
  }

  const matchedDistMeters =
    best.distToRouteMeters <= 80
      ? Math.max(safeLast, best.segMatchedDistMeters)
      : safeLast;

  const matchedPoint =
    matchedDistMeters === best.segMatchedDistMeters
      ? best.point
      : interpolatePointAtDistance(index, matchedDistMeters);

  return {
    matchedDistMeters,
    distanceToRouteMeters: best.distToRouteMeters,
    remainingMeters: Math.max(0, totalDistMeters - matchedDistMeters),
    progressRatio: clamp(matchedDistMeters / totalDistMeters, 0, 1),
    matchedPoint,
  };
}

/**
 * Splits a route polyline into `completed` and `remaining` coordinate arrays at `distMeters`.
 */
export function splitRouteAtDistance(
  index: RouteTrackIndex,
  distMeters: number
): { completed: LatLng[]; remaining: LatLng[] } {
  const { coordinates, cumDistMeters, totalDistMeters } = index;
  if (coordinates.length === 0) {
    return { completed: [], remaining: [] };
  }
  if (coordinates.length === 1 || totalDistMeters <= 0) {
    return { completed: [coordinates[0]], remaining: [coordinates[0]] };
  }

  const d = clamp(
    Number.isFinite(distMeters) ? distMeters : 0,
    0,
    totalDistMeters
  );

  if (d <= 0) {
    return { completed: [], remaining: [...coordinates] };
  }
  if (d >= totalDistMeters) {
    return { completed: [...coordinates], remaining: [] };
  }

  for (let i = 0; i < coordinates.length - 1; i++) {
    const segStart = cumDistMeters[i];
    const segEnd = cumDistMeters[i + 1];
    if (d <= segEnd) {
      const segLen = segEnd - segStart;
      const t = segLen > 0 ? clamp((d - segStart) / segLen, 0, 1) : 0;

      if (t <= 1e-6) {
        return {
          completed: coordinates.slice(0, i + 1),
          remaining: coordinates.slice(i),
        };
      }
      if (t >= 1 - 1e-6) {
        return {
          completed: coordinates.slice(0, i + 2),
          remaining: coordinates.slice(i + 1),
        };
      }

      const p1 = coordinates[i];
      const p2 = coordinates[i + 1];
      const splitPoint: LatLng = {
        latitude: p1.latitude + (p2.latitude - p1.latitude) * t,
        longitude: p1.longitude + (p2.longitude - p1.longitude) * t,
      };
      return {
        completed: [...coordinates.slice(0, i + 1), splitPoint],
        remaining: [splitPoint, ...coordinates.slice(i + 1)],
      };
    }
  }

  return { completed: [...coordinates], remaining: [] };
}

/**
 * Applies hysteresis to off-route detection: enters off-route after 2 consecutive
 * fixes > 60m and clears once distance drops below 45m.
 */
export function updateOffRouteState(
  wasOffRoute: boolean,
  consecutiveFarFixes: number,
  distanceToRouteMeters: number
): { isOffRoute: boolean; consecutiveFarFixes: number } {
  if (!Number.isFinite(distanceToRouteMeters)) {
    return { isOffRoute: wasOffRoute, consecutiveFarFixes };
  }

  if (distanceToRouteMeters < 45) {
    return { isOffRoute: false, consecutiveFarFixes: 0 };
  }

  if (distanceToRouteMeters > 60) {
    const nextFar = consecutiveFarFixes + 1;
    return {
      isOffRoute: wasOffRoute || nextFar >= 2,
      consecutiveFarFixes: nextFar,
    };
  }

  return wasOffRoute
    ? { isOffRoute: true, consecutiveFarFixes }
    : { isOffRoute: false, consecutiveFarFixes: 0 };
}

/**
 * Formats elapsed seconds as `MM:SS` under 1 hour or `H:MM:SS` at >= 1 hour.
 */
export function formatElapsedTime(elapsedSeconds: number): string {
  const totalSec = Math.max(
    0,
    Math.floor(Number.isFinite(elapsedSeconds) ? elapsedSeconds : 0)
  );
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

/**
 * Formats live pace (`M:SS /km` capped at `30:00 /km`) for walking or speed (`XX.X km/h`)
 * for cycling, returning `'—'` until >= 30m and >= 5s have elapsed.
 */
export function formatPaceOrSpeed(
  coveredMeters: number,
  elapsedSeconds: number,
  activity: 'foot' | 'bicycle'
): string {
  if (
    !Number.isFinite(coveredMeters) ||
    !Number.isFinite(elapsedSeconds) ||
    coveredMeters < 30 ||
    elapsedSeconds < 5
  ) {
    return '—';
  }

  if (activity === 'bicycle') {
    const kmh = (coveredMeters / 1000) / (elapsedSeconds / 3600);
    return `${kmh.toFixed(1)} km/h`;
  }

  const secPerKm = elapsedSeconds / (coveredMeters / 1000);
  const cappedSec = Math.min(1800, Math.max(0, Math.round(secPerKm)));
  const mins = Math.floor(cappedSec / 60);
  const secs = cappedSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')} /km`;
}
