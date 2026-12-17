import type { LatLng } from '../utils/geo';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
];
const OVERPASS_TIMEOUT_MS = 7000;
const RIVERSIDE_TIMEOUT_MS = 10000;
const TRANSIENT_COOLDOWN_MS = 20000;
const GRAPH_CACHE_TTL_MS = 30000;
const RIVERSIDE_CACHE_TTL_MS = 45000;
const SINGLE_AREA_MAX_RADIUS_METERS = 2200;
const MAX_CANDIDATE_BFS = 120;
const MAX_BFS_VISITED = 400;
const EARTH_RADIUS_KM = 6371;
const METERS_PER_DEG_LAT = 111320;

const HIGHWAY_REGEX =
  'residential|living_street|tertiary|secondary|cycleway|footway|path|track|pedestrian';
const FOOT_GREEN_HIGHWAYS = new Set(['footway', 'path', 'track', 'pedestrian']);
const BICYCLE_GREEN_HIGHWAYS = new Set(['cycleway', 'path', 'track']);
const PEDESTRIAN_ONLY_HIGHWAYS = new Set(['footway', 'pedestrian']);
const BICYCLE_ALLOWED_VALUES = new Set(['yes', 'designated', 'permissive']);
const WATERFRONT_HIGHWAYS = new Set(['footway', 'pedestrian', 'cycleway']);
const PAVED_SURFACES = new Set([
  'paved',
  'asphalt',
  'paving_stones',
  'concrete',
  'concrete:plates',
  'sett',
  'cobblestone',
  'compacted',
]);
const UNPAVED_SURFACES = new Set([
  'sand',
  'mud',
  'ground',
  'dirt',
  'grass',
  'unpaved',
  'earth',
]);
const WATER_WAYS = new Set(['river', 'canal', 'riverbank']);
const NATURAL_WATER_TYPES = new Set(['river', 'canal']);
const MIN_RIVER_WATER_SPAN_METERS = 350;
const PARK_LEISURE_TYPES = new Set([
  'park',
  'garden',
  'nature_reserve',
  'recreation_ground',
]);
const PARK_LANDUSE_TYPES = new Set(['forest', 'meadow']);

let overpassCooldownUntil = 0;

export type OverpassActivity = 'foot' | 'bicycle';

export interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  center?: {
    lat: number;
    lon: number;
  };
  tags?: {
    name?: string;
    highway?: string;
    bicycle?: string;
    surface?: string;
    lit?: string;
    bridge?: string;
    waterway?: string;
    man_made?: string;
    natural?: string;
    water?: string;
    leisure?: string;
    landuse?: string;
  };
}

interface NodeInfo {
  latitude: number;
  longitude: number;
  hasGreenWay: boolean;
  hasWaterfrontPath: boolean;
  hasPavedSurface: boolean;
  hasUnpavedSurface: boolean;
  isLit: boolean;
  hasNonBridgeWay: boolean;
  distToNearestCenterMeters: number;
}

interface RoadGraph {
  nodesMap: Map<number, NodeInfo>;
  adjacency: Map<number, Set<number>>;
  nonBridgeAdjacency: Map<number, Set<number>>;
  prunedDeadEnds: Set<number>;
  queryRadiusMeters: number;
}

interface CachedAreaGraph {
  activity: OverpassActivity;
  center: LatLng;
  radiusMeters: number;
  expiresAt: number;
  graph: RoadGraph;
}

export interface RiversideCorridor {
  anchor: LatLng;
  promenadeAxisDeg: number;
  spinePoints: LatLng[];
  inlandReturnPoints: LatLng[];
  waterCenter: LatLng;
  score: number;
}

interface CachedRiversideCorridor {
  key: string;
  center: LatLng;
  expiresAt: number;
  corridor: RiversideCorridor | null;
}

let cachedAreaGraph: CachedAreaGraph | null = null;
let cachedRiversideCorridor: CachedRiversideCorridor | null = null;

export interface SnapBatchOptions {
  /** Prefer green ways (footway/path/track/pedestrian for foot; cycleway/path/track for bicycle) */
  preferGreen?: boolean;
  /** Activity mode controlling green-way preference and bicycle restrictions (default: 'foot') */
  activity?: OverpassActivity;
  /** Maximum snap radius in meters per waypoint (default: 250, or 300 if preferGreen) */
  radiusMeters?: number;
  /** Fallback radius in meters for general walkable/cyclable ways if no green node matches */
  fallbackRadiusMeters?: number;
  /** Optional area center (e.g. startPoint) to fetch/reuse a single area graph across retries */
  areaCenter?: LatLng;
  /** Optional area radius in meters corresponding to areaCenter */
  areaRadiusMeters?: number;
  /** Optional caller AbortSignal to cancel in-flight Overpass requests */
  signal?: AbortSignal;
}

