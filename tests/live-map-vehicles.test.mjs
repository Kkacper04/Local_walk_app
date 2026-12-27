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
  LIVE_MAP_FILTERS,
  buildLiveVehiclesGeoJson,
  buildMetroNetworkGeoJson,
  buildRoutesGeoJSON,
  filterLiveVehiclesByMode,
  getLiveVehicleIconName,
  interpolateLiveVehicles,
  stepDeadReckonedVehicles,
  updateVehicleMotionStates,
} = await import('../src/utils/navigationHelpers.ts');

const {
  clearZtmTransitCaches,
  fetchLiveVehicles,
  hasConfiguredLiveApi,
  parseWarsawUmVehicles,
  setRuntimeWarsawApiKey,
  setRuntimeZtmProxyUrl,
} = await import('../src/services/ztmTransit.ts');

const SAMPLE_VEHICLES = [
  {
    id: 'um-tram-3112',
    line: '9',
    vehicleType: 'tram',
    coordinate: { latitude: 52.2304, longitude: 21.0106 },
    heading: -45,
    label: '3112',
    brigade: '4',
    delayMinutes: null,
    status: 'live_gps',
    updatedAt: '2026-12-27T12:00:00.000Z',
    dataSource: 'warsaw_um_api_live',
  },
  {
    id: 'um-bus-6317',
    line: '116',
    vehicleType: 'bus',
    coordinate: { latitude: 52.235, longitude: 21.015 },
    heading: 405.4,
    label: '6317',
    brigade: '012',
    delayMinutes: 3,
    status: 'delayed',
    updatedAt: '2026-12-27T12:00:10.000Z',
    dataSource: 'ztm_proxy_live',
  },
  {
    id: 'skm-s1-1',
    line: 'S1',
    vehicleType: 'skm',
    coordinate: { latitude: 52.2289, longitude: 21.0033 },
    label: '401',
    delayMinutes: null,
    updatedAt: '2026-12-27T12:00:15.000Z',
    dataSource: 'gtfs_rt_mkuran_live',
  },
];

test('LIVE_MAP_FILTERS exposes all, tram, bus, metro in order', () => {
  assert.deepEqual([...LIVE_MAP_FILTERS], ['all', 'tram', 'bus', 'metro']);
});

test('filterLiveVehiclesByMode isolates tram, bus, metro, rail, and all cleanly', () => {
  assert.equal(filterLiveVehiclesByMode(SAMPLE_VEHICLES, 'all').length, 3);

  const trams = filterLiveVehiclesByMode(SAMPLE_VEHICLES, 'tram');
  assert.equal(trams.length, 1);
  assert.equal(trams[0].vehicleType, 'tram');
  assert.equal(trams[0].line, '9');

  const buses = filterLiveVehiclesByMode(SAMPLE_VEHICLES, 'bus');
  assert.equal(buses.length, 1);
  assert.equal(buses[0].vehicleType, 'bus');
  assert.equal(buses[0].line, '116');

  // Metro mode must NOT leak buses or trams
  const metro = filterLiveVehiclesByMode(SAMPLE_VEHICLES, 'metro');
  assert.equal(metro.length, 0);

  const rail = filterLiveVehiclesByMode(SAMPLE_VEHICLES, 'rail');
  assert.equal(rail.length, 1);
  assert.equal(rail[0].vehicleType, 'skm');

  assert.deepEqual(filterLiveVehiclesByMode([], 'tram'), []);
});

test('getLiveVehicleIconName always returns a registered MapLibre image key', () => {
  const registered = new Set(['transit-tram', 'transit-bus', 'transit-metro']);
  for (const vt of ['tram', 'bus', 'metro', 'skm', 'wkd']) {
    const key = getLiveVehicleIconName(vt);
    assert.ok(registered.has(key), `Unregistered icon key for ${vt}: ${key}`);
  }
  assert.equal(getLiveVehicleIconName('tram'), 'transit-tram');
  assert.equal(getLiveVehicleIconName('bus'), 'transit-bus');
  assert.equal(getLiveVehicleIconName('metro'), 'transit-metro');
});

