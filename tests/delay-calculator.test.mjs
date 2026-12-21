import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyDelayStatus,
  computeStopDepartures,
  computeTripDelay,
  epochMsToWarsawSecOfDay,
  extractZipEntries,
  parseCsvLine,
  parseGtfsTimeToSec,
  parseWarsawLocalTimestampMs,
} from '../proxy/delayCalculator.mjs';
import {
  buildGtfsIndex,
  createDelayServer,
} from '../proxy/ztm-delay-server.mjs';

const TRIP_STOPS = [
  {
    stopId: 'stop-a',
    stopName: 'Centrum',
    lat: 52.2300,
    lon: 21.0100,
    seq: 1,
    arrivalSec: 36000, // 10:00:00
    departureSec: 36000,
  },
  {
    stopId: 'stop-b',
    stopName: 'Powiśle',
    lat: 52.2300,
    lon: 21.0246, // ~1 km east
    seq: 2,
    arrivalSec: 36360, // 10:06:00 (6 min segment)
    departureSec: 36360,
  },
  {
    stopId: 'stop-c',
    stopName: 'Wschodnia',
    lat: 52.2300,
    lon: 21.0392, // ~2 km east
    seq: 3,
    arrivalSec: 36720, // 10:12:00
    departureSec: 36720,
  },
];

test('parseGtfsTimeToSec handles standard and >24h GTFS service times', () => {
  assert.equal(parseGtfsTimeToSec('10:05:30'), 36330);
  assert.equal(parseGtfsTimeToSec('25:15:00'), 90900);
  assert.equal(parseGtfsTimeToSec('bad'), null);
  assert.equal(parseGtfsTimeToSec('10:75:00'), null);

  // Warsaw local time -> exact UTC epoch ms (CET +01:00 in winter, CEST +02:00 in summer)
  assert.equal(
    new Date(parseWarsawLocalTimestampMs('2026-12-21 12:30:00')).toISOString(),
    '2026-12-21T11:30:00.000Z'
  );
  assert.equal(
    new Date(parseWarsawLocalTimestampMs('2026-07-15 12:30:00')).toISOString(),
    '2026-07-15T10:30:00.000Z'
  );
  assert.equal(parseWarsawLocalTimestampMs('invalid'), null);
});

test('computeTripDelay accurately computes on-time, delayed, early, and mid-segment interpolated delays', () => {
  // Midpoint between stop-a (10:00) and stop-b (10:06) -> scheduled 10:03:00 (36180)
  const midLon = (TRIP_STOPS[0].lon + TRIP_STOPS[1].lon) / 2;

  const onTime = computeTripDelay(TRIP_STOPS, { lat: 52.2300, lon: midLon, timestampSec: 36180 });
  assert.equal(onTime.matched, true);
  assert.equal(onTime.delayMinutes, 0);
  assert.equal(onTime.status, 'on_time');
  assert.equal(onTime.nextStopId, 'stop-b');
  assert.ok(onTime.segmentProgress > 0.48 && onTime.segmentProgress < 0.52);

  const delayed = computeTripDelay(TRIP_STOPS, { lat: 52.2300, lon: midLon, timestampSec: 36180 + 240 });
  assert.equal(delayed.matched, true);
  assert.equal(delayed.delayMinutes, 4);
  assert.equal(delayed.status, 'delayed');
  assert.equal(delayed.nextStopName, 'Powiśle');

  const early = computeTripDelay(TRIP_STOPS, { lat: 52.2300, lon: midLon, timestampSec: 36180 - 120 });
  assert.equal(early.matched, true);
  assert.equal(early.delayMinutes, -2);
  assert.equal(early.status, 'early');
});

test('computeTripDelay rejects off-route GPS (>400m) and absurd delays (>120 min)', () => {
  const offRoute = computeTripDelay(TRIP_STOPS, { lat: 52.2400, lon: 21.0200, timestampSec: 36180 });
  assert.equal(offRoute.matched, false);
  assert.equal(offRoute.reason, 'off_route');

  const absurdDelay = computeTripDelay(TRIP_STOPS, { lat: 52.2300, lon: 21.0173, timestampSec: 36180 + 9000 });
  assert.equal(absurdDelay.matched, false);
  assert.equal(absurdDelay.reason, 'delay_out_of_bounds');
});

