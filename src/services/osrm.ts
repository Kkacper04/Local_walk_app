/**
 * osrm.ts — Free routing via the official OpenStreetMap-hosted FOSSGIS OSRM routing instance.
 *
 * Endpoints: https://routing.openstreetmap.de/routed-foot/route/v1/foot/...
 *            https://routing.openstreetmap.de/routed-bike/route/v1/bicycle/...
 *
 * We send waypoints as: Start → P1 → P2 → Start (closing the loop).
 * We request full route geometry in GeoJSON format.
 */

import { LatLng } from '../utils/geo';

/** OSRM API base URL for walking/foot profile */
export type ActivityProfile = 'foot' | 'bicycle';

/** OSRM API base URLs for FOSSGIS community routing instance (official OSM-hosted) */
const FOOT_ROUTER_BASE = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot';
const BIKE_ROUTER_BASE = 'https://routing.openstreetmap.de/routed-bike/route/v1/bicycle';

/** Decoded route from OSRM */
export interface RouteResult {
  /** Array of coordinates for rendering on the map */
  coordinates: LatLng[];
  /** Total distance of the route in kilometers */
  distanceKm: number;
  /** Estimated duration in minutes */
  durationMin: number;
}

export async function fetchRoutedLoop(
  start: LatLng,
  waypoints: LatLng[],
  profile: ActivityProfile = 'foot',
  bearings?: string
): Promise<RouteResult> {
  const coords = [
    `${start.longitude},${start.latitude}`,
    ...waypoints.map((wp) => `${wp.longitude},${wp.latitude}`),
    `${start.longitude},${start.latitude}`,
  ].join(';');

  const base = profile === 'foot' ? FOOT_ROUTER_BASE : BIKE_ROUTER_BASE;
  let url = `${base}/${coords}?overview=full&geometries=geojson&steps=false&continue_straight=true`;
  if (bearings) {
    url += `&bearings=${bearings}`;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'WalkLoopApp/1.0',
        'Accept': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(
        `OSRM returned HTTP ${response.status}: ${response.statusText}`
      );
    }

    const data = await response.json();

    if (data.code !== 'Ok') {
      if (bearings) {
        console.warn(`OSRM failed with bearings (${data.code}). Retrying without bearings...`);
        return fetchRoutedLoop(start, waypoints, profile, undefined);
      }
      throw new Error(
        `OSRM routing error: ${data.code} — ${data.message || 'Unknown error'}`
      );
    }

    if (!data.routes || data.routes.length === 0) {
      throw new Error('OSRM returned no routes. Try a different starting point.');
    }

    const route = data.routes[0];

    const coordinates: LatLng[] = route.geometry.coordinates.map(
      ([lng, lat]: [number, number]) => ({
        latitude: lat,
        longitude: lng,
      })
    );

    const distanceKm = route.distance / 1000;

    const speedKmh = profile === 'foot' ? 5 : 16;
    const durationMin = Math.round((distanceKm / speedKmh) * 60);

    return {
      coordinates,
      distanceKm,
      durationMin,
    };
  } catch (error: any) {
    if (bearings) {
      console.warn('OSRM routing failed with bearings, retrying without bearings:', error);
      return fetchRoutedLoop(start, waypoints, profile, undefined);
    }
    if (error.name === 'AbortError') {
      throw new Error(
        'Request timed out. Please check your internet connection and try again.'
      );
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function snapToNearestOSRM(
  point: LatLng,
  profile: ActivityProfile = 'foot'
): Promise<LatLng | null> {
  const base = profile === 'foot' ? FOOT_ROUTER_BASE : BIKE_ROUTER_BASE;
  const nearestBase = base.replace('/route/v1/', '/nearest/v1/');
  const url = `${nearestBase}/${point.longitude},${point.latitude}?number=1`;

  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'WalkLoopApp/1.0',
        'Accept': 'application/json',
      },
    });

    if (!response.ok) {
      return null;
    }

    const data = await response.json();
    if (data.code === 'Ok' && data.waypoints && data.waypoints.length > 0) {
      const [lng, lat] = data.waypoints[0].location;
      return {
        latitude: lat,
        longitude: lng,
      };
    }
  } catch (error) {
    console.warn('OSRM nearest snapping failed:', error);
  }
  return null;
}

