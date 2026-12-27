/**
 * navigationHelpers.ts — Pure, testable helper utilities for Nawigacja UI.
 *
 * Strictly enforces honest Warsaw ZTM live-vs-scheduled labeling:
 * live badges and delay deltas are emitted ONLY when `isLive === true`.
 */

import type { LatLng } from './geo';
import { getMetroLine } from '../data/warsawMetro';
import type {
  DepartureStatus,
  LiveVehiclePosition,
  TransitVehicleType,
} from '../services/ztmTransit';
import type {
  PlannedRoute,
  TransitLeg,
  TransitLegMode,
  TransitStep,
  TravelMode,
} from '../services/transitRouting';
export type NavLanguage = 'pl' | 'en';
export type TransitVehicleFilter = 'all' | 'metro' | 'tram' | 'bus' | 'rail';
export type LiveMapVehicleFilter = 'all' | 'tram' | 'bus' | 'metro';

export const TRANSIT_VEHICLE_FILTERS: readonly TransitVehicleFilter[] = [
  'all',
  'metro',
  'tram',
  'bus',
  'rail',
];

export const LIVE_MAP_FILTERS: readonly LiveMapVehicleFilter[] = [
  'all',
  'tram',
  'bus',
  'metro',
];

const PUBLIC_TRANSIT_LEG_MODES = new Set<TransitLegMode>([
  'metro',
  'tram',
  'bus',
  'skm',
  'wkd',
]);

/**
 * Returns true iff the route contains at least one public transit leg
 * (metro, tram, bus, SKM, or WKD). Pure walking/cycling/driving alternatives
 * (including `walk_only` inside transit mode) return false so schedule badges
 * and departure countdowns are never falsely displayed on non-transit trips.
 */
export function hasPublicTransitLeg(
  route: Pick<PlannedRoute, 'legs'> & { hasTransitLeg?: boolean } | null | undefined
): boolean {
  if (!route) return false;
  if (typeof route.hasTransitLeg === 'boolean') {
    return route.hasTransitLeg;
  }
  return Array.isArray(route.legs) && route.legs.some((l) => PUBLIC_TRANSIT_LEG_MODES.has(l.mode));
}

/**
 * Maps a compact UI filter chip to `PlanRoutesOptions.preferredVehicleTypes`.
 * `'all'` returns `undefined` (include every available Warsaw transit mode).
 */
export function mapFilterToVehicleTypes(
  filter: TransitVehicleFilter
): TransitVehicleType[] | undefined {
  switch (filter) {
    case 'metro':
      return ['metro'];
    case 'tram':
      return ['tram'];
    case 'bus':
      return ['bus'];
    case 'rail':
      return ['skm', 'wkd'];
    case 'all':
    default:
      return undefined;
  }
}

/**
 * Formats mid-trip station wait wording clearly (distinguishing transfer wait
 * from total door-to-stop countdown).
 */
export function formatStopWaitMinutes(
  waitMinutes: number | null | undefined,
  language: NavLanguage = 'pl'
): string {
  if (waitMinutes === null || waitMinutes === undefined || !Number.isFinite(waitMinutes)) {
    return '';
  }
  const rounded = Math.max(0, Math.round(waitMinutes));
  if (rounded <= 0) {
    return language === 'en' ? 'departing now' : 'odjazd teraz';
  }
  return language === 'en' ? `${rounded} min wait` : `${rounded} min czekania`;
}

function formatStopsCount(stops: number, language: NavLanguage): string {
  const n = Math.max(0, Math.round(stops));
  if (language === 'en') {
    return n === 1 ? '1 stop' : `${n} stops`;
  }
  if (n === 1) return '1 stacja';
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${n} stacje`;
  }
  return `${n} stacji`;
}

export interface DepartureBadgeInfo {
  kind: 'live_on_time' | 'live_delayed' | 'live_early' | 'live_gps' | 'scheduled';
  label: string;
  isLive: boolean;
}

export interface QuickDestination {
  id: string;
  title: string;
  subtitlePl: string;
  subtitleEn: string;
  coordinate: LatLng;
}

export const QUICK_WARSAW_DESTINATIONS: readonly QuickDestination[] = [
  {
    id: 'centrum',
    title: 'Centrum',
    subtitlePl: 'Metro Centrum · Śródmieście',
    subtitleEn: 'Centrum Station · City Centre',
    coordinate: { latitude: 52.2304, longitude: 21.0106 },
  },
  {
    id: 'centralny',
    title: 'Dworzec Centralny',
    subtitlePl: 'Al. Jerozolimskie 54',
    subtitleEn: 'Warsaw Central Railway Station',
    coordinate: { latitude: 52.2289, longitude: 21.0033 },
  },
  {
    id: 'stare-miasto',
    title: 'Stare Miasto',
    subtitlePl: 'Plac Zamkowy',
    subtitleEn: 'Old Town · Castle Square',
    coordinate: { latitude: 52.2478, longitude: 21.0138 },
  },
  {
    id: 'lazienki',
    title: 'Łazienki Królewskie',
    subtitlePl: 'Ul. Agrykola 1',
    subtitleEn: 'Royal Łazienki Park',
    coordinate: { latitude: 52.2152, longitude: 21.0352 },
  },
  {
    id: 'stadion',
    title: 'Stadion Narodowy',
    subtitlePl: 'Al. Ks. J. Poniatowskiego 1',
    subtitleEn: 'PGE National Stadium',
    coordinate: { latitude: 52.2394, longitude: 21.0458 },
  },
  {
    id: 'wilanow',
    title: 'Wilanów',
    subtitlePl: 'Pałac w Wilanowie',
    subtitleEn: 'Wilanów Palace',
    coordinate: { latitude: 52.1652, longitude: 21.0906 },
  },
];

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Formats an ISO timestamp into local `HH:MM` clock time.
 */
export function formatArrivalClock(iso: string | undefined | null): string {
  if (!iso || typeof iso !== 'string') return '--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Formats a duration in minutes cleanly (e.g. `18 min`, `1 h`, `1 h 12 min`).
 */
export function formatEtaMinutes(minutes: number, language: NavLanguage = 'pl'): string {
  if (!Number.isFinite(minutes) || minutes < 0) return '—';
  const total = Math.max(1, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h <= 0) return `${total} min`;
  if (m === 0) return language === 'en' ? `${h} hr` : `${h} h`;
  return language === 'en' ? `${h} hr ${m} min` : `${h} h ${m} min`;
}

/**
 * Formats Google Maps–style departure countdown ("za 4 min" / "in 4 min" / "teraz" / "now").
 */
export function formatDepartureCountdown(
  etaMinutes: number | null | undefined,
  language: NavLanguage = 'pl'
): string {
  if (etaMinutes === null || etaMinutes === undefined || !Number.isFinite(etaMinutes)) {
    return '';
  }
  const rounded = Math.round(etaMinutes);
  if (rounded <= 0) {
    return language === 'en' ? 'now' : 'teraz';
  }
  if (rounded < 60) {
    return language === 'en' ? `in ${rounded} min` : `za ${rounded} min`;
  }
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (m === 0) {
    return language === 'en' ? `in ${h} hr` : `za ${h} h`;
  }
  return language === 'en' ? `in ${h} hr ${m} min` : `za ${h} h ${m} min`;
}

/**
 * Formats distance in meters cleanly for turn-by-turn steps.
 */
export function formatStepDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '0 m';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/**
 * Formats transfer count with proper Polish/English grammar.
 */
export function formatTransfersLabel(transfers: number, language: NavLanguage = 'pl'): string {
  const n = Math.max(0, Math.round(Number.isFinite(transfers) ? transfers : 0));
  if (language === 'en') {
    if (n === 0) return 'Direct';
    return n === 1 ? '1 transfer' : `${n} transfers`;
  }
  if (n === 0) return 'Bez przesiadek';
  if (n === 1) return '1 przesiadka';
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${n} przesiadki`;
  }
  return `${n} przesiadek`;
}