function isValidLatLng(pt: unknown): boolean {
  if (!pt || typeof pt !== 'object') return false;
  const candidate = pt as Record<string, unknown>;
  return (
    typeof candidate.latitude === 'number' &&
    Number.isFinite(candidate.latitude) &&
    candidate.latitude >= -90 &&
    candidate.latitude <= 90 &&
    typeof candidate.longitude === 'number' &&
    Number.isFinite(candidate.longitude) &&
    candidate.longitude >= -180 &&
    candidate.longitude <= 180
  );
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getDistanceKm(p1: LatLng, p2: LatLng): number {
  const dLat = degToRad(p2.latitude - p1.latitude);
  const dLon = degToRad(p2.longitude - p1.longitude);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const a = clamp(
    sinLat * sinLat +
      Math.cos(degToRad(p1.latitude)) *
        Math.cos(degToRad(p2.latitude)) *
        sinLon *
        sinLon,
    0,
    1
  );
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function calculateBearing(p1: LatLng, p2: LatLng): number {
  const φ1 = degToRad(p1.latitude);
  const λ1 = degToRad(p1.longitude);
  const φ2 = degToRad(p2.latitude);
  const λ2 = degToRad(p2.longitude);

  const y = Math.sin(λ2 - λ1) * Math.cos(φ2);
  const x =
    Math.cos(φ1) * Math.sin(φ2) -
    Math.sin(φ1) * Math.cos(φ2) * Math.cos(λ2 - λ1);

  return (radToDeg(Math.atan2(y, x)) + 360) % 360;
}

function isTransientOverpassStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

export function resetOverpassCooldown(): void {
  overpassCooldownUntil = 0;
}

/**
 * Executes an Overpass POST query with automatic fallback across `OVERPASS_ENDPOINTS`,
 * client-side `AbortController` timeouts, and a 20s cooldown triggered only when all mirrors fail.
 */
export async function fetchOverpassJson(
  query: string,
  timeoutMs: number = OVERPASS_TIMEOUT_MS,
  externalSignal?: AbortSignal
): Promise<{ elements?: OverpassElement[] } | null> {
  if (externalSignal?.aborted || Date.now() < overpassCooldownUntil) {
    return null;
  }

  let sawTransientFailure = false;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    if (externalSignal?.aborted) {
      return null;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        body: `data=${encodeURIComponent(query)}`,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'LocalWalkApp/1.0',
        },
      });

      if (isTransientOverpassStatus(response.status)) {
        sawTransientFailure = true;
        console.warn(
          `Overpass transient HTTP ${response.status} from ${endpoint}; trying fallback mirror if available.`
        );
        continue;
      }

      if (response.status >= 500) {
        sawTransientFailure = true;
        console.warn(`Overpass server error (HTTP ${response.status}) from ${endpoint}.`);
        continue;
      }

      if (!response.ok) {
        console.warn(`Overpass API HTTP ${response.status}: ${response.statusText}`);
        return null;
      }

      return await response.json();
    } catch (error: any) {
      if (externalSignal?.aborted) {
        return null;
      }
      sawTransientFailure = true;
      if (error?.name === 'AbortError') {
        console.warn(`Overpass request timed out after ${timeoutMs}ms on ${endpoint}.`);
      } else {
        console.warn(`Overpass fetch failed on ${endpoint}:`, error);
      }
    } finally {
      clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }

  if (sawTransientFailure && !externalSignal?.aborted) {
    overpassCooldownUntil = Date.now() + TRANSIENT_COOLDOWN_MS;
    console.warn(
      `All Overpass mirrors failed; cooling down for ${TRANSIENT_COOLDOWN_MS / 1000}s.`
    );
  }

  return null;
}

function isWayAllowedForActivity(
  highwayTag: string,
  bicycleTag: string | undefined,
  activity: OverpassActivity
): boolean {
  if (!highwayTag) {
    return false;
  }
  if (activity !== 'bicycle') {
    return true;
  }
  if (bicycleTag === 'no') {
    return false;
  }
  if (
    PEDESTRIAN_ONLY_HIGHWAYS.has(highwayTag) &&
    (!bicycleTag || !BICYCLE_ALLOWED_VALUES.has(bicycleTag))
  ) {
    return false;
  }
  return true;
}

/**
 * Builds an adjacency graph from Overpass elements and prunes interior dead-ends
 * while preserving boundary exit nodes and keeping non-bridge edges separated.
 */
function buildRoadGraph(
  elements: OverpassElement[],
  queryCenters: LatLng[],
  queryRadiusMeters: number,
  activity: OverpassActivity = 'foot'
): RoadGraph {
  const nodesMap = new Map<number, NodeInfo>();
  const adjacency = new Map<number, Set<number>>();
  const nonBridgeAdjacency = new Map<number, Set<number>>();
  const greenSet =
    activity === 'bicycle' ? BICYCLE_GREEN_HIGHWAYS : FOOT_GREEN_HIGHWAYS;

  for (const elem of elements) {
    if (
      elem.type === 'node' &&
      elem.id &&
      elem.lat !== undefined &&
      elem.lon !== undefined
    ) {
      const coords: LatLng = { latitude: elem.lat, longitude: elem.lon };
      let minCenterDistMeters = Infinity;
      for (const center of queryCenters) {
        const d = getDistanceKm(center, coords) * 1000;
        if (d < minCenterDistMeters) {
          minCenterDistMeters = d;
        }
      }

      nodesMap.set(elem.id, {
        latitude: elem.lat,
        longitude: elem.lon,
        hasGreenWay: false,
        hasWaterfrontPath: false,
        hasPavedSurface: false,
        hasUnpavedSurface: false,
        isLit: false,
        hasNonBridgeWay: false,
        distToNearestCenterMeters: minCenterDistMeters,
      });
      adjacency.set(elem.id, new Set<number>());
      nonBridgeAdjacency.set(elem.id, new Set<number>());
    }
  }

  for (const elem of elements) {
    if (elem.type === 'way' && elem.id && elem.nodes && elem.nodes.length > 0) {
      const highwayTag = elem.tags?.highway || '';
      if (!isWayAllowedForActivity(highwayTag, elem.tags?.bicycle, activity)) {
        continue;
      }

      const nodes = elem.nodes;
      const isGreen = greenSet.has(highwayTag);
      const isBridge = Boolean(elem.tags?.bridge && elem.tags.bridge !== 'no');
      const isWaterfrontPath =
        activity === 'bicycle'
          ? highwayTag === 'cycleway' ||
            highwayTag === 'path' ||
            (PEDESTRIAN_ONLY_HIGHWAYS.has(highwayTag) &&
              BICYCLE_ALLOWED_VALUES.has(elem.tags?.bicycle || ''))
          : WATERFRONT_HIGHWAYS.has(highwayTag);
      const surfaceTag = elem.tags?.surface || '';
      const isPaved = PAVED_SURFACES.has(surfaceTag);
      const isUnpaved = UNPAVED_SURFACES.has(surfaceTag);
      const isLit = elem.tags?.lit === 'yes';

      for (let i = 0; i < nodes.length; i++) {
        const nodeId = nodes[i];
        const nodeEntry = nodesMap.get(nodeId);
        if (nodeEntry) {
          if (isGreen) nodeEntry.hasGreenWay = true;
          if (!isBridge) {
            nodeEntry.hasNonBridgeWay = true;
            if (isWaterfrontPath) nodeEntry.hasWaterfrontPath = true;
            if (isPaved) nodeEntry.hasPavedSurface = true;
            if (isUnpaved) nodeEntry.hasUnpavedSurface = true;
            if (isLit) nodeEntry.isLit = true;
          }
        }
        if (i < nodes.length - 1) {
          const n2 = nodes[i + 1];
          if (nodeId !== n2 && nodeEntry && nodesMap.has(n2)) {
            adjacency.get(nodeId)!.add(n2);
            adjacency.get(n2)!.add(nodeId);
            if (!isBridge) {
              nonBridgeAdjacency.get(nodeId)!.add(n2);
              nonBridgeAdjacency.get(n2)!.add(nodeId);
            }
          }
        }
      }
    }
  }

  const boundaryCutoffMeters = queryRadiusMeters - 25;
  const queue: number[] = [];
  const prunedDeadEnds = new Set<number>();

  nodesMap.forEach((nodeEntry, id) => {
    const degree = adjacency.get(id)?.size ?? 0;
    if (degree <= 1 && nodeEntry.distToNearestCenterMeters < boundaryCutoffMeters) {
      queue.push(id);
      prunedDeadEnds.add(id);
    }
  });

  let head = 0;
  while (head < queue.length) {
    const u = queue[head++];
    const neighbors = adjacency.get(u);
    if (!neighbors || neighbors.size === 0) continue;

    for (const v of neighbors) {
      const vNeighbors = adjacency.get(v);
      if (vNeighbors) {
        vNeighbors.delete(u);
        if (!prunedDeadEnds.has(v) && vNeighbors.size <= 1) {
          const vNode = nodesMap.get(v);
          if (vNode && vNode.distToNearestCenterMeters < boundaryCutoffMeters) {
            queue.push(v);
            prunedDeadEnds.add(v);
          }
        }
      }
      nonBridgeAdjacency.get(v)?.delete(u);
    }
    neighbors.clear();
    nonBridgeAdjacency.get(u)?.clear();
  }

  return {
    nodesMap,
    adjacency,
    nonBridgeAdjacency,
    prunedDeadEnds,
    queryRadiusMeters,
  };
}

