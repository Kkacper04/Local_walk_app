import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';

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
  finalizeGtfsIndexes,
  initializeGtfsSchema,
} = await import('../src/services/gtfsDatabase.ts');
const { streamUnzipGtfsIntoDb } = await import('../src/services/gtfsImporter.ts');
const {
  clearLocalGtfsRouterCaches,
  enrichVehiclesWithLocalGtfs,
  epochMsToWarsawDateInfo,
  getActiveServicesFromDb,
  getLocalStopDepartures,
  planLocalGtfsRoutes,
  setLocalGtfsDbAdapterForTesting,
} = await import('../src/services/gtfsLocalRouter.ts');
const {
  clearZtmTransitCaches,
  fetchLiveVehicles,
  fetchStopDepartures,
} = await import('../src/services/ztmTransit.ts');
const { planRoutes } = await import('../src/services/transitRouting.ts');

async function makeSqliteAdapter() {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  return {
    async exec(sql) { db.exec(sql); },
    async run(sql, params = []) { db.prepare(sql).run(...params); },
    async getAll(sql, params = []) { return db.prepare(sql).all(...params); },
    async withTransaction(fn) {
      db.exec('BEGIN');
      try { await fn(); db.exec('COMMIT'); }
      catch (err) { db.exec('ROLLBACK'); throw err; }
    },
    async close() { db.close(); },
  };
}

function fmtSec(sec) {
  const s = ((sec % 86400) + 86400) % 86400;
  return [
    String(Math.floor(s / 3600)).padStart(2, '0'),
    String(Math.floor((s % 3600) / 60)).padStart(2, '0'),
    String(s % 60).padStart(2, '0'),
  ].join(':');
}

async function seedWarsawMiniDb(nowMs) {
  const { yyyymmdd, secOfDay } = epochMsToWarsawDateInfo(nowMs);
  const db = await makeSqliteAdapter();
  await initializeGtfsSchema(db);

  const zipBytes = zipSync({
    'calendar_dates.txt': strToU8(
      `service_id,date,exception_type\n` +
        `SVC_ACTIVE,${yyyymmdd},1\n` +
        `SVC_OFF,20240101,1\n`
    ),
    'routes.txt': strToU8(
      'route_id,route_short_name,route_type\n' +
        'R17,17,0\n' +
        'R4,4,0\n' +
        'R514,514,3\n' +
        'RM1,M1,1\n'
    ),
    'stops.txt': strToU8(
      'stop_id,stop_name,stop_lat,stop_lon\n' +
        's1,Młociny,52.2907,20.9293\n' +
        's2,Rondo Babka,52.2557,20.9817\n' +
        's3,Centrum,52.2304,21.0106\n' +
        's4,Łazienki,52.2122,21.0285\n' +
        's5,Wschodnia,52.2516,21.0522\n'
    ),
    'trips.txt': strToU8(
      'route_id,trip_id,service_id,trip_headsign,direction_id\n' +
        'R17,T17,SVC_ACTIVE,Służewiec,0\n' +
        'R17,T17_NEXT,SVC_ACTIVE,Służewiec,0\n' +
        'R4,T4,SVC_ACTIVE,Wilanowska,0\n' +
        'RM1,TM1,SVC_ACTIVE,Kabaty,0\n' +
        'R514,T514_OFF,SVC_OFF,Wschodnia,0\n'
    ),
    'stop_times.txt': strToU8(
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
        // T17: s1 (T-5m) -> s2 (T+5m) -> s3 (T+11m) — currently halfway between s1 and s2 at T=0!
        `T17,${fmtSec(secOfDay - 300)},${fmtSec(secOfDay - 300)},s1,1\n` +
        `T17,${fmtSec(secOfDay + 300)},${fmtSec(secOfDay + 300)},s2,2\n` +
        `T17,${fmtSec(secOfDay + 660)},${fmtSec(secOfDay + 660)},s3,3\n` +
        // T17_NEXT: s1 (T+4m) -> s2 (T+11m) -> s3 (T+16m) — reachable from s1 at T=0!
        `T17_NEXT,${fmtSec(secOfDay + 240)},${fmtSec(secOfDay + 240)},s1,1\n` +
        `T17_NEXT,${fmtSec(secOfDay + 660)},${fmtSec(secOfDay + 660)},s2,2\n` +
        `T17_NEXT,${fmtSec(secOfDay + 960)},${fmtSec(secOfDay + 960)},s3,3\n` +
        // T4: s3 (T+22m, allowing +4m delay on T17_NEXT!) -> s4
        `T4,${fmtSec(secOfDay + 1320)},${fmtSec(secOfDay + 1320)},s3,1\n` +
        `T4,${fmtSec(secOfDay + 1800)},${fmtSec(secOfDay + 1800)},s4,2\n` +
        // TM1: s1 -> s3
        `TM1,${fmtSec(secOfDay + 180)},${fmtSec(secOfDay + 180)},s1,1\n` +
        `TM1,${fmtSec(secOfDay + 960)},${fmtSec(secOfDay + 960)},s3,2\n` +
        // Inactive trip T514_OFF
        `T514_OFF,${fmtSec(secOfDay + 60)},${fmtSec(secOfDay + 60)},s3,1\n` +
        `T514_OFF,${fmtSec(secOfDay + 600)},${fmtSec(secOfDay + 600)},s5,2\n`
    ),
  });

  await streamUnzipGtfsIntoDb({
    readChunk: (() => {
      let off = 0;
      return async () => {
        if (off >= zipBytes.byteLength) return null;
        const s = zipBytes.subarray(off, off + 512);
        off += 512;
        return s;
      };
    })(),
    db,
    nowMs,
  });
  await finalizeGtfsIndexes(db);
  return db;
}