/**
 * Honest live-vs-scheduled badge resolver.
 * - Never claims live status or delays unless `isLive === true`.
 * - Maps `'live_gps'` to a crisp Live GPS badge (zero fabricated delay).
 * - Returns `null` for `'unavailable'` or non-scheduled fallbacks so fake
 *   `"Wg rozkładu"` labels are never shown without real GTFS `stop_times`.
 */
export function resolveDepartureBadge(
  status: DepartureStatus,
  delayMinutes: number | null,
  isLive: boolean,
  language: NavLanguage = 'pl'
): DepartureBadgeInfo | null {
  if (status === 'unavailable') {
    return null;
  }

  if (status === 'live_gps' && isLive) {
    return {
      kind: 'live_gps',
      label: language === 'en' ? 'Live GPS' : 'GPS na żywo',
      isLive: true,
    };
  }

  if (!isLive) {
    if (status === 'scheduled') {
      return {
        kind: 'scheduled',
        label: language === 'en' ? 'Scheduled' : 'Wg rozkładu',
        isLive: false,
      };
    }
    return null;
  }

  if (
    delayMinutes !== null &&
    Number.isFinite(delayMinutes) &&
    (status === 'delayed' || delayMinutes > 0)
  ) {
    const mins = Math.max(1, Math.round(delayMinutes));
    return {
      kind: 'live_delayed',
      label: language === 'en' ? `Delayed +${mins} min` : `Opóźn. +${mins} min`,
      isLive: true,
    };
  }

  if (
    delayMinutes !== null &&
    Number.isFinite(delayMinutes) &&
    (status === 'early' || delayMinutes < 0)
  ) {
    const mins = Math.max(1, Math.abs(Math.round(delayMinutes)));
    return {
      kind: 'live_early',
      label: language === 'en' ? `${mins} min early` : `${mins} min przed czasem`,
      isLive: true,
    };
  }

  if (status === 'on_time' || delayMinutes === 0) {
    return {
      kind: 'live_on_time',
      label: language === 'en' ? 'Live · On time' : 'Na żywo · Planowo',
      isLive: true,
    };
  }

  return status === 'scheduled'
    ? {
        kind: 'scheduled',
        label: language === 'en' ? 'Scheduled' : 'Wg rozkładu',
        isLive: false,
      }
    : null;
}

/**
 * Safe validated leg stroke color aligned with Warsaw ZTM official palette and app theme.
 */
export function getLegDisplayColor(
  leg: Pick<TransitLeg, 'mode' | 'line' | 'color'>
): string {
  if (typeof leg.color === 'string' && HEX_COLOR_RE.test(leg.color.trim())) {
    return leg.color.trim();
  }
  const upperLine = (leg.line ?? '').trim().toUpperCase();
  switch (leg.mode) {
    case 'metro':
      return upperLine === 'M2' ? '#D52B1E' : '#0052A5';
    case 'tram':
      return '#D97706';
    case 'bus':
      return '#2B7A9E';
    case 'skm':
      return '#059669';
    case 'wkd':
      return '#2563EB';
    case 'bicycle':
      return '#4E9465';
    case 'driving':
      return '#E3643B';
    case 'walk':
    default:
      return '#9CA3AF';
  }
}

/**
 * Safe vehicle type color for alerts and stop chips.
 */
export function getVehicleTypeColor(type: TransitVehicleType): string {
  switch (type) {
    case 'metro':
      return '#0052A5';
    case 'tram':
      return '#D97724';
    case 'bus':
      return '#2B7A9E';
    case 'skm':
      return '#2E7D32';
    case 'wkd':
      return '#3B6E8C';
  }
}

/**
 * Returns a localized, human-friendly step description built from structured
 * `TransitStep` fields so EN mode never displays Polish-only fallback instructions.
 */
export function formatLocalizedStepInstruction(
  step: TransitStep,
  language: NavLanguage = 'pl'
): string {
  const isEn = language === 'en';
  const street = step.streetName?.trim() || '';
  const from = step.fromName?.trim() || '';
  const to = step.toName?.trim() || '';
  const line = step.line?.trim() || '';
  const headsign = step.headsign?.trim() || '';
  const stops = typeof step.stopsCount === 'number' && step.stopsCount > 0
    ? formatStopsCount(step.stopsCount, language)
    : '';
  const distStr = formatStepDistance(step.distanceMeters);

  switch (step.mode) {
    case 'metro':
    case 'tram':
    case 'bus':
    case 'skm':
    case 'wkd': {
      const modeLabel =
        step.mode === 'metro'
          ? 'Metro'
          : step.mode === 'tram'
            ? isEn ? 'Tram' : 'Tramwaj'
            : step.mode === 'bus'
              ? isEn ? 'Bus' : 'Autobus'
              : step.mode.toUpperCase();
      const head = line ? `${modeLabel} ${line}` : modeLabel;
      const dir = headsign ? (isEn ? ` towards ${headsign}` : ` w kierunku ${headsign}`) : '';
      const board = from ? (isEn ? ` from ${from}` : ` z ${from}`) : '';
      const alight = to ? (isEn ? ` to ${to}` : ` do ${to}`) : '';
      const stopsSuffix = stops ? ` (${stops})` : '';
      return `${head}${dir}${board}${alight}${stopsSuffix}`;
    }
    case 'bicycle': {
      if (street) {
        return isEn
          ? `Cycle via ${street} (${distStr})`
          : `Jedź rowerem: ${street} (${distStr})`;
      }
      if (to) {
        return isEn ? `Cycle to ${to} (${distStr})` : `Jedź rowerem do: ${to} (${distStr})`;
      }
      return isEn ? `Cycle for ${distStr}` : `Jedź rowerem (${distStr})`;
    }
    case 'driving': {
      if (street) {
        return isEn
          ? `Drive via ${street} (${distStr})`
          : `Jedź ulicą ${street} (${distStr})`;
      }
      if (to) {
        return isEn ? `Drive to ${to} (${distStr})` : `Jedź do: ${to} (${distStr})`;
      }
      return isEn ? `Drive for ${distStr}` : `Jedź samochodem (${distStr})`;
    }
    case 'walk':
    default: {
      if (street) {
        return isEn
          ? `Walk via ${street} (${distStr})`
          : `Idź pieszo: ${street} (${distStr})`;
      }
      if (to) {
        return isEn
          ? `Walk to ${to} (${distStr})`
          : `Idź pieszo do: ${to} (${distStr})`;
      }
      return isEn ? `Walk ${distStr}` : `Idź pieszo (${distStr})`;
    }
  }
}

