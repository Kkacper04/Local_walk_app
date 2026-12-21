/**
 * navigationHelpers.ts — Pure, testable helper utilities for Nawigacja UI.
 *
 * Strictly enforces honest Warsaw ZTM live-vs-scheduled labeling:
 * live badges and delay deltas are emitted ONLY when `isLive === true`.
 */

import type { LatLng } from './geo';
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

export const TRANSIT_VEHICLE_FILTERS: readonly TransitVehicleFilter[] = [
  'all',
  'metro',
  'tram',
  'bus',
  'rail',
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
      return '#6B21A8';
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
      return '#D97706';
    case 'bus':
      return '#7C3AED';
    case 'skm':
      return '#059669';
    case 'wkd':
      return '#2563EB';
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
      return '#E58A1F';
    case 'bus':
      return '#7C3AED';
    case 'metro':
      return '#0052A5';
    case 'skm':
      return '#059669';
    case 'wkd':
      return '#2563EB';
    default:
      return '#7C3AED';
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

/**
 * Builds a MapLibre-ready GeoJSON FeatureCollection for live Warsaw GPS vehicles.
 * Safely drops entries with invalid coordinates and preserves honest null delays
 * whenever no GTFS-matched proxy delay is present.
 */
export function buildLiveVehiclesGeoJson(
  vehicles: readonly LiveVehiclePosition[]
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
  if (!Array.isArray(vehicles)) {
    return { type: 'FeatureCollection', features };
  }

  for (const v of vehicles) {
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

    const color = getLiveVehicleColor(v.vehicleType);
    const hasDelay =
      typeof v.delayMinutes === 'number' && Number.isFinite(v.delayMinutes);
    const safeDelay = hasDelay ? v.delayMinutes : null;

    features.push({
      type: 'Feature',
      properties: {
        id: String(v.id ?? ''),
        line: typeof v.line === 'string' ? v.line.trim().slice(0, 8) : '',
        vehicleType: v.vehicleType,
        color,
        label: typeof v.label === 'string' ? v.label.trim().slice(0, 12) : '',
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
