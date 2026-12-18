import type {
  LatLng,
  RoutePreference,
  generateLoopWaypoints,
  generateReturnWalkWaypoints,
  generateRiversideWaypoints,
  detectOverlapPercentage,
  getDistanceKm,
} from '../utils/geo';
import type {
  ActivityProfile,
  RouteResult,
  fetchRoutedLoop,
  fetchRoutedPath,
} from './osrm';
import type {
  RiversideCorridor,
  discoverRiversideCorridor,
  snapWaypointsBatch,
} from './overpass';

const MAX_ROUTE_ATTEMPTS = 7;
const ROUTE_GENERATION_BUDGET_MS = 30000;
const DIRECTION_RETRY_OFFSETS = [15, -15, 25, -25, 35, -35, 45];
const MAX_EARLY_ACCEPT_OVERLAP = 0.03;

export class RouteDistanceMismatchError extends Error {
  public readonly actualDistanceKm: number;
  public readonly requestedDistanceKm: number;

  constructor(actualDistanceKm: number, requestedDistanceKm: number) {
    super(
      `Route distance ${actualDistanceKm.toFixed(1)} km deviates too far from requested ${requestedDistanceKm} km`
    );
    this.name = 'RouteDistanceMismatchError';
    this.actualDistanceKm = actualDistanceKm;
    this.requestedDistanceKm = requestedDistanceKm;
    Object.setPrototypeOf(this, RouteDistanceMismatchError.prototype);
  }
}

export interface RoutePlannerDeps {
  generateLoopWaypoints: typeof generateLoopWaypoints;
  generateReturnWalkWaypoints: typeof generateReturnWalkWaypoints;
  generateRiversideWaypoints: typeof generateRiversideWaypoints;
  detectOverlapPercentage: typeof detectOverlapPercentage;
  getDistanceKm: typeof getDistanceKm;
  discoverCorridor: typeof discoverRiversideCorridor;
  snapBatch: typeof snapWaypointsBatch;
  routeLoop: typeof fetchRoutedLoop;
  routePath?: typeof fetchRoutedPath;
  now?: () => number;
}

export interface LoopPlanOptions {
  origin: LatLng;
  requestedKm: number;
  activity: ActivityProfile;
  preference: RoutePreference;
  baseBearing: number;
  variantOffset?: number;
  isRandomDirection?: boolean;
  maxAttempts?: number;
  budgetMs?: number;
  signal?: AbortSignal;
  deps: RoutePlannerDeps;
}

function getRoutingErrorCode(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const candidate = err as { name?: unknown; code?: unknown };
  if (candidate.name === 'RoutingError' && typeof candidate.code === 'string') {
    return candidate.code;
  }
  return null;
}

export class RoutePlanningFailedError extends Error {
  public readonly code: 'NO_ROUTE' | 'TIMEOUT';

  constructor(code: 'NO_ROUTE' | 'TIMEOUT', message: string) {
    super(message);
    this.name = 'RoutingError';
    this.code = code;
    Object.setPrototypeOf(this, RoutePlanningFailedError.prototype);
  }
}