/**
 * Returns the localized travel mode label.
 */
export function getModeLabel(mode: TravelMode, language: NavLanguage = 'pl'): string {
  switch (mode) {
    case 'transit':
      return language === 'en' ? 'Transit' : 'Komunikacja';
    case 'walking':
      return language === 'en' ? 'Walk' : 'Pieszo';
    case 'cycling':
      return language === 'en' ? 'Bike' : 'Rower';
    case 'driving':
      return language === 'en' ? 'Drive' : 'Auto';
  }
}

/**
 * Returns localized route label badge text.
 */
export function getRouteLabelText(
  label: PlannedRoute['label'],
  language: NavLanguage = 'pl'
): string {
  switch (label) {
    case 'fastest':
      return language === 'en' ? 'Fastest' : 'Najszybsza';
    case 'fewest_transfers':
      return language === 'en' ? 'Fewest transfers' : 'Najmniej przesiadek';
    case 'walk_only':
      return language === 'en' ? 'Walk only' : 'Tylko pieszo';
    case 'direct':
      return language === 'en' ? 'Direct' : 'Bezpośrednia';
    case 'alternative':
      return language === 'en' ? 'Option' : 'Opcja';
  }
}

/**
 * Flattens all leg coordinates of a PlannedRoute into a single polyline for bounds or tracking.
 */
export function flattenRouteCoordinates(route: PlannedRoute | null | undefined): LatLng[] {
  if (!route || !Array.isArray(route.legs)) return [];
  const out: LatLng[] = [];
  for (const leg of route.legs) {
    if (!Array.isArray(leg.coordinates)) continue;
    for (const c of leg.coordinates) {
      if (
        c &&
        typeof c.latitude === 'number' &&
        Number.isFinite(c.latitude) &&
        typeof c.longitude === 'number' &&
        Number.isFinite(c.longitude)
      ) {
        const prev = out[out.length - 1];
        if (
          prev &&
          Math.abs(prev.latitude - c.latitude) < 1e-6 &&
          Math.abs(prev.longitude - c.longitude) < 1e-6
        ) {
          continue;
        }
        out.push(c);
      }
    }
  }
  return out;
}

/**
 * Computes `[minLng, minLat, maxLng, maxLat]` bounding box for MapLibre camera fitBounds.
 */
export function computeRouteBounds(
  coords: readonly LatLng[]
): [number, number, number, number] | null {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  for (const c of coords) {
    if (!c || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) continue;
    if (c.latitude < minLat) minLat = c.latitude;
    if (c.latitude > maxLat) maxLat = c.latitude;
    if (c.longitude < minLng) minLng = c.longitude;
    if (c.longitude > maxLng) maxLng = c.longitude;
  }

  if (!Number.isFinite(minLat) || !Number.isFinite(minLng)) {
    return null;
  }
  return [minLng, minLat, maxLng, maxLat];
}

export interface RouteMapGeoJSON {
  selectedSolidLegs: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  selectedWalkLegs: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  altLegs: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  stops: GeoJSON.FeatureCollection<GeoJSON.Point>;
}

/**
 * Returns crisp, high-contrast display color for a live Warsaw vehicle marker.
 */
export function getLiveVehicleColor(type: TransitVehicleType): string {
  switch (type) {
    case 'tram':
      return '#D97724';
    case 'bus':
      return '#2B7A9E';
    case 'metro':
      return '#0052A5';
    case 'skm':
      return '#2E7D32';
    case 'wkd':
      return '#3B6E8C';
    default:
      return '#2B7A9E';
  }
}

/**
 * Returns a localized short vehicle-type display label.
 */
export function getVehicleTypeDisplayName(
  type: TransitVehicleType,
  language: NavLanguage = 'pl'
): string {
  const isEn = language === 'en';
  switch (type) {
    case 'tram':
      return isEn ? 'Tram' : 'Tramwaj';
    case 'bus':
      return isEn ? 'Bus' : 'Autobus';
    case 'metro':
      return 'Metro';
    case 'skm':
      return 'SKM';
    case 'wkd':
      return 'WKD';
    default:
      return isEn ? 'Vehicle' : 'Pojazd';
  }
}

/**
 * Formats how recently a live vehicle GPS position was updated.
 */
export function formatVehicleAge(
  updatedAtIso: string | undefined | null,
  nowMs: number = Date.now(),
  language: NavLanguage = 'pl'
): string {
  if (!updatedAtIso) return '';
  const ts = Date.parse(updatedAtIso);
  if (!Number.isFinite(ts)) return '';
  const ageSec = Math.max(0, Math.round((nowMs - ts) / 1000));
  if (ageSec < 10) return language === 'en' ? 'just now' : 'przed chwilą';
  if (ageSec < 60) return language === 'en' ? `${ageSec}s ago` : `${ageSec} s temu`;
  const ageMin = Math.round(ageSec / 60);
  return language === 'en' ? `${ageMin} min ago` : `${ageMin} min temu`;
}

export type LiveVehicleMapIconName = 'transit-tram' | 'transit-bus' | 'transit-metro';

/**
 * Returns the MapLibre `<Images>` asset key for a transit vehicle type.
 */
export function getLiveVehicleIconName(type: TransitVehicleType): LiveVehicleMapIconName {
  switch (type) {
    case 'tram':
      return 'transit-tram';
    case 'metro':
      return 'transit-metro';
    case 'bus':
    case 'skm':
    case 'wkd':
    default:
      return 'transit-bus';
  }
}

const STATIONARY_DEADBAND_DEG = 0.00006; // ~6.7m latitude / ~4.1m longitude in Warsaw
const STATIONARY_DEADBAND_KM = 0.007; // 7m red-light GPS drift deadband

/**
 * Shortest-arc angular smoothing for vehicle compass bearings (0..360 deg).
 */
export function smoothBearingDeg(
  prevDeg: number | undefined,
  nextDeg: number,
  alpha: number = 0.45
): number {
  const normNext = ((nextDeg % 360) + 360) % 360;
  if (typeof prevDeg !== 'number' || !Number.isFinite(prevDeg)) {
    return Math.round(normNext) % 360;
  }
  const normPrev = ((prevDeg % 360) + 360) % 360;
  const clampedAlpha = Math.max(0, Math.min(1, alpha));
  const delta = (((normNext - normPrev + 540) % 360) - 180);
  return Math.round((((normPrev + delta * clampedAlpha) % 360) + 360) % 360) % 360;
}

/**
 * Projects a vehicle's previous and latest real GPS coordinates onto a known
 * track/road polyline and glides smoothly along the polyline using cubic ease-out.
 * Strictly zero extrapolation past `nextCoord`: if either GPS fix is further than
 * `maxSnapMeters` (default 60m) from the polyline, falls back to direct ease-out
 * interpolation. Suppresses <7m stationary red-light jitter.
 */