test('buildLiveVehiclesGeoJson supports mode filter, selectedVehicleId, heading normalization, brigade, and invalid coord dropping', () => {
  const withBad = [
    ...SAMPLE_VEHICLES,
    {
      id: 'bad-coord',
      line: '17',
      vehicleType: 'tram',
      coordinate: { latitude: 120, longitude: 21.0 },
      updatedAt: '2026-12-27T12:00:00.000Z',
      dataSource: 'warsaw_um_api_live',
    },
    {
      id: 'nan-heading',
      line: '33',
      vehicleType: 'tram',
      coordinate: { latitude: 52.24, longitude: 21.0 },
      heading: Number.NaN,
      brigade: '   7A   ',
      delayMinutes: null,
      updatedAt: '2026-12-27T12:00:00.000Z',
      dataSource: 'warsaw_um_api_live',
    },
  ];

  // Tram filter drops bus, skm, and bad-coord
  const tramGeo = buildLiveVehiclesGeoJson(withBad, {
    filter: 'tram',
    selectedVehicleId: 'um-tram-3112',
  });
  assert.equal(tramGeo.features.length, 2);

  const f0 = tramGeo.features[0].properties;
  assert.equal(f0.id, 'um-tram-3112');
  assert.equal(f0.iconName, 'transit-tram');
  assert.equal(f0.brigade, '4');
  assert.equal(f0.heading, 315); // -45 normalized to 315
  assert.equal(f0.hasHeading, 1);
  assert.equal(f0.selected, 1);
  assert.equal(f0.delayMinutes, null);
  assert.equal(f0.status, null);

  const f1 = tramGeo.features[1].properties;
  assert.equal(f1.id, 'nan-heading');
  assert.equal(f1.brigade, '7A');
  assert.equal(f1.heading, null);
  assert.equal(f1.hasHeading, 0);
  assert.equal(f1.selected, 0);

  // Bus filter normalizes >360 heading and preserves real delay
  const busGeo = buildLiveVehiclesGeoJson(withBad, { filter: 'bus' });
  assert.equal(busGeo.features.length, 1);
  assert.equal(busGeo.features[0].properties.iconName, 'transit-bus');
  assert.equal(busGeo.features[0].properties.heading, 45);
  assert.equal(busGeo.features[0].properties.hasHeading, 1);
  assert.equal(busGeo.features[0].properties.brigade, '012');
  assert.equal(busGeo.features[0].properties.delayMinutes, 3);
  assert.equal(busGeo.features[0].properties.status, 'delayed');

  // Metro filter returns empty collection when only surface vehicles are present
  const metroGeo = buildLiveVehiclesGeoJson(withBad, { filter: 'metro' });
  assert.equal(metroGeo.features.length, 0);
});

test('buildMetroNetworkGeoJson builds M1/M2 lines, merges Świętokrzyska transfer hub, and tracks selectedStationId', () => {
  const base = buildMetroNetworkGeoJson();
  assert.equal(base.lines.features.length, 2);
  const lineIds = base.lines.features.map((f) => f.properties.id).sort();
  assert.deepEqual(lineIds, ['M1', 'M2']);

  for (const line of base.lines.features) {
    assert.equal(line.geometry.type, 'LineString');
    assert.ok(line.geometry.coordinates.length >= 10);
  }

  const swietokrzyska = base.stations.features.filter(
    (f) => f.properties.name.toLowerCase() === 'świętokrzyska'
  );
  assert.equal(swietokrzyska.length, 1, 'Świętokrzyska should be merged into one transfer station');
  assert.equal(swietokrzyska[0].properties.isTransfer, 1);
  assert.equal(swietokrzyska[0].properties.line, 'M1 · M2');
  assert.equal(swietokrzyska[0].properties.iconName, 'transit-metro');
  assert.equal(swietokrzyska[0].properties.selected, 0);

  const selectedId = swietokrzyska[0].properties.id;
  const withSelected = buildMetroNetworkGeoJson(selectedId);
  const selectedStations = withSelected.stations.features.filter(
    (f) => f.properties.selected === 1
  );
  assert.equal(selectedStations.length, 1);
  assert.equal(selectedStations[0].properties.id, selectedId);
});

