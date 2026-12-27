/**
 * transitRouting.ts — Multimodal Warsaw destination routing.
 *
 * Supports: 'transit' | 'walking' | 'cycling' | 'driving'.
 * - Walking & cycling reuse existing OSRM routing (src/services/osrm.ts).
 * - Driving uses FOSSGIS OSRM routed-car (https://routing.openstreetmap.de/routed-car).
 * - Transit combines OSRM walking legs + exact Warsaw Metro M1/M2 graph
 *   (with Świętokrzyska transfer) + nearby tram/bus stop legs (when available),
 *   attaches live WTP alerts, and propagates live delay data ONLY when
 *   EXPO_PUBLIC_ZTM_PROXY_URL provides verified live departures.
 */

import {
  computeMetroRide,
  findNearestMetroStation,
  getMetroLine,
  type MetroLineId,
  type MetroRideSegment,
} from '../data/warsawMetro';
import { WARSAW_TRAM_LINES } from '../data/warsawTramNetwork';
import { WARSAW_BUS_LINES } from '../data/warsawBusNetwork';
import { getDistanceKm, type LatLng } from '../utils/geo';
import {
  fetchRoutedPath,
  RoutingError,
  type RouteResult,
  type RouteStep,
} from './osrm';
import {
  fetchLiveVehicles,
  fetchStopDepartures,
  fetchSurfaceRouteGeometry,
  fetchWtpServiceAlerts,
  findNearbyTransitStops,
  findRailItineraries,
  getConfiguredZtmProxyUrl,
  WARSAW_RAIL_CORRIDORS,
  type DepartureStatus,
  type RailItineraryCandidate,
  type TransitAlert,
  type TransitDataSource,
  type TransitStop,
  type TransitVehicleType,
} from './ztmTransit';
import {
  enrichVehiclesWithLocalGtfs,
  hasLocalGtfsDb,
  planLocalGtfsRoutes,
  withLocalGtfsDb,
} from './gtfsLocalRouter';

export type TravelMode = 'transit' | 'walking' | 'cycling' | 'driving';
export type TransitRoutePreference = 'fastest' | 'least_walking' | 'avoid_disruptions';
export type TransferRiskLevel = 'safe' | 'tight' | 'risky';
export type TransitLegMode =
  | 'walk'
  | 'metro'
  | 'tram'
  | 'bus'
  | 'skm'
  | 'wkd'
  | 'bicycle'
  | 'driving';

export interface TransitStep {
  id: string;
  mode: TransitLegMode;
  instruction: string;
  streetName?: string;
  line?: string;
  headsign?: string;
  fromName?: string;
  toName?: string;
  stopsCount?: number;
  distanceMeters: number;
  durationMinutes: number;
  coordinate: LatLng;
}

export interface TransitLeg {
  id: string;
  mode: TransitLegMode;
  line?: string;
  vehicleType?: TransitVehicleType;
  color: string;
  headsign?: string;
  fromName: string;
  toName: string;
  fromCoord: LatLng;
  toCoord: LatLng;
  stops?: number;
  intermediateStops?: { id: string; name: string; coordinate: LatLng }[];
  distanceKm: number;
  durationMinutes: number;
  departureTime?: string;
  arrivalTime?: string;
  etaMinutes?: number;
  delayMinutes: number | null;
  status: DepartureStatus;
  isLive: boolean;
  dataSource: TransitDataSource;
  coordinates: LatLng[];
  alerts: TransitAlert[];
}

export interface PlannedRoute {
  id: string;
  mode: TravelMode;
  label: 'fastest' | 'fewest_transfers' | 'walk_only' | 'direct' | 'alternative';
  hasTransitLeg: boolean;
  hasLiveSchedule: boolean;
  badges: string[];
  totalDurationMinutes: number;
  totalDistanceKm: number;
  departureTime: string;
  arrivalTime: string;
  nextDepartureInMinutes: number | null;
  transfers: number;
  walkingMinutes: number;
  delayMinutes: number | null;
  status: DepartureStatus;
  isLive: boolean;
  dataSource: TransitDataSource;
  legs: TransitLeg[];
  steps: TransitStep[];
  alerts: TransitAlert[];
  warnings: string[];
  fallbackGeometry?: boolean;
  avoidsDisruptions?: boolean;
  isLeastWalking?: boolean;
  leaveInMinutes?: number | null;
  minTransferBufferMin?: number | null;
  transferRisk?: TransferRiskLevel | null;
}

export interface PlanRoutesOptions {
  departureTimeMs?: number;
  includeAlerts?: boolean;
  includeNearbyStops?: boolean;
  maxOptions?: number;
  maxTransfers?: number;
  preferredVehicleTypes?: TransitVehicleType[];
  routePreference?: TransitRoutePreference;
  signal?: AbortSignal;
}

const CAR_ROUTER_BASE =
  'https://routing.openstreetmap.de/routed-car/route/v1/driving';
const CAR_TIMEOUT_MS = 12000;
const TRANSIENT_RETRY_DELAY_MS = 400;
const WALK_SPEED_KMH = 4.8;
const BIKE_SPEED_KMH = 16;
const CAR_SPEED_KMH = 32;
const TRAM_SPEED_KMH = 18;
const BUS_SPEED_KMH = 19;
const MAX_METRO_ACCESS_WALK_KM = 2.8;
const MAX_SURFACE_ACCESS_WALK_KM = 0.9;
const SWIETOKRZYSKA_M1_ID = 'm1-swietokrzyska';
const SWIETOKRZYSKA_M2_ID = 'm2-swietokrzyska';
const TRANSFER_MINUTES = 4;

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

function createAbortError(): Error {
  const err = new Error('Request aborted');
  err.name = 'AbortError';
  return err;
}

function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError());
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

function isTransientRetryable(error: unknown): boolean {
  if (!(error instanceof RoutingError)) return false;
  if (error.code === 'TIMEOUT') return true;
  return (
    error.code === 'SERVER_ERROR' &&
    (error.status === 502 || error.status === 503 || error.status === 504)
  );
}

/**
 * Returns a consistent high-contrast polyline/badge color for a transit or active leg.
 */
export function getTransitLegColor(mode: TransitLegMode, line?: string): string {
  const normLine = line?.trim().toUpperCase();
  if (mode === 'metro') {
    if (normLine === 'M2') return '#D52B1E';
    return '#0052A5';
  }
  switch (mode) {
    case 'tram':
      return '#D97724';
    case 'bus':
      return '#2B7A9E';
    case 'skm':
      return '#2E7D32';
    case 'wkd':
      return '#3B6E8C';
    case 'bicycle':
      return '#5E8C61';
    case 'driving':
      return '#C86D51';
    case 'walk':
    default:
      return '#8F9890';
  }
}

async function fetchCarRouteOnce(
  start: LatLng,
  end: LatLng,
  externalSignal?: AbortSignal
): Promise<RouteResult> {
  if (externalSignal?.aborted) throw createAbortError();
  if (!isValidLatLng(start) || !isValidLatLng(end)) {
    throw new RoutingError('NO_ROUTE', 'Invalid route coordinates');
  }

  const coords = `${start.longitude},${start.latitude};${end.longitude},${end.latitude}`;
  const url = `${CAR_ROUTER_BASE}/${coords}?overview=full&geometries=geojson&steps=true`;

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, CAR_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    let response: Response;
    try {
      response = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'LocalWalkApp/1.0',
          Accept: 'application/json',
        },
      });
    } catch (error: unknown) {
      if (externalSignal?.aborted) throw createAbortError();
      const errName = error instanceof Error ? error.name : '';
      if (timedOut || errName === 'AbortError') {
        throw new RoutingError('TIMEOUT', 'OSRM car route request timed out');
      }
      throw new RoutingError(
        'NO_INTERNET',
        error instanceof Error ? error.message : 'Network request failed'
      );
    }

    if (response.status === 429) {
      throw new RoutingError('RATE_LIMITED', 'OSRM rate limit exceeded', 429);
    }
    if (response.status >= 500) {
      throw new RoutingError(
        'SERVER_ERROR',
        `OSRM car server error (${response.status})`,
        response.status
      );
    }

    let data: Record<string, unknown> | null = null;
    try {
      data = (await response.json()) as Record<string, unknown>;
    } catch {
      if (externalSignal?.aborted) throw createAbortError();
      if (timedOut) {
        throw new RoutingError('TIMEOUT', 'OSRM car route request timed out');
      }
      throw new RoutingError(
        'SERVER_ERROR',
        `Invalid JSON from OSRM car router (HTTP ${response.status})`,
        response.status
      );
    }

    if (data?.code && data.code !== 'Ok') {
      throw new RoutingError(
        'NO_ROUTE',
        `OSRM car routing error: ${String(data.code)}`,
        response.status
      );
    }
    if (!response.ok) {
      throw new RoutingError(
        'SERVER_ERROR',
        `OSRM car HTTP ${response.status}`,
        response.status
      );
    }

    const routes = Array.isArray(data?.routes) ? data.routes : [];
    const route = routes[0] as Record<string, unknown> | undefined;
    const geom = route?.geometry as Record<string, unknown> | undefined;
    const rawCoords = geom?.coordinates;
    if (!route || !Array.isArray(rawCoords) || rawCoords.length === 0) {
      throw new RoutingError('NO_ROUTE', 'OSRM car returned no valid geometry.');
    }

    const coordinates: LatLng[] = rawCoords
      .filter(
        (pt: unknown): pt is [number, number] =>
          Array.isArray(pt) &&
          pt.length >= 2 &&
          Number.isFinite(pt[0]) &&
          Number.isFinite(pt[1])
      )
      .map(([lng, lat]) => ({ latitude: lat, longitude: lng }));

    if (coordinates.length === 0) {
      throw new RoutingError('NO_ROUTE', 'OSRM car returned empty coordinates.');
    }

    const distanceMeters =
      typeof route.distance === 'number' && Number.isFinite(route.distance)
        ? Math.max(0, route.distance)
        : 0;
    const durationSeconds =
      typeof route.duration === 'number' && Number.isFinite(route.duration)
        ? Math.max(0, route.duration)
        : (distanceMeters / 1000 / CAR_SPEED_KMH) * 3600;

    const steps: RouteStep[] = [];
    if (Array.isArray(route.legs)) {
      for (const leg of route.legs as Record<string, unknown>[]) {
        if (!Array.isArray(leg?.steps)) continue;
        for (const rawStep of leg.steps as Record<string, unknown>[]) {
          const maneuver = rawStep?.maneuver as Record<string, unknown> | undefined;
          const loc = maneuver?.location;
          if (
            !Array.isArray(loc) ||
            loc.length < 2 ||
            !Number.isFinite(loc[0]) ||
            !Number.isFinite(loc[1])
          ) {
            continue;
          }
          steps.push({
            maneuverType:
              typeof maneuver?.type === 'string' && maneuver.type
                ? maneuver.type
                : 'turn',
            modifier:
              typeof maneuver?.modifier === 'string' && maneuver.modifier
                ? maneuver.modifier
                : undefined,
            streetName:
              typeof rawStep?.name === 'string' ? rawStep.name.trim() : '',
            distanceMeters:
              typeof rawStep?.distance === 'number' &&
              Number.isFinite(rawStep.distance)
                ? Math.max(0, rawStep.distance)
                : 0,
            coordinate: { latitude: loc[1], longitude: loc[0] },
          });
        }
      }
    }

    return {
      coordinates,
      distanceKm: distanceMeters / 1000,
      durationMin: Math.max(1, Math.round(durationSeconds / 60)),
      steps,
    };
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Fetches a point-to-point car route from FOSSGIS OSRM `routed-car`.
 * Retries once on TIMEOUT or HTTP 502/503/504 unless cancelled by caller `signal`.
 */
export async function fetchCarRoute(
  start: LatLng,
  end: LatLng,
  signal?: AbortSignal
): Promise<RouteResult> {
  try {
    return await fetchCarRouteOnce(start, end, signal);
  } catch (error) {
    if (signal?.aborted || !isTransientRetryable(error)) {
      throw error;
    }
    await delayWithSignal(TRANSIENT_RETRY_DELAY_MS, signal);
    return fetchCarRouteOnce(start, end, signal);
  }
}

function buildFallbackRouteResult(
  start: LatLng,
  end: LatLng,
  speedKmh: number,
  detourFactor: number = 1.25
): RouteResult {
  const straightKm = getDistanceKm(start, end);
  const distanceKm = Math.max(0.05, straightKm * detourFactor);
  return {
    coordinates: [start, end],
    distanceKm,
    durationMin: Math.max(1, Math.round((distanceKm / speedKmh) * 60)),
    steps: [
      {
        maneuverType: 'depart',
        streetName: '',
        distanceMeters: Math.round(distanceKm * 1000),
        coordinate: start,
      },
      {
        maneuverType: 'arrive',
        streetName: '',
        distanceMeters: 0,
        coordinate: end,
      },
    ],
  };
}