/**
 * Counts how many neighbor branches of `candidateId` reach at least `minDistanceMeters`
 * or the downloaded graph boundary using an index-pointer BFS.
 */
function countOpenExits(
  graph: RoadGraph,
  candidateId: number,
  minDistanceMeters: number = 250
): number {
  const { nodesMap, adjacency, queryRadiusMeters } = graph;
  const candidateNode = nodesMap.get(candidateId);
  if (!candidateNode) return 0;

  const neighbors = adjacency.get(candidateId);
  if (!neighbors || neighbors.size === 0) return 0;

  const boundaryExitMeters = queryRadiusMeters - 50;
  let openExitsCount = 0;

  for (const startNeighborId of neighbors) {
    const visited = new Set<number>([candidateId, startNeighborId]);
    const bfsQueue: number[] = [startNeighborId];
    let head = 0;
    let reachedMinDist = false;

    while (head < bfsQueue.length) {
      const currId = bfsQueue[head++];
      const currNode = nodesMap.get(currId);
      if (!currNode) continue;

      if (currNode.distToNearestCenterMeters >= boundaryExitMeters) {
        reachedMinDist = true;
        break;
      }

      const distMeters = getDistanceKm(candidateNode, currNode) * 1000;
      if (distMeters >= minDistanceMeters) {
        reachedMinDist = true;
        break;
      }

      if (visited.size >= MAX_BFS_VISITED) {
        continue;
      }

      const currNeighbors = adjacency.get(currId);
      if (currNeighbors) {
        for (const neighborId of currNeighbors) {
          if (!visited.has(neighborId)) {
            visited.add(neighborId);
            bfsQueue.push(neighborId);
          }
        }
      }
    }

    if (reachedMinDist) {
      openExitsCount++;
      if (openExitsCount >= 3) break;
    }
  }

  return openExitsCount;
}

/**
 * Selects the best snap candidate within `radiusMeters` of `point` from an already-built `RoadGraph`.
 * Candidates are distance-sorted so the closest group0 intersection wins immediately without
 * evaluating farther nodes.
 */
function findBestCandidateInGraph(
  graph: RoadGraph,
  point: LatLng,
  radiusMeters: number,
  filterGreenOnly: boolean
): LatLng | null {
  interface Candidate {
    coords: LatLng;
    distanceKm: number;
  }

  interface PreFilteredNode {
    nodeId: number;
    coords: LatLng;
    distanceKm: number;
  }

  const candidates: PreFilteredNode[] = [];
  for (const [nodeId, nodeEntry] of graph.nodesMap.entries()) {
    if (filterGreenOnly && !nodeEntry.hasGreenWay) {
      continue;
    }

    const coords: LatLng = {
      latitude: nodeEntry.latitude,
      longitude: nodeEntry.longitude,
    };
    const distanceKm = getDistanceKm(point, coords);
    if (distanceKm * 1000 <= radiusMeters) {
      candidates.push({ nodeId, coords, distanceKm });
    }
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => a.distanceKm - b.distanceKm);

  let group0: Candidate | null = null;
  let group1: Candidate | null = null;
  let group2: Candidate | null = null;
  let group3: Candidate | null = null;
  let group4: Candidate | null = null;
  let group5: Candidate | null = null;

  let bfsEvaluations = 0;

  for (const { nodeId, coords, distanceKm } of candidates) {
    const degree = graph.adjacency.get(nodeId)?.size ?? 0;

    if (filterGreenOnly && degree < 2) {
      continue;
    }

    const isDeadEnd = graph.prunedDeadEnds.has(nodeId);
    let openExitsCount = 0;

    if (degree > 0) {
      if (bfsEvaluations >= MAX_CANDIDATE_BFS) {
        break;
      }
      bfsEvaluations++;
      openExitsCount = countOpenExits(graph, nodeId, 250);
    }

    const isIntersection = openExitsCount >= 3 || degree >= 3;

    if (isIntersection && !isDeadEnd) {
      group0 = { coords, distanceKm };
      break;
    } else if (openExitsCount >= 2 && !isDeadEnd) {
      if (!group1) group1 = { coords, distanceKm };
    } else if (openExitsCount >= 2) {
      if (!group2) group2 = { coords, distanceKm };
    } else if (openExitsCount === 1 && !isDeadEnd) {
      if (!group3) group3 = { coords, distanceKm };
    } else if (openExitsCount === 1) {
      if (!group4) group4 = { coords, distanceKm };
    } else {
      if (!group5) group5 = { coords, distanceKm };
    }
  }

  const bestCandidate: Candidate | null = filterGreenOnly
    ? group0 || group1 || group2
    : group0 || group1 || group2 || group3 || group4 || group5;

  return bestCandidate ? bestCandidate.coords : null;
}

