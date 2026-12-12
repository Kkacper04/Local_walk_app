import { LatLng, getDistanceKm } from '../utils/geo';

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const OVERPASS_TIMEOUT_MS = 7000;
const TRANSIENT_COOLDOWN_MS = 20000;
const GRAPH_CACHE_TTL_MS = 30000;
const SINGLE_AREA_MAX_RADIUS_METERS = 2200;
const MAX_CANDIDATE_BFS = 120;
const MAX_BFS_VISITED = 400;

const HIGHWAY_REGEX =
  'residential|living_street|tertiary|secondary|cycleway|footway|path|track|pedestrian';
const FOOT_GREEN_HIGHWAYS = new Set(['footway', 'path', 'track', 'pedestrian']);
const BICYCLE_GREEN_HIGHWAYS = new Set(['cycleway', 'path', 'track']);
const PEDESTRIAN_ONLY_HIGHWAYS = new Set(['footway', 'pedestrian']);
const BICYCLE_ALLOWED_VALUES = new Set(['yes', 'designated', 'permissive']);

let overpassCooldownUntil = 0;

export type OverpassActivity = 'foot' | 'bicycle';

interface OverpassElement {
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
    leisure?: string;
    landuse?: string;
  };
}

interface NodeInfo {
  latitude: number;
  longitude: number;
  ways: Set<number>;
  isTerminalOf: Set<number>;
  hasGreenWay: boolean;
  distToNearestCenterMeters: number;
}

interface WayInfo {
  id: number;
  isClosed: boolean;
  type: 'green' | 'street';
  nodes: number[];
}

interface RoadGraph {
  nodesMap: Map<number, NodeInfo>;
  adjacency: Map<number, Set<number>>;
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

let cachedAreaGraph: CachedAreaGraph | null = null;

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
}

function isTransientOverpassStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

/**
 * Executes an Overpass POST query with a client-side AbortController timeout
 * and short cooldown on HTTP 429, 502/503/504, or timeouts so retries fail fast.
 */
