import test from 'node:test';
import assert from 'node:assert/strict';

import { epochMsToWarsawSecOfDay } from '../proxy/delayCalculator.mjs';
import {
  buildActiveServiceIds,
  planGtfsRoutes,
} from '../proxy/gtfsRouter.mjs';
import {
  buildGtfsIndex,
  createDelayServer,
} from '../proxy/ztm-delay-server.mjs';

function fmtSec(sec) {
  const s = ((sec % 86400) + 86400) % 86400;
  return [
    String(Math.floor(s / 3600)).padStart(2, '0'),
    String(Math.floor((s % 3600) / 60)).padStart(2, '0'),
    String(s % 60).padStart(2, '0'),
  ].join(':');
}

function makeSampleGtfsEntries(baseSec) {
  return new Map([
    [
      'stops.txt',
      Buffer.from(
        'stop_id,stop_name,stop_lat,stop_lon\n' +
          's1,Młociny,52.2907,20.9293\n' +
          's2,Rondo Babka,52.2557,20.9817\n' +
          's3,Centrum,52.2304,21.0106\n' +
          's4,Łazienki,52.2122,21.0285\n' +
          's5,Wschodnia,52.2516,21.0522\n'
      ),
    ],
    [
      'routes.txt',
      Buffer.from(
        'route_id,route_short_name\n' +
          'R17,17\n' +
          'R4,4\n' +
          'RM1,M1\n' +
          'R517,517\n'
      ),
    ],
    [
      'trips.txt',
      Buffer.from(
        'route_id,trip_id,trip_headsign,service_id\n' +
          'R17,T17,Służewiec,WK\n' +
          'R4,T4,Wilanowska,WK\n' +
          'RM1,TM1,Kabaty,WK\n' +
          'R517,T517,Wschodnia,WE\n' // weekend-only service
      ),
    ],
    [
      'stop_times.txt',
      Buffer.from(
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
          `T17,${fmtSec(baseSec + 180)},${fmtSec(baseSec + 180)},s1,1\n` +
          `T17,${fmtSec(baseSec + 780)},${fmtSec(baseSec + 780)},s2,2\n` +
          `T17,${fmtSec(baseSec + 1200)},${fmtSec(baseSec + 1200)},s3,3\n` +
          `T4,${fmtSec(baseSec + 1620)},${fmtSec(baseSec + 1620)},s3,1\n` +
          `T4,${fmtSec(baseSec + 2100)},${fmtSec(baseSec + 2100)},s4,2\n` +
          `TM1,${fmtSec(baseSec + 120)},${fmtSec(baseSec + 120)},s1,1\n` +
          `TM1,${fmtSec(baseSec + 900)},${fmtSec(baseSec + 900)},s3,2\n` +
          `T517,${fmtSec(baseSec + 180)},${fmtSec(baseSec + 180)},s3,1\n` +
          `T517,${fmtSec(baseSec + 900)},${fmtSec(baseSec + 900)},s5,2\n`
      ),
    ],
    [
      'calendar.txt',
      Buffer.from(
        'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
          'WK,1,1,1,1,1,0,0,20260101,20261231\n' +
          'WE,0,0,0,0,0,1,1,20260101,20261231\n'
      ),
    ],
    [
      'calendar_dates.txt',
      Buffer.from(
        'service_id,date,exception_type\n' +
          'WE,20261221,1\n' // exception enables WE on 2026-12-21
      ),
    ],
  ]);
}

test('buildActiveServiceIds applies calendar.txt weekday rules and calendar_dates.txt exceptions', () => {
  const entries = makeSampleGtfsEntries(36000);
  // Monday 2026-12-21: WK active from calendar.txt, WE added via exception_type=1
  const monWithExc = buildActiveServiceIds(entries, '20261221', 1);
  assert.ok(monWithExc.has('WK'));
  assert.ok(monWithExc.has('WE'));

  // Tuesday 2026-12-22: only WK active
  const tue = buildActiveServiceIds(entries, '20261222', 2);
  assert.ok(tue.has('WK'));
  assert.equal(tue.has('WE'), false);
});

