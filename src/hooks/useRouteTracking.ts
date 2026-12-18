import { useState, useRef, useCallback, useEffect, useMemo, type RefObject } from 'react';
import * as Location from 'expo-location';
import type { CameraRef } from '@maplibre/maplibre-react-native';
import { getDistanceKm, type LatLng, type RoutePreference } from '../utils/geo';
import type { ActivityProfile, RouteStep } from '../services/osrm';
import type { Translations } from '../i18n';
import {
  buildRouteTrackIndex,
  computeRouteProgress,
  splitRouteAtDistance,
  updateOffRouteState,
  indexRouteSteps,
  deriveTurnCuesFromGeometry,
  getNextRouteCue,
  type RouteTrackIndex,
  type IndexedRouteStep,
  type NextRouteCue,
} from '../utils/tracking';

export interface StartTrackingParams {
  coordinates: LatLng[];
  activity: ActivityProfile;
  routePreference: RoutePreference;
  routeName?: string;
  steps?: RouteStep[] | null;
}

export interface CompletedTrackingSummary {
  coveredMeters: number;
  elapsedSeconds: number;
  activity: ActivityProfile;
  routePreference: RoutePreference;
  routeName?: string;
}

export interface UseRouteTrackingOptions {
  cameraRef: RefObject<CameraRef | null>;
  t: Translations;
  onPermissionChange: (granted: boolean) => void;
  onError: (message: string | null) => void;
}

