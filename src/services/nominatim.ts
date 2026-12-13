import type { LatLng } from '../utils/geo';

const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'LocalWalkApp/1.0 (https://github.com/Kkacper04/Local_walk_app)';
const REQUEST_TIMEOUT_MS = 6000;
const MIN_REQUEST_INTERVAL_MS = 1100;
const RATE_LIMIT_COOLDOWN_MS = 15000;

let nextAllowedRequestAt = 0;
let rateLimitedUntil = 0;

export interface PlaceSearchResult {
  id: string;
  title: string;
  subtitle: string;
  displayName: string;
  coordinate: LatLng;
}

export type PlaceSearchErrorCode = 'RATE_LIMITED' | 'TIMEOUT' | 'NETWORK_ERROR';

export class PlaceSearchError extends Error {
  readonly code: PlaceSearchErrorCode;

  constructor(code: PlaceSearchErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'PlaceSearchError';
    this.code = code;
    Object.setPrototypeOf(this, PlaceSearchError.prototype);
  }
}

function createAbortError(): Error {
  const err = new Error('Request aborted');
  err.name = 'AbortError';
  return err;
}

function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return signal?.aborted ? Promise.reject(createAbortError()) : Promise.resolve();
  }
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

function parseFiniteCoord(value: unknown, min: number, max: number): number | null {
  let num: number;
  if (typeof value === 'number') {
    num = value;
  } else if (typeof value === 'string' && value.trim() !== '') {
    num = Number(value);
  } else {
    return null;
  }

  if (!Number.isFinite(num) || num < min || num > max) {
    return null;
  }
  return num;
}

/**
 * Parses and validates raw Nominatim search JSON results, splitting `display_name`
 * into a concise `title` + `subtitle` and deduplicating by ID and coordinates.
 */
export function parseNominatimResults(raw: unknown): PlaceSearchResult[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const results: PlaceSearchResult[] = [];
  const seenIds = new Set<string>();
  const seenCoords = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue;
    }

    const record = item as Record<string, unknown>;
    const latitude = parseFiniteCoord(record.lat, -90, 90);
    const longitude = parseFiniteCoord(record.lon, -180, 180);
    if (latitude === null || longitude === null) {
      continue;
    }

    const rawDisplayName =
      typeof record.display_name === 'string' ? record.display_name.trim() : '';
    const rawName = typeof record.name === 'string' ? record.name.trim() : '';
    const displayName =
      rawDisplayName ||
      rawName ||
      `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;

    const parts = displayName
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);

    const title = rawName || parts[0] || displayName;
    const remainingParts =
      parts.length > 0 && parts[0].toLowerCase() === title.toLowerCase()
        ? parts.slice(1)
        : parts;
    const subtitle = remainingParts.join(', ');

    const id =
      record.place_id !== undefined &&
      record.place_id !== null &&
      String(record.place_id).trim() !== ''
        ? String(record.place_id)
        : `${latitude.toFixed(5)},${longitude.toFixed(5)}`;

    const coordKey = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
    if (seenIds.has(id) || seenCoords.has(coordKey)) {
      continue;
    }

    seenIds.add(id);
    seenCoords.add(coordKey);

    results.push({
      id,
      title,
      subtitle,
      displayName,
      coordinate: { latitude, longitude },
    });
  }

  return results;
}

/**
 * Searches OpenStreetMap Nominatim for places matching `query`.
 * Enforces >= 3 characters, 1100ms inter-request spacing, 15s 429 cooldown,
 * and a 6000ms timeout while respecting caller cancellation via `signal`.
 */
export async function searchPlaces(
  query: string,
  options?: { near?: LatLng; language?: 'pl' | 'en'; signal?: AbortSignal }
): Promise<PlaceSearchResult[]> {
  if (options?.signal?.aborted) {
    throw createAbortError();
  }

  const trimmed = query.trim();
  if (trimmed.length < 3) {
    return [];
  }

  if (Date.now() < rateLimitedUntil) {
    throw new PlaceSearchError('RATE_LIMITED', 'Nominatim rate limit cooldown active');
  }

  const now = Date.now();
  const scheduledAt = Math.max(now, nextAllowedRequestAt);
  nextAllowedRequestAt = scheduledAt + MIN_REQUEST_INTERVAL_MS;

  const waitMs = scheduledAt - now;
  if (waitMs > 0) {
    await delayWithSignal(waitMs, options?.signal);
  }

  if (options?.signal?.aborted) {
    throw createAbortError();
  }

  const params = new URLSearchParams({
    format: 'jsonv2',
    q: trimmed,
    limit: '5',
    addressdetails: '1',
  });

  const near = options?.near;
  if (
    near &&
    Number.isFinite(near.latitude) &&
    Number.isFinite(near.longitude)
  ) {
    const minLon = Math.max(-180, near.longitude - 0.5).toFixed(4);
    const maxLat = Math.min(90, near.latitude + 0.5).toFixed(4);
    const maxLon = Math.min(180, near.longitude + 0.5).toFixed(4);
    const minLat = Math.max(-90, near.latitude - 0.5).toFixed(4);
    params.set('viewbox', `${minLon},${maxLat},${maxLon},${minLat}`);
    params.set('bounded', '0');
  }

  const url = `${NOMINATIM_SEARCH_URL}?${params.toString()}`;
  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    let response: Response;
    try {
      response = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          'Accept': 'application/json',
          'Accept-Language': options?.language ?? 'en',
        },
      });
    } catch (error: any) {
      if (options?.signal?.aborted) {
        throw createAbortError();
      }
      if (timedOut || error?.name === 'AbortError') {
        throw new PlaceSearchError('TIMEOUT', 'Place search timed out');
      }
      throw new PlaceSearchError(
        'NETWORK_ERROR',
        error?.message || 'Place search network error'
      );
    }

    if (response.status === 429) {
      rateLimitedUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
      throw new PlaceSearchError('RATE_LIMITED', 'Nominatim rate limit exceeded');
    }

    if (!response.ok) {
      throw new PlaceSearchError(
        'NETWORK_ERROR',
        `Nominatim returned HTTP ${response.status}`
      );
    }

    const data = await response.json();
    return parseNominatimResults(data);
  } catch (error: any) {
    if (options?.signal?.aborted) {
      throw createAbortError();
    }
    if (error instanceof PlaceSearchError) {
      throw error;
    }
    if (timedOut || error?.name === 'AbortError') {
      throw new PlaceSearchError('TIMEOUT', 'Place search timed out');
    }
    throw new PlaceSearchError(
      'NETWORK_ERROR',
      error?.message || 'Unexpected place search error'
    );
  } finally {
    clearTimeout(timeoutId);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}