export function snapAndGlideAlongPolyline(
  prevCoord: LatLng,
  nextCoord: LatLng,
  polyline: readonly LatLng[],
  progress: number,
  maxSnapMeters: number = 60
): LatLng {
  const clamped = Math.max(0, Math.min(1, progress));
  const eased = 1 - Math.pow(1 - clamped, 3);

  const directFallback = (): LatLng => {
    const dLat = nextCoord.latitude - prevCoord.latitude;
    const dLon = nextCoord.longitude - prevCoord.longitude;
    const approxKm = Math.hypot(dLat * 111.32, dLon * 68.2);
    if (
      approxKm < STATIONARY_DEADBAND_KM ||
      (Math.abs(dLat) < STATIONARY_DEADBAND_DEG && Math.abs(dLon) < STATIONARY_DEADBAND_DEG)
    ) {
      return prevCoord;
    }
    if (clamped >= 1) return nextCoord;
    return {
      latitude: prevCoord.latitude + dLat * eased,
      longitude: prevCoord.longitude + dLon * eased,
    };
  };

  if (!Array.isArray(polyline) || polyline.length < 2) {
    return directFallback();
  }

  const refLatRad = ((prevCoord.latitude + nextCoord.latitude) * 0.5 * Math.PI) / 180;
  const mPerDegLat = 111_320;
  const mPerDegLon = 111_320 * Math.max(0.1, Math.cos(refLatRad));

  const segLengthsM: number[] = [];
  const cumDistM: number[] = [0];
  let totalLenM = 0;
  for (let i = 1; i < polyline.length; i++) {
    const a = polyline[i - 1];
    const b = polyline[i];
    const dx = (b.longitude - a.longitude) * mPerDegLon;
    const dy = (b.latitude - a.latitude) * mPerDegLat;
    const len = Math.hypot(dx, dy);
    segLengthsM.push(len);
    totalLenM += len;
    cumDistM.push(totalLenM);
  }
  if (totalLenM <= 0) {
    return directFallback();
  }

  const projectPoint = (pt: LatLng): { distM: number; alongM: number; point: LatLng } => {
    let bestDistM = Infinity;
    let bestAlongM = 0;
    let bestPoint: LatLng = polyline[0];

    for (let i = 0; i < segLengthsM.length; i++) {
      const a = polyline[i];
      const b = polyline[i + 1];
      const abx = (b.longitude - a.longitude) * mPerDegLon;
      const aby = (b.latitude - a.latitude) * mPerDegLat;
      const apx = (pt.longitude - a.longitude) * mPerDegLon;
      const apy = (pt.latitude - a.latitude) * mPerDegLat;
      const abLenSq = abx * abx + aby * aby;
      const t =
        abLenSq > 0 ? Math.max(0, Math.min(1, (apx * abx + apy * aby) / abLenSq)) : 0;
      const projX = abx * t;
      const projY = aby * t;
      const distM = Math.hypot(apx - projX, apy - projY);
      if (distM < bestDistM) {
        bestDistM = distM;
        bestAlongM = cumDistM[i] + segLengthsM[i] * t;
        bestPoint = {
          latitude: a.latitude + (b.latitude - a.latitude) * t,
          longitude: a.longitude + (b.longitude - a.longitude) * t,
        };
      }
    }
    return { distM: bestDistM, alongM: bestAlongM, point: bestPoint };
  };

  const prevProj = projectPoint(prevCoord);
  const nextProj = projectPoint(nextCoord);

  if (prevProj.distM > maxSnapMeters || nextProj.distM > maxSnapMeters) {
    return directFallback();
  }

  const alongDeltaM = nextProj.alongM - prevProj.alongM;
  if (Math.abs(alongDeltaM) < STATIONARY_DEADBAND_KM * 1000) {
    return prevProj.point;
  }

  const targetAlongM = Math.max(
    0,
    Math.min(totalLenM, prevProj.alongM + alongDeltaM * eased)
  );

  for (let i = 0; i < segLengthsM.length; i++) {
    const segStart = cumDistM[i];
    const segEnd = cumDistM[i + 1];
    if (targetAlongM <= segEnd || i === segLengthsM.length - 1) {
      const segLen = segLengthsM[i];
      const localT =
        segLen > 0 ? Math.max(0, Math.min(1, (targetAlongM - segStart) / segLen)) : 0;
      const a = polyline[i];
      const b = polyline[i + 1];
      return {
        latitude: a.latitude + (b.latitude - a.latitude) * localT,
        longitude: a.longitude + (b.longitude - a.longitude) * localT,
      };
    }
  }

  return nextProj.point;
}

export interface VehicleMotionState {
  anchorCoord: LatLng;
  anchorTimeMs: number;
  vLatPerSec: number;
  vLonPerSec: number;
  speedMps: number;
}

const DEAD_RECKON_MIN_MOVE_M = 7;
const DEAD_RECKON_MAX_MOVE_M = 550;
const DEAD_RECKON_MAX_SPEED_MPS = 16; // ~57.6 km/h urban Warsaw cap
const DEAD_RECKON_MAX_SEC = 9.5;
const DEAD_RECKON_MAX_DRIFT_M = 140;
const RECONCILE_SNAP_THRESHOLD_M = 45;

/**
 * Updates per-vehicle velocity states when a fresh 10-second live GPS poll arrives.
 * Stationary vehicles (<7m displacement) reset velocity to zero; unrealistic jumps
 * (>550m or >57.6 km/h) are clamped/zeroed to prevent wild extrapolation.
 */
export function updateVehicleMotionStates(
  prevStates: Readonly<Record<string, VehicleMotionState>>,
  nextVehicles: readonly LiveVehiclePosition[],
  nowMs: number = Date.now()
): Record<string, VehicleMotionState> {
  const nextStates: Record<string, VehicleMotionState> = {};

  for (const v of nextVehicles) {
    const prev = prevStates[v.id];
    if (!prev) {
      nextStates[v.id] = {
        anchorCoord: v.coordinate,
        anchorTimeMs: nowMs,
        vLatPerSec: 0,
        vLonPerSec: 0,
        speedMps: 0,
      };
      continue;
    }

    const dtSec = (nowMs - prev.anchorTimeMs) / 1000;
    const dLat = v.coordinate.latitude - prev.anchorCoord.latitude;
    const dLon = v.coordinate.longitude - prev.anchorCoord.longitude;
    const distM = Math.hypot(dLat * 111_320, dLon * 68_200);

    if (
      dtSec < 2 ||
      dtSec > 40 ||
      distM < DEAD_RECKON_MIN_MOVE_M ||
      distM > DEAD_RECKON_MAX_MOVE_M
    ) {
      nextStates[v.id] = {
        anchorCoord: v.coordinate,
        anchorTimeMs: nowMs,
        vLatPerSec: 0,
        vLonPerSec: 0,
        speedMps: 0,
      };
      continue;
    }

    const rawSpeedMps = distM / dtSec;
    const scale =
      rawSpeedMps > DEAD_RECKON_MAX_SPEED_MPS
        ? DEAD_RECKON_MAX_SPEED_MPS / rawSpeedMps
        : 1;
    // Slight damping (0.85) reduces overshoot at red lights & stops
    const factor = (scale * 0.85) / dtSec;

    nextStates[v.id] = {
      anchorCoord: v.coordinate,
      anchorTimeMs: nowMs,
      vLatPerSec: dLat * factor,
      vLonPerSec: dLon * factor,
      speedMps: Math.min(rawSpeedMps, DEAD_RECKON_MAX_SPEED_MPS) * 0.85,
    };
  }

  return nextStates;
}

