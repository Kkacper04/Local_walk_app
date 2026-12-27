import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL &&
      context.parentURL.includes('/src/') &&
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !path.extname(specifier)
    ) {
      const parentPath = fileURLToPath(context.parentURL);
      const candidate = path.resolve(path.dirname(parentPath), `${specifier}.ts`);
      if (fs.existsSync(candidate)) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  findMultiTransferItineraries,
  planRoutes,
} = await import('../src/services/transitRouting.ts');

const {
  buildResolvedVehicleRoute,
  clearVehicleRouteCache,
  fetchVehicleLineRoute,
  resolveVehicleProgress,
  selectBestDirectionIndex,
} = await import('../src/services/vehicleRouteService.ts');

const {
  interpolateLiveVehicles,
  snapAndGlideAlongPolyline,
  smoothBearingDeg,
} = await import('../src/utils/navigationHelpers.ts');

test('findMultiTransferItineraries rejects phantom 0-stop hops and repeated lines even on dense hub graphs', () => {
  // Synthetic graph where line A and line B share Hub2:
  // A: S1 -> Hub2 -> S3 -> S4
  // B: X1 -> Hub2 -> X3
  // Going S1 -> S4 must ONLY use direct A (0 transfers), NEVER A -> B(0 stops) -> A!
  const lines = [
    {
      line: 'M1',
      vehicleType: 'metro',
      color: '#0052A5',
      avgMinutesPerStop: 2,
      stops: [
        { id: 's1', name: 'Centrum', coordinate: { latitude: 52.2300, longitude: 21.0100 } },
        { id: 'h2', name: 'Politechnika', coordinate: { latitude: 52.2180, longitude: 21.0150 } },
        { id: 's3', name: 'Wierzbno', coordinate: { latitude: 52.1900, longitude: 21.0170 } },
        { id: 's4', name: 'Natolin', coordinate: { latitude: 52.1400, longitude: 21.0570 } },
      ],
    },
    {
      line: '10',
      vehicleType: 'tram',
      color: '#D97724',
      avgMinutesPerStop: 2.5,
      stops: [
        { id: 'x1', name: 'Bemowo', coordinate: { latitude: 52.2390, longitude: 20.9130 } },
        { id: 'h2', name: 'Politechnika', coordinate: { latitude: 52.2180, longitude: 21.0150 } },
        { id: 'x3', name: 'Wyścigi', coordinate: { latitude: 52.1650, longitude: 21.0200 } },
      ],
    },
  ];

  const results = findMultiTransferItineraries(
    { latitude: 52.2302, longitude: 21.0101 },
    { latitude: 52.1402, longitude: 21.0571 },
    lines,
    { maxTransfers: 5, maxResults: 5 }
  );

  assert.equal(results.length, 1);
  assert.equal(results[0].transfers, 0);
  assert.equal(results[0].legs.length, 1);
  assert.equal(results[0].legs[0].line, 'M1');
});

test('findMultiTransferItineraries handles invalid coordinates and empty line arrays gracefully', () => {
  assert.deepEqual(
    findMultiTransferItineraries(
      { latitude: NaN, longitude: 21.0 },
      { latitude: 52.2, longitude: 21.0 },
      []
    ),
    []
  );
  assert.deepEqual(
    findMultiTransferItineraries(
      { latitude: 95, longitude: 21.0 },
      { latitude: 52.2, longitude: 21.0 },
      []
    ),
    []
  );
});

