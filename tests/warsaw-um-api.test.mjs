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
  normalizeWarsawApiKey,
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
  assert.equal(isSafeWarsawApiKey('abc12345.def67890=='), true);
});

test('normalizeWarsawApiKey handles dane.um.warszawa.pl success URLs, invisible chars, line breaks, and hyphen spaces', () => {
  assert.equal(
    normalizeWarsawApiKey('https://dane.um.warszawa.pl/pl/key-api/success?key=123e4567-e89b-12d3-a456-426614174000'),
    '123e4567-e89b-12d3-a456-426614174000'
  );
  assert.equal(
    normalizeWarsawApiKey('dane.um.warszawa.pl/pl/key-api/success?key=123e4567-e89b-12d3-a456-426614174000&foo=bar'),
    '123e4567-e89b-12d3-a456-426614174000'
  );
  assert.equal(
    normalizeWarsawApiKey('Twój klucz API: 123e4567-e89b-12d3-a456-426614174000'),
    '123e4567-e89b-12d3-a456-426614174000'
  );
  assert.equal(
    normalizeWarsawApiKey('\uFEFF\u200B123e4567 - e89b - 12d3 - a456 - 426614174000\u00A0\n'),
    '123e4567-e89b-12d3-a456-426614174000'
  );
  assert.equal(
    normalizeWarsawApiKey('key=123e4567-e89b-12d3-a456-426614174000'),
    '123e4567-e89b-12d3-a456-426614174000'
  );
  const fakeJwt =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
    'eyJqdGkiOiJGYWtlVGVzdFRva2VuXzEyMzQ1Njc4OTBfYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoiLCJpYXQiOjE3OTAwMDAwMDB9.' +
    'FakeSignatureSegment_1234567890abcdef_ABCDEF0123456789';
  assert.ok(fakeJwt.length > 128);
  assert.equal(isSafeWarsawApiKey(fakeJwt), true);
  assert.equal(
    normalizeWarsawApiKey(`https://dane.um.warszawa.pl/pl/key-api/success?key=${fakeJwt}`),
    fakeJwt
  );
  assert.equal(normalizeWarsawApiKey('https://evil.example.com/?key=123e4567-e89b-12d3-a456-426614174000'), null);
  assert.equal(normalizeWarsawApiKey('abc12345&type=2'), null);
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

test('dane.um.warszawa.pl JWT keys use POST get_ztm_lokalizacja_pojazdow with raw Authorization header and top-level array', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  const fakeJwt =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
    'eyJqdGkiOiJGYWtlVGVzdFRva2VuXzEyMzQ1Njc4OTBfYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoiLCJpYXQiOjE3OTAwMDAwMDB9.' +
    'FakeSignatureSegment_1234567890abcdef_ABCDEF0123456789';
  try {
    clearZtmTransitCaches();
    setRuntimeZtmProxyUrl(null);
    setRuntimeWarsawApiKey(`https://dane.um.warszawa.pl/pl/key-api/success?key=${fakeJwt}`);
    assert.equal(getConfiguredWarsawApiKey(), fakeJwt);

    const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19);
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), method: init?.method, headers: init?.headers, body: init?.body });
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      if (parsedBody.type === 1) {
        return new Response(
          JSON.stringify([
            { Lines: '115', Lat: 52.2305, Lon: 21.0110, VehicleNumber: '1001', Brigade: '1', Time: nowIso },
            { Lines: '518', Lat: 52.3250, Lon: 20.9600, VehicleNumber: '1002', Brigade: '3', Time: nowIso }, // Białołęka (~11 km)
            { Lines: '179', Lat: 52.1400, Lon: 21.0550, VehicleNumber: '1003', Brigade: '4', Time: nowIso }, // Ursynów (~10.5 km)
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify([
          { Lines: '17', Lat: 52.2315, Lon: 21.0120, VehicleNumber: '3101', Brigade: '2', Time: nowIso },
          { Lines: '2', Lat: 52.3180, Lon: 20.9550, VehicleNumber: '3102', Brigade: '5', Time: nowIso }, // Tarchomin (~10.5 km)
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const testRes = await testWarsawApiKey(`https://dane.um.warszawa.pl/pl/key-api/success?key=${fakeJwt}`);
    assert.equal(testRes.ok, true);
    assert.equal(testRes.vehicleCount, 3);

    const live = await fetchLiveVehicles({
      near: { latitude: 52.2304, longitude: 21.0106 },
      radiusKm: 35,
      maxCount: 2000,
      forceRefresh: true,
    });
    assert.equal(live.isLive, true);
    assert.equal(live.dataSource, 'warsaw_um_api_live');
    assert.equal(live.vehicles.length, 5);
    assert.ok(calls.every((c) => c.url === 'https://dane.um.warszawa.pl/api/action/get_ztm_lokalizacja_pojazdow'));
    assert.ok(calls.every((c) => c.method === 'POST'));
    assert.ok(calls.every((c) => c.headers?.Authorization === fakeJwt));
  } finally {
    setRuntimeWarsawApiKey(null);
    setRuntimeZtmProxyUrl(null);
    clearZtmTransitCaches();
    globalThis.fetch = originalFetch;
  }
});
