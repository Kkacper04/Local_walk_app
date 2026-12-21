import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

// Allow Node's native TS runner to resolve extensionless relative imports inside src/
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
  fetchStopDepartures,
  fetchSurfaceRouteGeometry,
  fetchWtpServiceAlerts,
  findNearbyTransitStops,
  findRailItineraries,
  getConfiguredZtmProxyUrl,
  isSafeProxyUrl,
  parseWtpServiceAlerts,
  ZTM_DATA_LIMITATIONS,
} = await import('../src/services/ztmTransit.ts');

const CENTRUM = { latitude: 52.2304, longitude: 21.0106 };

test('isSafeProxyUrl enforces strict HTTPS with no credentials, query, or fragment', () => {
  assert.equal(isSafeProxyUrl('https://ztm-proxy.example.com'), true);
  assert.equal(isSafeProxyUrl('https://ztm-proxy.example.com/api/'), true);
  assert.equal(isSafeProxyUrl('http://ztm-proxy.example.com'), false);
  assert.equal(isSafeProxyUrl('https://user:pass@ztm-proxy.example.com'), false);
  assert.equal(isSafeProxyUrl('https://ztm-proxy.example.com?token=abc'), false);
  assert.equal(isSafeProxyUrl('https://ztm-proxy.example.com#frag'), false);
  assert.equal(isSafeProxyUrl('javascript:alert(1)'), false);
  assert.equal(isSafeProxyUrl('https://bad host.example.com'), false);
  assert.equal(isSafeProxyUrl(''), false);
  assert.equal(isSafeProxyUrl(null), false);
});

test('getConfiguredZtmProxyUrl returns null for unset/http env and trims trailing slash for https', () => {
  const prev = process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  try {
    delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
    assert.equal(getConfiguredZtmProxyUrl(), null);

    process.env.EXPO_PUBLIC_ZTM_PROXY_URL = 'http://insecure.example.com';
    assert.equal(getConfiguredZtmProxyUrl(), null);

    process.env.EXPO_PUBLIC_ZTM_PROXY_URL = 'https://proxy.warsaw.example.com///';
    assert.equal(getConfiguredZtmProxyUrl(), 'https://proxy.warsaw.example.com');
  } finally {
    if (prev === undefined) delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
    else process.env.EXPO_PUBLIC_ZTM_PROXY_URL = prev;
  }
});

test('parseWtpServiceAlerts classifies metro, tram, bus, SKM, WKD, strips HTML and unsafe URLs', () => {
  const snapshot = parseWtpServiceAlerts(
    [
      {
        id: 1,
        link: 'https://www.wtp.waw.pl/utrudnienia/1/',
        title: { rendered: 'Utrudnienia w kursowaniu autobusów linii: 140, 156, 512.' },
        content: { rendered: '<p>Opóźnienia na trasie <strong>&bdquo;Marki&rdquo;</strong>.</p>' },
        line_number: [9577, 9592],
        meta: { _ztm_is_archived: '' },
      },
      {
        id: 2,
        link: 'http://unsafe.example.com/2',
        title: { rendered: 'Utrudnienia w kursowaniu tramwajów linii 17 i 33' },
        content: { rendered: '<script>alert(1)</script><p>Ruch wstrzymany &ndash; objazd.</p>' },
        line_number: [],
        meta: { _ztm_is_archived: '' },
      },
      {
        id: 3,
        link: 'https://www.wtp.waw.pl/utrudnienia/3/',
        title: { rendered: 'Utrudnienia SKM linii S2' },
        content: { rendered: '<p>Pociągi SKM kierowane przez Dworzec Centralny.</p>' },
        line_number: [9861],
        meta: { _ztm_is_archived: '' },
      },
      {
        id: 4,
        link: 'https://www.wtp.waw.pl/utrudnienia/4/',
        title: { rendered: 'Utrudnienia WKD' },
        content: { rendered: '<p>Zmiana rozkładu.</p>' },
        line_number: [9864],
        meta: { _ztm_is_archived: '' },
      },
      {
        id: 5,
        link: 'https://www.wtp.waw.pl/utrudnienia/5/',
        title: { rendered: 'Zakończone. Utrudnienia na linii M1.' },
        content: { rendered: '<p>Ruch przywrócony.</p>' },
        line_number: [10182],
        meta: { _ztm_is_archived: '1' },
      },
    ],
    1700000000000
  );

  assert.equal(snapshot.active.length, 4);
  assert.equal(snapshot.recentEnded.length, 1);
  assert.equal(snapshot.byVehicleType.bus.length, 1);
  assert.ok(snapshot.byVehicleType.bus[0].lines.includes('140'));
  assert.ok(snapshot.byVehicleType.bus[0].lines.includes('512'));
  assert.equal(snapshot.byVehicleType.bus[0].summary, 'Opóźnienia na trasie „Marki”.');
  assert.equal(snapshot.byVehicleType.tram.length, 1);
  assert.equal(snapshot.byVehicleType.tram[0].url, '');
  assert.ok(!snapshot.byVehicleType.tram[0].summary.includes('<script>'));
  assert.ok(snapshot.byVehicleType.tram[0].lines.includes('17'));
  assert.ok(snapshot.byVehicleType.tram[0].lines.includes('33'));
  assert.equal(snapshot.byVehicleType.skm.length, 1);
  assert.equal(snapshot.byVehicleType.wkd.length, 1);
  assert.equal(snapshot.recentEnded[0].isActive, false);
  assert.deepEqual(snapshot.recentEnded[0].lines, ['M1']);
});