function formatManeuverInstruction(step: RouteStep, mode: TransitLegMode): string {
  const street = step.streetName ? ` (${step.streetName})` : '';
  const verb =
    mode === 'bicycle'
      ? 'Jedź rowerem'
      : mode === 'driving'
        ? 'Jedź'
        : 'Idź';

  if (step.maneuverType === 'depart') return `${verb}${street}`;
  if (step.maneuverType === 'arrive') return `Cel podróży${street}`;
  if (step.maneuverType === 'roundabout' || step.maneuverType === 'rotary') {
    return `Na rondzie${street}`;
  }
  switch (step.modifier) {
    case 'left':
    case 'sharp left':
    case 'slight left':
      return `Skręć w lewo${street}`;
    case 'right':
    case 'sharp right':
    case 'slight right':
      return `Skręć w prawo${street}`;
    case 'uturn':
      return `Zawróć${street}`;
    default:
      return `${verb} prosto${street}`;
  }
}

function routeStepsToTransitSteps(
  idPrefix: string,
  mode: TransitLegMode,
  route: RouteResult
): TransitStep[] {
  const speedKmh =
    mode === 'bicycle'
      ? BIKE_SPEED_KMH
      : mode === 'driving'
        ? CAR_SPEED_KMH
        : WALK_SPEED_KMH;

  if (!route.steps || route.steps.length === 0) {
    return [
      {
        id: `${idPrefix}-0`,
        mode,
        instruction:
          mode === 'driving'
            ? 'Jedź do celu'
            : mode === 'bicycle'
              ? 'Jedź rowerem do celu'
              : 'Idź do celu',
        distanceMeters: Math.round(route.distanceKm * 1000),
        durationMinutes: route.durationMin,
        coordinate: route.coordinates[0],
      },
    ];
  }

  return route.steps.map((step, idx) => ({
    id: `${idPrefix}-${idx}`,
    mode,
    instruction: formatManeuverInstruction(step, mode),
    streetName: step.streetName || undefined,
    distanceMeters: Math.round(step.distanceMeters),
    durationMinutes:
      step.distanceMeters > 0
        ? Math.max(1, Math.round((step.distanceMeters / 1000 / speedKmh) * 60))
        : 0,
    coordinate: step.coordinate,
  }));
}

function matchAlertsForLeg(
  alerts: TransitAlert[],
  vehicleType: TransitVehicleType | undefined,
  line: string | undefined
): TransitAlert[] {
  if (!vehicleType || alerts.length === 0) return [];
  const upperLine = line?.toUpperCase();

  return alerts.filter((alert) => {
    if (!alert.isActive) return false;
    if (upperLine && alert.lines.some((l) => l.toUpperCase() === upperLine)) {
      return true;
    }
    if (upperLine && upperLine !== 'TRAM' && upperLine !== 'BUS') {
      // If alert specifies explicit line numbers, avoid attaching unrelated line alerts
      if (alert.lines.length > 0) return false;
    }
    return alert.vehicleTypes.includes(vehicleType);
  });
}

function dedupeAlerts(legs: TransitLeg[]): TransitAlert[] {
  const seen = new Set<number>();
  const out: TransitAlert[] = [];
  for (const leg of legs) {
    for (const alert of leg.alerts) {
      if (!seen.has(alert.id)) {
        seen.add(alert.id);
        out.push(alert);
      }
    }
  }
  return out;
}

function isPublicTransitLeg(leg: TransitLeg): boolean {
  return (
    leg.mode !== 'walk' &&
    leg.mode !== 'bicycle' &&
    leg.mode !== 'driving'
  );
}

/**
 * Computes honest live leave-countdown (`leaveInMinutes`, ONLY when `hasLiveSchedule`
 * is true) and transfer confidence (`minTransferBufferMin`, `transferRisk`) across
 * consecutive public transit legs, factoring in live GPS delays when present.
 */
export function enrichRouteTimingAndRisk(
  route: PlannedRoute,
  referenceNowMs: number = Date.now()
): PlannedRoute {
  const legs = route.legs ?? [];
  const transitIndices: number[] = [];
  for (let i = 0; i < legs.length; i++) {
    if (isPublicTransitLeg(legs[i])) {
      transitIndices.push(i);
    }
  }

  let leaveInMinutes: number | null = null;
  if (route.hasLiveSchedule && transitIndices.length > 0) {
    const firstIdx = transitIndices[0];
    const firstTransit = legs[firstIdx];
    let accessWalkMin = 0;
    for (let i = 0; i < firstIdx; i++) {
      if (legs[i].mode === 'walk') {
        accessWalkMin += legs[i].durationMinutes;
      }
    }
    const firstBoardMs = firstTransit.departureTime
      ? Date.parse(firstTransit.departureTime)
      : Number.NaN;
    if (Number.isFinite(firstBoardMs)) {
      leaveInMinutes = Math.max(
        0,
        Math.round((firstBoardMs - accessWalkMin * 60000 - referenceNowMs) / 60000)
      );
    } else if (
      typeof route.nextDepartureInMinutes === 'number' &&
      Number.isFinite(route.nextDepartureInMinutes)
    ) {
      leaveInMinutes = Math.max(
        0,
        Math.round(route.nextDepartureInMinutes - accessWalkMin)
      );
    }
  }

  let minTransferBufferMin: number | null = null;
  let transferRisk: TransferRiskLevel | null = null;

  if (transitIndices.length >= 2) {
    let minBuf = Infinity;
    for (let t = 0; t < transitIndices.length - 1; t++) {
      const prevIdx = transitIndices[t];
      const nextIdx = transitIndices[t + 1];
      const prevLeg = legs[prevIdx];
      const nextLeg = legs[nextIdx];

      let walkBetweenMin = 0;
      for (let i = prevIdx + 1; i < nextIdx; i++) {
        if (legs[i].mode === 'walk') {
          const distWalkMin =
            legs[i].distanceKm > 0
              ? (legs[i].distanceKm * 1.15 / WALK_SPEED_KMH) * 60
              : legs[i].durationMinutes;
          walkBetweenMin += Math.min(legs[i].durationMinutes, distWalkMin);
        }
      }

      const prevArrMs = prevLeg.arrivalTime ? Date.parse(prevLeg.arrivalTime) : Number.NaN;
      const nextDepMs = nextLeg.departureTime ? Date.parse(nextLeg.departureTime) : Number.NaN;
      let bufferMin: number;
      if (Number.isFinite(prevArrMs) && Number.isFinite(nextDepMs)) {
        const rawGapMin = (nextDepMs - prevArrMs) / 60000;
        bufferMin = rawGapMin - walkBetweenMin;
        // If incoming leg has a live positive delay while the next leg's schedule is static,
        // deduct the live delay from the available transfer margin.
        if (
          prevLeg.isLive &&
          typeof prevLeg.delayMinutes === 'number' &&
          prevLeg.delayMinutes > 0 &&
          !nextLeg.isLive
        ) {
          bufferMin -= prevLeg.delayMinutes;
        }
      } else {
        bufferMin = TRANSFER_MINUTES - walkBetweenMin;
      }

      if (bufferMin < minBuf) {
        minBuf = bufferMin;
      }
    }

    if (Number.isFinite(minBuf)) {
      minTransferBufferMin = Math.max(0, Math.round(minBuf));
      transferRisk =
        minBuf < 2 ? 'risky' : minBuf < 4 ? 'tight' : 'safe';
    }
  }

  return {
    ...route,
    leaveInMinutes,
    minTransferBufferMin,
    transferRisk,
  };
}

function applyComparisonInsights(
  routes: PlannedRoute[],
  routePreference: TransitRoutePreference
): void {
  const transitRoutes = routes.filter((r) => r.hasTransitLeg);
  const anyDisrupted = transitRoutes.some((r) => r.alerts.length > 0);
  const firstTransit = transitRoutes[0] ?? null;

  let leastWalkRoute: PlannedRoute | null = null;
  for (const r of transitRoutes) {
    if (
      !leastWalkRoute ||
      r.walkingMinutes < leastWalkRoute.walkingMinutes ||
      (r.walkingMinutes === leastWalkRoute.walkingMinutes &&
        r.totalDurationMinutes < leastWalkRoute.totalDurationMinutes)
    ) {
      leastWalkRoute = r;
    }
  }

  const maxWalkAmongTransit = transitRoutes.reduce(
    (acc, r) => Math.max(acc, r.walkingMinutes),
    0
  );
  const qualifiesLeastWalking = Boolean(
    leastWalkRoute &&
      transitRoutes.length >= 2 &&
      ((firstTransit &&
        leastWalkRoute.id !== firstTransit.id &&
        leastWalkRoute.walkingMinutes <= firstTransit.walkingMinutes - 3) ||
        (routePreference === 'least_walking' &&
          leastWalkRoute.walkingMinutes <= maxWalkAmongTransit - 3))
  );

  for (const r of routes) {
    r.avoidsDisruptions = Boolean(anyDisrupted && r.hasTransitLeg && r.alerts.length === 0);
    r.isLeastWalking = Boolean(qualifiesLeastWalking && leastWalkRoute && r.id === leastWalkRoute.id);
  }
}

function summarizeRouteLiveStatus(legs: TransitLeg[]): {
  isLive: boolean;
  hasLiveSchedule: boolean;
  delayMinutes: number | null;
  status: DepartureStatus;
  dataSource: TransitDataSource;
} {
  const transitLegs = legs.filter(
    (l) => l.mode !== 'walk' && l.mode !== 'bicycle' && l.mode !== 'driving'
  );
  const proxyLiveLeg = transitLegs.find(
    (l) => l.isLive && l.dataSource === 'ztm_proxy_live'
  );
  if (proxyLiveLeg) {
    return {
      isLive: true,
      hasLiveSchedule: true,
      delayMinutes: proxyLiveLeg.delayMinutes,
      status: proxyLiveLeg.status,
      dataSource: 'ztm_proxy_live',
    };
  }
  const gpsLiveLeg = transitLegs.find(
    (l) => l.isLive && l.dataSource === 'gtfs_rt_mkuran_live'
  );
  if (gpsLiveLeg) {
    return {
      isLive: true,
      hasLiveSchedule: true,
      delayMinutes: null,
      status: 'live_gps',
      dataSource: 'gtfs_rt_mkuran_live',
    };
  }
  return {
    isLive: false,
    hasLiveSchedule: false,
    delayMinutes: null,
    status: 'unavailable',
    dataSource: 'unavailable',
  };
}

interface MetroItineraryCandidate {
  id: string;
  segments: MetroRideSegment[];
  transfers: number;
  accessWalkKm: number;
  egressWalkKm: number;
  estimatedTotalMin: number;
}

function buildDirectMetroSegment(
  line: MetroLineId,
  fromStationId: string,
  toStationId: string
): MetroRideSegment | null {
  const meta = getMetroLine(line);
  const fromStation = meta.stations.find((s) => s.id === fromStationId);
  const toStation = meta.stations.find((s) => s.id === toStationId);
  if (!fromStation || !toStation || fromStation.id === toStation.id) return null;

  const diff = toStation.index - fromStation.index;
  return computeMetroRide(line, fromStationId, diff > 0 ? 'forward' : 'backward', Math.abs(diff));
}

/**
 * Pure graph solver finding direct M1/M2 and M1↔M2 (via Świętokrzyska) itineraries.
 */
export function findMetroItineraries(
  origin: LatLng,
  destination: LatLng,
  maxAccessWalkKm: number = MAX_METRO_ACCESS_WALK_KM
): MetroItineraryCandidate[] {
  const candidates: MetroItineraryCandidate[] = [];
  const lines: MetroLineId[] = ['M1', 'M2'];

  // 1. Direct same-line Metro candidates
  for (const line of lines) {
    const startNear = findNearestMetroStation(origin, line);
    const endNear = findNearestMetroStation(destination, line);
    if (
      startNear.distanceKm > maxAccessWalkKm ||
      endNear.distanceKm > maxAccessWalkKm ||
      startNear.station.id === endNear.station.id
    ) {
      continue;
    }

    const segment = buildDirectMetroSegment(line, startNear.station.id, endNear.station.id);
    if (!segment) continue;

    const accessWalkMin = (startNear.distanceKm * 1.25 / WALK_SPEED_KMH) * 60;
    const egressWalkMin = (endNear.distanceKm * 1.25 / WALK_SPEED_KMH) * 60;
    candidates.push({
      id: `metro-direct-${line}-${startNear.station.id}-${endNear.station.id}`,
      segments: [segment],
      transfers: 0,
      accessWalkKm: startNear.distanceKm,
      egressWalkKm: endNear.distanceKm,
      estimatedTotalMin: Math.round(accessWalkMin + 3 + segment.estimatedMinutes + egressWalkMin),
    });
  }

  // 2. Single-transfer candidates via Świętokrzyska (M1 <-> M2)
  const nearStart = findNearestMetroStation(origin);
  const nearEnd = findNearestMetroStation(destination);
  if (
    nearStart.station.line !== nearEnd.station.line &&
    nearStart.distanceKm <= maxAccessWalkKm &&
    nearEnd.distanceKm <= maxAccessWalkKm
  ) {
    const firstTransferId =
      nearStart.station.line === 'M1' ? SWIETOKRZYSKA_M1_ID : SWIETOKRZYSKA_M2_ID;
    const secondTransferId =
      nearEnd.station.line === 'M1' ? SWIETOKRZYSKA_M1_ID : SWIETOKRZYSKA_M2_ID;

    const seg1 = buildDirectMetroSegment(
      nearStart.station.line,
      nearStart.station.id,
      firstTransferId
    );
    const seg2 = buildDirectMetroSegment(
      nearEnd.station.line,
      secondTransferId,
      nearEnd.station.id
    );

    if (seg1 && seg2) {
      const accessWalkMin = (nearStart.distanceKm * 1.25 / WALK_SPEED_KMH) * 60;
      const egressWalkMin = (nearEnd.distanceKm * 1.25 / WALK_SPEED_KMH) * 60;
      candidates.push({
        id: `metro-transfer-${seg1.line}-${seg2.line}-${seg1.fromStation.id}-${seg2.toStation.id}`,
        segments: [seg1, seg2],
        transfers: 1,
        accessWalkKm: nearStart.distanceKm,
        egressWalkKm: nearEnd.distanceKm,
        estimatedTotalMin: Math.round(
          accessWalkMin + 3 + seg1.estimatedMinutes + TRANSFER_MINUTES + seg2.estimatedMinutes + egressWalkMin
        ),
      });
    }
  }

  candidates.sort((a, b) => a.estimatedTotalMin - b.estimatedTotalMin);
  return candidates;
}

