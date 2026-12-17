import type { LatLng, RoutePreference } from './geo';

export const MAX_SAVED_ROUTES = 50;
export const MAX_ACTIVITY_HISTORY = 100;
export const MAX_ROUTE_COORDS = 5000;
export const MAX_STORAGE_ID_LENGTH = 128;
export const SAVED_ROUTES_KEY = '@WalkLoop_savedRoutes';
export const ACTIVITY_HISTORY_KEY = '@WalkLoop_activityHistory';

export interface SavedRoute {
  id: string;
  coordinates: LatLng[];
  distanceKm: number;
  durationMin: number;
  name?: string;
  activity?: 'foot' | 'bicycle';
  routePreference?: RoutePreference;
  createdAt?: number;
  elevationGainM?: number | null;
  elevations?: number[];
}

export interface ActivityEntry {
  id: string;
  completedAt: number;
  activity: 'foot' | 'bicycle';
  routePreference: RoutePreference;
  routeName?: string;
  coveredMeters: number;
  elapsedSeconds: number;
}

export interface ActivitySummary {
  totalSessions: number;
  totalMeters: number;
  totalSeconds: number;
  walkSessions: number;
  cycleSessions: number;
}

export function isValidLatLng(value: unknown): value is LatLng {
  if (!value || typeof value !== 'object') return false;
  const pt = value as Record<string, unknown>;
  return (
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

function parseRoutePreference(
  routePreference: unknown,
  legacyPreferGreen?: unknown
): RoutePreference | undefined {
  if (
    routePreference === 'standard' ||
    routePreference === 'green' ||
    routePreference === 'riverside'
  ) {
    return routePreference;
  }
  if (legacyPreferGreen === true) {
    return 'green';
  }
  return undefined;
}

/**
 * Parses and validates persisted saved routes across v1/v2/v2.1 schemas,
 * preserving legacy `preferGreen` entries and capping at `MAX_SAVED_ROUTES`.
 */
export function parseStoredSavedRoutes(raw: string): SavedRoute[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];

  const valid: SavedRoute[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Record<string, unknown>;
    if (
      typeof candidate.id !== 'string' ||
      candidate.id.length === 0 ||
      candidate.id.length > MAX_STORAGE_ID_LENGTH ||
      typeof candidate.distanceKm !== 'number' ||
      !Number.isFinite(candidate.distanceKm) ||
      candidate.distanceKm <= 0 ||
      typeof candidate.durationMin !== 'number' ||
      !Number.isFinite(candidate.durationMin) ||
      candidate.durationMin < 0 ||
      !Array.isArray(candidate.coordinates)
    ) {
      continue;
    }

    const coordinates = candidate.coordinates
      .filter(isValidLatLng)
      .slice(0, MAX_ROUTE_COORDS)
      .map((c) => ({ latitude: c.latitude, longitude: c.longitude }));

    if (coordinates.length < 2) continue;

    const itemRoute: SavedRoute = {
      id: candidate.id,
      coordinates,
      distanceKm: candidate.distanceKm,
      durationMin: candidate.durationMin,
    };

    if (typeof candidate.name === 'string') {
      const cleanName = candidate.name.trim().slice(0, 60);
      if (cleanName.length > 0) {
        itemRoute.name = cleanName;
      }
    }

    if (candidate.activity === 'foot' || candidate.activity === 'bicycle') {
      itemRoute.activity = candidate.activity;
    }

    if (
      typeof candidate.createdAt === 'number' &&
      Number.isFinite(candidate.createdAt) &&
      candidate.createdAt > 0
    ) {
      itemRoute.createdAt = candidate.createdAt;
    }

    if (candidate.elevationGainM === null) {
      itemRoute.elevationGainM = null;
    } else if (
      typeof candidate.elevationGainM === 'number' &&
      Number.isFinite(candidate.elevationGainM)
    ) {
      itemRoute.elevationGainM = candidate.elevationGainM;
    }

    if (Array.isArray(candidate.elevations)) {
      const validElevations = candidate.elevations.filter(
        (v): v is number =>
          typeof v === 'number' && Number.isFinite(v) && v >= -500 && v <= 9000
      );
      if (validElevations.length >= 2) {
        itemRoute.elevations = validElevations;
      }
    }

    const resolvedPref = parseRoutePreference(
      candidate.routePreference,
      candidate.preferGreen
    );
    if (resolvedPref) {
      itemRoute.routePreference = resolvedPref;
    }

    valid.push(itemRoute);
  }

  return valid.slice(-MAX_SAVED_ROUTES);
}

/**
 * Parses and validates persisted completed activity history entries,
 * capping at `MAX_ACTIVITY_HISTORY`.
 */
export function parseStoredActivityHistory(raw: string): ActivityEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];

  const valid: ActivityEntry[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Record<string, unknown>;
    if (
      typeof candidate.id !== 'string' ||
      candidate.id.length === 0 ||
      candidate.id.length > MAX_STORAGE_ID_LENGTH ||
      typeof candidate.completedAt !== 'number' ||
      !Number.isFinite(candidate.completedAt) ||
      candidate.completedAt <= 0 ||
      (candidate.activity !== 'foot' && candidate.activity !== 'bicycle') ||
      typeof candidate.coveredMeters !== 'number' ||
      !Number.isFinite(candidate.coveredMeters) ||
      candidate.coveredMeters < 0 ||
      typeof candidate.elapsedSeconds !== 'number' ||
      !Number.isFinite(candidate.elapsedSeconds) ||
      candidate.elapsedSeconds < 0
    ) {
      continue;
    }

    const entry: ActivityEntry = {
      id: candidate.id,
      completedAt: candidate.completedAt,
      activity: candidate.activity,
      routePreference:
        parseRoutePreference(candidate.routePreference) ?? 'standard',
      coveredMeters: candidate.coveredMeters,
      elapsedSeconds: candidate.elapsedSeconds,
    };

    if (typeof candidate.routeName === 'string') {
      const cleanName = candidate.routeName.trim().slice(0, 60);
      if (cleanName.length > 0) {
        entry.routeName = cleanName;
      }
    }

    valid.push(entry);
  }

  return valid.slice(0, MAX_ACTIVITY_HISTORY);
}

/**
 * Aggregates lifetime session counts, distance, and elapsed duration across activity history.
 */
export function summarizeActivityHistory(
  entries: readonly ActivityEntry[]
): ActivitySummary {
  let totalMeters = 0;
  let totalSeconds = 0;
  let walkSessions = 0;
  let cycleSessions = 0;

  for (const entry of entries) {
    if (Number.isFinite(entry.coveredMeters) && entry.coveredMeters > 0) {
      totalMeters += entry.coveredMeters;
    }
    if (Number.isFinite(entry.elapsedSeconds) && entry.elapsedSeconds > 0) {
      totalSeconds += entry.elapsedSeconds;
    }
    if (entry.activity === 'bicycle') {
      cycleSessions++;
    } else {
      walkSessions++;
    }
  }

  return {
    totalSessions: entries.length,
    totalMeters,
    totalSeconds,
    walkSessions,
    cycleSessions,
  };
}