test('parseWtpServiceAlerts handles malformed inputs gracefully', () => {
  const empty = parseWtpServiceAlerts({ unexpected: true });
  assert.equal(empty.active.length, 0);
  assert.equal(empty.recentEnded.length, 0);

  const filtered = parseWtpServiceAlerts([
    null,
    'bad',
    { id: 'not-a-number', title: { rendered: 'Skip' } },
    { id: 99, title: { rendered: '' } },
  ]);
  assert.equal(filtered.active.length, 0);
});

test('fetchWtpServiceAlerts caches, handles malformed JSON and HTTP errors with offlineFallback', async () => {
  const originalFetch = globalThis.fetch;
  clearZtmTransitCaches();
  let calls = 0;

  try {
    globalThis.fetch = async () => {
      calls++;
      return new Response(
        JSON.stringify([
          {
            id: 200,
            link: 'https://www.wtp.waw.pl/utrudnienia/200/',
            title: { rendered: 'Utrudnienia M2' },
            content: { rendered: '<p>Test</p>' },
            line_number: [10183],
            meta: { _ztm_is_archived: '' },
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const first = await fetchWtpServiceAlerts({ forceRefresh: true });
    assert.equal(calls, 1);
    assert.equal(first.active.length, 1);
    assert.equal(first.offlineFallback, undefined);

    const cached = await fetchWtpServiceAlerts();
    assert.equal(calls, 1);
    assert.equal(cached.active[0].id, 200);

    globalThis.fetch = async () => {
      calls++;
      return new Response('{broken json', { status: 200 });
    };
    const fallback = await fetchWtpServiceAlerts({ forceRefresh: true });
    assert.equal(calls, 2);
    assert.equal(fallback.offlineFallback, true);
    assert.equal(fallback.active[0].id, 200);
  } finally {
    globalThis.fetch = originalFetch;
    clearZtmTransitCaches();
  }
});

test('findNearbyTransitStops merges static Metro with Overpass and falls back cleanly when Overpass fails', async () => {
  const originalFetch = globalThis.fetch;
  clearZtmTransitCaches();

  try {
    // 1. Overpass returns bus + tram stops
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 1001,
              lat: 52.2308,
              lon: 21.0112,
              tags: { name: 'Centrum 01', highway: 'bus_stop', bus: 'yes', route_ref: '175;517' },
            },
            {
              type: 'node',
              id: 1002,
              lat: 52.2309,
              lon: 21.0109,
              tags: { name: 'Centrum 07', railway: 'tram_stop', tram: 'yes', route_ref: '9;22' },
            },
            {
              // Duplicate metro station should be ignored in favor of exact static coordinate
              type: 'node',
              id: 1003,
              lat: 52.2305,
              lon: 21.0106,
              tags: { name: 'Centrum', station: 'subway', subway: 'yes' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const stops = await findNearbyTransitStops(CENTRUM, { radiusMeters: 900, limit: 10 });
    assert.ok(stops.some((s) => s.source === 'metro_static' && s.name === 'Centrum'));
    assert.ok(stops.some((s) => s.source === 'overpass' && s.name === 'Centrum 01' && s.lines.includes('175')));
    assert.ok(stops.some((s) => s.source === 'overpass' && s.name === 'Centrum 07' && s.vehicleTypes.includes('tram')));
    // Świętokrzyska combined into single M1+M2 transfer stop
    const swiet = stops.find((s) => s.name === 'Świętokrzyska');
    assert.ok(swiet);
    assert.deepEqual(swiet.lines.sort(), ['M1', 'M2']);

    // 2. When Overpass fails completely, gracefully falls back to Metro stations
    clearZtmTransitCaches();
    globalThis.fetch = async () => {
      throw new Error('timeout');
    };
    const fallbackStops = await findNearbyTransitStops(CENTRUM, { radiusMeters: 900 });
    assert.ok(fallbackStops.length >= 2);
    assert.ok(fallbackStops.every((s) => s.source === 'metro_static'));
  } finally {
    globalThis.fetch = originalFetch;
    clearZtmTransitCaches();
  }
});

test('fetchStopDepartures returns ZERO hardcoded departures without proxy and uses real approaching live GPS vehicles', async () => {
  const prev = process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  const originalFetch = globalThis.fetch;

  const metroStop = {
    id: 'm1-centrum',
    name: 'Centrum',
    vehicleTypes: ['metro'],
    lines: ['M1'],
    coordinate: CENTRUM,
    distanceKm: 0.05,
    source: 'metro_static',
  };
  const busStop = {
    id: 'osm-centrum-01',
    name: 'Centrum 01',
    vehicleTypes: ['bus'],
    lines: ['175'],
    coordinate: CENTRUM,
    distanceKm: 0.05,
    source: 'overpass',
  };

  try {
    // 1. Offline / no vehicles approaching -> empty array, unavailable (NEVER fake headways!)
    clearZtmTransitCaches();
    globalThis.fetch = async () => new Response('offline', { status: 503 });
    const resEmpty = await fetchStopDepartures(metroStop, { maxCount: 3, nowMs: Date.parse('2026-12-21T07:30:00Z') });
    assert.equal(resEmpty.isLive, false);
    assert.equal(resEmpty.proxyConfigured, false);
    assert.equal(resEmpty.dataSource, 'unavailable');
    assert.deepEqual(resEmpty.departures, []);

    const vehiclesOffline = await fetchLiveVehicles({ line: '175' });
    assert.deepEqual(vehiclesOffline, { vehicles: [], isLive: false, feedTimestampMs: null });

    // 2. Live keyless mkuran.pl vehicles.pb -> real approaching bus GPS ETA with status: 'live_gps' and delayMinutes: null
    const nowSec = Math.floor(Date.now() / 1000);
    const ev = (n) => {
      const o = [];
      let v = BigInt(n);
      while (v >= 0x80n) { o.push(Number((v & 0x7fn) | 0x80n)); v >>= 7n; }
      o.push(Number(v));
      return o;
    };
    const eb = (f, b) => [...ev((f << 3) | 2), ...ev(b.length), ...b];
    const es = (f, s) => eb(f, Array.from(new TextEncoder().encode(s)));
    const ef = (f, val) => {
      const ab = new ArrayBuffer(4);
      new DataView(ab).setFloat32(0, val, true);
      return [...ev((f << 3) | 5), ...new Uint8Array(ab)];
    };
    const eu = (f, val) => [...ev((f << 3) | 0), ...ev(val)];
    const pb = new Uint8Array([
      ...eb(1, eu(3, nowSec)),
      ...eb(2, [
        ...es(1, 'V/175/3'),
        ...eb(4, [
          ...eb(2, [...ef(1, 52.23), ...ef(2, 21.01), ...ef(3, -90)]),
          ...eu(5, nowSec - 5),
          ...eb(8, [...es(1, 'V/175/3'), ...es(2, '4401')]),
        ]),
      ]),
    ]);
    clearZtmTransitCaches();
    globalThis.fetch = async (input) => {
      assert.ok(String(input).includes('mkuran.pl/gtfs/warsaw/vehicles.pb'));
      return new Response(pb, { status: 200 });
    };
    const liveKeyless = await fetchLiveVehicles({ line: '175', forceRefresh: true });
    assert.equal(liveKeyless.isLive, true);
    assert.equal(liveKeyless.dataSource, 'gtfs_rt_mkuran_live');
    assert.equal(liveKeyless.vehicles.length, 1);
    assert.equal(liveKeyless.vehicles[0].line, '175');
    assert.equal(liveKeyless.vehicles[0].heading, 270);
    assert.equal(liveKeyless.vehicles[0].delayMinutes, null);
    assert.ok(liveKeyless.attribution?.includes('mkuran.pl'));

    const gpsDeps = await fetchStopDepartures(busStop, { maxCount: 3, nowMs: nowSec * 1000 });
    assert.equal(gpsDeps.isLive, true);
    assert.equal(gpsDeps.dataSource, 'gtfs_rt_mkuran_live');
    assert.equal(gpsDeps.departures.length, 1);
    assert.equal(gpsDeps.departures[0].line, '175');
    assert.equal(gpsDeps.departures[0].status, 'live_gps');
    assert.equal(gpsDeps.departures[0].delayMinutes, null);

    assert.equal(ZTM_DATA_LIMITATIONS.keylessLiveStopDelays, false);
    assert.equal(ZTM_DATA_LIMITATIONS.keylessLiveVehicleGpsInClient, true);
    assert.equal(ZTM_DATA_LIMITATIONS.keylessLiveAlerts, true);
  } finally {
    globalThis.fetch = originalFetch;
    clearZtmTransitCaches();
    if (prev === undefined) delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
    else process.env.EXPO_PUBLIC_ZTM_PROXY_URL = prev;
  }
});

test('fetchStopDepartures and fetchLiveVehicles plug in real proxy data when HTTPS proxy is configured', async () => {
  const originalFetch = globalThis.fetch;
  const prev = process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  process.env.EXPO_PUBLIC_ZTM_PROXY_URL = 'https://proxy.warsaw.example.com';

  const stop = {
    id: 'm1-centrum',
    name: 'Centrum',
    vehicleTypes: ['metro'],
    lines: ['M1'],
    coordinate: CENTRUM,
    distanceKm: 0.05,
    source: 'metro_static',
  };
  const nowMs = Date.parse('2026-12-21T10:00:00Z');
  const seenUrls = [];

  try {
    globalThis.fetch = async (input) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes('/v1/departures')) {
        return new Response(
          JSON.stringify({
            isLive: true,
            departures: [
              {
                id: 'dep-1',
                line: 'M1',
                vehicleType: 'metro',
                headsign: 'Młociny',
                scheduledTime: '2026-12-21T10:03:00Z',
                delayMinutes: 3,
                isLive: true,
              },
              {
                id: 'dep-2',
                line: 'M1',
                vehicleType: 'metro',
                headsign: 'Kabaty',
                scheduledTime: '2026-12-21T10:05:00Z',
                delayMinutes: 0,
                isLive: true,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          vehicles: [
            { id: 'v1', line: '175', vehicleType: 'bus', lat: 52.23, lon: 21.01, heading: 90 },
            { id: 'bad', line: '9', vehicleType: 'tram', lat: 999, lon: 21.01 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const depRes = await fetchStopDepartures(stop, { nowMs, maxCount: 4 });
    assert.equal(depRes.isLive, true);
    assert.equal(depRes.proxyConfigured, true);
    assert.equal(depRes.dataSource, 'ztm_proxy_live');
    assert.equal(depRes.departures[0].status, 'delayed');
    assert.equal(depRes.departures[0].delayMinutes, 3);
    assert.equal(depRes.departures[0].etaMinutes, 6);
    assert.equal(depRes.departures[1].status, 'on_time');
    assert.equal(depRes.departures[1].delayMinutes, 0);
    assert.ok(seenUrls[0].startsWith('https://proxy.warsaw.example.com/v1/departures?'));

    const vehRes = await fetchLiveVehicles({ line: '175', vehicleType: 'bus' });
    assert.equal(vehRes.isLive, true);
    assert.equal(vehRes.vehicles.length, 1);
    assert.equal(vehRes.vehicles[0].line, '175');
    assert.ok(vehRes.attribution?.includes('Miasto Stołeczne Warszawa'));
  } finally {
    globalThis.fetch = originalFetch;
    if (prev === undefined) delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
    else process.env.EXPO_PUBLIC_ZTM_PROXY_URL = prev;
  }
});

test('fetchStopDepartures returns unavailable with zero fake departures on proxy error', async () => {
  const originalFetch = globalThis.fetch;
  const prev = process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  process.env.EXPO_PUBLIC_ZTM_PROXY_URL = 'https://proxy.warsaw.example.com';

  const stop = {
    id: 'm2-rondo-onz',
    name: 'Rondo ONZ',
    vehicleTypes: ['metro'],
    lines: ['M2'],
    coordinate: { latitude: 52.233, longitude: 20.9985 },
    distanceKm: 0.1,
    source: 'metro_static',
  };

  try {
    clearZtmTransitCaches();
    globalThis.fetch = async () => new Response('Bad Gateway', { status: 502 });
    const res = await fetchStopDepartures(stop, { maxCount: 2 });
    assert.equal(res.isLive, false);
    assert.equal(res.proxyConfigured, true);
    assert.equal(res.dataSource, 'unavailable');
    assert.deepEqual(res.departures, []);
  } finally {
    globalThis.fetch = originalFetch;
    clearZtmTransitCaches();
    if (prev === undefined) delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
    else process.env.EXPO_PUBLIC_ZTM_PROXY_URL = prev;
  }
});

test('parseWtpServiceAlerts classifies exact live ZAKOŃCZONO: alert as ended and extracts all 8 lines', () => {
  const snapshot = parseWtpServiceAlerts([
    {
      id: 184230,
      link: 'https://www.wtp.waw.pl/utrudnienia/184230/',
      title: {
        rendered: 'ZAKOŃCZONO: Utrudnienia w kursowaniu autobusów linii: 140, 156, 190, 212, 262, 340, 512, 738.',
      },
      content: { rendered: '<p>Przywrócono kursowanie autobusów.</p>' },
      line_number: [9577, 9592],
      meta: { _ztm_is_archived: '' },
    },
    {
      id: 184231,
      link: 'https://www.wtp.waw.pl/utrudnienia/184231/',
      title: { rendered: 'Odwołano: utrudnienia na linii tramwajowej 17.' },
      content: { rendered: '<p>Ruch odbywa się normalnie.</p>' },
      line_number: [],
      meta: { _ztm_is_archived: '' },
    },
    {
      id: 184232,
      link: 'https://www.wtp.waw.pl/utrudnienia/184232/',
      title: { rendered: 'Utrudnienia w kursowaniu linii 517' },
      content: { rendered: '<p>Opóźnienia na trasie.</p>' },
      line_number: [],
      meta: { _ztm_is_archived: '' },
    },
  ]);

  assert.equal(snapshot.active.length, 1);
  assert.equal(snapshot.active[0].id, 184232);
  assert.equal(snapshot.recentEnded.length, 2);

  const ended184230 = snapshot.recentEnded.find((a) => a.id === 184230);
  assert.ok(ended184230);
  assert.equal(ended184230.isActive, false);
  for (const expectedLine of ['140', '156', '190', '212', '262', '340', '512', '738']) {
    assert.ok(ended184230.lines.includes(expectedLine), `Missing line ${expectedLine}`);
  }
});

test('findNearbyTransitStops reads lines/network:ref without mistaking pole ref for line numbers', async () => {
  const originalFetch = globalThis.fetch;
  clearZtmTransitCaches();

  try {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 2001,
              lat: 52.231,
              lon: 21.011,
              tags: {
                name: 'Centrum 01',
                railway: 'tram_stop',
                tram: 'yes',
                ref: '01', // pole number — must NOT become line '01'
                lines: '9, 22, 24',
              },
            },
          ],
        }),
        { status: 200 }
      );

    const stops = await findNearbyTransitStops(CENTRUM, { radiusMeters: 500 });
    const tramStop = stops.find((s) => s.name === 'Centrum 01');
    assert.ok(tramStop);
    assert.ok(tramStop.lines.includes('9'));
    assert.ok(tramStop.lines.includes('22'));
    assert.ok(tramStop.lines.includes('24'));
    assert.ok(!tramStop.lines.includes('01'));
  } finally {
    globalThis.fetch = originalFetch;
    clearZtmTransitCaches();
  }
});

test('findRailItineraries resolves curated SKM and WKD multi-station corridors', () => {
  const srodmiescie = { latitude: 52.2292, longitude: 21.0079 };
  const wschodnia = { latitude: 52.2516, longitude: 21.0522 };
  const skm = findRailItineraries(srodmiescie, wschodnia, ['skm']);
  assert.ok(skm.length >= 1);
  assert.equal(skm[0].vehicleType, 'skm');
  assert.ok(skm[0].coordinates.length >= 4);
  assert.equal(skm[0].fromStation.name, 'Warszawa Śródmieście');
  assert.equal(skm[0].toStation.name, 'Warszawa Wschodnia');

  const pruszkowWkd = { latitude: 52.1645, longitude: 20.8124 };
  const wkd = findRailItineraries(srodmiescie, pruszkowWkd, ['wkd']);
  assert.equal(wkd.length, 1);
  assert.equal(wkd[0].line, 'WKD');
  assert.ok(wkd[0].stations.length >= 8);
});

test('fetchSurfaceRouteGeometry solves Overpass tram track shortest path and falls back to OSRM routed-car', async () => {
  const originalFetch = globalThis.fetch;
  clearZtmTransitCaches();

  const a = { latitude: 52.2304, longitude: 21.0106 };
  const mid = { latitude: 52.2340, longitude: 21.0180 };
  const b = { latitude: 52.2360, longitude: 21.0280 };

  try {
    // 1. Overpass returns connected tramway geometry
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('overpass')) {
        return new Response(
          JSON.stringify({
            elements: [
              {
                type: 'way',
                id: 55,
                geometry: [
                  { lat: a.latitude, lon: a.longitude },
                  { lat: mid.latitude, lon: mid.longitude },
                  { lat: b.latitude, lon: b.longitude },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      throw new Error('should not call OSRM when Overpass tram graph succeeds');
    };

    const tramGeom = await fetchSurfaceRouteGeometry('tram', a, b);
    assert.equal(tramGeom.isRealGeometry, true);
    assert.equal(tramGeom.coordinates.length, 3);
    assert.ok(tramGeom.distanceKm > 0.5);

    // 2. When Overpass fails, falls back to OSRM routed-car multi-point road geometry
    clearZtmTransitCaches();
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('overpass')) return new Response('err', { status: 503 });
      if (url.includes('routed-car')) {
        return new Response(
          JSON.stringify({
            code: 'Ok',
            routes: [
              {
                distance: 1950,
                geometry: {
                  coordinates: [
                    [a.longitude, a.latitude],
                    [mid.longitude, mid.latitude],
                    [b.longitude, b.latitude],
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('err', { status: 500 });
    };

    const busGeom = await fetchSurfaceRouteGeometry('bus', a, b);
    assert.equal(busGeom.isRealGeometry, true);
    assert.equal(busGeom.coordinates.length, 3);
    assert.equal(busGeom.distanceKm, 1.95);
  } finally {
    globalThis.fetch = originalFetch;
    clearZtmTransitCaches();
  }
});
