import type { LatLng } from '../utils/geo';

const OPEN_METEO_ELEVATION_URL = 'https://api.open-meteo.com/v1/elevation';
const ELEVATION_TIMEOUT_MS = 6000;
const MAX_SAMPLE_POINTS = 48;
const EARTH_RADIUS_KM = 6371;

export interface ElevationProfile {
  elevations: number[];
  gainMeters: number;
  lossMeters: number;
  minMeters: number;
  maxMeters: number;
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = degToRad(b.latitude - a.latitude);
  const dLon = degToRad(b.longitude - a.longitude);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = Math.max(
    0,
    Math.min(
      1,
      sinLat * sinLat +
        Math.cos(degToRad(a.latitude)) *
          Math.cos(degToRad(b.latitude)) *
          sinLon *
          sinLon
    )
  );
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function sampleRouteByArcLength(
  coordinates: LatLng[],
  maxPoints: number = MAX_SAMPLE_POINTS
): LatLng[] {
  if (coordinates.length <= maxPoints) {
    return coordinates;
  }

  const cumDistKm = new Float64Array(coordinates.length);
  for (let i = 1; i < coordinates.length; i++) {
    cumDistKm[i] = cumDistKm[i - 1] + haversineKm(coordinates[i - 1], coordinates[i]);
  }

  const totalKm = cumDistKm[coordinates.length - 1];
  if (totalKm <= 0) {
    return [coordinates[0], coordinates[coordinates.length - 1]];
  }

  const sampled: LatLng[] = [coordinates[0]];
  let segIdx = 0;

  for (let k = 1; k < maxPoints - 1; k++) {
    const targetKm = (k / (maxPoints - 1)) * totalKm;
    while (segIdx < coordinates.length - 2 && cumDistKm[segIdx + 1] < targetKm) {
      segIdx++;
    }
    const startDist = cumDistKm[segIdx];
    const endDist = cumDistKm[segIdx + 1];
    const segLen = endDist - startDist;
    const t = segLen > 0 ? Math.max(0, Math.min(1, (targetKm - startDist) / segLen)) : 0;

    const p1 = coordinates[segIdx];
    const p2 = coordinates[segIdx + 1];
    sampled.push({
      latitude: p1.latitude + (p2.latitude - p1.latitude) * t,
      longitude: p1.longitude + (p2.longitude - p1.longitude) * t,
    });
  }

  sampled.push(coordinates[coordinates.length - 1]);
  return sampled;
}

/**
 * Computes elevation gain/loss/min/max from raw elevation samples using a hysteresis
 * deadband filter (`deadbandMeters`, default 3m) so minor DEM noise does not inflate
 * climb/descent totals on flat routes.
 */
export function computeElevationStats(
  rawElevations: readonly (number | null | undefined)[],
  deadbandMeters: number = 3
): ElevationProfile | null {
  if (!Array.isArray(rawElevations)) {
    return null;
  }

  const elevations: number[] = [];
  for (const val of rawElevations) {
    if (
      typeof val === 'number' &&
      Number.isFinite(val) &&
      val >= -500 &&
      val <= 9000
    ) {
      elevations.push(val);
    }
  }

  if (elevations.length < 2) {
    return null;
  }

  const safeDeadband = Math.max(0, deadbandMeters);
  let anchor = elevations[0];
  let gainMeters = 0;
  let lossMeters = 0;
  let minMeters = elevations[0];
  let maxMeters = elevations[0];

  for (let i = 1; i < elevations.length; i++) {
    const elev = elevations[i];
    if (elev < minMeters) minMeters = elev;
    if (elev > maxMeters) maxMeters = elev;

    const delta = elev - anchor;
    if (delta >= safeDeadband) {
      gainMeters += delta;
      anchor = elev;
    } else if (delta <= -safeDeadband) {
      lossMeters += -delta;
      anchor = elev;
    }
  }

  return {
    elevations,
    gainMeters,
    lossMeters,
    minMeters,
    maxMeters,
  };
}

/**
 * Reverses an elevation profile when a loop route is reversed.
 */
export function reverseElevationProfile(
  profile: ElevationProfile
): ElevationProfile {
  return {
    elevations: [...profile.elevations].reverse(),
    gainMeters: profile.lossMeters,
    lossMeters: profile.gainMeters,
    minMeters: profile.minMeters,
    maxMeters: profile.maxMeters,
  };
}

/**
 * Fetches an elevation profile for a route polyline from the keyless Open-Meteo Elevation API.
 * Downsamples to <= 48 arc-length-spaced points, uses a 6000ms AbortController timeout,
 * respects caller cancellation via `signal`, and returns `null` on any failure.
 */
export async function fetchElevationProfile(
  coordinates: LatLng[],
  signal?: AbortSignal
): Promise<ElevationProfile | null> {
  if (signal?.aborted || !Array.isArray(coordinates) || coordinates.length < 2) {
    return null;
  }

  const validCoords = coordinates.filter(
    (p) =>
      p &&
      typeof p.latitude === 'number' &&
      Number.isFinite(p.latitude) &&
      p.latitude >= -90 &&
      p.latitude <= 90 &&
      typeof p.longitude === 'number' &&
      Number.isFinite(p.longitude) &&
      p.longitude >= -180 &&
      p.longitude <= 180
  );
  if (validCoords.length < 2) {
    return null;
  }

  const sampled = sampleRouteByArcLength(validCoords, MAX_SAMPLE_POINTS);
  const latitudes = sampled.map((p) => p.latitude.toFixed(5)).join(',');
  const longitudes = sampled.map((p) => p.longitude.toFixed(5)).join(',');
  const url = `${OPEN_METEO_ELEVATION_URL}?latitude=${latitudes}&longitude=${longitudes}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ELEVATION_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'LocalWalkApp/1.0',
      },
    });

    if (!response.ok) {
      return null;
    }

    const data = await response.json();
    if (!Array.isArray(data?.elevation)) {
      return null;
    }

    return computeElevationStats(data.elevation);
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}
