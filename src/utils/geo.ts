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
  const safeShrink = clamp(shrinkFactor, 0.2, 1.05);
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

function computeLoopPerimeterKm(start: LatLng, waypoints: LatLng[]): number {
  if (waypoints.length === 0) return 0;
  let total = getDistanceKm(start, waypoints[0]);
  for (let i = 0; i < waypoints.length - 1; i++) {
    total += getDistanceKm(waypoints[i], waypoints[i + 1]);
  }
  total += getDistanceKm(waypoints[waypoints.length - 1], start);
  return total;
}

function computePathLengthKm(start: LatLng, waypoints: LatLng[]): number {
  if (waypoints.length === 0) return 0;
  let total = getDistanceKm(start, waypoints[0]);
  for (let i = 0; i < waypoints.length - 1; i++) {
    total += getDistanceKm(waypoints[i], waypoints[i + 1]);
  }
  return total;
}

/**
 * Generates non-crossing riverside + green loop waypoints from a discovered waterfront
 * corridor within a strict straight-line perimeter budget (`<= 0.72 * distanceKm * shrinkFactor`).
 * Returns `{ waypoints: [], usedRiverside: false }` when the river is too far for
 * `distanceKm` (Scenario C) or when no spine points are available.
 */
export function generateRiversideWaypoints(
  start: LatLng,
  distanceKm: number,
  corridor: RiversideCorridorInput,
  variantOffset: number = 0,
  shrinkFactor: number = 1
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
  if (distToAnchorKm * 2.35 > Math.max(distanceKm, 1.5)) {
    return { waypoints: [], usedRiverside: false };
  }

  const safeShrink = clamp(Number.isFinite(shrinkFactor) ? shrinkFactor : 1, 0.4, 1.45);
  const budgetPerimeterKm = distanceKm * 0.68 * safeShrink;
  const maxPerimeterKm = distanceKm * 0.72 * safeShrink;
  const rawSpineSpanKm = (budgetPerimeterKm - 2 * distToAnchorKm) * 0.6;
  const extraBudgetKm = maxPerimeterKm - 2 * distToAnchorKm;
  if (rawSpineSpanKm < 0.16 && extraBudgetKm < 0.28) {
    return { waypoints: [], usedRiverside: false };
  }
  const spineSpanKm = Math.max(0.16, rawSpineSpanKm);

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

  const measureBranchKm = (indices: number[]): number => {
    let acc = 0;
    for (let i = 1; i < indices.length; i++) {
      acc += getDistanceKm(spine[indices[i - 1]], spine[indices[i]]);
    }
    return acc;
  };

  const forwardIndices: number[] = [];
  for (let i = anchorIdx; i < spine.length; i++) forwardIndices.push(i);
  const backwardIndices: number[] = [];
  for (let i = anchorIdx; i >= 0; i--) backwardIndices.push(i);

  const forwardLen = measureBranchKm(forwardIndices);
  const backwardLen = measureBranchKm(backwardIndices);

  let goForward = variantOffset % 2 === 0;
  if (goForward && forwardLen < spineSpanKm * 0.45 && backwardLen > forwardLen) {
    goForward = false;
  } else if (!goForward && backwardLen < spineSpanKm * 0.45 && forwardLen > backwardLen) {
    goForward = true;
  }

  const primaryIndices = goForward ? forwardIndices : backwardIndices;
  const secondaryIndices = goForward ? backwardIndices : forwardIndices;
  const branchOrder: LatLng[][] = [primaryIndices.map((idx) => spine[idx])];
  if (secondaryIndices.length >= 2) {
    branchOrder.push(secondaryIndices.map((idx) => spine[idx]));
  }

  // Helper to select 1 (or 2 when riverside spine ends early on a long walk)
  // non-crossing inland return point(s) on the return side of start -> spineEnd
  const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos(degToRad(start.latitude));
  const toXY = (pt: LatLng) => ({
    x: (pt.longitude - start.longitude) * metersPerDegLon,
    y: (pt.latitude - start.latitude) * METERS_PER_DEG_LAT,
  });

  const selectInlandReturn = (
    anchorPt: LatLng,
    spineEnd: LatLng,
    waterfrontWps: LatLng[],
    budgetKm: number
  ): LatLng[] => {
    const endXY = toXY(spineEnd);
    const anchorXY = toXY(anchorPt);
    const chordLenSq = endXY.x * endXY.x + endXY.y * endXY.y;
    if (chordLenSq < 100 * 100) return [];

    const chordLenM = Math.sqrt(chordLenSq);
    const chordLenKm = chordLenM / 1000;
    const anchorCross = endXY.x * anchorXY.y - endXY.y * anchorXY.x;
    const waterfrontPathKm = computePathLengthKm(start, waterfrontWps);
    const desiredPerimKm = Math.min(budgetKm, budgetPerimeterKm);
    const desiredReturnKm = Math.max(chordLenKm, desiredPerimKm - waterfrontPathKm);

    const inlandPool = Array.isArray(corridor.inlandReturnPoints)
      ? corridor.inlandReturnPoints
      : [];

    const validCandidates: { pt: LatLng; score: number }[] = [];
    for (const cand of inlandPool) {
      if (
        getDistanceKm(start, cand) < 0.16 ||
        getDistanceKm(spineEnd, cand) < 0.16 ||
        getDistanceKm(anchorPt, cand) < 0.16
      ) {
        continue;
      }

      const cXY = toXY(cand);
      const u = (cXY.x * endXY.x + cXY.y * endXY.y) / chordLenSq;
      // Must lie strictly along the return side between start and spineEnd (not behind anchor)
      if (u <= 0.15 || u >= 0.88) continue;

      const candCross = endXY.x * cXY.y - endXY.y * cXY.x;
      const latOffsetM = Math.abs(candCross) / chordLenM;
      if (latOffsetM < Math.max(130, chordLenM * 0.15)) continue;

      // When start is inland (|anchorCross| significant), require return point on opposite side of start->spineEnd chord
      if (Math.abs(anchorCross) / chordLenM > 80 && candCross * anchorCross > 0) {
        continue;
      }

      const totalWithCand = computeLoopPerimeterKm(start, [...waterfrontWps, cand]);
      if (totalWithCand > budgetKm) {
        continue;
      }

      const candReturnKm = getDistanceKm(spineEnd, cand) + getDistanceKm(cand, start);
      const returnMatchPenalty =
        desiredReturnKm > chordLenKm * 1.15
          ? Math.abs(candReturnKm - desiredReturnKm) / Math.max(0.5, desiredReturnKm)
          : 0;
      const midDistPenalty = Math.abs(u - 0.52) + returnMatchPenalty * 1.5;
      validCandidates.push({ pt: cand, score: midDistPenalty });
    }

    if (validCandidates.length > 0) {
      validCandidates.sort((a, b) => a.score - b.score);
      const pickIdx = Math.abs(variantOffset) % Math.min(validCandidates.length, 2);
      const bestReal = validCandidates[pickIdx].pt;
      const realPerim = computeLoopPerimeterKm(start, [...waterfrontWps, bestReal]);
      // Accept real OSM inland point unless it covers < 75% of budget on a short-spine long walk
      if (realPerim >= desiredPerimKm * 0.75 || waterfrontWps.length >= 3) {
        return [bestReal];
      }
    }

    // Geometric perpendicular fallback sized to match remaining loop budget
    const chordBearing = calculateBearing(start, spineEnd);
    const midChord = destinationPoint(start, chordLenKm * 0.5, chordBearing);
    let sideSign: 1 | -1 = variantOffset % 2 === 0 ? 1 : -1;
    if (Math.abs(anchorCross) / chordLenM > 60) {
      sideSign = anchorCross > 0 ? 1 : -1;
    } else if (inlandPool.length > 0) {
      const refXY = toXY(inlandPool[0]);
      const refCross = endXY.x * refXY.y - endXY.y * refXY.x;
      if (Math.abs(refCross) > 1e-3) {
        sideSign = refCross > 0 ? -1 : 1;
      }
    }

    const perpBearing = (chordBearing + sideSign * 90 + 360) % 360;
    const halfReturnKm = desiredReturnKm / 2;
    const halfChordKm = chordLenKm / 2;
    const exactPerpKm = Math.sqrt(
      Math.max(0, halfReturnKm * halfReturnKm - halfChordKm * halfChordKm)
    );
    const targetPerpKm = clamp(
      exactPerpKm,
      0.14,
      Math.min(distanceKm * 0.35, 3.0)
    );

    const geoPt = destinationPoint(midChord, targetPerpKm, perpBearing);
    const singleGeoPerim = computeLoopPerimeterKm(start, [...waterfrontWps, geoPt]);

    // If spine was shorter than target (long route) and we have room for 2 return points (<= 4 total),
    // try a 2-point wide inland return arc to avoid under-shooting target distance.
    if (
      waterfrontWps.length <= 2 &&
      singleGeoPerim < desiredPerimKm * 0.85 &&
      desiredReturnKm > chordLenKm + 0.8
    ) {
      const legBaseKm = chordLenKm / 3;
      const sideLegKm = Math.max(legBaseKm, (desiredReturnKm - legBaseKm) / 2);
      const arcPerpKm = clamp(
        Math.sqrt(Math.max(0, sideLegKm * sideLegKm - legBaseKm * legBaseKm)),
        0.2,
        Math.min(distanceKm * 0.32, 2.8)
      );
      const pNear = destinationPoint(start, legBaseKm, chordBearing);
      const pFar = destinationPoint(start, legBaseKm * 2, chordBearing);
      const retFar = destinationPoint(pFar, arcPerpKm, perpBearing);
      const retNear = destinationPoint(pNear, arcPerpKm, perpBearing);
      if (computeLoopPerimeterKm(start, [...waterfrontWps, retFar, retNear]) <= budgetKm) {
        return [retFar, retNear];
      }
    }

    if (singleGeoPerim <= budgetKm) {
      return [geoPt];
    }

    // Scale perpendicular offset down linearly to fit strictly inside budgetKm
    const scaledPerpKm = Math.max(0.14, targetPerpKm * 0.65);
    const scaledGeoPt = destinationPoint(midChord, scaledPerpKm, perpBearing);
    if (computeLoopPerimeterKm(start, [...waterfrontWps, scaledGeoPt]) <= budgetKm) {
      return [scaledGeoPt];
    }

    const tightGeoPt = destinationPoint(midChord, 0.14, perpBearing);
    return computeLoopPerimeterKm(start, [...waterfrontWps, tightGeoPt]) <= budgetKm
      ? [tightGeoPt]
      : [];
  };

  const tryBranch = (branch: LatLng[]): LatLng[] | null => {
    if (branch.length === 0) return null;

    const branchCumKm: number[] = [0];
    for (let i = 1; i < branch.length; i++) {
      branchCumKm.push(branchCumKm[i - 1] + getDistanceKm(branch[i - 1], branch[i]));
    }

    const anchorRefPt = distToAnchorKm > 0.3 ? corridor.anchor : branch[0];

    const pickPointAtSpan = (
      targetSpanKm: number
    ): { spineMid: LatLng | null; spineEnd: LatLng } => {
      const maxAllowedSpanKm = Math.max(targetSpanKm * 1.6, 0.35);
      let endIdx = -1;
      let bestEndDiff = Infinity;

      for (let i = 1; i < branch.length; i++) {
        if (getDistanceKm(anchorRefPt, branch[i]) < 0.16) continue;
        if (
          distToAnchorKm > 0.3 &&
          computeLoopPerimeterKm(start, [anchorRefPt, branch[i]]) > maxPerimeterKm
        ) {
          continue;
        }
        const diff = Math.abs(branchCumKm[i] - targetSpanKm);
        if (branchCumKm[i] <= maxAllowedSpanKm && diff <= bestEndDiff) {
          bestEndDiff = diff;
          endIdx = i;
        }
      }

      if (endIdx === -1) {
        for (let i = 1; i < branch.length; i++) {
          if (getDistanceKm(anchorRefPt, branch[i]) < 0.16) continue;
          if (
            distToAnchorKm <= 0.3 ||
            computeLoopPerimeterKm(start, [anchorRefPt, branch[i]]) <= maxPerimeterKm
          ) {
            endIdx = i;
            break;
          }
        }
      }

      if (endIdx === -1) {
        for (let i = 1; i < branch.length; i++) {
          if (getDistanceKm(anchorRefPt, branch[i]) >= 0.16) {
            endIdx = i;
            break;
          }
        }
      }

      if (endIdx === -1) {
        endIdx = branch.length - 1;
      }

      const spineEnd = branch[endIdx];
      let spineMid: LatLng | null = null;
      if (targetSpanKm >= 0.85 && endIdx >= 2) {
        const halfSpan = branchCumKm[endIdx] / 2;
        let bestMidIdx = 1;
        let bestDiff = Infinity;
        for (let i = 1; i < endIdx; i++) {
          const diff = Math.abs(branchCumKm[i] - halfSpan);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestMidIdx = i;
          }
        }
        if (
          getDistanceKm(anchorRefPt, branch[bestMidIdx]) >= 0.18 &&
          getDistanceKm(branch[bestMidIdx], spineEnd) >= 0.18
        ) {
          spineMid = branch[bestMidIdx];
        }
      }
      return { spineMid, spineEnd };
    };

    const spanCandidates =
      distToAnchorKm <= 0.3
        ? [
            Math.min(spineSpanKm, Math.max(0.25, distanceKm * 0.24)),
            spineSpanKm * 0.65,
            spineSpanKm * 0.45,
            Math.max(0.22, distanceKm * 0.18),
          ]
        : [spineSpanKm, spineSpanKm * 0.72, spineSpanKm * 0.5, 0.28];

    for (const rawSpan of spanCandidates) {
      const candidateSpan = Math.max(0.22, rawSpan);
      const { spineMid, spineEnd } = pickPointAtSpan(candidateSpan);
      const waterfrontWps: LatLng[] = [];

      if (distToAnchorKm > 0.3 && getDistanceKm(start, corridor.anchor) >= 0.12) {
        waterfrontWps.push(corridor.anchor);
      }
      if (
        spineMid &&
        (!waterfrontWps.length ||
          getDistanceKm(waterfrontWps[waterfrontWps.length - 1], spineMid) >= 0.14)
      ) {
        waterfrontWps.push(spineMid);
      }
      if (
        !waterfrontWps.length ||
        getDistanceKm(waterfrontWps[waterfrontWps.length - 1], spineEnd) >= 0.14
      ) {
        waterfrontWps.push(spineEnd);
      }

      const returnPts = selectInlandReturn(anchorRefPt, spineEnd, waterfrontWps, maxPerimeterKm);
      if (returnPts.length > 0) {
        const withReturn = [...waterfrontWps, ...returnPts];
        if (computeLoopPerimeterKm(start, withReturn) <= maxPerimeterKm) {
          return withReturn;
        }
      }

      if (spineMid) {
        const noMidWaterfront = waterfrontWps.filter((wp) => wp !== spineMid);
        const noMidReturns = selectInlandReturn(
          anchorRefPt,
          spineEnd,
          noMidWaterfront,
          maxPerimeterKm
        );
        if (noMidReturns.length > 0) {
          const trimmed = [...noMidWaterfront, ...noMidReturns];
          if (computeLoopPerimeterKm(start, trimmed) <= maxPerimeterKm) {
            return trimmed;
          }
        }
      }

      if (distToAnchorKm > 0.3) {
        if (
          waterfrontWps.length >= 2 &&
          computeLoopPerimeterKm(start, waterfrontWps) <= maxPerimeterKm
        ) {
          return waterfrontWps;
        }
        if (spineMid) {
          const twoPtWaterfront = waterfrontWps.filter((wp) => wp !== spineMid);
          if (
            twoPtWaterfront.length >= 2 &&
            computeLoopPerimeterKm(start, twoPtWaterfront) <= maxPerimeterKm
          ) {
            return twoPtWaterfront;
          }
        }
      }
    }

    if (distToAnchorKm <= 0.3 && branch.length >= 2) {
      const desiredSpineKm = clamp(distanceKm * 0.24, 0.22, maxPerimeterKm * 0.4);
      const { spineEnd } = pickPointAtSpan(desiredSpineKm);
      if (getDistanceKm(start, spineEnd) >= 0.14) {
        const returnPts = selectInlandReturn(branch[0], spineEnd, [spineEnd], maxPerimeterKm);
        if (returnPts.length > 0) {
          return [spineEnd, ...returnPts];
        }
        const chordBearing = calculateBearing(start, spineEnd);
        const chordDistKm = getDistanceKm(start, spineEnd);
        const midChord = destinationPoint(start, chordDistKm * 0.5, chordBearing);
        const sideSign: 1 | -1 = variantOffset % 2 === 0 ? 1 : -1;
        const perpKm = clamp(distanceKm * 0.14, 0.14, 0.35);
        const fallbackRet = destinationPoint(
          midChord,
          perpKm,
          (chordBearing + sideSign * 90 + 360) % 360
        );
        if (computeLoopPerimeterKm(start, [spineEnd, fallbackRet]) <= maxPerimeterKm * 1.05) {
          return [spineEnd, fallbackRet];
        }
      }
    }

    return null;
  };

  for (const candidateBranch of branchOrder) {
    const waypoints = tryBranch(candidateBranch);
    if (waypoints && waypoints.length > 0) {
      return { waypoints, usedRiverside: true };
    }
  }

  return { waypoints: [], usedRiverside: false };
}
