/**
 * geo.ts — Geographic & trigonometric utilities for walking loop generation.
 *
 * Strategy:
 * Given a start point, a desired loop distance D, and a bearing (direction),
 * we construct a roughly equilateral triangle:
 *
 *      Start (A)
 *       / \
 *      /   \
 *    P1 --- P2
 *
 * Each side of the triangle ≈ D / 3.
 * P1 is placed at bearing `θ - 30°` from A, distance = D/3.
 * P2 is placed at bearing `θ + 30°` from A, distance = D/3.
 * The route A → P1 → P2 → A should approximate perimeter ≈ D.
 *
 * NOTE: Road routing will deviate from straight-line distances, so the actual
 * walked distance will typically be 10-30% longer than the triangle perimeter.
 * We compensate by using a shrink factor.
 */

/** Mean radius of the Earth in kilometers */
const EARTH_RADIUS_KM = 6371;

/** Degrees ↔ Radians conversion */
export const degToRad = (deg: number): number => (deg * Math.PI) / 180;
export const radToDeg = (rad: number): number => (rad * 180) / Math.PI;

export interface LatLng {
  latitude: number;
  longitude: number;
}

/**
 * Calculates a destination point given a start point, distance (km), and bearing (degrees).
 * Uses the Haversine "destination" formula:
 *
 *   φ₂ = asin( sin(φ₁)·cos(d/R) + cos(φ₁)·sin(d/R)·cos(θ) )
 *   λ₂ = λ₁ + atan2( sin(θ)·sin(d/R)·cos(φ₁), cos(d/R) − sin(φ₁)·sin(φ₂) )
 *
 * @param start  - Starting coordinates {latitude, longitude}
 * @param distKm - Distance in kilometers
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

  const φ2 = Math.asin(sinφ1 * cosδ + cosφ1 * sinδ * Math.cos(θ));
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
 * Generates three intermediate waypoints (P1, PMid, P2) forming a 4-leg diamond loop
 * with the start point.
 *
 * Strategy:
 * Given a start point, a desired loop distance D, and a bearing (direction),
 * we construct a symmetric diamond (Start -> P1 -> PMid -> P2 -> Start).
 *
 * Each side of the diamond has exactly equal length: sideKm ≈ (D / 4) * SHRINK_FACTOR.
 *
 * P1 is placed at bearing `θ - spreadAngle` from Start, distance = sideKm.
 * P2 is placed at bearing `θ + spreadAngle` from Start, distance = sideKm.
 * PMid is placed directly at bearing `θ` from Start, distance = 2 * sideKm * cos(spreadAngle).
 *
 * This mathematically guarantees that all 4 legs:
 *   Start → P1, P1 → PMid, PMid → P2, P2 → Start
 * have exactly the same straight-line length `sideKm`, keeping the loop beautifully open.
 *
 * @param start        - Starting point coordinates
 * @param distanceKm   - Desired total walking distance in km
 * @param directionDeg - Primary direction in degrees (0=N, 90=E, 180=S, 270=W)
 * @param spreadAngle  - Angle offset for the left/right control waypoints
 * @returns Array of three waypoints [P1, PMid, P2]
 */
export function generateLoopWaypoints(
  start: LatLng,
  distanceKm: number,
  directionDeg: number,
  spreadAngle: number = 45,
  dense: boolean = false
): LatLng[] {
  const SHRINK_FACTOR = 0.56;

  const sideKm = (distanceKm / 4) * SHRINK_FACTOR;

  const bearingP1 = (directionDeg - spreadAngle + 360) % 360;
  const P1 = destinationPoint(start, sideKm, bearingP1);

  const bearingP2 = (directionDeg + spreadAngle + 360) % 360;
  const P2 = destinationPoint(start, sideKm, bearingP2);

  const spreadRad = degToRad(spreadAngle);
  const midDistKm = 2 * sideKm * Math.cos(spreadRad);
  const PMid = destinationPoint(start, midDistKm, directionDeg);

  if (!dense) {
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
 */
export function getDistanceKm(p1: LatLng, p2: LatLng): number {
  const R = EARTH_RADIUS_KM;
  const dLat = degToRad(p2.latitude - p1.latitude);
  const dLon = degToRad(p2.longitude - p1.longitude);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(degToRad(p1.latitude)) *
      Math.cos(degToRad(p2.latitude)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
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