export interface LoopPlanResult {
  result: RouteResult;
  resolvedPreference: RoutePreference;
  usedFallback: boolean;
  overlapRatio: number;
  attempts: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function getDistanceToleranceBand(requestedKm: number): {
  minRatio: number;
  maxRatio: number;
} {
  if (requestedKm >= 2) {
    return { minRatio: 0.92, maxRatio: 1.08 };
  }
  return { minRatio: 0.88, maxRatio: 1.12 };
}

export function getFinalAllowedBounds(requestedKm: number): {
  minKm: number;
  maxKm: number;
} {
  if (requestedKm >= 2) {
    return {
      minKm: requestedKm * 0.75,
      maxKm: requestedKm * 1.3,
    };
  }
  return {
    minKm: Math.max(0.35, requestedKm * 0.65),
    maxKm: requestedKm * 1.4,
  };
}

/**
 * Ranks candidate loop routes, strongly prioritizing accurate distance within ±12%
 * before fine-tuning overlap, so a severely undersized loop (e.g. 4.6 km vs 15 km)
 * never beats an accurate route.
 */
export function scoreLoopCandidate(
  distanceKm: number,
  requestedKm: number,
  overlapRatio: number,
  isRiverside: boolean
): number {
  const distanceError =
    Math.abs(distanceKm - requestedKm) / Math.max(0.4, requestedKm);
  const outOfBandPenalty =
    distanceError > 0.12 ? (distanceError - 0.12) * 8 : 0;
  const overlapPenalty =
    overlapRatio > 0.05 ? 0.075 + (overlapRatio - 0.05) * 4 : overlapRatio * 1.5;
  const nonRiversidePenalty = isRiverside ? 0 : 0.35;

  return distanceError * 2 + overlapPenalty + outOfBandPenalty + nonRiversidePenalty;
}

function advanceBearing(
  baseBearing: number,
  attempt: number,
  isRandomDirection: boolean
): number {
  if (isRandomDirection) {
    return (baseBearing + (attempt + 1) * 55 + 360) % 360;
  }
  const offset =
    DIRECTION_RETRY_OFFSETS[attempt % DIRECTION_RETRY_OFFSETS.length];
  return (baseBearing + offset + 360) % 360;
}

/**
 * Plans a closed loop route with adaptive distance rescaling, overlap rejection,
 * and resilient riverside corridor preservation.
 */
export async function planLoopRoute(
  options: LoopPlanOptions
): Promise<LoopPlanResult> {
  const {
    origin,
    requestedKm,
    activity,
    preference,
    baseBearing,
    variantOffset = 0,
    isRandomDirection = false,
    maxAttempts = MAX_ROUTE_ATTEMPTS,
    budgetMs = ROUTE_GENERATION_BUDGET_MS,
    signal,
    deps,
  } = options;

  const {
    generateLoopWaypoints: makeLoopWaypoints,
    generateRiversideWaypoints: makeRiversideWaypoints,
    detectOverlapPercentage: measureOverlapRatio,
    discoverCorridor,
    snapBatch,
    routeLoop,
    now = Date.now,
  } = deps;

  const startedAt = now();
  const { minRatio, maxRatio } = getDistanceToleranceBand(requestedKm);
  const { minKm: minAllowedKm, maxKm: maxAllowedKm } =
    getFinalAllowedBounds(requestedKm);

  let effectivePref: RoutePreference = preference;
  let usedFallback = false;
  let corridor: RiversideCorridor | null = null;

  if (preference === 'riverside') {
    corridor = await discoverCorridor(origin, requestedKm, activity, signal);
    if (signal?.aborted) {
      throw new Error('Request aborted');
    }
    if (!corridor) {
      effectivePref = 'green';
      usedFallback = true;
    }
  }

  let currentBearing = baseBearing;
  let shrinkFactor = 0.56;
  let riversideShrink = 1.0;
  let skipOverpass = false;
  let riversideVariantIdx = variantOffset;
  let riversideNoRouteFailures = 0;

  let bestCandidate: {
    result: RouteResult;
    overlapRatio: number;
    score: number;
    pref: RoutePreference;
    usedFallback: boolean;
  } | null = null;
  let lastRecoverableError: unknown = null;
  let attemptsExecuted = 0;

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

    const batchSnapped = await snapBatch(rawWaypoints, {
      preferGreen: loopPreferGreen,
      activity,
      radiusMeters: snapRadius,
      fallbackRadiusMeters: snapRadius,
      areaCenter: origin,
      areaRadiusMeters,
      signal,
    });

    if (signal?.aborted) return rawWaypoints;
    return rawWaypoints.map((pt, idx) => batchSnapped[idx] ?? pt);
  };

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new Error('Request aborted');
    }
    if (attempt > 0 && now() - startedAt >= budgetMs) {
      break;
    }
    attemptsExecuted++;

    let attemptPref: RoutePreference = effectivePref;
    let attemptFallback = usedFallback;
    let attemptWaypoints: LatLng[];

    if (effectivePref === 'riverside' && corridor) {
      const riversideRes = makeRiversideWaypoints(
        origin,
        requestedKm,
        corridor,
        riversideVariantIdx,
        riversideShrink
      );

      if (riversideRes.usedRiverside && riversideRes.waypoints.length > 0) {
        attemptWaypoints =
          riversideNoRouteFailures > 0
            ? await snapLoopWaypoints(
                riversideRes.waypoints,
                riversideShrink,
                true
              )
            : riversideRes.waypoints;
      } else {
        effectivePref = 'green';
        usedFallback = true;
        attemptPref = 'green';
        attemptFallback = true;
        const dense = activity === 'foot';
        const wp = makeLoopWaypoints(
          origin,
          requestedKm,
          currentBearing,
          45,
          dense,
          shrinkFactor
        );
        attemptWaypoints = skipOverpass
          ? wp
          : await snapLoopWaypoints(wp, shrinkFactor, true);
      }
    } else {
      const loopPreferGreen = effectivePref !== 'standard';
      const dense = loopPreferGreen && activity === 'foot';
      const wp = makeLoopWaypoints(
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

    if (signal?.aborted) {
      throw new Error('Request aborted');
    }

    let result: RouteResult;
    try {
      result = await routeLoop(
        origin,
        attemptWaypoints,
        activity,
        undefined,
        signal
      );
    } catch (routeErr: unknown) {
      if (signal?.aborted) {
        throw routeErr;
      }
      const errCode = getRoutingErrorCode(routeErr);
      if (errCode === 'NO_ROUTE' || errCode === 'TIMEOUT') {
        lastRecoverableError = routeErr;
        if (errCode === 'TIMEOUT') {
          skipOverpass = true;
        }
        if (errCode === 'NO_ROUTE' && attemptPref === 'riverside') {
          riversideNoRouteFailures++;
          riversideVariantIdx++;
          // Retry once with snapped/alternate riverside branch before falling back to green
          if (riversideNoRouteFailures >= 2) {
            effectivePref = 'green';
            usedFallback = true;
          }
        } else {
          currentBearing = advanceBearing(
            baseBearing,
            attempt,
            isRandomDirection
          );
        }
        continue;
      }
      throw routeErr;
    }

    if (signal?.aborted) {
      throw new Error('Request aborted');
    }

    const overlapRatio = measureOverlapRatio(result.coordinates);
    const distanceRatio = requestedKm > 0 ? result.distanceKm / requestedKm : 1;
    const isRiversideCandidate = attemptPref === 'riverside';
    const score = scoreLoopCandidate(
      result.distanceKm,
      requestedKm,
      overlapRatio,
      isRiversideCandidate
    );

    if (!bestCandidate || score < bestCandidate.score) {
      bestCandidate = {
        result,
        overlapRatio,
        score,
        pref: attemptPref,
        usedFallback: attemptFallback,
      };
    }

    const isOverlapOk = overlapRatio <= MAX_EARLY_ACCEPT_OVERLAP;
    const isDistanceInBand =
      distanceRatio >= minRatio && distanceRatio <= maxRatio;
    if (isOverlapOk && isDistanceInBand) {
      break;
    }

    if (attempt < maxAttempts - 1 && now() - startedAt < budgetMs) {
      if (attemptPref === 'riverside') {
        if (result.distanceKm > 0 && !isDistanceInBand) {
          const nextRiversideShrink = clamp(
            riversideShrink * (requestedKm / result.distanceKm),
            0.4,
            1.45
          );
          const maxedOutShort =
            distanceRatio < 0.72 &&
            riversideShrink >= 1.4 &&
            nextRiversideShrink >= 1.4;
          const maxedOutLong =
            distanceRatio > 1.35 &&
            riversideShrink <= 0.42 &&
            nextRiversideShrink <= 0.42;

          if ((maxedOutShort || maxedOutLong) && attempt >= 2) {
            effectivePref = 'green';
            usedFallback = true;
            currentBearing = advanceBearing(
              baseBearing,
              attempt,
              isRandomDirection
            );
          } else {
            riversideShrink = nextRiversideShrink;
            if (!isOverlapOk) {
              riversideVariantIdx++;
            }
          }
        } else if (!isOverlapOk) {
          riversideVariantIdx++;
        }
      } else {
        if (result.distanceKm > 0 && !isDistanceInBand) {
          shrinkFactor = clamp(
            shrinkFactor * (requestedKm / result.distanceKm),
            0.2,
            1.05
          );
        }
        if (!isOverlapOk) {
          currentBearing = advanceBearing(
            baseBearing,
            attempt,
            isRandomDirection
          );
        } else if (attempt >= 2) {
          // If clean direction still hasn't converged after 2 scalings, try alternate bearing / unsnapped
          skipOverpass = true;
          currentBearing = advanceBearing(
            baseBearing,
            attempt,
            isRandomDirection
          );
        }
      }
    }
  }

  if (signal?.aborted) {
    throw new Error('Request aborted');
  }

  if (!bestCandidate) {
    throw (
      lastRecoverableError ??
      new RoutePlanningFailedError('NO_ROUTE', 'Unable to compute a walking route')
    );
  }

  const actualDistanceKm = bestCandidate.result.distanceKm;
  if (actualDistanceKm < minAllowedKm || actualDistanceKm > maxAllowedKm) {
    throw new RouteDistanceMismatchError(actualDistanceKm, requestedKm);
  }

  return {
    result: bestCandidate.result,
    resolvedPreference: bestCandidate.usedFallback ? 'green' : bestCandidate.pref,
    usedFallback: bestCandidate.usedFallback,
    overlapRatio: bestCandidate.overlapRatio,
    attempts: attemptsExecuted,
  };
}

