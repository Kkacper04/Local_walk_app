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
  buildLiveVehiclesGeoJson,
  getLegDisplayColor,
  interpolateLiveVehicles,
  smoothBearingDeg,
  snapAndGlideAlongPolyline,
} = await import('../src/utils/navigationHelpers.ts');

const { getMetroTypicalHeadwayMinutes } = await import('../src/services/ztmTransit.ts');
const { isSafeHttpsUrl } = await import('../src/services/metroAlerts.ts');
const {
  finalizeGtfsIndexes,
  initializeGtfsSchema,
  notifyGtfsDbInvalidated,
  registerGtfsDbInvalidationListener,
} = await import('../src/services/gtfsDatabase.ts');
const {
  ALLOWED_GTFS_HOSTS,
  DEFAULT_GTFS_SOURCE_URL,
  FALLBACK_GTFS_SOURCE_URL,
  streamUnzipGtfsIntoDb,
} = await import('../src/services/gtfsImporter.ts');
const {
  clearLocalGtfsRouterCaches,
  epochMsToWarsawDateInfo,
  getActiveServicesFromDb,
  getLocalStopDepartures,
} = await import('../src/services/gtfsLocalRouter.ts');

async function makeSqliteAdapter() {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  return {
    async exec(sql) {
      db.exec(sql);
    },
    async run(sql, params = []) {
      db.prepare(sql).run(...params);
    },
    async getAll(sql, params = []) {
      return db.prepare(sql).all(...params);
    },
    async withTransaction(fn) {
      db.exec('BEGIN');
      try {
        await fn();
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    async close() {
      db.close();
    },
  };
}

test('TA-1: smoothBearingDeg wraps shortest arc across 0/360 degrees', () => {
  const s1 = smoothBearingDeg(350, 10, 0.5);
  assert.equal(Math.round(s1), 0);

  const s2 = smoothBearingDeg(10, 350, 0.5);
  assert.equal(Math.round(s2), 0);

  const s3 = smoothBearingDeg(undefined, -30, 0.5);
  assert.equal(Math.round(s3), 330);
});

test('TA-1: interpolateLiveVehicles suppresses <7m red-light jitter and merges headingById', () => {
  const prev = {
    'v-still': { latitude: 52.2304, longitude: 21.0106 },
    'v-move': { latitude: 52.2304, longitude: 21.0106 },
  };
  const next = [
    {
      id: 'v-still',
      line: '9',
      vehicleType: 'tram',
      // ~3.3m north drift — should hold prev even at progress=1
      coordinate: { latitude: 52.23043, longitude: 21.0106 },
      updatedAt: '2026-12-27T12:00:05.000Z',
      dataSource: 'warsaw_um_api_live',
    },
    {
      id: 'v-move',
      line: '116',
      vehicleType: 'bus',
      // ~111m north — should glide smoothly
      coordinate: { latitude: 52.2314, longitude: 21.0106 },
      updatedAt: '2026-12-27T12:00:05.000Z',
      dataSource: 'warsaw_um_api_live',
    },
  ];

  const atHalf = interpolateLiveVehicles(prev, next, 0.5, 1.5, { 'v-move': 12 });
  assert.deepEqual(atHalf[0].coordinate, prev['v-still']);
  assert.ok(atHalf[1].coordinate.latitude > 52.2304 && atHalf[1].coordinate.latitude < 52.2314);
  assert.equal(atHalf[1].heading, 12);

  const atEnd = interpolateLiveVehicles(prev, next, 1, 1.5, { 'v-move': 12 });
  assert.deepEqual(atEnd[0].coordinate, prev['v-still']);
  assert.deepEqual(atEnd[1].coordinate, next[1].coordinate);
});

test('TA-1: buildLiveVehiclesGeoJson merges motionBearings when feed omits heading', () => {
  const vehicles = [
    {
      id: 'v1',
      line: '17',
      vehicleType: 'tram',
      coordinate: { latitude: 52.2304, longitude: 21.0106 },
      updatedAt: '2026-12-27T12:00:00.000Z',
      dataSource: 'warsaw_um_api_live',
    },
    {
      id: 'v2',
      line: '514',
      vehicleType: 'bus',
      coordinate: { latitude: 52.231, longitude: 21.011 },
      heading: 90,
      updatedAt: '2026-12-27T12:00:00.000Z',
      dataSource: 'warsaw_um_api_live',
    },
  ];

  const geo = buildLiveVehiclesGeoJson(vehicles, {
    motionBearings: { v1: 274.6, v2: 180 },
  });
  assert.equal(geo.features.length, 2);
  assert.equal(geo.features[0].properties.hasHeading, 1);
  assert.equal(geo.features[0].properties.heading, 275);
  // Explicit feed heading takes precedence over motionBearings
  assert.equal(geo.features[1].properties.heading, 90);
});

test('TA-2: snapAndGlideAlongPolyline glides along L-shaped track and falls back when >60m off-route', () => {
  // L-shaped track: (52.2300, 21.0100) -> corner (52.2310, 21.0100) -> (52.2310, 21.0120)
  const track = [
    { latitude: 52.2300, longitude: 21.0100 },
    { latitude: 52.2310, longitude: 21.0100 },
    { latitude: 52.2310, longitude: 21.0120 },
  ];

  const prev = { latitude: 52.2300, longitude: 21.01005 }; // ~3m off first segment
  const next = { latitude: 52.23102, longitude: 21.0115 }; // ~2m off second segment

  // At progress=0.2 (eased ~0.488), should be near the corner on the track, NOT cutting diagonally
  const mid = snapAndGlideAlongPolyline(prev, next, track, 0.2, 60);
  const onFirstLeg = Math.abs(mid.longitude - 21.0100) < 1e-5;
  const onSecondLeg = Math.abs(mid.latitude - 52.2310) < 1e-5;
  assert.ok(onFirstLeg || onSecondLeg, `Expected snapped point on track, got ${JSON.stringify(mid)}`);

  // Off-route (>60m away) falls back to direct ease-out interpolation
  const farPrev = { latitude: 52.2280, longitude: 21.0100 };
  const farNext = { latitude: 52.2280, longitude: 21.0120 };
  const farEnd = snapAndGlideAlongPolyline(farPrev, farNext, track, 1, 60);
  assert.deepEqual(farEnd, farNext);

  // Zero extrapolation when progress > 1
  const clampedEnd = snapAndGlideAlongPolyline(prev, next, track, 2.5, 60);
  assert.ok(clampedEnd.longitude <= 21.01151);
});

test('TA-4: getMetroTypicalHeadwayMinutes returns honest peak/off-peak/night Warsaw Metro headways', () => {
  // 08:30 Warsaw CET (07:30 UTC in winter) -> peak 4 min
  assert.equal(getMetroTypicalHeadwayMinutes(Date.parse('2026-12-27T07:30:00Z')), 4);
  // 12:30 Warsaw CET (11:30 UTC) -> midday off-peak 6 min
  assert.equal(getMetroTypicalHeadwayMinutes(Date.parse('2026-12-27T11:30:00Z')), 6);
  // 02:30 Warsaw CET (01:30 UTC) -> night 15 min
  assert.equal(getMetroTypicalHeadwayMinutes(Date.parse('2026-12-27T01:30:00Z')), 15);
});

test('W1: stale offline GTFS DB (>48h old) falls back to all imported services instead of empty', async () => {
  const db = await makeSqliteAdapter();
  try {
    await initializeGtfsSchema(db);
    const zipBytes = zipSync({
      'calendar_dates.txt': strToU8('service_id,date,exception_type\nSVC_OLD,20240101,1\n'),
      'routes.txt': strToU8('route_id,route_short_name,route_type\nR9,9,0\n'),
      'stops.txt': strToU8('stop_id,stop_name,stop_lat,stop_lon\ns1,Centrum,52.2304,21.0106\ns2,Rondo,52.2389,21.0504\n'),
      'trips.txt': strToU8('route_id,trip_id,service_id,trip_headsign,direction_id\nR9,T9,SVC_OLD,Gocławek,0\n'),
      'stop_times.txt': strToU8(
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
          'T9,12:10:00,12:10:00,s1,1\n' +
          'T9,12:20:00,12:20:00,s2,2\n'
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
      nowMs: Date.parse('2024-01-01T10:00:00Z'),
    });
    await finalizeGtfsIndexes(db);

    const nowMs = Date.parse('2026-12-27T11:00:00Z'); // 12:00 Warsaw CET
    const active = await getActiveServicesFromDb(db, nowMs);
    assert.equal(active, null, 'Stale DB should return null (all services fallback) instead of empty Set');

    const res = await getLocalStopDepartures(
      db,
      {
        id: 's1',
        name: 'Centrum',
        vehicleTypes: ['tram'],
        lines: ['9'],
        coordinate: { latitude: 52.2304, longitude: 21.0106 },
        distanceKm: 0,
        source: 'overpass',
      },
      { nowMs }
    );
    assert.ok(res && res.departures.length >= 1);
    assert.equal(res.departures[0].line, '9');
  } finally {
    await db.close();
  }
});

test('W1: early-morning 00:30 queries include >=24:00 overnight night-bus trips', async () => {
  const db = await makeSqliteAdapter();
  try {
    await initializeGtfsSchema(db);
    // 2026-12-27 00:30 Warsaw CET = 2026-12-26T23:30:00Z
    const nowMs = Date.parse('2026-12-26T23:30:00Z');
    const yestInfo = epochMsToWarsawDateInfo(nowMs - 86400 * 1000);
    const todayInfo = epochMsToWarsawDateInfo(nowMs);

    const zipBytes = zipSync({
      'calendar_dates.txt': strToU8(
        `service_id,date,exception_type\n` +
          `SVC_YEST,${yestInfo.yyyymmdd},1\n` +
          `SVC_TODAY,${todayInfo.yyyymmdd},1\n`
      ),
      'routes.txt': strToU8('route_id,route_short_name,route_type\nRN32,N32,3\n'),
      'stops.txt': strToU8('stop_id,stop_name,stop_lat,stop_lon\ns1,Centrum,52.2304,21.0106\ns2,Lotnisko,52.1657,20.9671\n'),
      'trips.txt': strToU8('route_id,trip_id,service_id,trip_headsign,direction_id\nRN32,TN32,SVC_YEST,Lotnisko Chopina,0\n'),
      'stop_times.txt': strToU8(
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
          'TN32,24:40:00,24:40:00,s1,1\n' +
          'TN32,25:05:00,25:05:00,s2,2\n'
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
      nowMs: nowMs - 86400 * 1000,
    });
    await finalizeGtfsIndexes(db);

    const res = await getLocalStopDepartures(
      db,
      {
        id: 's1',
        name: 'Centrum',
        vehicleTypes: ['bus'],
        lines: ['N32'],
        coordinate: { latitude: 52.2304, longitude: 21.0106 },
        distanceKm: 0,
        source: 'overpass',
      },
      { nowMs }
    );
    assert.ok(res && res.departures.length >= 1, 'Expected overnight 24:40:00 N32 departure at 00:30');
    assert.equal(res.departures[0].line, 'N32');
    assert.equal(res.departures[0].etaMinutes, 10);
  } finally {
    await db.close();
  }
});

test('W2 & #355: official ZTM GTFS primary URL, cache invalidation hook, and calendar_dates after trips', async () => {
  assert.equal(DEFAULT_GTFS_SOURCE_URL, 'https://gtfs.ztm.waw.pl/last');
  assert.equal(FALLBACK_GTFS_SOURCE_URL, 'https://mkuran.pl/gtfs/warsaw.zip');
  assert.ok(ALLOWED_GTFS_HOSTS.has('gtfs.ztm.waw.pl'));
  assert.ok(ALLOWED_GTFS_HOSTS.has('mkuran.pl'));

  let invalidated = 0;
  const unsub = registerGtfsDbInvalidationListener(() => {
    invalidated += 1;
  });
  try {
    notifyGtfsDbInvalidated();
    assert.equal(invalidated, 1);
  } finally {
    unsub();
    clearLocalGtfsRouterCaches();
  }
});

test('W3: isSafeHttpsUrl enforces strict HTTPS via URL parser and rejects credentials/control chars', () => {
  assert.equal(isSafeHttpsUrl('https://www.wtp.waw.pl/utrudnienia/'), true);
  assert.equal(isSafeHttpsUrl('http://www.wtp.waw.pl/utrudnienia/'), false);
  assert.equal(isSafeHttpsUrl('https://user:pass@www.wtp.waw.pl/'), false);
  assert.equal(isSafeHttpsUrl('https://user@www.wtp.waw.pl/'), false);
  assert.equal(isSafeHttpsUrl('https://www.wtp.waw.pl/\nfoo'), false);
  assert.equal(isSafeHttpsUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpsUrl(''), false);
  assert.equal(isSafeHttpsUrl(null), false);
});

test('UX-3: zero AI-slop purple/neon hex colors remain in src/ and bus uses cartographic steel-blue', () => {
  assert.equal(getLegDisplayColor({ mode: 'bus', line: '116', color: '' }), '#2B7A9E');

  const forbidden = /#(?:7C3AED|6B21A8|6B4C9A|4ADE80)\b/i;
  const walkDir = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkDir(full);
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8');
        assert.doesNotMatch(text, forbidden, `Forbidden AI color found in ${full}`);
      }
    }
  };
  walkDir(path.resolve('src'));
});
