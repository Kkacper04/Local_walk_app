import test from 'node:test';
import assert from 'node:assert/strict';

import {
  fetchRoutedLoop,
  fetchRoutedPath,
  RoutingError,
} from '../src/services/osrm.ts';

const START = { latitude: 52.2297, longitude: 21.0122 };
const WP1 = { latitude: 52.235, longitude: 21.02 };
const END = { latitude: 52.24, longitude: 21.03 };

test('fetchRoutedLoop requests steps=true, parses RouteStep maneuvers, and handles fetchRoutedPath', async () => {
  const originalFetch = globalThis.fetch;
  const urls = [];

  try {
    globalThis.fetch = async (input) => {
      urls.push(String(input));
      return new Response(
        JSON.stringify({
          code: 'Ok',
          routes: [
            {
              distance: 3200,
              geometry: {
                coordinates: [
                  [21.0122, 52.2297],
                  [21.02, 52.235],
                  [21.03, 52.24],
                ],
              },
              legs: [
                {
                  steps: [
                    {
                      name: 'Marszałkowska',
                      distance: 450,
                      maneuver: { type: 'depart', modifier: 'straight', location: [21.0122, 52.2297] },
                    },
                    {
                      name: 'Świętokrzyska',
                      distance: 800,
                      maneuver: { type: 'turn', modifier: 'right', location: [21.02, 52.235] },
                    },
                  ],
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const loopRes = await fetchRoutedLoop(START, [WP1], 'foot');
    assert.ok(urls[0].includes('steps=true'));
    assert.ok(urls[0].includes(`${START.longitude},${START.latitude};${WP1.longitude},${WP1.latitude};${START.longitude},${START.latitude}`));
    assert.equal(loopRes.distanceKm, 3.2);
    assert.equal(loopRes.coordinates.length, 3);
    assert.equal(loopRes.steps?.length, 2);
    assert.deepEqual(loopRes.steps?.[1], {
      maneuverType: 'turn',
      modifier: 'right',
      streetName: 'Świętokrzyska',
      distanceMeters: 800,
      coordinate: { latitude: 52.235, longitude: 21.02 },
    });

    const pathRes = await fetchRoutedPath(START, END, [WP1], 'bicycle');
    assert.ok(urls[1].includes('routed-bike/route/v1/bicycle'));
    assert.ok(urls[1].includes(`${START.longitude},${START.latitude};${WP1.longitude},${WP1.latitude};${END.longitude},${END.latitude}`));
    assert.equal(pathRes.steps?.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchRoutedLoop retries without bearings ONLY on non-Ok code and retries once on HTTP 502', async () => {
  const originalFetch = globalThis.fetch;

  try {
    // 1. Bearings fallback on OSRM non-Ok code
    const bearingCalls = [];
    globalThis.fetch = async (input) => {
      const url = String(input);
      bearingCalls.push(url);
      if (url.includes('bearings=')) {
        return new Response(JSON.stringify({ code: 'NoRoute', message: 'Impossible bearing' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          code: 'Ok',
          routes: [
            {
              distance: 2000,
              geometry: { coordinates: [[21.0122, 52.2297], [21.02, 52.235]] },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const res = await fetchRoutedLoop(START, [WP1], 'foot', '0,45;;');
    assert.equal(bearingCalls.length, 2);
    assert.ok(bearingCalls[0].includes('bearings='));
    assert.ok(!bearingCalls[1].includes('bearings='));
    assert.equal(res.distanceKm, 2);

    // 2. HTTP 502 transient retry succeeds on 2nd attempt (and does NOT drop bearings on 502)
    let calls502 = 0;
    globalThis.fetch = async (input) => {
      calls502++;
      if (calls502 === 1) {
        return new Response('Bad Gateway', { status: 502 });
      }
      assert.ok(String(input).includes('bearings='));
      return new Response(
        JSON.stringify({
          code: 'Ok',
          routes: [{ distance: 1500, geometry: { coordinates: [[21.01, 52.22], [21.02, 52.23]] } }],
        }),
        { status: 200 }
      );
    };

    const retryRes = await fetchRoutedLoop(START, [WP1], 'foot', '0,45;;');
    assert.equal(calls502, 2);
    assert.equal(retryRes.distanceKm, 1.5);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchRoutedLoop throws typed RoutingError codes and respects caller AbortSignal', async () => {
  const originalFetch = globalThis.fetch;

  try {
    globalThis.fetch = async () => new Response('Too Many Requests', { status: 429 });
    await assert.rejects(
      () => fetchRoutedLoop(START, [WP1], 'foot', '0,45;;'),
      (err) => err instanceof RoutingError && err.code === 'RATE_LIMITED'
    );

    globalThis.fetch = async () => new Response('Server Error', { status: 500 });
    await assert.rejects(
      () => fetchRoutedLoop(START, [WP1], 'foot'),
      (err) => err instanceof RoutingError && err.code === 'SERVER_ERROR'
    );

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ code: 'NoRoute' }), { status: 200 });
    await assert.rejects(
      () => fetchRoutedLoop(START, [WP1], 'foot'),
      (err) => err instanceof RoutingError && err.code === 'NO_ROUTE'
    );

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () => fetchRoutedLoop(START, [WP1], 'foot', undefined, controller.signal),
      (err) => err instanceof Error && err.name === 'AbortError' && !(err instanceof RoutingError)
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
