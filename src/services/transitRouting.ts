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
import { getDistanceKm, type LatLng } from '../utils/geo';
import {
  fetchRoutedPath,
  RoutingError,
  type RouteResult,
  type RouteStep,
} from './osrm';
import {
  fetchStopDepartures,
  fetchSurfaceRouteGeometry,
  fetchWtpServiceAlerts,
  findNearbyTransitStops,
  findRailItineraries,
  type DepartureStatus,
  type RailItineraryCandidate,
  type TransitAlert,
  type TransitDataSource,
  type TransitStop,
  type TransitVehicleType,
} from './ztmTransit';

export type TravelMode = 'transit' | 'walking' | 'cycling' | 'driving';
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
}

export interface PlanRoutesOptions {
  departureTimeMs?: number;
  includeAlerts?: boolean;
  includeNearbyStops?: boolean;
  maxOptions?: number;
  preferredVehicleTypes?: TransitVehicleType[];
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
      return '#E07A2F';
    case 'bus':
      return '#6B4C9A';
    case 'skm':
      return '#2E7D32';
    case 'wkd':
      return '#00838F';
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

function summarizeRouteLiveStatus(legs: TransitLeg[]): {
  isLive: boolean;
  delayMinutes: number | null;
  status: DepartureStatus;
  dataSource: TransitDataSource;
} {
  const transitLegs = legs.filter(
    (l) => l.mode !== 'walk' && l.mode !== 'bicycle' && l.mode !== 'driving'
  );
  const liveLeg = transitLegs.find((l) => l.isLive);
  if (liveLeg) {
    return {
      isLive: true,
      delayMinutes: liveLeg.delayMinutes,
      status: liveLeg.status,
      dataSource: 'ztm_proxy_live',
    };
  }
  return {
    isLive: false,
    delayMinutes: null,
    status: 'scheduled',
    dataSource: 'warsaw_schedule_estimate',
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
  try {
    const route = await fetchRoutedPath(from, to, [], 'foot', signal);
    return { route, fallback: false };
  } catch (err) {
    if (signal?.aborted) throw err;
    return { route: buildFallbackRouteResult(from, to, WALK_SPEED_KMH, 1.25), fallback: true };
  }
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
    status: 'scheduled',
    isLive: false,
    dataSource: 'warsaw_schedule_estimate',
    coordinates: route.coordinates,
    alerts: [],
  };

  return {
    id: `${mode}-direct`,
    mode,
    label: mode === 'walking' ? 'walk_only' : 'direct',
    hasTransitLeg: false,
    badges: [],
    totalDurationMinutes: durationMinutes,
    totalDistanceKm: route.distanceKm,
    departureTime: departureIso,
    arrivalTime: arrivalIso,
    nextDepartureInMinutes: null,
    transfers: 0,
    walkingMinutes: mode === 'walking' ? durationMinutes : 0,
    delayMinutes: null,
    status: 'scheduled',
    isLive: false,
    dataSource: 'warsaw_schedule_estimate',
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
      status: 'scheduled',
      isLive: false,
      dataSource: 'warsaw_schedule_estimate',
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

  // 3. Metro legs (+ transfer wait if M1 <-> M2)
  for (let i = 0; i < candidate.segments.length; i++) {
    const seg = candidate.segments[i];
    const meta = getMetroLine(seg.line);
    const headsign =
      seg.direction === 'forward' ? meta.forwardTerminus : meta.backwardTerminus;
    const isFirst = i === 0;

    let waitMin = isFirst
      ? matchedDep?.etaMinutes ?? 3
      : TRANSFER_MINUTES;
    if (isFirst) {
      nextDepartureInMinutes = Math.max(
        0,
        Math.round((cursorMs + waitMin * 60000 - departureTimeMs) / 60000)
      );
    }

    const boardMs = cursorMs + waitMin * 60000;
    const alightMs = boardMs + seg.estimatedMinutes * 60000;
    const legAlerts = matchAlertsForLeg(activeAlerts, 'metro', seg.line);
    const legIsLive = isFirst && Boolean(matchedDep?.isLive);
    const legDelay = legIsLive ? matchedDep?.delayMinutes ?? null : null;
    const legStatus: DepartureStatus = legIsLive
      ? matchedDep?.status ?? 'scheduled'
      : 'scheduled';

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
      etaMinutes: waitMin,
      delayMinutes: legDelay,
      status: legStatus,
      isLive: legIsLive,
      dataSource: legIsLive ? 'ztm_proxy_live' : 'warsaw_schedule_estimate',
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
      status: 'scheduled',
      isLive: false,
      dataSource: 'warsaw_schedule_estimate',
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
    sharedLine?: string;
    transitStraightKm: number;
  } | null = null;

  // Prefer stop pairs sharing an exact line, otherwise sharing the same vehicleType
  for (const s of nearOrigin) {
    for (const e of nearDest) {
      if (e.id === s.id) continue;
      const distKm = getDistanceKm(s.coordinate, e.coordinate);
      if (distKm < 0.7) continue;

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
      if (sharedLine) {
        bestPair = {
          startStop: s,
          endStop: e,
          vehicleType: commonVt,
          sharedLine,
          transitStraightKm: distKm,
        };
        break;
      }
      if (!bestPair) {
        bestPair = {
          startStop: s,
          endStop: e,
          vehicleType: commonVt,
          transitStraightKm: distKm,
        };
      }
    }
    if (bestPair?.sharedLine) break;
  }

  if (!bestPair) return null;

  const { startStop, endStop, vehicleType, sharedLine, transitStraightKm } = bestPair;
  const isTram = vehicleType === 'tram';
  const fallbackLine = startStop.lines.find((line) =>
    lineMatchesVehicleType(line, vehicleType)
  );
  const lineLabel = sharedLine ?? fallbackLine ?? (isTram ? 'TRAM' : 'BUS');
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
  const waitMin = matchedDep
    ? Math.max(0, Math.round(
        Number.isFinite(Date.parse(matchedDep.expectedTime || matchedDep.scheduledTime))
          ? (Date.parse(matchedDep.expectedTime || matchedDep.scheduledTime) - arriveAtStopMs) / 60000
          : matchedDep.etaMinutes
      ))
    : isTram
      ? 5
      : 7;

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
      status: 'scheduled',
      isLive: false,
      dataSource: 'warsaw_schedule_estimate',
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
  const legIsLive = Boolean(matchedDep?.isLive);
  const legDelay = legIsLive ? matchedDep?.delayMinutes ?? null : null;
  const legStatus: DepartureStatus = legIsLive
    ? matchedDep?.status ?? 'scheduled'
    : 'scheduled';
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
    departureTime: new Date(boardMs).toISOString(),
    arrivalTime: new Date(alightMs).toISOString(),
    etaMinutes: waitMin,
    delayMinutes: legDelay,
    status: legStatus,
    isLive: legIsLive,
    dataSource: legIsLive ? 'ztm_proxy_live' : 'warsaw_schedule_estimate',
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
      status: 'scheduled',
      isLive: false,
      dataSource: 'warsaw_schedule_estimate',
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
    badges: [lineLabel],
    totalDurationMinutes,
    totalDistanceKm:
      accessRes.route.distanceKm + rideDistanceKm + egressRes.route.distanceKm,
    departureTime: new Date(departureTimeMs).toISOString(),
    arrivalTime: new Date(cursorMs).toISOString(),
    nextDepartureInMinutes: accessMin + waitMin,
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
  const waitMin = reachableDep ? Math.max(0, reachableDep.etaMinutes) : 6;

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
      status: 'scheduled',
      isLive: false,
      dataSource: 'warsaw_schedule_estimate',
      coordinates: accessRes.route.coordinates,
      alerts: [],
    });
    cursorMs += accessMin * 60000;
    steps.push(...routeStepsToTransitSteps(`${candidate.id}-ws`, 'walk', accessRes.route));
  }

  const boardMs = cursorMs + waitMin * 60000;
  const alightMs = boardMs + candidate.estimatedMinutes * 60000;
  const legIsLive = Boolean(reachableDep?.isLive);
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
    departureTime: new Date(boardMs).toISOString(),
    arrivalTime: new Date(alightMs).toISOString(),
    etaMinutes: waitMin,
    delayMinutes: legIsLive ? reachableDep?.delayMinutes ?? null : null,
    status: legIsLive ? reachableDep?.status ?? 'scheduled' : 'scheduled',
    isLive: legIsLive,
    dataSource: legIsLive ? 'ztm_proxy_live' : 'warsaw_schedule_estimate',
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
      status: 'scheduled',
      isLive: false,
      dataSource: 'warsaw_schedule_estimate',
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
    badges: [candidate.line],
    totalDurationMinutes,
    totalDistanceKm:
      accessRes.route.distanceKm + candidate.distanceKm + egressRes.route.distanceKm,
    departureTime: new Date(departureTimeMs).toISOString(),
    arrivalTime: new Date(cursorMs).toISOString(),
    nextDepartureInMinutes: accessMin + waitMin,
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

