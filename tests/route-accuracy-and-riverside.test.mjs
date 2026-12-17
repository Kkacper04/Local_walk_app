import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateBearing,
  destinationPoint,
  detectOverlapPercentage,
  generateLoopWaypoints,
  generateReturnWalkWaypoints,
  generateRiversideWaypoints,
  getDistanceKm,
} from '../src/utils/geo.ts';
import {
  fetchRoutedLoop,
  fetchRoutedPath,
  RoutingError,
} from '../src/services/osrm.ts';
import {
  discoverRiversideCorridor,
  resetOverpassCooldown,
  scoreAndSelectRiversideCorridor,
  snapWaypointsBatch,
} from '../src/services/overpass.ts';
import {
  planLoopRoute,
  planMetroReturnWalk,
  RouteDistanceMismatchError,
  scoreLoopCandidate,
} from '../src/services/routePlanner.ts';

function makeDeps(overrides = {}) {
  return {
    generateLoopWaypoints,
    generateReturnWalkWaypoints,
    generateRiversideWaypoints,
    detectOverlapPercentage,
    getDistanceKm,
    discoverCorridor: discoverRiversideCorridor,
    snapBatch: snapWaypointsBatch,
    routeLoop: fetchRoutedLoop,
    routePath: fetchRoutedPath,
    ...overrides,
  };
}

function buildPolygonCoords(start, waypoints) {
  const ring = [start, ...waypoints, start];
  const coords = [];
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i];
    const b = ring[i + 1];
    const segKm = getDistanceKm(a, b);
    const steps = Math.max(4, Math.ceil((segKm * 1000) / 80));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      coords.push({
        latitude: a.latitude + (b.latitude - a.latitude) * t,
        longitude: a.longitude + (b.longitude - a.longitude) * t,
      });
    }
  }
  coords.push(start);
  return coords;
}

function measurePerimeterKm(start, waypoints) {
  const ring = [start, ...waypoints, start];
  let total = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    total += getDistanceKm(ring[i], ring[i + 1]);
  }
  return total;
}

const WARSAW_SRODMIESCIE = { latitude: 52.237, longitude: 21.0165 }; // ~1.18 km West of Wisla West bank
const WARSAW_PRAGA = { latitude: 52.244, longitude: 21.0515 }; // ~1.05 km East of Wisla East bank

const WISLA_WEST_CORRIDOR = {
  anchor: { latitude: 52.237, longitude: 21.0338 },
  promenadeAxisDeg: 170,
  spinePoints: Array.from({ length: 16 }, (_, i) => ({
    latitude: 52.212 + i * 0.0036, // ~6 km North-South along Bulwary Wislane
    longitude: 21.0345 - (i - 7) * 0.0004,
  })),
  inlandReturnPoints: [
    { latitude: 52.244, longitude: 21.024 },
    { latitude: 52.23, longitude: 21.024 },
    { latitude: 52.252, longitude: 21.022 },
    { latitude: 52.222, longitude: 21.022 },
  ],
};

const WISLA_EAST_CORRIDOR = {
  anchor: { latitude: 52.244, longitude: 21.036 },
  promenadeAxisDeg: 170,
  spinePoints: Array.from({ length: 14 }, (_, i) => ({
    latitude: 52.218 + i * 0.0038,
    longitude: 21.0365 - (i - 6) * 0.0003,
  })),
  inlandReturnPoints: [
    { latitude: 52.25, longitude: 21.045 },
    { latitude: 52.236, longitude: 21.045 },
    { latitude: 52.258, longitude: 21.046 },
  ],
};