function buildWayFilterClausesWithLocation(
  activity: OverpassActivity,
  locationFilter: string
): string {
  if (activity === 'bicycle') {
    return [
      `way["highway"~"residential|living_street|tertiary|secondary|cycleway|path|track"]["bicycle"!="no"]${locationFilter};`,
      `way["highway"~"footway|pedestrian"]["bicycle"~"yes|designated|permissive"]${locationFilter};`,
    ].join('\n    ');
  }
  return `way["highway"~"${HIGHWAY_REGEX}"]${locationFilter};`;
}

function buildWayFilterClauses(
  activity: OverpassActivity,
  aroundArgs: string
): string {
  return buildWayFilterClausesWithLocation(activity, `(around:${aroundArgs})`);
}

async function fetchSingleCenterGraph(
  center: LatLng,
  downloadRadius: number,
  activity: OverpassActivity = 'foot',
  signal?: AbortSignal
): Promise<RoadGraph | null> {
  if (!isValidLatLng(center) || !Number.isFinite(downloadRadius) || downloadRadius <= 0) {
    return null;
  }
  const wayClauses = buildWayFilterClauses(
    activity,
    `${Math.round(downloadRadius)},${center.latitude},${center.longitude}`
  );
  const query = `
    [out:json][timeout:6];
    (
      ${wayClauses}
    );
    out body;
    >;
    out skel qt;
  `;

  const data = await fetchOverpassJson(query, OVERPASS_TIMEOUT_MS, signal);
  if (!data?.elements || data.elements.length === 0) {
    return null;
  }

  return buildRoadGraph(data.elements, [center], downloadRadius, activity);
}

/**
 * Snaps an array of waypoints using a single Overpass query (instead of N separate requests).
 * Reuses a cached area graph across short-interval retries when all waypoints fall inside it.
 *
 * Returns an array of the same length as `waypoints`, with `null` at indices where no node matched.
 */
export async function snapWaypointsBatch(
  waypoints: LatLng[],
  options: SnapBatchOptions = {}
): Promise<(LatLng | null)[]> {
  if (options.signal?.aborted || waypoints.length === 0) {
    return waypoints.map(() => null);
  }
  if (!waypoints.every(isValidLatLng)) {
    return waypoints.map(() => null);
  }
  if (options.areaCenter && !isValidLatLng(options.areaCenter)) {
    return waypoints.map(() => null);
  }

  const activity: OverpassActivity = options.activity ?? 'foot';
  const preferGreen = options.preferGreen ?? false;
  const radiusMeters = options.radiusMeters ?? (preferGreen ? 300 : 250);
  const fallbackRadiusMeters = options.fallbackRadiusMeters ?? radiusMeters;
  const maxSnapRadius = Math.max(radiusMeters, fallbackRadiusMeters);
  const patchDownloadRadius = Math.max(maxSnapRadius + 450, 750);

  let graph: RoadGraph | null = null;
  if (
    cachedAreaGraph &&
    cachedAreaGraph.activity === activity &&
    Date.now() < cachedAreaGraph.expiresAt
  ) {
    const allCovered = waypoints.every(
      (wp) =>
        getDistanceKm(cachedAreaGraph!.center, wp) * 1000 + maxSnapRadius + 50 <=
        cachedAreaGraph!.radiusMeters
    );
    if (allCovered) {
      graph = cachedAreaGraph.graph;
    }
  }

  if (!graph) {
    let queryCenter = options.areaCenter;
    let boundingRadiusMeters = options.areaRadiusMeters;

    if (!queryCenter || boundingRadiusMeters === undefined) {
      let sumLat = 0;
      let sumLon = 0;
      for (const wp of waypoints) {
        sumLat += wp.latitude;
        sumLon += wp.longitude;
      }
      queryCenter = {
        latitude: sumLat / waypoints.length,
        longitude: sumLon / waypoints.length,
      };
      let maxSpreadMeters = 0;
      for (const wp of waypoints) {
        const d = getDistanceKm(queryCenter, wp) * 1000;
        if (d > maxSpreadMeters) maxSpreadMeters = d;
      }
      boundingRadiusMeters = Math.max(maxSpreadMeters + maxSnapRadius + 350, 750);
    } else {
      boundingRadiusMeters = Math.max(boundingRadiusMeters + maxSnapRadius + 350, 750);
    }

    if (boundingRadiusMeters <= SINGLE_AREA_MAX_RADIUS_METERS) {
      graph = await fetchSingleCenterGraph(
        queryCenter,
        boundingRadiusMeters,
        activity,
        options.signal
      );
      if (graph) {
        cachedAreaGraph = {
          activity,
          center: queryCenter,
          radiusMeters: boundingRadiusMeters,
          expiresAt: Date.now() + GRAPH_CACHE_TTL_MS,
          graph,
        };
      }
    } else {
      const aroundClauses = waypoints
        .map((wp) =>
          buildWayFilterClauses(
            activity,
            `${Math.round(patchDownloadRadius)},${wp.latitude},${wp.longitude}`
          )
        )
        .join('\n      ');
      const query = `
        [out:json][timeout:6];
        (
          ${aroundClauses}
        );
        out body;
        >;
        out skel qt;
      `;
      const data = await fetchOverpassJson(query, OVERPASS_TIMEOUT_MS, options.signal);
      if (data?.elements && data.elements.length > 0) {
        graph = buildRoadGraph(data.elements, waypoints, patchDownloadRadius, activity);
      }
    }
  }

  if (!graph) {
    return waypoints.map(() => null);
  }

  return waypoints.map((wp) => {
    if (preferGreen) {
      const greenMatch = findBestCandidateInGraph(graph!, wp, radiusMeters, true);
      if (greenMatch) return greenMatch;
    }
    return findBestCandidateInGraph(graph!, wp, fallbackRadiusMeters, false);
  });
}

interface SpatialPoint {
  x: number;
  y: number;
  coord: LatLng;
}