test('computeStopDepartures merges live matched delays with honest scheduled fallback', () => {
  const nowMs = Date.parse('2026-12-21T09:00:00Z'); // 10:00 CET (Europe/Warsaw)
  const delayMap = new Map([
    [
      'trip-live',
      {
        matched: true,
        delaySeconds: 240,
        delayMinutes: 4,
      },
    ],
  ]);

  const scheduled = [
    {
      tripId: 'trip-live',
      stopId: 'stop-b',
      stopName: 'Powiśle',
      line: '514',
      vehicleType: 'bus',
      headsign: 'Wschodnia',
      departureSec: 36360, // 10:06 + 4 min delay -> 10:10
    },
    {
      tripId: 'trip-sched',
      stopId: 'stop-b',
      stopName: 'Powiśle',
      line: '175',
      vehicleType: 'bus',
      headsign: 'Lotnisko',
      departureSec: 36480, // 10:08 scheduled (no live match)
    },
  ];

  const deps = computeStopDepartures('stop-b', scheduled, delayMap, nowMs, 6);
  assert.equal(deps.length, 2);

  // 10:08 scheduled arrives before 10:10 delayed live!
  assert.equal(deps[0].line, '175');
  assert.equal(deps[0].isLive, false);
  assert.equal(deps[0].delayMinutes, null);
  assert.equal(deps[0].status, 'scheduled');

  assert.equal(deps[1].line, '514');
  assert.equal(deps[1].isLive, true);
  assert.equal(deps[1].delayMinutes, 4);
  assert.equal(deps[1].status, 'delayed');
  assert.equal(deps[1].dataSource, 'ztm_proxy_live');
  assert.equal(deps[1].etaMinutes, 10);
});

test('parseCsvLine and extractZipEntries parse quotes safely and reject path traversal', () => {
  assert.deepEqual(parseCsvLine('a,"b, c","d ""e""",f'), ['a', 'b, c', 'd "e"', 'f']);

  // Build a tiny valid uncompressed (method 0) ZIP containing stops.txt and ../evil.txt
  function makeZip(entries) {
    const locals = [];
    const centrals = [];
    let offset = 0;

    for (const { name, content } of entries) {
      const nameBuf = Buffer.from(name, 'utf8');
      const dataBuf = Buffer.from(content, 'utf8');

      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(20, 4);
      lh.writeUInt16LE(0, 8); // store
      lh.writeUInt32LE(dataBuf.length, 18);
      lh.writeUInt32LE(dataBuf.length, 22);
      lh.writeUInt16LE(nameBuf.length, 26);
      locals.push(lh, nameBuf, dataBuf);

      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0);
      ch.writeUInt16LE(20, 4);
      ch.writeUInt16LE(20, 6);
      ch.writeUInt16LE(0, 10);
      ch.writeUInt32LE(dataBuf.length, 20);
      ch.writeUInt32LE(dataBuf.length, 24);
      ch.writeUInt16LE(nameBuf.length, 28);
      ch.writeUInt32LE(offset, 42);
      centrals.push(ch, nameBuf);

      offset += lh.length + nameBuf.length + dataBuf.length;
    }

    const cdSize = centrals.reduce((s, b) => s + b.length, 0);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cdSize, 12);
    eocd.writeUInt32LE(offset, 16);

    return Buffer.concat([...locals, ...centrals, eocd]);
  }

  const zip = makeZip([
    { name: 'stops.txt', content: 'stop_id,stop_name,stop_lat,stop_lon\nS1,Centrum,52.23,21.01' },
    { name: '../evil.txt', content: 'bad' },
  ]);
  const extracted = extractZipEntries(zip, ['stops.txt', 'evil.txt']);
  assert.equal(extracted.has('stops.txt'), true);
  assert.equal(extracted.has('evil.txt'), false);
  assert.ok(extracted.get('stops.txt').toString('utf8').includes('Centrum'));
});