test('planLoopRoute triggers adaptive rescaling for undersized initial routes (8.8 km / 10 km, 4.6 km / 15 km) across 3/5/10/15 km', async () => {
  for (const preference of ['standard', 'green', 'riverside']) {
    for (const requestedKm of [3, 5, 10, 15]) {
      const seenDistances = [];
      // For a 3 km riverside test, start ~350 m from Bulwary so a 3 km waterfront loop fits;
      // for 5/10/15 km, start ~1.18 km inland in Srodmiescie.
      const testOrigin =
        preference === 'riverside' && requestedKm === 3
          ? { latitude: 52.237, longitude: 21.0285 }
          : WARSAW_SRODMIESCIE;

      const planned = await planLoopRoute({
        origin: testOrigin,
        requestedKm,
        activity: 'foot',
        preference,
        baseBearing: 90,
        deps: makeDeps({
          discoverCorridor: async () => WISLA_WEST_CORRIDOR,
          snapBatch: async (wps) => wps,
          routeLoop: async (origin, waypoints) => {
            const perim = measurePerimeterKm(origin, waypoints);
            // Attempt 0 simulates extreme undershoot (like 4.6 km on 15 km or 8.8 km on 10 km);
            // subsequent attempts model a straight-ish grid (~1.42x detour over waypoint perimeter).
            let routedKm;
            if (seenDistances.length === 0 && requestedKm === 15) {
              routedKm = 4.6;
            } else if (seenDistances.length === 0 && requestedKm === 10) {
              routedKm = 8.8;
            } else {
              routedKm = perim * 1.42;
            }
            seenDistances.push(routedKm);
            return {
              coordinates: buildPolygonCoords(origin, waypoints),
              distanceKm: routedKm,
              durationMin: Math.round((routedKm / 5) * 60),
            };
          },
        }),
      });

      assert.ok(
        seenDistances.length >= 2 || (requestedKm !== 10 && requestedKm !== 15),
        `Expected rescaling retry for ${preference} ${requestedKm} km (got ${seenDistances})`
      );
      if (requestedKm === 10 || requestedKm === 15) {
        assert.ok(
          planned.attempts >= 2,
          `Undersized attempt 0 (${seenDistances[0]} km) must NOT early-accept for ${requestedKm} km`
        );
      }
      assert.ok(
        planned.result.distanceKm >= requestedKm * 0.92 &&
          planned.result.distanceKm <= requestedKm * 1.08,
        `Expected ${preference} ${requestedKm} km within ±8%, got ${planned.result.distanceKm.toFixed(2)} km (attempts: ${seenDistances.map((d) => d.toFixed(2)).join(', ')})`
      );
      assert.equal(planned.resolvedPreference, preference);
    }
  }
});

test('planLoopRoute rejects grossly off-target routes (4.6 km vs 15 km) and scoreLoopCandidate penalizes undersized loops', async () => {
  // 14.5 km with 20% overlap must rank strictly better than 4.6 km with 0% overlap for a 15 km request
  const accurateScore = scoreLoopCandidate(14.5, 15, 0.2, false);
  const undersizedScore = scoreLoopCandidate(4.6, 15, 0, false);
  assert.ok(
    accurateScore < undersizedScore,
    `14.5km candidate (${accurateScore.toFixed(2)}) must beat 4.6km candidate (${undersizedScore.toFixed(2)})`
  );

  // If OSRM stub refuses to scale past 4.6 km for a 15 km request, throw RouteDistanceMismatchError
  await assert.rejects(
    () =>
      planLoopRoute({
        origin: WARSAW_SRODMIESCIE,
        requestedKm: 15,
        activity: 'foot',
        preference: 'standard',
        baseBearing: 0,
        deps: makeDeps({
          snapBatch: async (wps) => wps,
          routeLoop: async (origin, waypoints) => ({
            coordinates: buildPolygonCoords(origin, waypoints),
            distanceKm: 4.6,
            durationMin: 55,
          }),
        }),
      }),
    (err) =>
      err instanceof RouteDistanceMismatchError &&
      err.actualDistanceKm === 4.6 &&
      err.requestedDistanceKm === 15
  );
});

test('planLoopRoute retries riverside after single NO_ROUTE using snapping/alternate branch instead of jumping straight to city', async () => {
  let routeCalls = 0;
  let snapCalls = 0;

  const planned = await planLoopRoute({
    origin: WARSAW_SRODMIESCIE,
    requestedKm: 5,
    activity: 'foot',
    preference: 'riverside',
    baseBearing: 270, // Opposite West direction — must NOT override river anchor!
    deps: makeDeps({
      discoverCorridor: async () => WISLA_WEST_CORRIDOR,
      snapBatch: async (wps) => {
        snapCalls++;
        return wps;
      },
      routeLoop: async (origin, waypoints) => {
        routeCalls++;
        if (routeCalls === 1) {
          throw new RoutingError('NO_ROUTE', 'Unsnapped point off road');
        }
        const perim = measurePerimeterKm(origin, waypoints);
        return {
          coordinates: buildPolygonCoords(origin, waypoints),
          distanceKm: perim * 1.38,
          durationMin: 60,
        };
      },
    }),
  });

  assert.ok(snapCalls >= 1, 'Expected fallback snapping on riverside NO_ROUTE retry');
  assert.equal(planned.resolvedPreference, 'riverside');
  assert.equal(planned.usedFallback, false);
  assert.ok(
    planned.result.coordinates.some((pt) => pt.longitude > 21.031),
    'Route must still reach the Vistula West Bank instead of going West into the city'
  );
});

