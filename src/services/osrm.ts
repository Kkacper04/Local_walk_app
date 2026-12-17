/**
 * osrm.ts — Free routing via the official OpenStreetMap-hosted FOSSGIS OSRM routing instance.
 *
 * Endpoints: https://routing.openstreetmap.de/routed-foot/route/v1/foot/...
 *            https://routing.openstreetmap.de/routed-bike/route/v1/bicycle/...
 *
 * We send waypoints as: Start → P1 → ... → Start (closing the loop).
 * We request full route geometry in GeoJSON format.
 */

import type { LatLng } from '../utils/geo';

/** Supported OSRM activity profiles */
export type ActivityProfile = 'foot' | 'bicycle';

/** Typed error codes for localized UI handling */
export type RoutingErrorCode =
  | 'NO_INTERNET'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'TIMEOUT'
  | 'NO_ROUTE';

export class RoutingError extends Error {
  public readonly code: RoutingErrorCode;
  public readonly status?: number;

  constructor(code: RoutingErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'RoutingError';
    this.code = code;
    this.status = status;
    Object.setPrototypeOf(this, RoutingError.prototype);
  }
}

/** OSRM API base URLs for FOSSGIS community routing instance (official OSM-hosted) */
const FOOT_ROUTER_BASE = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot';
const BIKE_ROUTER_BASE = 'https://routing.openstreetmap.de/routed-bike/route/v1/bicycle';

const OSRM_FOOT_TIMEOUT_MS = 12000;
const OSRM_BIKE_TIMEOUT_MS = 16000;
const TRANSIENT_RETRY_DELAY_MS = 400;

/** Parsed turn-by-turn maneuver step from OSRM `steps=true` */
export interface RouteStep {
  maneuverType: string;
  modifier?: string;
  streetName: string;
  distanceMeters: number;
  coordinate: LatLng;
}

/** Decoded route from OSRM */
export interface RouteResult {
  /** Array of coordinates for rendering on the map */
  coordinates: LatLng[];
  /** Total distance of the route in kilometers */
  distanceKm: number;
  /** Estimated duration in minutes */
  durationMin: number;
  /** Optional turn-by-turn maneuver steps along the route */
  steps?: RouteStep[];
}

function createAbortError(): Error {
  const err = new Error('Request aborted');
  err.name = 'AbortError';
  return err;
}

function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isTransientRetryableError(error: unknown): boolean {
  if (!(error instanceof RoutingError)) return false;
  if (error.code === 'TIMEOUT') return true;
  return (
    error.code === 'SERVER_ERROR' &&
    (error.status === 502 || error.status === 503 || error.status === 504)
  );
}

function isValidLatLng(pt: LatLng | undefined | null): pt is LatLng {
  return Boolean(
    pt &&
      typeof pt.latitude === 'number' &&
      Number.isFinite(pt.latitude) &&
      pt.latitude >= -90 &&
      pt.latitude <= 90 &&
      typeof pt.longitude === 'number' &&
      Number.isFinite(pt.longitude) &&
      pt.longitude >= -180 &&
      pt.longitude <= 180
  );
}