/**
 * Advances live vehicles smoothly between 10-second GPS polls using observed velocity,
 * and reconciles against actual GPS on each new poll:
 * - If predicted position drifted >45m from actual GPS (e.g. stopped at red light or turned),
 *   snaps directly back to the actual GPS coordinate.
 * - Otherwise blends smoothly over `reconcileProgress` [0..1] into the real GPS anchor,
 *   then glides continuously forward (capped at 9.5s / 140m).
 */
export function stepDeadReckonedVehicles(
  motionStates: Readonly<Record<string, VehicleMotionState>>,
  baseVehicles: readonly LiveVehiclePosition[],
  nowMs: number,
  options?: {
    reconcileFromCoords?: Readonly<Record<string, LatLng>>;
    reconcileProgress?: number; // 0..1 during initial 350ms post-poll blend
    selectedVehicleId?: string | null;
    selectedPolyline?: readonly LatLng[];
    headingById?: Readonly<Record<string, number>>;
  }
): LiveVehiclePosition[] {
  const recFrom = options?.reconcileFromCoords;
  const recProg =
    typeof options?.reconcileProgress === 'number'
      ? Math.max(0, Math.min(1, options.reconcileProgress))
      : 1;
  const headingById = options?.headingById;
  const selectedId = options?.selectedVehicleId ?? null;
  const selectedPoly = options?.selectedPolyline;

  return baseVehicles.map((v) => {
    const state = motionStates[v.id];
    const heading =
      typeof v.heading === 'number' && Number.isFinite(v.heading)
        ? v.heading
        : headingById?.[v.id];
    const withHeading =
      typeof heading === 'number' && Number.isFinite(heading)
        ? { ...v, heading }
        : v;

    if (!state) return withHeading;

    // Phase 1: Reconcile displayed position with newly received actual GPS
    if (recFrom && recProg < 1) {
      const prevDisplayed = recFrom[v.id];
      if (prevDisplayed) {
        const errM = Math.hypot(
          (state.anchorCoord.latitude - prevDisplayed.latitude) * 111_320,
          (state.anchorCoord.longitude - prevDisplayed.longitude) * 68_200
        );
        // Large mismatch (>45m): snap back immediately to actual GPS!
        if (errM > RECONCILE_SNAP_THRESHOLD_M) {
          return { ...withHeading, coordinate: state.anchorCoord };
        }
        if (errM >= 2) {
          const eased = 1 - Math.pow(1 - recProg, 3);
          const coord =
            v.id === selectedId && selectedPoly && selectedPoly.length >= 2
              ? snapAndGlideAlongPolyline(
                  prevDisplayed,
                  state.anchorCoord,
                  selectedPoly,
                  recProg,
                  60
                )
              : {
                  latitude:
                    prevDisplayed.latitude +
                    (state.anchorCoord.latitude - prevDisplayed.latitude) * eased,
                  longitude:
                    prevDisplayed.longitude +
                    (state.anchorCoord.longitude - prevDisplayed.longitude) * eased,
                };
          return { ...withHeading, coordinate: coord };
        }
      }
      return { ...withHeading, coordinate: state.anchorCoord };
    }

    // Phase 2: Smooth dead-reckoning from actual GPS anchor between 10s polls
    if (state.speedMps <= 0 || (state.vLatPerSec === 0 && state.vLonPerSec === 0)) {
      return { ...withHeading, coordinate: state.anchorCoord };
    }

    const elapsedSec = Math.max(
      0,
      Math.min(DEAD_RECKON_MAX_SEC, (nowMs - state.anchorTimeMs) / 1000)
    );
    if (elapsedSec <= 0) {
      return { ...withHeading, coordinate: state.anchorCoord };
    }

    let dLat = state.vLatPerSec * elapsedSec;
    let dLon = state.vLonPerSec * elapsedSec;
    const driftM = Math.hypot(dLat * 111_320, dLon * 68_200);
    if (driftM > DEAD_RECKON_MAX_DRIFT_M) {
      const clampScale = DEAD_RECKON_MAX_DRIFT_M / driftM;
      dLat *= clampScale;
      dLon *= clampScale;
    }

    const predicted: LatLng = {
      latitude: state.anchorCoord.latitude + dLat,
      longitude: state.anchorCoord.longitude + dLon,
    };

    // Keep selected vehicle aligned to its track/road polyline when within 60m
    if (v.id === selectedId && selectedPoly && selectedPoly.length >= 2) {
      const snapped = snapAndGlideAlongPolyline(
        state.anchorCoord,
        predicted,
        selectedPoly,
        1,
        60
      );
      return { ...withHeading, coordinate: snapped };
    }

    return { ...withHeading, coordinate: predicted };
  });
}

/**
 * Smoothly interpolates live vehicle coordinates from their previous poll positions
 * toward the latest GPS positions using a cubic ease-out curve.
 * - Suppresses <7m (~0.00006°) stationary red-light GPS drift by holding `prev`.
 * - Vehicles that moved more than `maxStepKm` (default 1.5 km) snap directly to avoid
 *   teleport artifacts across the city.
 * - Optionally merges `headingById` when the vehicle feed omits compass heading.
 */
export function interpolateLiveVehicles(
  prevCoordsById: Readonly<Record<string, LatLng>>,
  nextVehicles: readonly LiveVehiclePosition[],
  progress: number,
  maxStepKm: number = 1.5,
  headingById?: Readonly<Record<string, number>>
): LiveVehiclePosition[] {
  const clamped = Math.max(0, Math.min(1, progress));
  // Cubic ease-out for natural vehicle glide
  const eased = 1 - Math.pow(1 - clamped, 3);

  return nextVehicles.map((v) => {
    const fallbackHeading =
      typeof v.heading === 'number' && Number.isFinite(v.heading)
        ? v.heading
        : headingById &&
            typeof headingById[v.id] === 'number' &&
            Number.isFinite(headingById[v.id])
          ? headingById[v.id]
          : undefined;
    const withHeading =
      fallbackHeading !== undefined && v.heading === undefined
        ? { ...v, heading: fallbackHeading }
        : v;

    const prev = prevCoordsById[v.id];
    if (!prev) return withHeading;
    const dLat = v.coordinate.latitude - prev.latitude;
    const dLon = v.coordinate.longitude - prev.longitude;
    const approxKm = Math.hypot(dLat * 111.32, dLon * 68.2);
    // Hold stationary vehicles (~<7m red-light GPS jitter) at previous display coordinate
    if (
      approxKm < STATIONARY_DEADBAND_KM ||
      (Math.abs(dLat) < STATIONARY_DEADBAND_DEG && Math.abs(dLon) < STATIONARY_DEADBAND_DEG)
    ) {
      return {
        ...withHeading,
        coordinate: prev,
      };
    }
    if (clamped >= 1) {
      return withHeading;
    }
    // Snap if GPS jumped further than maxStepKm (~0.0135 deg lat)
    if (approxKm > maxStepKm) {
      return withHeading;
    }
    return {
      ...withHeading,
      coordinate: {
        latitude: prev.latitude + dLat * eased,
        longitude: prev.longitude + dLon * eased,
      },
    };
  });
}