test('scoreAndSelectRiversideCorridor merges same-bank fragmented clusters without crossing the river via bridges', () => {
  const elements = [];
  let nextId = 500;
  const addNode = (lat, lon) => {
    const id = nextId++;
    elements.push({ type: 'node', id, lat, lon });
    return id;
  };

  // Continuous North-South Wisla centerline (lon = 21.0365) spanning ~3 km
  const riverNodes = [];
  for (let i = 0; i < 16; i++) {
    riverNodes.push(addNode(52.225 + i * 0.002, 21.0365));
  }
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: riverNodes,
    tags: { waterway: 'river', name: 'Wisła' },
  });

  // West Bank Segment A (South): 52.225..52.235 (lon = 21.0345, ~140m West of centerline)
  const westSouth = [];
  for (let i = 0; i < 6; i++) {
    westSouth.push(addNode(52.225 + i * 0.002, 21.0345));
  }
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: westSouth,
    tags: { highway: 'footway', surface: 'paving_stones', lit: 'yes' },
  });
  const westSouthInland = [addNode(52.225, 21.028), addNode(52.235, 21.028)];
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: [westSouth[0], westSouthInland[0], westSouthInland[1], westSouth[5]],
    tags: { highway: 'footway', surface: 'asphalt', lit: 'yes' },
  });

  // 280m viaduct gap (no non-bridge edge!) -> West Bank Segment B (North): 52.2375..52.2495
  const westNorth = [];
  for (let i = 0; i < 7; i++) {
    westNorth.push(addNode(52.2375 + i * 0.002, 21.0345));
  }
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: westNorth,
    tags: { highway: 'footway', surface: 'paving_stones', lit: 'yes' },
  });
  const westNorthInland = [addNode(52.2375, 21.028), addNode(52.2495, 21.028)];
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: [westNorth[0], westNorthInland[0], westNorthInland[1], westNorth[6]],
    tags: { highway: 'footway', surface: 'asphalt', lit: 'yes' },
  });

  // East Bank cluster (lon = 21.0385) connected ONLY by a bridge (must NEVER merge into West Bank!)
  const eastNodes = [];
  for (let i = 0; i < 6; i++) {
    eastNodes.push(addNode(52.232 + i * 0.002, 21.0385));
  }
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: eastNodes,
    tags: { highway: 'footway', surface: 'asphalt', lit: 'yes' },
  });
  const bridgeMid = addNode(52.236, 21.0365);
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: [westSouth[5], bridgeMid, eastNodes[2]],
    tags: { highway: 'footway', bridge: 'yes', surface: 'asphalt' },
  });

  // Start ~1.1 km West of Wisla in Powisle/Srodmiescie
  const start = { latitude: 52.236, longitude: 21.0185 };
  const corridor = scoreAndSelectRiversideCorridor(elements, start, 10, 4500, 'foot');
  assert.ok(corridor !== null, 'Expected riverside corridor from ~1.1 km inland');

  // Verify West Bank South + North merged into one >2.2 km spine, with ZERO East Bank leakage
  const spanKm = getDistanceKm(
    corridor.spinePoints[0],
    corridor.spinePoints[corridor.spinePoints.length - 1]
  );
  assert.ok(spanKm >= 2.2, `Expected merged same-bank spine >= 2.2 km, got ${spanKm.toFixed(2)} km`);
  for (const pt of corridor.spinePoints) {
    assert.ok(
      pt.longitude < 21.0365,
      `Opposite East Bank leaked across river/bridge: ${pt.longitude}`
    );
  }
});