test('getActiveServicesFromDb filters active calendar_dates services accurately', async () => {
  const nowMs = Date.parse('2026-12-21T09:00:00Z');
  const db = await seedWarsawMiniDb(nowMs);
  try {
    const active = await getActiveServicesFromDb(db, nowMs);
    assert.ok(active?.has('SVC_ACTIVE'));
    assert.equal(active?.has('SVC_OFF'), false);
  } finally {
    await db.close();
  }
});

test('enrichVehiclesWithLocalGtfs and getLocalStopDepartures match live GPS delays (+4m, -2m, off-route rejected)', async () => {
  const nowMs = Date.parse('2026-12-21T09:00:00Z'); // 10:00 CET
  const db = await seedWarsawMiniDb(nowMs);
  clearLocalGtfsRouterCaches();

  try {
    // Midpoint between s1 (T-300s) and s2 (T+300s) -> scheduled time is T=0 (nowMs)
    const midLat = (52.2907 + 52.2557) / 2;
    const midLon = (20.9293 + 20.9817) / 2;

    const vehicles = [
      {
        id: 'V/17/1',
        line: '17',
        vehicleType: 'tram',
        coordinate: { latitude: midLat, longitude: midLon },
        tripId: 'T17',
        updatedAt: new Date(nowMs + 240 * 1000).toISOString(), // +4 min delayed!
        dataSource: 'gtfs_rt_mkuran_live',
      },
      {
        id: 'V/4/1',
        line: '4',
        vehicleType: 'tram',
        coordinate: { latitude: 52.10, longitude: 20.50 }, // far off-route -> rejected
        tripId: 'T4',
        updatedAt: new Date(nowMs).toISOString(),
        dataSource: 'gtfs_rt_mkuran_live',
      },
    ];

    const { vehicles: enriched, tripDelayMap } = await enrichVehiclesWithLocalGtfs(db, vehicles);
    assert.equal(enriched[0].dataSource, 'gtfs_sqlite_live_gps');
    assert.equal(enriched[0].delayMinutes, 4);
    assert.equal(enriched[0].status, 'delayed');
    assert.equal(enriched[0].nextStopName, 'Rondo Babka');
    assert.equal(enriched[1].dataSource, 'gtfs_rt_mkuran_live'); // off-route NOT matched
    assert.equal(enriched[1].delayMinutes, undefined);

    const stop = {
      id: 's2',
      name: 'Rondo Babka',
      vehicleTypes: ['tram'],
      lines: ['17'],
      coordinate: { latitude: 52.2557, longitude: 20.9817 },
      distanceKm: 0.01,
      source: 'overpass',
    };
    const depsLive = await getLocalStopDepartures(db, stop, { nowMs, tripDelayMap });
    assert.ok(depsLive);
    assert.equal(depsLive.isLive, true);
    assert.equal(depsLive.dataSource, 'gtfs_sqlite_live_gps');
    assert.equal(depsLive.departures[0].delayMinutes, 4);
    assert.equal(depsLive.departures[0].status, 'delayed');
    assert.equal(depsLive.departures[0].etaMinutes, 9); // 5 min sched + 4 min delay

    // Without live GPS match: honest scheduled timetable from SQLite, delayMinutes: null
    const depsSched = await getLocalStopDepartures(db, stop, { nowMs });
    assert.ok(depsSched);
    assert.equal(depsSched.isLive, false);
    assert.equal(depsSched.dataSource, 'gtfs_sqlite_local');
    assert.equal(depsSched.departures[0].status, 'scheduled');
    assert.equal(depsSched.departures[0].delayMinutes, null);
  } finally {
    await db.close();
    clearLocalGtfsRouterCaches();
  }
});

