/**
 * WalkMapScreen.tsx — Main screen of the WalkLoop app.
 *
 * Uses MapLibre GL (free, open-source) with CARTO dark basemap tiles.
 * No Google Maps dependency, no API keys, zero cost.
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  StyleSheet,
  Alert,
  Platform,
  StatusBar,
  Text,
  NativeSyntheticEvent,
  TouchableOpacity,
} from 'react-native';
import {
  Map,
  Camera,
  UserLocation,
  Marker,
  GeoJSONSource,
  Layer,
  type CameraRef,
  type PressEvent,
  type LngLatBounds,
} from '@maplibre/maplibre-react-native';
import * as Location from 'expo-location';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { LatLng, generateLoopWaypoints, getDistanceKm, calculateBearing, destinationPoint } from '../utils/geo';
import { fetchRoutedLoop, RouteResult, ActivityProfile, snapToNearestOSRM } from '../services/osrm';
import { BottomPanel } from '../components/BottomPanel';
import { DirectionKey, resolveBearing } from '../components/DirectionSelector';
import { COLORS } from '../theme';
import { findNearestGreenArea, snapToNearestIntersection, snapToGreenPath } from '../services/overpass';
import { Feather } from '@expo/vector-icons';
import { useI18n } from '../i18n';

import colorfulMapStyle from '../utils/colorfulMapStyle.json';

interface SavedRoute {
  id: string;
  coordinates: LatLng[];
  distanceKm: number;
  durationMin: number;
}

const DEFAULT_LOCATION: LatLng = {
  latitude: 52.2297,
  longitude: 21.0122,
};

function toLngLat(pt: LatLng): [number, number] {
  return [pt.longitude, pt.latitude];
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

function toBounds(coords: LatLng[]): LngLatBounds {
  let minLat = Infinity, maxLat = -Infinity;
  let minLng = Infinity, maxLng = -Infinity;
  for (const c of coords) {
    if (c.latitude < minLat) minLat = c.latitude;
    if (c.latitude > maxLat) maxLat = c.latitude;
    if (c.longitude < minLng) minLng = c.longitude;
    if (c.longitude > maxLng) maxLng = c.longitude;
  }
  return [minLng, minLat, maxLng, maxLat];
}

export function WalkMapScreen() {
  const { t } = useI18n();
  const [startPoint, setStartPoint] = useState<LatLng>(DEFAULT_LOCATION);
  const [distance, setDistance] = useState<number>(5);
  const [direction, setDirection] = useState<DirectionKey>('RANDOM');
  const [routeCoords, setRouteCoords] = useState<LatLng[]>([]);
  const [waypoints, setWaypoints] = useState<LatLng[] | null>(null);
  const [routeInfo, setRouteInfo] = useState<{
    distanceKm: number;
    durationMin: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [preferGreen, setPreferGreen] = useState(false);
  const [activity, setActivity] = useState<ActivityProfile>('foot');
  const [error, setError] = useState<string | null>(null);
  const [locationLoading, setLocationLoading] = useState(true);
  const [savedRoutes, setSavedRoutes] = useState<SavedRoute[]>([]);

  const cameraRef = useRef<CameraRef>(null);

  useEffect(() => {
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          setError(t.noLocationPermission);
          setLocationLoading(false);
          return;
        }

        const loc = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        const userLoc: LatLng = {
          latitude: loc.coords.latitude,
          longitude: loc.coords.longitude,
        };
        setStartPoint(userLoc);
      } catch {
        setError(t.locationFailed);
      } finally {
        setLocationLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    AsyncStorage.getItem('@WalkLoop_savedRoutes')
      .then(stored => {
        if (stored) {
          setSavedRoutes(JSON.parse(stored));
        }
      })
      .catch(err => console.warn('Failed to load saved routes from storage:', err));
  }, []);

  const handleLongPress = useCallback((event: NativeSyntheticEvent<PressEvent>) => {
    const { lngLat } = event.nativeEvent;
    setStartPoint({ latitude: lngLat[1], longitude: lngLat[0] });
    setRouteCoords([]);
    setWaypoints(null);
    setRouteInfo(null);
    setError(null);
  }, []);

  const handleGenerate = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const bearing = resolveBearing(direction);

      const wp = generateLoopWaypoints(startPoint, distance, bearing, 45, preferGreen);
      setWaypoints(wp);

      const snapWaypoint = async (pt: LatLng): Promise<LatLng> => {
        if (preferGreen) {
          try {
            const greenPath = await snapToGreenPath(pt, 600);
            if (greenPath) return greenPath;
          } catch {}
        }

        try {
          const intersection = await snapToNearestIntersection(pt, 300);
          if (intersection) return intersection;
        } catch {}

        try {
          const snapped = await snapToNearestOSRM(pt, activity);
          if (snapped) return snapped;
        } catch {}

        return pt;
      };

      let snappedWaypoints = await Promise.all(wp.map(snapWaypoint));

      const MAX_ROUTE_ATTEMPTS = 8;
      let lastAttemptResult: RouteResult | null = null;

      for (let attempt = 0; attempt < MAX_ROUTE_ATTEMPTS; attempt++) {
        const result = await fetchRoutedLoop(startPoint, snappedWaypoints, activity);
        lastAttemptResult = result;

        const overlapRatio = detectOverlapPercentage(result.coordinates);
        if (overlapRatio <= 0.02) {
          break;
        }

        const jitteredBearing = bearing + (Math.random() - 0.5) * 120;
        const jitteredDistance = distance * (0.7 + Math.random() * 0.6);
        const newWp = generateLoopWaypoints(startPoint, jitteredDistance, jitteredBearing, 45, preferGreen);
        snappedWaypoints = await Promise.all(newWp.map(snapWaypoint));
      }

      if (!lastAttemptResult) {
        throw new Error(t.routeFailed);
      }

      const actualDistanceKm = lastAttemptResult.distanceKm;
      const requestedKm = distance;
      if (actualDistanceKm < requestedKm * 0.3 || actualDistanceKm > requestedKm * 3.0) {
        throw new Error(t.routeDistanceMismatch(actualDistanceKm.toFixed(1), requestedKm));
      }

      setRouteCoords(lastAttemptResult.coordinates);
      setRouteInfo({
        distanceKm: lastAttemptResult.distanceKm,
        durationMin: lastAttemptResult.durationMin,
      });

      if (cameraRef.current && lastAttemptResult.coordinates.length > 0) {
        const bounds = toBounds(lastAttemptResult.coordinates);
        cameraRef.current.fitBounds(bounds, {
          padding: { top: 80, right: 60, bottom: 340, left: 60 },
          duration: 1000,
        });
      }
    } catch (err: any) {
      let message = err.message || t.unexpectedError;

      if (message.includes('Network request failed') || message.includes('network') || message.includes('Failed to fetch')) {
        let hasInternet = false;
        try {
          const testResponse = await fetch('https://www.google.com', { method: 'HEAD', signal: AbortSignal.timeout(5000) });
          hasInternet = testResponse.ok;
        } catch { hasInternet = false; }

        if (!hasInternet) {
          message = t.noInternet;
        } else {
          message = t.serverDown;
        }
      } else if (message.includes('timed out') || message.includes('AbortError')) {
        message = t.serverTimeout;
      }

      setError(message);
    } finally {
      setLoading(false);
    }
  }, [startPoint, distance, direction, preferGreen, activity]);

  const handleAcceptRoute = useCallback(() => {
    if (routeCoords.length === 0 || !routeInfo) return;
    const newSaved: SavedRoute = {
      id: `route_${Date.now()}`,
      coordinates: [...routeCoords],
      distanceKm: routeInfo.distanceKm,
      durationMin: routeInfo.durationMin,
    };
    setSavedRoutes(prev => {
      const updated = [...prev, newSaved];
      AsyncStorage.setItem('@WalkLoop_savedRoutes', JSON.stringify(updated)).catch(console.warn);
      return updated;
    });
    setRouteCoords([]);
    setWaypoints(null);
    setRouteInfo(null);
  }, [routeCoords, routeInfo]);

  const handleRejectRoute = useCallback(() => {
    setRouteCoords([]);
    setWaypoints(null);
    setRouteInfo(null);
  }, []);

  const handleClearSavedRoutes = useCallback(() => {
    setSavedRoutes([]);
    AsyncStorage.removeItem('@WalkLoop_savedRoutes').catch(console.warn);
  }, []);

  const handleRemoveSavedRoute = useCallback((routeId: string) => {
    setSavedRoutes(prev => {
      const updated = prev.filter(r => r.id !== routeId);
      AsyncStorage.setItem('@WalkLoop_savedRoutes', JSON.stringify(updated)).catch(console.warn);
      return updated;
    });
  }, []);

  const handleLoadSavedRoute = useCallback((routeId: string) => {
    setSavedRoutes(prev => {
      const target = prev.find(r => r.id === routeId);
      if (!target) return prev;
      const rest = prev.filter(r => r.id !== routeId);
      const updated = [...rest, target];
      AsyncStorage.setItem('@WalkLoop_savedRoutes', JSON.stringify(updated)).catch(console.warn);
      return updated;
    });
    setRouteCoords([]);
    setWaypoints(null);
    setRouteInfo(null);
    const target = savedRoutes.find(r => r.id === routeId);
    if (target && cameraRef.current && target.coordinates.length > 0) {
      const bounds = toBounds(target.coordinates);
      cameraRef.current.fitBounds(bounds, {
        padding: { top: 80, right: 60, bottom: 340, left: 60 },
        duration: 1000,
      });
    }
  }, [savedRoutes]);

  const handleLocateMe = useCallback(async () => {
    setLocationLoading(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setError(t.noLocationPermissionShort);
        setLocationLoading(false);
        return;
      }
      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const userLoc: LatLng = {
        latitude: loc.coords.latitude,
        longitude: loc.coords.longitude,
      };
      setStartPoint(userLoc);
      setRouteCoords([]);
      setWaypoints(null);
      setRouteInfo(null);

      if (cameraRef.current) {
        cameraRef.current.flyTo({
          center: toLngLat(userLoc),
          zoom: 14,
          duration: 1000,
        });
      }
    } catch (err: any) {
      console.warn("LocateMe error:", err);
      setError(t.locateMeFailed);
    } finally {
      setLocationLoading(false);
    }
  }, []);

  const latestSaved = savedRoutes.length > 0 ? savedRoutes[savedRoutes.length - 1] : null;

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.bgPrimary} />

      <Map
        style={styles.map}
        mapStyle={colorfulMapStyle as any}
        onLongPress={handleLongPress}
        logo={false}
        attribution={false}
        compass={true}
        compassPosition={{ top: 60, right: 16 }}
      >
        <Camera
          ref={cameraRef}
          initialViewState={{
            center: toLngLat(startPoint),
            zoom: 14,
          }}
        />

        <UserLocation />

        <Marker lngLat={toLngLat(startPoint)}>
          <View style={styles.markerContainer}>
            <View style={styles.markerOuter}>
              <View style={styles.markerInner} />
            </View>
          </View>
        </Marker>

        {latestSaved && (
          <GeoJSONSource
            id="saved-route-source"
            data={toGeoJSONLine(latestSaved.coordinates)}
          >
            <Layer
              id="saved-route-outline"
              type="line"
              style={{
                lineColor: COLORS.routeSavedOutline,
                lineWidth: 7,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
            <Layer
              id="saved-route-inner"
              type="line"
              style={{
                lineColor: COLORS.routeSaved,
                lineWidth: 3,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
          </GeoJSONSource>
        )}

        {routeCoords.length > 0 && (
          <GeoJSONSource
            id="active-route-source"
            data={toGeoJSONLine(routeCoords)}
          >
            <Layer
              id="active-route-outline"
              type="line"
              style={{
                lineColor: COLORS.routeOutline,
                lineWidth: 8,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
            <Layer
              id="active-route-inner"
              type="line"
              style={{
                lineColor: COLORS.routePrimary,
                lineWidth: 4,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
          </GeoJSONSource>
        )}
      </Map>

      {locationLoading && (
        <View style={styles.loadingOverlay}>
          <Feather name="compass" size={14} color={COLORS.accent} style={{ marginRight: 8 }} />
          <Text style={styles.loadingText}>{t.locatingGps}</Text>
        </View>
      )}

      <TouchableOpacity style={styles.locateButton} onPress={handleLocateMe} activeOpacity={0.8}>
        <Feather name="navigation" size={20} color={COLORS.textPrimary} />
      </TouchableOpacity>

      <BottomPanel
        distance={distance}
        onDistanceChange={setDistance}
        direction={direction}
        onDirectionChange={setDirection}
        activity={activity}
        onActivityChange={setActivity}
        preferGreen={preferGreen}
        onPreferGreenChange={setPreferGreen}
        onGenerate={handleGenerate}
        loading={loading}
        error={error}
        routeDistance={routeInfo?.distanceKm ?? null}
        routeDuration={routeInfo?.durationMin ?? null}
        hasActiveRoute={routeCoords.length > 0}
        onAcceptRoute={handleAcceptRoute}
        onRejectRoute={handleRejectRoute}
        savedRoutes={savedRoutes}
        onClearSavedRoutes={handleClearSavedRoutes}
        onRemoveSavedRoute={handleRemoveSavedRoute}
        onLoadSavedRoute={handleLoadSavedRoute}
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
  markerContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  markerOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 4,
    elevation: 4,
  },
  markerInner: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
  },
  loadingOverlay: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 60 : 40,
    alignSelf: 'center',
    backgroundColor: '#111115',
    borderRadius: 24,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#222227',
    borderTopColor: '#3F3F46',
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 8,
  },
  loadingText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  locateButton: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 60 : 40,
    left: 16,
    backgroundColor: '#111115',
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#222227',
    borderTopColor: '#3F3F46',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 6,
  },
});

function detectOverlapPercentage(coordinates: LatLng[]): number {
  if (coordinates.length < 20) return 0;
  const N = coordinates.length;
  let overlappingPoints = 0;
  let totalCompared = 0;

  const indexGap = Math.max(12, Math.floor(N * 0.04));
  const boundaryCrop = Math.max(5, Math.floor(N * 0.02));

  for (let i = boundaryCrop; i < N - boundaryCrop; i++) {
    const p1 = coordinates[i];
    let isOverlapping = false;
    for (let j = boundaryCrop; j < N - boundaryCrop; j++) {
      if (Math.abs(i - j) < indexGap) continue;

      const p2 = coordinates[j];
      const distMeters = getDistanceKm(p1, p2) * 1000;
      if (distMeters < 35) {
        isOverlapping = true;
        break;
      }
    }
    totalCompared++;
    if (isOverlapping) {
      overlappingPoints++;
    }
  }

  return totalCompared > 0 ? overlappingPoints / totalCompared : 0;
}
