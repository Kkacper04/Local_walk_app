

import { LatLng } from '../utils/geo';

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: {
    lat: number;
    lon: number;
  };
  tags?: {
    name?: string;
    leisure?: string;
    landuse?: string;
  };
}

/**
 * Calculates the simple straight-line distance between two points in kilometers.
 * Used to find the closest park from a list of candidates.
 */
function getDistance(p1: LatLng, p2: LatLng): number {
  const dLat = p1.latitude - p2.latitude;
  const dLon = p1.longitude - p2.longitude;
  return Math.sqrt(dLat * dLat + dLon * dLon) * 111;
}


export async function findNearestGreenArea(
  point: LatLng,
  searchRadiusMeters: number
): Promise<LatLng | null> {
  const query = `
    [out:json][timeout:5];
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

  try {
    const response = await fetch(OVERPASS_URL, {
      method: 'POST',
      body: `data=${encodeURIComponent(query)}`,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'WalkLoopApp/1.0 (kacper@example.com)',
      },
    });

    if (!response.ok) {
      return null;
    }

    const data = await response.json();

    if (!data.elements || data.elements.length === 0) {
      return null;
    }

    let closestPoint: LatLng | null = null;
    let minDistance = Infinity;

    for (const elem of data.elements as OverpassElement[]) {
      const lat = elem.lat ?? elem.center?.lat;
      const lon = elem.lon ?? elem.center?.lon;

      if (lat !== undefined && lon !== undefined) {
        const candidate: LatLng = { latitude: lat, longitude: lon };
        const dist = getDistance(point, candidate);

        if (dist < minDistance) {
          minDistance = dist;
          closestPoint = candidate;
        }
      }
    }

    return closestPoint;
  } catch (error) {
    console.warn('Overpass API green area fetch failed:', error);
    return null;
  }
}

async function snapToNetwork(
  point: LatLng,
  radiusMeters: number,
  filterGreenOnly: boolean
): Promise<LatLng | null> {
  const downloadRadius = Math.max(radiusMeters + 450, 750);

  const query = `
    [out:json][timeout:5];
    way["highway"~"residential|living_street|tertiary|secondary|footway|path|track|pedestrian"](around:${downloadRadius},${point.latitude},${point.longitude});
    out body;
    >;
    out skel qt;
  `;

  try {
    const response = await fetch(OVERPASS_URL, {
      method: 'POST',
      body: `data=${encodeURIComponent(query)}`,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'WalkLoopApp/1.0 (kacper@example.com)',
      },
    });

    if (!response.ok) {
      console.log(`Overpass response not ok: ${response.status} ${response.statusText}`);
      return null;
    }

    const data = await response.json();
    if (!data.elements || data.elements.length === 0) {
      console.log(`Overpass data empty or no elements.`);
      return null;
    }

    interface NodeInfo {
      latitude: number;
      longitude: number;
      ways: Set<number>;
      isTerminalOf: Set<number>;
    }

    interface WayInfo {
      id: number;
      isClosed: boolean;
      type: 'green' | 'street';
      nodes: number[];
    }

    const nodesMap = new Map<number, NodeInfo>();
    const waysMap = new Map<number, WayInfo>();

    for (const elem of data.elements) {
      if (elem.type === 'node' && elem.id && elem.lat !== undefined && elem.lon !== undefined) {
        nodesMap.set(elem.id, {
          latitude: elem.lat,
          longitude: elem.lon,
          ways: new Set<number>(),
          isTerminalOf: new Set<number>(),
        });
      }
    }

    for (const elem of data.elements) {
      if (elem.type === 'way' && elem.id && elem.nodes && elem.nodes.length > 0) {
        const wayId = elem.id;
        const nodes = elem.nodes;
        const isClosed = nodes[0] === nodes[nodes.length - 1];

        const highwayTag = elem.tags?.highway || '';
        const isGreen = ['footway', 'path', 'track', 'pedestrian'].includes(highwayTag);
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
        if (nodesMap.has(n1) && nodesMap.has(n2)) {
          adjacency.get(n1)!.add(n2);
          adjacency.get(n2)!.add(n1);
        }
      }
    });

    const queue: number[] = [];
    const prunedDeadEnds = new Set<number>();

    nodesMap.forEach((nodeEntry, id) => {
      if (nodeEntry.ways.size === 1) {
        const wayId = Array.from(nodeEntry.ways)[0];
        const way = waysMap.get(wayId);
        if (way && !way.isClosed && nodeEntry.isTerminalOf.has(wayId)) {
          const distMeters = getDistance(point, { latitude: nodeEntry.latitude, longitude: nodeEntry.longitude }) * 1000;
          if (distMeters < downloadRadius - 25) {
            queue.push(id);
            prunedDeadEnds.add(id);
          }
        }
      }
    });

    while (queue.length > 0) {
      const u = queue.shift()!;
      const neighbors = adjacency.get(u);
      if (neighbors) {
        for (const v of neighbors) {
          adjacency.get(v)?.delete(u);
          if (!prunedDeadEnds.has(v) && (adjacency.get(v)?.size || 0) <= 1) {
            queue.push(v);
            prunedDeadEnds.add(v);
          }
        }
      }
    }

    const countOpenExits = (candidateId: number, minDistanceMeters: number = 250): number => {
      const candidateNode = nodesMap.get(candidateId);
      if (!candidateNode) return 0;

      const neighbors = adjacency.get(candidateId);
      if (!neighbors || neighbors.size === 0) return 0;

      let openExitsCount = 0;

      for (const startNeighborId of neighbors) {
        const visited = new Set<number>([candidateId, startNeighborId]);
        const queue: number[] = [startNeighborId];
        let reachedMinDist = false;

        while (queue.length > 0) {
          const currId = queue.shift()!;
          const currNode = nodesMap.get(currId);
          if (!currNode) continue;

          const distFromQueryCenter = getDistance(point, { latitude: currNode.latitude, longitude: currNode.longitude }) * 1000;
          if (distFromQueryCenter >= downloadRadius - 50) {
            reachedMinDist = true;
            break;
          }

          const distMeters = getDistance(candidateNode, { latitude: currNode.latitude, longitude: currNode.longitude }) * 1000;
          if (distMeters >= minDistanceMeters) {
            reachedMinDist = true;
            break;
          }

          const currNeighbors = adjacency.get(currId);
          if (currNeighbors) {
            for (const neighborId of currNeighbors) {
              if (!visited.has(neighborId)) {
                visited.add(neighborId);
                queue.push(neighborId);
              }
            }
          }
        }

        if (reachedMinDist) {
          openExitsCount++;
        }
      }

      return openExitsCount;
    };

    interface Candidate {
      coords: LatLng;
      distance: number;
    }

    let group0: Candidate | null = null;
    let group1: Candidate | null = null;
    let group2: Candidate | null = null;
    let group3: Candidate | null = null;
    let group4: Candidate | null = null;
    let group5: Candidate | null = null;

    for (const [nodeId, nodeEntry] of nodesMap.entries()) {
      if (filterGreenOnly) {
        let belongsToGreenWay = false;
        nodeEntry.ways.forEach((wId) => {
          if (waysMap.get(wId)?.type === 'green') {
            belongsToGreenWay = true;
          }
        });
        if (!belongsToGreenWay) {
          continue;
        }
      }

      const coords: LatLng = {
        latitude: nodeEntry.latitude,
        longitude: nodeEntry.longitude,
      };
      const distance = getDistance(point, coords);
      const distanceMeters = distance * 1000;

      if (distanceMeters > radiusMeters) {
        continue;
      }

      const openExitsCount = countOpenExits(nodeId, 250);
      const isDeadEnd = prunedDeadEnds.has(nodeId);
      const isIntersection = openExitsCount >= 3 || nodeEntry.ways.size >= 2;

      if (isIntersection && !isDeadEnd) {
        if (!group0 || distance < group0.distance) {
          group0 = { coords, distance };
        }
      } else if (openExitsCount >= 2 && !isDeadEnd) {
        if (!group1 || distance < group1.distance) {
          group1 = { coords, distance };
        }
      } else if (openExitsCount >= 2) {
        if (!group2 || distance < group2.distance) {
          group2 = { coords, distance };
        }
      } else if (openExitsCount === 1 && !isDeadEnd) {
        if (!group3 || distance < group3.distance) {
          group3 = { coords, distance };
        }
      } else if (openExitsCount === 1) {
        if (!group4 || distance < group4.distance) {
          group4 = { coords, distance };
        }
      } else {
        if (!group5 || distance < group5.distance) {
          group5 = { coords, distance };
        }
      }
    }

    const bestCandidate: Candidate | null = filterGreenOnly
      ? (group0 || group1 || group2)
      : (group0 || group1 || group2 || group3 || group4 || group5);

    if (!bestCandidate) {
      console.log(`bestCandidate is null! filterGreenOnly: ${filterGreenOnly}`);
      console.log(`Groups: G0:${!!group0} G1:${!!group1} G2:${!!group2} G3:${!!group3} G4:${!!group4} G5:${!!group5}`);
    }
    return bestCandidate ? bestCandidate.coords : null;
  } catch (error) {
    console.warn('Overpass snapToNetwork failed:', error);
    return null;
  }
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
