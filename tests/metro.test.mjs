import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getMetroLine,
  findNearestMetroStation,
  getMaxStopsInDirection,
  computeMetroRide,
} from '../src/data/warsawMetro.ts';
import {
  parseWtpMetroAlerts,
  fetchMetroAlerts,
  isSafeHttpsUrl,
} from '../src/services/metroAlerts.ts';
import { generateReturnWalkWaypoints, getDistanceKm } from '../src/utils/geo.ts';

test('warsawMetro dataset contains all 21 M1 and 18 M2 stations within Warsaw bounds', () => {
  const m1 = getMetroLine('M1');
  const m2 = getMetroLine('M2');

  assert.equal(m1.stations.length, 21);
  assert.equal(m2.stations.length, 18);
  assert.equal(m1.stations[0].name, 'Kabaty');
  assert.equal(m1.stations[20].name, 'Młociny');
  assert.equal(m2.stations[0].name, 'Bemowo');
  assert.equal(m2.stations[17].name, 'Bródno');

  for (const s of [...m1.stations, ...m2.stations]) {
    assert.ok(
      s.coordinate.latitude > 52.1 && s.coordinate.latitude < 52.35,
      `Station ${s.name} lat out of Warsaw bounds: ${s.coordinate.latitude}`
    );
    assert.ok(
      s.coordinate.longitude > 20.88 && s.coordinate.longitude < 21.12,
      `Station ${s.name} lon out of Warsaw bounds: ${s.coordinate.longitude}`
    );
  }
});

test('findNearestMetroStation and computeMetroRide handle forward, backward, and terminus clamping', () => {
  const nearestCentrum = findNearestMetroStation({ latitude: 52.2305, longitude: 21.0108 }, 'M1');
  assert.equal(nearestCentrum.station.id, 'm1-centrum');
  assert.ok(nearestCentrum.distanceKm < 0.1);

  assert.equal(getMaxStopsInDirection('M1', 'm1-kabaty', 'backward'), 0);
  assert.equal(getMaxStopsInDirection('M1', 'm1-kabaty', 'forward'), 20);
  assert.equal(computeMetroRide('M1', 'm1-kabaty', 'backward', 3), null);

  const rideForward = computeMetroRide('M1', 'm1-centrum', 'forward', 4);
  assert.ok(rideForward !== null);
  assert.equal(rideForward.fromStation.id, 'm1-centrum');
  assert.equal(rideForward.toStation.id, 'm1-plac-wilsona');
  assert.equal(rideForward.stops, 4);
  assert.equal(rideForward.stations.length, 5);
  assert.equal(rideForward.coordinates.length, 5);
  assert.ok(rideForward.estimatedMinutes >= 7);
  assert.ok(rideForward.distanceKm > 3);

  const rideBackward = computeMetroRide('M2', 'm2-rondo-daszynskiego', 'backward', 99);
  assert.ok(rideBackward !== null);
  assert.equal(rideBackward.stops, 5);
  assert.equal(rideBackward.toStation.id, 'm2-bemowo');
  assert.equal(rideBackward.stations[0].id, 'm2-rondo-daszynskiego');
  assert.equal(rideBackward.stations[5].id, 'm2-bemowo');
});

test('parseWtpMetroAlerts classifies active vs archived alerts, strips HTML, and maps M1/M2/ZM1/ZM2', () => {
  const snapshot = parseWtpMetroAlerts(
    [
      {
        id: 183481,
        date: '2026-12-13T10:00:00',
        modified: '2026-12-13T10:15:00',
        link: 'https://www.wtp.waw.pl/utrudnienia/183481/',
        title: { rendered: 'Utrudnienia na linii &bdquo;M1&rdquo; &ndash; zamknięta stacja' },
        content: {
          rendered: '<p>Pociągi kursują w pętli <strong>Kabaty &ndash; Wilanowska</strong>.</p>',
        },
        line_number: [10182],
        meta: { _ztm_is_archived: '' },
      },
      {
        id: 183480,
        modified: '2026-12-12T18:00:00',
        link: 'https://www.wtp.waw.pl/utrudnienia/183480/',
        title: { rendered: 'Zakończone. Utrudnienia w kursowaniu pociągów metra linii M2.' },
        content: { rendered: '<p>Przywrócono ruch.</p>' },
        line_number: [10183],
        meta: { _ztm_is_archived: '1' },
      },
      {
        id: 183479,
        modified: '2026-12-13T09:00:00',
        link: 'https://www.wtp.waw.pl/utrudnienia/183479/',
        title: { rendered: 'Zastępcza linia ZM2 i ZM1' },
        content: { rendered: '<p>Uruchomiono komunikację zastępczą.</p>' },
        line_number: [11029, 11088],
        meta: { _ztm_is_archived: '' },
      },
    ],
    1700000000000
  );

  assert.equal(snapshot.fetchedAt, 1700000000000);
  assert.equal(snapshot.allActive.length, 2);
  assert.equal(snapshot.recentEnded.length, 1);
  assert.equal(snapshot.activeByLine.M1.length, 2);
  assert.equal(snapshot.activeByLine.M2.length, 1);

  assert.equal(
    snapshot.allActive[0].title,
    'Utrudnienia na linii „M1” – zamknięta stacja'
  );
  assert.equal(
    snapshot.allActive[0].summary,
    'Pociągi kursują w pętli Kabaty – Wilanowska.'
  );
  assert.equal(snapshot.recentEnded[0].isActive, false);
  assert.deepEqual(snapshot.recentEnded[0].lines, ['M2']);
});