/**
 * Filters live GPS vehicles by the active UI vehicle filter.
 * Note: Warsaw UM GPS API only broadcasts buses & trams, so `'metro'` honestly
 * returns only `'metro'` vehicles (empty unless a metro feed is present).
 */
export function filterLiveVehiclesByMode(
  vehicles: readonly LiveVehiclePosition[],
  filter: TransitVehicleFilter = 'all'
): LiveVehiclePosition[] {
  if (!Array.isArray(vehicles) || vehicles.length === 0) return [];
  if (filter === 'all') return [...vehicles];
  const allowed = mapFilterToVehicleTypes(filter);
  if (!allowed || allowed.length === 0) return [...vehicles];
  const allowedSet = new Set<TransitVehicleType>(allowed);
  return vehicles.filter((v) => v && allowedSet.has(v.vehicleType));
}

export interface BuildLiveVehiclesGeoJsonOptions {
  filter?: TransitVehicleFilter;
  selectedVehicleId?: string | null;
  radarVehicleId?: string | null;
  motionBearings?: Readonly<Record<string, number>>;
}

/**
 * Builds a MapLibre-ready GeoJSON FeatureCollection for live Warsaw GPS vehicles.
 * Safely drops entries with invalid coordinates, optionally filters by transit mode,
 * attaches MapLibre icon keys / heading / selection / radar highlight state, and preserves
 * honest null delays whenever no GTFS-matched delay is present.
 */
export function buildLiveVehiclesGeoJson(
  vehicles: readonly LiveVehiclePosition[],
  options?: BuildLiveVehiclesGeoJsonOptions
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
  if (!Array.isArray(vehicles)) {
    return { type: 'FeatureCollection', features };
  }

  const filtered = options?.filter
    ? filterLiveVehiclesByMode(vehicles, options.filter)
    : vehicles;
  const selectedId =
    typeof options?.selectedVehicleId === 'string' && options.selectedVehicleId.length > 0
      ? options.selectedVehicleId
      : null;
  const radarId =
    typeof options?.radarVehicleId === 'string' && options.radarVehicleId.length > 0
      ? options.radarVehicleId
      : null;

  for (const v of filtered) {
    if (!v || !v.coordinate) continue;
    const { latitude, longitude } = v.coordinate;
    if (
      typeof latitude !== 'number' ||
      typeof longitude !== 'number' ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      continue;
    }

    const id = String(v.id ?? '');
    const color = getLiveVehicleColor(v.vehicleType);
    const hasDelay =
      typeof v.delayMinutes === 'number' && Number.isFinite(v.delayMinutes);
    const safeDelay = hasDelay ? v.delayMinutes : null;
    const rawHeading =
      typeof v.heading === 'number' && Number.isFinite(v.heading)
        ? v.heading
        : options?.motionBearings &&
            typeof options.motionBearings[id] === 'number' &&
            Number.isFinite(options.motionBearings[id])
          ? options.motionBearings[id]
          : null;
    const hasValidHeading = rawHeading !== null;
    const normalizedHeading = hasValidHeading
      ? ((Math.round(rawHeading) % 360) + 360) % 360
      : null;

    features.push({
      type: 'Feature',
      properties: {
        id,
        line: typeof v.line === 'string' ? v.line.trim().slice(0, 8) : '',
        vehicleType: v.vehicleType,
        iconName: getLiveVehicleIconName(v.vehicleType),
        color,
        label: typeof v.label === 'string' ? v.label.trim().slice(0, 12) : '',
        brigade: typeof v.brigade === 'string' ? v.brigade.trim().slice(0, 12) : '',
        heading: normalizedHeading,
        hasHeading: hasValidHeading ? 1 : 0,
        selected: selectedId !== null && id === selectedId ? 1 : 0,
        isRadar: radarId !== null && id === radarId ? 1 : 0,
        delayMinutes: safeDelay,
        status: safeDelay !== null && v.status ? v.status : null,
        updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : '',
        dataSource: v.dataSource,
      },
      geometry: {
        type: 'Point',
        coordinates: [longitude, latitude],
      },
    });
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

export interface MetroNetworkMapGeoJSON {
  lines: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  stations: GeoJSON.FeatureCollection<GeoJSON.Point>;
}

/**
 * Builds MapLibre-ready GeoJSON FeatureCollections for Warsaw Metro M1 and M2
 * lines and stations (merging Świętokrzyska as a transfer hub). Used when the
 * user selects the Metro map filter, since UM Warszawa GPS only broadcasts buses/trams.
 */
export function buildMetroNetworkGeoJson(
  selectedStationId?: string | null
): MetroNetworkMapGeoJSON {
  const m1 = getMetroLine('M1');
  const m2 = getMetroLine('M2');
  const lineFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [m1, m2].map((meta) => ({
    type: 'Feature',
    properties: {
      id: meta.id,
      name: meta.name,
      color: meta.color,
    },
    geometry: {
      type: 'LineString',
      coordinates: meta.stations.map((s) => [s.coordinate.longitude, s.coordinate.latitude]),
    },
  }));

  const stationByName = new Map<
    string,
    {
      id: string;
      name: string;
      lines: string[];
      color: string;
      coordinate: LatLng;
    }
  >();

  for (const meta of [m1, m2]) {
    for (const st of meta.stations) {
      const key = st.name.toLowerCase();
      const existing = stationByName.get(key);
      if (existing) {
        if (!existing.lines.includes(meta.id)) {
          existing.lines.push(meta.id);
        }
      } else {
        stationByName.set(key, {
          id: st.id,
          name: st.name,
          lines: [meta.id],
          color: meta.color,
          coordinate: st.coordinate,
        });
      }
    }
  }

  const stationFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];
  for (const st of stationByName.values()) {
    const isTransfer = st.lines.length > 1 ? 1 : 0;
    const isSelected = selectedStationId === st.id ? 1 : 0;
    stationFeatures.push({
      type: 'Feature',
      properties: {
        id: st.id,
        name: st.name,
        line: st.lines.join(' · '),
        isTransfer,
        color: st.color,
        iconName: 'transit-metro',
        selected: isSelected,
      },
      geometry: {
        type: 'Point',
        coordinates: [st.coordinate.longitude, st.coordinate.latitude],
      },
    });
  }

  return {
    lines: { type: 'FeatureCollection', features: lineFeatures },
    stations: { type: 'FeatureCollection', features: stationFeatures },
  };
}

/**
 * Builds color-coded GeoJSON FeatureCollections for MapLibre rendering.
 * Separates selected solid legs, dashed walk legs, dimmed alternative routes, and stop pins.
 */
export function buildRoutesGeoJSON(
  routes: readonly PlannedRoute[],
  selectedRouteId: string | null
): RouteMapGeoJSON {
  const selectedSolidFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  const selectedWalkFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  const altFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  const stopFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];
  const seenStops = new Set<string>();

  for (const route of routes) {
    const isSelected = route.id === selectedRouteId;
    for (const leg of route.legs) {
      if (!Array.isArray(leg.coordinates) || leg.coordinates.length < 2) continue;
      const lineCoords = leg.coordinates
        .filter(c => Number.isFinite(c.latitude) && Number.isFinite(c.longitude))
        .map(c => [c.longitude, c.latitude]);
      if (lineCoords.length < 2) continue;

      const color = getLegDisplayColor(leg);
      const feature: GeoJSON.Feature<GeoJSON.LineString> = {
        type: 'Feature',
        properties: {
          legId: leg.id,
          routeId: route.id,
          mode: leg.mode,
          color,
        },
        geometry: {
          type: 'LineString',
          coordinates: lineCoords,
        },
      };

      if (!isSelected) {
        altFeatures.push(feature);
        continue;
      }

      if (leg.mode === 'walk') {
        selectedWalkFeatures.push(feature);
      } else {
        selectedSolidFeatures.push(feature);
      }

      // Collect transit stop markers on selected route
      if (
        leg.mode === 'metro' ||
        leg.mode === 'tram' ||
        leg.mode === 'bus' ||
        leg.mode === 'skm' ||
        leg.mode === 'wkd'
      ) {
        const endpoints = [
          { id: `${leg.id}-from`, name: leg.fromName, coord: leg.fromCoord, isEnd: 1 },
          ...(leg.intermediateStops ?? []).map(s => ({
            id: s.id,
            name: s.name,
            coord: s.coordinate,
            isEnd: 0,
          })),
          { id: `${leg.id}-to`, name: leg.toName, coord: leg.toCoord, isEnd: 1 },
        ];
        for (const s of endpoints) {
          if (!Number.isFinite(s.coord.latitude) || !Number.isFinite(s.coord.longitude)) {
            continue;
          }
          const key = `${s.coord.latitude.toFixed(4)},${s.coord.longitude.toFixed(4)}:${s.isEnd}`;
          if (seenStops.has(key)) continue;
          seenStops.add(key);
          stopFeatures.push({
            type: 'Feature',
            properties: {
              name: s.name,
              color,
              isEnd: s.isEnd,
              mode: leg.mode,
              line: leg.line ?? '',
            },
            geometry: {
              type: 'Point',
              coordinates: [s.coord.longitude, s.coord.latitude],
            },
          });
        }
      }
    }
  }

  return {
    selectedSolidLegs: { type: 'FeatureCollection', features: selectedSolidFeatures },
    selectedWalkLegs: { type: 'FeatureCollection', features: selectedWalkFeatures },
    altLegs: { type: 'FeatureCollection', features: altFeatures },
    stops: { type: 'FeatureCollection', features: stopFeatures },
  };
}