async function fetchRoutedWaypointsOnce(
  orderedPoints: LatLng[],
  profile: ActivityProfile,
  bearings?: string,
  externalSignal?: AbortSignal
): Promise<{ result?: RouteResult; retryWithoutBearings?: boolean }> {
  if (externalSignal?.aborted) {
    throw createAbortError();
  }

  if (orderedPoints.length < 2 || !orderedPoints.every(isValidLatLng)) {
    throw new RoutingError('NO_ROUTE', 'Invalid route coordinates');
  }

  const coords = orderedPoints
    .map((pt) => `${pt.longitude},${pt.latitude}`)
    .join(';');

  const base = profile === 'foot' ? FOOT_ROUTER_BASE : BIKE_ROUTER_BASE;
  let url = `${base}/${coords}?overview=full&geometries=geojson&steps=true&continue_straight=true`;
  if (bearings) {
    url += `&bearings=${encodeURIComponent(bearings)}`;
  }

  const timeoutMs = profile === 'bicycle' ? OSRM_BIKE_TIMEOUT_MS : OSRM_FOOT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    let response: Response;
    try {
      response = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'WalkLoopApp/1.0',
          'Accept': 'application/json',
        },
      });
    } catch (error: any) {
      if (externalSignal?.aborted) {
        throw createAbortError();
      }
      if (timedOut || error?.name === 'AbortError') {
        throw new RoutingError('TIMEOUT', 'OSRM route request timed out');
      }
      throw new RoutingError(
        'NO_INTERNET',
        error?.message || 'Network request failed'
      );
    }

    if (response.status === 429) {
      throw new RoutingError('RATE_LIMITED', 'OSRM rate limit exceeded', 429);
    }

    if (response.status >= 500) {
      throw new RoutingError(
        'SERVER_ERROR',
        `OSRM server error (${response.status})`,
        response.status
      );
    }

    let data: any = null;
    try {
      data = await response.json();
    } catch {
      if (externalSignal?.aborted) {
        throw createAbortError();
      }
      if (timedOut) {
        throw new RoutingError('TIMEOUT', 'OSRM route request timed out');
      }
      if (!response.ok) {
        throw new RoutingError(
          'SERVER_ERROR',
          `OSRM HTTP ${response.status}`,
          response.status
        );
      }
      throw new RoutingError('SERVER_ERROR', 'Invalid JSON response from OSRM');
    }

    if (data?.code && data.code !== 'Ok') {
      if (bearings) {
        return { retryWithoutBearings: true };
      }
      throw new RoutingError(
        'NO_ROUTE',
        `OSRM routing error: ${data.code}${data.message ? ` (${data.message})` : ''}`,
        response.status
      );
    }

    if (!response.ok) {
      throw new RoutingError(
        'SERVER_ERROR',
        `OSRM HTTP ${response.status}`,
        response.status
      );
    }

    const route = Array.isArray(data?.routes) ? data.routes[0] : undefined;
    const rawCoordinates = route?.geometry?.coordinates;

    if (!route || !Array.isArray(rawCoordinates) || rawCoordinates.length === 0) {
      throw new RoutingError('NO_ROUTE', 'OSRM returned no valid route geometry.');
    }

    const coordinates: LatLng[] = rawCoordinates
      .filter(
        (pt: unknown): pt is [number, number] =>
          Array.isArray(pt) &&
          pt.length >= 2 &&
          Number.isFinite(pt[0]) &&
          Number.isFinite(pt[1])
      )
      .map(([lng, lat]) => ({
        latitude: lat,
        longitude: lng,
      }));

    if (coordinates.length === 0) {
      throw new RoutingError('NO_ROUTE', 'OSRM returned empty route coordinates.');
    }

    const distanceMeters =
      typeof route.distance === 'number' && Number.isFinite(route.distance)
        ? Math.max(0, route.distance)
        : 0;
    const distanceKm = distanceMeters / 1000;

    const speedKmh = profile === 'foot' ? 5 : 16;
    const durationMin = Math.round((distanceKm / speedKmh) * 60);

    const steps: RouteStep[] = [];
    if (Array.isArray(route.legs)) {
      for (const leg of route.legs) {
        if (!Array.isArray(leg?.steps)) continue;
        for (const rawStep of leg.steps) {
          const loc = rawStep?.maneuver?.location;
          if (
            !Array.isArray(loc) ||
            loc.length < 2 ||
            !Number.isFinite(loc[0]) ||
            !Number.isFinite(loc[1])
          ) {
            continue;
          }
          const maneuverType =
            typeof rawStep?.maneuver?.type === 'string' && rawStep.maneuver.type
              ? rawStep.maneuver.type
              : 'turn';
          const modifier =
            typeof rawStep?.maneuver?.modifier === 'string' && rawStep.maneuver.modifier
              ? rawStep.maneuver.modifier
              : undefined;
          const streetName =
            typeof rawStep?.name === 'string' ? rawStep.name.trim() : '';
          const stepDist =
            typeof rawStep?.distance === 'number' && Number.isFinite(rawStep.distance)
              ? Math.max(0, rawStep.distance)
              : 0;
          steps.push({
            maneuverType,
            modifier,
            streetName,
            distanceMeters: stepDist,
            coordinate: { latitude: loc[1], longitude: loc[0] },
          });
        }
      }
    }

    return {
      result: {
        coordinates,
        distanceKm,
        durationMin,
        ...(Array.isArray(route.legs) ? { steps } : {}),
      },
    };
  } catch (error: any) {
    if (externalSignal?.aborted) {
      throw createAbortError();
    }
    if (error instanceof RoutingError) {
      throw error;
    }
    if (timedOut || error?.name === 'AbortError') {
      throw new RoutingError('TIMEOUT', 'OSRM route request timed out');
    }
    throw new RoutingError(
      'SERVER_ERROR',
      error?.message || 'Unexpected OSRM error'
    );
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function fetchRoutedWaypoints(
  orderedPoints: LatLng[],
  profile: ActivityProfile = 'foot',
  bearings?: string,
  signal?: AbortSignal
): Promise<RouteResult> {
  let currentBearings = bearings;
  let bearingsFallbackUsed = false;
  let transientRetriesLeft = 1;

  while (true) {
    try {
      const outcome = await fetchRoutedWaypointsOnce(
        orderedPoints,
        profile,
        currentBearings,
        signal
      );

      if (outcome.retryWithoutBearings && !bearingsFallbackUsed) {
        currentBearings = undefined;
        bearingsFallbackUsed = true;
        continue;
      }

      if (outcome.result) {
        return outcome.result;
      }

      throw new RoutingError('NO_ROUTE', 'OSRM returned no route.');
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      if (transientRetriesLeft > 0 && isTransientRetryableError(error)) {
        transientRetriesLeft--;
        await delayWithSignal(TRANSIENT_RETRY_DELAY_MS, signal);
        continue;
      }
      throw error;
    }
  }
}

/**
 * Fetches a closed loop route from OSRM: Start -> ...waypoints -> Start.
 * Retries without `bearings` only when OSRM explicitly returns a non-Ok code.
 * Performs 1 automatic retry after 400ms on TIMEOUT or HTTP 502/503/504 unless cancelled via `signal`.
 * Throws typed `RoutingError` instances (or `AbortError` when cancelled by caller `signal`).
 */
export async function fetchRoutedLoop(
  start: LatLng,
  waypoints: LatLng[],
  profile: ActivityProfile = 'foot',
  bearings?: string,
  signal?: AbortSignal
): Promise<RouteResult> {
  return fetchRoutedWaypoints([start, ...waypoints, start], profile, bearings, signal);
}

/**
 * Fetches a point-to-point route from OSRM: Start -> ...viaWaypoints -> End.
 * Uses the same timeout, retry, and typed RoutingError semantics as `fetchRoutedLoop`.
 */
export async function fetchRoutedPath(
  start: LatLng,
  end: LatLng,
  viaWaypoints: LatLng[] = [],
  profile: ActivityProfile = 'foot',
  signal?: AbortSignal
): Promise<RouteResult> {
  return fetchRoutedWaypoints(
    [start, ...viaWaypoints, end],
    profile,
    undefined,
    signal
  );
}