/**
 * Plans multimodal routes between `origin` and `destination` for Warsaw.
 * Supports optional `preferredVehicleTypes` filter (`metro | tram | bus | skm | wkd`).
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

  const straightKm = getDistanceKm(origin, destination);
  const fetchTransitData = straightKm >= 0.9;
  const needsOverpassStops =
    fetchTransitData && (allowType('tram') || allowType('bus'));

  const [alertsSnapshot, originStops, destStops, walkBaseline] = await Promise.all([
    !fetchTransitData || options?.includeAlerts === false
      ? Promise.resolve(null)
      : fetchWtpServiceAlerts({ signal: options?.signal }).catch(() => null),
    !needsOverpassStops || options?.includeNearbyStops === false
      ? Promise.resolve([] as TransitStop[])
      : findNearbyTransitStops(origin, {
          radiusMeters: 900,
          limit: 12,
          signal: options?.signal,
        }).catch(() => [] as TransitStop[]),
    !needsOverpassStops || options?.includeNearbyStops === false
      ? Promise.resolve([] as TransitStop[])
      : findNearbyTransitStops(destination, {
          radiusMeters: 900,
          limit: 12,
          signal: options?.signal,
        }).catch(() => [] as TransitStop[]),
    buildSingleModeRoute(origin, destination, 'walking', departureTimeMs, options?.signal),
  ]);

  const activeAlerts = alertsSnapshot?.active ?? [];
  const planned: PlannedRoute[] = [];

  if (fetchTransitData) {
    const builderTasks: Promise<PlannedRoute | null>[] = [];

    // 1. Metro itineraries (direct + Świętokrzyska transfer)
    if (allowType('metro')) {
      const metroCandidates = findMetroItineraries(origin, destination).slice(0, 2);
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

    // 2. Dedicated Tram route (Overpass track geometry -> OSRM road fallback)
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

    // 3. Dedicated Bus route (OSRM road/bridge geometry)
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

    // 4. SKM / WKD rail corridor itineraries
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
      if (r) planned.push(r);
    }
  }

  // Include walk-only alternative when showing all modes or when no matching transit option exists
  const includeWalkAlt =
    !preferredSet || planned.length === 0 || straightKm <= 4.5;
  const walkAlt: PlannedRoute = {
    ...walkBaseline,
    id: 'transit-walk-only',
    mode: 'transit',
    label: 'walk_only',
    hasTransitLeg: false,
  };
  if (includeWalkAlt) {
    planned.push(walkAlt);
  }

  // Deduplicate by id and sort strictly by duration -> transfers -> walkingMinutes
  const uniqueMap = new Map<string, PlannedRoute>();
  for (const r of planned) {
    if (!uniqueMap.has(r.id)) uniqueMap.set(r.id, r);
  }
  const unique = Array.from(uniqueMap.values());

  // Reset all non-walk_only transit labels before deterministic post-sort assignment
  for (const r of unique) {
    if (r.hasTransitLeg) {
      r.label = 'alternative';
    }
  }

  unique.sort(
    (a, b) =>
      a.totalDurationMinutes - b.totalDurationMinutes ||
      a.transfers - b.transfers ||
      a.walkingMinutes - b.walkingMinutes
  );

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

  const trimmed = unique.slice(0, maxOptions);
  if (
    !preferredSet &&
    includeWalkAlt &&
    !trimmed.some((r) => r.id === walkAlt.id) &&
    maxOptions >= 2
  ) {
    trimmed[trimmed.length - 1] = walkAlt;
  }
  return trimmed;
}