export function useRouteTracking({
  cameraRef,
  t,
  onPermissionChange,
  onError,
}: UseRouteTrackingOptions) {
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
  const [nextCue, setNextCue] = useState<NextRouteCue | null>(null);

  const trackIndexRef = useRef<RouteTrackIndex | null>(null);
  const indexedStepsRef = useRef<IndexedRouteStep[]>([]);
  const trackingWatchRef = useRef<Location.LocationSubscription | null>(null);
  const trackingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const trackingSessionRef = useRef(0);
  const startingRef = useRef(false);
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
  const trackingPreferenceRef = useRef<RoutePreference>('standard');
  const trackingRouteNameRef = useRef<string | undefined>(undefined);

  const stopTrackingResources = useCallback(() => {
    trackingSessionRef.current += 1;
    trackIndexRef.current = null;
    indexedStepsRef.current = [];
    if (trackingWatchRef.current) {
      trackingWatchRef.current.remove();
      trackingWatchRef.current = null;
    }
    if (trackingTimerRef.current) {
      clearInterval(trackingTimerRef.current);
      trackingTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopTrackingResources();
    };
  }, [stopTrackingResources]);

  const startTracking = useCallback(
    async ({
      coordinates,
      activity,
      routePreference,
      routeName,
      steps,
    }: StartTrackingParams): Promise<boolean> => {
      if (trackingActive || startingRef.current || coordinates.length < 2) {
        return false;
      }

      startingRef.current = true;
      try {
        try {
          const servicesEnabled = await Location.hasServicesEnabledAsync();
          if (!servicesEnabled) {
            onError(t.locationDisabled);
            return false;
          }

          const { status } = await Location.requestForegroundPermissionsAsync();
          if (status !== 'granted') {
            onPermissionChange(false);
            onError(t.noLocationPermissionShort);
            return false;
          }
          onPermissionChange(true);
        } catch {
          onError(t.locationFailed);
          return false;
        }

        stopTrackingResources();
        const sessionId = ++trackingSessionRef.current;
        const index = buildRouteTrackIndex(coordinates);
        const rawSteps =
          steps && steps.length >= 1 ? steps : deriveTurnCuesFromGeometry(coordinates);
        const indexedSteps = indexRouteSteps(index, rawSteps);

        trackIndexRef.current = index;
        indexedStepsRef.current = indexedSteps;
        trackingActivityRef.current = activity;
        trackingPreferenceRef.current = routePreference;
        trackingRouteNameRef.current = routeName;
        trackingPausedRef.current = false;
        trackingFollowRef.current = true;
        accumulatedMsRef.current = 0;
        resumedAtRef.current = Date.now();
        lastFixRef.current = null;
        coveredMetersRef.current = 0;
        matchedDistMetersRef.current = 0;
        offRouteRef.current = false;
        consecutiveFarFixesRef.current = 0;

        onError(null);
        setTrackingActivity(activity);
        setTrackingPaused(false);
        setTrackingFollowUser(true);
        setTrackingElapsedSeconds(0);
        setTrackingCoveredMeters(0);
        setTrackingMatchedDistMeters(0);
        setTrackingRemainingMeters(index.totalDistMeters);
        setTrackingProgressRatio(0);
        setTrackingIsOffRoute(false);
        setTrackingDistanceToRouteMeters(0);
        setNextCue(getNextRouteCue(indexedSteps, 0));
        setTrackingActive(true);

        trackingTimerRef.current = setInterval(() => {
          const totalMs = Math.max(
            0,
            accumulatedMsRef.current +
              (trackingPausedRef.current ? 0 : Math.max(0, Date.now() - resumedAtRef.current))
          );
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
              const { latitude, longitude, accuracy } = loc.coords;
              if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
                return;
              }
              if (accuracy != null && accuracy > 40) {
                return;
              }

              const currentFix: LatLng = {
                latitude,
                longitude,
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
                setNextCue(getNextRouteCue(indexedStepsRef.current, progress.matchedDistMeters));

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
                    center: [currentFix.longitude, currentFix.latitude],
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
            return false;
          }
          trackingWatchRef.current = subscription;
          return true;
        } catch (err) {
          console.warn('Tracking watchPositionAsync failed:', err);
          if (trackingSessionRef.current === sessionId) {
            stopTrackingResources();
            setTrackingActive(false);
            setNextCue(null);
            onError(t.locationFailed);
          }
          return false;
        }
      } finally {
        startingRef.current = false;
      }
    },
    [trackingActive, cameraRef, t, onPermissionChange, onError, stopTrackingResources]
  );

  const togglePause = useCallback(() => {
    if (!trackingActive) return;
    lastFixRef.current = null;
    if (trackingPausedRef.current) {
      resumedAtRef.current = Date.now();
      trackingPausedRef.current = false;
      setTrackingPaused(false);
    } else {
      accumulatedMsRef.current += Math.max(0, Date.now() - resumedAtRef.current);
      trackingPausedRef.current = true;
      setTrackingPaused(true);
    }
  }, [trackingActive]);

  const toggleFollow = useCallback(() => {
    setTrackingFollowUser(prev => {
      const next = !prev;
      trackingFollowRef.current = next;
      return next;
    });
  }, []);

  const finishTracking = useCallback((): CompletedTrackingSummary | null => {
    if (!trackingActive) return null;

    const finalMs = Math.max(
      0,
      accumulatedMsRef.current +
        (trackingPausedRef.current ? 0 : Math.max(0, Date.now() - resumedAtRef.current))
    );
    const summary: CompletedTrackingSummary = {
      coveredMeters: coveredMetersRef.current,
      elapsedSeconds: Math.max(0, Math.floor(finalMs / 1000)),
      activity: trackingActivityRef.current,
      routePreference: trackingPreferenceRef.current,
      routeName: trackingRouteNameRef.current,
    };

    stopTrackingResources();
    setTrackingActive(false);
    setTrackingPaused(false);
    setTrackingMatchedDistMeters(0);
    setTrackingCoveredMeters(0);
    setTrackingRemainingMeters(0);
    setTrackingProgressRatio(0);
    setTrackingIsOffRoute(false);
    setTrackingDistanceToRouteMeters(0);
    setNextCue(null);

    return summary;
  }, [trackingActive, stopTrackingResources]);

  const completedTrailGeoJSON = useMemo<GeoJSON.Feature<GeoJSON.LineString> | null>(() => {
    if (!trackingActive || trackingMatchedDistMeters <= 0 || !trackIndexRef.current) {
      return null;
    }
    const { completed } = splitRouteAtDistance(
      trackIndexRef.current,
      trackingMatchedDistMeters
    );
    if (completed.length < 2) return null;
    return {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: completed.map(c => [c.longitude, c.latitude]),
      },
    };
  }, [trackingActive, trackingMatchedDistMeters]);

  return {
    trackingActive,
    trackingPaused,
    trackingActivity,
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
  };
}
