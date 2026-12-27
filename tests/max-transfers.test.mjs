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