async function fetchOverpassJson(
  query: string,
  timeoutMs: number = OVERPASS_TIMEOUT_MS
): Promise<{ elements?: OverpassElement[] } | null> {
  if (Date.now() < overpassCooldownUntil) {
    return null;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(OVERPASS_URL, {
      method: 'POST',
      signal: controller.signal,
      body: `data=${encodeURIComponent(query)}`,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'WalkLoopApp/1.0',
      },
    });

    if (isTransientOverpassStatus(response.status)) {
      overpassCooldownUntil = Date.now() + TRANSIENT_COOLDOWN_MS;
      console.warn(
        `Overpass API transient error (HTTP ${response.status}); cooling down for ${TRANSIENT_COOLDOWN_MS / 1000}s.`
      );
      return null;
    }

    if (response.status >= 500) {
      console.warn(`Overpass API server error (HTTP ${response.status}).`);
      return null;
    }

    if (!response.ok) {
      console.warn(`Overpass API HTTP ${response.status}: ${response.statusText}`);
      return null;
    }

    return await response.json();
  } catch (error: any) {
    if (error?.name === 'AbortError') {
      overpassCooldownUntil = Date.now() + TRANSIENT_COOLDOWN_MS;
      console.warn(
        `Overpass API request timed out after ${timeoutMs}ms; cooling down for ${TRANSIENT_COOLDOWN_MS / 1000}s.`
      );
    } else {
      console.warn('Overpass API fetch failed:', error);
    }
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function findNearestGreenArea(
  point: LatLng,
  searchRadiusMeters: number
): Promise<LatLng | null> {
  const query = `
    [out:json][timeout:6];
    (
      nwr["leisure"="park"](around:${searchRadiusMeters},${point.latitude},${point.longitude});
      nwr["leisure"="garden"](around:${searchRadiusMeters},${point.latitude},${point.longitude});
      nwr["leisure"="nature_reserve"](around:${searchRadiusMeters},${point.latitude},${point.longitude});
      nwr["leisure"="recreation_ground"](around:${searchRadiusMeters},${point.latitude},${point.longitude});
      nwr["landuse"="forest"](around:${searchRadiusMeters},${point.latitude},${point.longitude});
      nwr["landuse"="meadow"](around:${searchRadiusMeters},${point.latitude},${point.longitude});
      nwr["landuse"="grass"](around:${searchRadiusMeters},${point.latitude},${point.longitude});
      nwr["landuse"="village_green"](around:${searchRadiusMeters},${point.latitude},${point.longitude});
      nwr["natural"="wood"](around:${searchRadiusMeters},${point.latitude},${point.longitude});
      nwr["natural"="scrub"](around:${searchRadiusMeters},${point.latitude},${point.longitude});
      nwr["boundary"="protected_area"](around:${searchRadiusMeters},${point.latitude},${point.longitude});
    );
    out center 5;
  `;

  const data = await fetchOverpassJson(query);
  if (!data?.elements || data.elements.length === 0) {
    return null;
  }

  let closestPoint: LatLng | null = null;
  let minDistanceKm = Infinity;

  for (const elem of data.elements) {
    const lat = elem.lat ?? elem.center?.lat;
    const lon = elem.lon ?? elem.center?.lon;

    if (lat !== undefined && lon !== undefined) {
      const candidate: LatLng = { latitude: lat, longitude: lon };
      const distKm = getDistanceKm(point, candidate);

      if (distKm < minDistanceKm) {
        minDistanceKm = distKm;
        closestPoint = candidate;
      }
    }
  }

  return closestPoint;
}

function isWayAllowedForActivity(
  highwayTag: string,
  bicycleTag: string | undefined,
  activity: OverpassActivity
): boolean {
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
 * while preserving boundary exit nodes.
 */
function buildRoadGraph(
  elements: OverpassElement[],
  queryCenters: LatLng[],
  queryRadiusMeters: number,
  activity: OverpassActivity = 'foot'
): RoadGraph {
  const nodesMap = new Map<number, NodeInfo>();
  const waysMap = new Map<number, WayInfo>();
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
        ways: new Set<number>(),
        isTerminalOf: new Set<number>(),
        hasGreenWay: false,
        distToNearestCenterMeters: minCenterDistMeters,
      });
    }
  }

  for (const elem of elements) {
    if (elem.type === 'way' && elem.id && elem.nodes && elem.nodes.length > 0) {
      const highwayTag = elem.tags?.highway || '';
      if (!isWayAllowedForActivity(highwayTag, elem.tags?.bicycle, activity)) {
        continue;
      }

      const wayId = elem.id;
      const nodes = elem.nodes;
      const isClosed = nodes[0] === nodes[nodes.length - 1];
      const isGreen = greenSet.has(highwayTag);
      const type = isGreen ? 'green' : 'street';

      waysMap.set(wayId, {
        id: wayId,
        isClosed,
        type,
        nodes,
      });

      for (let i = 0; i < nodes.length; i++) {
        const nodeId = nodes[i];
        const nodeEntry = nodesMap.get(nodeId);
        if (nodeEntry) {
          nodeEntry.ways.add(wayId);
          if (isGreen) {
            nodeEntry.hasGreenWay = true;
          }
          if (i === 0 || i === nodes.length - 1) {
            nodeEntry.isTerminalOf.add(wayId);
          }
        }
      }
    }
  }

  const adjacency = new Map<number, Set<number>>();
  nodesMap.forEach((_, id) => {
    adjacency.set(id, new Set<number>());
  });

  waysMap.forEach((way) => {
    const nodes = way.nodes;
    for (let i = 0; i < nodes.length - 1; i++) {
      const n1 = nodes[i];
      const n2 = nodes[i + 1];
      if (n1 !== n2 && nodesMap.has(n1) && nodesMap.has(n2)) {
        adjacency.get(n1)!.add(n2);
        adjacency.get(n2)!.add(n1);
      }
    }
  });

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
    }
    neighbors.clear();
  }

  return {
    nodesMap,
    adjacency,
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

function buildWayFilterClause(activity: OverpassActivity): string {
  if (activity === 'bicycle') {
    return 'way["highway"~"residential|living_street|tertiary|secondary|cycleway|path|track"]["bicycle"!="no"]';
  }
  return `way["highway"~"${HIGHWAY_REGEX}"]`;
}

async function fetchSingleCenterGraph(
  center: LatLng,
  downloadRadius: number,
  activity: OverpassActivity = 'foot'
): Promise<RoadGraph | null> {
  const wayClause = buildWayFilterClause(activity);
  const query = `
    [out:json][timeout:6];
    ${wayClause}(around:${Math.round(downloadRadius)},${center.latitude},${center.longitude});
    out body;
    >;
    out skel qt;
  `;

  const data = await fetchOverpassJson(query);
  if (!data?.elements || data.elements.length === 0) {
    return null;
  }

  return buildRoadGraph(data.elements, [center], downloadRadius, activity);
}

async function snapToNetwork(
  point: LatLng,
  radiusMeters: number,
  filterGreenOnly: boolean
): Promise<LatLng | null> {
  const downloadRadius = Math.max(radiusMeters + 450, 750);
  const graph = await fetchSingleCenterGraph(point, downloadRadius, 'foot');
  if (!graph) {
    return null;
  }
  return findBestCandidateInGraph(graph, point, radiusMeters, filterGreenOnly);
}

export async function snapToNearestIntersection(
  point: LatLng,
  radiusMeters: number = 250
): Promise<LatLng | null> {
  return snapToNetwork(point, radiusMeters, false);
}

export async function snapToGreenPath(
  point: LatLng,
  radiusMeters: number = 300
): Promise<LatLng | null> {
  return snapToNetwork(point, radiusMeters, true);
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
  if (waypoints.length === 0) return [];

  const activity: OverpassActivity = options.activity ?? 'foot';
  const preferGreen = options.preferGreen ?? false;
  const radiusMeters = options.radiusMeters ?? (preferGreen ? 300 : 250);
  const fallbackRadiusMeters = options.fallbackRadiusMeters ?? radiusMeters;
  const maxSnapRadius = Math.max(radiusMeters, fallbackRadiusMeters);
  const patchDownloadRadius = Math.max(maxSnapRadius + 450, 750);

  // Check if a recently fetched area graph already covers every waypoint + download pad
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
      graph = await fetchSingleCenterGraph(queryCenter, boundingRadiusMeters, activity);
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
      const wayClause = buildWayFilterClause(activity);
      const aroundClauses = waypoints
        .map(
          (wp) =>
            `${wayClause}(around:${Math.round(patchDownloadRadius)},${wp.latitude},${wp.longitude});`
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
      const data = await fetchOverpassJson(query);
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
