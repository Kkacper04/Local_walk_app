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
  clearZtmTransitCaches,
  fetchLiveVehicles,
  getConfiguredWarsawApiKey,
  getConfiguredZtmProxyUrl,
  isSafeWarsawApiKey,
  parseWarsawUmVehicles,
  setRuntimeWarsawApiKey,
  setRuntimeZtmProxyUrl,
  testWarsawApiKey,
} = await import('../src/services/ztmTransit.ts');

test('isSafeWarsawApiKey rejects short, whitespace, or URL-injection keys and accepts UUID/alnum keys', () => {
  assert.equal(isSafeWarsawApiKey('short'), false);
  assert.equal(isSafeWarsawApiKey('abc12345&type=2'), false);
  assert.equal(isSafeWarsawApiKey('abc12345 space'), false);
  assert.equal(isSafeWarsawApiKey(''), false);
  assert.equal(isSafeWarsawApiKey('123e4567-e89b-12d3-a456-426614174000'), true);
  assert.equal(isSafeWarsawApiKey('  my_valid-API_Key_99  '), true);
});

test('parseWarsawUmVehicles parses valid UM Warszawa JSON and rejects error strings', () => {
  const nowMs = Date.parse('2026-12-27T01:45:00.000Z');
  const invalid = parseWarsawUmVehicles(
    { result: 'Błędna metoda lub parametry wywołania' },
    'bus',
    nowMs
  );
  assert.equal(invalid.ok, false);

  const valid = parseWarsawUmVehicles(
    {
      result: [
        {
          Lines: '116',
          Lon: 21.0123,
          Lat: 52.2345,
          VehicleNumber: '6317',
          Brigade: '1',
          Time: '2026-12-27 01:44:30',
        },
        {
          Lines: '999',
          Lon: 10.0, // out of Warsaw bounds -> filtered out
          Lat: 40.0,
          VehicleNumber: '0000',
          Time: '2026-12-27 01:44:30',
        },
      ],
    },
    'bus',
    nowMs
  );

  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.vehicles.length, 1);
    assert.equal(valid.vehicles[0].line, '116');
    assert.equal(valid.vehicles[0].label, '6317');
    assert.equal(valid.vehicles[0].vehicleType, 'bus');
    assert.equal(valid.vehicles[0].dataSource, 'warsaw_um_api_live');
  }
});

test('fetchLiveVehicles uses user runtime UM Warszawa API key when configured and testWarsawApiKey validates live', async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls = [];
  try {
    clearZtmTransitCaches();
    setRuntimeZtmProxyUrl(null);
    setRuntimeWarsawApiKey('123e4567-e89b-12d3-a456-426614174000');
    assert.equal(getConfiguredWarsawApiKey(), '123e4567-e89b-12d3-a456-426614174000');

    const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19);
    globalThis.fetch = async (url) => {
      const urlStr = String(url);
      requestedUrls.push(urlStr);
      if (urlStr.includes('type=1')) {
        return new Response(
          JSON.stringify({
            result: [
              { Lines: '116', Lat: 52.2305, Lon: 21.0110, VehicleNumber: '6317', Time: nowIso },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('type=2')) {
        return new Response(
          JSON.stringify({
            result: [
              { Lines: '9', Lat: 52.2312, Lon: 21.0125, VehicleNumber: '3112', Time: nowIso },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    };

    const testRes = await testWarsawApiKey('123e4567-e89b-12d3-a456-426614174000');
    assert.equal(testRes.ok, true);
    assert.equal(testRes.vehicleCount, 1);

    const live = await fetchLiveVehicles({
      near: { latitude: 52.2304, longitude: 21.0106 },
      radiusKm: 5,
      forceRefresh: true,
    });

    assert.equal(live.isLive, true);
    assert.equal(live.dataSource, 'warsaw_um_api_live');
    assert.equal(live.vehicles.length, 2);
    assert.ok(requestedUrls.some((u) => u.includes('api.um.warszawa.pl') && u.includes('type=1')));
    assert.ok(requestedUrls.some((u) => u.includes('api.um.warszawa.pl') && u.includes('type=2')));

    // Runtime proxy override check
    setRuntimeZtmProxyUrl('https://my-ztm.example.com/');
    assert.equal(getConfiguredZtmProxyUrl(), 'https://my-ztm.example.com');
  } finally {
    setRuntimeWarsawApiKey(null);
    setRuntimeZtmProxyUrl(null);
    clearZtmTransitCaches();
    globalThis.fetch = originalFetch;
  }
});