test('buildRoutesGeoJSON attaches mode and line to transit stop features', () => {
  const routes = [
    {
      id: 'r-tram',
      mode: 'transit',
      label: 'fastest',
      badges: ['9'],
      totalDurationMinutes: 10,
      totalDistanceKm: 2.1,
      departureTime: '2026-12-27T12:00:00.000Z',
      arrivalTime: '2026-12-27T12:10:00.000Z',
      nextDepartureInMinutes: 2,
      transfers: 0,
      walkingMinutes: 2,
      delayMinutes: null,
      status: 'scheduled',
      isLive: false,
      dataSource: 'warsaw_schedule_estimate',
      legs: [
        {
          id: 'leg-1',
          mode: 'tram',
          line: '9',
          color: '#D97706',
          fromName: 'Centrum',
          toName: 'Rondo Waszyngtona',
          fromCoord: { latitude: 52.2304, longitude: 21.0106 },
          toCoord: { latitude: 52.2389, longitude: 21.0504 },
          distanceKm: 2.1,
          durationMinutes: 8,
          delayMinutes: null,
          status: 'scheduled',
          isLive: false,
          dataSource: 'warsaw_schedule_estimate',
          coordinates: [
            { latitude: 52.2304, longitude: 21.0106 },
            { latitude: 52.2389, longitude: 21.0504 },
          ],
          alerts: [],
        },
      ],
      steps: [],
      alerts: [],
      warnings: [],
    },
  ];
  const geo = buildRoutesGeoJSON(routes, 'r-tram');
  assert.equal(geo.stops.features.length, 2);
  for (const st of geo.stops.features) {
    assert.equal(st.properties.mode, 'tram');
    assert.equal(st.properties.line, '9');
  }
});

test('parseWarsawUmVehicles preserves brigade and omits empty brigade', () => {
  const nowMs = Date.parse('2026-12-27T12:00:00.000Z');
  const parsed = parseWarsawUmVehicles(
    {
      result: [
        {
          Lines: '17',
          Lat: 52.2304,
          Lon: 21.0106,
          VehicleNumber: '3112',
          Brigade: '05',
          Time: '2026-12-27 11:59:45',
        },
        {
          Lines: '116',
          Lat: 52.235,
          Lon: 21.015,
          VehicleNumber: '6317',
          Brigade: '   ',
          Time: '2026-12-27 11:59:45',
        },
      ],
    },
    'bus',
    nowMs
  );
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.vehicles[0].brigade, '05');
    assert.equal(parsed.vehicles[0].vehicleType, 'tram');
    assert.equal(parsed.vehicles[1].brigade, undefined);
    assert.equal(parsed.vehicles[1].vehicleType, 'bus');
  }
});