export interface ApproachingVehicleMatch {
  vehicle: LiveVehiclePosition;
  line: string;
  vehicleType: 'tram' | 'bus';
  distanceMeters: number;
  etaMinutes: number;
  boardingStopName: string;
}

export interface ActiveTransitProgress {
  legIndex: number;
  mode: TransitLegMode;
  line?: string;
  nextStopName: string;
  alightStopName: string;
  stopsRemaining: number;
  distanceToAlightMeters: number;
  shouldPrepareToAlight: boolean;
}

const RADAR_MAX_DISTANCE_M = 3000;
const RADAR_PASSED_BEYOND_M = 180;
const ACTIVE_TRANSIT_MAX_OFF_ROUTE_M = 1500;

function isFiniteCoord(c: LatLng | null | undefined): c is LatLng {
  return Boolean(
    c &&
      typeof c.latitude === 'number' &&
      Number.isFinite(c.latitude) &&
      typeof c.longitude === 'number' &&
      Number.isFinite(c.longitude) &&
      c.latitude >= -90 &&
      c.latitude <= 90 &&
      c.longitude >= -180 &&
      c.longitude <= 180
  );
}

function planarVectorMeters(from: LatLng, to: LatLng): { dx: number; dy: number; distM: number } {
  const refLatRad = ((from.latitude + to.latitude) * 0.5 * Math.PI) / 180;
  const mPerDegLon = 111_320 * Math.max(0.1, Math.cos(refLatRad));
  const dx = (to.longitude - from.longitude) * mPerDegLon;
  const dy = (to.latitude - from.latitude) * 111_320;
  return { dx, dy, distM: Math.hypot(dx, dy) };
}

function compassBearingDeg(dx: number, dy: number): number {
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

function smallestAngleDiffDeg(a: number, b: number): number {
  return Math.abs((((a - b + 540) % 360) - 180));
}

function projectOntoPolylineMeters(
  pt: LatLng,
  polyline: readonly LatLng[]
): { distM: number; alongM: number; totalM: number; cumDistM: number[] } {
  const cumDistM: number[] = [0];
  let totalM = 0;
  for (let i = 1; i < polyline.length; i++) {
    totalM += planarVectorMeters(polyline[i - 1], polyline[i]).distM;
    cumDistM.push(totalM);
  }

  let bestDistM = Infinity;
  let bestAlongM = 0;
  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const seg = planarVectorMeters(a, b);
    const ap = planarVectorMeters(a, pt);
    const segLenSq = seg.dx * seg.dx + seg.dy * seg.dy;
    const t =
      segLenSq > 1e-6
        ? Math.max(0, Math.min(1, (ap.dx * seg.dx + ap.dy * seg.dy) / segLenSq))
        : 0;
    const distM = Math.hypot(ap.dx - seg.dx * t, ap.dy - seg.dy * t);
    if (distM < bestDistM) {
      bestDistM = distM;
      bestAlongM = cumDistM[i] + seg.distM * t;
    }
  }

  return { distM: bestDistM, alongM: bestAlongM, totalM, cumDistM };
}

/**
 * Matches the closest real live GPS tram or bus approaching the boarding stop of a
 * planned route's first public transit leg (within 3000m, heading-aligned when heading
 * or motionBearing is known, rejecting vehicles that have already passed >180m beyond
 * the boarding stop toward the next stop). Zero fabricated positions or ETAs.
 */
