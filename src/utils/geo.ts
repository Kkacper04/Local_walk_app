/**
 * geo.ts — Geographic & trigonometric utilities for walking loop generation.
 *
 * Strategy:
 * Given a start point, a desired loop distance D, and a bearing (direction),
 * we construct a symmetric 4-leg diamond loop (Start -> P1 -> PMid -> P2 -> Start).
 *
 * NOTE: Road routing will deviate from straight-line distances, so the actual
 * walked distance will typically be longer than the straight-line perimeter.
 * We compensate by using a shrink factor.
 */

/** Mean radius of the Earth in kilometers */
const EARTH_RADIUS_KM = 6371;
const METERS_PER_DEG_LAT = 111320;

/** Degrees ↔ Radians conversion */
export const degToRad = (deg: number): number => (deg * Math.PI) / 180;
export const radToDeg = (rad: number): number => (rad * 180) / Math.PI;

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

export interface LatLng {
  latitude: number;
  longitude: number;
}

/**
 * Calculates a destination point given a start point, distance (km), and bearing (degrees).
 * Uses the Haversine "destination" formula with clamped trig inputs to prevent NaN.
 *
 * @param start   - Starting coordinates {latitude, longitude}
 * @param distKm  - Distance in kilometers
 * @param bearing - Bearing in degrees (0 = North, 90 = East, etc.)
 * @returns Destination coordinates {latitude, longitude}
 */
export function destinationPoint(
  start: LatLng,
  distKm: number,
  bearing: number
): LatLng {
  const φ1 = degToRad(start.latitude);
  const λ1 = degToRad(start.longitude);
  const θ = degToRad(bearing);
  const δ = distKm / EARTH_RADIUS_KM;

  const sinφ1 = Math.sin(φ1);
  const cosφ1 = Math.cos(φ1);
  const sinδ = Math.sin(δ);
  const cosδ = Math.cos(δ);

  const sinφ2 = clamp(sinφ1 * cosδ + cosφ1 * sinδ * Math.cos(θ), -1, 1);
  const φ2 = Math.asin(sinφ2);
  const λ2 =
    λ1 +
    Math.atan2(
      Math.sin(θ) * sinδ * cosφ1,
      cosδ - sinφ1 * Math.sin(φ2)
    );

  return {
    latitude: radToDeg(φ2),
    longitude: radToDeg(λ2),
  };
}

/**
 * Generates intermediate waypoints forming a 4-leg diamond loop with the start point.
 *
 * Each side of the diamond has length `sideKm = (distanceKm / 4) * shrinkFactor`.
 * On short routes (sideKm < 0.45 km, i.e. < ~3.2 km), `dense` midpoints are omitted
 * so consecutive waypoints remain well-separated and do not collapse onto the same
 * street intersection when snapped.
 *
 * @param start        - Starting point coordinates
 * @param distanceKm   - Desired total walking distance in km
 * @param directionDeg - Primary direction in degrees (0=N, 90=E, 180=S, 270=W)
 * @param spreadAngle  - Angle offset for the left/right control waypoints (clamped to [15, 75])
 * @param dense        - Whether to insert leg midpoints when leg lengths are large enough
 * @param shrinkFactor - Straight-line-to-routed-distance compensation factor (default 0.56)
 * @returns Array of 3 waypoints [P1, PMid, P2] or 7 waypoints when dense is active
 */
export function generateLoopWaypoints(
  start: LatLng,
  distanceKm: number,
  directionDeg: number,
  spreadAngle: number = 45,
  dense: boolean = false,
  shrinkFactor: number = 0.56
): LatLng[] {
  const safeDistanceKm = Math.max(0.4, distanceKm);
  const safeSpreadAngle = clamp(spreadAngle, 15, 75);
  const safeShrink = clamp(shrinkFactor, 0.25, 0.9);
  const sideKm = Math.max(0.08, (safeDistanceKm / 4) * safeShrink);

  const bearingP1 = (directionDeg - safeSpreadAngle + 360) % 360;
  const P1 = destinationPoint(start, sideKm, bearingP1);

  const bearingP2 = (directionDeg + safeSpreadAngle + 360) % 360;
  const P2 = destinationPoint(start, sideKm, bearingP2);

  const spreadRad = degToRad(safeSpreadAngle);
  const midDistKm = 2 * sideKm * Math.cos(spreadRad);
  const PMid = destinationPoint(start, midDistKm, directionDeg);

  // Avoid dense midpoints on short routes so waypoints stay well-separated (>= ~225m per sub-leg)
  if (!dense || sideKm < 0.45) {
    return [P1, PMid, P2];
  }

  const getMid = (a: LatLng, b: LatLng) => {
    const dist = getDistanceKm(a, b);
    const bear = calculateBearing(a, b);
    return destinationPoint(a, dist / 2, bear);
  };

  const M1 = getMid(start, P1);
  const M2 = getMid(P1, PMid);
  const M3 = getMid(PMid, P2);
  const M4 = getMid(P2, start);

  return [M1, P1, M2, PMid, M3, P2, M4];
}