const WALK_LEG_CACHE_TTL_MS = 3 * 60 * 1000;
const WALK_LEG_CACHE_MAX_ENTRIES = 64;
const walkLegCache = new Map<string, { route: RouteResult; cachedAt: number }>();
const walkLegInFlight = new Map<string, Promise<{ route: RouteResult; fallback: boolean }>>();

function buildWalkLegCacheKey(from: LatLng, to: LatLng): string {
  return `${from.latitude.toFixed(4)},${from.longitude.toFixed(4)}->${to.latitude.toFixed(4)},${to.longitude.toFixed(4)}`;
}

async function fetchWalkLegSafe(
  from: LatLng,
  to: LatLng,
  signal?: AbortSignal
): Promise<{ route: RouteResult; fallback: boolean }> {
  if (getDistanceKm(from, to) < 0.04) {
    return {
      route: { coordinates: [from, to], distanceKm: 0, durationMin: 0, steps: [] },
      fallback: false,
    };
  }

  const key = buildWalkLegCacheKey(from, to);
  const now = Date.now();
  const cached = walkLegCache.get(key);
  if (cached && now - cached.cachedAt < WALK_LEG_CACHE_TTL_MS) {
    return { route: cached.route, fallback: false };
  }

  const pending = walkLegInFlight.get(key);
  if (pending) {
    const res = await pending;
    if (signal?.aborted) {
      throw new Error('Aborted');
    }
    return res;
  }

  const task = (async (): Promise<{ route: RouteResult; fallback: boolean }> => {
    try {
      const route = await fetchRoutedPath(from, to, [], 'foot', signal);
      if (walkLegCache.size >= WALK_LEG_CACHE_MAX_ENTRIES) {
        const oldestKey = walkLegCache.keys().next().value;
        if (oldestKey !== undefined) walkLegCache.delete(oldestKey);
      }
      walkLegCache.set(key, { route, cachedAt: Date.now() });
      return { route, fallback: false };
    } catch (err) {
      if (signal?.aborted) throw err;
      return { route: buildFallbackRouteResult(from, to, WALK_SPEED_KMH, 1.25), fallback: true };
    } finally {
      walkLegInFlight.delete(key);
    }
  })();

  walkLegInFlight.set(key, task);
  return task;
}

