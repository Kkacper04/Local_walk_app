/**
 * WalkMapScreen.tsx — Main screen of the WalkLoop app.
 *
 * Uses MapLibre GL (free, open-source) with OpenFreeMap vector basemaps.
 * No Google Maps dependency, no API keys, zero cost.
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View,
  StyleSheet,
  StatusBar,
  Text,
  NativeSyntheticEvent,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Share,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Map,
  Camera,
  UserLocation,
  GeoJSONSource,
  Layer,
  type CameraRef,
  type PressEvent,
  type LngLatBounds,
} from '@maplibre/maplibre-react-native';
import * as Location from 'expo-location';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Feather } from '@expo/vector-icons';

import {
  LatLng,
  generateLoopWaypoints,
  generateReturnWalkWaypoints,
  generateRiversideWaypoints,
  detectOverlapPercentage,
  computeKmMilestones,
  reverseRouteCoordinates,
  getDistanceKm,
  formatDistance,
  type RoutePreference,
} from '../utils/geo';
import {
  fetchRoutedLoop,
  fetchRoutedPath,
  RouteResult,
  ActivityProfile,
  RoutingError,
} from '../services/osrm';
import {
  fetchElevationProfile,
  reverseElevationProfile,
  type ElevationProfile,
} from '../services/elevation';
import {
  fetchMetroAlerts,
  type MetroAlertsSnapshot,
} from '../services/metroAlerts';
import { type MetroRideSegment } from '../data/warsawMetro';
import { buildShareRouteText } from '../utils/gpx';
import {
  buildRouteTrackIndex,
  computeRouteProgress,
  splitRouteAtDistance,
  updateOffRouteState,
  formatElapsedTime,
  formatPaceOrSpeed,
  type RouteTrackIndex,
} from '../utils/tracking';
import {
  snapWaypointsBatch,
  discoverRiversideCorridor,
  type RiversideCorridor,
} from '../services/overpass';
import { type PlaceSearchResult } from '../services/nominatim';
import { BottomPanel } from '../components/BottomPanel';
import { DirectionKey, resolveBearing } from '../components/DirectionSelector';
import { PlaceSearchModal } from '../components/PlaceSearchModal';
import { TrackingHud } from '../components/TrackingHud';
import {
  MetroPlannerModal,
  type MetroWalkPlanRequest,
} from '../components/MetroPlannerModal';
import { COLORS } from '../theme';
import { useI18n } from '../i18n';

type MapTheme = 'dark' | 'light';

const MAP_STYLES: Record<MapTheme, string> = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/liberty',
};

interface SavedRoute {
  id: string;
  coordinates: LatLng[];
  distanceKm: number;
  durationMin: number;
  name?: string;
  activity?: ActivityProfile;
  createdAt?: number;
  elevationGainM?: number | null;
  elevations?: number[];
  routePreference?: RoutePreference;
}

const DEFAULT_LOCATION: LatLng = {
  latitude: 52.2297,
  longitude: 21.0122,
};

const SAVED_ROUTES_STORAGE_KEY = '@WalkLoop_savedRoutes';
const MAP_THEME_STORAGE_KEY = '@WalkLoop_mapTheme';
const GPS_TIMEOUT_MS = 10000;
const INTERNET_CHECK_TIMEOUT_MS = 5000;
const MAX_ROUTE_ATTEMPTS = 5;
const ROUTE_GENERATION_BUDGET_MS = 28000;
const MAX_SAVED_ROUTES = 50;
const DIRECTION_RETRY_OFFSETS = [15, -15, 25, -25, 35, -35, 45];

function toLngLat(pt: LatLng): [number, number] {
  return [pt.longitude, pt.latitude];
}

function toGeoJSONPoint(pt: LatLng): GeoJSON.Feature<GeoJSON.Point> {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Point',
      coordinates: [pt.longitude, pt.latitude],
    },
  };
}

function toGeoJSONLine(coords: LatLng[]): GeoJSON.Feature<GeoJSON.LineString> {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'LineString',
      coordinates: coords.map(c => [c.longitude, c.latitude]),
    },
  };
}

function isValidLatLng(value: unknown): value is LatLng {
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

function parseStoredSavedRoutes(raw: string): SavedRoute[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) return [];

  const valid: SavedRoute[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Record<string, unknown>;
    if (
      typeof candidate.id !== 'string' ||
      candidate.id.length === 0 ||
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
      .map(c => ({ latitude: c.latitude, longitude: c.longitude }));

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

    if (
      candidate.routePreference === 'standard' ||
      candidate.routePreference === 'green' ||
      candidate.routePreference === 'riverside'
    ) {
      itemRoute.routePreference = candidate.routePreference;
    } else if (candidate.preferGreen === true) {
      itemRoute.routePreference = 'green';
    }

    valid.push(itemRoute);
  }

  return valid.slice(-MAX_SAVED_ROUTES);
}

async function getGpsPositionWithFallback(): Promise<LatLng | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const loc = await Promise.race([
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('GPS_TIMEOUT')), GPS_TIMEOUT_MS);
      }),
    ]);
    return {
      latitude: loc.coords.latitude,
      longitude: loc.coords.longitude,
    };
  } catch {
    try {
      const lastKnown = await Location.getLastKnownPositionAsync({
        maxAge: 300000,
      });
      if (lastKnown) {
        return {
          latitude: lastKnown.coords.latitude,
          longitude: lastKnown.coords.longitude,
        };
      }
    } catch {
      // Ignore fallback error and return null
    }
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function checkHasInternet(): Promise<boolean> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), INTERNET_CHECK_TIMEOUT_MS);
  try {
    const response = await fetch('https://www.google.com', {
      method: 'HEAD',
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function WalkMapScreen() {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();

  const [mapTheme, setMapTheme] = useState<MapTheme>('dark');
  const [startPoint, setStartPoint] = useState<LatLng>(DEFAULT_LOCATION);
  const [distance, setDistance] = useState<number>(5);
  const [direction, setDirection] = useState<DirectionKey>('RANDOM');
  const [routeCoords, setRouteCoords] = useState<LatLng[]>([]);
  const [routeInfo, setRouteInfo] = useState<{
    distanceKm: number;
    durationMin: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [routePreference, setRoutePreference] = useState<RoutePreference>('standard');
  const [activeRoutePreference, setActiveRoutePreference] = useState<RoutePreference>('standard');
  const [activity, setActivity] = useState<ActivityProfile>('foot');
  const [error, setError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [locationLoading, setLocationLoading] = useState(true);
  const [locationPermissionGranted, setLocationPermissionGranted] = useState(false);
  const [savedRoutes, setSavedRoutes] = useState<SavedRoute[]>([]);
  const [selectedSavedId, setSelectedSavedId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [metroAlerts, setMetroAlerts] = useState<MetroAlertsSnapshot | null>(null);
  const [metroAlertsLoading, setMetroAlertsLoading] = useState(false);
  const [metroModalOpen, setMetroModalOpen] = useState(false);
  const [activeMetroLeg, setActiveMetroLeg] = useState<MetroRideSegment | null>(null);
  const [elevationProfile, setElevationProfile] = useState<ElevationProfile | null>(null);
  const [trackingActive, setTrackingActive] = useState(false);
  const [trackingPaused, setTrackingPaused] = useState(false);
  const [trackingActivity, setTrackingActivity] = useState<ActivityProfile>('foot');
  const [trackingElapsedSeconds, setTrackingElapsedSeconds] = useState(0);
  const [trackingCoveredMeters, setTrackingCoveredMeters] = useState(0);
  const [trackingMatchedDistMeters, setTrackingMatchedDistMeters] = useState(0);
  const [trackingRemainingMeters, setTrackingRemainingMeters] = useState(0);
  const [trackingProgressRatio, setTrackingProgressRatio] = useState(0);
  const [trackingIsOffRoute, setTrackingIsOffRoute] = useState(false);
  const [trackingDistanceToRouteMeters, setTrackingDistanceToRouteMeters] = useState(0);
  const [trackingFollowUser, setTrackingFollowUser] = useState(true);

  const cameraRef = useRef<CameraRef>(null);
  const mapLoadedRef = useRef(false);
  const pendingInitialFlyToRef = useRef<LatLng | null>(null);
  const userMovedStartRef = useRef(false);
  const storageLoadedRef = useRef(false);
  const generateSeqRef = useRef(0);
  const generateAbortRef = useRef<AbortController | null>(null);
  const elevationAbortRef = useRef<AbortController | null>(null);
  const routeReversedRef = useRef(false);
  const variantSeedRef = useRef(0);
  const lastMetroRequestRef = useRef<MetroWalkPlanRequest | null>(null);
  const metroSideSignRef = useRef<1 | -1>(1);
  const metroAlertsAbortRef = useRef<AbortController | null>(null);
  const trackIndexRef = useRef<RouteTrackIndex | null>(null);
  const trackingWatchRef = useRef<Location.LocationSubscription | null>(null);
  const trackingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const trackingSessionRef = useRef(0);
  const trackingPausedRef = useRef(false);
  const trackingFollowRef = useRef(true);
  const accumulatedMsRef = useRef(0);
  const resumedAtRef = useRef(0);
  const lastFixRef = useRef<LatLng | null>(null);
  const coveredMetersRef = useRef(0);
  const matchedDistMetersRef = useRef(0);
  const offRouteRef = useRef(false);
  const consecutiveFarFixesRef = useRef(0);
  const trackingActivityRef = useRef<ActivityProfile>('foot');
  const tRef = useRef(t);
  tRef.current = t;

  const clearElevation = useCallback(() => {
    elevationAbortRef.current?.abort();
    elevationAbortRef.current = null;
    setElevationProfile(null);
    routeReversedRef.current = false;
  }, []);

  const stopTrackingResources = useCallback(() => {
    trackingSessionRef.current += 1;
    trackIndexRef.current = null;
    if (trackingWatchRef.current) {
      trackingWatchRef.current.remove();
      trackingWatchRef.current = null;
    }
    if (trackingTimerRef.current) {
      clearInterval(trackingTimerRef.current);
      trackingTimerRef.current = null;
    }
  }, []);

  const fitBoundsToCoords = useCallback((coords: LatLng[]) => {
    if (!cameraRef.current || coords.length === 0) return;

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const c of coords) {
      if (!Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) continue;
      if (c.latitude < minLat) minLat = c.latitude;
      if (c.latitude > maxLat) maxLat = c.latitude;
      if (c.longitude < minLng) minLng = c.longitude;
      if (c.longitude > maxLng) maxLng = c.longitude;
    }

    if (!Number.isFinite(minLat) || !Number.isFinite(minLng)) return;

    try {
      if (Math.abs(maxLat - minLat) < 1e-5 && Math.abs(maxLng - minLng) < 1e-5) {
        cameraRef.current.flyTo({
          center: [minLng, minLat],
          zoom: 15,
          duration: 800,
        });
        return;
      }

      const bounds: LngLatBounds = [minLng, minLat, maxLng, maxLat];
      cameraRef.current.fitBounds(bounds, {
        padding: { top: 80, right: 60, bottom: 340, left: 60 },
        duration: 1000,
      });
    } catch (camErr) {
      console.warn('Failed to fit camera bounds:', camErr);
    }
  }, []);

  useEffect(() => {
    let active = true;

    (async () => {
      try {
        const servicesEnabled = await Location.hasServicesEnabledAsync();
        if (!active) return;
        if (!servicesEnabled) {
          setError(tRef.current.locationDisabled);
          return;
        }

        const { status } = await Location.requestForegroundPermissionsAsync();
        if (!active) return;
        if (status !== 'granted') {
          setLocationPermissionGranted(false);
          setError(tRef.current.noLocationPermission);
          return;
        }
        setLocationPermissionGranted(true);

        const userLoc = await getGpsPositionWithFallback();
        if (!active) return;
        if (!userLoc) {
          setError(tRef.current.locationFailed);
          return;
        }

        if (!userMovedStartRef.current) {
          setStartPoint(userLoc);
          if (mapLoadedRef.current && cameraRef.current) {
            try {
              cameraRef.current.flyTo({
                center: toLngLat(userLoc),
                zoom: 14,
                duration: 800,
              });
            } catch (camErr) {
              console.warn('Startup camera flyTo failed:', camErr);
            }
          } else {
            pendingInitialFlyToRef.current = userLoc;
          }
        }
      } catch {
        if (active) {
          setError(tRef.current.locationFailed);
        }
      } finally {
        if (active) {
          setLocationLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;

    AsyncStorage.getItem(SAVED_ROUTES_STORAGE_KEY)
      .then(stored => {
        if (!active || !stored) return;
        const validated = parseStoredSavedRoutes(stored);
        if (validated.length > 0) {
          setSavedRoutes(prev => (prev.length > 0 ? prev : validated));
        }
      })
      .catch(err => console.warn('Failed to load saved routes from storage:', err))
      .finally(() => {
        storageLoadedRef.current = true;
      });

    AsyncStorage.getItem(MAP_THEME_STORAGE_KEY)
      .then(stored => {
        if (active && (stored === 'dark' || stored === 'light')) {
          setMapTheme(stored);
        }
      })
      .catch(err => console.warn('Failed to load map theme from storage:', err));

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!storageLoadedRef.current) return;
    if (savedRoutes.length === 0) {
      AsyncStorage.removeItem(SAVED_ROUTES_STORAGE_KEY).catch(err =>
        console.warn('Failed to remove saved routes from storage:', err)
      );
    } else {
      const capped = savedRoutes.slice(-MAX_SAVED_ROUTES);
      AsyncStorage.setItem(SAVED_ROUTES_STORAGE_KEY, JSON.stringify(capped)).catch(err =>
        console.warn('Failed to persist saved routes to storage:', err)
      );
    }
  }, [savedRoutes]);

  useEffect(() => {
    variantSeedRef.current = 0;
  }, [direction]);

  useEffect(() => {
    const controller = new AbortController();
    metroAlertsAbortRef.current = controller;
    setMetroAlertsLoading(true);

    fetchMetroAlerts({ signal: controller.signal })
      .then(snapshot => {
        if (!controller.signal.aborted) {
          setMetroAlerts(snapshot);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) {
          setMetroAlertsLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      generateAbortRef.current?.abort();
      elevationAbortRef.current?.abort();
      metroAlertsAbortRef.current?.abort();
      stopTrackingResources();
    };
  }, [stopTrackingResources]);

  const handleRefreshMetroAlerts = useCallback(() => {
    metroAlertsAbortRef.current?.abort();
    const controller = new AbortController();
    metroAlertsAbortRef.current = controller;
    setMetroAlertsLoading(true);

    fetchMetroAlerts({ forceRefresh: true, signal: controller.signal })
      .then(snapshot => {
        if (!controller.signal.aborted) {
          setMetroAlerts(snapshot);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) {
          setMetroAlertsLoading(false);
        }
      });
  }, []);

  const handleToggleMapTheme = useCallback(() => {
    const next: MapTheme = mapTheme === 'dark' ? 'light' : 'dark';
    setMapTheme(next);
    AsyncStorage.setItem(MAP_THEME_STORAGE_KEY, next).catch(err =>
      console.warn('Failed to persist map theme:', err)
    );
  }, [mapTheme]);

  const handleDidFinishLoadingMap = useCallback(() => {
    mapLoadedRef.current = true;
    const pending = pendingInitialFlyToRef.current;
    if (pending && !userMovedStartRef.current && cameraRef.current) {
      pendingInitialFlyToRef.current = null;
      try {
        cameraRef.current.flyTo({
          center: toLngLat(pending),
          zoom: 14,
          duration: 800,
        });
      } catch (camErr) {
        console.warn('Pending startup camera flyTo failed:', camErr);
      }
    }
  }, []);

  const handleLongPress = useCallback(
    (event: NativeSyntheticEvent<PressEvent>) => {
      if (loading || trackingActive) return;
      const { lngLat } = event.nativeEvent;
      if (!Array.isArray(lngLat) || lngLat.length < 2) return;

      userMovedStartRef.current = true;
      pendingInitialFlyToRef.current = null;
      variantSeedRef.current = 0;
      lastMetroRequestRef.current = null;
      setActiveMetroLeg(null);
      setStartPoint({ latitude: lngLat[1], longitude: lngLat[0] });
      setRouteCoords([]);
      setRouteInfo(null);
      setSelectedSavedId(null);
      clearElevation();
      setInfoNotice(null);
      setError(null);
    },
    [loading, trackingActive, clearElevation]
  );

  const mapRoutingErrorToMessage = useCallback(
    async (err: unknown, isStale: () => boolean): Promise<string | null> => {
      if (isStale()) return null;

      if (err instanceof RoutingError) {
        switch (err.code) {
          case 'NO_INTERNET': {
            const hasInternet = await checkHasInternet();
            if (isStale()) return null;
            return hasInternet ? t.serverDown : t.noInternet;
          }
          case 'RATE_LIMITED':
            return t.rateLimited;
          case 'SERVER_ERROR':
            return t.serverDown;
          case 'TIMEOUT':
            return t.routeTimeout;
          case 'NO_ROUTE':
            return t.routeFailed;
        }
      }

      if (err instanceof Error && err.message) {
        const lower = err.message.toLowerCase();
        if (lower.includes('network request failed') || lower.includes('failed to fetch')) {
          const hasInternet = await checkHasInternet();
          if (isStale()) return null;
          return hasInternet ? t.serverDown : t.noInternet;
        }
        if (lower.includes('timed out') || err.name === 'AbortError') {
          return t.serverTimeout;
        }
        return err.message;
      }

      return t.unexpectedError;
    },
    [t]
  );

  const applyGeneratedRouteResult = useCallback(
    (
      result: RouteResult,
      genSeq: number,
      resolvedPreference: RoutePreference,
      usedFallback: boolean,
      boundsCoords?: LatLng[]
    ) => {
      setSelectedSavedId(null);
      routeReversedRef.current = false;
      setActiveRoutePreference(resolvedPreference);
      setInfoNotice(usedFallback ? t.riversideFallbackNotice : null);
      setRouteCoords(result.coordinates);
      setRouteInfo({
        distanceKm: result.distanceKm,
        durationMin: result.durationMin,
      });

      fitBoundsToCoords(boundsCoords ?? result.coordinates);

      const elevController = new AbortController();
      elevationAbortRef.current = elevController;
      fetchElevationProfile(result.coordinates, elevController.signal)
        .then(profile => {
          if (elevController.signal.aborted || generateSeqRef.current !== genSeq) return;
          if (!profile) {
            setElevationProfile(null);
            return;
          }
          setElevationProfile(
            routeReversedRef.current ? reverseElevationProfile(profile) : profile
          );
        })
        .catch(() => {});
    },
    [fitBoundsToCoords, t.riversideFallbackNotice]
  );

  const generateWalkLoopRoute = useCallback(
    async (
      origin: LatLng,
      requestedKm: number,
      loopActivity: ActivityProfile,
      pref: RoutePreference,
      baseBearing: number,
      variantOffset: number = 0,
      boundsExtraCoords?: LatLng[]
    ) => {
      if (loading) return;

      generateAbortRef.current?.abort();
      const controller = new AbortController();
      generateAbortRef.current = controller;
      const seq = ++generateSeqRef.current;

      const isStale = () => controller.signal.aborted || generateSeqRef.current !== seq;

      setLoading(true);
      setError(null);
      setInfoNotice(null);
      clearElevation();

      try {
        const generationStartedAt = Date.now();
        let effectivePref: RoutePreference = pref;
        let usedFallback = false;
        let corridor: RiversideCorridor | null = null;

        if (pref === 'riverside') {
          corridor = await discoverRiversideCorridor(
            origin,
            requestedKm,
            loopActivity,
            controller.signal
          );
          if (isStale()) return;
          if (!corridor) {
            effectivePref = 'green';
            usedFallback = true;
          }
        }

        let currentBearing = baseBearing;
        let shrinkFactor = 0.56;
        let skipOverpass = false;

        let bestCandidate: {
          result: RouteResult;
          overlapRatio: number;
          score: number;
        } | null = null;
        let lastRecoverableError: RoutingError | null = null;

        const advanceRetryBearing = (attempt: number): number => {
          if (direction === 'RANDOM') {
            return (baseBearing + (attempt + 1) * 55 + (Math.random() - 0.5) * 40 + 360) % 360;
          }
          const offset = DIRECTION_RETRY_OFFSETS[attempt % DIRECTION_RETRY_OFFSETS.length];
          return (baseBearing + offset + 360) % 360;
        };

        const snapLoopWaypoints = async (
          rawWaypoints: LatLng[],
          currentShrink: number,
          loopPreferGreen: boolean
        ): Promise<LatLng[]> => {
          const maxSnap = loopPreferGreen ? 300 : 250;
          const safeDist = Math.max(0.4, requestedKm);
          const sideKm = Math.max(0.08, (safeDist / 4) * currentShrink);
          const snapRadius = Math.max(40, Math.min(maxSnap, Math.round(sideKm * 400)));
          const areaRadiusMeters = Math.round(sideKm * 1500);

          const batchSnapped = await snapWaypointsBatch(rawWaypoints, {
            preferGreen: loopPreferGreen,
            activity: loopActivity,
            radiusMeters: snapRadius,
            fallbackRadiusMeters: snapRadius,
            areaCenter: origin,
            areaRadiusMeters,
          });

          if (isStale()) return rawWaypoints;

          return rawWaypoints.map((pt, idx) => batchSnapped[idx] ?? pt);
        };

        for (let attempt = 0; attempt < MAX_ROUTE_ATTEMPTS; attempt++) {
          if (isStale()) return;
          if (attempt > 0 && Date.now() - generationStartedAt >= ROUTE_GENERATION_BUDGET_MS) {
            break;
          }

          let attemptWaypoints: LatLng[];
          if (effectivePref === 'riverside' && corridor) {
            const riversideRes = generateRiversideWaypoints(
              origin,
              requestedKm,
              corridor,
              attempt + variantOffset
            );
            if (riversideRes.usedRiverside && riversideRes.waypoints.length > 0) {
              attemptWaypoints = riversideRes.waypoints;
            } else {
              effectivePref = 'green';
              usedFallback = true;
              const dense = loopActivity === 'foot';
              const wp = generateLoopWaypoints(
                origin,
                requestedKm,
                currentBearing,
                45,
                dense,
                shrinkFactor
              );
              attemptWaypoints = skipOverpass ? wp : await snapLoopWaypoints(wp, shrinkFactor, true);
            }
          } else {
            const loopPreferGreen = effectivePref !== 'standard';
            const dense = loopPreferGreen && loopActivity === 'foot';
            const wp = generateLoopWaypoints(
              origin,
              requestedKm,
              currentBearing,
              45,
              dense,
              shrinkFactor
            );
            attemptWaypoints = skipOverpass
              ? wp
              : await snapLoopWaypoints(wp, shrinkFactor, loopPreferGreen);
          }
          if (isStale()) return;

          let result: RouteResult;
          try {
            result = await fetchRoutedLoop(
              origin,
              attemptWaypoints,
              loopActivity,
              undefined,
              controller.signal
            );
          } catch (routeErr: unknown) {
            if (isStale()) return;
            if (
              routeErr instanceof RoutingError &&
              (routeErr.code === 'NO_ROUTE' || routeErr.code === 'TIMEOUT')
            ) {
              lastRecoverableError = routeErr;
              if (routeErr.code === 'TIMEOUT') {
                skipOverpass = true;
              }
              if (routeErr.code === 'NO_ROUTE' && effectivePref === 'riverside') {
                effectivePref = 'green';
                usedFallback = true;
              }
              if (
                attempt < MAX_ROUTE_ATTEMPTS - 1 &&
                Date.now() - generationStartedAt < ROUTE_GENERATION_BUDGET_MS
              ) {
                currentBearing = advanceRetryBearing(attempt);
                continue;
              }
              break;
            }
            throw routeErr;
          }
          if (isStale()) return;

          const overlapRatio = detectOverlapPercentage(result.coordinates);
          const distanceRatio = requestedKm > 0 ? result.distanceKm / requestedKm : 1;
          const distanceError = Math.abs(result.distanceKm - requestedKm) / Math.max(0.4, requestedKm);
          const score = overlapRatio * 4 + distanceError;

          if (!bestCandidate || score < bestCandidate.score) {
            bestCandidate = { result, overlapRatio, score };
          }

          const isOverlapOk = overlapRatio <= 0.02;
          const isDistanceInBand = distanceRatio >= 0.7 && distanceRatio <= 1.35;
          if (isOverlapOk && isDistanceInBand) {
            break;
          }

          if (
            attempt < MAX_ROUTE_ATTEMPTS - 1 &&
            Date.now() - generationStartedAt < ROUTE_GENERATION_BUDGET_MS
          ) {
            if (result.distanceKm > 0 && !isDistanceInBand) {
              shrinkFactor = Math.max(
                0.25,
                Math.min(0.9, shrinkFactor * (requestedKm / result.distanceKm))
              );
            }
            currentBearing = advanceRetryBearing(attempt);
          }
        }

        if (isStale()) return;

        if (!bestCandidate) {
          throw lastRecoverableError ?? new Error(t.routeFailed);
        }

        const actualDistanceKm = bestCandidate.result.distanceKm;
        if (actualDistanceKm < requestedKm * 0.3 || actualDistanceKm > requestedKm * 3.0) {
          throw new Error(t.routeDistanceMismatch(actualDistanceKm.toFixed(1), requestedKm));
        }

        const resolvedPreference: RoutePreference = usedFallback ? 'green' : effectivePref;
        const boundsCoords =
          boundsExtraCoords && boundsExtraCoords.length > 0
            ? [...boundsExtraCoords, ...bestCandidate.result.coordinates]
            : bestCandidate.result.coordinates;
        applyGeneratedRouteResult(
          bestCandidate.result,
          seq,
          resolvedPreference,
          usedFallback,
          boundsCoords
        );
      } catch (err: unknown) {
        const message = await mapRoutingErrorToMessage(err, isStale);
        if (message) {
          setError(message);
        }
      } finally {
        if (generateSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [loading, direction, t, clearElevation, applyGeneratedRouteResult, mapRoutingErrorToMessage]
  );

  const handleGenerate = useCallback(async () => {
    if (loading) return;
    lastMetroRequestRef.current = null;
    setActiveMetroLeg(null);
    setInfoNotice(null);
    const baseBearing = (resolveBearing(direction) + variantSeedRef.current * 55) % 360;
    await generateWalkLoopRoute(
      startPoint,
      distance,
      activity,
      routePreference,
      baseBearing,
      variantSeedRef.current
    );
  }, [
    loading,
    direction,
    startPoint,
    distance,
    activity,
    routePreference,
    generateWalkLoopRoute,
  ]);

  const runMetroWalkGeneration = useCallback(
    async (
      req: MetroWalkPlanRequest,
      variantOffset: number,
      sideSign: 1 | -1
    ) => {
      if (loading || trackingActive) return;

      const reqPref: RoutePreference =
        req.routePreference ?? (req.preferGreen ? 'green' : 'standard');

      if (req.walkMode === 'loop') {
        const baseBearing = (resolveBearing(direction) + variantOffset * 55) % 360;
        await generateWalkLoopRoute(
          req.ride.toStation.coordinate,
          req.walkDistanceKm,
          'foot',
          reqPref,
          baseBearing,
          variantOffset,
          req.ride.coordinates
        );
        return;
      }

      generateAbortRef.current?.abort();
      const controller = new AbortController();
      generateAbortRef.current = controller;
      const seq = ++generateSeqRef.current;

      const isStale = () => controller.signal.aborted || generateSeqRef.current !== seq;

      setLoading(true);
      setError(null);
      setInfoNotice(null);
      clearElevation();

      try {
        const fromCoord = req.ride.toStation.coordinate;
        const toCoord = req.ride.fromStation.coordinate;
        const directKm = getDistanceKm(fromCoord, toCoord);

        let effectivePref: RoutePreference = reqPref;
        let usedFallback = false;
        let viaWaypoints: LatLng[] = [];

        if (reqPref === 'riverside') {
          const corridor = await discoverRiversideCorridor(
            fromCoord,
            Math.max(req.walkDistanceKm, directKm + 1),
            'foot',
            controller.signal
          );
          if (isStale()) return;

          if (corridor && corridor.spinePoints.length > 0) {
            const maxDetourKm = Math.max(req.walkDistanceKm * 1.45, directKm * 1.8);
            const corridorCandidates = corridor.spinePoints.filter(pt => {
              const dStart = getDistanceKm(fromCoord, pt);
              const dEnd = getDistanceKm(pt, toCoord);
              return dStart >= 0.15 && dEnd >= 0.15 && dStart + dEnd <= maxDetourKm;
            });

            if (corridorCandidates.length > 0) {
              if (corridorCandidates.length === 1) {
                viaWaypoints = [corridorCandidates[0]];
              } else {
                const firstIdx = Math.floor(corridorCandidates.length * 0.25);
                const secondIdx = Math.min(
                  corridorCandidates.length - 1,
                  Math.max(firstIdx + 1, Math.floor(corridorCandidates.length * 0.75))
                );
                const pair = [corridorCandidates[firstIdx], corridorCandidates[secondIdx]];
                viaWaypoints = sideSign === 1 ? pair : [pair[1], pair[0]];
              }
            }
          }

          if (viaWaypoints.length === 0) {
            effectivePref = 'green';
            usedFallback = true;
          }
        }

        if (effectivePref !== 'riverside') {
          const rawVia = generateReturnWalkWaypoints(
            fromCoord,
            toCoord,
            req.walkDistanceKm,
            sideSign
          );

          viaWaypoints = rawVia;
          if (effectivePref === 'green' && rawVia.length > 0) {
            const snappedVia = await snapWaypointsBatch(rawVia, {
              preferGreen: true,
              activity: 'foot',
              radiusMeters: 250,
              fallbackRadiusMeters: 250,
              areaCenter: fromCoord,
            });
            if (isStale()) return;
            viaWaypoints = rawVia.map((pt, idx) => snappedVia[idx] ?? pt);
          }
        }

        let result: RouteResult;
        try {
          result = await fetchRoutedPath(
            fromCoord,
            toCoord,
            viaWaypoints,
            'foot',
            controller.signal
          );
        } catch (pathErr: unknown) {
          if (isStale()) return;
          if (
            pathErr instanceof RoutingError &&
            pathErr.code === 'NO_ROUTE' &&
            viaWaypoints.length > 0
          ) {
            if (effectivePref === 'riverside') {
              effectivePref = 'green';
              usedFallback = true;
            }
            result = await fetchRoutedPath(
              fromCoord,
              toCoord,
              [],
              'foot',
              controller.signal
            );
          } else {
            throw pathErr;
          }
        }

        if (isStale()) return;

        applyGeneratedRouteResult(
          result,
          seq,
          usedFallback ? 'green' : effectivePref,
          usedFallback,
          [...req.ride.coordinates, ...result.coordinates]
        );
      } catch (err: unknown) {
        const message = await mapRoutingErrorToMessage(err, isStale);
        if (message) {
          setError(message);
        }
      } finally {
        if (generateSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [
      loading,
      trackingActive,
      direction,
      generateWalkLoopRoute,
      clearElevation,
      applyGeneratedRouteResult,
      mapRoutingErrorToMessage,
    ]
  );

  const handlePlanMetroWalk = useCallback(
    (req: MetroWalkPlanRequest) => {
      if (loading || trackingActive) return;

      const reqPref: RoutePreference =
        req.routePreference ?? (req.preferGreen ? 'green' : 'standard');

      lastMetroRequestRef.current = {
        ...req,
        routePreference: reqPref,
        preferGreen: reqPref !== 'standard',
      };
      metroSideSignRef.current = 1;
      variantSeedRef.current = 0;
      userMovedStartRef.current = true;
      pendingInitialFlyToRef.current = null;

      setMetroModalOpen(false);
      setActivity('foot');
      setDistance(req.walkDistanceKm);
      setRoutePreference(reqPref);
      setSelectedSavedId(null);
      setInfoNotice(null);
      setError(null);
      setActiveMetroLeg(req.ride);
      setStartPoint(req.ride.toStation.coordinate);

      void runMetroWalkGeneration(lastMetroRequestRef.current, 0, 1);
    },
    [loading, trackingActive, runMetroWalkGeneration]
  );

  const handleTryAnother = useCallback(() => {
    if (loading) return;
    if (lastMetroRequestRef.current) {
      variantSeedRef.current += 1;
      metroSideSignRef.current = metroSideSignRef.current === 1 ? -1 : 1;
      void runMetroWalkGeneration(
        lastMetroRequestRef.current,
        variantSeedRef.current,
        metroSideSignRef.current
      );
      return;
    }
    variantSeedRef.current += 1;
    void handleGenerate();
  }, [loading, handleGenerate, runMetroWalkGeneration]);

  const handleReverseRoute = useCallback(() => {
    if (loading || routeCoords.length < 2) return;
    routeReversedRef.current = !routeReversedRef.current;
    setRouteCoords(prev => reverseRouteCoordinates(prev));
    setElevationProfile(prev => (prev ? reverseElevationProfile(prev) : null));
    setError(null);
  }, [loading, routeCoords.length]);

  const handleAcceptRoute = useCallback(() => {
    if (loading || routeCoords.length === 0 || !routeInfo) return;
    const newSaved: SavedRoute = {
      id: `route_${Date.now()}`,
      coordinates: [...routeCoords],
      distanceKm: routeInfo.distanceKm,
      durationMin: routeInfo.durationMin,
      activity,
      createdAt: Date.now(),
      elevationGainM: elevationProfile?.gainMeters ?? null,
      elevations: elevationProfile?.elevations ? [...elevationProfile.elevations] : undefined,
      routePreference: activeRoutePreference,
    };
    variantSeedRef.current = 0;
    lastMetroRequestRef.current = null;
    setSavedRoutes(prev => [...prev, newSaved].slice(-MAX_SAVED_ROUTES));
    setSelectedSavedId(null);
    setActiveMetroLeg(null);
    setRouteCoords([]);
    setRouteInfo(null);
    clearElevation();
    setInfoNotice(null);
    setError(null);
  }, [
    loading,
    routeCoords,
    routeInfo,
    activity,
    elevationProfile,
    activeRoutePreference,
    clearElevation,
  ]);

  const handleRejectRoute = useCallback(() => {
    if (loading) return;
    variantSeedRef.current = 0;
    lastMetroRequestRef.current = null;
    setActiveMetroLeg(null);
    setRouteCoords([]);
    setRouteInfo(null);
    clearElevation();
    setInfoNotice(null);
    setError(null);
  }, [loading, clearElevation]);

  const handleClearSavedRoutes = useCallback(() => {
    setSavedRoutes([]);
    setSelectedSavedId(null);
    setError(null);
  }, []);

  const handleRemoveSavedRoute = useCallback((routeId: string) => {
    setSavedRoutes(prev => prev.filter(r => r.id !== routeId));
    setSelectedSavedId(prev => (prev === routeId ? null : prev));
    setError(null);
  }, []);

  const handleRenameSavedRoute = useCallback((routeId: string, rawName: string) => {
    const trimmed = rawName.trim().slice(0, 60);
    setSavedRoutes(prev =>
      prev.map(r => {
        if (r.id !== routeId) return r;
        const updated = { ...r };
        if (trimmed.length > 0) {
          updated.name = trimmed;
        } else {
          delete updated.name;
        }
        return updated;
      })
    );
    setError(null);
  }, []);

  const handleCloseSavedRoute = useCallback(() => {
    setSelectedSavedId(null);
    setError(null);
  }, []);

  const handleLoadSavedRoute = useCallback(
    (routeId: string) => {
      if (loading || trackingActive) return;
      const target = savedRoutes.find(r => r.id === routeId);
      if (!target) return;

      setSelectedSavedId(routeId);
      lastMetroRequestRef.current = null;
      setActiveMetroLeg(null);
      setRouteCoords([]);
      setRouteInfo(null);
      clearElevation();
      setInfoNotice(null);
      setError(null);
      fitBoundsToCoords(target.coordinates);
    },
    [loading, trackingActive, savedRoutes, fitBoundsToCoords, clearElevation]
  );

  const handleLocateMe = useCallback(async () => {
    if (loading || locationLoading) return;

    setError(null);
    setLocationLoading(true);
    try {
      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!servicesEnabled) {
        setError(t.locationDisabled);
        return;
      }

      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocationPermissionGranted(false);
        setError(t.noLocationPermissionShort);
        return;
      }
      setLocationPermissionGranted(true);

      const userLoc = await getGpsPositionWithFallback();
      if (!userLoc) {
        setError(t.locateMeFailed);
        return;
      }

      userMovedStartRef.current = true;
      pendingInitialFlyToRef.current = null;
      variantSeedRef.current = 0;
      lastMetroRequestRef.current = null;
      setActiveMetroLeg(null);
      setStartPoint(userLoc);
      setRouteCoords([]);
      setRouteInfo(null);
      setSelectedSavedId(null);
      clearElevation();
      setInfoNotice(null);

      try {
        cameraRef.current?.flyTo({
          center: toLngLat(userLoc),
          zoom: 14,
          duration: 1000,
        });
      } catch (camErr) {
        console.warn('LocateMe camera flyTo failed:', camErr);
      }
    } catch (err: unknown) {
      console.warn('LocateMe error:', err);
      setError(t.locateMeFailed);
    } finally {
      setLocationLoading(false);
    }
  }, [loading, locationLoading, t, clearElevation]);

  const handleDismissError = useCallback(() => {
    setError(null);
  }, []);

  const handleDismissInfoNotice = useCallback(() => {
    setInfoNotice(null);
  }, []);

  const handleSelectPlace = useCallback((place: PlaceSearchResult) => {
    userMovedStartRef.current = true;
    pendingInitialFlyToRef.current = null;
    variantSeedRef.current = 0;
    lastMetroRequestRef.current = null;
    setActiveMetroLeg(null);
    setStartPoint(place.coordinate);
    setRouteCoords([]);
    setRouteInfo(null);
    setSelectedSavedId(null);
    clearElevation();
    setInfoNotice(null);
    setError(null);
    setSearchOpen(false);

    try {
      cameraRef.current?.flyTo({
        center: toLngLat(place.coordinate),
        zoom: 14,
        duration: 750,
      });
    } catch (camErr) {
      console.warn('Place selection camera flyTo failed:', camErr);
    }
  }, [clearElevation]);

  const displayedSavedRoute = useMemo(() => {
    if (selectedSavedId) {
      const match = savedRoutes.find(r => r.id === selectedSavedId);
      if (match) return match;
    }
    return savedRoutes.length > 0 ? savedRoutes[savedRoutes.length - 1] : null;
  }, [savedRoutes, selectedSavedId]);

  const selectedSavedRoute = useMemo(
    () => (selectedSavedId ? savedRoutes.find(r => r.id === selectedSavedId) ?? null : null),
    [savedRoutes, selectedSavedId]
  );

  const savedRoutesInfo = useMemo(
    () =>
      savedRoutes.map(r => ({
        id: r.id,
        distanceKm: r.distanceKm,
        durationMin: r.durationMin,
        name: r.name,
        activity: r.activity,
        createdAt: r.createdAt,
        elevationGainM: r.elevationGainM,
        routePreference: r.routePreference,
      })),
    [savedRoutes]
  );

  const handleShareRoute = useCallback(async () => {
    let shareInput: Parameters<typeof buildShareRouteText>[0] | null = null;

    if (routeCoords.length > 0 && routeInfo) {
      shareInput = {
        name: activity === 'bicycle' ? t.defaultCycleRouteName : t.defaultWalkRouteName,
        coordinates: routeCoords,
        activity,
        distanceKm: routeInfo.distanceKm,
        durationMin: routeInfo.durationMin,
        elevationGainM: elevationProfile?.gainMeters ?? null,
      };
    } else if (selectedSavedRoute) {
      const fallbackName =
        selectedSavedRoute.activity === 'bicycle'
          ? t.defaultCycleRouteName
          : t.defaultWalkRouteName;
      shareInput = {
        name: selectedSavedRoute.name || fallbackName,
        coordinates: selectedSavedRoute.coordinates,
        activity: selectedSavedRoute.activity,
        distanceKm: selectedSavedRoute.distanceKm,
        durationMin: selectedSavedRoute.durationMin,
        elevationGainM: selectedSavedRoute.elevationGainM ?? null,
        createdAt: selectedSavedRoute.createdAt,
      };
    }

    if (!shareInput) return;

    const message = buildShareRouteText(shareInput, {
      distance: t.distance,
      duration: t.routeTime,
      elevation: t.elevationGain,
      startPoint: t.startPointLabel,
      gpxHeader: t.gpxDataHeader,
    });

    try {
      await Share.share({
        title: shareInput.name,
        message,
      });
    } catch (err) {
      console.warn('Share route failed:', err);
    }
  }, [routeCoords, routeInfo, activity, elevationProfile, selectedSavedRoute, t]);

  const handleStartRoute = useCallback(async () => {
    if (loading || trackingActive) return;

    let coords: LatLng[] = [];
    let trackAct: ActivityProfile = activity;

    if (routeCoords.length >= 2) {
      coords = routeCoords;
      trackAct = activity;
    } else if (selectedSavedRoute && selectedSavedRoute.coordinates.length >= 2) {
      coords = selectedSavedRoute.coordinates;
      trackAct = selectedSavedRoute.activity ?? activity;
    } else {
      return;
    }

    try {
      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!servicesEnabled) {
        setError(t.locationDisabled);
        return;
      }

      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocationPermissionGranted(false);
        setError(t.noLocationPermissionShort);
        return;
      }
      setLocationPermissionGranted(true);
    } catch {
      setError(t.locationFailed);
      return;
    }

    stopTrackingResources();
    const sessionId = ++trackingSessionRef.current;
    const index = buildRouteTrackIndex(coords);

    trackIndexRef.current = index;
    trackingActivityRef.current = trackAct;
    trackingPausedRef.current = false;
    trackingFollowRef.current = true;
    accumulatedMsRef.current = 0;
    resumedAtRef.current = Date.now();
    lastFixRef.current = null;
    coveredMetersRef.current = 0;
    matchedDistMetersRef.current = 0;
    offRouteRef.current = false;
    consecutiveFarFixesRef.current = 0;

    setError(null);
    setTrackingActivity(trackAct);
    setTrackingPaused(false);
    setTrackingFollowUser(true);
    setTrackingElapsedSeconds(0);
    setTrackingCoveredMeters(0);
    setTrackingMatchedDistMeters(0);
    setTrackingRemainingMeters(index.totalDistMeters);
    setTrackingProgressRatio(0);
    setTrackingIsOffRoute(false);
    setTrackingDistanceToRouteMeters(0);
    setTrackingActive(true);

    trackingTimerRef.current = setInterval(() => {
      const totalMs =
        accumulatedMsRef.current +
        (trackingPausedRef.current ? 0 : Date.now() - resumedAtRef.current);
      setTrackingElapsedSeconds(Math.floor(totalMs / 1000));
    }, 1000);

    try {
      const subscription = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          timeInterval: 2000,
          distanceInterval: 5,
        },
        loc => {
          if (trackingSessionRef.current !== sessionId || trackingPausedRef.current) {
            return;
          }
          const accuracy = loc.coords.accuracy;
          if (accuracy != null && accuracy > 40) {
            return;
          }

          const currentFix: LatLng = {
            latitude: loc.coords.latitude,
            longitude: loc.coords.longitude,
          };

          if (lastFixRef.current) {
            const stepMeters = getDistanceKm(lastFixRef.current, currentFix) * 1000;
            if (stepMeters <= 120) {
              coveredMetersRef.current += stepMeters;
              setTrackingCoveredMeters(coveredMetersRef.current);
            }
          }
          lastFixRef.current = currentFix;

          const activeIndex = trackIndexRef.current;
          if (activeIndex) {
            const progress = computeRouteProgress(
              activeIndex,
              currentFix,
              matchedDistMetersRef.current
            );
            matchedDistMetersRef.current = progress.matchedDistMeters;
            setTrackingMatchedDistMeters(progress.matchedDistMeters);
            setTrackingRemainingMeters(progress.remainingMeters);
            setTrackingProgressRatio(progress.progressRatio);
            setTrackingDistanceToRouteMeters(progress.distanceToRouteMeters);

            const offRouteNext = updateOffRouteState(
              offRouteRef.current,
              consecutiveFarFixesRef.current,
              progress.distanceToRouteMeters
            );
            offRouteRef.current = offRouteNext.isOffRoute;
            consecutiveFarFixesRef.current = offRouteNext.consecutiveFarFixes;
            setTrackingIsOffRoute(offRouteNext.isOffRoute);
          }

          if (trackingFollowRef.current && cameraRef.current) {
            try {
              cameraRef.current.flyTo({
                center: toLngLat(currentFix),
                zoom: 16,
                duration: 500,
              });
            } catch {
              // Ignore transient camera errors during tracking
            }
          }
        }
      );

      if (trackingSessionRef.current !== sessionId || !trackIndexRef.current) {
        subscription.remove();
        return;
      }
      trackingWatchRef.current = subscription;
    } catch (err) {
      console.warn('Tracking watchPositionAsync failed:', err);
      if (trackingSessionRef.current === sessionId) {
        stopTrackingResources();
        trackIndexRef.current = null;
        setTrackingActive(false);
        setError(t.locationFailed);
      }
    }
  }, [loading, trackingActive, activity, routeCoords, selectedSavedRoute, stopTrackingResources, t]);

  const handleTogglePause = useCallback(() => {
    if (!trackingActive) return;
    if (trackingPausedRef.current) {
      resumedAtRef.current = Date.now();
      trackingPausedRef.current = false;
      setTrackingPaused(false);
    } else {
      accumulatedMsRef.current += Date.now() - resumedAtRef.current;
      trackingPausedRef.current = true;
      setTrackingPaused(true);
    }
  }, [trackingActive]);

  const handleToggleFollow = useCallback(() => {
    setTrackingFollowUser(prev => {
      const next = !prev;
      trackingFollowRef.current = next;
      return next;
    });
  }, []);

  const handleFinishTracking = useCallback(() => {
    if (!trackingActive) return;
    const finalMs =
      accumulatedMsRef.current +
      (trackingPausedRef.current ? 0 : Date.now() - resumedAtRef.current);
    const finalSeconds = Math.max(0, Math.floor(finalMs / 1000));
    const finalCoveredMeters = coveredMetersRef.current;
    const finalActivity = trackingActivityRef.current;

    stopTrackingResources();
    setTrackingActive(false);
    setTrackingPaused(false);
    setTrackingMatchedDistMeters(0);

    const coveredStr =
      finalCoveredMeters < 1000
        ? `${Math.round(finalCoveredMeters)} m`
        : formatDistance(finalCoveredMeters / 1000);
    const elapsedStr = formatElapsedTime(finalSeconds);
    const paceStr = formatPaceOrSpeed(finalCoveredMeters, finalSeconds, finalActivity);
    const paceLabel = finalActivity === 'bicycle' ? t.speedLabel : t.paceLabel;

    Alert.alert(
      t.activitySummaryTitle,
      `${t.coveredDist}: ${coveredStr}\n${t.elapsedTime}: ${elapsedStr}\n${paceLabel}: ${paceStr}`,
      [{ text: t.done }]
    );
  }, [trackingActive, stopTrackingResources, t]);

  const completedTrailGeoJSON = useMemo(() => {
    if (!trackingActive || trackingMatchedDistMeters <= 0 || !trackIndexRef.current) {
      return null;
    }
    const { completed } = splitRouteAtDistance(
      trackIndexRef.current,
      trackingMatchedDistMeters
    );
    return completed.length >= 2 ? toGeoJSONLine(completed) : null;
  }, [trackingActive, trackingMatchedDistMeters]);

  const savedRouteGeoJSON = useMemo(
    () =>
      displayedSavedRoute && displayedSavedRoute.coordinates.length > 0
        ? toGeoJSONLine(displayedSavedRoute.coordinates)
        : null,
    [displayedSavedRoute]
  );

  const activeRouteGeoJSON = useMemo(
    () => (routeCoords.length > 0 ? toGeoJSONLine(routeCoords) : null),
    [routeCoords]
  );

  const displayedRouteCoords = useMemo(() => {
    if (routeCoords.length > 0) return routeCoords;
    return displayedSavedRoute?.coordinates ?? [];
  }, [routeCoords, displayedSavedRoute]);

  const milestonesGeoJSON = useMemo<GeoJSON.FeatureCollection<GeoJSON.Point> | null>(() => {
    if (displayedRouteCoords.length < 2) return null;
    const milestones = computeKmMilestones(displayedRouteCoords);
    if (milestones.length === 0) return null;
    return {
      type: 'FeatureCollection',
      features: milestones.map(m => ({
        type: 'Feature',
        properties: { label: String(m.km) },
        geometry: {
          type: 'Point',
          coordinates: [m.coordinate.longitude, m.coordinate.latitude],
        },
      })),
    };
  }, [displayedRouteCoords]);

  const startPointGeoJSON = useMemo(() => toGeoJSONPoint(startPoint), [startPoint]);

  const metroLineGeoJSON = useMemo(
    () =>
      activeMetroLeg && activeMetroLeg.coordinates.length >= 2
        ? toGeoJSONLine(activeMetroLeg.coordinates)
        : null,
    [activeMetroLeg]
  );

  const metroStationsGeoJSON = useMemo<GeoJSON.FeatureCollection<GeoJSON.Point> | null>(() => {
    if (!activeMetroLeg || activeMetroLeg.stations.length === 0) return null;
    const lastIdx = activeMetroLeg.stations.length - 1;
    return {
      type: 'FeatureCollection',
      features: activeMetroLeg.stations.map((s, idx) => ({
        type: 'Feature',
        properties: {
          name: s.name,
          isEnd: idx === 0 || idx === lastIdx ? 1 : 0,
        },
        geometry: {
          type: 'Point',
          coordinates: [s.coordinate.longitude, s.coordinate.latitude],
        },
      })),
    };
  }, [activeMetroLeg]);

  const activeMapStyle = MAP_STYLES[mapTheme];
  const isLightMap = mapTheme === 'light';
  const routeCasingColor = isLightMap ? COLORS.routeCasingLight : COLORS.routeCasingDark;
  const floatingIconColor = isLightMap ? '#141615' : COLORS.textPrimary;
  const floatingSurfaceStyle = isLightMap
    ? styles.floatingSurfaceLight
    : styles.floatingSurfaceDark;

  const topOffset = Math.max(insets.top, 12) + 8;
  const locateDisabled = loading || locationLoading || trackingActive;
  const searchDisabled = loading || trackingActive;
  const metroDisabled = loading || trackingActive;
  const themeToggleLabel = mapTheme === 'dark' ? t.lightMap : t.darkMap;
  const m1HasAlert = (metroAlerts?.activeByLine.M1.length ?? 0) > 0;
  const m2HasAlert = (metroAlerts?.activeByLine.M2.length ?? 0) > 0;
  const metroOffline = !metroAlerts || Boolean(metroAlerts.offlineFallback);
  const m1DotColor = m1HasAlert ? COLORS.error : metroOffline ? COLORS.textMuted : COLORS.success;
  const m2DotColor = m2HasAlert ? COLORS.error : metroOffline ? COLORS.textMuted : COLORS.success;

  return (
    <View style={styles.container}>
      <StatusBar
        barStyle={isLightMap && !searchOpen && !metroModalOpen ? 'dark-content' : 'light-content'}
        translucent
        backgroundColor="transparent"
      />

      <Map
        style={styles.map}
        mapStyle={activeMapStyle}
        onLongPress={handleLongPress}
        onDidFinishLoadingMap={handleDidFinishLoadingMap}
        logo={false}
        attribution={true}
        attributionPosition={{ top: topOffset + 48, right: 16 }}
        compass={true}
        compassPosition={{ top: topOffset, right: 16 }}
      >
        <Camera
          ref={cameraRef}
          initialViewState={{
            center: toLngLat(DEFAULT_LOCATION),
            zoom: 14,
          }}
        />

        {locationPermissionGranted && <UserLocation />}

        {metroLineGeoJSON && activeMetroLeg && (
          <GeoJSONSource id="metro-leg-source" data={metroLineGeoJSON}>
            <Layer
              id="metro-leg-casing"
              type="line"
              paint={{
                'line-color': routeCasingColor,
                'line-width': 8,
              }}
              layout={{
                'line-cap': 'round',
                'line-join': 'round',
              }}
            />
            <Layer
              id="metro-leg-inner"
              type="line"
              paint={{
                'line-color': activeMetroLeg.line === 'M1' ? COLORS.metroM1 : COLORS.metroM2,
                'line-width': 5,
              }}
              layout={{
                'line-cap': 'round',
                'line-join': 'round',
              }}
            />
          </GeoJSONSource>
        )}

        {metroStationsGeoJSON && activeMetroLeg && (
          <GeoJSONSource id="metro-stations-source" data={metroStationsGeoJSON}>
            <Layer
              id="metro-stations-circle"
              type="circle"
              paint={{
                'circle-radius': 6,
                'circle-color': '#FFFFFF',
                'circle-stroke-width': 2.5,
                'circle-stroke-color':
                  activeMetroLeg.line === 'M1' ? COLORS.metroM1 : COLORS.metroM2,
              }}
            />
            <Layer
              id="metro-stations-label"
              type="symbol"
              filter={['==', ['get', 'isEnd'], 1]}
              layout={{
                'text-field': ['get', 'name'],
                'text-font': ['Noto Sans Regular'],
                'text-size': 11,
                'text-offset': [0, 1.5],
                'text-allow-overlap': false,
              }}
              paint={{
                'text-color': isLightMap ? '#141615' : '#F4F5F3',
                'text-halo-color': isLightMap ? '#FFFFFF' : '#111312',
                'text-halo-width': 1.5,
              }}
            />
          </GeoJSONSource>
        )}

        {savedRouteGeoJSON && (
          <GeoJSONSource id="saved-route-source" data={savedRouteGeoJSON}>
            <Layer
              id="saved-route-outline"
              type="line"
              paint={{
                'line-color': COLORS.routeSavedOutline,
                'line-width': 11,
              }}
              layout={{
                'line-cap': 'round',
                'line-join': 'round',
              }}
            />
            <Layer
              id="saved-route-casing"
              type="line"
              paint={{
                'line-color': routeCasingColor,
                'line-width': 7.5,
              }}
              layout={{
                'line-cap': 'round',
                'line-join': 'round',
              }}
            />
            <Layer
              id="saved-route-inner"
              type="line"
              paint={{
                'line-color': COLORS.routeSaved,
                'line-width': 3.5,
              }}
              layout={{
                'line-cap': 'round',
                'line-join': 'round',
              }}
            />
          </GeoJSONSource>
        )}

        {activeRouteGeoJSON && (
          <GeoJSONSource id="active-route-source" data={activeRouteGeoJSON}>
            <Layer
              id="active-route-outline"
              type="line"
              paint={{
                'line-color': COLORS.routeOutline,
                'line-width': 12,
              }}
              layout={{
                'line-cap': 'round',
                'line-join': 'round',
              }}
            />
            <Layer
              id="active-route-casing"
              type="line"
              paint={{
                'line-color': routeCasingColor,
                'line-width': 7.5,
              }}
              layout={{
                'line-cap': 'round',
                'line-join': 'round',
              }}
            />
            <Layer
              id="active-route-inner"
              type="line"
              paint={{
                'line-color': COLORS.route,
                'line-width': 4,
              }}
              layout={{
                'line-cap': 'round',
                'line-join': 'round',
              }}
            />
          </GeoJSONSource>
        )}

        {completedTrailGeoJSON && (
          <GeoJSONSource id="completed-trail-source" data={completedTrailGeoJSON}>
            <Layer
              id="completed-trail-casing"
              type="line"
              paint={{
                'line-color': routeCasingColor,
                'line-width': 8,
              }}
              layout={{
                'line-cap': 'round',
                'line-join': 'round',
              }}
            />
            <Layer
              id="completed-trail-inner"
              type="line"
              paint={{
                'line-color': COLORS.accentLight,
                'line-width': 4.5,
              }}
              layout={{
                'line-cap': 'round',
                'line-join': 'round',
              }}
            />
          </GeoJSONSource>
        )}

        {milestonesGeoJSON && (
          <GeoJSONSource id="route-milestones-source" data={milestonesGeoJSON}>
            <Layer
              id="route-milestones-circle"
              type="circle"
              paint={{
                'circle-radius': 10,
                'circle-color': isLightMap ? '#FFFFFF' : '#191C1A',
                'circle-stroke-width': 2,
                'circle-stroke-color': routeCoords.length > 0 ? COLORS.route : COLORS.routeSaved,
              }}
            />
            <Layer
              id="route-milestones-label"
              type="symbol"
              layout={{
                'text-field': ['get', 'label'],
                'text-font': ['Noto Sans Regular'],
                'text-size': 10,
                'text-allow-overlap': false,
              }}
              paint={{
                'text-color': isLightMap ? '#141615' : '#F4F5F3',
              }}
            />
          </GeoJSONSource>
        )}

        <GeoJSONSource id="start-marker-source" data={startPointGeoJSON}>
          <Layer
            id="start-marker-halo"
            type="circle"
            paint={{
              'circle-radius': 18,
              'circle-color': COLORS.route,
              'circle-opacity': 0.18,
            }}
          />
          <Layer
            id="start-marker-body"
            type="circle"
            paint={{
              'circle-radius': 9,
              'circle-color': COLORS.route,
              'circle-stroke-width': 3,
              'circle-stroke-color': '#FFFFFF',
            }}
          />
          <Layer
            id="start-marker-core"
            type="circle"
            paint={{
              'circle-radius': 3,
              'circle-color': '#FFFFFF',
            }}
          />
        </GeoJSONSource>
      </Map>

      {locationLoading && (
        <View
          style={[
            styles.loadingOverlay,
            floatingSurfaceStyle,
            {
              top: topOffset + 102,
              maxWidth: Math.max(180, windowWidth - 112),
            },
          ]}
        >
          <ActivityIndicator size="small" color={COLORS.accent} style={styles.loadingIcon} />
          <Text
            style={[styles.loadingText, { color: floatingIconColor }]}
            numberOfLines={1}
          >
            {t.locatingGps}
          </Text>
        </View>
      )}

      <TouchableOpacity
        style={[
          styles.locateButton,
          floatingSurfaceStyle,
          { top: topOffset },
          locateDisabled && styles.topButtonDisabled,
        ]}
        onPress={handleLocateMe}
        disabled={locateDisabled}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={locationLoading ? t.locatingGps : 'GPS'}
        accessibilityState={{ disabled: locateDisabled, busy: locationLoading }}
      >
        <Feather name="navigation" size={19} color={floatingIconColor} />
      </TouchableOpacity>

      <TouchableOpacity
        style={[
          styles.themeButton,
          floatingSurfaceStyle,
          { top: topOffset },
        ]}
        onPress={handleToggleMapTheme}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={themeToggleLabel}
        accessibilityState={{ selected: mapTheme === 'dark' }}
      >
        <Feather
          name={mapTheme === 'dark' ? 'sun' : 'moon'}
          size={19}
          color={floatingIconColor}
        />
      </TouchableOpacity>

      <TouchableOpacity
        style={[
          styles.searchButton,
          floatingSurfaceStyle,
          { top: topOffset },
          searchDisabled && styles.topButtonDisabled,
        ]}
        onPress={() => setSearchOpen(true)}
        disabled={searchDisabled}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={t.searchPlace}
        accessibilityState={{ disabled: searchDisabled }}
      >
        <Feather name="search" size={19} color={floatingIconColor} />
      </TouchableOpacity>

      <TouchableOpacity
        style={[
          styles.metroPill,
          floatingSurfaceStyle,
          { top: topOffset + 54 },
          metroDisabled && styles.topButtonDisabled,
        ]}
        onPress={() => setMetroModalOpen(true)}
        disabled={metroDisabled}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={t.metroPillLabel}
        accessibilityState={{ disabled: metroDisabled }}
      >
        <View style={styles.metroPillSegment}>
          <View style={[styles.metroLineBadge, { backgroundColor: COLORS.metroM1 }]}>
            <Text style={styles.metroLineBadgeText}>M1</Text>
          </View>
          <View style={[styles.metroStatusDot, { backgroundColor: m1DotColor }]} />
        </View>
        <View
          style={[
            styles.metroPillDivider,
            { backgroundColor: isLightMap ? 'rgba(17, 19, 18, 0.12)' : COLORS.borderStrong },
          ]}
        />
        <View style={styles.metroPillSegment}>
          <View style={[styles.metroLineBadge, { backgroundColor: COLORS.metroM2 }]}>
            <Text style={styles.metroLineBadgeText}>M2</Text>
          </View>
          <View style={[styles.metroStatusDot, { backgroundColor: m2DotColor }]} />
        </View>
      </TouchableOpacity>

      {trackingActive ? (
        <TrackingHud
          activity={trackingActivity}
          paused={trackingPaused}
          elapsedSeconds={trackingElapsedSeconds}
          coveredMeters={trackingCoveredMeters}
          remainingMeters={trackingRemainingMeters}
          progressRatio={trackingProgressRatio}
          isOffRoute={trackingIsOffRoute}
          distanceToRouteMeters={trackingDistanceToRouteMeters}
          followUser={trackingFollowUser}
          onToggleFollow={handleToggleFollow}
          onTogglePause={handleTogglePause}
          onFinish={handleFinishTracking}
        />
      ) : (
        <BottomPanel
          distance={distance}
          onDistanceChange={setDistance}
          direction={direction}
          onDirectionChange={setDirection}
          activity={activity}
          onActivityChange={setActivity}
          routePreference={routePreference}
          onRoutePreferenceChange={setRoutePreference}
          activeRoutePreference={activeRoutePreference}
          onGenerate={handleGenerate}
          loading={loading}
          error={error}
          onDismissError={handleDismissError}
          infoNotice={infoNotice}
          onDismissInfoNotice={handleDismissInfoNotice}
          routeDistance={routeInfo?.distanceKm ?? null}
          routeDuration={routeInfo?.durationMin ?? null}
          elevationGainM={
            routeInfo
              ? (elevationProfile?.gainMeters ?? null)
              : (selectedSavedRoute?.elevationGainM ?? null)
          }
          elevations={
            routeInfo ? elevationProfile?.elevations : selectedSavedRoute?.elevations
          }
          metroLeg={activeMetroLeg}
          hasActiveRoute={routeCoords.length > 0}
          onAcceptRoute={handleAcceptRoute}
          onRejectRoute={handleRejectRoute}
          onTryAnother={handleTryAnother}
          onReverseRoute={handleReverseRoute}
          onShareRoute={handleShareRoute}
          onStartRoute={handleStartRoute}
          savedRoutes={savedRoutesInfo}
          selectedSavedId={selectedSavedId}
          onClearSavedRoutes={handleClearSavedRoutes}
          onRemoveSavedRoute={handleRemoveSavedRoute}
          onLoadSavedRoute={handleLoadSavedRoute}
          onRenameSavedRoute={handleRenameSavedRoute}
          onCloseSavedRoute={handleCloseSavedRoute}
        />
      )}

      <PlaceSearchModal
        visible={searchOpen}
        near={startPoint}
        onSelectPlace={handleSelectPlace}
        onClose={() => setSearchOpen(false)}
      />

      <MetroPlannerModal
        visible={metroModalOpen}
        startPoint={startPoint}
        alerts={metroAlerts}
        alertsLoading={metroAlertsLoading}
        defaultWalkDistanceKm={distance}
        defaultRoutePreference={routePreference}
        onRefreshAlerts={handleRefreshMetroAlerts}
        onPlanTrip={handlePlanMetroWalk}
        onClose={() => setMetroModalOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bgPrimary,
  },
  map: {
    flex: 1,
  },
  floatingSurfaceDark: {
    backgroundColor: 'rgba(25, 28, 26, 0.90)',
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.28,
    shadowRadius: 8,
    elevation: 6,
  },
  floatingSurfaceLight: {
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderWidth: 1,
    borderColor: 'rgba(17, 19, 18, 0.08)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
    elevation: 4,
  },
  loadingOverlay: {
    position: 'absolute',
    alignSelf: 'center',
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  loadingIcon: {
    marginRight: 8,
  },
  loadingText: {
    fontSize: 13,
    fontWeight: '500',
    flexShrink: 1,
  },
  locateButton: {
    position: 'absolute',
    left: 16,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeButton: {
    position: 'absolute',
    left: 68,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchButton: {
    position: 'absolute',
    left: 120,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metroPill: {
    position: 'absolute',
    left: 16,
    height: 38,
    paddingHorizontal: 10,
    borderRadius: 19,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  metroPillSegment: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metroLineBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  metroLineBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  metroStatusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  metroPillDivider: {
    width: 1,
    height: 16,
  },
  topButtonDisabled: {
    opacity: 0.5,
  },
});