function buildSpatialGrid(
  points: LatLng[],
  refLat: number,
  refLon: number,
  cellSizeMeters: number
): Map<string, SpatialPoint[]> {
  const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos(degToRad(refLat));
  const grid = new Map<string, SpatialPoint[]>();

  for (const coord of points) {
    const x = (coord.longitude - refLon) * metersPerDegLon;
    const y = (coord.latitude - refLat) * METERS_PER_DEG_LAT;
    const cx = Math.floor(x / cellSizeMeters);
    const cy = Math.floor(y / cellSizeMeters);
    const key = `${cx},${cy}`;
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push({ x, y, coord });
  }

  return grid;
}

function findNearestInGrid(
  grid: Map<string, SpatialPoint[]>,
  x: number,
  y: number,
  cellSizeMeters: number,
  cellRadius: number
): { distanceMeters: number; point: SpatialPoint | null } {
  const cx = Math.floor(x / cellSizeMeters);
  const cy = Math.floor(y / cellSizeMeters);
  let bestDistSq = Infinity;
  let bestPoint: SpatialPoint | null = null;

  for (let dx = -cellRadius; dx <= cellRadius; dx++) {
    for (let dy = -cellRadius; dy <= cellRadius; dy++) {
      const bucket = grid.get(`${cx + dx},${cy + dy}`);
      if (!bucket) continue;
      for (const pt of bucket) {
        const ddx = pt.x - x;
        const ddy = pt.y - y;
        const distSq = ddx * ddx + ddy * ddy;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestPoint = pt;
        }
      }
    }
  }

  return {
    distanceMeters: bestPoint ? Math.sqrt(bestDistSq) : Infinity,
    point: bestPoint,
  };
}

function computePrincipalAxisDeg(points: LatLng[], refLat: number, refLon: number): number {
  if (points.length < 2) return 0;
  const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos(degToRad(refLat));
  let meanX = 0;
  let meanY = 0;
  const coordsXY = points.map((p) => {
    const x = (p.longitude - refLon) * metersPerDegLon;
    const y = (p.latitude - refLat) * METERS_PER_DEG_LAT;
    meanX += x;
    meanY += y;
    return { x, y };
  });
  meanX /= points.length;
  meanY /= points.length;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of coordsXY) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  if (sxx + syy < 1) {
    return calculateBearing(points[0], points[points.length - 1]);
  }

  // Principal eigenvector angle in (East=x, North=y) plane -> compass bearing (0=N, 90=E)
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const vx = Math.cos(theta);
  const vy = Math.sin(theta);
  return (radToDeg(Math.atan2(vx, vy)) + 360) % 360;
}