async function buildSingleModeRoute(
  origin: LatLng,
  destination: LatLng,
  mode: Exclude<TravelMode, 'transit'>,
  departureTimeMs: number,
  signal?: AbortSignal
): Promise<PlannedRoute> {
  const legMode: TransitLegMode =
    mode === 'walking' ? 'walk' : mode === 'cycling' ? 'bicycle' : 'driving';
  const fallbackSpeed =
    mode === 'walking'
      ? WALK_SPEED_KMH
      : mode === 'cycling'
        ? BIKE_SPEED_KMH
        : CAR_SPEED_KMH;

  let route: RouteResult;
  let fallbackGeometry = false;
  const warnings: string[] = [];

  try {
    if (mode === 'walking') {
      route = await fetchRoutedPath(origin, destination, [], 'foot', signal);
    } else if (mode === 'cycling') {
      route = await fetchRoutedPath(origin, destination, [], 'bicycle', signal);
    } else {
      route = await fetchCarRoute(origin, destination, signal);
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    route = buildFallbackRouteResult(origin, destination, fallbackSpeed, 1.25);
    fallbackGeometry = true;
    warnings.push('routing_unavailable');
  }

  const durationMinutes = Math.max(1, route.durationMin);
  const departureIso = new Date(departureTimeMs).toISOString();
  const arrivalIso = new Date(departureTimeMs + durationMinutes * 60000).toISOString();

  const leg: TransitLeg = {
    id: `${mode}-leg-0`,
    mode: legMode,
    color: getTransitLegColor(legMode),
    fromName: 'Start',
    toName: 'Cel',
    fromCoord: origin,
    toCoord: destination,
    distanceKm: route.distanceKm,
    durationMinutes,
    departureTime: departureIso,
    arrivalTime: arrivalIso,
    delayMinutes: null,
    status: 'unavailable',
    isLive: false,
    dataSource: 'unavailable',
    coordinates: route.coordinates,
    alerts: [],
  };

  return {
    id: `${mode}-direct`,
    mode,
    label: mode === 'walking' ? 'walk_only' : 'direct',
    hasTransitLeg: false,
    hasLiveSchedule: false,
    badges: [],
    totalDurationMinutes: durationMinutes,
    totalDistanceKm: route.distanceKm,
    departureTime: departureIso,
    arrivalTime: arrivalIso,
    nextDepartureInMinutes: null,
    transfers: 0,
    walkingMinutes: mode === 'walking' ? durationMinutes : 0,
    delayMinutes: null,
    status: 'unavailable',
    isLive: false,
    dataSource: 'unavailable',
    legs: [leg],
    steps: routeStepsToTransitSteps(`${mode}-step`, legMode, route),
    alerts: [],
    warnings,
    ...(fallbackGeometry ? { fallbackGeometry: true } : {}),
  };
}

async function buildMetroPlannedRoute(
  candidate: MetroItineraryCandidate,
  origin: LatLng,
  destination: LatLng,
  departureTimeMs: number,
  activeAlerts: TransitAlert[],
  signal?: AbortSignal
): Promise<PlannedRoute> {
  const firstSeg = candidate.segments[0];
  const lastSeg = candidate.segments[candidate.segments.length - 1];

  const [accessRes, egressRes] = await Promise.all([
    fetchWalkLegSafe(origin, firstSeg.fromStation.coordinate, signal),
    fetchWalkLegSafe(lastSeg.toStation.coordinate, destination, signal),
  ]);

  const legs: TransitLeg[] = [];
  const steps: TransitStep[] = [];
  const warnings: string[] = [];
  let cursorMs = departureTimeMs;
  let walkingMinutes = 0;
  let totalDistanceKm = 0;
  const fallbackGeometry = accessRes.fallback || egressRes.fallback;
  if (fallbackGeometry) warnings.push('routing_unavailable');

  // 1. Access walk leg
  if (accessRes.route.distanceKm >= 0.04) {
    const depIso = new Date(cursorMs).toISOString();
    const walkMin = Math.max(1, accessRes.route.durationMin);
    cursorMs += walkMin * 60000;
    walkingMinutes += walkMin;
    totalDistanceKm += accessRes.route.distanceKm;

    legs.push({
      id: `${candidate.id}-walk-access`,
      mode: 'walk',
      color: getTransitLegColor('walk'),
      fromName: 'Start',
      toName: firstSeg.fromStation.name,
      fromCoord: origin,
      toCoord: firstSeg.fromStation.coordinate,
      distanceKm: accessRes.route.distanceKm,
      durationMinutes: walkMin,
      departureTime: depIso,
      arrivalTime: new Date(cursorMs).toISOString(),
      delayMinutes: null,
      status: 'unavailable',
      isLive: false,
      dataSource: 'unavailable',
      coordinates: accessRes.route.coordinates,
      alerts: [],
    });

    steps.push(
      ...routeStepsToTransitSteps(`${candidate.id}-ws`, 'walk', accessRes.route)
    );
  }

  // 2. Query departures for the boarding stop (uses live proxy when configured, honest scheduled otherwise)
  const boardingStop: TransitStop = {
    id: firstSeg.fromStation.id,
    name: firstSeg.fromStation.name,
    vehicleTypes: ['metro'],
    lines: [firstSeg.line],
    coordinate: firstSeg.fromStation.coordinate,
    distanceKm: accessRes.route.distanceKm,
    source: 'metro_static',
  };
  const depResult = await fetchStopDepartures(boardingStop, {
    maxCount: 4,
    nowMs: cursorMs,
    signal,
  });
  const matchedDep =
    depResult.departures.find((d) => d.line === firstSeg.line) ??
    depResult.departures[0];
  let nextDepartureInMinutes: number | null = null;

  // 3. Metro legs (+ transfer wait if M1 <-> M2) — NO fake headway wait times!
  for (let i = 0; i < candidate.segments.length; i++) {
    const seg = candidate.segments[i];
    const meta = getMetroLine(seg.line);
    const headsign =
      seg.direction === 'forward' ? meta.forwardTerminus : meta.backwardTerminus;
    const isFirst = i === 0;
    const hasLiveDep = isFirst && Boolean(matchedDep?.isLive);

    const waitMin = hasLiveDep ? matchedDep!.etaMinutes : isFirst ? 0 : TRANSFER_MINUTES;
    if (isFirst && hasLiveDep) {
      nextDepartureInMinutes = Math.max(
        0,
        Math.round((cursorMs + waitMin * 60000 - departureTimeMs) / 60000)
      );
    }

    const boardMs = cursorMs + waitMin * 60000;
    const alightMs = boardMs + seg.estimatedMinutes * 60000;
    const legAlerts = matchAlertsForLeg(activeAlerts, 'metro', seg.line);
    const legDelay = hasLiveDep ? matchedDep?.delayMinutes ?? null : null;
    const legStatus: DepartureStatus = hasLiveDep
      ? matchedDep?.status ?? 'live_gps'
      : 'unavailable';
    const legSource: TransitDataSource = hasLiveDep
      ? matchedDep?.dataSource ?? 'gtfs_rt_mkuran_live'
      : 'unavailable';

    legs.push({
      id: `${candidate.id}-metro-${i}`,
      mode: 'metro',
      line: seg.line,
      vehicleType: 'metro',
      color: getTransitLegColor('metro', seg.line),
      headsign,
      fromName: seg.fromStation.name,
      toName: seg.toStation.name,
      fromCoord: seg.fromStation.coordinate,
      toCoord: seg.toStation.coordinate,
      stops: seg.stops,
      intermediateStops: seg.stations.map((s) => ({
        id: s.id,
        name: s.name,
        coordinate: s.coordinate,
      })),
      distanceKm: seg.distanceKm,
      durationMinutes: seg.estimatedMinutes,
      departureTime: new Date(boardMs).toISOString(),
      arrivalTime: new Date(alightMs).toISOString(),
      ...(hasLiveDep ? { etaMinutes: waitMin } : {}),
      delayMinutes: legDelay,
      status: legStatus,
      isLive: hasLiveDep,
      dataSource: legSource,
      coordinates: seg.coordinates,
      alerts: legAlerts,
    });

    steps.push({
      id: `${candidate.id}-ms-${i}`,
      mode: 'metro',
      instruction: `Metro ${seg.line} w kierunku ${headsign}`,
      line: seg.line,
      headsign,
      fromName: seg.fromStation.name,
      toName: seg.toStation.name,
      stopsCount: seg.stops,
      distanceMeters: Math.round(seg.distanceKm * 1000),
      durationMinutes: seg.estimatedMinutes,
      coordinate: seg.fromStation.coordinate,
    });

    if (i < candidate.segments.length - 1) {
      steps.push({
        id: `${candidate.id}-transfer-${i}`,
        mode: 'walk',
        instruction: `Przesiadka na stacji ${seg.toStation.name}`,
        fromName: seg.toStation.name,
        toName: candidate.segments[i + 1].fromStation.name,
        distanceMeters: 120,
        durationMinutes: TRANSFER_MINUTES,
        coordinate: seg.toStation.coordinate,
      });
    }

    totalDistanceKm += seg.distanceKm;
    cursorMs = alightMs;
  }

  // 4. Egress walk leg
  if (egressRes.route.distanceKm >= 0.04) {
    const depIso = new Date(cursorMs).toISOString();
    const walkMin = Math.max(1, egressRes.route.durationMin);
    cursorMs += walkMin * 60000;
    walkingMinutes += walkMin;
    totalDistanceKm += egressRes.route.distanceKm;

    legs.push({
      id: `${candidate.id}-walk-egress`,
      mode: 'walk',
      color: getTransitLegColor('walk'),
      fromName: lastSeg.toStation.name,
      toName: 'Cel',
      fromCoord: lastSeg.toStation.coordinate,
      toCoord: destination,
      distanceKm: egressRes.route.distanceKm,
      durationMinutes: walkMin,
      departureTime: depIso,
      arrivalTime: new Date(cursorMs).toISOString(),
      delayMinutes: null,
      status: 'unavailable',
      isLive: false,
      dataSource: 'unavailable',
      coordinates: egressRes.route.coordinates,
      alerts: [],
    });

    steps.push(
      ...routeStepsToTransitSteps(`${candidate.id}-we`, 'walk', egressRes.route)
    );
  }

  const totalDurationMinutes = Math.max(1, Math.round((cursorMs - departureTimeMs) / 60000));
  const liveSummary = summarizeRouteLiveStatus(legs);
  const routeAlerts = dedupeAlerts(legs);

  return {
    id: candidate.id,
    mode: 'transit',
    label: 'alternative',
    hasTransitLeg: true,
    hasLiveSchedule: liveSummary.hasLiveSchedule,
    badges: candidate.segments.map((s) => s.line),
    totalDurationMinutes,
    totalDistanceKm,
    departureTime: new Date(departureTimeMs).toISOString(),
    arrivalTime: new Date(cursorMs).toISOString(),
    nextDepartureInMinutes,
    transfers: candidate.transfers,
    walkingMinutes,
    delayMinutes: liveSummary.delayMinutes,
    status: liveSummary.status,
    isLive: liveSummary.isLive,
    dataSource: liveSummary.dataSource,
    legs,
    steps,
    alerts: routeAlerts,
    warnings,
    ...(fallbackGeometry ? { fallbackGeometry: true } : {}),
  };
}

async function buildSurfaceTransitRoute(
  origin: LatLng,
  destination: LatLng,
  originStops: TransitStop[],
  destStops: TransitStop[],
  departureTimeMs: number,
  activeAlerts: TransitAlert[],
  targetVehicleType?: 'tram' | 'bus',
  signal?: AbortSignal
): Promise<PlannedRoute | null> {
  const matchesTarget = (vt: 'tram' | 'bus') =>
    !targetVehicleType || vt === targetVehicleType;
  const isSurface = (s: TransitStop) =>
    (matchesTarget('tram') && s.vehicleTypes.includes('tram')) ||
    (matchesTarget('bus') && s.vehicleTypes.includes('bus'));
  const nearOrigin = originStops.filter(
    (s) => isSurface(s) && s.distanceKm <= MAX_SURFACE_ACCESS_WALK_KM
  );
  const nearDest = destStops.filter(
    (s) => isSurface(s) && s.distanceKm <= MAX_SURFACE_ACCESS_WALK_KM
  );

  const lineMatchesVehicleType = (line: string, vt: 'tram' | 'bus'): boolean => {
    if (vt === 'tram') return /^\d{1,2}$/.test(line);
    return /^(?:L\d+|N\d{2}|E-\d|\d{3})$/.test(line);
  };

  let bestPair: {
    startStop: TransitStop;
    endStop: TransitStop;
    vehicleType: 'tram' | 'bus';
    sharedLine: string;
    transitStraightKm: number;
    walkScoreKm: number;
  } | null = null;

  // Score all valid stop pairs that share an exact line, preferring minimal access+egress walk
  for (const s of nearOrigin) {
    for (const e of nearDest) {
      if (e.id === s.id) continue;
      const distKm = getDistanceKm(s.coordinate, e.coordinate);
      if (distKm < 0.45) continue;

      const commonVt: 'tram' | 'bus' | null =
        matchesTarget('tram') &&
        s.vehicleTypes.includes('tram') &&
        e.vehicleTypes.includes('tram')
          ? 'tram'
          : matchesTarget('bus') &&
              s.vehicleTypes.includes('bus') &&
              e.vehicleTypes.includes('bus')
            ? 'bus'
            : null;
      if (!commonVt) continue;

      const sharedLine = s.lines.find(
        (line) => e.lines.includes(line) && lineMatchesVehicleType(line, commonVt)
      );
      if (!sharedLine) continue;

      const walkScoreKm = s.distanceKm + e.distanceKm;
      if (!bestPair || walkScoreKm < bestPair.walkScoreKm) {
        bestPair = {
          startStop: s,
          endStop: e,
          vehicleType: commonVt,
          sharedLine,
          transitStraightKm: distKm,
          walkScoreKm,
        };
      }
    }
  }

  if (!bestPair) return null;

  const { startStop, endStop, vehicleType, sharedLine, transitStraightKm } = bestPair;
  const isTram = vehicleType === 'tram';
  // Never emit unlabeled generic 'BUS' or 'TRAM' cards or unverified single-end lines.
  const lineLabel = sharedLine;
  const speedKmh = isTram ? TRAM_SPEED_KMH : BUS_SPEED_KMH;

  const [accessRes, egressRes, surfaceGeom] = await Promise.all([
    fetchWalkLegSafe(origin, startStop.coordinate, signal),
    fetchWalkLegSafe(endStop.coordinate, destination, signal),
    fetchSurfaceRouteGeometry(
      vehicleType,
      startStop.coordinate,
      endStop.coordinate,
      { line: lineLabel, signal }
    ),
  ]);

  const rideDistanceKm =
    surfaceGeom.distanceKm > 0 ? surfaceGeom.distanceKm : transitStraightKm * 1.22;
  const rideMinutes = Math.max(2, Math.round((rideDistanceKm / speedKmh) * 60));

  const accessMin =
    accessRes.route.distanceKm >= 0.04 ? Math.max(1, accessRes.route.durationMin) : 0;
  const egressMin =
    egressRes.route.distanceKm >= 0.04 ? Math.max(1, egressRes.route.durationMin) : 0;
  const arriveAtStopMs = departureTimeMs + accessMin * 60000;

  const depResult = await fetchStopDepartures(startStop, {
    maxCount: 6,
    nowMs: arriveAtStopMs,
    signal,
  });

  // Only consider departures reachable at or after arriving at the stop
  const reachableDeps = depResult.departures.filter((d) => {
    const depMs = Date.parse(d.expectedTime || d.scheduledTime);
    return Number.isFinite(depMs) ? depMs >= arriveAtStopMs : d.etaMinutes >= 0;
  });
  const matchedDep =
    reachableDeps.find((d) => d.line === lineLabel) ?? reachableDeps[0];
  const hasLiveDep = Boolean(matchedDep?.isLive);
  const waitMin = hasLiveDep
    ? Math.max(0, Math.round(
        Number.isFinite(Date.parse(matchedDep!.expectedTime || matchedDep!.scheduledTime))
          ? (Date.parse(matchedDep!.expectedTime || matchedDep!.scheduledTime) - arriveAtStopMs) / 60000
          : matchedDep!.etaMinutes
      ))
    : 0;

  let cursorMs = departureTimeMs;
  const legs: TransitLeg[] = [];
  const steps: TransitStep[] = [];
  const warnings: string[] = [];
  const fallbackGeometry =
    accessRes.fallback || egressRes.fallback || !surfaceGeom.isRealGeometry;

  if (fallbackGeometry) {
    warnings.push('routing_unavailable');
  }
  if (!sharedLine) {
    warnings.push('surface_line_estimated');
  }

  if (accessMin > 0) {
    legs.push({
      id: `surface-${vehicleType}-${startStop.id}-walk-access`,
      mode: 'walk',
      color: getTransitLegColor('walk'),
      fromName: 'Start',
      toName: startStop.name,
      fromCoord: origin,
      toCoord: startStop.coordinate,
      distanceKm: accessRes.route.distanceKm,
      durationMinutes: accessMin,
      departureTime: new Date(cursorMs).toISOString(),
      arrivalTime: new Date(cursorMs + accessMin * 60000).toISOString(),
      delayMinutes: null,
      status: 'unavailable',
      isLive: false,
      dataSource: 'unavailable',
      coordinates: accessRes.route.coordinates,
      alerts: [],
    });
    cursorMs += accessMin * 60000;
    steps.push(
      ...routeStepsToTransitSteps(`surface-${vehicleType}-ws`, 'walk', accessRes.route)
    );
  }

  const boardMs = cursorMs + waitMin * 60000;
  const alightMs = boardMs + rideMinutes * 60000;
  const legIsLive = hasLiveDep;
  const legDelay = legIsLive ? matchedDep?.delayMinutes ?? null : null;
  const legStatus: DepartureStatus = legIsLive
    ? matchedDep?.status ?? 'live_gps'
    : 'unavailable';
  const legSource: TransitDataSource = legIsLive
    ? matchedDep?.dataSource ?? 'gtfs_rt_mkuran_live'
    : 'unavailable';
  const legAlerts = matchAlertsForLeg(activeAlerts, vehicleType, lineLabel);

  legs.push({
    id: `surface-${vehicleType}-${startStop.id}-${endStop.id}`,
    mode: vehicleType,
    line: lineLabel,
    vehicleType,
    color: getTransitLegColor(vehicleType, lineLabel),
    headsign: endStop.name,
    fromName: startStop.name,
    toName: endStop.name,
    fromCoord: startStop.coordinate,
    toCoord: endStop.coordinate,
    stops: Math.max(1, Math.round(rideDistanceKm / 0.5)),
    distanceKm: rideDistanceKm,
    durationMinutes: rideMinutes,
    ...(legIsLive
      ? {
          departureTime: new Date(boardMs).toISOString(),
          arrivalTime: new Date(alightMs).toISOString(),
          etaMinutes: waitMin,
        }
      : {}),
    delayMinutes: legDelay,
    status: legStatus,
    isLive: legIsLive,
    dataSource: legSource,
    coordinates: surfaceGeom.coordinates,
    alerts: legAlerts,
  });

  steps.push({
    id: `surface-${vehicleType}-ride-${startStop.id}`,
    mode: vehicleType,
    instruction: `${isTram ? 'Tramwaj' : 'Autobus'} ${lineLabel} → ${endStop.name}`,
    line: lineLabel,
    headsign: endStop.name,
    fromName: startStop.name,
    toName: endStop.name,
    stopsCount: Math.max(1, Math.round(rideDistanceKm / 0.5)),
    distanceMeters: Math.round(rideDistanceKm * 1000),
    durationMinutes: rideMinutes,
    coordinate: startStop.coordinate,
  });

  cursorMs = alightMs;

  if (egressMin > 0) {
    legs.push({
      id: `surface-${vehicleType}-${endStop.id}-walk-egress`,
      mode: 'walk',
      color: getTransitLegColor('walk'),
      fromName: endStop.name,
      toName: 'Cel',
      fromCoord: endStop.coordinate,
      toCoord: destination,
      distanceKm: egressRes.route.distanceKm,
      durationMinutes: egressMin,
      departureTime: new Date(cursorMs).toISOString(),
      arrivalTime: new Date(cursorMs + egressMin * 60000).toISOString(),
      delayMinutes: null,
      status: 'unavailable',
      isLive: false,
      dataSource: 'unavailable',
      coordinates: egressRes.route.coordinates,
      alerts: [],
    });
    cursorMs += egressMin * 60000;
    steps.push(
      ...routeStepsToTransitSteps(`surface-${vehicleType}-we`, 'walk', egressRes.route)
    );
  }

  const totalDurationMinutes = Math.max(1, Math.round((cursorMs - departureTimeMs) / 60000));
  const liveSummary = summarizeRouteLiveStatus(legs);
  return {
    id: `surface-${vehicleType}-${lineLabel}-${startStop.id}-${endStop.id}`,
    mode: 'transit',
    label: 'alternative',
    hasTransitLeg: true,
    hasLiveSchedule: liveSummary.hasLiveSchedule,
    badges: [lineLabel],
    totalDurationMinutes,
    totalDistanceKm:
      accessRes.route.distanceKm + rideDistanceKm + egressRes.route.distanceKm,
    departureTime: new Date(departureTimeMs).toISOString(),
    arrivalTime: new Date(cursorMs).toISOString(),
    nextDepartureInMinutes: hasLiveDep ? accessMin + waitMin : null,
    transfers: 0,
    walkingMinutes: accessMin + egressMin,
    delayMinutes: liveSummary.delayMinutes,
    status: liveSummary.status,
    isLive: liveSummary.isLive,
    dataSource: liveSummary.dataSource,
    legs,
    steps,
    alerts: dedupeAlerts(legs),
    warnings,
    ...(fallbackGeometry ? { fallbackGeometry: true } : {}),
  };
}

async function buildRailPlannedRoute(
  candidate: RailItineraryCandidate,
  origin: LatLng,
  destination: LatLng,
  departureTimeMs: number,
  activeAlerts: TransitAlert[],
  signal?: AbortSignal
): Promise<PlannedRoute> {
  const [accessRes, egressRes] = await Promise.all([
    fetchWalkLegSafe(origin, candidate.fromStation.coordinate, signal),
    fetchWalkLegSafe(candidate.toStation.coordinate, destination, signal),
  ]);

  const accessMin =
    accessRes.route.distanceKm >= 0.04 ? Math.max(1, accessRes.route.durationMin) : 0;
  const egressMin =
    egressRes.route.distanceKm >= 0.04 ? Math.max(1, egressRes.route.durationMin) : 0;
  const arriveAtStopMs = departureTimeMs + accessMin * 60000;

  const boardingStop: TransitStop = {
    id: candidate.fromStation.id,
    name: candidate.fromStation.name,
    vehicleTypes: [candidate.vehicleType],
    lines: [candidate.line],
    coordinate: candidate.fromStation.coordinate,
    distanceKm: accessRes.route.distanceKm,
    source: 'metro_static',
  };
  const depResult = await fetchStopDepartures(boardingStop, {
    maxCount: 4,
    nowMs: arriveAtStopMs,
    signal,
  });
  const reachableDep =
    depResult.departures.find((d) => d.line === candidate.line && d.etaMinutes >= 0) ??
    depResult.departures[0];
  const hasLiveDep = Boolean(reachableDep?.isLive);
  const waitMin = hasLiveDep ? Math.max(0, reachableDep!.etaMinutes) : 0;

  let cursorMs = departureTimeMs;
  const legs: TransitLeg[] = [];
  const steps: TransitStep[] = [];
  const warnings: string[] = [];
  const fallbackGeometry = accessRes.fallback || egressRes.fallback;
  if (fallbackGeometry) warnings.push('routing_unavailable');

  if (accessMin > 0) {
    legs.push({
      id: `${candidate.id}-walk-access`,
      mode: 'walk',
      color: getTransitLegColor('walk'),
      fromName: 'Start',
      toName: candidate.fromStation.name,
      fromCoord: origin,
      toCoord: candidate.fromStation.coordinate,
      distanceKm: accessRes.route.distanceKm,
      durationMinutes: accessMin,
      departureTime: new Date(cursorMs).toISOString(),
      arrivalTime: new Date(cursorMs + accessMin * 60000).toISOString(),
      delayMinutes: null,
      status: 'unavailable',
      isLive: false,
      dataSource: 'unavailable',
      coordinates: accessRes.route.coordinates,
      alerts: [],
    });
    cursorMs += accessMin * 60000;
    steps.push(...routeStepsToTransitSteps(`${candidate.id}-ws`, 'walk', accessRes.route));
  }

  const boardMs = cursorMs + waitMin * 60000;
  const alightMs = boardMs + candidate.estimatedMinutes * 60000;
  const legIsLive = hasLiveDep;
  const legAlerts = matchAlertsForLeg(activeAlerts, candidate.vehicleType, candidate.line);

  legs.push({
    id: `${candidate.id}-rail`,
    mode: candidate.vehicleType,
    line: candidate.line,
    vehicleType: candidate.vehicleType,
    color: candidate.color,
    headsign: candidate.headsign,
    fromName: candidate.fromStation.name,
    toName: candidate.toStation.name,
    fromCoord: candidate.fromStation.coordinate,
    toCoord: candidate.toStation.coordinate,
    stops: candidate.stops,
    intermediateStops: candidate.stations.map((s) => ({
      id: s.id,
      name: s.name,
      coordinate: s.coordinate,
    })),
    distanceKm: candidate.distanceKm,
    durationMinutes: candidate.estimatedMinutes,
    ...(legIsLive
      ? {
          departureTime: new Date(boardMs).toISOString(),
          arrivalTime: new Date(alightMs).toISOString(),
          etaMinutes: waitMin,
        }
      : {}),
    delayMinutes: legIsLive ? reachableDep?.delayMinutes ?? null : null,
    status: legIsLive ? reachableDep?.status ?? 'live_gps' : 'unavailable',
    isLive: legIsLive,
    dataSource: legIsLive
      ? reachableDep?.dataSource ?? 'gtfs_rt_mkuran_live'
      : 'unavailable',
    coordinates: candidate.coordinates,
    alerts: legAlerts,
  });

  steps.push({
    id: `${candidate.id}-rail-step`,
    mode: candidate.vehicleType,
    instruction: `${candidate.vehicleType.toUpperCase()} ${candidate.line} w kierunku ${candidate.headsign}`,
    line: candidate.line,
    headsign: candidate.headsign,
    fromName: candidate.fromStation.name,
    toName: candidate.toStation.name,
    stopsCount: candidate.stops,
    distanceMeters: Math.round(candidate.distanceKm * 1000),
    durationMinutes: candidate.estimatedMinutes,
    coordinate: candidate.fromStation.coordinate,
  });

  cursorMs = alightMs;

  if (egressMin > 0) {
    legs.push({
      id: `${candidate.id}-walk-egress`,
      mode: 'walk',
      color: getTransitLegColor('walk'),
      fromName: candidate.toStation.name,
      toName: 'Cel',
      fromCoord: candidate.toStation.coordinate,
      toCoord: destination,
      distanceKm: egressRes.route.distanceKm,
      durationMinutes: egressMin,
      departureTime: new Date(cursorMs).toISOString(),
      arrivalTime: new Date(cursorMs + egressMin * 60000).toISOString(),
      delayMinutes: null,
      status: 'unavailable',
      isLive: false,
      dataSource: 'unavailable',
      coordinates: egressRes.route.coordinates,
      alerts: [],
    });
    cursorMs += egressMin * 60000;
    steps.push(...routeStepsToTransitSteps(`${candidate.id}-we`, 'walk', egressRes.route));
  }

  const totalDurationMinutes = Math.max(1, Math.round((cursorMs - departureTimeMs) / 60000));
  const liveSummary = summarizeRouteLiveStatus(legs);
  return {
    id: candidate.id,
    mode: 'transit',
    label: 'alternative',
    hasTransitLeg: true,
    hasLiveSchedule: liveSummary.hasLiveSchedule,
    badges: [candidate.line],
    totalDurationMinutes,
    totalDistanceKm:
      accessRes.route.distanceKm + candidate.distanceKm + egressRes.route.distanceKm,
    departureTime: new Date(departureTimeMs).toISOString(),
    arrivalTime: new Date(cursorMs).toISOString(),
    nextDepartureInMinutes: hasLiveDep ? accessMin + waitMin : null,
    transfers: 0,
    walkingMinutes: accessMin + egressMin,
    delayMinutes: liveSummary.delayMinutes,
    status: liveSummary.status,
    isLive: liveSummary.isLive,
    dataSource: liveSummary.dataSource,
    legs,
    steps,
    alerts: dedupeAlerts(legs),
    warnings,
    ...(fallbackGeometry ? { fallbackGeometry: true } : {}),
  };
}

export interface TransitGraphStop {
  id: string;
  name: string;
  coordinate: LatLng;
}

export interface TransitGraphLine {
  line: string;
  vehicleType: TransitVehicleType;
  color: string;
  avgMinutesPerStop: number;
  stops: TransitGraphStop[];
}

export interface GraphRideLeg {
  line: string;
  vehicleType: TransitVehicleType;
  color: string;
  headsign: string;
  fromStop: TransitGraphStop;
  toStop: TransitGraphStop;
  stops: TransitGraphStop[];
  coordinates: LatLng[];
  distanceKm: number;
  durationMinutes: number;
}

export interface MultiTransferItinerary {
  id: string;
  legs: GraphRideLeg[];
  transfers: number;
  estimatedTotalMin: number;
  accessWalkKm: number;
  egressWalkKm: number;
}

export const MAX_SUPPORTED_TRANSFERS = 5;
const DEFAULT_MAX_TRANSFER_WALK_KM = 0.42;

/**
 * Pure state-space Dijkstra router supporting 0..5 transfers across unified
 * Metro, Tram, SKM, and WKD corridors (or any custom synthetic line graph).
 */
export function findMultiTransferItineraries(
  origin: LatLng,
  destination: LatLng,
  lines: readonly TransitGraphLine[],
  options?: {
    maxTransfers?: number;
    maxAccessWalkKm?: number;
    maxTransferWalkKm?: number;
    maxResults?: number;
  }
): MultiTransferItinerary[] {
  if (!isValidLatLng(origin) || !isValidLatLng(destination) || lines.length === 0) {
    return [];
  }

  const maxTransfers = Math.max(
    0,
    Math.min(MAX_SUPPORTED_TRANSFERS, Math.round(options?.maxTransfers ?? MAX_SUPPORTED_TRANSFERS))
  );
  const maxAccessWalkKm = options?.maxAccessWalkKm ?? MAX_METRO_ACCESS_WALK_KM;
  const maxTransferWalkKm = options?.maxTransferWalkKm ?? DEFAULT_MAX_TRANSFER_WALK_KM;
  const maxResults = Math.max(1, Math.min(5, options?.maxResults ?? 2));

  // Build flat node occurrences: (lineIdx, stopIdx)
  interface Occ {
    idx: number;
    lineIdx: number;
    stopIdx: number;
    line: TransitGraphLine;
    stop: TransitGraphStop;
  }
  const occs: Occ[] = [];
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    for (let si = 0; si < line.stops.length; si++) {
      occs.push({ idx: occs.length, lineIdx: li, stopIdx: si, line, stop: line.stops[si] });
    }
  }
  if (occs.length === 0) return [];

  // Build adjacency list: ride edges along same line + walk transfer edges between different lines
  interface Edge {
    to: number;
    minutes: number;
    isTransfer: boolean;
    distanceKm: number;
  }
  const adj: Edge[][] = occs.map(() => []);

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const startIdx = occs.findIndex((o) => o.lineIdx === li && o.stopIdx === 0);
    if (startIdx < 0) continue;
    for (let si = 0; si < line.stops.length - 1; si++) {
      const a = startIdx + si;
      const b = a + 1;
      const distKm = getDistanceKm(line.stops[si].coordinate, line.stops[si + 1].coordinate);
      const speedKmh =
        line.vehicleType === 'metro'
          ? 34
          : line.vehicleType === 'skm' || line.vehicleType === 'wkd'
            ? 38
            : line.vehicleType === 'tram'
              ? TRAM_SPEED_KMH
              : BUS_SPEED_KMH;
      const distMins = (distKm * 1.18 / speedKmh) * 60;
      const mins = Math.max(1, line.avgMinutesPerStop, distMins);
      adj[a].push({ to: b, minutes: mins, isTransfer: false, distanceKm: distKm });
      adj[b].push({ to: a, minutes: mins, isTransfer: false, distanceKm: distKm });
    }
  }

  for (let i = 0; i < occs.length; i++) {
    for (let j = i + 1; j < occs.length; j++) {
      if (occs[i].lineIdx === occs[j].lineIdx) continue;
      const distKm = getDistanceKm(occs[i].stop.coordinate, occs[j].stop.coordinate);
      const sameStop = occs[i].stop.id === occs[j].stop.id;
      if (!sameStop && distKm > maxTransferWalkKm) continue;
      const walkMin = sameStop ? 0 : (distKm * 1.2 / WALK_SPEED_KMH) * 60;
      const transferMin = Math.max(TRANSFER_MINUTES, Math.round(walkMin + 2));
      adj[i].push({ to: j, minutes: transferMin, isTransfer: true, distanceKm: distKm });
      adj[j].push({ to: i, minutes: transferMin, isTransfer: true, distanceKm: distKm });
    }
  }

  // Dijkstra over state = occIdx * (maxTransfers + 1) + transfersUsed
  const stride = maxTransfers + 1;
  const totalStates = occs.length * stride;
  const distCost = new Float64Array(totalStates).fill(Infinity);
  const actualMin = new Float64Array(totalStates).fill(Infinity);
  const prevState = new Int32Array(totalStates).fill(-1);
  const visited = new Uint8Array(totalStates);

  // Small binary-ish min selection (graph is compact: <= ~250 occs * 6 = ~1500 states)
  const queue: { state: number; cost: number }[] = [];
  const startDists = occs.map((o) => getDistanceKm(origin, o.stop.coordinate));
  const endDists = occs.map((o) => getDistanceKm(destination, o.stop.coordinate));

  for (let i = 0; i < occs.length; i++) {
    if (startDists[i] > maxAccessWalkKm) continue;
    const walkMin = (startDists[i] * 1.25 / WALK_SPEED_KMH) * 60;
    // Penalize long access walks (>0.85 km, steeper >1.3 km) so a short bus/tram feeder beats a 20+ min walk
    const walkDiscomfort =
      startDists[i] > 1.3
        ? walkMin * 0.95
        : startDists[i] > 0.85
          ? walkMin * 0.55
          : 0;
    const state = i * stride;
    const cost = walkMin + walkDiscomfort + 3;
    if (cost < distCost[state]) {
      distCost[state] = cost;
      actualMin[state] = walkMin + 3;
      queue.push({ state, cost });
    }
  }

  if (queue.length === 0) return [];

  const bestGoals: { state: number; totalMin: number; transfers: number; cost: number }[] = [];

  while (queue.length > 0) {
    let minIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].cost < queue[minIdx].cost) minIdx = i;
    }
    const curr = queue.splice(minIdx, 1)[0];
    if (visited[curr.state]) continue;
    visited[curr.state] = 1;

    const nodeIdx = Math.floor(curr.state / stride);
    const transfersUsed = curr.state % stride;

    if (endDists[nodeIdx] <= maxAccessWalkKm) {
      const egressMin = (endDists[nodeIdx] * 1.25 / WALK_SPEED_KMH) * 60;
      const egressDiscomfort =
        endDists[nodeIdx] > 1.3
          ? egressMin * 0.95
          : endDists[nodeIdx] > 0.85
            ? egressMin * 0.55
            : 0;
      const totalMin = actualMin[curr.state] + egressMin;
      bestGoals.push({
        state: curr.state,
        totalMin,
        transfers: transfersUsed,
        cost: curr.cost + egressMin + egressDiscomfort,
      });
    }

    const edges = adj[nodeIdx];
    for (let e = 0; e < edges.length; e++) {
      const edge = edges[e];
      const nextTransfers = transfersUsed + (edge.isTransfer ? 1 : 0);
      if (nextTransfers > maxTransfers) continue;
      const nextState = edge.to * stride + nextTransfers;
      if (visited[nextState]) continue;

      const nextActual = actualMin[curr.state] + edge.minutes;
      // Mild preference for fewer transfers (+1.5 min virtual penalty per transfer)
      const nextCost = curr.cost + edge.minutes + (edge.isTransfer ? 1.5 : 0);
      if (nextCost < distCost[nextState]) {
        distCost[nextState] = nextCost;
        actualMin[nextState] = nextActual;
        prevState[nextState] = curr.state;
        queue.push({ state: nextState, cost: nextCost });
      }
    }
  }

  if (bestGoals.length === 0) return [];
  bestGoals.sort((a, b) => a.cost - b.cost || a.transfers - b.transfers);

  const seenSignatures = new Set<string>();
  const itineraries: MultiTransferItinerary[] = [];

  for (const goal of bestGoals) {
    if (itineraries.length >= maxResults) break;

    const chain: number[] = [];
    let s = goal.state;
    while (s !== -1) {
      chain.push(Math.floor(s / stride));
      s = prevState[s];
    }
    chain.reverse();
    if (chain.length < 2) continue;

    // Group consecutive nodes on the same line into ride legs.
    // Reject any path with a 1-node phantom transfer hop (boarding a line for 0 stops
    // just to transfer back) or any repeated line (e.g. M1 -> M1 self-transfer).
    const legs: GraphRideLeg[] = [];
    const usedLineKeys = new Set<string>();
    let invalidPath = false;
    let group: Occ[] = [occs[chain[0]]];
    const flushGroup = () => {
      if (group.length < 2) {
        invalidPath = true;
        return;
      }
      const first = group[0];
      const last = group[group.length - 1];
      const lineKey = `${first.line.vehicleType}:${first.line.line.toUpperCase()}`;
      if (usedLineKeys.has(lineKey)) {
        invalidPath = true;
        return;
      }
      usedLineKeys.add(lineKey);
      const lineStops = first.line.stops;
      const forward = last.stopIdx >= first.stopIdx;
      const headsign = forward
        ? lineStops[lineStops.length - 1].name
        : lineStops[0].name;
      const coordinates = group.map((g) => g.stop.coordinate);
      let distanceKm = 0;
      for (let i = 1; i < coordinates.length; i++) {
        distanceKm += getDistanceKm(coordinates[i - 1], coordinates[i]);
      }
      const speedKmh =
        first.line.vehicleType === 'metro'
          ? 34
          : first.line.vehicleType === 'skm' || first.line.vehicleType === 'wkd'
            ? 38
            : first.line.vehicleType === 'tram'
              ? TRAM_SPEED_KMH
              : BUS_SPEED_KMH;
      const distDurationMin = (distanceKm * 1.18 / speedKmh) * 60;
      legs.push({
        line: first.line.line,
        vehicleType: first.line.vehicleType,
        color: first.line.color,
        headsign,
        fromStop: first.stop,
        toStop: last.stop,
        stops: group.map((g) => g.stop),
        coordinates,
        distanceKm,
        durationMinutes: Math.max(
          1,
          Math.round(
            Math.max((group.length - 1) * first.line.avgMinutesPerStop, distDurationMin)
          )
        ),
      });
    };

    for (let i = 1; i < chain.length; i++) {
      const nextOcc = occs[chain[i]];
      if (nextOcc.lineIdx === group[0].lineIdx) {
        group.push(nextOcc);
      } else {
        flushGroup();
        if (invalidPath) break;
        group = [nextOcc];
      }
    }
    if (!invalidPath) {
      flushGroup();
    }

    if (invalidPath || legs.length === 0) continue;
    // Reject nonsensical multi-leg detours where the final transit leg takes the rider
    // further away from the destination than its boarding stop.
    if (legs.length >= 2) {
      const lastLeg = legs[legs.length - 1];
      const boardToDest = getDistanceKm(lastLeg.fromStop.coordinate, destination);
      const alightToDest = getDistanceKm(lastLeg.toStop.coordinate, destination);
      if (alightToDest > boardToDest + 0.15) continue;
    }
    // Never emit multi-hour detours when a much faster itinerary already exists
    if (
      itineraries.length > 0 &&
      goal.totalMin > Math.max(itineraries[0].estimatedTotalMin * 1.55, itineraries[0].estimatedTotalMin + 20)
    ) {
      continue;
    }
    // Deduplicate by line sequence so we don't emit near-identical stop variants of the same line chain
    const lineChainSig = legs.map((l) => `${l.vehicleType}:${l.line}`).join('->');
    const signature = `${lineChainSig}|${legs[0].fromStop.id}->${legs[legs.length - 1].toStop.id}`;
    if (seenSignatures.has(signature) || seenSignatures.has(lineChainSig)) continue;
    seenSignatures.add(signature);
    seenSignatures.add(lineChainSig);

    itineraries.push({
      id: `graph-${legs.map((l) => l.line).join('-')}-${legs[0].fromStop.id}-${legs[legs.length - 1].toStop.id}`,
      legs,
      transfers: Math.max(0, legs.length - 1),
      estimatedTotalMin: Math.max(1, Math.round(goal.totalMin)),
      accessWalkKm: startDists[chain[0]],
      egressWalkKm: endDists[chain[chain.length - 1]],
    });
  }

  return itineraries;
}

