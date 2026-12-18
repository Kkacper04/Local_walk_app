import test from 'node:test';
import assert from 'node:assert/strict';

import { parseWtpMetroAlerts } from '../src/services/metroAlerts.ts';
import { searchPlaces } from '../src/services/nominatim.ts';
import { planMetroReturnWalk } from '../src/services/routePlanner.ts';
import { RoutingError } from '../src/services/osrm.ts';
import {
  detectOverlapPercentage,
  generateLoopWaypoints,
  generateReturnWalkWaypoints,
  generateRiversideWaypoints,
  getDistanceKm,
} from '../src/utils/geo.ts';

test('parseWtpMetroAlerts safely ignores out-of-range and UTF-16 surrogate HTML entities', () => {
  const snapshot = parseWtpMetroAlerts([
    {
      id: 42,
      modified: '2026-12-18T10:00:00',
      title: {
        rendered: 'M1 Metro &#x999999; &#99999999; &#xD800; &#xDFFF; stacja Centrum &#243;w',
      },
      content: {
        rendered: '<p>Utrudnienia &#x10FFFF; ok &#9999999999; i &#55296; koniec.</p>',
      },
      excerpt: { rendered: '' },
      line_number: [10182],
    },
  ]);

  assert.equal(snapshot.allActive.length, 1);
  assert.ok(snapshot.allActive[0].title.includes('stacja Centrum ów'));
  assert.ok(!snapshot.allActive[0].title.includes('999999'));
  assert.ok(snapshot.allActive[0].summary.includes('koniec.'));
});

test('searchPlaces spaces concurrent calls by >= 1000ms using upfront slot reservation', async () => {
  const originalFetch = globalThis.fetch;
  const fetchTimestamps = [];

  try {
    globalThis.fetch = async () => {
      fetchTimestamps.push(Date.now());
      return new Response(
        JSON.stringify([
          { place_id: 1, lat: '52.23', lon: '21.01', display_name: 'Warszawa Centrum' },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const [first, second] = await Promise.all([
      searchPlaces('Centrum'),
      searchPlaces('Powisle'),
    ]);

    assert.equal(first.length, 1);
    assert.equal(second.length, 1);
    assert.equal(fetchTimestamps.length, 2);
    const deltaMs = fetchTimestamps[1] - fetchTimestamps[0];
    assert.ok(
      deltaMs >= 1000,
      `Expected concurrent Nominatim fetches to be spaced >= 1000ms, got ${deltaMs}ms`
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('planMetroReturnWalk orders riverside waypoints without zig-zag, retries midpoint on >25% deviation, and aborts cleanly on fallback', async () => {
  const fromCoord = { latitude: 52.22, longitude: 21.01 }; // South
  const toCoord = { latitude: 52.26, longitude: 21.01 }; // North
  const spine = [
    { latitude: 52.224, longitude: 21.03 }, // idx 0 (South)
    { latitude: 52.23, longitude: 21.03 }, // idx 1 (firstIdx ~25%)
    { latitude: 52.24, longitude: 21.03 }, // idx 2 (midpoint)
    { latitude: 52.25, longitude: 21.03 }, // idx 3 (secondIdx ~75%)
    { latitude: 52.256, longitude: 21.03 }, // idx 4 (North)
  ];
  const calls = [];

  const baseDeps = {
    generateLoopWaypoints,
    generateReturnWalkWaypoints,
    generateRiversideWaypoints,
    detectOverlapPercentage,
    getDistanceKm,
    discoverCorridor: async () => ({
      anchor: spine[0],
      promenadeAxisDeg: 0,
      spinePoints: spine,
      inlandReturnPoints: [],
      waterCenter: { latitude: 52.24, longitude: 21.035 },
      score: 100,
    }),
    snapBatch: async (wps) => wps,
  };

  // 1. Even with sideSign = -1, waypoints must progress South -> North (fromCoord -> spine[1] -> spine[3] -> toCoord)
  //    and when attempt 0 deviates >25%, retry once with midpoint waypoint (spine[2]).
  const res = await planMetroReturnWalk({
    fromCoord,
    toCoord,
    requestedKm: 6.0,
    preference: 'riverside',
    sideSign: -1,
    deps: {
      ...baseDeps,
      routePath: async (_from, _to, via) => {
        calls.push(via);
        const distKm = via.length === 2 ? 9.5 : 6.2; // 9.5km (>25% over 6km) -> midpoint retry hits 6.2km
        return {
          coordinates: [fromCoord, ...via, toCoord],
          distanceKm: distKm,
          durationMin: Math.round((distKm / 5) * 60),
        };
      },
    },
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].length, 2);
  assert.ok(
    calls[0][0].latitude < calls[0][1].latitude,
    `Expected South->North non-zigzag order regardless of sideSign=-1, got ${JSON.stringify(calls[0])}`
  );
  assert.equal(calls[1].length, 1);
  assert.deepEqual(calls[1][0], spine[2]);
  assert.equal(res.result.distanceKm, 6.2);

  // 2. Abort triggered during NO_ROUTE direct fallback throws Request aborted
  const controller = new AbortController();
  await assert.rejects(
    () =>
      planMetroReturnWalk({
        fromCoord,
        toCoord,
        requestedKm: 6.0,
        preference: 'riverside',
        sideSign: 1,
        signal: controller.signal,
        deps: {
          ...baseDeps,
          routePath: async (_from, _to, via) => {
            if (via.length > 0) {
              throw new RoutingError('NO_ROUTE', 'Blocked riverside');
            }
            controller.abort();
            return {
              coordinates: [fromCoord, toCoord],
              distanceKm: 4.5,
              durationMin: 54,
            };
          },
        },
      }),
    (err) => err instanceof Error && err.message === 'Request aborted'
  );
});