test('fetchLiveVehicles filters by vehicleType / vehicleTypes and never fabricates GPS when offline/unconfigured', async () => {
  const originalFetch = globalThis.fetch;
  try {
    clearZtmTransitCaches();
    setRuntimeWarsawApiKey(null);
    setRuntimeZtmProxyUrl(null);
    assert.equal(hasConfiguredLiveApi(), false);

    // 1. Offline/unconfigured: MUST return empty, zero fake GPS positions
    globalThis.fetch = async () => new Response('Unavailable', { status: 503 });
    const offlineRes = await fetchLiveVehicles({
      near: { latitude: 52.2304, longitude: 21.0106 },
      radiusKm: 4,
      forceRefresh: true,
    });
    assert.equal(offlineRes.isLive, false);
    assert.deepEqual(offlineRes.vehicles, []);

    // 2. Configured runtime API key: mode filtering works cleanly
    setRuntimeWarsawApiKey('123e4567-e89b-12d3-a456-426614174000');
    assert.equal(hasConfiguredLiveApi(), true);

    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('type=1')) {
        return new Response(
          JSON.stringify({
            result: [
              { Lines: '116', Lat: 52.2305, Lon: 21.011, VehicleNumber: '6317', Brigade: '1', Time: nowStr },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.includes('type=2')) {
        return new Response(
          JSON.stringify({
            result: [
              { Lines: '9', Lat: 52.2312, Lon: 21.0125, VehicleNumber: '3112', Brigade: '4', Time: nowStr },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    };

    const onlyTrams = await fetchLiveVehicles({
      vehicleType: 'tram',
      near: { latitude: 52.2304, longitude: 21.0106 },
      radiusKm: 5,
      forceRefresh: true,
    });
    assert.equal(onlyTrams.isLive, true);
    assert.equal(onlyTrams.vehicles.length, 1);
    assert.equal(onlyTrams.vehicles[0].vehicleType, 'tram');
    assert.equal(onlyTrams.vehicles[0].brigade, '4');

    const onlyBuses = await fetchLiveVehicles({
      vehicleTypes: ['bus'],
      near: { latitude: 52.2304, longitude: 21.0106 },
      radiusKm: 5,
    });
    assert.equal(onlyBuses.isLive, true);
    assert.equal(onlyBuses.vehicles.length, 1);
    assert.equal(onlyBuses.vehicles[0].vehicleType, 'bus');
    assert.equal(onlyBuses.vehicles[0].brigade, '1');

    const metroFeed = await fetchLiveVehicles({
      vehicleTypes: ['metro'],
      near: { latitude: 52.2304, longitude: 21.0106 },
      radiusKm: 5,
    });
    assert.equal(metroFeed.vehicles.length, 0);

    // 3. Proxy URL also counts as configured live API
    setRuntimeWarsawApiKey(null);
    assert.equal(hasConfiguredLiveApi(), false);
    setRuntimeZtmProxyUrl('https://ztm-proxy.example.com');
    assert.equal(hasConfiguredLiveApi(), true);
  } finally {
    setRuntimeWarsawApiKey(null);
    setRuntimeZtmProxyUrl(null);
    clearZtmTransitCaches();
    globalThis.fetch = originalFetch;
  }
});

test('interpolateLiveVehicles eases vehicle coordinates smoothly and snaps large jumps', () => {
  const prev = {
    t1: { latitude: 52.2300, longitude: 21.0100 },
    t2: { latitude: 52.2300, longitude: 21.0100 },
  };
  const next = [
    {
      id: 't1',
      line: '17',
      vehicleType: 'tram',
      coordinate: { latitude: 52.2310, longitude: 21.0100 },
      delayMinutes: null,
      status: 'live_gps',
      updatedAt: new Date().toISOString(),
      dataSource: 'warsaw_um_api_live',
    },
    {
      id: 't2',
      line: '9',
      vehicleType: 'tram',
      // > 1.5 km jump -> should snap directly
      coordinate: { latitude: 52.2600, longitude: 21.0100 },
      delayMinutes: null,
      status: 'live_gps',
      updatedAt: new Date().toISOString(),
      dataSource: 'warsaw_um_api_live',
    },
  ];

  const mid = interpolateLiveVehicles(prev, next, 0.5);
  assert.ok(mid[0].coordinate.latitude > 52.2305 && mid[0].coordinate.latitude < 52.2310);
  assert.equal(mid[1].coordinate.latitude, 52.2600);

  const end = interpolateLiveVehicles(prev, next, 1);
  assert.equal(end[0].coordinate.latitude, 52.2310);
});

test('Dead-reckoning advances moving vehicles smoothly between 10s polls and snaps back on >45m GPS mismatch', () => {
  const t0 = 1_700_000_000_000;
  const vAtT0 = [
    {
      id: 't1',
      line: '17',
      vehicleType: 'tram',
      coordinate: { latitude: 52.2300, longitude: 21.0100 },
      delayMinutes: null,
      status: 'live_gps',
      updatedAt: new Date(t0).toISOString(),
      dataSource: 'warsaw_um_api_live',
    },
  ];
  const s0 = updateVehicleMotionStates({}, vAtT0, t0);
  assert.equal(s0.t1.speedMps, 0);

  // 10s later: moved ~111m North (~11.1 m/s)
  const t1 = t0 + 10_000;
  const vAtT1 = [{ ...vAtT0[0], coordinate: { latitude: 52.2310, longitude: 21.0100 } }];
  const s1 = updateVehicleMotionStates(s0, vAtT1, t1);
  assert.ok(s1.t1.speedMps > 5 && s1.t1.speedMps < 16);

  // At t1 + 5s: dead-reckoning smoothly advances north of 52.2310
  const midFrame = stepDeadReckonedVehicles(s1, vAtT1, t1 + 5_000);
  assert.ok(midFrame[0].coordinate.latitude > 52.2312 && midFrame[0].coordinate.latitude < 52.2320);

  // At t2 = t1 + 10s: vehicle actually stopped at red light (still at 52.2310) while displayed was 80m ahead (52.2318)
  const t2 = t1 + 10_000;
  const s2 = updateVehicleMotionStates(s1, vAtT1, t2);
  assert.equal(s2.t1.speedMps, 0); // stopped -> zero velocity

  const reconciled = stepDeadReckonedVehicles(s2, vAtT1, t2 + 50, {
    reconcileFromCoords: { t1: { latitude: 52.2318, longitude: 21.0100 } }, // ~89m ahead (>45m)
    reconcileProgress: 0.2,
  });
  // Must immediately snap back to actual GPS (52.2310) when mismatch > 45m!
  assert.equal(reconciled[0].coordinate.latitude, 52.2310);
});

test('TransitIcon3D contains no third-party vehicle brand trademarks', () => {
  const iconSource = fs.readFileSync(
    path.resolve('src/components/TransitIcon3D.tsx'),
    'utf8'
  );
  assert.doesNotMatch(
    iconSource,
    /\b(Solaris|Urbino|Škoda|Skoda|PESA|Swing|Varsovia)\b/i
  );
});