test('planGtfsRoutes computes real 0-transfer and 1-transfer itineraries with vehicle filters and live delay injection', () => {
  const nowMs = Date.parse('2026-12-21T09:00:00Z'); // 10:00 CET
  const baseSec = epochMsToWarsawSecOfDay(nowMs);
  const gtfs = buildGtfsIndex(makeSampleGtfsEntries(baseSec));
  const activeServices = new Set(['WK']);

  // 1. Direct metro M1 (Młociny -> Centrum)
  const metro = planGtfsRoutes(gtfs, {
    fromLat: 52.2907,
    fromLon: 20.9293,
    toLat: 52.2304,
    toLon: 21.0106,
    departureMs: nowMs,
    allowedTypes: ['metro'],
    activeServices,
  });
  assert.ok(metro.length >= 1);
  assert.equal(metro[0].transfers, 0);
  assert.equal(metro[0].label, 'fastest');
  assert.equal(metro[0].hasLiveSchedule, true);
  assert.deepEqual(metro[0].badges, ['M1']);

  // 2. 1-transfer tram (Młociny -> Łazienki via Centrum: 17 -> 4) with live +3 min delay on T17
  const delayMap = new Map([
    ['T17', { matched: true, delaySeconds: 180, delayMinutes: 3 }],
  ]);
  const tram = planGtfsRoutes(gtfs, {
    fromLat: 52.2907,
    fromLon: 20.9293,
    toLat: 52.2122,
    toLon: 21.0285,
    departureMs: nowMs,
    allowedTypes: ['tram'],
    maxTransfers: 5,
    tripDelayMap: delayMap,
    activeServices,
  });
  assert.ok(tram.length >= 1);
  assert.equal(tram[0].transfers, 1);
  assert.deepEqual(tram[0].badges, ['17', '4']);
  assert.equal(tram[0].isLive, true);
  assert.equal(tram[0].delayMinutes, 3);
  assert.equal(tram[0].status, 'delayed');
  assert.equal(tram[0].dataSource, 'ztm_proxy_live');
  assert.equal(tram[0].nextDepartureInMinutes, 6); // 3 min scheduled + 3 min delay

  // 3. Respects maxTransfers = 0 (cannot complete 17 -> 4 transfer)
  const noXfer = planGtfsRoutes(gtfs, {
    fromLat: 52.2907,
    fromLon: 20.9293,
    toLat: 52.2122,
    toLon: 21.0285,
    departureMs: nowMs,
    allowedTypes: ['tram'],
    maxTransfers: 0,
    activeServices,
  });
  assert.equal(noXfer.length, 0);

  // 4. Calendar filter blocks WE-only trip 517 when only WK active
  const blockedBus = planGtfsRoutes(gtfs, {
    fromLat: 52.2304,
    fromLon: 21.0106,
    toLat: 52.2516,
    toLon: 21.0522,
    departureMs: nowMs,
    allowedTypes: ['bus'],
    activeServices: new Set(['WK']),
  });
  assert.equal(blockedBus.length, 0);
});

test('createDelayServer /v1/plan validates params and returns real GTFS RAPTOR itineraries', async () => {
  const nowMs = Date.now();
  const baseSec = epochMsToWarsawSecOfDay(nowMs);
  const gtfs = buildGtfsIndex(makeSampleGtfsEntries(baseSec));
  gtfs.activeServices = new Set(['WK']);

  const app = createDelayServer({
    gtfsIndex: gtfs,
    pollTtlMs: 60000,
    fetchFn: async () => new Response(new Uint8Array(0), { status: 200 }),
  });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const bad = await fetch(`${base}/v1/plan?fromLat=999&fromLon=21.01&toLat=52.21&toLon=21.02`);
    assert.equal(bad.status, 400);

    const res = await fetch(
      `${base}/v1/plan?fromLat=52.2907&fromLon=20.9293&toLat=52.2122&toLon=21.0285&mode=transit&types=tram&departureMs=${nowMs}&maxOptions=6&maxTransfers=5`
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.gtfsLoaded, true);
    assert.ok(Array.isArray(json.routes) && json.routes.length >= 1);
    assert.deepEqual(json.routes[0].badges, ['17', '4']);
    assert.equal(json.routes[0].hasLiveSchedule, true);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
  }
});