function evaluateRiversideCorridor(
  elements: OverpassElement[],
  start: LatLng,
  requestedKm: number,
  queryRadiusMeters: number,
  activity: OverpassActivity = 'foot'
): { corridor: RiversideCorridor | null; graph: RoadGraph | null } {
  if (!Array.isArray(elements) || elements.length === 0) {
    return { corridor: null, graph: null };
  }

  const rawNodesById = new Map<number, LatLng>();
  for (const elem of elements) {
    if (
      elem.type === 'node' &&
      elem.id &&
      elem.lat !== undefined &&
      elem.lon !== undefined
    ) {
      rawNodesById.set(elem.id, { latitude: elem.lat, longitude: elem.lon });
    }
  }

  const waterPoints: LatLng[] = [];
  const embankmentPoints: LatLng[] = [];
  const parkPoints: LatLng[] = [];

  for (const elem of elements) {
    if (elem.type !== 'way' || !elem.tags) continue;
    const tags = elem.tags;

    const isCoreWaterFeature =
      (tags.waterway && WATER_WAYS.has(tags.waterway)) ||
      tags.man_made === 'quay' ||
      (tags.natural === 'water' &&
        Boolean(tags.water && NATURAL_WATER_TYPES.has(tags.water)));
    const isEmbankmentFeature = !isCoreWaterFeature && tags.man_made === 'embankment';

    if (isCoreWaterFeature || isEmbankmentFeature) {
      const targetList = isCoreWaterFeature ? waterPoints : embankmentPoints;
      if (Array.isArray(elem.nodes) && elem.nodes.length > 0) {
        let prevCoord: LatLng | null = null;
        for (const nId of elem.nodes) {
          const coord = rawNodesById.get(nId);
          if (!coord) continue;
          if (prevCoord) {
            const segMeters = getDistanceKm(prevCoord, coord) * 1000;
            if (segMeters > 80) {
              const steps = Math.min(25, Math.ceil(segMeters / 60));
              for (let s = 1; s < steps; s++) {
                const t = s / steps;
                targetList.push({
                  latitude: prevCoord.latitude + (coord.latitude - prevCoord.latitude) * t,
                  longitude: prevCoord.longitude + (coord.longitude - prevCoord.longitude) * t,
                });
              }
            }
          }
          targetList.push(coord);
          prevCoord = coord;
        }
      } else if (elem.center) {
        targetList.push({ latitude: elem.center.lat, longitude: elem.center.lon });
      }
      continue;
    }

    const isParkFeature =
      (tags.leisure && PARK_LEISURE_TYPES.has(tags.leisure)) ||
      (tags.landuse && PARK_LANDUSE_TYPES.has(tags.landuse));

    if (isParkFeature) {
      if (elem.center) {
        parkPoints.push({ latitude: elem.center.lat, longitude: elem.center.lon });
      } else if (Array.isArray(elem.nodes) && elem.nodes.length > 0) {
        let sumLat = 0;
        let sumLon = 0;
        let count = 0;
        for (const nId of elem.nodes) {
          const coord = rawNodesById.get(nId);
          if (coord) {
            sumLat += coord.latitude;
            sumLon += coord.longitude;
            count++;
          }
        }
        if (count > 0) {
          parkPoints.push({ latitude: sumLat / count, longitude: sumLon / count });
        }
      }
    }
  }

  if (waterPoints.length === 0) {
    return { corridor: null, graph: null };
  }

  const graph = buildRoadGraph(elements, [start], queryRadiusMeters, activity);
  const CELL_SIZE_M = 180;
  const coreWaterGrid = buildSpatialGrid(
    waterPoints,
    start.latitude,
    start.longitude,
    CELL_SIZE_M
  );
  const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos(degToRad(start.latitude));
  if (embankmentPoints.length > 0) {
    for (const emb of embankmentPoints) {
      const ex = (emb.longitude - start.longitude) * metersPerDegLon;
      const ey = (emb.latitude - start.latitude) * METERS_PER_DEG_LAT;
      const nearCore = findNearestInGrid(coreWaterGrid, ex, ey, CELL_SIZE_M, 2);
      if (nearCore.distanceMeters <= 300) {
        waterPoints.push(emb);
      }
    }
  }
  const waterGrid = buildSpatialGrid(
    waterPoints,
    start.latitude,
    start.longitude,
    CELL_SIZE_M
  );
  const parkGrid = buildSpatialGrid(
    parkPoints,
    start.latitude,
    start.longitude,
    CELL_SIZE_M
  );

  interface ScoredNode {
    nodeId: number;
    nodeEntry: NodeInfo;
    score: number;
    distToWaterMeters: number;
    distToParkMeters: number;
    nearestWaterCoord: LatLng;
    x: number;
    y: number;
  }

  const waterfrontScored = new Map<number, ScoredNode>();
  const allUnprunedNonBridge: {
    nodeId: number;
    coord: LatLng;
    distToWaterMeters: number;
    distToParkMeters: number;
    hasGreenWay: boolean;
    x: number;
    y: number;
  }[] = [];

  for (const [nodeId, nodeEntry] of graph.nodesMap.entries()) {
    if (graph.prunedDeadEnds.has(nodeId) || !nodeEntry.hasNonBridgeWay) {
      continue;
    }
    const degree = graph.nonBridgeAdjacency.get(nodeId)?.size ?? 0;
    if (degree < 2) {
      continue;
    }

    const x = (nodeEntry.longitude - start.longitude) * metersPerDegLon;
    const y = (nodeEntry.latitude - start.latitude) * METERS_PER_DEG_LAT;
    const waterHit = findNearestInGrid(waterGrid, x, y, CELL_SIZE_M, 3);
    const parkHit =
      parkPoints.length > 0
        ? findNearestInGrid(parkGrid, x, y, CELL_SIZE_M, 2)
        : { distanceMeters: Infinity, point: null };

    const coord: LatLng = {
      latitude: nodeEntry.latitude,
      longitude: nodeEntry.longitude,
    };

    allUnprunedNonBridge.push({
      nodeId,
      coord,
      distToWaterMeters: waterHit.distanceMeters,
      distToParkMeters: parkHit.distanceMeters,
      hasGreenWay: nodeEntry.hasGreenWay,
      x,
      y,
    });

    const maxWaterDistMeters =
      nodeEntry.hasWaterfrontPath || nodeEntry.hasPavedSurface || nodeEntry.isLit
        ? 440
        : 350;
    if (waterHit.distanceMeters > maxWaterDistMeters || !waterHit.point) {
      continue;
    }

    let score =
      waterHit.distanceMeters <= 220 ? 3 : waterHit.distanceMeters <= 330 ? 2 : 1;
    if (nodeEntry.hasWaterfrontPath) score += 3;
    if (nodeEntry.hasPavedSurface) score += 2;
    if (nodeEntry.hasUnpavedSurface && !nodeEntry.hasPavedSurface) score -= 3;
    if (nodeEntry.isLit) score += 2;
    if (degree >= 3) score += 2;
    if (parkHit.distanceMeters <= 250) score += 2;

    if (score > 0) {
      waterfrontScored.set(nodeId, {
        nodeId,
        nodeEntry,
        score,
        distToWaterMeters: waterHit.distanceMeters,
        distToParkMeters: parkHit.distanceMeters,
        nearestWaterCoord: waterHit.point.coord,
        x,
        y,
      });
    }
  }

  if (waterfrontScored.size < 4) {
    return { corridor: null, graph };
  }

  // Cluster connected waterfront nodes strictly along non-bridge edges
  const visited = new Set<number>();
  interface Cluster {
    nodes: ScoredNode[];
    totalScore: number;
    minStartDistKm: number;
    bankUx: number;
    bankUy: number;
  }

  const rawClusters: Cluster[] = [];

  for (const startId of waterfrontScored.keys()) {
    if (visited.has(startId)) continue;
    visited.add(startId);

    const queue = [startId];
    let head = 0;
    const clusterNodes: ScoredNode[] = [];
    let totalScore = 0;
    let minStartDistKm = Infinity;

    while (head < queue.length) {
      const currId = queue[head++];
      const scored = waterfrontScored.get(currId);
      if (!scored) continue;

      clusterNodes.push(scored);
      totalScore += scored.score;

      const dStart = getDistanceKm(start, {
        latitude: scored.nodeEntry.latitude,
        longitude: scored.nodeEntry.longitude,
      });
      if (dStart < minStartDistKm) {
        minStartDistKm = dStart;
      }

      const neighbors = graph.nonBridgeAdjacency.get(currId);
      if (!neighbors) continue;

      for (const nId of neighbors) {
        if (!visited.has(nId) && waterfrontScored.has(nId)) {
          visited.add(nId);
          queue.push(nId);
        }
      }
    }

    if (clusterNodes.length >= 2 && totalScore >= 6) {
      let sumX = 0;
      let sumY = 0;
      let sumWx = 0;
      let sumWy = 0;
      for (const n of clusterNodes) {
        sumX += n.x;
        sumY += n.y;
        sumWx += (n.nearestWaterCoord.longitude - start.longitude) * metersPerDegLon;
        sumWy += (n.nearestWaterCoord.latitude - start.latitude) * METERS_PER_DEG_LAT;
      }
      const len = Math.max(1, clusterNodes.length);
      const bx = sumX / len - sumWx / len;
      const by = sumY / len - sumWy / len;
      const bNorm = Math.hypot(bx, by) || 1;
      rawClusters.push({
        nodes: clusterNodes,
        totalScore,
        minStartDistKm,
        bankUx: bx / bNorm,
        bankUy: by / bNorm,
      });
    }
  }

  // Merge adjacent same-bank segments (e.g. separated by bridge/viaduct gaps) BEFORE final
  // cluster qualification so fragmented waterfront promenades stay continuous without ever
  // bridging across the water channel to the opposite bank.
  const mergedClusters: Cluster[] = [];
  const consumed = new Set<number>();

  for (let i = 0; i < rawClusters.length; i++) {
    if (consumed.has(i)) continue;
    consumed.add(i);

    const group: Cluster = {
      nodes: [...rawClusters[i].nodes],
      totalScore: rawClusters[i].totalScore,
      minStartDistKm: rawClusters[i].minStartDistKm,
      bankUx: rawClusters[i].bankUx,
      bankUy: rawClusters[i].bankUy,
    };

    let mergedAny = true;
    while (mergedAny) {
      mergedAny = false;
      for (let j = 0; j < rawClusters.length; j++) {
        if (consumed.has(j)) continue;
        const other = rawClusters[j];
        const bankDot = group.bankUx * other.bankUx + group.bankUy * other.bankUy;
        if (bankDot <= 0.35) continue;

        let closestSq = Infinity;
        let pairA: ScoredNode | null = null;
        let pairB: ScoredNode | null = null;
        for (const aNode of group.nodes) {
          for (const bNode of other.nodes) {
            const dx = aNode.x - bNode.x;
            const dy = aNode.y - bNode.y;
            const dSq = dx * dx + dy * dy;
            if (dSq < closestSq) {
              closestSq = dSq;
              pairA = aNode;
              pairB = bNode;
            }
          }
        }

        if (!pairA || !pairB || closestSq > 650 * 650) continue;

        let crossesWater = false;
        const minEndpointWaterDist = Math.min(
          pairA.distToWaterMeters,
          pairB.distToWaterMeters
        );
        for (const t of [0.25, 0.5, 0.75]) {
          const mx = pairA.x + (pairB.x - pairA.x) * t;
          const my = pairA.y + (pairB.y - pairA.y) * t;
          const midWater = findNearestInGrid(coreWaterGrid, mx, my, CELL_SIZE_M, 2);
          if (
            midWater.distanceMeters < 45 &&
            midWater.distanceMeters < minEndpointWaterDist * 0.45
          ) {
            crossesWater = true;
            break;
          }
        }
        if (crossesWater) continue;

        group.nodes.push(...other.nodes);
        group.totalScore += other.totalScore;
        group.minStartDistKm = Math.min(group.minStartDistKm, other.minStartDistKm);
        consumed.add(j);
        mergedAny = true;
      }
    }

    if (group.nodes.length >= 4 && group.totalScore >= 12) {
      let minWaterLat = Infinity;
      let maxWaterLat = -Infinity;
      let minWaterLon = Infinity;
      let maxWaterLon = -Infinity;
      for (const n of group.nodes) {
        const w = n.nearestWaterCoord;
        if (w.latitude < minWaterLat) minWaterLat = w.latitude;
        if (w.latitude > maxWaterLat) maxWaterLat = w.latitude;
        if (w.longitude < minWaterLon) minWaterLon = w.longitude;
        if (w.longitude > maxWaterLon) maxWaterLon = w.longitude;
      }
      const waterSpanMeters =
        getDistanceKm(
          { latitude: minWaterLat, longitude: minWaterLon },
          { latitude: maxWaterLat, longitude: maxWaterLon }
        ) * 1000;

      if (waterSpanMeters >= MIN_RIVER_WATER_SPAN_METERS) {
        mergedClusters.push(group);
      }
    }
  }

  if (mergedClusters.length === 0) {
    return { corridor: null, graph };
  }

  const maxReachableDistKm = Math.max(requestedKm, 1.5) / 2.35;
  mergedClusters.sort((a, b) => {
    const aReachable = a.minStartDistKm <= maxReachableDistKm;
    const bReachable = b.minStartDistKm <= maxReachableDistKm;
    if (aReachable !== bReachable) {
      return aReachable ? -1 : 1;
    }
    const distDiff = a.minStartDistKm - b.minStartDistKm;
    const scoreDiff = b.totalScore - a.totalScore;
    if (Math.abs(distDiff) > 0.7) {
      const aUtil = a.totalScore - a.minStartDistKm * 18;
      const bUtil = b.totalScore - b.minStartDistKm * 18;
      if (Math.abs(bUtil - aUtil) > 4) return bUtil - aUtil;
    }
    if (Math.abs(scoreDiff) > 4) return scoreDiff;
    return distDiff;
  });

  const winner = mergedClusters[0];

  // Pick anchor: developed waterfront node closest to start
  let anchorNode = winner.nodes[0];
  let bestAnchorUtility = -Infinity;
  for (const n of winner.nodes) {
    const dStartKm = getDistanceKm(start, {
      latitude: n.nodeEntry.latitude,
      longitude: n.nodeEntry.longitude,
    });
    const utility = n.score * 0.2 - dStartKm * 6;
    if (utility > bestAnchorUtility) {
      bestAnchorUtility = utility;
      anchorNode = n;
    }
  }

  const anchor: LatLng = {
    latitude: anchorNode.nodeEntry.latitude,
    longitude: anchorNode.nodeEntry.longitude,
  };

  // Water center adjacent to the winning cluster
  let sumWaterLat = 0;
  let sumWaterLon = 0;
  for (const n of winner.nodes) {
    sumWaterLat += n.nearestWaterCoord.latitude;
    sumWaterLon += n.nearestWaterCoord.longitude;
  }
  const waterCenter: LatLng = {
    latitude: sumWaterLat / winner.nodes.length,
    longitude: sumWaterLon / winner.nodes.length,
  };

  const clusterCoords = winner.nodes.map((n) => ({
    latitude: n.nodeEntry.latitude,
    longitude: n.nodeEntry.longitude,
  }));
  const promenadeAxisDeg = computePrincipalAxisDeg(
    clusterCoords,
    start.latitude,
    start.longitude
  );

  // Order spinePoints along promenadeAxisDeg and sample every ~200m (up to 16 points)
  const axisRad = degToRad(promenadeAxisDeg);
  const axisUx = Math.sin(axisRad);
  const axisUy = Math.cos(axisRad);

  const sortedAlongAxis = [...winner.nodes].sort((a, b) => {
    const projA = a.x * axisUx + a.y * axisUy;
    const projB = b.x * axisUx + b.y * axisUy;
    return projA - projB;
  });

  const spinePoints: LatLng[] = [];
  for (const n of sortedAlongAxis) {
    const coord: LatLng = {
      latitude: n.nodeEntry.latitude,
      longitude: n.nodeEntry.longitude,
    };
    const prev = spinePoints[spinePoints.length - 1];
    if (!prev || getDistanceKm(prev, coord) * 1000 >= 180) {
      spinePoints.push(coord);
    }
  }
  const lastClusterPt = sortedAlongAxis[sortedAlongAxis.length - 1];
  const lastSpineCoord: LatLng = {
    latitude: lastClusterPt.nodeEntry.latitude,
    longitude: lastClusterPt.nodeEntry.longitude,
  };
  if (
    spinePoints.length > 0 &&
    getDistanceKm(spinePoints[spinePoints.length - 1], lastSpineCoord) * 1000 >= 80
  ) {
    spinePoints.push(lastSpineCoord);
  }

  // Cap spinePoints evenly to <= 16 points
  const finalSpinePoints =
    spinePoints.length <= 16
      ? spinePoints
      : Array.from({ length: 16 }, (_, i) => {
          const idx = Math.round((i / 15) * (spinePoints.length - 1));
          return spinePoints[idx];
        });

  // Same-bank vector from waterCenter to anchor
  const waterCenterX = (waterCenter.longitude - start.longitude) * metersPerDegLon;
  const waterCenterY = (waterCenter.latitude - start.latitude) * METERS_PER_DEG_LAT;
  const anchorX = (anchor.longitude - start.longitude) * metersPerDegLon;
  const anchorY = (anchor.latitude - start.latitude) * METERS_PER_DEG_LAT;
  const bankDirX = anchorX - waterCenterX;
  const bankDirY = anchorY - waterCenterY;

  // Select inland park/green return points on the SAME bank side
  const maxInlandDistM = Math.max(1600, Math.min(3500, requestedKm * 350));
  const inlandCandidates = allUnprunedNonBridge
    .filter((cand) => {
      const distFromAnchorM = getDistanceKm(anchor, cand.coord) * 1000;
      if (distFromAnchorM < 350 || distFromAnchorM > maxInlandDistM) {
        return false;
      }
      if (cand.distToWaterMeters < 180) {
        return false;
      }
      const dot =
        (cand.x - waterCenterX) * bankDirX + (cand.y - waterCenterY) * bankDirY;
      return dot > 0;
    })
    .sort((a, b) => {
      const aPark = a.distToParkMeters <= 250 || a.hasGreenWay ? 1 : 0;
      const bPark = b.distToParkMeters <= 250 || b.hasGreenWay ? 1 : 0;
      if (aPark !== bPark) return bPark - aPark;
      return a.distToParkMeters - b.distToParkMeters;
    });

  const inlandReturnPoints: LatLng[] = [];
  for (const cand of inlandCandidates) {
    const tooClose = inlandReturnPoints.some(
      (existing) => getDistanceKm(existing, cand.coord) * 1000 < 250
    );
    if (!tooClose) {
      inlandReturnPoints.push(cand.coord);
      if (inlandReturnPoints.length >= 10) break;
    }
  }

  return {
    corridor: {
      anchor,
      promenadeAxisDeg,
      spinePoints: finalSpinePoints,
      inlandReturnPoints,
      waterCenter,
      score: winner.totalScore,
    },
    graph,
  };
}