test('Młociny -> Łazienki Królewskie uses M1 + Bus transfer (<12 min walk) instead of a 25-30 min walk', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('', { status: 404 });

    const routes = await planRoutes(
      { latitude: 52.2907, longitude: 20.9293 }, // Metro Młociny
      { latitude: 52.2151, longitude: 21.0355 }, // Łazienki Królewskie
      'transit',
      {
        maxTransfers: 2,
        maxOptions: 6,
        includeAlerts: false,
        includeNearbyStops: false,
      }
    );

    const transitRoutes = routes.filter((r) => r.hasTransitLeg);
    assert.ok(transitRoutes.length >= 1);
    const best = transitRoutes[0];
    // Must include a bus/tram transfer to Łazienki rather than walking 25-30 min from Metro Politechnika
    assert.ok(
      best.transfers >= 1 || best.legs.some((l) => l.mode === 'bus'),
      `Expected transfer/bus leg to Łazienki, got legs: ${best.legs.map((l) => l.line || l.mode).join('->')}`
    );
    assert.ok(
      best.walkingMinutes <= 12,
      `Expected <= 12 min walking to Łazienki, got ${best.walkingMinutes} min`
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('planRoutes honors custom future departureTimeMs on route and leg clocks', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('routed-foot')) {
        const isFullWalk = u.includes('21.0106,52.2304;21.0575,52.1404');
        return new Response(
          JSON.stringify({
            code: 'Ok',
            routes: [
              {
                distance: isFullWalk ? 11200 : 250,
                duration: isFullWalk ? 7800 : 180,
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [21.0106, 52.2304],
                    [21.0575, 52.1404],
                  ],
                },
                legs: [{ steps: [] }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    };

    const customDepMs = Date.UTC(2026, 11, 28, 7, 30, 0);
    const routes = await planRoutes(
      { latitude: 52.2304, longitude: 21.0106 },
      { latitude: 52.1404, longitude: 21.0575 },
      'transit',
      {
        departureTimeMs: customDepMs,
        maxTransfers: 2,
        includeAlerts: false,
        includeNearbyStops: false,
      }
    );

    const best = routes.find((r) => r.hasTransitLeg);
    assert.ok(best);
    assert.equal(Date.parse(best.departureTime), customDepMs);
    assert.ok(Date.parse(best.arrivalTime) > customDepMs);
    const transitLeg = best.legs.find((l) => l.mode === 'metro');
    assert.ok(transitLeg?.departureTime);
    assert.ok(transitLeg?.arrivalTime);
    assert.ok(Date.parse(transitLeg.departureTime) >= customDepMs);
    assert.ok(Date.parse(transitLeg.arrivalTime) > Date.parse(transitLeg.departureTime));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('resolveVehicleProgress computes strictly monotonic ETAs across all modes and handles empty/terminus cases', () => {
  const empty = resolveVehicleProgress(
    { latitude: 52.23, longitude: 21.01 },
    { id: 'e', from: '', to: '', stops: [], geometry: [] }
  );
  assert.equal(empty.stops.length, 0);
  assert.equal(empty.etaToTerminusMinutes, null);

  const dir = {
    id: 'bus-116',
    from: 'Chomiczówka',
    to: 'Wilanów',
    stops: [
      { id: '1', name: 'Stop 1', coordinate: { latitude: 52.2600, longitude: 21.0000 } },
      { id: '2', name: 'Stop 2', coordinate: { latitude: 52.2450, longitude: 21.0100 } },
      { id: '3', name: 'Stop 3', coordinate: { latitude: 52.2300, longitude: 21.0200 } },
      { id: '4', name: 'Stop 4', coordinate: { latitude: 52.2150, longitude: 21.0300 } },
    ],
    geometry: [],
  };

  const nowMs = Date.UTC(2026, 11, 27, 15, 0, 0);
  for (const vt of ['tram', 'bus', 'metro', 'skm', 'wkd']) {
    const res = resolveVehicleProgress(
      { latitude: 52.2520, longitude: 21.0050 },
      dir,
      150,
      vt,
      nowMs
    );
    const upcoming = res.stops.filter((s) => !s.passed);
    assert.ok(upcoming.length >= 2);
    for (let i = 1; i < upcoming.length; i++) {
      assert.ok(
        (upcoming[i].etaMinutes ?? 0) >= (upcoming[i - 1].etaMinutes ?? 0),
        `ETA must be monotonic for ${vt}`
      );
      assert.match(upcoming[i].etaClock ?? '', /^\d{2}:\d{2}$/);
    }
    assert.equal(res.etaToTerminusMinutes, upcoming[upcoming.length - 1].etaMinutes);
  }

  // At final terminus: remainingStops = 1, etaToTerminusMinutes = 0
  const atEnd = resolveVehicleProgress(
    { latitude: 52.2150, longitude: 21.0300 },
    dir,
    150,
    'bus',
    nowMs
  );
  assert.equal(atEnd.nextStopIndex, 3);
  assert.equal(atEnd.remainingStops, 1);
  assert.equal(atEnd.etaToTerminusMinutes, 0);
});

test('fetchVehicleLineRoute negative-caches empty Overpass responses for unknown bus lines', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  try {
    clearVehicleRouteCache();
    globalThis.fetch = async () => {
      fetchCalls++;
      return new Response(JSON.stringify({ elements: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const first = await fetchVehicleLineRoute({
      line: 'Z99',
      vehicleType: 'bus',
      coordinate: { latitude: 52.23, longitude: 21.01 },
    });
    assert.equal(first, null);
    const callsAfterFirst = fetchCalls;
    assert.ok(callsAfterFirst >= 1);

    // Second call within 2 minutes must hit negative cache (0 additional fetches)
    const second = await fetchVehicleLineRoute({
      line: 'Z99',
      vehicleType: 'bus',
      coordinate: { latitude: 52.23, longitude: 21.01 },
    });
    assert.equal(second, null);
    assert.equal(fetchCalls, callsAfterFirst);
  } finally {
    clearVehicleRouteCache();
    globalThis.fetch = originalFetch;
  }
});

test('selectBestDirectionIndex and buildResolvedVehicleRoute handle single-direction & wrap-around flips', () => {
  const onlyDir = [
    {
      id: 'loop',
      from: 'Pętla A',
      to: 'Pętla B',
      stops: [
        { id: 'a', name: 'Pętla A', coordinate: { latitude: 52.23, longitude: 21.01 } },
        { id: 'b', name: 'Pętla B', coordinate: { latitude: 52.24, longitude: 21.01 } },
      ],
      geometry: [],
    },
  ];
  assert.equal(selectBestDirectionIndex({ latitude: 52.235, longitude: 21.01 }, onlyDir, 0), 0);
  const built = buildResolvedVehicleRoute(
    '99',
    'bus',
    { latitude: 52.235, longitude: 21.01 },
    onlyDir,
    'overpass_osm',
    -1
  );
  assert.equal(built?.directionIndex, 0);
  assert.equal(built?.headsign, 'Pętla B');
});

test('snapAndGlideAlongPolyline and smoothBearingDeg handle boundary progress and degenerate polylines', () => {
  const p0 = { latitude: 52.2300, longitude: 21.0100 };
  const p1 = { latitude: 52.2310, longitude: 21.0100 };

  // Degenerate 1-point polyline falls back cleanly to direct ease-out
  const mid = snapAndGlideAlongPolyline(p0, p1, [p0], 0.5, 60);
  assert.ok(mid.latitude > 52.2305 && mid.latitude < 52.2310);

  // Progress <= 0 returns prev, >= 1 returns exact next (zero extrapolation)
  const atStart = snapAndGlideAlongPolyline(p0, p1, [p0, p1], 0, 60);
  const atEnd = snapAndGlideAlongPolyline(p0, p1, [p0, p1], 1.5, 60);
  assert.ok(Math.abs(atStart.latitude - p0.latitude) < 1e-6);
  assert.ok(Math.abs(atEnd.latitude - p1.latitude) < 1e-6);

  // Bearing smoothing handles undefined previous bearing and 180-deg flip cleanly
  assert.equal(smoothBearingDeg(undefined, 90), 90);
  const wrapped = smoothBearingDeg(5, 355, 0.5);
  assert.ok(wrapped >= 359 || wrapped <= 1);

  // interpolateLiveVehicles preserves stationary vehicles within 7m deadband
  const stationary = interpolateLiveVehicles(
    { v1: { latitude: 52.23000, longitude: 21.01000 } },
    [
      {
        id: 'v1',
        line: '17',
        vehicleType: 'tram',
        coordinate: { latitude: 52.23003, longitude: 21.01002 }, // ~3.6m drift
        delayMinutes: null,
        status: 'live_gps',
        updatedAt: new Date().toISOString(),
        dataSource: 'warsaw_um_api_live',
      },
    ],
    1
  );
  assert.equal(stationary[0].coordinate.latitude, 52.23000);
  assert.equal(stationary[0].coordinate.longitude, 21.01000);
});

test('Heroldów -> Centrum proposes Bus/Tram feeder + Metro M1 (<10 min walk) instead of 22 min walk', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('', { status: 404 });
    // Northern ul. Heroldów (Bielany/Młociny, ~1.6 km from Metro Młociny)
    const heroldow = { latitude: 52.3010, longitude: 20.9225 };
    const centrum = { latitude: 52.2304, longitude: 21.0106 };

    const routes = await planRoutes(heroldow, centrum, 'transit', {
      maxTransfers: 5,
      includeAlerts: false,
      includeNearbyStops: false,
    });

    const transitRoutes = routes.filter((r) => r.hasTransitLeg);
    assert.ok(transitRoutes.length >= 1, 'Expected at least one transit route');
    const top = transitRoutes[0];
    assert.ok(
      top.walkingMinutes <= 10,
      `Expected <= 10 min walk from Heroldów, got ${top.walkingMinutes} min (${top.badges.join(' -> ')})`
    );
    assert.ok(
      top.legs.some((l) => l.mode === 'metro' && l.line === 'M1'),
      `Expected Metro M1 leg, got ${top.badges.join(' -> ')}`
    );
    assert.ok(
      top.legs.some((l) => (l.mode === 'bus' || l.mode === 'tram') && Boolean(l.line)),
      `Expected numbered bus/tram feeder leg, got ${top.badges.join(' -> ')}`
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('planRoutes never emits unlabeled generic BUS or TRAM badges and Any transfers never inflates 50m trips to 3h', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('', { status: 404 });
    const heroldow = { latitude: 52.3010, longitude: 20.9225 };
    const centrum = { latitude: 52.2304, longitude: 21.0106 };

    const routes = await planRoutes(heroldow, centrum, 'transit', {
      maxTransfers: 5,
      includeAlerts: false,
      includeNearbyStops: false,
    });

    const transitRoutes = routes.filter((r) => r.hasTransitLeg);
    assert.ok(transitRoutes.length >= 1);
    const fastestMin = transitRoutes[0].totalDurationMinutes;

    for (const r of transitRoutes) {
      for (const leg of r.legs) {
        if (leg.mode === 'bus' || leg.mode === 'tram') {
          assert.ok(
            leg.line && leg.line !== 'BUS' && leg.line !== 'TRAM',
            `Expected real numbered line, got "${leg.line}"`
          );
        }
      }
      assert.ok(
        r.totalDurationMinutes <= Math.max(fastestMin * 1.65, fastestMin + 25),
        `Route ${r.badges.join('->')} took ${r.totalDurationMinutes}m vs fastest ${fastestMin}m`
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchSurfaceRouteGeometry for tram never calls OSRM routed-car when Overpass fails', async () => {
  const { fetchSurfaceRouteGeometry, clearZtmTransitCaches } = await import(
    '../src/services/ztmTransit.ts'
  );
  const originalFetch = globalThis.fetch;
  clearZtmTransitCaches();
  let calledCarOsrm = false;
  try {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('routed-car')) {
        calledCarOsrm = true;
      }
      return new Response('err', { status: 503 });
    };
    const a = { latitude: 52.2907, longitude: 20.9293 };
    const mid = { latitude: 52.2962, longitude: 20.9315 };
    const b = { latitude: 52.3095, longitude: 20.9495 };
    const res = await fetchSurfaceRouteGeometry('tram', a, b, {
      line: '2',
      intermediateStops: [mid],
    });
    assert.equal(calledCarOsrm, false, 'Tram geometry must never route via car OSRM');
    assert.equal(res.isRealGeometry, false);
    assert.equal(res.coordinates.length, 3);
  } finally {
    globalThis.fetch = originalFetch;
    clearZtmTransitCaches();
  }
});