function buildUnifiedWarsawLines(
  allowType: (vt: TransitVehicleType) => boolean
): TransitGraphLine[] {
  const lines: TransitGraphLine[] = [];

  if (allowType('metro')) {
    for (const id of ['M1', 'M2'] as const) {
      const meta = getMetroLine(id);
      lines.push({
        line: meta.id,
        vehicleType: 'metro',
        color: meta.color,
        avgMinutesPerStop: meta.avgMinutesPerStop,
        stops: meta.stations.map((s) => ({
          id: s.id,
          name: s.name,
          coordinate: s.coordinate,
        })),
      });
    }
  }

  if (allowType('tram')) {
    for (const tramLine of WARSAW_TRAM_LINES) {
      lines.push({
        line: tramLine.line,
        vehicleType: 'tram',
        color: tramLine.color,
        avgMinutesPerStop: tramLine.avgMinutesPerStop,
        stops: tramLine.stops,
      });
    }
  }

  if (allowType('bus')) {
    for (const busLine of WARSAW_BUS_LINES) {
      lines.push({
        line: busLine.line,
        vehicleType: 'bus',
        color: busLine.color,
        avgMinutesPerStop: busLine.avgMinutesPerStop,
        stops: busLine.stops,
      });
    }
  }

  for (const rail of WARSAW_RAIL_CORRIDORS) {
    if (!allowType(rail.vehicleType)) continue;
    lines.push({
      line: rail.line,
      vehicleType: rail.vehicleType,
      color: rail.color,
      avgMinutesPerStop: rail.avgMinutesPerStop,
      stops: rail.stations,
    });
  }

  return lines;
}