export function findApproachingFirstLegVehicle(
  route: PlannedRoute | null | undefined,
  liveVehicles: readonly LiveVehiclePosition[],
  motionBearings?: Readonly<Record<string, number>>
): ApproachingVehicleMatch | null {
  if (
    !route ||
    !Array.isArray(route.legs) ||
    !Array.isArray(liveVehicles) ||
    liveVehicles.length === 0
  ) {
    return null;
  }

  const firstTransitLeg = route.legs.find((l) => PUBLIC_TRANSIT_LEG_MODES.has(l.mode));
  if (
    !firstTransitLeg ||
    (firstTransitLeg.mode !== 'tram' && firstTransitLeg.mode !== 'bus') ||
    !firstTransitLeg.line?.trim() ||
    !isFiniteCoord(firstTransitLeg.fromCoord)
  ) {
    return null;
  }

  const targetLine = firstTransitLeg.line.trim().toUpperCase();
  const targetMode: 'tram' | 'bus' = firstTransitLeg.mode;
  const boardCoord = firstTransitLeg.fromCoord;

  // Determine the initial forward direction leaving the boarding stop
  let nextRefCoord: LatLng | null = null;
  if (Array.isArray(firstTransitLeg.intermediateStops)) {
    for (const st of firstTransitLeg.intermediateStops) {
      if (isFiniteCoord(st.coordinate) && planarVectorMeters(boardCoord, st.coordinate).distM >= 50) {
        nextRefCoord = st.coordinate;
        break;
      }
    }
  }
  if (!nextRefCoord && Array.isArray(firstTransitLeg.coordinates)) {
    for (const c of firstTransitLeg.coordinates) {
      if (isFiniteCoord(c) && planarVectorMeters(boardCoord, c).distM >= 50) {
        nextRefCoord = c;
        break;
      }
    }
  }
  if (!nextRefCoord && isFiniteCoord(firstTransitLeg.toCoord)) {
    nextRefCoord = firstTransitLeg.toCoord;
  }

  const fwdVec = nextRefCoord ? planarVectorMeters(boardCoord, nextRefCoord) : null;
  const hasFwdDir = Boolean(fwdVec && fwdVec.distM >= 30);
  const fx = hasFwdDir ? fwdVec!.dx / fwdVec!.distM : 0;
  const fy = hasFwdDir ? fwdVec!.dy / fwdVec!.distM : 0;
  const legForwardBearing = hasFwdDir ? compassBearingDeg(fwdVec!.dx, fwdVec!.dy) : null;

  let bestVehicle: LiveVehiclePosition | null = null;
  let bestDistM = Infinity;

  for (const v of liveVehicles) {
    if (!v || v.vehicleType !== targetMode || !isFiniteCoord(v.coordinate)) continue;
    if ((v.line ?? '').trim().toUpperCase() !== targetLine) continue;

    const rel = planarVectorMeters(boardCoord, v.coordinate);
    if (rel.distM > RADAR_MAX_DISTANCE_M) continue;

    // Reject vehicles that already passed >180m beyond the boarding stop toward the next stop
    if (hasFwdDir) {
      const alongForwardM = rel.dx * fx + rel.dy * fy;
      if (alongForwardM > RADAR_PASSED_BEYOND_M) {
        continue;
      }
    }

    const rawHeading =
      typeof v.heading === 'number' && Number.isFinite(v.heading)
        ? v.heading
        : motionBearings &&
            typeof motionBearings[v.id] === 'number' &&
            Number.isFinite(motionBearings[v.id])
          ? motionBearings[v.id]
          : null;

    if (rawHeading !== null) {
      const normHeading = ((rawHeading % 360) + 360) % 360;
      if (rel.distM >= 80) {
        const bearingToBoard = compassBearingDeg(-rel.dx, -rel.dy);
        const alignedToBoard = smallestAngleDiffDeg(normHeading, bearingToBoard) <= 75;
        const alignedToLeg =
          legForwardBearing !== null &&
          smallestAngleDiffDeg(normHeading, legForwardBearing) <= 75;
        if (!alignedToBoard && !alignedToLeg) {
          continue;
        }
      } else if (
        legForwardBearing !== null &&
        smallestAngleDiffDeg(normHeading, legForwardBearing) > 95
      ) {
        continue;
      }
    }

    if (rel.distM < bestDistM) {
      bestDistM = rel.distM;
      bestVehicle = v;
    }
  }

  if (!bestVehicle || !Number.isFinite(bestDistM)) {
    return null;
  }

  const speedMps =
    typeof bestVehicle.speedMps === 'number' &&
    Number.isFinite(bestVehicle.speedMps) &&
    bestVehicle.speedMps >= 1.5 &&
    bestVehicle.speedMps <= 20
      ? bestVehicle.speedMps
      : targetMode === 'tram'
        ? 5.0
        : 4.6;
  const distanceMeters = Math.round(bestDistM);
  const etaMinutes =
    distanceMeters < 80 ? 0 : Math.max(1, Math.round(distanceMeters / speedMps / 60));

  return {
    vehicle: bestVehicle,
    line: firstTransitLeg.line.trim(),
    vehicleType: targetMode,
    distanceMeters,
    etaMinutes,
    boardingStopName: firstTransitLeg.fromName || '',
  };
}

/**
 * Projects the user's live GPS coordinate onto the active public transit leg's
 * ordered stops to compute exact stops remaining until the alight stop and
 * whether to alert the user to prepare to alight (`<= 1` stop or `<= 250m`).
 */
export function computeActiveTransitProgress(
  route: PlannedRoute | null | undefined,
  userCoord: LatLng | null | undefined
): ActiveTransitProgress | null {
  if (!route || !Array.isArray(route.legs) || !isFiniteCoord(userCoord)) {
    return null;
  }

  let bestMatch: {
    legIndex: number;
    leg: TransitLeg;
    stops: { name: string; coord: LatLng }[];
    distToLegM: number;
  } | null = null;

  for (let i = 0; i < route.legs.length; i++) {
    const leg = route.legs[i];
    if (!leg || !PUBLIC_TRANSIT_LEG_MODES.has(leg.mode)) continue;

    const rawStops: { name: string; coord: LatLng }[] = [];
    const pushStop = (name: string, coord: LatLng | null | undefined) => {
      if (!isFiniteCoord(coord)) return;
      const prev = rawStops[rawStops.length - 1];
      if (prev && planarVectorMeters(prev.coord, coord).distM < 25) return;
      rawStops.push({ name: name || '', coord });
    };

    pushStop(leg.fromName, leg.fromCoord);
    if (Array.isArray(leg.intermediateStops)) {
      for (const s of leg.intermediateStops) {
        pushStop(s.name, s.coordinate);
      }
    }
    pushStop(leg.toName, leg.toCoord);

    if (rawStops.length < 2) continue;

    const geom =
      Array.isArray(leg.coordinates) && leg.coordinates.length >= 2
        ? leg.coordinates.filter(isFiniteCoord)
        : rawStops.map((s) => s.coord);
    const distToLegM =
      geom.length >= 2
        ? projectOntoPolylineMeters(userCoord, geom).distM
        : Math.min(...rawStops.map((s) => planarVectorMeters(userCoord, s.coord).distM));

    if (distToLegM <= ACTIVE_TRANSIT_MAX_OFF_ROUTE_M && (!bestMatch || distToLegM < bestMatch.distToLegM)) {
      bestMatch = { legIndex: i, leg, stops: rawStops, distToLegM };
    }
  }

  if (!bestMatch) {
    return null;
  }

  const { legIndex, leg, stops } = bestMatch;
  const stopCoords = stops.map((s) => s.coord);
  const proj = projectOntoPolylineMeters(userCoord, stopCoords);
  const lastIdx = stops.length - 1;

  let passedIdx = 0;
  for (let i = 1; i <= lastIdx; i++) {
    if (proj.alongM >= proj.cumDistM[i] - 40) {
      passedIdx = i;
    } else {
      break;
    }
  }

  const stopsRemaining = Math.max(0, lastIdx - passedIdx);
  const nextStopIdx = Math.min(lastIdx, passedIdx + 1);
  const distanceToAlightMeters = Math.round(
    planarVectorMeters(userCoord, stops[lastIdx].coord).distM
  );
  const shouldPrepareToAlight = stopsRemaining <= 1 || distanceToAlightMeters <= 250;

  return {
    legIndex,
    mode: leg.mode,
    ...(leg.line ? { line: leg.line } : {}),
    nextStopName: stops[nextStopIdx].name,
    alightStopName: stops[lastIdx].name,
    stopsRemaining,
    distanceToAlightMeters,
    shouldPrepareToAlight,
  };
}