/**
 * Generates a random direction (0-360 degrees).
 */
export function randomDirection(): number {
  return Math.floor(Math.random() * 360);
}

/**
 * Formats a distance in km to a human-readable string.
 */
export function formatDistance(km: number): string {
  if (km < 1) {
    return `${Math.round(km * 1000)} m`;
  }
  return `${km.toFixed(1)} km`;
}

/**
 * Calculates the Haversine distance in kilometers between two geographic points.
 * Clamps intermediate values to [0, 1] to avoid floating-point NaN.
 */
export function getDistanceKm(p1: LatLng, p2: LatLng): number {
  const R = EARTH_RADIUS_KM;
  const dLat = degToRad(p2.latitude - p1.latitude);
  const dLon = degToRad(p2.longitude - p1.longitude);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const a = clamp(
    sinDLat * sinDLat +
      Math.cos(degToRad(p1.latitude)) *
        Math.cos(degToRad(p2.latitude)) *
        sinDLon *
        sinDLon,
    0,
    1
  );
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Calculates the bearing in degrees (0-360) from point p1 to point p2.
 */
export function calculateBearing(p1: LatLng, p2: LatLng): number {
  const φ1 = degToRad(p1.latitude);
  const λ1 = degToRad(p1.longitude);
  const φ2 = degToRad(p2.latitude);
  const λ2 = degToRad(p2.longitude);

  const y = Math.sin(λ2 - λ1) * Math.cos(φ2);
  const x =
    Math.cos(φ1) * Math.sin(φ2) -
    Math.sin(φ1) * Math.cos(φ2) * Math.cos(λ2 - λ1);

  return (radToDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Estimates the fraction [0, 1] of a loop route that overlaps or doubles back on itself
 * (including hairpin U-turns and out-and-back spurs).
 *
 * Downsamples by arc-length (~25m spacing, capped at <= 250 points) and compares
 * sampled points against non-adjacent route segments in local planar meters.
 */
export function detectOverlapPercentage(
  coordinates: LatLng[],
  overlapThresholdMeters: number = 35
): number {
  if (coordinates.length < 4) return 0;

  const refLat = coordinates[0].latitude;
  const refLon = coordinates[0].longitude;
  const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos(degToRad(refLat));

  // Project raw points to local meters and compute cumulative arc-length
  const rawCount = coordinates.length;
  const rawX = new Float64Array(rawCount);
  const rawY = new Float64Array(rawCount);
  const rawCumDist = new Float64Array(rawCount);

  for (let i = 0; i < rawCount; i++) {
    rawX[i] = (coordinates[i].longitude - refLon) * metersPerDegLon;
    rawY[i] = (coordinates[i].latitude - refLat) * METERS_PER_DEG_LAT;
    if (i > 0) {
      const dx = rawX[i] - rawX[i - 1];
      const dy = rawY[i] - rawY[i - 1];
      rawCumDist[i] = rawCumDist[i - 1] + Math.hypot(dx, dy);
    }
  }

  const totalLengthMeters = rawCumDist[rawCount - 1];
  if (totalLengthMeters < 150) return 0;

  // Downsample to <= 250 points, spacing at least ~25m apart
  const MAX_SAMPLES = 250;
  const stepMeters = Math.max(25, totalLengthMeters / (MAX_SAMPLES - 2));

  const sampleIndices: number[] = [0];
  let lastKeptDist = 0;
  for (let i = 1; i < rawCount - 1; i++) {
    if (rawCumDist[i] - lastKeptDist >= stepMeters && sampleIndices.length < MAX_SAMPLES - 1) {
      sampleIndices.push(i);
      lastKeptDist = rawCumDist[i];
    }
  }
  sampleIndices.push(rawCount - 1);

  const M = sampleIndices.length;
  if (M < 4) return 0;

  const sx = new Float64Array(M);
  const sy = new Float64Array(M);
  const sCumDist = new Float64Array(M);
  for (let k = 0; k < M; k++) {
    const idx = sampleIndices[k];
    sx[k] = rawX[idx];
    sy[k] = rawY[idx];
    sCumDist[k] = rawCumDist[idx];
  }

  // Exclude immediate start/end loop closure (~60m or 4% of short loops)
  const boundaryMeters = Math.min(60, totalLengthMeters * 0.04);
  // Exclude local neighbors along the path (~75m arc-length) so normal bends aren't flagged,
  // while hairpin U-turns and spurs >= ~75m are accurately caught regardless of total route length.
  const minArcGapMeters = Math.max(75, stepMeters * 1.8);
  const thresholdSq = overlapThresholdMeters * overlapThresholdMeters;

  let overlappingPoints = 0;
  let totalCompared = 0;

  for (let i = 1; i < M - 1; i++) {
    const distFromStart = sCumDist[i];
    const distToEnd = totalLengthMeters - distFromStart;
    if (distFromStart <= boundaryMeters || distToEnd <= boundaryMeters) {
      continue;
    }

    const px = sx[i];
    const py = sy[i];
    let isOverlapping = false;

    for (let j = 0; j < M - 1; j++) {
      if (j === i - 1 || j === i) continue;
      // Skip segments whose arc-length interval lies within minArcGapMeters of point i
      if (
        distFromStart >= sCumDist[j] - minArcGapMeters &&
        distFromStart <= sCumDist[j + 1] + minArcGapMeters
      ) {
        continue;
      }

      const ax = sx[j];
      const ay = sy[j];
      const dx = sx[j + 1] - ax;
      const dy = sy[j + 1] - ay;
      const lenSq = dx * dx + dy * dy;

      let t = lenSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;

      const cx = ax + t * dx - px;
      const cy = ay + t * dy - py;
      if (cx * cx + cy * cy < thresholdSq) {
        isOverlapping = true;
        break;
      }
    }

    totalCompared++;
    if (isOverlapping) {
      overlappingPoints++;
    }
  }

  return totalCompared > 0 ? overlappingPoints / totalCompared : 0;
}

export interface KmMilestone {
  km: number;
  label: string;
  coordinate: LatLng;
}

/**
 * Computes interpolated kilometer milestone markers along a route polyline.
 * Skips any milestone within 0.15 km (150m) of the route end so it does not
 * collide with the Start/Finish marker.
 */
export function computeKmMilestones(
  coordinates: LatLng[],
  stepKm: number = 1
): KmMilestone[] {
  if (
    !Array.isArray(coordinates) ||
    coordinates.length < 2 ||
    !Number.isFinite(stepKm) ||
    stepKm <= 0
  ) {
    return [];
  }

  const rawMilestones: KmMilestone[] = [];
  let cumDistKm = 0;
  let nextIndex = 1;
  let nextTargetKm = stepKm;

  for (let i = 0; i < coordinates.length - 1; i++) {
    const p1 = coordinates[i];
    const p2 = coordinates[i + 1];
    const segLenKm = getDistanceKm(p1, p2);
    if (segLenKm <= 0) {
      continue;
    }

    const segEndKm = cumDistKm + segLenKm;
    while (nextTargetKm <= segEndKm + 1e-9) {
      const t = clamp((nextTargetKm - cumDistKm) / segLenKm, 0, 1);
      const kmValue = Math.round(nextIndex * stepKm * 1000) / 1000;
      rawMilestones.push({
        km: kmValue,
        label: `${kmValue} km`,
        coordinate: {
          latitude: p1.latitude + (p2.latitude - p1.latitude) * t,
          longitude: p1.longitude + (p2.longitude - p1.longitude) * t,
        },
      });
      nextIndex++;
      nextTargetKm = nextIndex * stepKm;
    }

    cumDistKm = segEndKm;
  }

  const END_EXCLUSION_KM = 0.15;
  return rawMilestones.filter((m) => cumDistKm - m.km >= END_EXCLUSION_KM);
}

/**
 * Returns a reversed copy of route coordinates without mutating the input array.
 */
export function reverseRouteCoordinates(coordinates: LatLng[]): LatLng[] {
  return [...coordinates].reverse();
}

/**
 * Generates 0, 1, or 2 gentle lateral arc waypoints perpendicular to the `from -> to`
 * chord when `targetDistanceKm` exceeds the expected direct street distance (`directKm * 1.25`).
 */
export function generateReturnWalkWaypoints(
  from: LatLng,
  to: LatLng,
  targetDistanceKm: number,
  sideSign: 1 | -1 = 1
): LatLng[] {
  const directKm = getDistanceKm(from, to);
  if (!Number.isFinite(targetDistanceKm) || directKm < 0.05) {
    return [];
  }

  if (targetDistanceKm <= directKm * 1.25) {
    return [];
  }

  const desiredStraightKm = targetDistanceKm / 1.25;
  const chordBearing = calculateBearing(from, to);
  const perpBearing = (chordBearing + sideSign * 90 + 360) % 360;

  if (targetDistanceKm <= directKm * 1.75) {
    const halfChord = directKm / 2;
    const halfTarget = desiredStraightKm / 2;
    const hKm = clamp(
      Math.sqrt(Math.max(0, halfTarget * halfTarget - halfChord * halfChord)),
      0.08,
      desiredStraightKm * 0.45
    );
    const midChord = destinationPoint(from, halfChord, chordBearing);
    return [destinationPoint(midChord, hKm, perpBearing)];
  }

  const thirdChord = directKm / 3;
  const legTarget = Math.max(thirdChord, (desiredStraightKm - thirdChord) / 2);
  const hKm = clamp(
    Math.sqrt(Math.max(0, legTarget * legTarget - thirdChord * thirdChord)),
    0.1,
    desiredStraightKm * 0.4
  );

  const p1Base = destinationPoint(from, thirdChord, chordBearing);
  const p2Base = destinationPoint(from, thirdChord * 2, chordBearing);

  return [
    destinationPoint(p1Base, hKm, perpBearing),
    destinationPoint(p2Base, hKm, perpBearing),
  ];
}

export type RoutePreference = 'standard' | 'green' | 'riverside';

export interface RiversideCorridorInput {
  anchor: LatLng;
  promenadeAxisDeg: number;
  spinePoints: LatLng[];
  inlandReturnPoints: LatLng[];
}

/**
 * Generates riverside + green loop waypoints from a discovered waterfront corridor.
 * Returns `{ waypoints: [], usedRiverside: false }` when the river is too far for
 * `distanceKm` (Scenario C) or when no spine points are available.
 */
export function generateRiversideWaypoints(
  start: LatLng,
  distanceKm: number,
  corridor: RiversideCorridorInput,
  variantOffset: number = 0
): { waypoints: LatLng[]; usedRiverside: boolean } {
  if (
    !Number.isFinite(distanceKm) ||
    distanceKm <= 0 ||
    !corridor ||
    !Array.isArray(corridor.spinePoints) ||
    corridor.spinePoints.length === 0
  ) {
    return { waypoints: [], usedRiverside: false };
  }

  const distToAnchorKm = getDistanceKm(start, corridor.anchor);
  if (distToAnchorKm * 2.3 > Math.max(distanceKm, 1.5)) {
    return { waypoints: [], usedRiverside: false };
  }

  const spine = corridor.spinePoints;
  let anchorIdx = 0;
  let minAnchorDist = Infinity;
  for (let i = 0; i < spine.length; i++) {
    const d = getDistanceKm(corridor.anchor, spine[i]);
    if (d < minAnchorDist) {
      minAnchorDist = d;
      anchorIdx = i;
    }
  }

  const targetWaterfrontKm = clamp(
    (distanceKm - distToAnchorKm * 1.8) * 0.55,
    0.3,
    distanceKm * 0.5
  );

  const forwardLen = (() => {
    let acc = 0;
    for (let i = anchorIdx; i < spine.length - 1; i++) {
      acc += getDistanceKm(spine[i], spine[i + 1]);
    }
    return acc;
  })();

  const backwardLen = (() => {
    let acc = 0;
    for (let i = anchorIdx; i > 0; i--) {
      acc += getDistanceKm(spine[i], spine[i - 1]);
    }
    return acc;
  })();

  let goForward = variantOffset % 2 === 0;
  if (goForward && forwardLen < targetWaterfrontKm * 0.45 && backwardLen > forwardLen) {
    goForward = false;
  } else if (!goForward && backwardLen < targetWaterfrontKm * 0.45 && forwardLen > backwardLen) {
    goForward = true;
  }

  const orderedBranch: LatLng[] = [];
  if (goForward) {
    for (let i = anchorIdx; i < spine.length; i++) {
      orderedBranch.push(spine[i]);
    }
  } else {
    for (let i = anchorIdx; i >= 0; i--) {
      orderedBranch.push(spine[i]);
    }
  }

  const selectedSpine: LatLng[] = [];
  let walkedKm = 0;
  for (let i = 0; i < orderedBranch.length; i++) {
    const pt = orderedBranch[i];
    if (i > 0) {
      walkedKm += getDistanceKm(orderedBranch[i - 1], pt);
    }
    if (walkedKm > targetWaterfrontKm && selectedSpine.length >= 2) {
      break;
    }
    const lastSelected = selectedSpine[selectedSpine.length - 1];
    if (!lastSelected || getDistanceKm(lastSelected, pt) >= 0.14) {
      selectedSpine.push(pt);
    }
    if (selectedSpine.length >= 3 && walkedKm >= targetWaterfrontKm * 0.75) {
      break;
    }
  }

  if (selectedSpine.length === 0) {
    selectedSpine.push(corridor.anchor);
  }

  const waypoints: LatLng[] = [];
  const pushIfSeparated = (pt: LatLng, minKm = 0.12) => {
    if (getDistanceKm(start, pt) < 0.08) return;
    const prev = waypoints[waypoints.length - 1];
    if (!prev || getDistanceKm(prev, pt) >= minKm) {
      waypoints.push(pt);
    }
  };

  if (distToAnchorKm > 0.35) {
    pushIfSeparated(corridor.anchor, 0.1);
  }

  for (const pt of selectedSpine) {
    pushIfSeparated(pt, 0.12);
  }

  const lastWaterfront = waypoints[waypoints.length - 1] ?? corridor.anchor;

  const inlandPool = Array.isArray(corridor.inlandReturnPoints)
    ? corridor.inlandReturnPoints.filter(
        (pt) =>
          getDistanceKm(start, pt) >= 0.15 &&
          getDistanceKm(lastWaterfront, pt) >= 0.15
      )
    : [];

  if (inlandPool.length > 0) {
    const midReturn = {
      latitude: (lastWaterfront.latitude + start.latitude) / 2,
      longitude: (lastWaterfront.longitude + start.longitude) / 2,
    };
    const sortedInland = [...inlandPool].sort(
      (a, b) => getDistanceKm(a, midReturn) - getDistanceKm(b, midReturn)
    );
    const chosenIdx = Math.abs(variantOffset) % Math.min(sortedInland.length, 3);
    const firstInland = sortedInland[chosenIdx];
    pushIfSeparated(firstInland, 0.15);

    if (distanceKm >= 4.5 && sortedInland.length > 1) {
      const secondInland = sortedInland.find(
        (pt) => getDistanceKm(pt, firstInland) >= 0.35
      );
      if (secondInland) {
        pushIfSeparated(secondInland, 0.15);
      }
    }
  } else {
    const chordDist = getDistanceKm(lastWaterfront, start);
    const chordBearing = calculateBearing(lastWaterfront, start);
    const perpSign = variantOffset % 2 === 0 ? 1 : -1;
    const fallbackInland =
      distToAnchorKm > 0.25 && chordDist > 0.25
        ? destinationPoint(lastWaterfront, chordDist * 0.5, chordBearing)
        : destinationPoint(
            lastWaterfront,
            clamp(distanceKm * 0.12, 0.15, 0.6),
            (corridor.promenadeAxisDeg + perpSign * 90 + 360) % 360
          );
    pushIfSeparated(fallbackInland, 0.12);
  }

  if (waypoints.length === 0) {
    waypoints.push(corridor.anchor);
  }

  return { waypoints, usedRiverside: true };
}
