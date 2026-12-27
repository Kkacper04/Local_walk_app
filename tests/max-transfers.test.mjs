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
  findMetroItineraries,
  planRoutes,
  MAX_SUPPORTED_TRANSFERS,
} = await import('../src/services/transitRouting.ts');

test('planRoutes strictly honors maxTransfers=0 for M1->M2 trip (no Świętokrzyska transfer)', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ code: 'NoRoute', routes: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    // Politechnika (M1) -> Rondo Daszyńskiego (M2) normally prefers M1->M2 transfer at Świętokrzyska
    const origin = { latitude: 52.2175, longitude: 21.0147 };
    const destination = { latitude: 52.2299, longitude: 20.9845 };

    const unrestricted = findMetroItineraries(origin, destination);
    assert.ok(
      unrestricted.some((c) => c.transfers === 1),
      'Expected M1->M2 trip to include a 1-transfer Metro candidate'
    );

    const directOnly = await planRoutes(origin, destination, 'transit', {
      includeAlerts: false,
      includeNearbyStops: false,
      preferredVehicleTypes: ['metro'],
      maxTransfers: 0,
    });

    const violating = directOnly.filter((r) => r.hasTransitLeg && r.transfers > 0);
    assert.equal(
      violating.length,
      0,
      `Expected zero transit routes with transfers > 0 when maxTransfers=0, got ${JSON.stringify(
        violating.map((r) => ({ id: r.id, transfers: r.transfers }))
      )}`
    );

    assert.equal(MAX_SUPPORTED_TRANSFERS, 5);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('planRoutes allows 1-transfer M1->M2 route when maxTransfers=1', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ code: 'NoRoute', routes: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const origin = { latitude: 52.2175, longitude: 21.0147 };
    const destination = { latitude: 52.2299, longitude: 20.9845 };

    const oneTransfer = await planRoutes(origin, destination, 'transit', {
      includeAlerts: false,
      includeNearbyStops: false,
      preferredVehicleTypes: ['metro'],
      maxTransfers: 1,
    });

    assert.ok(
      oneTransfer.some((r) => r.hasTransitLeg && r.transfers <= 1),
      'Expected at least one transit route with transfers <= 1'
    );
    assert.ok(
      oneTransfer.every((r) => !r.hasTransitLeg || r.transfers <= 1),
      'Expected every transit route to honor maxTransfers=1'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Centrum -> Natolin selects direct 0-transfer M1 and NEVER emits M1 -> M1 self-transfer', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('routed-foot')) {
        // Long full-trip walk (~11 km -> 130 min) vs short station access (~300m -> 4 min)
        const isFullWalk = u.includes('21.0106,52.2304;21.0575,52.1404');
        return new Response(
          JSON.stringify({
            code: 'Ok',
            routes: [
              {
                distance: isFullWalk ? 11200 : 350,
                duration: isFullWalk ? 7800 : 240,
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

    const routes = await planRoutes(
      { latitude: 52.2304, longitude: 21.0106 }, // Centrum
      { latitude: 52.1404, longitude: 21.0575 }, // Natolin
      'transit',
      {
        maxTransfers: 5,
        maxOptions: 6,
        includeAlerts: false,
        includeNearbyStops: false,
      }
    );

    const transitRoutes = routes.filter((r) => r.hasTransitLeg);
    assert.ok(transitRoutes.length >= 1);
    assert.equal(transitRoutes[0].transfers, 0);
    assert.equal(transitRoutes[0].label, 'fastest');

    for (const r of transitRoutes) {
      const seen = new Set();
      for (const leg of r.legs) {
        if (leg.mode === 'walk' || !leg.line) continue;
        const k = `${leg.mode}:${leg.line.toUpperCase()}`;
        assert.equal(seen.has(k), false, `Repeated line ${k} in route ${r.id}`);
        seen.add(k);
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