async function buildGraphPlannedRoute(
  itinerary: MultiTransferItinerary,
  origin: LatLng,
  destination: LatLng,
  departureTimeMs: number,
  activeAlerts: TransitAlert[],
  signal?: AbortSignal
): Promise<PlannedRoute> {
  const firstLeg = itinerary.legs[0];
  const lastLeg = itinerary.legs[itinerary.legs.length - 1];

  const [accessRes, egressRes, legGeoms] = await Promise.all([
    fetchWalkLegSafe(origin, firstLeg.fromStop.coordinate, signal),
    fetchWalkLegSafe(lastLeg.toStop.coordinate, destination, signal),
    Promise.all(
      itinerary.legs.map((ride) => {
        if (ride.vehicleType === 'tram' || ride.vehicleType === 'bus') {
          return fetchSurfaceRouteGeometry(
            ride.vehicleType,
            ride.fromStop.coordinate,
            ride.toStop.coordinate,
            {
              line: ride.line,
              intermediateStops: ride.stops.slice(1, -1).map((s) => s.coordinate),
              signal,
            }
          ).catch(() => null);
        }
        return Promise.resolve(null);
      })
    ),
  ]);

  const accessMin =
    accessRes.route.distanceKm >= 0.04 ? Math.max(1, accessRes.route.durationMin) : 0;
  const egressMin =
    egressRes.route.distanceKm >= 0.04 ? Math.max(1, egressRes.route.durationMin) : 0;

  const boardingStop: TransitStop = {
    id: firstLeg.fromStop.id,
    name: firstLeg.fromStop.name,
    vehicleTypes: [firstLeg.vehicleType],
    lines: [firstLeg.line],
    coordinate: firstLeg.fromStop.coordinate,
    distanceKm: accessRes.route.distanceKm,
    source: 'metro_static',
  };
  const arriveAtStopMs = departureTimeMs + accessMin * 60000;
  const depResult = await fetchStopDepartures(boardingStop, {
    maxCount: 4,
    nowMs: arriveAtStopMs,
    signal,
  });
  const reachableDep =
    depResult.departures.find((d) => d.line === firstLeg.line && d.etaMinutes >= 0) ??
    depResult.departures[0];

  let cursorMs = departureTimeMs;
  let walkingMinutes = 0;
  let totalDistanceKm = 0;
  const legs: TransitLeg[] = [];
  const steps: TransitStep[] = [];
  const warnings: string[] = [];
  const fallbackGeometry = accessRes.fallback || egressRes.fallback;
  if (fallbackGeometry) warnings.push('routing_unavailable');

  // 1. Access walk
  if (accessMin > 0) {
    legs.push({
      id: `${itinerary.id}-walk-access`,
      mode: 'walk',
      color: getTransitLegColor('walk'),
      fromName: 'Start',
      toName: firstLeg.fromStop.name,
      fromCoord: origin,
      toCoord: firstLeg.fromStop.coordinate,
      distanceKm: accessRes.route.distanceKm,
      durationMinutes: accessMin,
      departureTime: new Date(cursorMs).toISOString(),
      arrivalTime: new Date(cursorMs + accessMin * 60000).toISOString(),
      delayMinutes: null,
      status: 'unavailable',
      isLive: false,
      dataSource: 'unavailable',
      coordinates: accessRes.route.coordinates,
      alerts: [],
    });
    cursorMs += accessMin * 60000;
    walkingMinutes += accessMin;
    totalDistanceKm += accessRes.route.distanceKm;
    steps.push(...routeStepsToTransitSteps(`${itinerary.id}-ws`, 'walk', accessRes.route));
  }

  let nextDepartureInMinutes: number | null = null;

  // 2. Transit legs + walk transfers (supports 0..5 transfers) — NO fake headway wait times!
  for (let i = 0; i < itinerary.legs.length; i++) {
    const ride = itinerary.legs[i];
    const isFirst = i === 0;
    const hasLiveDep = isFirst && Boolean(reachableDep?.isLive);
    const waitMin = hasLiveDep ? Math.max(0, reachableDep!.etaMinutes) : 0;
    if (isFirst && hasLiveDep) {
      nextDepartureInMinutes = accessMin + waitMin;
    }

    const boardMs = cursorMs + waitMin * 60000;
    const alightMs = boardMs + ride.durationMinutes * 60000;
    const legAlerts = matchAlertsForLeg(activeAlerts, ride.vehicleType, ride.line);

    legs.push({
      id: `${itinerary.id}-leg-${i}-${ride.line}`,
      mode: ride.vehicleType,
      line: ride.line,
      vehicleType: ride.vehicleType,
      color: ride.color,
      headsign: ride.headsign,
      fromName: ride.fromStop.name,
      toName: ride.toStop.name,
      fromCoord: ride.fromStop.coordinate,
      toCoord: ride.toStop.coordinate,
      stops: Math.max(1, ride.stops.length - 1),
      intermediateStops: ride.stops.map((s) => ({
        id: s.id,
        name: s.name,
        coordinate: s.coordinate,
      })),
      distanceKm: ride.distanceKm,
      durationMinutes: ride.durationMinutes,
      departureTime: new Date(boardMs).toISOString(),
      arrivalTime: new Date(alightMs).toISOString(),
      ...(hasLiveDep ? { etaMinutes: waitMin } : {}),
      delayMinutes: hasLiveDep ? reachableDep?.delayMinutes ?? null : null,
      status: hasLiveDep ? reachableDep?.status ?? 'live_gps' : 'unavailable',
      isLive: hasLiveDep,
      dataSource: hasLiveDep
        ? reachableDep?.dataSource ?? 'gtfs_rt_mkuran_live'
        : 'unavailable',
      coordinates:
        legGeoms[i]?.isRealGeometry && legGeoms[i]!.coordinates.length >= 2
          ? legGeoms[i]!.coordinates
          : ride.coordinates,
      alerts: legAlerts,
    });

    const modeLabel =
      ride.vehicleType === 'metro'
        ? 'Metro'
        : ride.vehicleType === 'tram'
          ? 'Tramwaj'
          : ride.vehicleType === 'skm'
            ? 'SKM'
            : ride.vehicleType === 'wkd'
              ? 'WKD'
              : 'Autobus';
    steps.push({
      id: `${itinerary.id}-step-${i}`,
      mode: ride.vehicleType,
      instruction: `${modeLabel} ${ride.line} w kierunku ${ride.headsign}`,
      line: ride.line,
      headsign: ride.headsign,
      fromName: ride.fromStop.name,
      toName: ride.toStop.name,
      stopsCount: Math.max(1, ride.stops.length - 1),
      distanceMeters: Math.round(ride.distanceKm * 1000),
      durationMinutes: ride.durationMinutes,
      coordinate: ride.fromStop.coordinate,
    });

    totalDistanceKm += ride.distanceKm;
    cursorMs = alightMs;

    if (i < itinerary.legs.length - 1) {
      const nextRide = itinerary.legs[i + 1];
      const tDistKm = getDistanceKm(ride.toStop.coordinate, nextRide.fromStop.coordinate);
      const tMin = Math.max(TRANSFER_MINUTES, Math.round((tDistKm * 1.2 / WALK_SPEED_KMH) * 60 + 2));
      if (tDistKm >= 0.03) {
        legs.push({
          id: `${itinerary.id}-xfer-${i}`,
          mode: 'walk',
          color: getTransitLegColor('walk'),
          fromName: ride.toStop.name,
          toName: nextRide.fromStop.name,
          fromCoord: ride.toStop.coordinate,
          toCoord: nextRide.fromStop.coordinate,
          distanceKm: tDistKm,
          durationMinutes: tMin,
          departureTime: new Date(cursorMs).toISOString(),
          arrivalTime: new Date(cursorMs + tMin * 60000).toISOString(),
          delayMinutes: null,
          status: 'unavailable',
          isLive: false,
          dataSource: 'unavailable',
          coordinates: [ride.toStop.coordinate, nextRide.fromStop.coordinate],
          alerts: [],
        });
        walkingMinutes += tMin;
        totalDistanceKm += tDistKm;
      }
      steps.push({
        id: `${itinerary.id}-transfer-${i}`,
        mode: 'walk',
        instruction: `Przesiadka: ${ride.toStop.name} → ${nextRide.fromStop.name}`,
        fromName: ride.toStop.name,
        toName: nextRide.fromStop.name,
        distanceMeters: Math.max(50, Math.round(tDistKm * 1000)),
        durationMinutes: tMin,
        coordinate: ride.toStop.coordinate,
      });
      cursorMs += tMin * 60000;
    }
  }

  // 3. Egress walk
  if (egressMin > 0) {
    legs.push({
      id: `${itinerary.id}-walk-egress`,
      mode: 'walk',
      color: getTransitLegColor('walk'),
      fromName: lastLeg.toStop.name,
      toName: 'Cel',
      fromCoord: lastLeg.toStop.coordinate,
      toCoord: destination,
      distanceKm: egressRes.route.distanceKm,
      durationMinutes: egressMin,
      departureTime: new Date(cursorMs).toISOString(),
      arrivalTime: new Date(cursorMs + egressMin * 60000).toISOString(),
      delayMinutes: null,
      status: 'unavailable',
      isLive: false,
      dataSource: 'unavailable',
      coordinates: egressRes.route.coordinates,
      alerts: [],
    });
    cursorMs += egressMin * 60000;
    walkingMinutes += egressMin;
    totalDistanceKm += egressRes.route.distanceKm;
    steps.push(...routeStepsToTransitSteps(`${itinerary.id}-we`, 'walk', egressRes.route));
  }

  const totalDurationMinutes = Math.max(1, Math.round((cursorMs - departureTimeMs) / 60000));
  const liveSummary = summarizeRouteLiveStatus(legs);
  return {
    id: itinerary.id,
    mode: 'transit',
    label: 'alternative',
    hasTransitLeg: true,
    hasLiveSchedule: liveSummary.hasLiveSchedule,
    badges: itinerary.legs.map((l) => l.line),
    totalDurationMinutes,
    totalDistanceKm,
    departureTime: new Date(departureTimeMs).toISOString(),
    arrivalTime: new Date(cursorMs).toISOString(),
    nextDepartureInMinutes,
    transfers: itinerary.transfers,
    walkingMinutes,
    delayMinutes: liveSummary.delayMinutes,
    status: liveSummary.status,
    isLive: liveSummary.isLive,
    dataSource: liveSummary.dataSource,
    legs,
    steps,
    alerts: dedupeAlerts(legs),
    warnings,
    ...(fallbackGeometry ? { fallbackGeometry: true } : {}),
  };
}

