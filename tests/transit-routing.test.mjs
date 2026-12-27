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

const { clearZtmTransitCaches } = await import('../src/services/ztmTransit.ts');
const {
  fetchCarRoute,
  findMetroItineraries,
  findMultiTransferItineraries,
  getTransitLegColor,
  planRoutes,
} = await import('../src/services/transitRouting.ts');

const CENTRUM = { latitude: 52.2304, longitude: 21.0106 };
const PLAC_WILSONA = { latitude: 52.2691, longitude: 20.9852 };
const DWORZEC_WILENSKI = { latitude: 52.2542, longitude: 21.0352 };

function makeOsrmResponse(distanceMeters, durationSeconds, from, to, streetName = 'Marszałkowska') {
  return new Response(
    JSON.stringify({
      code: 'Ok',
      routes: [
        {
          distance: distanceMeters,
          duration: durationSeconds,
          geometry: {
            coordinates: [
              [from.longitude, from.latitude],
              [to.longitude, to.latitude],
            ],
          },
          legs: [
            {
              steps: [
                {
                  name: streetName,
                  distance: distanceMeters,
                  maneuver: {
                    type: 'depart',
                    modifier: 'straight',
                    location: [from.longitude, from.latitude],
                  },
                },
                {
                  name: streetName,
                  distance: 0,
                  maneuver: {
                    type: 'arrive',
                    location: [to.longitude, to.latitude],
                  },
                },
              ],
            },
          ],
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

test('getTransitLegColor returns distinct Warsaw Metro and mode colors', () => {
  assert.equal(getTransitLegColor('metro', 'M1'), '#0052A5');
  assert.equal(getTransitLegColor('metro', 'M2'), '#D52B1E');
  assert.notEqual(getTransitLegColor('tram'), getTransitLegColor('bus'));
  assert.notEqual(getTransitLegColor('skm'), getTransitLegColor('wkd'));
  assert.notEqual(getTransitLegColor('walk'), getTransitLegColor('bicycle'));
  assert.notEqual(getTransitLegColor('driving'), getTransitLegColor('walk'));
});

test('findMetroItineraries resolves direct M1 and M1->M2 transfer via Świętokrzyska', () => {
  const direct = findMetroItineraries(CENTRUM, PLAC_WILSONA);
  assert.ok(direct.length >= 1);
  assert.equal(direct[0].transfers, 0);
  assert.equal(direct[0].segments[0].line, 'M1');
  assert.equal(direct[0].segments[0].fromStation.name, 'Centrum');
  assert.equal(direct[0].segments[0].toStation.name, 'Plac Wilsona');

  // Wilanowska (M1) -> Dworzec Wileński (M2) transfers at Świętokrzyska
  const wilanowska = { latitude: 52.1816, longitude: 21.0229 };
  const transfer = findMetroItineraries(wilanowska, DWORZEC_WILENSKI);
  const transferOpt = transfer.find((c) => c.transfers === 1);
  assert.ok(transferOpt);
  assert.equal(transferOpt.segments.length, 2);
  assert.equal(transferOpt.segments[0].line, 'M1');
  assert.equal(transferOpt.segments[0].toStation.name, 'Świętokrzyska');
  assert.equal(transferOpt.segments[1].line, 'M2');
  assert.equal(transferOpt.segments[1].fromStation.name, 'Świętokrzyska');
});

test('fetchCarRoute uses routed-car endpoint and retries once on HTTP 502', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let usedUrl = '';

  try {
    globalThis.fetch = async (input) => {
      calls++;
      usedUrl = String(input);
      if (calls === 1) {
        return new Response('Bad Gateway', { status: 502 });
      }
      return makeOsrmResponse(4650, 480, CENTRUM, DWORZEC_WILENSKI, 'Aleje Jerozolimskie');
    };

    const res = await fetchCarRoute(CENTRUM, DWORZEC_WILENSKI);
    assert.equal(calls, 2);
    assert.ok(usedUrl.includes('routed-car/route/v1/driving/'));
    assert.equal(res.distanceKm, 4.65);
    assert.equal(res.durationMin, 8);
    assert.equal(res.steps?.[0].streetName, 'Aleje Jerozolimskie');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('planRoutes handles walking, cycling, driving, and graceful offline fallback', async () => {
  const originalFetch = globalThis.fetch;
  const seenUrls = [];

  try {
    globalThis.fetch = async (input) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes('routed-car')) return makeOsrmResponse(4600, 480, CENTRUM, DWORZEC_WILENSKI);
      if (url.includes('routed-bike')) return makeOsrmResponse(4500, 1000, CENTRUM, DWORZEC_WILENSKI);
      return makeOsrmResponse(4000, 2880, CENTRUM, DWORZEC_WILENSKI);
    };

    const [walk] = await planRoutes(CENTRUM, DWORZEC_WILENSKI, 'walking');
    const [bike] = await planRoutes(CENTRUM, DWORZEC_WILENSKI, 'cycling');
    const [car] = await planRoutes(CENTRUM, DWORZEC_WILENSKI, 'driving');

    assert.equal(walk.mode, 'walking');
    assert.equal(walk.label, 'walk_only');
    assert.equal(walk.isLive, false);
    assert.equal(walk.delayMinutes, null);
    assert.equal(bike.mode, 'cycling');
    assert.equal(car.mode, 'driving');
    assert.ok(seenUrls.some((u) => u.includes('routed-foot')));
    assert.ok(seenUrls.some((u) => u.includes('routed-bike')));
    assert.ok(seenUrls.some((u) => u.includes('routed-car')));

    // Offline fallback returns straight-line geometry + warning without throwing
    globalThis.fetch = async () => {
      throw new TypeError('offline');
    };
    const [fallback] = await planRoutes(CENTRUM, DWORZEC_WILENSKI, 'driving');
    assert.equal(fallback.fallbackGeometry, true);
    assert.ok(fallback.warnings.includes('routing_unavailable'));
    assert.equal(fallback.legs[0].coordinates.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('planRoutes in transit mode builds Metro + walk legs, attaches live WTP alerts, and includes walk_only alternative', async () => {
  const originalFetch = globalThis.fetch;
  const prevProxy = process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  clearZtmTransitCaches();

  const origin = { latitude: 52.2301, longitude: 21.0112 }; // near Centrum
  const dest = { latitude: 52.2695, longitude: 20.9858 }; // near Plac Wilsona
  const depMs = Date.parse('2026-12-21T08:00:00Z');

  try {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('wtp.waw.pl')) {
        return new Response(
          JSON.stringify([
            {
              id: 777,
              link: 'https://www.wtp.waw.pl/utrudnienia/777/',
              title: { rendered: 'Utrudnienia na linii M1' },
              content: { rendered: '<p>Drobne opóźnienia pociągów metra.</p>' },
              line_number: [10182],
              meta: { _ztm_is_archived: '' },
            },
            {
              id: 778,
              link: 'https://www.wtp.waw.pl/utrudnienia/778/',
              title: { rendered: 'Utrudnienia na linii 517' },
              content: { rendered: '<p>Objazd autobusów.</p>' },
              line_number: [],
              meta: { _ztm_is_archived: '' },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('overpass')) {
        return new Response(JSON.stringify({ elements: [] }), { status: 200 });
      }
      return makeOsrmResponse(5000, 3600, origin, dest);
    };

    const options = await planRoutes(origin, dest, 'transit', {
      departureTimeMs: depMs,
      maxOptions: 4,
    });

    assert.ok(options.length >= 2);
    const metroOption = options.find((r) => r.badges.includes('M1'));
    const walkOption = options.find((r) => r.label === 'walk_only');
    assert.ok(metroOption);
    assert.ok(walkOption);

    // Without proxy and without approaching GPS vehicle: honest unavailable status, ZERO fake countdowns!
    assert.equal(metroOption.isLive, false);
    assert.equal(metroOption.hasLiveSchedule, false);
    assert.equal(metroOption.status, 'unavailable');
    assert.equal(metroOption.delayMinutes, null);
    assert.equal(metroOption.nextDepartureInMinutes, null);
    const metroLeg = metroOption.legs.find((l) => l.mode === 'metro');
    assert.equal(metroLeg?.etaMinutes, undefined);
    assert.equal(metroLeg?.isLive, false);
    assert.equal(typeof metroLeg?.departureTime, 'string');
    assert.equal(typeof metroLeg?.arrivalTime, 'string');

    // WTP M1 alert attached, unrelated bus 517 alert NOT attached
    assert.equal(metroOption.alerts.length, 1);
    assert.equal(metroOption.alerts[0].id, 777);

    // Steps include metro ride instruction
    assert.ok(metroOption.steps.some((s) => s.mode === 'metro' && s.line === 'M1'));
  } finally {
    globalThis.fetch = originalFetch;
    clearZtmTransitCaches();
    if (prevProxy === undefined) delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
    else process.env.EXPO_PUBLIC_ZTM_PROXY_URL = prevProxy;
  }
});

test('planRoutes skips mismatched tram-to-bus surface pairs and picks reachable departures after access walk', async () => {
  const originalFetch = globalThis.fetch;
  const prevProxy = process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  clearZtmTransitCaches();

  // Origin away from Metro stations (far east Praga/Grochów area)
  const origin = { latitude: 52.238, longitude: 21.085 };
  const dest = { latitude: 52.248, longitude: 21.105 };
  const depMs = Date.parse('2026-12-21T10:00:00Z');

  try {
    // 1. Tram-only origin + bus-only destination -> must NOT fabricate a tram-as-bus leg
    delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('wtp.waw.pl')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('overpass')) {
        const body = String(init?.body ?? '');
        const isOrigin = body.includes('52.23800');
        return new Response(
          JSON.stringify({
            elements: isOrigin
              ? [
                  {
                    type: 'node',
                    id: 11,
                    lat: 52.2382,
                    lon: 21.0852,
                    tags: { name: 'Tram Origin', railway: 'tram_stop', tram: 'yes', route_ref: '9;22' },
                  },
                ]
              : [
                  {
                    type: 'node',
                    id: 22,
                    lat: 52.2478,
                    lon: 21.1048,
                    tags: { name: 'Bus Dest', highway: 'bus_stop', bus: 'yes', route_ref: '175' },
                  },
                ],
          }),
          { status: 200 }
        );
      }
      return makeOsrmResponse(2200, 1600, origin, dest);
    };

    const mismatchedOptions = await planRoutes(origin, dest, 'transit', {
      departureTimeMs: depMs,
      includeAlerts: false,
      preferredVehicleTypes: ['tram', 'bus'],
    });
    assert.equal(mismatchedOptions.length, 1);
    assert.equal(mismatchedOptions[0].label, 'walk_only');
    assert.equal(mismatchedOptions[0].hasTransitLeg, false);

    // 2. Shared bus line with an unreachable early departure -> skips early one, waits for reachable departure
    clearZtmTransitCaches();
    process.env.EXPO_PUBLIC_ZTM_PROXY_URL = 'https://proxy.warsaw.example.com';
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/v1/departures')) {
        return new Response(
          JSON.stringify({
            isLive: true,
            departures: [
              {
                id: 'too-early',
                line: '175',
                vehicleType: 'bus',
                headsign: 'Lotnisko',
                // Leaves at 10:02 while access walk takes ~6 min (arrives ~10:06)
                scheduledTime: '2026-12-21T10:02:00Z',
                delayMinutes: 0,
                isLive: true,
              },
              {
                id: 'reachable',
                line: '175',
                vehicleType: 'bus',
                headsign: 'Lotnisko',
                scheduledTime: '2026-12-21T10:12:00Z',
                delayMinutes: 1,
                isLive: true,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('overpass')) {
        const body = String(init?.body ?? '');
        const isOrigin = body.includes('52.23800');
        return new Response(
          JSON.stringify({
            elements: [
              isOrigin
                ? {
                    type: 'node',
                    id: 31,
                    lat: 52.2385,
                    lon: 21.0855,
                    tags: { name: 'Bus Start', highway: 'bus_stop', bus: 'yes', route_ref: '175' },
                  }
                : {
                    type: 'node',
                    id: 32,
                    lat: 52.2478,
                    lon: 21.1048,
                    tags: { name: 'Bus End', highway: 'bus_stop', bus: 'yes', route_ref: '175' },
                  },
            ],
          }),
          { status: 200 }
        );
      }
      return makeOsrmResponse(500, 360, origin, dest); // 6 min access walk
    };

    const busOptions = await planRoutes(origin, dest, 'transit', {
      departureTimeMs: depMs,
      includeAlerts: false,
    });
    const busRoute = busOptions.find((r) => r.badges.includes('175'));
    assert.ok(busRoute);
    assert.equal(busRoute.isLive, true);
    // 10:12 + 1 min delay = 10:13 -> 13 min after 10:00 (NOT clamped 1 min after 10:06!)
    assert.equal(busRoute.nextDepartureInMinutes, 13);
    assert.equal(busRoute.legs.find((l) => l.mode === 'bus')?.etaMinutes, 7);
  } finally {
    globalThis.fetch = originalFetch;
    clearZtmTransitCaches();
    if (prevProxy === undefined) delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
    else process.env.EXPO_PUBLIC_ZTM_PROXY_URL = prevProxy;
  }
});

test('planRoutes skips WTP/Overpass fetches for very short walking trips (< 0.9 km)', async () => {
  const originalFetch = globalThis.fetch;
  clearZtmTransitCaches();
  const seenUrls = [];
  const near = { latitude: 52.2325, longitude: 21.012 }; // ~0.25 km from CENTRUM

  try {
    globalThis.fetch = async (input) => {
      seenUrls.push(String(input));
      return makeOsrmResponse(300, 220, CENTRUM, near);
    };
    const routes = await planRoutes(CENTRUM, near, 'transit');
    assert.equal(routes.length, 1);
    assert.equal(routes[0].label, 'walk_only');
    assert.ok(!seenUrls.some((u) => u.includes('wtp.waw.pl')));
    assert.ok(!seenUrls.some((u) => u.includes('overpass')));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('planRoutes guarantees at most ONE fastest label, sets hasTransitLeg, filters preferredVehicleTypes, and uses multi-point bus/tram geometry', async () => {
  const originalFetch = globalThis.fetch;
  const prevProxy = process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  clearZtmTransitCaches();

  const origin = { latitude: 52.2301, longitude: 21.0106 }; // near Centrum (M1) / Śródmieście (SKM)
  const dest = { latitude: 52.2542, longitude: 21.0352 }; // near Dworzec Wileński (M2) / Wschodnia (SKM)
  const depMs = Date.parse('2026-12-21T10:00:00Z');

  try {
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('wtp.waw.pl')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('overpass')) {
        const body = decodeURIComponent(String(init?.body ?? ''));
        if (body.includes('railway"="tram"')) {
          return new Response(
            JSON.stringify({
              elements: [
                {
                  type: 'way',
                  id: 901,
                  geometry: [
                    { lat: 52.2304, lon: 21.0108 },
                    { lat: 52.2360, lon: 21.0220 },
                    { lat: 52.2440, lon: 21.0310 },
                    { lat: 52.2540, lon: 21.0350 },
                  ],
                },
              ],
            }),
            { status: 200 }
          );
        }
        const isOrigin = body.includes('52.23010');
        return new Response(
          JSON.stringify({
            elements: isOrigin
              ? [
                  {
                    type: 'node',
                    id: 41,
                    lat: 52.2304,
                    lon: 21.0108,
                    tags: { name: 'Centrum 07', railway: 'tram_stop', tram: 'yes', route_ref: '9;22' },
                  },
                  {
                    type: 'node',
                    id: 42,
                    lat: 52.2302,
                    lon: 21.0110,
                    tags: { name: 'Centrum 01', highway: 'bus_stop', bus: 'yes', route_ref: '517' },
                  },
                ]
              : [
                  {
                    type: 'node',
                    id: 51,
                    lat: 52.2540,
                    lon: 21.0350,
                    tags: { name: 'Wileński Tram', railway: 'tram_stop', tram: 'yes', route_ref: '9' },
                  },
                  {
                    type: 'node',
                    id: 52,
                    lat: 52.2541,
                    lon: 21.0355,
                    tags: { name: 'Wileński Bus', highway: 'bus_stop', bus: 'yes', route_ref: '517' },
                  },
                ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('routed-car')) {
        return new Response(
          JSON.stringify({
            code: 'Ok',
            routes: [
              {
                distance: 4200,
                duration: 600,
                geometry: {
                  coordinates: [
                    [21.0110, 52.2302],
                    [21.0220, 52.2380],
                    [21.0310, 52.2460],
                    [21.0355, 52.2541],
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return makeOsrmResponse(400, 300, origin, dest); // 5 min walk
    };

    const allRoutes = await planRoutes(origin, dest, 'transit', {
      departureTimeMs: depMs,
      maxOptions: 6,
    });
    assert.ok(allRoutes.length >= 3);

    // Strictly sorted by duration asc
    for (let i = 1; i < allRoutes.length; i++) {
      assert.ok(allRoutes[i].totalDurationMinutes >= allRoutes[i - 1].totalDurationMinutes);
    }

    // At most ONE 'fastest' label and at most ONE 'fewest_transfers' label
    const fastestLabels = allRoutes.filter((r) => r.label === 'fastest');
    const fewestLabels = allRoutes.filter((r) => r.label === 'fewest_transfers');
    assert.ok(fastestLabels.length <= 1, `Expected <=1 fastest, got ${fastestLabels.length}`);
    assert.ok(fewestLabels.length <= 1, `Expected <=1 fewest_transfers, got ${fewestLabels.length}`);
    if (allRoutes[0].hasTransitLeg) {
      assert.equal(allRoutes[0].label, 'fastest');
    }

    // Tram and Bus legs carry multi-point real geometry (> 2 points)
    const tramLeg = allRoutes.flatMap((r) => r.legs).find((l) => l.mode === 'tram');
    const busLeg = allRoutes.flatMap((r) => r.legs).find((l) => l.mode === 'bus');
    assert.ok(tramLeg && tramLeg.coordinates.length >= 3);
    assert.ok(busLeg && busLeg.coordinates.length >= 3);

    // walk_only alternative has hasTransitLeg === false
    const walkAlt = allRoutes.find((r) => r.label === 'walk_only');
    assert.ok(walkAlt);
    assert.equal(walkAlt.hasTransitLeg, false);

    // Filtering by SKM returns real multi-station SKM corridor
    clearZtmTransitCaches();
    const skmOnly = await planRoutes(
      { latitude: 52.2292, longitude: 21.0079 },
      { latitude: 52.2516, longitude: 21.0522 },
      'transit',
      { departureTimeMs: depMs, preferredVehicleTypes: ['skm'] }
    );
    const skmRoute = skmOnly.find((r) => r.legs.some((l) => l.mode === 'skm'));
    assert.ok(skmRoute);
    assert.equal(skmRoute.hasTransitLeg, true);
    const skmLeg = skmRoute.legs.find((l) => l.mode === 'skm');
    assert.ok(skmLeg && skmLeg.coordinates.length >= 4);
  } finally {
    globalThis.fetch = originalFetch;
    clearZtmTransitCaches();
    if (prevProxy === undefined) delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
    else process.env.EXPO_PUBLIC_ZTM_PROXY_URL = prevProxy;
  }
});

test('planRoutes handles 13.4 km Młociny -> Łazienki tram-only trip even when Overpass returns empty', async () => {
  const originalFetch = globalThis.fetch;
  const prevProxy = process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  clearZtmTransitCaches();

  const mlociny = { latitude: 52.2907, longitude: 20.9293 };
  const lazienki = { latitude: 52.2122, longitude: 21.0285 };
  const depMs = Date.parse('2026-12-21T10:00:00Z');

  try {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('wtp.waw.pl')) return new Response('[]', { status: 200 });
      if (url.includes('overpass')) return new Response(JSON.stringify({ elements: [] }), { status: 200 });
      // Return realistic walk distance based on requested OSRM coordinates
      const match = url.match(/\/([0-9.-]+),([0-9.-]+);([0-9.-]+),([0-9.-]+)/);
      if (match) {
        const [, lon1, lat1, lon2, lat2] = match.map(Number);
        const dx = (lon2 - lon1) * 68000;
        const dy = (lat2 - lat1) * 111320;
        const distM = Math.max(100, Math.round(Math.hypot(dx, dy) * 1.2));
        return makeOsrmResponse(distM, Math.round((distM / 1.33)), { latitude: lat1, longitude: lon1 }, { latitude: lat2, longitude: lon2 });
      }
      return makeOsrmResponse(13400, 9660, mlociny, lazienki);
    };

    const routes = await planRoutes(mlociny, lazienki, 'transit', {
      departureTimeMs: depMs,
      preferredVehicleTypes: ['tram'],
    });
    assert.ok(routes.length >= 1);
    assert.equal(routes[0].hasTransitLeg, true);
    assert.notEqual(routes[0].label, 'walk_only');
    assert.ok(routes[0].legs.some((l) => l.mode === 'tram'));
    assert.ok(routes[0].totalDurationMinutes < 100);
    assert.ok(routes[0].transfers <= 5);
  } finally {
    globalThis.fetch = originalFetch;
    clearZtmTransitCaches();
    if (prevProxy === undefined) delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
    else process.env.EXPO_PUBLIC_ZTM_PROXY_URL = prevProxy;
  }
});

test('findMultiTransferItineraries supports 1..5 transfers and respects maxTransfers cap', () => {
  // Build a synthetic 6-line chain requiring exactly 5 transfers
  const lines = [];
  for (let i = 0; i < 6; i++) {
    lines.push({
      line: `T${i + 1}`,
      vehicleType: 'tram',
      color: '#E07A2F',
      avgMinutesPerStop: 2,
      stops: [
        { id: `n${i}`, name: `Stop ${i}`, coordinate: { latitude: 52.20, longitude: 21.00 + i * 0.01 } },
        { id: `n${i + 1}`, name: `Stop ${i + 1}`, coordinate: { latitude: 52.20, longitude: 21.00 + (i + 1) * 0.01 } },
      ],
    });
  }

  const origin = { latitude: 52.20, longitude: 21.00 };
  const dest = { latitude: 52.20, longitude: 21.06 };

  // With maxTransfers = 4, destination is unreachable
  const capped4 = findMultiTransferItineraries(origin, dest, lines, {
    maxTransfers: 4,
    maxAccessWalkKm: 0.2,
    maxTransferWalkKm: 0.05,
  });
  assert.equal(capped4.length, 0);

  // With maxTransfers = 5, finds exact 5-transfer chain T1->T2->T3->T4->T5->T6
  const capped5 = findMultiTransferItineraries(origin, dest, lines, {
    maxTransfers: 5,
    maxAccessWalkKm: 0.2,
    maxTransferWalkKm: 0.05,
  });
  assert.equal(capped5.length, 1);
  assert.equal(capped5[0].transfers, 5);
  assert.deepEqual(
    capped5[0].legs.map((l) => l.line),
    ['T1', 'T2', 'T3', 'T4', 'T5', 'T6']
  );

  // Also test 1-transfer sub-trip (T1->T2)
  const oneTransfer = findMultiTransferItineraries(origin, { latitude: 52.20, longitude: 21.02 }, lines, {
    maxTransfers: 5,
    maxAccessWalkKm: 0.2,
    maxTransferWalkKm: 0.05,
  });
  assert.equal(oneTransfer[0].transfers, 1);
});

test('planRoutes calls proxy /v1/plan when EXPO_PUBLIC_ZTM_PROXY_URL is configured and attaches WTP alerts', async () => {
  const originalFetch = globalThis.fetch;
  const prevProxy = process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  process.env.EXPO_PUBLIC_ZTM_PROXY_URL = 'https://proxy.warsaw.example.com';
  clearZtmTransitCaches();
  let calledPlanUrl = '';

  try {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('/v1/plan')) {
        calledPlanUrl = url;
        return new Response(
          JSON.stringify({
            gtfsLoaded: true,
            isLive: true,
            routes: [
              {
                id: 'gtfs-17-4',
                mode: 'transit',
                label: 'fastest',
                hasTransitLeg: true,
                hasLiveSchedule: true,
                badges: ['17', '4'],
                totalDurationMinutes: 31,
                totalDistanceKm: 11.4,
                departureTime: '2026-12-21T10:00:00Z',
                arrivalTime: '2026-12-21T10:31:00Z',
                nextDepartureInMinutes: 4,
                transfers: 1,
                walkingMinutes: 5,
                delayMinutes: 2,
                status: 'delayed',
                isLive: true,
                dataSource: 'ztm_proxy_live',
                legs: [
                  {
                    id: 'leg-17',
                    mode: 'tram',
                    line: '17',
                    vehicleType: 'tram',
                    color: '#E07A2F',
                    fromName: 'Młociny',
                    toName: 'Centrum',
                    fromCoord: { latitude: 52.2907, longitude: 20.9293 },
                    toCoord: { latitude: 52.2304, longitude: 21.0106 },
                    distanceKm: 7.5,
                    durationMinutes: 20,
                    etaMinutes: 4,
                    delayMinutes: 2,
                    status: 'delayed',
                    isLive: true,
                    dataSource: 'ztm_proxy_live',
                    coordinates: [
                      { latitude: 52.2907, longitude: 20.9293 },
                      { latitude: 52.2304, longitude: 21.0106 },
                    ],
                    alerts: [],
                  },
                ],
                steps: [],
                alerts: [],
                warnings: [],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('wtp.waw.pl')) {
        return new Response(
          JSON.stringify([
            {
              id: 909,
              link: 'https://www.wtp.waw.pl/utrudnienia/909/',
              title: { rendered: 'Utrudnienia tramwajów linii 17' },
              content: { rendered: '<p>Opóźnienia.</p>' },
              line_number: [],
              meta: { _ztm_is_archived: '' },
            },
          ]),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const routes = await planRoutes(
      { latitude: 52.2907, longitude: 20.9293 },
      { latitude: 52.2122, longitude: 21.0285 },
      'transit',
      { preferredVehicleTypes: ['tram'], maxOptions: 6 }
    );
    assert.ok(calledPlanUrl.startsWith('https://proxy.warsaw.example.com/v1/plan?'));
    assert.ok(calledPlanUrl.includes('types=tram'));
    assert.ok(calledPlanUrl.includes('maxTransfers=5'));
    assert.equal(routes.length, 1);
    assert.equal(routes[0].id, 'gtfs-17-4');
    assert.equal(routes[0].isLive, true);
    assert.equal(routes[0].hasLiveSchedule, true);
    assert.equal(routes[0].delayMinutes, 2);
    assert.equal(routes[0].alerts.length, 1);
    assert.equal(routes[0].alerts[0].id, 909);
  } finally {
    globalThis.fetch = originalFetch;
    clearZtmTransitCaches();
    if (prevProxy === undefined) delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
    else process.env.EXPO_PUBLIC_ZTM_PROXY_URL = prevProxy;
  }
});

test('planRoutes respects caller AbortSignal', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => planRoutes(CENTRUM, DWORZEC_WILENSKI, 'transit', { signal: controller.signal }),
    (err) => err instanceof Error && err.name === 'AbortError'
  );
});