test('planLocalGtfsRoutes supports 0 and 1+ transfers, preferredVehicleTypes, and live GPS delay overlay', async () => {
  const nowMs = Date.parse('2026-12-21T09:00:00Z');
  const db = await seedWarsawMiniDb(nowMs);
  clearLocalGtfsRouterCaches();

  try {
    const tripDelayMap = new Map([
      [
        'T17_NEXT',
        {
          matched: true,
          tripId: 'T17_NEXT',
          delaySeconds: 240,
          delayMinutes: 4,
          status: 'delayed',
          nextStopId: 's2',
          nextStopName: 'Rondo Babka',
          etaToNextStopMinutes: 7,
        },
      ],
    ]);

    // 1. Direct Metro M1
    const metro = await planLocalGtfsRoutes(
      db,
      { latitude: 52.2907, longitude: 20.9293 },
      { latitude: 52.2304, longitude: 21.0106 },
      { departureMs: nowMs, preferredVehicleTypes: ['metro'] }
    );
    assert.ok(metro.length >= 1);
    assert.equal(metro[0].transfers, 0);
    assert.equal(metro[0].hasLiveSchedule, true);
    assert.equal(metro[0].dataSource, 'gtfs_sqlite_local');
    assert.deepEqual(metro[0].badges, ['M1']);

    // 2. 1-transfer Tram (17 -> 4) with live +4 min delay on T17
    const tram = await planLocalGtfsRoutes(
      db,
      { latitude: 52.2907, longitude: 20.9293 },
      { latitude: 52.2122, longitude: 21.0285 },
      { departureMs: nowMs, preferredVehicleTypes: ['tram'], tripDelayMap }
    );
    assert.ok(tram.length >= 1);
    assert.equal(tram[0].transfers, 1);
    assert.deepEqual(tram[0].badges, ['17', '4']);
    assert.equal(tram[0].isLive, true);
    assert.equal(tram[0].delayMinutes, 4);
    assert.equal(tram[0].status, 'delayed');
    assert.equal(tram[0].dataSource, 'gtfs_sqlite_live_gps');
  } finally {
    await db.close();
    clearLocalGtfsRouterCaches();
  }
});

test('ztmTransit and transitRouting integrate local SQLite priority cleanly (no proxy needed)', async () => {
  const nowMs = Date.now();
  const db = await seedWarsawMiniDb(nowMs);
  const originalFetch = globalThis.fetch;
  const prevProxy = process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
  setLocalGtfsDbAdapterForTesting(db);
  clearZtmTransitCaches();

  const encVarint = (n) => {
    const o = [];
    let v = BigInt(n);
    while (v >= 0x80n) { o.push(Number((v & 0x7fn) | 0x80n)); v >>= 7n; }
    o.push(Number(v));
    return o;
  };
  const encBytes = (f, b) => [...encVarint((f << 3) | 2), ...encVarint(b.length), ...b];
  const encStr = (f, s) => encBytes(f, Array.from(new TextEncoder().encode(s)));
  const encF32 = (f, v) => {
    const ab = new ArrayBuffer(4);
    new DataView(ab).setFloat32(0, v, true);
    return [...encVarint((f << 3) | 5), ...new Uint8Array(ab)];
  };
  const encU64 = (f, v) => [...encVarint((f << 3) | 0), ...encVarint(v)];
  const nowSec = Math.floor(nowMs / 1000);
  const midLat = (52.2907 + 52.2557) / 2;
  const midLon = (20.9293 + 20.9817) / 2;
  const pb = new Uint8Array([
    ...encBytes(1, encU64(3, nowSec)),
    ...encBytes(2, [
      ...encStr(1, 'V/17/1'),
      ...encBytes(4, [
        ...encBytes(1, encStr(1, 'T17')),
        ...encBytes(2, [...encF32(1, midLat), ...encF32(2, midLon), ...encF32(3, 140)]),
        ...encU64(5, nowSec - 10),
        ...encBytes(8, [...encStr(1, 'V/17/1'), ...encStr(2, '3101')]),
      ]),
    ]),
  ]);

  try {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('mkuran.pl/gtfs/warsaw/vehicles.pb')) {
        return new Response(pb, { status: 200 });
      }
      if (url.includes('wtp.waw.pl')) {
        return new Response('[]', { status: 200 });
      }
      return new Response('err', { status: 503 });
    };

    const liveVeh = await fetchLiveVehicles({ line: '17', forceRefresh: true });
    assert.equal(liveVeh.isLive, true);
    assert.equal(liveVeh.dataSource, 'gtfs_sqlite_live_gps');
    assert.equal(liveVeh.vehicles[0].nextStopName, 'Rondo Babka');

    const deps = await fetchStopDepartures(
      {
        id: 's2',
        name: 'Rondo Babka',
        vehicleTypes: ['tram'],
        lines: ['17'],
        coordinate: { latitude: 52.2557, longitude: 20.9817 },
        distanceKm: 0.02,
        source: 'overpass',
      },
      { nowMs }
    );
    assert.equal(deps.isLive, true);
    assert.equal(deps.dataSource, 'gtfs_sqlite_live_gps');
    assert.equal(deps.departures[0].line, '17');

    const planned = await planRoutes(
      { latitude: 52.2907, longitude: 20.9293 },
      { latitude: 52.2122, longitude: 21.0285 },
      'transit',
      { departureTimeMs: nowMs, preferredVehicleTypes: ['tram'] }
    );
    assert.ok(planned.length >= 1);
    assert.equal(planned[0].hasLiveSchedule, true);
    assert.deepEqual(planned[0].badges, ['17', '4']);
  } finally {
    setLocalGtfsDbAdapterForTesting(null);
    clearZtmTransitCaches();
    globalThis.fetch = originalFetch;
    if (prevProxy === undefined) delete process.env.EXPO_PUBLIC_ZTM_PROXY_URL;
    else process.env.EXPO_PUBLIC_ZTM_PROXY_URL = prevProxy;
    await db.close();
  }
});