/**
 * Plans multimodal routes between `origin` and `destination` for Warsaw.
 * Supports optional `preferredVehicleTypes` filter (`metro | tram | bus | skm | wkd`).
 * Supports 0..5 transfers across unified Metro, Tram, SKM, and WKD corridors.
 * Guarantees deterministic sorting and at most ONE `'fastest'` label.
 */
export async function planRoutes(
  origin: LatLng,
  destination: LatLng,
  mode: TravelMode,
  options?: PlanRoutesOptions
): Promise<PlannedRoute[]> {
  if (!isValidLatLng(origin) || !isValidLatLng(destination)) {
    throw new RoutingError('NO_ROUTE', 'Invalid origin or destination coordinates');
  }
  if (options?.signal?.aborted) {
    throw createAbortError();
  }

  const departureTimeMs = options?.departureTimeMs ?? Date.now();
  const maxOptions = Math.max(1, Math.min(8, options?.maxOptions ?? 6));
  const effectiveMaxTransfers =
    typeof options?.maxTransfers === 'number' && Number.isFinite(options.maxTransfers)
      ? Math.max(0, Math.min(MAX_SUPPORTED_TRANSFERS, Math.round(options.maxTransfers)))
      : MAX_SUPPORTED_TRANSFERS;
  const routePreference: TransitRoutePreference = options?.routePreference ?? 'fastest';

  if (mode !== 'transit') {
    const route = await buildSingleModeRoute(
      origin,
      destination,
      mode,
      departureTimeMs,
      options?.signal
    );
    return [route];
  }

  const preferredSet =
    options?.preferredVehicleTypes && options.preferredVehicleTypes.length > 0
      ? new Set<TransitVehicleType>(options.preferredVehicleTypes)
      : null;
  const allowType = (vt: TransitVehicleType) => !preferredSet || preferredSet.has(vt);

  // 1. Live GTFS RAPTOR router via optional HTTPS proxy (/v1/plan) — real stop_times & live GPS delays
  const proxyUrl = getConfiguredZtmProxyUrl();
  if (proxyUrl) {
    const params = new URLSearchParams({
      fromLat: origin.latitude.toFixed(5),
      fromLon: origin.longitude.toFixed(5),
      toLat: destination.latitude.toFixed(5),
      toLon: destination.longitude.toFixed(5),
      mode: 'transit',
      departureMs: String(departureTimeMs),
      maxOptions: String(maxOptions),
      maxTransfers: String(effectiveMaxTransfers),
    });
    if (preferredSet) {
      params.set('types', Array.from(preferredSet).join(','));
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 7000);
    const onExternalAbort = () => controller.abort();
    options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const [planRes, alertsRes] = await Promise.all([
        fetch(`${proxyUrl}/v1/plan?${params.toString()}`, {
          signal: controller.signal,
          redirect: 'error',
          headers: { Accept: 'application/json', 'User-Agent': 'LocalWalkApp/1.0' },
        }),
        options?.includeAlerts === false
          ? Promise.resolve(null)
          : fetchWtpServiceAlerts({ signal: options?.signal }).catch(() => null),
      ]);

      if (planRes.ok) {
        const json = (await planRes.json()) as { routes?: unknown };
        const rawRoutes = Array.isArray(json?.routes) ? json.routes : [];
        const liveAlerts = alertsRes?.active ?? [];
        const validRoutes: PlannedRoute[] = [];

        for (const item of rawRoutes) {
          if (!item || typeof item !== 'object') continue;
          const r = item as PlannedRoute;
          if (!r.id || !Array.isArray(r.legs) || r.legs.length === 0) continue;
          if (!Number.isFinite(r.totalDurationMinutes)) continue;
          const rHasTransit = r.legs.some(
            (l) => l.mode !== 'walk' && l.mode !== 'bicycle' && l.mode !== 'driving'
          );
          if (rHasTransit && r.transfers > effectiveMaxTransfers) continue;

          const enrichedLegs = r.legs.map((leg) => ({
            ...leg,
            alerts:
              leg.vehicleType
                ? matchAlertsForLeg(liveAlerts, leg.vehicleType, leg.line)
                : [],
          }));
          validRoutes.push({
            ...r,
            hasTransitLeg: enrichedLegs.some(
              (l) => l.mode !== 'walk' && l.mode !== 'bicycle' && l.mode !== 'driving'
            ),
            hasLiveSchedule: true,
            legs: enrichedLegs,
            alerts: dedupeAlerts(enrichedLegs),
          });
        }

        if (validRoutes.length > 0) {
          const enrichedProxy = validRoutes.map((r) =>
            enrichRouteTimingAndRisk(r, departureTimeMs)
          );
          if (routePreference === 'avoid_disruptions') {
            enrichedProxy.sort(
              (a, b) =>
                (a.alerts.length > 0 ? 1 : 0) - (b.alerts.length > 0 ? 1 : 0) ||
                a.totalDurationMinutes - b.totalDurationMinutes
            );
          } else if (routePreference === 'least_walking') {
            enrichedProxy.sort(
              (a, b) =>
                a.walkingMinutes - b.walkingMinutes ||
                a.totalDurationMinutes - b.totalDurationMinutes
            );
          }
          const sliced = enrichedProxy.slice(0, maxOptions);
          applyComparisonInsights(sliced, routePreference);
          return sliced;
        }
      }
    } catch {
      if (options?.signal?.aborted) throw createAbortError();
      // Fall through to local SQLite GTFS / static topology + keyless live GPS enrichment
    } finally {
      clearTimeout(timeoutId);
      options?.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  // 2. On-device SQLite GTFS RAPTOR router (0..5 transfers) + live vehicles.pb GPS delay overlay
  const straightKm = getDistanceKm(origin, destination);
  const fetchTransitData = straightKm >= 0.65;
  let prefetchedAlerts: Awaited<ReturnType<typeof fetchWtpServiceAlerts>> | null = null;
  let alertsAlreadyFetched = false;

  if (fetchTransitData && hasLocalGtfsDb()) {
    const [localAlertsRes, localVehiclesRes] = await Promise.all([
      options?.includeAlerts === false
        ? Promise.resolve(null)
        : fetchWtpServiceAlerts({ signal: options?.signal }).catch(() => null),
      fetchLiveVehicles({
        near: origin,
        radiusKm: Math.max(6, Math.min(20, straightKm + 2)),
        maxCount: 180,
        signal: options?.signal,
      }).catch(() => null),
    ]);
    if (options?.signal?.aborted) {
      throw createAbortError();
    }
    prefetchedAlerts = localAlertsRes;
    alertsAlreadyFetched = options?.includeAlerts !== false;

    const localSqliteRoutes = await withLocalGtfsDb(async (db) => {
      const enriched =
        localVehiclesRes && localVehiclesRes.vehicles.length > 0
          ? await enrichVehiclesWithLocalGtfs(db, localVehiclesRes.vehicles)
          : null;
      return planLocalGtfsRoutes(db, origin, destination, {
        departureMs: departureTimeMs,
        preferredVehicleTypes: preferredSet ? Array.from(preferredSet) : undefined,
        maxTransfers: effectiveMaxTransfers,
        maxOptions,
        routePreference,
        tripDelayMap: enriched?.tripDelayMap,
      });
    });

    if (localSqliteRoutes && localSqliteRoutes.length > 0) {
      const liveAlerts = localAlertsRes?.active ?? [];
      const enrichedLocal = localSqliteRoutes.map((route) => {
        const enrichedLegs = route.legs.map((leg) => ({
          ...leg,
          alerts: leg.vehicleType
            ? matchAlertsForLeg(liveAlerts, leg.vehicleType, leg.line)
            : [],
        }));
        return enrichRouteTimingAndRisk(
          {
            ...route,
            legs: enrichedLegs,
            alerts: dedupeAlerts(enrichedLegs),
          },
          departureTimeMs
        );
      });

      const localScore = (r: PlannedRoute): number => {
        const alertPen =
          r.alerts.length > 0
            ? routePreference === 'avoid_disruptions'
              ? 45
              : 8
            : 0;
        if (routePreference === 'least_walking') {
          return r.walkingMinutes * 3 + r.totalDurationMinutes * 0.5 + alertPen;
        }
        return r.totalDurationMinutes + alertPen;
      };
      enrichedLocal.sort(
        (a, b) =>
          localScore(a) - localScore(b) ||
          a.totalDurationMinutes - b.totalDurationMinutes ||
          a.transfers - b.transfers
      );
      for (const r of enrichedLocal) {
        if (r.hasTransitLeg) r.label = 'alternative';
      }
      if (enrichedLocal[0]?.hasTransitLeg) {
        enrichedLocal[0].label = 'fastest';
        const fewest = enrichedLocal.find(
          (r) =>
            r.id !== enrichedLocal[0].id &&
            r.hasTransitLeg &&
            r.transfers < enrichedLocal[0].transfers
        );
        if (fewest) fewest.label = 'fewest_transfers';
      }
      applyComparisonInsights(enrichedLocal, routePreference);
      return enrichedLocal;
    }
  }

  const needsOverpassStops =
    fetchTransitData && (allowType('tram') || allowType('bus'));
  const stopRadiusMeters = preferredSet?.has('tram') ? 1500 : 900;

  const [alertsSnapshot, originStops, destStops, walkBaseline] = await Promise.all([
    !fetchTransitData || options?.includeAlerts === false
      ? Promise.resolve(null)
      : alertsAlreadyFetched
        ? Promise.resolve(prefetchedAlerts)
        : fetchWtpServiceAlerts({ signal: options?.signal }).catch(() => null),
    !needsOverpassStops || options?.includeNearbyStops === false
      ? Promise.resolve([] as TransitStop[])
      : findNearbyTransitStops(origin, {
          radiusMeters: stopRadiusMeters,
          limit: 12,
          signal: options?.signal,
        }).catch(() => [] as TransitStop[]),
    !needsOverpassStops || options?.includeNearbyStops === false
      ? Promise.resolve([] as TransitStop[])
      : findNearbyTransitStops(destination, {
          radiusMeters: stopRadiusMeters,
          limit: 12,
          signal: options?.signal,
        }).catch(() => [] as TransitStop[]),
    buildSingleModeRoute(origin, destination, 'walking', departureTimeMs, options?.signal),
  ]);

  const activeAlerts = alertsSnapshot?.active ?? [];
  const planned: PlannedRoute[] = [];

  if (fetchTransitData) {
    const builderTasks: Promise<PlannedRoute | null>[] = [];

    // 1. Unified multi-transfer graph (Metro + Curated Warsaw Tram + SKM/WKD, 0..5 transfers)
    const unifiedLines = buildUnifiedWarsawLines(allowType);
    if (unifiedLines.length > 0) {
      const graphItineraries = findMultiTransferItineraries(
        origin,
        destination,
        unifiedLines,
        { maxTransfers: effectiveMaxTransfers, maxResults: 4 }
      );
      for (const itin of graphItineraries) {
        builderTasks.push(
          buildGraphPlannedRoute(
            itin,
            origin,
            destination,
            departureTimeMs,
            activeAlerts,
            options?.signal
          )
        );
      }
    }

    // 2. Metro-specific itineraries (direct + Świętokrzyska transfer)
    if (allowType('metro')) {
      const metroCandidates = findMetroItineraries(origin, destination)
        .filter((cand) => cand.transfers <= effectiveMaxTransfers)
        .slice(0, 2);
      for (const cand of metroCandidates) {
        if (
          preferredSet ||
          cand.estimatedTotalMin <= walkBaseline.totalDurationMinutes * 1.15 ||
          straightKm >= 2.0
        ) {
          builderTasks.push(
            buildMetroPlannedRoute(
              cand,
              origin,
              destination,
              departureTimeMs,
              activeAlerts,
              options?.signal
            )
          );
        }
      }
    }

    // 3. Supplementary Overpass Tram route (Overpass track geometry -> OSRM road fallback)
    if (allowType('tram') && originStops.length > 0 && destStops.length > 0) {
      builderTasks.push(
        buildSurfaceTransitRoute(
          origin,
          destination,
          originStops,
          destStops,
          departureTimeMs,
          activeAlerts,
          'tram',
          options?.signal
        )
      );
    }

    // 4. Dedicated Bus route (OSRM road/bridge geometry)
    if (allowType('bus') && originStops.length > 0 && destStops.length > 0) {
      builderTasks.push(
        buildSurfaceTransitRoute(
          origin,
          destination,
          originStops,
          destStops,
          departureTimeMs,
          activeAlerts,
          'bus',
          options?.signal
        )
      );
    }

    // 5. SKM / WKD rail corridor itineraries
    const railTypes: TransitVehicleType[] = [];
    if (allowType('skm')) railTypes.push('skm');
    if (allowType('wkd')) railTypes.push('wkd');
    if (railTypes.length > 0) {
      const railCandidates = findRailItineraries(origin, destination, railTypes).slice(0, 2);
      for (const railCand of railCandidates) {
        if (
          preferredSet ||
          railCand.estimatedTotalMin <= walkBaseline.totalDurationMinutes * 1.2 ||
          straightKm >= 2.5
        ) {
          builderTasks.push(
            buildRailPlannedRoute(
              railCand,
              origin,
              destination,
              departureTimeMs,
              activeAlerts,
              options?.signal
            )
          );
        }
      }
    }

    const builtResults = await Promise.all(builderTasks);
    for (const r of builtResults) {
      if (r && (!r.hasTransitLeg || r.transfers <= effectiveMaxTransfers)) {
        planned.push(r);
      }
    }
  }

  // Include walk-only alternative only when showing all modes, or when no matching transit option exists
  const includeWalkAlt = !preferredSet || planned.length === 0;
  const walkAlt: PlannedRoute = {
    ...walkBaseline,
    id: 'transit-walk-only',
    mode: 'transit',
    label: 'walk_only',
    hasTransitLeg: false,
    hasLiveSchedule: false,
  };
  if (includeWalkAlt) {
    planned.push(walkAlt);
  }

  // Defensive sanity filter: reject any route that repeats the same transit line
  // (e.g. nonsensical M1 -> M1 self-transfer) and deduplicate by exact leg signature.
  const hasRepeatedTransitLine = (r: PlannedRoute): boolean => {
    const seen = new Set<string>();
    for (const l of r.legs) {
      if (l.mode === 'walk' || l.mode === 'bicycle' || l.mode === 'driving') continue;
      if (!l.line) continue;
      const k = `${l.mode}:${l.line.trim().toUpperCase()}`;
      if (seen.has(k)) return true;
      seen.add(k);
    }
    return false;
  };

  const uniqueMap = new Map<string, PlannedRoute>();
  for (const r of planned) {
    if (r.hasTransitLeg && hasRepeatedTransitLine(r)) continue;
    const legSig = r.legs
      .filter((l) => l.mode !== 'walk')
      .map((l) => `${l.mode}:${l.line ?? ''}:${l.fromName}->${l.toName}`)
      .join('|');
    const key = legSig ? `${r.mode}:${legSig}` : r.id;
    const prev = uniqueMap.get(key);
    if (!prev || r.totalDurationMinutes < prev.totalDurationMinutes) {
      uniqueMap.set(key, r);
    }
  }
  const uniqueRaw = Array.from(uniqueMap.values()).map((r) =>
    enrichRouteTimingAndRisk(r, departureTimeMs)
  );

  // In transit mode, a real walk (>= 0.75 km and >= 10 min) should never outrank a reasonable tram/bus/metro route.
  const preferTransitOverWalk =
    straightKm >= 0.75 && walkBaseline.totalDurationMinutes >= 10;
  const comfortScore = (r: PlannedRoute): number => {
    if (!r.hasTransitLeg) {
      return (
        r.totalDurationMinutes +
        (preferTransitOverWalk
          ? Math.max(15, Math.round(r.walkingMinutes * 0.9))
          : 0)
      );
    }
    const disruptionPenalty =
      r.alerts.length > 0
        ? routePreference === 'avoid_disruptions'
          ? 45
          : 8
        : 0;
    if (routePreference === 'least_walking') {
      return r.walkingMinutes * 3 + r.totalDurationMinutes * 0.5 + disruptionPenalty;
    }
    return (
      r.totalDurationMinutes +
      (r.walkingMinutes > 14 ? (r.walkingMinutes - 14) * 0.65 : 0) +
      disruptionPenalty
    );
  };

  const compareTransitRoutes = (a: PlannedRoute, b: PlannedRoute): number => {
    if (preferTransitOverWalk && a.hasTransitLeg !== b.hasTransitLeg) {
      const transitRoute = a.hasTransitLeg ? a : b;
      const walkRoute = a.hasTransitLeg ? b : a;
      const maxReasonableVsWalk = Math.max(
        walkRoute.totalDurationMinutes + 15,
        Math.round(walkRoute.totalDurationMinutes * 1.45)
      );
      if (transitRoute.totalDurationMinutes <= maxReasonableVsWalk) {
        return a.hasTransitLeg ? -1 : 1;
      }
    }
    return (
      comfortScore(a) - comfortScore(b) ||
      a.totalDurationMinutes - b.totalDurationMinutes ||
      a.transfers - b.transfers ||
      a.walkingMinutes - b.walkingMinutes
    );
  };

  uniqueRaw.sort(compareTransitRoutes);

  // Drop strictly dominated multi-transfer routes (more transfers + slower without saving
  // meaningful walking) and absurdly slow detours (e.g. 2-3h routes when a 50m route exists).
  const fastestTransitDuration =
    uniqueRaw.find((r) => r.hasTransitLeg)?.totalDurationMinutes ?? Infinity;
  const maxReasonableTransitMin = Number.isFinite(fastestTransitDuration)
    ? Math.max(Math.round(fastestTransitDuration * 1.65), fastestTransitDuration + 25)
    : Infinity;

  const unique: PlannedRoute[] = [];
  for (const r of uniqueRaw) {
    if (r.hasTransitLeg && r.totalDurationMinutes > maxReasonableTransitMin) {
      continue;
    }
    if (r.hasTransitLeg && r.transfers > 0) {
      const dominated = unique.some(
        (better) =>
          better.hasTransitLeg &&
          better.transfers < r.transfers &&
          r.totalDurationMinutes >= better.totalDurationMinutes + 3 &&
          r.walkingMinutes >= better.walkingMinutes - 4
      );
      if (dominated) continue;
    }
    unique.push(r);
  }

  // Reset all non-walk_only transit labels before deterministic post-sort assignment
  for (const r of unique) {
    if (r.hasTransitLeg) {
      r.label = 'alternative';
    }
  }

  // Assign 'fastest' ONLY to unique[0] (if it's a public transit route)
  // Assign 'fewest_transfers' ONLY to at most one OTHER transit route with fewer transfers
  const fastestTransit = unique[0]?.hasTransitLeg ? unique[0] : null;
  if (fastestTransit) {
    fastestTransit.label = 'fastest';
    const fewest = unique.find(
      (r) =>
        r.id !== fastestTransit.id &&
        r.hasTransitLeg &&
        r.transfers < fastestTransit.transfers
    );
    if (fewest) {
      fewest.label = 'fewest_transfers';
    }
  }

  let trimmed: PlannedRoute[];
  if (unique.length <= maxOptions) {
    trimmed = unique;
  } else if (!preferredSet) {
    // Keep fastest + one best representative per distinct transit mode before filling remaining slots
    const picked = new Set<string>();
    const out: PlannedRoute[] = [];
    const add = (r: PlannedRoute | undefined) => {
      if (!r || picked.has(r.id) || out.length >= maxOptions) return;
      picked.add(r.id);
      out.push(r);
    };
    add(unique[0]);
    for (const vt of ['metro', 'tram', 'bus', 'skm', 'wkd'] as const) {
      add(unique.find((r) => !picked.has(r.id) && r.legs.some((l) => l.mode === vt)));
    }
    for (const r of unique) {
      if (out.length >= maxOptions) break;
      add(r);
    }
    trimmed = out.sort(compareTransitRoutes);
  } else {
    trimmed = unique.slice(0, maxOptions);
  }

  if (
    !preferredSet &&
    includeWalkAlt &&
    !trimmed.some((r) => r.id === walkAlt.id) &&
    maxOptions >= 2
  ) {
    trimmed[trimmed.length - 1] = enrichRouteTimingAndRisk(walkAlt, departureTimeMs);
  }
  applyComparisonInsights(trimmed, routePreference);
  return trimmed;
}