test('generateRiversideWaypoints routes TO and ALONG Wisla from ~1 km away on both West Bank (Srodmiescie) and East Bank (Praga) for 4/5/10/15 km', () => {
  // West Bank (~1.18 km inland): waypoints must go East toward lon ~21.034 (NOT West < 21.016!)
  for (const distKm of [4, 5, 10, 15]) {
    const res = generateRiversideWaypoints(
      WARSAW_SRODMIESCIE,
      distKm,
      WISLA_WEST_CORRIDOR,
      0,
      1.0
    );
    assert.equal(res.usedRiverside, true, `West Bank ~1.18 km must succeed for ${distKm} km`);
    assert.ok(res.waypoints.length >= 2 && res.waypoints.length <= 4);

    const riverWps = res.waypoints.filter((wp) => wp.longitude >= 21.031);
    assert.ok(
      riverWps.length >= 2,
      `Expected >= 2 waterfront waypoints near Wisla for ${distKm} km, got ${JSON.stringify(res.waypoints)}`
    );
    // Bearing from start to first waypoint must head East toward river (~45..135 deg), NOT West into city
    const initialBearing = calculateBearing(WARSAW_SRODMIESCIE, res.waypoints[0]);
    assert.ok(
      initialBearing > 35 && initialBearing < 145,
      `Expected initial bearing toward Wisla (East), got ${initialBearing.toFixed(1)} deg`
    );
  }

  // East Bank / Praga (~1.05 km East of Wisla): waypoints must go West toward lon ~21.036
  for (const distKm of [5, 10, 15]) {
    const res = generateRiversideWaypoints(
      WARSAW_PRAGA,
      distKm,
      WISLA_EAST_CORRIDOR,
      0,
      1.0
    );
    assert.equal(res.usedRiverside, true, `Praga ~1.05 km must succeed for ${distKm} km`);
    const riverWps = res.waypoints.filter((wp) => wp.longitude <= 21.039);
    assert.ok(
      riverWps.length >= 2,
      `Expected >= 2 waterfront waypoints on East Bank for ${distKm} km, got ${JSON.stringify(res.waypoints)}`
    );
    const initialBearing = calculateBearing(WARSAW_PRAGA, res.waypoints[0]);
    assert.ok(
      initialBearing > 215 && initialBearing < 325,
      `Expected initial bearing from Praga toward Wisla (West), got ${initialBearing.toFixed(1)} deg`
    );
  }

  // Short river spine (only 1.5 km long) on a 15 km request must still expand inland return arc instead of capping at ~4.6 km
  const shortRiverCorridor = {
    anchor: { latitude: 52.237, longitude: 21.0338 },
    promenadeAxisDeg: 0,
    spinePoints: [
      { latitude: 52.231, longitude: 21.0338 },
      { latitude: 52.237, longitude: 21.0338 },
      { latitude: 52.244, longitude: 21.0338 }, // ~0.78 km branch
    ],
    inlandReturnPoints: [],
  };
  const longOnShortRiver = generateRiversideWaypoints(
    WARSAW_SRODMIESCIE,
    15,
    shortRiverCorridor,
    0,
    1.0
  );
  assert.equal(longOnShortRiver.usedRiverside, true);
  const perim = measurePerimeterKm(WARSAW_SRODMIESCIE, longOnShortRiver.waypoints);
  assert.ok(
    perim >= 8.0 && perim <= 15 * 0.72 + 0.01,
    `Expected expanded inland return perimeter >= 8.0 km and <= 10.8 km for 15 km, got ${perim.toFixed(2)} km`
  );
});

test('planMetroReturnWalk adaptively rescales lateral arc to match target walk distance', async () => {
  const from = { latitude: 52.235, longitude: 21.01 };
  const to = { latitude: 52.255, longitude: 21.01 }; // ~2.22 km direct North
  const seenDistances = [];

  const planned = await planMetroReturnWalk({
    fromCoord: from,
    toCoord: to,
    requestedKm: 6.0,
    preference: 'standard',
    sideSign: 1,
    deps: makeDeps({
      routePath: async (start, end, via) => {
        const pts = [start, ...via, end];
        let d = 0;
        for (let i = 0; i < pts.length - 1; i++) {
          d += getDistanceKm(pts[i], pts[i + 1]);
        }
        // First attempt under-predicts detour (like straight avenues -> 4.9 km for 6 km);
        // second call models realistic scaling.
        const routed = seenDistances.length === 0 ? 4.9 : d * 1.25;
        seenDistances.push(routed);
        return {
          coordinates: pts,
          distanceKm: routed,
          durationMin: Math.round((routed / 5) * 60),
        };
      },
    }),
  });

  assert.ok(seenDistances.length >= 2, 'Expected metro return walk to rescale after 4.9 km vs 6.0 km');
  assert.ok(
    planned.result.distanceKm >= 5.4 && planned.result.distanceKm <= 6.6,
    `Expected metro walk within ±10% of 6 km, got ${planned.result.distanceKm.toFixed(2)} km`
  );
});

test('discoverRiversideCorridor issues river-focused Overpass query with expanded radius and riverbanks', async () => {
  const originalFetch = globalThis.fetch;
  const capturedBodies = [];
  resetOverpassCooldown();

  try {
    globalThis.fetch = async (_input, init) => {
      capturedBodies.push(decodeURIComponent(String(init?.body || '')));
      return new Response(JSON.stringify({ elements: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    // Use unique offset coordinate so 45s cache doesn't hit earlier tests
    await discoverRiversideCorridor(
      { latitude: 52.3105, longitude: 21.0105 },
      15,
      'foot'
    );
    assert.equal(capturedBodies.length, 1);
    assert.ok(capturedBodies[0].includes('around:4800,52.3105,21.0105'));
    assert.ok(capturedBodies[0].includes('river|canal|riverbank'));
    assert.ok(capturedBodies[0].includes('->.water;'));
    assert.ok(capturedBodies[0].includes('(around.water:1100)'));
  } finally {
    globalThis.fetch = originalFetch;
    resetOverpassCooldown();
  }
});