test('generateReturnWalkWaypoints returns empty for short targets and lateral arc waypoints for longer targets', () => {
  const from = getMetroLine('M1').stations[15].coordinate; // Plac Wilsona
  const to = getMetroLine('M1').stations[11].coordinate;   // Centrum (~4.6 km straight line)
  const directKm = getDistanceKm(from, to);

  // Target within 1.25x straight line -> direct walk (no extra waypoints)
  assert.deepEqual(generateReturnWalkWaypoints(from, to, directKm * 1.1), []);

  // Moderate detour -> 1 lateral waypoint
  const moderate = generateReturnWalkWaypoints(from, to, directKm * 1.5, 1);
  assert.equal(moderate.length, 1);

  // Longer detour -> 2 lateral arc waypoints on opposite sides when sideSign flips
  const eastArc = generateReturnWalkWaypoints(from, to, directKm * 2.3, 1);
  const westArc = generateReturnWalkWaypoints(from, to, directKm * 2.3, -1);
  assert.equal(eastArc.length, 2);
  assert.equal(westArc.length, 2);
  assert.notEqual(
    eastArc[0].longitude.toFixed(4),
    westArc[0].longitude.toFixed(4)
  );
});

test('isSafeHttpsUrl and parseWtpMetroAlerts strip unsafe non-HTTPS URLs', () => {
  assert.equal(isSafeHttpsUrl('https://www.wtp.waw.pl/utrudnienia/123/'), true);
  assert.equal(isSafeHttpsUrl('http://www.wtp.waw.pl/utrudnienia/123/'), false);
  assert.equal(isSafeHttpsUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpsUrl('intent://open'), false);
  assert.equal(isSafeHttpsUrl(null), false);

  const snapshot = parseWtpMetroAlerts([
    {
      id: 1,
      link: 'javascript:alert(1)',
      title: { rendered: 'Utrudnienia M1' },
      content: { rendered: '<p>Test</p>' },
      line_number: [10182],
      meta: { _ztm_is_archived: '' },
    },
    {
      id: 2,
      link: 'https://www.wtp.waw.pl/utrudnienia/2/',
      title: { rendered: 'Utrudnienia M2' },
      content: { rendered: '<p>Test 2</p>' },
      line_number: [10183],
      meta: { _ztm_is_archived: '' },
    },
  ]);

  assert.equal(snapshot.activeByLine.M1[0].url, '');
  assert.equal(snapshot.activeByLine.M2[0].url, 'https://www.wtp.waw.pl/utrudnienia/2/');
});

test('fetchMetroAlerts caches for 60s, supports forceRefresh, and falls back gracefully when offline', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;

  try {
    globalThis.fetch = async () => {
      calls++;
      return new Response(
        JSON.stringify([
          {
            id: 50 + calls,
            link: 'https://www.wtp.waw.pl/utrudnienia/50/',
            title: { rendered: 'Utrudnienia M1 test' },
            content: { rendered: '<p>Komunikat</p>' },
            line_number: [10182],
            meta: { _ztm_is_archived: '' },
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const first = await fetchMetroAlerts({ forceRefresh: true });
    assert.equal(calls, 1);
    assert.equal(first.offlineFallback, undefined);
    assert.equal(first.activeByLine.M1.length, 1);

    // Subsequent call within TTL uses cache without calling fetch
    const cached = await fetchMetroAlerts();
    assert.equal(calls, 1);
    assert.equal(cached.allActive[0].id, first.allActive[0].id);

    // forceRefresh triggers network request; on HTTP 500 returns cached snapshot with offlineFallback
    globalThis.fetch = async () => {
      calls++;
      return new Response('Error', { status: 500 });
    };
    const fallback = await fetchMetroAlerts({ forceRefresh: true });
    assert.equal(calls, 2);
    assert.equal(fallback.offlineFallback, true);
    assert.equal(fallback.activeByLine.M1.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