export interface MetroReturnWalkOptions {
  fromCoord: LatLng;
  toCoord: LatLng;
  requestedKm: number;
  preference: RoutePreference;
  sideSign: 1 | -1;
  signal?: AbortSignal;
  deps: RoutePlannerDeps;
}

export interface MetroReturnWalkResult {
  result: RouteResult;
  resolvedPreference: RoutePreference;
  usedFallback: boolean;
}

/**
 * Plans a point-to-point metro return walk with adaptive distance rescaling
 * when the requested walk length exceeds the direct station-to-station distance.
 */
export async function planMetroReturnWalk(
  options: MetroReturnWalkOptions
): Promise<MetroReturnWalkResult> {
  const {
    fromCoord,
    toCoord,
    requestedKm,
    preference,
    sideSign,
    signal,
    deps,
  } = options;

  const {
    generateReturnWalkWaypoints: makeReturnWaypoints,
    getDistanceKm: measureDistanceKm,
    discoverCorridor,
    snapBatch,
    routePath,
  } = deps;
  if (!routePath) {
    throw new Error('routePath dependency is required for planMetroReturnWalk');
  }

  const directKm = measureDistanceKm(fromCoord, toCoord);
  let effectivePref: RoutePreference = preference;
  let usedFallback = false;
  let viaWaypoints: LatLng[] = [];
  let midpointCandidate: LatLng | null = null;

  if (preference === 'riverside') {
    const corridor: RiversideCorridor | null = await discoverCorridor(
      fromCoord,
      Math.max(requestedKm, directKm + 1),
      'foot',
      signal
    );
    if (signal?.aborted) {
      throw new Error('Request aborted');
    }

    if (corridor && corridor.spinePoints.length > 0) {
      const maxDetourKm = Math.max(requestedKm * 1.45, directKm * 1.8);
      const corridorCandidates = corridor.spinePoints.filter((pt) => {
        const dStart = measureDistanceKm(fromCoord, pt);
        const dEnd = measureDistanceKm(pt, toCoord);
        return dStart >= 0.15 && dEnd >= 0.15 && dStart + dEnd <= maxDetourKm;
      });

      if (corridorCandidates.length > 0) {
        const routeMidpoint: LatLng = {
          latitude: (fromCoord.latitude + toCoord.latitude) / 2,
          longitude: (fromCoord.longitude + toCoord.longitude) / 2,
        };
        let closestMidDist = Infinity;
        for (const cand of corridorCandidates) {
          const dMid = measureDistanceKm(routeMidpoint, cand);
          if (dMid < closestMidDist) {
            closestMidDist = dMid;
            midpointCandidate = cand;
          }
        }

        if (corridorCandidates.length === 1) {
          viaWaypoints = [corridorCandidates[0]];
        } else {
          const firstIdx = Math.floor(corridorCandidates.length * 0.25);
          const secondIdx = Math.min(
            corridorCandidates.length - 1,
            Math.max(firstIdx + 1, Math.floor(corridorCandidates.length * 0.75))
          );
          const a = corridorCandidates[firstIdx];
          const b = corridorCandidates[secondIdx];
          const abDist = measureDistanceKm(a, b);
          const forwardDist =
            measureDistanceKm(fromCoord, a) + abDist + measureDistanceKm(b, toCoord);
          const reverseDist =
            measureDistanceKm(fromCoord, b) + abDist + measureDistanceKm(a, toCoord);
          viaWaypoints = forwardDist <= reverseDist ? [a, b] : [b, a];
        }
      }
    }

    if (viaWaypoints.length === 0) {
      effectivePref = 'green';
      usedFallback = true;
    }
  }

  const buildNonRiversideVia = async (targetForArcKm: number): Promise<LatLng[]> => {
    const rawVia = makeReturnWaypoints(
      fromCoord,
      toCoord,
      targetForArcKm,
      sideSign
    );
    if (effectivePref === 'green' && rawVia.length > 0) {
      const snappedVia = await snapBatch(rawVia, {
        preferGreen: true,
        activity: 'foot',
        radiusMeters: 250,
        fallbackRadiusMeters: 250,
        areaCenter: fromCoord,
        signal,
      });
      if (signal?.aborted) return rawVia;
      return rawVia.map((pt, idx) => snappedVia[idx] ?? pt);
    }
    return rawVia;
  };

  if (effectivePref !== 'riverside') {
    viaWaypoints = await buildNonRiversideVia(requestedKm);
  }
  if (signal?.aborted) {
    throw new Error('Request aborted');
  }

  const canRescaleArc = requestedKm > directKm * 1.25;
  let riversideRetryAvailable =
    effectivePref === 'riverside' &&
    viaWaypoints.length === 2 &&
    midpointCandidate !== null;
  let currentTargetArcKm = requestedKm;
  let bestResult: RouteResult | null = null;
  let bestError = Infinity;
  const maxAttempts = riversideRetryAvailable
    ? 2
    : canRescaleArc && effectivePref !== 'riverside'
      ? 3
      : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let result: RouteResult;
    try {
      result = await routePath(fromCoord, toCoord, viaWaypoints, 'foot', signal);
    } catch (pathErr: unknown) {
      if (signal?.aborted) throw pathErr;
      if (getRoutingErrorCode(pathErr) === 'NO_ROUTE' && viaWaypoints.length > 0) {
        if (!bestResult) {
          if (effectivePref === 'riverside') {
            effectivePref = 'green';
            usedFallback = true;
          }
          bestResult = await routePath(fromCoord, toCoord, [], 'foot', signal);
          if (signal?.aborted) {
            throw new Error('Request aborted');
          }
        }
        break;
      }
      throw pathErr;
    }

    if (signal?.aborted) {
      throw new Error('Request aborted');
    }

    const distErr = Math.abs(result.distanceKm - requestedKm) / Math.max(0.4, requestedKm);
    if (!bestResult || distErr < bestError) {
      bestResult = result;
      bestError = distErr;
    }

    if (effectivePref === 'riverside') {
      if (distErr > 0.25 && riversideRetryAvailable && midpointCandidate) {
        riversideRetryAvailable = false;
        viaWaypoints = [midpointCandidate];
        continue;
      }
      break;
    }

    if (distErr <= 0.1 || attempt === maxAttempts - 1 || result.distanceKm <= 0) {
      break;
    }

    currentTargetArcKm = clamp(
      currentTargetArcKm * (requestedKm / result.distanceKm),
      directKm * 1.26,
      requestedKm * 1.8
    );
    viaWaypoints = await buildNonRiversideVia(currentTargetArcKm);
  }

  return {
    result: bestResult!,
    resolvedPreference: usedFallback ? 'green' : effectivePref,
    usedFallback,
  };
}
