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
  buildResolvedVehicleRoute,
  clearVehicleRouteCache,
  computeBearingDeg,
  fetchVehicleLineRoute,
  parseOverpassLineRoutes,
  resolveVehicleProgress,
  selectBestDirectionIndex,
} = await import('../src/services/vehicleRouteService.ts');

test('parseOverpassLineRoutes parses ordered stops, deduplicates adjacent stop/platform pairs, and stitches way geometry', () => {
  const raw = {
    elements: [
      { type: 'node', id: 1, lat: 52.2300, lon: 21.0100, tags: { name: 'Centrum' } },
      { type: 'node', id: 2, lat: 52.2301, lon: 21.0101, tags: { name: 'Centrum' } },
      { type: 'node', id: 3, lat: 52.2350, lon: 21.0080, tags: { name: 'Świętokrzyska' } },
      { type: 'node', id: 4, lat: 52.2449, lon: 21.0012, tags: { name: 'Ratusz Arsenał' } },
      { type: 'way', id: 10, nodes: [1, 3] },
      { type: 'way', id: 11, nodes: [4, 3] }, // reversed way to verify stitching
      {
        type: 'relation',
        id: 100,
        tags: { type: 'route', route: 'tram', ref: '4', from: 'Wyścigi', to: 'Żerań Wschodni' },
        members: [
          { type: 'node', ref: 1, role: 'stop' },
          { type: 'node', ref: 2, role: 'platform' },
          { type: 'node', ref: 3, role: 'platform' },
          { type: 'node', ref: 4, role: 'stop' },
          { type: 'way', ref: 10, role: '' },
          { type: 'way', ref: 11, role: '' },
        ],
      },
    ],
  };

  const dirs = parseOverpassLineRoutes(raw, '4');
  assert.equal(dirs.length, 1);
  assert.equal(dirs[0].from, 'Wyścigi');
  assert.equal(dirs[0].to, 'Żerań Wschodni');
  assert.deepEqual(
    dirs[0].stops.map((s) => s.name),
    ['Centrum', 'Świętokrzyska', 'Ratusz Arsenał']
  );
  assert.equal(dirs[0].geometry.length, 3);
  assert.equal(dirs[0].geometry[2].latitude, 52.2449);
});

test('selectBestDirectionIndex and resolveVehicleProgress pick the heading-aligned direction and mark passed/next stops', () => {
  const northbound = {
    id: 'nb',
    from: 'Centrum',
    to: 'Metro Młociny',
    stops: [
      { id: 's1', name: 'Centrum', coordinate: { latitude: 52.2300, longitude: 21.0100 } },
      { id: 's2', name: 'Świętokrzyska', coordinate: { latitude: 52.2360, longitude: 21.0100 } },
      { id: 's3', name: 'Ratusz Arsenał', coordinate: { latitude: 52.2440, longitude: 21.0100 } },
    ],
    geometry: [],
  };
  const southbound = {
    id: 'sb',
    from: 'Metro Młociny',
    to: 'Centrum',
    stops: [...northbound.stops].reverse(),
    geometry: [],
  };

  // Vehicle between s1 and s2 heading North (~0 deg)
  const vehCoord = { latitude: 52.2325, longitude: 21.0100 };
  const bearingNorth = computeBearingDeg(
    { latitude: 52.2310, longitude: 21.0100 },
    vehCoord
  );
  assert.ok(bearingNorth < 5 || bearingNorth > 355);

  const nbIdx = selectBestDirectionIndex(vehCoord, [northbound, southbound], bearingNorth);
  assert.equal(nbIdx, 0);

  const sbIdx = selectBestDirectionIndex(vehCoord, [northbound, southbound], 180);
  assert.equal(sbIdx, 1);

  const prog = resolveVehicleProgress(vehCoord, northbound, bearingNorth, 'tram', Date.UTC(2026, 11, 27, 14, 0, 0));
  assert.equal(prog.nextStopIndex, 1);
  assert.equal(prog.stops[0].passed, true);
  assert.equal(prog.stops[0].etaMinutes, undefined);
  assert.equal(prog.stops[1].isNext, true);
  assert.equal(typeof prog.stops[1].etaMinutes, 'number');
  assert.match(prog.stops[1].etaClock ?? '', /^\d{2}:\d{2}$/);
  assert.equal(prog.stops[2].passed, false);
  assert.ok((prog.stops[2].etaMinutes ?? 0) >= (prog.stops[1].etaMinutes ?? 0));
  assert.equal(prog.etaToTerminusMinutes, prog.stops[2].etaMinutes);
  assert.equal(prog.remainingStops, 2);

  // Direction flip helper
  const flipped = buildResolvedVehicleRoute(
    '17',
    'tram',
    vehCoord,
    [northbound, southbound],
    'overpass_osm',
    1,
    180
  );
  assert.equal(flipped?.headsign, 'Centrum');
  assert.equal(flipped?.directionCount, 2);
});

test('fetchVehicleLineRoute falls back to curated Warsaw tram network when Overpass fails', async () => {
  const originalFetch = globalThis.fetch;
  try {
    clearVehicleRouteCache();
    globalThis.fetch = async () => new Response('Unavailable', { status: 503 });

    const route = await fetchVehicleLineRoute({
      line: '17',
      vehicleType: 'tram',
      coordinate: { latitude: 52.2330, longitude: 20.9985 },
      heading: 0,
    });

    assert.ok(route !== null);
    assert.equal(route.source, 'curated_tram_network');
    assert.ok(route.stops.length >= 5);
    assert.equal(route.directionCount, 2);
    assert.ok(route.headsign.length > 0);
  } finally {
    clearVehicleRouteCache();
    globalThis.fetch = originalFetch;
  }
});
