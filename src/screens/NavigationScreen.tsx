/**
 * NavigationScreen.tsx — Google Maps–style Warsaw transit & multimodal navigation.
 *
 * Uses MapLibre GL + OpenFreeMap vector basemaps, keyless WTP alerts and
 * Warsaw routing services (src/services/ztmTransit.ts & src/services/transitRouting.ts).
 * Strictly honest about live-vs-scheduled departures (zero fabricated delays/GPS).
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Modal,
  StyleSheet,
  StatusBar,
  ActivityIndicator,
  Linking,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import {
  Map,
  Camera,
  UserLocation,
  GeoJSONSource,
  Layer,
  type CameraRef,
  type LngLatBounds,
} from '@maplibre/maplibre-react-native';
import { Feather } from '@expo/vector-icons';

import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { useI18n } from '../i18n';
import type { LatLng } from '../utils/geo';
import { isSafeHttpsUrl } from '../services/metroAlerts';
import type { PlaceSearchResult } from '../services/nominatim';
import {
  fetchWtpServiceAlerts,
  type TransitAlertsSnapshot,
} from '../services/ztmTransit';
import {
  planRoutes,
  type PlannedRoute,
  type TravelMode,
} from '../services/transitRouting';
import {
  QUICK_WARSAW_DESTINATIONS,
  buildRoutesGeoJSON,
  computeRouteBounds,
  flattenRouteCoordinates,
  getVehicleTypeColor,
  hasPublicTransitLeg,
  mapFilterToVehicleTypes,
  type TransitVehicleFilter,
} from '../utils/navigationHelpers';
import { useRouteTracking } from '../hooks/useRouteTracking';
import { DestinationSearchBar } from '../components/DestinationSearchBar';
import { TransitRouteCard } from '../components/TransitRouteCard';
import {
  RouteDetailsView,
  ActiveNavigationHud,
} from '../components/NavigationStepsSheet';
import { PlaceSearchModal } from '../components/PlaceSearchModal';

type MapTheme = 'dark' | 'light';

const MAP_STYLES: Record<MapTheme, string> = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/liberty',
};

const MAP_THEME_STORAGE_KEY = '@WalkLoop_mapTheme';
const DEFAULT_WARSAW_CENTER: LatLng = { latitude: 52.2297, longitude: 21.0122 };
const GPS_TIMEOUT_MS = 9000;

export interface SavedPlaceRef {
  label: string;
  coordinate: LatLng;
}

export interface NavigationDraftState {
  origin: SavedPlaceRef | null; // null = current GPS location
  destination: SavedPlaceRef | null;
  mode: TravelMode;
  vehicleFilter: TransitVehicleFilter;
  routes: PlannedRoute[];
  selectedRouteId: string | null;
  detailsOpen: boolean;
}

export interface NavigationScreenProps {
  tabBarHeight: number;
  draftState?: NavigationDraftState;
  onDraftStateChange?: (next: NavigationDraftState) => void;
  onTrackingChange?: (active: boolean) => void;
}

function toLngLat(pt: LatLng): [number, number] {
  return [pt.longitude, pt.latitude];
}

function toPointFeature(pt: LatLng): GeoJSON.Feature<GeoJSON.Point> {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Point',
      coordinates: [pt.longitude, pt.latitude],
    },
  };
}

async function getCurrentGpsPosition(): Promise<LatLng | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const loc = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('GPS_TIMEOUT')), GPS_TIMEOUT_MS);
      }),
    ]);
    if (!Number.isFinite(loc.coords.latitude) || !Number.isFinite(loc.coords.longitude)) {
      return null;
    }
    return { latitude: loc.coords.latitude, longitude: loc.coords.longitude };
  } catch {
    try {
      const last = await Location.getLastKnownPositionAsync({ maxAge: 300000 });
      if (last && Number.isFinite(last.coords.latitude) && Number.isFinite(last.coords.longitude)) {
        return { latitude: last.coords.latitude, longitude: last.coords.longitude };
      }
    } catch {
      // Ignore fallback error
    }
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function openExternalHttpsUrl(url: string): Promise<void> {
  if (!isSafeHttpsUrl(url)) return;
  try {
    const clean = url.trim();
    const ok = await Linking.canOpenURL(clean);
    if (ok) {
      await Linking.openURL(clean);
    }
  } catch {
    // Ignore failed link opens
  }
}

export function NavigationScreen({
  tabBarHeight,
  draftState,
  onDraftStateChange,
  onTrackingChange,
}: NavigationScreenProps) {
  const { t, language } = useI18n();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();

  const [mapTheme, setMapTheme] = useState<MapTheme>('dark');
  const [gpsCoord, setGpsCoord] = useState<LatLng | null>(null);
  const [locationGranted, setLocationGranted] = useState(false);
  const [origin, setOrigin] = useState<SavedPlaceRef | null>(draftState?.origin ?? null);
  const [destination, setDestination] = useState<SavedPlaceRef | null>(
    draftState?.destination ?? null
  );
  const [mode, setMode] = useState<TravelMode>(draftState?.mode ?? 'transit');
  const [vehicleFilter, setVehicleFilter] = useState<TransitVehicleFilter>(
    draftState?.vehicleFilter ?? 'all'
  );
  const [routes, setRoutes] = useState<PlannedRoute[]>(draftState?.routes ?? []);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(
    draftState?.selectedRouteId ?? null
  );
  const [detailsOpen, setDetailsOpen] = useState<boolean>(draftState?.detailsOpen ?? false);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [searchTarget, setSearchTarget] = useState<'origin' | 'destination' | null>(null);
  const [alertsSnapshot, setAlertsSnapshot] = useState<TransitAlertsSnapshot | null>(null);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertsModalOpen, setAlertsModalOpen] = useState(false);
  const [activeLegIndex, setActiveLegIndex] = useState(0);
  const [sheetHeight, setSheetHeight] = useState(210);
  const [searchBarHeight, setSearchBarHeight] = useState(172);
  const [retrySeq, setRetrySeq] = useState(0);

  const cameraRef = useRef<CameraRef>(null);
  const mapLoadedRef = useRef(false);
  const planAbortRef = useRef<AbortController | null>(null);
  const alertsAbortRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef(true);
  const hadInitialRoutesRef = useRef((draftState?.routes?.length ?? 0) > 0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      planAbortRef.current?.abort();
      alertsAbortRef.current?.abort();
    };
  }, []);

  // Sync draft state back to App so switching tabs preserves planned routes
  useEffect(() => {
    onDraftStateChange?.({
      origin,
      destination,
      mode,
      vehicleFilter,
      routes,
      selectedRouteId,
      detailsOpen,
    });
  }, [
    origin,
    destination,
    mode,
    vehicleFilter,
    routes,
    selectedRouteId,
    detailsOpen,
    onDraftStateChange,
  ]);

  const {
    trackingActive,
    trackingPaused,
    trackingElapsedSeconds,
    trackingCoveredMeters,
    trackingRemainingMeters,
    trackingProgressRatio,
    trackingIsOffRoute,
    trackingDistanceToRouteMeters,
    trackingFollowUser,
    nextCue,
    completedTrailGeoJSON,
    startTracking,
    togglePause,
    toggleFollow,
    finishTracking,
  } = useRouteTracking({
    cameraRef,
    t,
    onPermissionChange: setLocationGranted,
    onError: setPlanError,
  });

  useEffect(() => {
    onTrackingChange?.(trackingActive);
  }, [trackingActive, onTrackingChange]);

  // Ensure parent restores tab bar if unmounted during navigation
  useEffect(() => {
    return () => {
      onTrackingChange?.(false);
    };
  }, [onTrackingChange]);

  // Load shared map theme preference
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(MAP_THEME_STORAGE_KEY)
      .then((stored) => {
        if (active && (stored === 'dark' || stored === 'light')) {
          setMapTheme(stored);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Request location permission & initial GPS fix
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const enabled = await Location.hasServicesEnabledAsync();
        if (!active || !enabled) return;
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (!active) return;
        if (status !== 'granted') {
          setLocationGranted(false);
          return;
        }
        setLocationGranted(true);
        const pos = await getCurrentGpsPosition();
        if (!active || !pos) return;
        setGpsCoord(pos);
        if (mapLoadedRef.current && !destination) {
          try {
            cameraRef.current?.flyTo({
              center: toLngLat(pos),
              zoom: 13.5,
              duration: 700,
            });
          } catch {
            // Ignore transient camera errors
          }
        }
      } catch {
        // Fallback silently to Warsaw Centrum
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const loadAlerts = useCallback((forceRefresh = false) => {
    alertsAbortRef.current?.abort();
    const controller = new AbortController();
    alertsAbortRef.current = controller;
    setAlertsLoading(true);

    fetchWtpServiceAlerts({ forceRefresh, signal: controller.signal })
      .then((snap) => {
        if (!controller.signal.aborted && isMountedRef.current) {
          setAlertsSnapshot(snap);
        }
      })
      .catch(() => {
        // Handled via offlineFallback snapshot
      })
      .finally(() => {
        if (!controller.signal.aborted && isMountedRef.current) {
          setAlertsLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    loadAlerts(false);
  }, [loadAlerts]);

  const effectiveOriginCoord = origin?.coordinate ?? gpsCoord ?? DEFAULT_WARSAW_CENTER;

  const fitCameraToCoords = useCallback(
    (coords: readonly LatLng[]) => {
      if (!cameraRef.current || coords.length === 0) return;
      const bounds = computeRouteBounds(coords);
      if (!bounds) return;
      try {
        if (
          Math.abs(bounds[3] - bounds[1]) < 1e-5 &&
          Math.abs(bounds[2] - bounds[0]) < 1e-5
        ) {
          cameraRef.current.flyTo({
            center: [bounds[0], bounds[1]],
            zoom: 15,
            duration: 650,
          });
          return;
        }
        const fitBounds: LngLatBounds = bounds;
        cameraRef.current.fitBounds(fitBounds, {
          padding: {
            top: Math.max(insets.top, 12) + searchBarHeight + 36,
            right: 48,
            bottom: tabBarHeight + Math.min(sheetHeight, windowHeight * 0.48) + 32,
            left: 48,
          },
          duration: 850,
        });
      } catch {
        // Ignore transient camera errors
      }
    },
    [insets.top, searchBarHeight, tabBarHeight, sheetHeight, windowHeight]
  );

  // Plan routes whenever origin, destination, travel mode, or vehicle filter changes
  useEffect(() => {
    if (!destination) {
      planAbortRef.current?.abort();
      setPlanning(false);
      setPlanError(null);
      return;
    }

    // Reuse cached routes when returning from Spacery tab with unchanged params
    if (hadInitialRoutesRef.current && retrySeq === 0 && routes.length > 0) {
      hadInitialRoutesRef.current = false;
      return;
    }
    hadInitialRoutesRef.current = false;

    planAbortRef.current?.abort();
    const controller = new AbortController();
    planAbortRef.current = controller;

    setPlanning(true);
    setPlanError(null);
    setDetailsOpen(false);
    setSelectedRouteId(null);

    const preferredVehicleTypes =
      mode === 'transit' ? mapFilterToVehicleTypes(vehicleFilter) : undefined;

    planRoutes(effectiveOriginCoord, destination.coordinate, mode, {
      includeAlerts: true,
      includeNearbyStops: true,
      maxOptions: 6,
      preferredVehicleTypes,
      signal: controller.signal,
    })
      .then((found) => {
        if (controller.signal.aborted || !isMountedRef.current) return;
        setRoutes(found);
        const firstId = found[0]?.id ?? null;
        setSelectedRouteId(firstId);
        setActiveLegIndex(0);
        if (found[0]) {
          fitCameraToCoords(flattenRouteCoordinates(found[0]));
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || !isMountedRef.current) return;
        const msg = err instanceof Error && err.name === 'AbortError' ? null : t.navRouteError;
        setRoutes([]);
        setSelectedRouteId(null);
        if (msg) setPlanError(msg);
      })
      .finally(() => {
        if (!controller.signal.aborted && isMountedRef.current) {
          setPlanning(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [origin, destination, mode, vehicleFilter, retrySeq]);

  const selectedRoute = useMemo(
    () => routes.find((r) => r.id === selectedRouteId) ?? routes[0] ?? null,
    [routes, selectedRouteId]
  );

  const routesGeoJSON = useMemo(
    () => buildRoutesGeoJSON(routes, selectedRoute?.id ?? null),
    [routes, selectedRoute?.id]
  );

  const originGeoJSON = useMemo(
    () => toPointFeature(effectiveOriginCoord),
    [effectiveOriginCoord]
  );
  const destGeoJSON = useMemo(
    () => (destination ? toPointFeature(destination.coordinate) : null),
    [destination]
  );

  const handleSelectPlace = useCallback(
    (place: PlaceSearchResult) => {
      const ref: SavedPlaceRef = {
        label: place.title,
        coordinate: place.coordinate,
      };
      if (searchTarget === 'origin') {
        setOrigin(ref);
      } else {
        setDestination(ref);
      }
      setSearchTarget(null);
      try {
        cameraRef.current?.flyTo({
          center: toLngLat(place.coordinate),
          zoom: 14,
          duration: 600,
        });
      } catch {
        // Ignore camera error
      }
    },
    [searchTarget]
  );

  const handleSwap = useCallback(() => {
    if (!destination) return;
    const prevOrigin: SavedPlaceRef = origin ?? {
      label: t.navYourLocation,
      coordinate: gpsCoord ?? DEFAULT_WARSAW_CENTER,
    };
    setOrigin(destination);
    setDestination(prevOrigin);
  }, [destination, origin, gpsCoord, t.navYourLocation]);

  const handleClearDestination = useCallback(() => {
    planAbortRef.current?.abort();
    setDestination(null);
    setRoutes([]);
    setSelectedRouteId(null);
    setDetailsOpen(false);
    setPlanError(null);
  }, []);

  const handlePickQuickDest = useCallback(
    (id: string) => {
      const match = QUICK_WARSAW_DESTINATIONS.find((d) => d.id === id);
      if (!match) return;
      setDestination({ label: match.title, coordinate: match.coordinate });
    },
    []
  );

  const handleSelectRoute = useCallback(
    (route: PlannedRoute) => {
      setSelectedRouteId(route.id);
      setActiveLegIndex(0);
      fitCameraToCoords(flattenRouteCoordinates(route));
    },
    [fitCameraToCoords]
  );

  const handleStartNavigation = useCallback(async () => {
    if (!selectedRoute) return;
    const coords = flattenRouteCoordinates(selectedRoute);
    if (coords.length < 2) return;
    setDetailsOpen(false);
    setActiveLegIndex(0);

    const trackActivity = selectedRoute.mode === 'cycling' ? 'bicycle' : 'foot';
    await startTracking({
      coordinates: coords,
      activity: trackActivity,
      routePreference: 'standard',
      routeName: destination?.label,
      steps: null,
    });
  }, [selectedRoute, destination?.label, startTracking]);

  const handleExitNavigation = useCallback(() => {
    finishTracking();
    setActiveLegIndex(0);
    if (selectedRoute) {
      fitCameraToCoords(flattenRouteCoordinates(selectedRoute));
    }
  }, [finishTracking, selectedRoute, fitCameraToCoords]);

  const handleRecenter = useCallback(async () => {
    const pos = await getCurrentGpsPosition();
    if (pos && isMountedRef.current) {
      setGpsCoord(pos);
      try {
        cameraRef.current?.flyTo({
          center: toLngLat(pos),
          zoom: 14.5,
          duration: 600,
        });
      } catch {
        // Ignore camera error
      }
    } else if (cameraRef.current) {
      try {
        cameraRef.current.flyTo({
          center: toLngLat(effectiveOriginCoord),
          zoom: 14,
          duration: 600,
        });
      } catch {
        // Ignore camera error
      }
    }
  }, [effectiveOriginCoord]);

  const handleDidFinishLoadingMap = useCallback(() => {
    mapLoadedRef.current = true;
    if (selectedRoute) {
      fitCameraToCoords(flattenRouteCoordinates(selectedRoute));
    } else if (gpsCoord) {
      try {
        cameraRef.current?.flyTo({
          center: toLngLat(gpsCoord),
          zoom: 13.5,
          duration: 500,
        });
      } catch {
        // Ignore camera error
      }
    }
  }, [selectedRoute, gpsCoord, fitCameraToCoords]);

  const isLightMap = mapTheme === 'light';
  const casingColor = isLightMap ? COLORS.routeCasingLight : COLORS.routeCasingDark;
  const topOffset = Math.max(insets.top, 12) + 8;
  const sheetMaxHeight = Math.max(
    240,
    Math.round(Math.min(windowHeight * 0.48, windowHeight - topOffset - 160 - tabBarHeight))
  );
  const activeAlertsCount = alertsSnapshot?.active.length ?? 0;
  const alertsOffline =
    !alertsLoading && (!alertsSnapshot || Boolean(alertsSnapshot.offlineFallback));
  const hasFallbackRoute = routes.some((r) => r.fallbackGeometry);
  const hasAnyTransitRoute = routes.some((r) => hasPublicTransitLeg(r));
  const anyLiveRoute = routes.some((r) => hasPublicTransitLeg(r) && r.isLive);

  return (
    <View style={styles.container}>
      <StatusBar
        barStyle={isLightMap && !searchTarget && !alertsModalOpen ? 'dark-content' : 'light-content'}
        translucent
        backgroundColor="transparent"
      />

      <Map
        style={styles.map}
        mapStyle={MAP_STYLES[mapTheme]}
        onDidFinishLoadingMap={handleDidFinishLoadingMap}
        logo={false}
        attribution={false}
        compass={false}
      >
        <Camera
          ref={cameraRef}
          initialViewState={{
            center: toLngLat(gpsCoord ?? DEFAULT_WARSAW_CENTER),
            zoom: 13,
          }}
        />

        {locationGranted && <UserLocation />}

        {/* Alternative (dimmed) route polylines */}
        <GeoJSONSource id="nav-alt-legs" data={routesGeoJSON.altLegs}>
          <Layer
            id="nav-alt-legs-line"
            type="line"
            paint={{
              'line-color': isLightMap ? '#6B7280' : '#9CA3AF',
              'line-width': 4,
              'line-opacity': 0.35,
            }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
        </GeoJSONSource>

        {/* Selected walking legs (dashed) */}
        <GeoJSONSource id="nav-walk-legs" data={routesGeoJSON.selectedWalkLegs}>
          <Layer
            id="nav-walk-legs-casing"
            type="line"
            paint={{
              'line-color': casingColor,
              'line-width': 6.5,
              'line-opacity': 0.7,
            }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
          <Layer
            id="nav-walk-legs-line"
            type="line"
            paint={{
              'line-color': isLightMap ? '#374151' : '#D1D5DB',
              'line-width': 3.5,
              'line-dasharray': [1.6, 1.8],
            }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
        </GeoJSONSource>

        {/* Selected transit / cycling / driving legs (color-coded) */}
        <GeoJSONSource id="nav-solid-legs" data={routesGeoJSON.selectedSolidLegs}>
          <Layer
            id="nav-solid-legs-casing"
            type="line"
            paint={{
              'line-color': casingColor,
              'line-width': 9,
            }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
          <Layer
            id="nav-solid-legs-line"
            type="line"
            paint={{
              'line-color': ['get', 'color'],
              'line-width': 5.5,
            }}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
          />
        </GeoJSONSource>

        {/* Active tracking completed trail */}
        {completedTrailGeoJSON && (
          <GeoJSONSource id="nav-completed-trail" data={completedTrailGeoJSON}>
            <Layer
              id="nav-completed-trail-line"
              type="line"
              paint={{
                'line-color': COLORS.accentLight,
                'line-width': 4.5,
                'line-opacity': 0.9,
              }}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            />
          </GeoJSONSource>
        )}

        {/* Transit stop dots & endpoint labels */}
        <GeoJSONSource id="nav-stops" data={routesGeoJSON.stops}>
          <Layer
            id="nav-stops-circle"
            type="circle"
            paint={{
              'circle-radius': ['case', ['==', ['get', 'isEnd'], 1], 6.5, 4],
              'circle-color': '#FFFFFF',
              'circle-stroke-width': 2.5,
              'circle-stroke-color': ['get', 'color'],
            }}
          />
          <Layer
            id="nav-stops-label"
            type="symbol"
            filter={['==', ['get', 'isEnd'], 1]}
            layout={{
              'text-field': ['get', 'name'],
              'text-font': ['Noto Sans Regular'],
              'text-size': 11,
              'text-offset': [0, 1.4],
              'text-allow-overlap': false,
            }}
            paint={{
              'text-color': isLightMap ? '#141615' : '#F4F5F3',
              'text-halo-color': isLightMap ? '#FFFFFF' : '#111312',
              'text-halo-width': 1.5,
            }}
          />
        </GeoJSONSource>

        {/* Origin pin */}
        <GeoJSONSource id="nav-origin-pin" data={originGeoJSON}>
          <Layer
            id="nav-origin-circle"
            type="circle"
            paint={{
              'circle-radius': 8,
              'circle-color': COLORS.accentLight,
              'circle-stroke-width': 3,
              'circle-stroke-color': '#FFFFFF',
            }}
          />
        </GeoJSONSource>

        {/* Destination pin */}
        {destGeoJSON && (
          <GeoJSONSource id="nav-dest-pin" data={destGeoJSON}>
            <Layer
              id="nav-dest-halo"
              type="circle"
              paint={{
                'circle-radius': 17,
                'circle-color': COLORS.route,
                'circle-opacity': 0.2,
              }}
            />
            <Layer
              id="nav-dest-circle"
              type="circle"
              paint={{
                'circle-radius': 9,
                'circle-color': COLORS.route,
                'circle-stroke-width': 3,
                'circle-stroke-color': '#FFFFFF',
              }}
            />
          </GeoJSONSource>
        )}
      </Map>

      {!trackingActive && (
        <DestinationSearchBar
          originLabel={origin?.label ?? t.navYourLocation}
          originIsGps={origin === null}
          destinationLabel={destination?.label ?? null}
          mode={mode}
          vehicleFilter={vehicleFilter}
          isLightMap={isLightMap}
          activeAlertsCount={activeAlertsCount}
          alertsOffline={alertsOffline}
          alertsLoading={alertsLoading}
          topOffset={topOffset}
          onPressOrigin={() => setSearchTarget('origin')}
          onPressDestination={() => setSearchTarget('destination')}
          onClearDestination={handleClearDestination}
          onSwap={handleSwap}
          onModeChange={setMode}
          onVehicleFilterChange={setVehicleFilter}
          onOpenAlerts={() => setAlertsModalOpen(true)}
          onHeightChange={setSearchBarHeight}
        />
      )}

      {!trackingActive && (
        <TouchableOpacity
          style={[
            styles.recenterBtn,
            isLightMap ? styles.floatingLight : styles.floatingDark,
            { bottom: tabBarHeight + sheetHeight + 12 },
          ]}
          onPress={() => void handleRecenter()}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel={t.navRecenter}
        >
          <Feather
            name="crosshair"
            size={20}
            color={isLightMap ? '#141615' : COLORS.textPrimary}
          />
        </TouchableOpacity>
      )}

      {trackingActive && selectedRoute ? (
        <ActiveNavigationHud
          route={selectedRoute}
          activeLegIndex={activeLegIndex}
          onLegIndexChange={setActiveLegIndex}
          elapsedSeconds={trackingElapsedSeconds}
          coveredMeters={trackingCoveredMeters}
          remainingMeters={trackingRemainingMeters}
          progressRatio={trackingProgressRatio}
          isOffRoute={trackingIsOffRoute}
          distanceToRouteMeters={trackingDistanceToRouteMeters}
          followUser={trackingFollowUser}
          paused={trackingPaused}
          nextCue={nextCue}
          onToggleFollow={toggleFollow}
          onTogglePause={togglePause}
          onExit={handleExitNavigation}
        />
      ) : (
        <View
          onLayout={(e) => {
            const h = Math.round(e.nativeEvent.layout.height);
            if (h > 0) setSheetHeight(h);
          }}
          style={[
            styles.sheet,
            {
              bottom: tabBarHeight,
              maxHeight: sheetMaxHeight,
            },
          ]}
        >
          <View style={styles.grabberRow}>
            <View style={styles.grabber} />
          </View>

          {!destination ? (
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyTitle}>{t.navEmptyTitle}</Text>
              <Text style={styles.emptySub} numberOfLines={2}>
                {t.navEmptySub}
              </Text>
              <Text style={styles.quickHeader}>{t.navQuickDestinations}</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.quickRow}
              >
                {QUICK_WARSAW_DESTINATIONS.map((place) => (
                  <TouchableOpacity
                    key={place.id}
                    style={styles.quickChip}
                    onPress={() => handlePickQuickDest(place.id)}
                    activeOpacity={0.78}
                    accessibilityRole="button"
                    accessibilityLabel={place.title}
                  >
                    <Feather name="map-pin" size={13} color={COLORS.route} />
                    <View>
                      <Text style={styles.quickChipTitle} numberOfLines={1}>
                        {place.title}
                      </Text>
                      <Text style={styles.quickChipSub} numberOfLines={1}>
                        {language === 'en' ? place.subtitleEn : place.subtitlePl}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              <Text style={styles.attributionText}>{t.navDataAttribution}</Text>
            </View>
          ) : planning ? (
            <View style={styles.stateBox}>
              <ActivityIndicator size="small" color={COLORS.accentLight} />
              <Text style={styles.stateText}>{t.navPlanning}</Text>
            </View>
          ) : planError ? (
            <View style={styles.errorBox}>
              <Feather name="alert-circle" size={16} color={COLORS.error} />
              <Text style={styles.errorText}>{planError}</Text>
              <TouchableOpacity
                style={styles.retryBtn}
                onPress={() => setRetrySeq((s) => s + 1)}
                activeOpacity={0.8}
              >
                <Feather name="refresh-cw" size={14} color={COLORS.textPrimary} />
              </TouchableOpacity>
            </View>
          ) : routes.length === 0 ? (
            <View style={styles.stateBox}>
              <Feather name="slash" size={18} color={COLORS.textMuted} />
              <Text style={styles.stateText}>{t.navNoRoutes}</Text>
            </View>
          ) : detailsOpen && selectedRoute ? (
            <RouteDetailsView
              route={selectedRoute}
              onBack={() => setDetailsOpen(false)}
              onStart={() => void handleStartNavigation()}
            />
          ) : (
            <View style={styles.routesWrap}>
              <View style={styles.routesHeader}>
                <Text style={styles.routesTitle}>{t.navRoutesTitle}</Text>
                {origin !== null && (
                  <TouchableOpacity
                    style={styles.resetGpsBtn}
                    onPress={() => setOrigin(null)}
                    activeOpacity={0.75}
                  >
                    <Feather name="crosshair" size={12} color={COLORS.accentLight} />
                    <Text style={styles.resetGpsText}>{t.navUseGpsOrigin}</Text>
                  </TouchableOpacity>
                )}
              </View>

              {hasFallbackRoute && (
                <View style={styles.fallbackBanner}>
                  <Feather name="info" size={12} color={COLORS.water} />
                  <Text style={styles.fallbackText} numberOfLines={2}>
                    {t.navFallbackNotice}
                  </Text>
                </View>
              )}

              <ScrollView
                showsVerticalScrollIndicator={false}
                nestedScrollEnabled
                contentContainerStyle={styles.routesListContent}
              >
                {routes.map((route, idx) => {
                  const isSel = route.id === selectedRoute?.id;
                  return (
                    <TransitRouteCard
                      key={route.id}
                      route={route}
                      selected={isSel}
                      isFastest={idx === 0 && hasPublicTransitLeg(route)}
                      onSelect={() => handleSelectRoute(route)}
                      onToggleDetails={isSel ? () => setDetailsOpen(true) : undefined}
                      onStart={isSel ? () => void handleStartNavigation() : undefined}
                      detailsExpanded={detailsOpen}
                    />
                  );
                })}
                {hasAnyTransitRoute && !anyLiveRoute && (
                  <Text style={styles.disclaimerText}>{t.navScheduleDisclaimer}</Text>
                )}
                <Text style={styles.attributionText}>{t.navDataAttribution}</Text>
              </ScrollView>
            </View>
          )}
        </View>
      )}

      <PlaceSearchModal
        visible={searchTarget !== null}
        near={effectiveOriginCoord}
        onSelectPlace={handleSelectPlace}
        onClose={() => setSearchTarget(null)}
      />

      <Modal
        visible={alertsModalOpen}
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setAlertsModalOpen(false)}
      >
        <View
          style={[
            styles.alertsModal,
            {
              paddingTop: Math.max(insets.top, 14),
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
        >
          <View style={styles.alertsHeader}>
            <Text style={styles.alertsTitle}>{t.navAlertsTitle}</Text>
            <View style={styles.alertsHeaderBtns}>
              <TouchableOpacity
                style={styles.iconCircleBtn}
                onPress={() => loadAlerts(true)}
                disabled={alertsLoading}
                accessibilityRole="button"
                accessibilityLabel={t.metroRefresh}
              >
                {alertsLoading ? (
                  <ActivityIndicator size="small" color={COLORS.accentLight} />
                ) : (
                  <Feather name="refresh-cw" size={16} color={COLORS.textPrimary} />
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.iconCircleBtn}
                onPress={() => setAlertsModalOpen(false)}
                accessibilityRole="button"
                accessibilityLabel={t.close}
              >
                <Feather name="x" size={18} color={COLORS.textPrimary} />
              </TouchableOpacity>
            </View>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.alertsList}>
            {alertsLoading && !alertsSnapshot && (
              <View style={styles.allGoodBox}>
                <ActivityIndicator size="small" color={COLORS.accentLight} />
              </View>
            )}

            {alertsOffline && (
              <View style={styles.offlineBanner}>
                <Feather name="wifi-off" size={15} color={COLORS.error} />
                <Text style={styles.offlineBannerText}>{t.navAlertsOffline}</Text>
              </View>
            )}

            {!alertsLoading && !alertsOffline && activeAlertsCount === 0 && (
              <View style={styles.allGoodBox}>
                <Feather name="check-circle" size={22} color={COLORS.success} />
                <Text style={styles.allGoodText}>{t.navAlertsNone}</Text>
              </View>
            )}

            {(alertsSnapshot?.active ?? []).map((alert) => (
              <View key={alert.id} style={styles.alertCard}>
                <View style={styles.alertBadgesRow}>
                  {alert.vehicleTypes.map((vt) => (
                    <View
                      key={vt}
                      style={[styles.vtBadge, { backgroundColor: getVehicleTypeColor(vt) }]}
                    >
                      <Text style={styles.vtBadgeText}>{vt.toUpperCase()}</Text>
                    </View>
                  ))}
                  {alert.lines.slice(0, 6).map((ln) => (
                    <View key={ln} style={styles.lineChip}>
                      <Text style={styles.lineChipText}>{ln}</Text>
                    </View>
                  ))}
                  {alert.lines.length > 6 && (
                    <View style={styles.lineChip}>
                      <Text style={styles.lineChipText}>+{alert.lines.length - 6}</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.alertCardTitle}>{alert.title}</Text>
                {alert.summary ? (
                  <Text style={styles.alertCardSummary}>{alert.summary}</Text>
                ) : null}
                {isSafeHttpsUrl(alert.url) && (
                  <TouchableOpacity
                    style={styles.openLinkBtn}
                    onPress={() => void openExternalHttpsUrl(alert.url)}
                    accessibilityRole="link"
                  >
                    <Feather name="external-link" size={13} color={COLORS.accentLight} />
                    <Text style={styles.openLinkText}>{t.navAlertsOpenWtp}</Text>
                  </TouchableOpacity>
                )}
              </View>
            ))}

            {(alertsSnapshot?.recentEnded?.length ?? 0) > 0 && (
              <>
                <Text style={styles.recentHeader}>{t.navAlertsRecentEnded}</Text>
                {alertsSnapshot!.recentEnded.map((alert) => (
                  <View key={alert.id} style={[styles.alertCard, styles.alertCardMuted]}>
                    <Text style={styles.alertCardTitle}>{alert.title}</Text>
                  </View>
                ))}
              </>
            )}
          </ScrollView>
        </View>
      </Modal>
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
  floatingDark: {
    backgroundColor: 'rgba(26, 29, 27, 0.92)',
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    elevation: 6,
  },
  floatingLight: {
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    borderWidth: 1,
    borderColor: 'rgba(17, 19, 18, 0.10)',
    elevation: 4,
  },
  recenterBtn: {
    position: 'absolute',
    right: 16,
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    backgroundColor: COLORS.bgSecondary,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
    elevation: 20,
    zIndex: 15,
  },
  grabberRow: {
    alignItems: 'center',
    paddingBottom: SPACING.sm,
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  emptyWrap: {
    gap: 6,
  },
  emptyTitle: {
    color: COLORS.textPrimary,
    fontSize: 16,
    ...FONTS.bold,
  },
  emptySub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  quickHeader: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.semibold,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: 4,
  },
  quickRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    paddingVertical: 4,
  },
  quickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bgPrimary,
    borderWidth: 1,
    borderColor: COLORS.border,
    maxWidth: 210,
  },
  quickChipTitle: {
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.semibold,
  },
  quickChipSub: {
    color: COLORS.textMuted,
    fontSize: 11,
  },
  stateBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    paddingVertical: SPACING.xl,
  },
  stateText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: COLORS.errorBg,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: 'rgba(214, 90, 82, 0.35)',
    padding: SPACING.md,
  },
  errorText: {
    flex: 1,
    color: COLORS.error,
    fontSize: 13,
    ...FONTS.medium,
  },
  retryBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.bgSegmentTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routesWrap: {
    flexShrink: 1,
  },
  routesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.xs + 2,
  },
  routesTitle: {
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.bold,
  },
  resetGpsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
  },
  resetGpsText: {
    color: COLORS.accentLight,
    fontSize: 11,
    ...FONTS.semibold,
  },
  fallbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.waterSoft,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 5,
    marginBottom: SPACING.xs + 2,
  },
  fallbackText: {
    flex: 1,
    color: COLORS.water,
    fontSize: 11,
    ...FONTS.medium,
  },
  routesListContent: {
    gap: SPACING.sm,
    paddingBottom: SPACING.xs,
  },
  disclaimerText: {
    color: COLORS.textMuted,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 2,
  },
  attributionText: {
    color: COLORS.textMuted,
    fontSize: 10,
    textAlign: 'center',
    marginTop: 4,
  },
  alertsModal: {
    flex: 1,
    backgroundColor: COLORS.bgPrimary,
    paddingHorizontal: SPACING.lg,
  },
  alertsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.md,
  },
  alertsTitle: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 19,
    ...FONTS.bold,
  },
  alertsHeaderBtns: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  iconCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertsList: {
    gap: SPACING.sm,
    paddingBottom: SPACING.xl,
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.errorBg,
    borderWidth: 1,
    borderColor: 'rgba(214, 90, 82, 0.35)',
  },
  offlineBannerText: {
    flex: 1,
    color: COLORS.error,
    fontSize: 13,
    ...FONTS.medium,
  },
  allGoodBox: {
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: SPACING.xxxl,
  },
  allGoodText: {
    color: COLORS.textSecondary,
    fontSize: 14,
    ...FONTS.medium,
    textAlign: 'center',
  },
  alertCard: {
    backgroundColor: COLORS.bgSecondary,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: 6,
  },
  alertCardMuted: {
    opacity: 0.65,
  },
  alertBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  vtBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  vtBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    ...FONTS.bold,
  },
  lineChip: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  lineChipText: {
    color: COLORS.textPrimary,
    fontSize: 10,
    ...FONTS.semibold,
  },
  alertCardTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    ...FONTS.semibold,
  },
  alertCardSummary: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  openLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    marginTop: 2,
  },
  openLinkText: {
    color: COLORS.accentLight,
    fontSize: 12,
    ...FONTS.semibold,
  },
  recentHeader: {
    color: COLORS.textMuted,
    fontSize: 12,
    ...FONTS.semibold,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: SPACING.md,
  },
});
