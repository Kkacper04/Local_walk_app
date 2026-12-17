import type { LatLng } from './geo';
import type { RouteStep } from '../services/osrm';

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

export interface IndexedRouteStep {
  step: RouteStep;
  alongDistMeters: number;
}

export interface NextRouteCue {
  step: RouteStep;
  distanceToTurnMeters: number;
}

/**
 * Monotonically indexes `RouteStep[]` along `RouteTrackIndex` so closed-loop
 * Start === End steps do not collapse to `0m`. Skips initial `depart` near `0m`.
 */
export function indexRouteSteps(
  index: RouteTrackIndex,
  steps: readonly RouteStep[]
): IndexedRouteStep[] {
  const { coordinates, cumDistMeters, totalDistMeters } = index;
  if (
    coordinates.length < 2 ||
    totalDistMeters <= 0 ||
    !Array.isArray(steps) ||
    steps.length === 0
  ) {
    return [];
  }

  const indexed: IndexedRouteStep[] = [];
  let cursorDist = 0;
  let expectedCumDistM = 0;

  for (let sIdx = 0; sIdx < steps.length; sIdx++) {
    const step = steps[sIdx];
    const stepDistM =
      typeof step.distanceMeters === 'number' && Number.isFinite(step.distanceMeters)
        ? Math.max(0, step.distanceMeters)
        : 0;
    const expectedDist = expectedCumDistM;
    expectedCumDistM += stepDistM;

    const isFinalArrive =
      sIdx === steps.length - 1 && step.maneuverType === 'arrive';

    if (isFinalArrive) {
      indexed.push({
        step,
        alongDistMeters: totalDistMeters,
      });
      cursorDist = totalDistMeters;
      continue;
    }

    // Skip initial depart and intermediate multi-leg waypoint arrive/depart splits
    if (
      sIdx < steps.length - 1 &&
      (step.maneuverType === 'arrive' || step.maneuverType === 'depart')
    ) {
      continue;
    }

    const minSearchDist = Math.max(0, cursorDist - 20);
    // Guard against matching Start===End early in a closed loop before 50% of route
    const maxSearchDist =
      cursorDist < 0.5 * totalDistMeters && sIdx < steps.length - 2
        ? 0.85 * totalDistMeters
        : totalDistMeters;

    const anchorExpected = Math.max(cursorDist, expectedDist);
    const primaryMin = Math.max(minSearchDist, anchorExpected - 450);
    const primaryMax = Math.min(maxSearchDist, Math.max(primaryMin + 200, anchorExpected + 450));

    let match = findBestSegmentMatch(
      index,
      step.coordinate,
      primaryMin,
      primaryMax,
      maxSearchDist,
      false
    );

    if (!match || match.distToRouteMeters > 100) {
      const fallbackMatch = findBestSegmentMatch(
        index,
        step.coordinate,
        minSearchDist,
        maxSearchDist,
        maxSearchDist,
        false
      );
      if (fallbackMatch && (!match || fallbackMatch.distToRouteMeters < match.distToRouteMeters)) {
        match = fallbackMatch;
      }
    }

    const matchedAlong = match
      ? clamp(Math.max(cursorDist, match.segMatchedDistMeters), 0, totalDistMeters)
      : cursorDist;

    indexed.push({
      step,
      alongDistMeters: matchedAlong,
    });
    cursorDist = matchedAlong;
  }

  return indexed;
}

/**
 * Derives turn cues locally from route geometry (~25m arc-length sampling, turns >= 38 deg)
 * for reversed routes or saved routes lacking OSRM maneuver steps.
 */
export function deriveTurnCuesFromGeometry(
  coordinates: readonly LatLng[]
): RouteStep[] {
  if (!Array.isArray(coordinates) || coordinates.length < 3) {
    return [];
  }

  const refLat = coordinates[0].latitude;
  const refLon = coordinates[0].longitude;
  const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos(degToRad(refLat));

  const sampled: { coord: LatLng; x: number; y: number; cumDistM: number }[] = [];
  let cumDistM = 0;
  let lastSampledDistM = 0;

  for (let i = 0; i < coordinates.length; i++) {
    const coord = coordinates[i];
    const x = (coord.longitude - refLon) * metersPerDegLon;
    const y = (coord.latitude - refLat) * METERS_PER_DEG_LAT;

    if (i > 0) {
      const prev = coordinates[i - 1];
      const px = (prev.longitude - refLon) * metersPerDegLon;
      const py = (prev.latitude - refLat) * METERS_PER_DEG_LAT;
      cumDistM += Math.hypot(x - px, y - py);
    }

    if (i === 0 || i === coordinates.length - 1 || cumDistM - lastSampledDistM >= 25) {
      sampled.push({ coord, x, y, cumDistM });
      lastSampledDistM = cumDistM;
    }
  }

  if (sampled.length < 3) {
    return [];
  }

  const cues: RouteStep[] = [];
  let lastCueDistM = -Infinity;

  for (let k = 1; k < sampled.length - 1; k++) {
    const prev = sampled[k - 1];
    const curr = sampled[k];
    const next = sampled[k + 1];

    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;

    if (Math.hypot(dx1, dy1) < 8 || Math.hypot(dx2, dy2) < 8) {
      continue;
    }

    const angle1 = Math.atan2(dx1, dy1);
    const angle2 = Math.atan2(dx2, dy2);
    let diffDeg = ((angle2 - angle1) * 180) / Math.PI;
    while (diffDeg > 180) diffDeg -= 360;
    while (diffDeg <= -180) diffDeg += 360;

    const absDeg = Math.abs(diffDeg);
    if (absDeg < 38 || curr.cumDistM - lastCueDistM < 35) {
      continue;
    }

    let modifier: string;
    if (absDeg >= 145) {
      modifier = 'uturn';
    } else if (diffDeg > 0) {
      modifier = absDeg >= 75 ? 'right' : 'slight right';
    } else {
      modifier = absDeg >= 75 ? 'left' : 'slight left';
    }

    const prevDistM = cues.length === 0 ? 0 : lastCueDistM;
    cues.push({
      maneuverType: 'turn',
      modifier,
      streetName: '',
      distanceMeters: Math.max(0, Math.round(curr.cumDistM - prevDistM)),
      coordinate: curr.coord,
    });
    lastCueDistM = curr.cumDistM;
  }

  return cues;
}

/**
 * Returns the next upcoming route cue ahead of `matchedDistMeters - 12` (allowing a 12m
 * grace window while completing a turn before advancing to the subsequent maneuver).
 */
export function getNextRouteCue(
  indexedSteps: readonly IndexedRouteStep[],
  matchedDistMeters: number
): NextRouteCue | null {
  if (!Array.isArray(indexedSteps) || indexedSteps.length === 0) {
    return null;
  }
  const safeDist = Number.isFinite(matchedDistMeters) ? matchedDistMeters : 0;
  for (const item of indexedSteps) {
    if (item.alongDistMeters >= safeDist - 12) {
      return {
        step: item.step,
        distanceToTurnMeters: Math.max(0, Math.round(item.alongDistMeters - safeDist)),
      };
    }
  }
  return null;
}
