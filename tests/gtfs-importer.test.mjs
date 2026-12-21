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
  cleanupTempDatabaseFiles,
  finalizeGtfsIndexes,
  initializeGtfsSchema,
  readGtfsMetadata,
  swapTempDatabaseFiles,
  writeGtfsMetadata,
} = await import('../src/services/gtfsDatabase.ts');

const {
  DEFAULT_GTFS_SOURCE_URL,
  getWarsawTargetDates,
  parseGtfsCsvLine,
  preflightGtfsDownload,
  sanitizeGtfsEntryName,
  StreamingUtf8LineSplitter,
  streamUnzipGtfsIntoDb,
  validateGtfsSourceUrl,
} = await import('../src/services/gtfsImporter.ts');

// Lightweight real SQLite adapter using built-in node:sqlite (when available in Node 22.5+/24)
async function makeMemorySqliteAdapter() {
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

function chunkBuffer(bytes, chunkSize) {
  let offset = 0;
  return async () => {
    if (offset >= bytes.byteLength) return null;
    const slice = bytes.subarray(offset, offset + chunkSize);
    offset += chunkSize;
    return slice;
  };
}

test('validateGtfsSourceUrl and sanitizeGtfsEntryName strictly allowlist HTTPS hosts and GTFS files', () => {
  assert.equal(validateGtfsSourceUrl(DEFAULT_GTFS_SOURCE_URL), DEFAULT_GTFS_SOURCE_URL);
  assert.equal(validateGtfsSourceUrl('https://gtfs.ztm.waw.pl/last'), 'https://gtfs.ztm.waw.pl/last');
  assert.equal(validateGtfsSourceUrl('http://mkuran.pl/gtfs/warsaw.zip'), null);
  assert.equal(validateGtfsSourceUrl('https://evil.example.com/warsaw.zip'), null);
  assert.equal(validateGtfsSourceUrl('https://user:pass@mkuran.pl/gtfs/warsaw.zip'), null);
  assert.equal(validateGtfsSourceUrl('https://mkuran.pl/gtfs/warsaw.zip?x=1'), null);

  assert.equal(sanitizeGtfsEntryName('stops.txt'), 'stops.txt');
  assert.equal(sanitizeGtfsEntryName('stop_times.txt'), 'stop_times.txt');
  assert.equal(sanitizeGtfsEntryName('shapes.txt'), null);
  assert.equal(sanitizeGtfsEntryName('../stops.txt'), null);
  assert.equal(sanitizeGtfsEntryName('sub/stops.txt'), null);
  assert.equal(sanitizeGtfsEntryName('stops.txt\0.exe'), null);
});

test('preflightGtfsDownload checks redirects stay allowlisted and rejects oversized Content-Length', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // Allowed redirect -> trailing slash
    let hop = 0;
    globalThis.fetch = async (url) => {
      hop++;
      if (hop === 1) {
        return new Response(null, {
          status: 301,
          headers: { Location: 'https://gtfs.ztm.waw.pl/last/' },
        });
      }
      assert.equal(String(url), 'https://gtfs.ztm.waw.pl/last/');
      return new Response(null, {
        status: 200,
        headers: { 'Content-Length': '50146503', ETag: '"abc"' },
      });
    };
    const info = await preflightGtfsDownload('https://gtfs.ztm.waw.pl/last');
    assert.equal(info.finalUrl, 'https://gtfs.ztm.waw.pl/last/');
    assert.equal(info.contentLength, 50146503);
    assert.equal(info.etag, '"abc"');

    // Disallowed redirect target -> rejected!
    globalThis.fetch = async () =>
      new Response(null, { status: 302, headers: { Location: 'https://evil.example.com/x.zip' } });
    await assert.rejects(
      () => preflightGtfsDownload(DEFAULT_GTFS_SOURCE_URL),
      /not allowlisted/i
    );

    // Oversized Content-Length -> rejected!
    globalThis.fetch = async () =>
      new Response(null, { status: 200, headers: { 'Content-Length': String(200 * 1024 * 1024) } });
    await assert.rejects(
      () => preflightGtfsDownload(DEFAULT_GTFS_SOURCE_URL),
      /maximum allowed size/i
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('StreamingUtf8LineSplitter handles Polish multi-byte UTF-8 and CRLF split across chunks + line cap', () => {
  const sample = 'stop_id,stop_name\r\nS1,"Świętokrzyska – Łódź Źródlana"\r\nS2,Wileński\r\n';
  const bytes = new TextEncoder().encode(sample);
  const splitter = new StreamingUtf8LineSplitter();
  const collected = [];

  // Feed 3 bytes at a time to force UTF-8 and CRLF splits across boundaries
  for (let i = 0; i < bytes.length; i += 3) {
    const chunk = bytes.subarray(i, Math.min(bytes.length, i + 3));
    collected.push(...splitter.push(chunk, i + 3 >= bytes.length));
  }

  assert.deepEqual(collected, [
    'stop_id,stop_name',
    'S1,"Świętokrzyska – Łódź Źródlana"',
    'S2,Wileński',
  ]);
  assert.deepEqual(parseGtfsCsvLine(collected[1]), ['S1', 'Świętokrzyska – Łódź Źródlana']);

  // Newline-free oversized line must throw to protect RAM
  const capped = new StreamingUtf8LineSplitter(16);
  assert.throws(() => capped.push(new TextEncoder().encode('x'.repeat(32))), /maximum allowed length/i);
});

test('streamUnzipGtfsIntoDb imports mini Warsaw GTFS ZIP into real SQLite, prevents SQLi, filters active dates', async () => {
  const nowMs = Date.parse('2026-12-21T10:00:00Z');
  const [today, tomorrow] = getWarsawTargetDates(nowMs);
  const oldDate = '20250101';

  const zipBytes = zipSync({
    'calendar_dates.txt': strToU8(
      `service_id,date,exception_type\n` +
        `SVC_TODAY,${today.yyyymmdd},1\n` +
        `SVC_TOMORROW,${tomorrow.yyyymmdd},1\n` +
        `SVC_OLD,${oldDate},1\n`
    ),
    'routes.txt': strToU8(
      'route_id,route_short_name,route_type\n' +
        'R17,17,0\n' +
        'R514,514,3\n'
    ),
    'stops.txt': strToU8(
      'stop_id,stop_name,stop_lat,stop_lon\n' +
        `S1,"Centrum'); DROP TABLE stops; --",52.2304,21.0106\n` +
        'S2,"Świętokrzyska",52.2354,21.0081\n'
    ),
    'trips.txt': strToU8(
      'route_id,trip_id,service_id,trip_headsign,direction_id\n' +
        'R17,T_TODAY,SVC_TODAY,Służewiec,0\n' +
        'R514,T_OLD,SVC_OLD,Wschodnia,0\n'
    ),
    'stop_times.txt': strToU8(
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
        'T_TODAY,10:00:00,10:00:00,S1,1\n' +
        'T_TODAY,10:05:00,10:05:00,S2,2\n' +
        'T_OLD,10:00:00,10:00:00,S1,1\n'
    ),
    // Ignored / skipped files
    'shapes.txt': strToU8('shape_id,shape_pt_lat,shape_pt_lon\nX,52.2,21.0\n'),
  });

  const db = await makeMemorySqliteAdapter();
  try {
    await initializeGtfsSchema(db);
    // Tiny chunk size forces streaming decompression across many iterations
    const stats = await streamUnzipGtfsIntoDb({
      readChunk: chunkBuffer(zipBytes, 64),
      db,
      nowMs,
      batchSize: 2,
      totalZipBytes: zipBytes.byteLength,
    });
    await finalizeGtfsIndexes(db);

    assert.equal(stats.stopsCount, 2);
    assert.equal(stats.routesCount, 2);
    assert.equal(stats.tripsCount, 1); // T_OLD filtered out!
    assert.equal(stats.stopTimesCount, 2); // T_OLD stop_time filtered out!

    const stops = await db.getAll('SELECT stop_id, name FROM stops ORDER BY stop_id');
    assert.equal(stops.length, 2);
    assert.equal(stops[0].name, "Centrum'); DROP TABLE stops; --"); // stored literally, table intact!
    assert.equal(stops[1].name, 'Świętokrzyska');

    await writeGtfsMetadata(db, {
      importedAt: new Date(nowMs).toISOString(),
      sourceUrl: DEFAULT_GTFS_SOURCE_URL,
      etag: '"test-etag"',
      lastModified: null,
      byteSize: zipBytes.byteLength,
      stopsCount: stats.stopsCount,
      routesCount: stats.routesCount,
      tripsCount: stats.tripsCount,
      stopTimesCount: stats.stopTimesCount,
      activeDates: stats.activeDates,
    });
    const meta = await readGtfsMetadata(db);
    assert.equal(meta?.etag, '"test-etag"');
    assert.equal(meta?.stopTimesCount, 2);
  } finally {
    await db.close();
  }
});

test('streamUnzipGtfsIntoDb rejects zip-bomb actual emitted bytes and swapTempDatabaseFiles preserves old DB on failure', async () => {
  // Zip-bomb byte cap enforced on actual decompressed output
  const bombZip = zipSync({
    'stops.txt': strToU8('stop_id,stop_name,stop_lat,stop_lon\n' + 'S1,Centrum,52.23,21.01\n'.repeat(100)),
  });
  const db = await makeMemorySqliteAdapter();
  try {
    await initializeGtfsSchema(db);
    await assert.rejects(
      () =>
        streamUnzipGtfsIntoDb({
          readChunk: chunkBuffer(bombZip, 128),
          db,
          maxEntryBytes: 500, // far below emitted bytes
        }),
      /exceeds max allowed size/i
    );
  } finally {
    await db.close();
  }

  // Atomic swap helper: when tmp DB is missing, active DB stays untouched
  const files = new Map([
    ['gtfs_warsaw.db', 'old-good-db'],
    ['gtfs_warsaw.db-wal', 'stale-wal'],
  ]);
  const ops = {
    exists: (n) => files.has(n),
    removeIfExists: (n) => files.delete(n),
    move: (from, to) => {
      files.set(to, files.get(from));
      files.delete(from);
    },
  };
  assert.throws(() => swapTempDatabaseFiles(ops), /does not exist/i);
  assert.equal(files.get('gtfs_warsaw.db'), 'old-good-db');

  // When tmp DB exists, sidecars are cleaned and tmp swaps atomically over old DB
  files.set('gtfs_warsaw.tmp.db', 'new-good-db');
  files.set('gtfs_warsaw.tmp.db-wal', 'tmp-wal');
  swapTempDatabaseFiles(ops);
  assert.equal(files.get('gtfs_warsaw.db'), 'new-good-db');
  assert.equal(files.has('gtfs_warsaw.tmp.db'), false);
  assert.equal(files.has('gtfs_warsaw.db-wal'), false);
  assert.equal(files.has('gtfs_warsaw.tmp.db-wal'), false);

  // Cleanup helper removes leftover temp DB + sidecars
  files.set('gtfs_warsaw.tmp.db', 'leftover');
  files.set('gtfs_warsaw.tmp.db-shm', 'leftover-shm');
  cleanupTempDatabaseFiles(ops);
  assert.equal(files.has('gtfs_warsaw.tmp.db'), false);
  assert.equal(files.has('gtfs_warsaw.tmp.db-shm'), false);
});