/**
 * Pure scoring & clustering algorithm that isolates the most developed waterfront bank
 * (e.g. paved/lit promenades + adjacent parks) from sparse opposite banks and bridges.
 */
export function scoreAndSelectRiversideCorridor(
  elements: OverpassElement[],
  start: LatLng,
  requestedKm: number,
  queryRadiusMeters: number,
  activity: OverpassActivity = 'foot'
): RiversideCorridor | null {
  return evaluateRiversideCorridor(
    elements,
    start,
    requestedKm,
    queryRadiusMeters,
    activity
  ).corridor;
}

/**
 * Queries Overpass once for walkable/cyclable ways, rivers/quays, and nearby parks
 * around `start` and extracts the best developed `RiversideCorridor` (45s cached).
 * Also populates `cachedAreaGraph` when `radius <= SINGLE_AREA_MAX_RADIUS_METERS` so
 * Scenario C fallbacks reuse the graph without a duplicate Overpass call.
 */
export async function discoverRiversideCorridor(
  start: LatLng,
  requestedKm: number,
  activity: OverpassActivity = 'foot',
  signal?: AbortSignal
): Promise<RiversideCorridor | null> {
  if (
    signal?.aborted ||
    !isValidLatLng(start) ||
    !Number.isFinite(requestedKm) ||
    requestedKm <= 0
  ) {
    return null;
  }

  const radius = Math.round(clamp(Math.max(2400, requestedKm * 500 + 1000), 2400, 4800));
  const roundedLat = Math.round(start.latitude * 200) / 200;
  const roundedLon = Math.round(start.longitude * 200) / 200;
  const cacheKey = `${activity}:${roundedLat}:${roundedLon}:${radius}`;

  if (
    cachedRiversideCorridor &&
    cachedRiversideCorridor.key === cacheKey &&
    Date.now() < cachedRiversideCorridor.expiresAt &&
    getDistanceKm(cachedRiversideCorridor.center, start) * 1000 <= 350
  ) {
    return cachedRiversideCorridor.corridor;
  }

  const riverFocusedWayClauses = buildWayFilterClausesWithLocation(
    activity,
    `(around.water:1100)(around:${radius},${start.latitude},${start.longitude})`
  );
  const query = `
    [out:json][timeout:10];
    (
      way["waterway"~"river|canal|riverbank"](around:${radius},${start.latitude},${start.longitude});
      way["man_made"~"quay|embankment"](around:${radius},${start.latitude},${start.longitude});
      way["natural"="water"]["water"~"river|canal"](around:${radius},${start.latitude},${start.longitude});
    )->.water;
    (
      .water;
      ${riverFocusedWayClauses}
    );
    out body;
    >;
    out skel qt;
    (
      way["leisure"~"park|garden|nature_reserve|recreation_ground"](around:${radius},${start.latitude},${start.longitude});
      way["landuse"~"forest|meadow"](around:${radius},${start.latitude},${start.longitude});
    );
    out center;
  `;

  const data = await fetchOverpassJson(query, RIVERSIDE_TIMEOUT_MS, signal);
  if (!data?.elements) {
    return null;
  }

  const { corridor } = evaluateRiversideCorridor(
    data.elements,
    start,
    requestedKm,
    radius,
    activity
  );

  cachedRiversideCorridor = {
    key: cacheKey,
    center: start,
    expiresAt: Date.now() + RIVERSIDE_CACHE_TTL_MS,
    corridor,
  };

  return corridor;
}