test('createDelayServer exposes /health, /v1/vehicles, and /v1/departures with live computed delays', async () => {
  // Build minimal protobuf FeedMessage matching a GTFS trip active right now
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const warsawNowSec = epochMsToWarsawSecOfDay(nowMs);
  const fmt = (sec) => {
    const s = ((sec % 86400) + 86400) % 86400;
    const h = String(Math.floor(s / 3600)).padStart(2, '0');
    const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${h}:${m}:${ss}`;
  };

  // Schedule stop-a 6 min ago, stop-b right now -> vehicle at stop-a is +6 min delayed?
  // Place vehicle halfway (scheduled = warsawNowSec - 180) so vehicle at warsawNowSec is +3 min delayed!
  const entries = new Map([
    [
      'stops.txt',
      Buffer.from(
        'stop_id,stop_name,stop_lat,stop_lon\n' +
          'stop-a,Centrum,52.2300,21.0100\n' +
          'stop-b,Powiśle,52.2300,21.0246\n'
      ),
    ],
    ['routes.txt', Buffer.from('route_id,route_short_name\nR514,514\n')],
    ['trips.txt', Buffer.from('route_id,trip_id,trip_headsign\nR514,T514,Wschodnia\n')],
    [
      'stop_times.txt',
      Buffer.from(
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
          `T514,${fmt(warsawNowSec - 360)},${fmt(warsawNowSec - 360)},stop-a,1\n` +
          `T514,${fmt(warsawNowSec + 60)},${fmt(warsawNowSec + 60)},stop-b,2\n`
      ),
    ],
  ]);
  const gtfsIndex = buildGtfsIndex(entries);

  // Encode protobuf fixture for T514 at midpoint (scheduled ~now - 150s -> ~+3 min delay)
  const encVarint = (n) => {
    const out = [];
    let v = BigInt(n);
    while (v >= 0x80n) {
      out.push(Number((v & 0x7fn) | 0x80n));
      v >>= 7n;
    }
    out.push(Number(v));
    return out;
  };
  const encBytes = (f, b) => [...encVarint((f << 3) | 2), ...encVarint(b.length), ...b];
  const encStr = (f, s) => encBytes(f, Array.from(Buffer.from(s, 'utf8')));
  const encF32 = (f, v) => {
    const ab = new ArrayBuffer(4);
    new DataView(ab).setFloat32(0, v, true);
    return [...encVarint((f << 3) | 5), ...new Uint8Array(ab)];
  };
  const encU64 = (f, v) => [...encVarint((f << 3) | 0), ...encVarint(v)];
  const midLon = (21.0100 + 21.0246) / 2;
  const pb = new Uint8Array([
    ...encBytes(1, encU64(3, nowSec)),
    ...encBytes(2, [
      ...encStr(1, 'V/514/1'),
      ...encBytes(4, [
        ...encBytes(1, encStr(1, 'T514')),
        ...encBytes(2, [...encF32(1, 52.2300), ...encF32(2, midLon), ...encF32(3, 90)]),
        ...encU64(5, nowSec),
        ...encBytes(8, [...encStr(1, 'V/514/1'), ...encStr(2, '8801')]),
      ]),
    ]),
  ]);

  const app = createDelayServer({
    gtfsIndex,
    pollTtlMs: 60000,
    fetchFn: async () => new Response(pb, { status: 200 }),
  });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.gtfsLoaded, true);
    assert.equal(health.usingCustomApiKey, false);

    const veh = await (await fetch(`${base}/v1/vehicles?line=514`)).json();
    assert.equal(veh.isLive, true);
    assert.equal(veh.vehicles.length, 1);
    assert.equal(veh.vehicles[0].line, '514');
    assert.equal(veh.vehicles[0].nextStopId, 'stop-b');
    assert.equal(veh.vehicles[0].status, classifyDelayStatus(veh.vehicles[0].delayMinutes));
    assert.ok(veh.vehicles[0].delayMinutes >= 2);

    const deps = await (await fetch(`${base}/v1/departures?stopId=stop-b&lines=514`)).json();
    assert.equal(deps.isLive, true);
    assert.equal(deps.departures.length, 1);
    assert.equal(deps.departures[0].isLive, true);
    assert.equal(deps.departures[0].dataSource, 'ztm_proxy_live');
    assert.ok(deps.departures[0].delayMinutes >= 2);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});
