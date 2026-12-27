/**
 * gtfsImporter.ts — Streaming on-device Warsaw GTFS ZIP -> SQLite importer.
 *
 * Security & memory design:
 * - Allowlisted HTTPS sources only (primary official `gtfs.ztm.waw.pl`,
 *   fallback `mkuran.pl`), preflighted with `HEAD` (`redirect: 'manual'`)
 *   to verify host + `Content-Length`.
 * - Streams ZIP chunks via `fflate` `Unzip` + `UnzipInflate` -> UTF-8 line splitter
 *   -> RFC 4180 CSV parser -> batched parameterized SQLite inserts.
 * - NEVER buffers `stop_times.txt` (454 MB uncompressed in real Warsaw feed) in RAM!
 * - Filters `trips` and `stop_times` to active services for today + tomorrow
 *   (`Europe/Warsaw`) when calendar data is present, cutting DB size ~5–10×.
 * - Enforces actual decompressed-byte caps, single-line length cap, duplicate entry
 *   rejection, path-traversal rejection, atomic temp-DB swap, and `finally` cleanup.
 */

import { Unzip, UnzipInflate } from 'fflate';
import {
  checkpointAndCloseDb,
  cleanupTempDatabaseFiles,
  createExpoSwapFileOps,
  finalizeGtfsIndexes,
  getGtfsDbStatus,
  GTFS_DB_NAME,
  GTFS_TMP_DB_NAME,
  initializeGtfsSchema,
  openExpoGtfsDatabase,
  sanitizeCalendarDateRow,
  sanitizeCalendarRow,
  sanitizeRouteRow,
  sanitizeStopRow,
  sanitizeStopTimeRow,
  sanitizeTripRow,
  SQL_INSERT_CALENDAR,
  SQL_INSERT_CALENDAR_DATE,
  SQL_INSERT_ROUTE,
  SQL_INSERT_STOP,
  SQL_INSERT_STOP_TIME,
  SQL_INSERT_TRIP,
  swapTempDatabaseFiles,
  writeGtfsMetadata,
  type GtfsCalendarDateRow,
  type GtfsCalendarRow,
  type GtfsDbAdapter,
  type GtfsDbMetadata,
  type SqlParam,
} from './gtfsDatabase';

export const DEFAULT_GTFS_SOURCE_URL = 'https://gtfs.ztm.waw.pl/last';
export const FALLBACK_GTFS_SOURCE_URL = 'https://mkuran.pl/gtfs/warsaw.zip';
export const ALLOWED_GTFS_HOSTS = new Set(['gtfs.ztm.waw.pl', 'mkuran.pl']);
export const ALLOWED_GTFS_FILES = new Set([
  'routes.txt',
  'stops.txt',
  'calendar.txt',
  'calendar_dates.txt',
  'trips.txt',
  'stop_times.txt',
]);

export const MAX_ZIP_BYTES = 160 * 1024 * 1024; // 160 MB compressed cap
export const MAX_ENTRY_BYTES = 520 * 1024 * 1024; // real stop_times.txt is ~454 MB
export const MAX_TOTAL_UNCOMPRESSED_BYTES = 600 * 1024 * 1024;
export const MAX_CSV_LINE_BYTES = 64 * 1024; // guard against newline-free OOM payloads
export const IMPORT_BATCH_SIZE = 2500;
export const STREAM_READ_CHUNK_BYTES = 256 * 1024;
const MAX_REDIRECTS = 3;
const HEAD_TIMEOUT_MS = 8000;

export type GtfsImportPhase =
  | 'checking'
  | 'downloading'
  | 'indexing'
  | 'swapping'
  | 'ready'
  | 'up_to_date'
  | 'error';

export interface GtfsImportProgress {
  phase: GtfsImportPhase;
  progress: number; // 0..1
  message: string;
  bytesRead?: number;
  totalBytes?: number;
  rowsIndexed?: number;
}

export interface GtfsPreflightInfo {
  finalUrl: string;
  contentLength: number | null;
  etag: string | null;
  lastModified: string | null;
}

export interface GtfsImportResult {
  status: 'imported' | 'up_to_date';
  meta: GtfsDbMetadata;
}

/**
 * Validates that a GTFS source URL is strictly HTTPS on an allowlisted host,
 * with no embedded credentials, whitespace, query string, or fragment.
 */
export function validateGtfsSourceUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\s\u0000-\u001f\u007f]/.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (!ALLOWED_GTFS_HOSTS.has(parsed.hostname.toLowerCase())) return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.search || parsed.hash) return null;
  return parsed.toString();
}

/**
 * Strictly validates a ZIP entry name against the GTFS allowlist and rejects
 * path traversal, subdirectories, backslashes, and null bytes.
 */
export function sanitizeGtfsEntryName(rawName: string): string | null {
  if (typeof rawName !== 'string' || !rawName) return null;
  if (
    rawName.includes('..') ||
    rawName.includes('/') ||
    rawName.includes('\\') ||
    rawName.includes('\0')
  ) {
    return null;
  }
  return ALLOWED_GTFS_FILES.has(rawName) ? rawName : null;
}

/**
 * RFC 4180 quote-safe CSV line parser.
 */
export function parseGtfsCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/**
 * Streaming UTF-8 line splitter safe across arbitrary chunk boundaries,
 * multi-byte Polish characters (ą ć ę ł ń ó ś ź ż), CRLF splits, and BOM.
 * Enforces `MAX_CSV_LINE_BYTES` so a newline-free payload cannot exhaust RAM.
 */
export class StreamingUtf8LineSplitter {
  private decoder: TextDecoder | null;
  private remainder = '';
  private strippedBom = false;
  private readonly maxLineBytes: number;

  constructor(maxLineBytes: number = MAX_CSV_LINE_BYTES) {
    this.maxLineBytes = maxLineBytes;
    this.decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
  }

  private decodeChunk(chunk: Uint8Array, isFinal: boolean): string {
    if (this.decoder) {
      return this.decoder.decode(chunk, { stream: !isFinal });
    }
    let out = '';
    for (let i = 0; i < chunk.length; i++) {
      out += String.fromCharCode(chunk[i]);
    }
    return out;
  }

  push(chunk: Uint8Array, isFinal: boolean = false): string[] {
    let text = this.decodeChunk(chunk, isFinal);
    if (!this.strippedBom && text.length > 0) {
      this.strippedBom = true;
      if (text.charCodeAt(0) === 0xfeff) {
        text = text.slice(1);
      }
    }

    const combined = this.remainder + text;
    const lines: string[] = [];
    let start = 0;

    for (let i = 0; i < combined.length; i++) {
      if (combined.charCodeAt(i) === 10 /* \n */) {
        let end = i;
        if (end > start && combined.charCodeAt(end - 1) === 13 /* \r */) {
          end--;
        }
        const line = combined.slice(start, end);
        if (line.length > 0) {
          if (line.length > this.maxLineBytes) {
            throw new Error('GTFS CSV line exceeds maximum allowed length');
          }
          lines.push(line);
        }
        start = i + 1;
      }
    }

    this.remainder = combined.slice(start);
    if (this.remainder.length > this.maxLineBytes) {
      throw new Error('GTFS CSV line exceeds maximum allowed length');
    }

    if (isFinal && this.remainder.length > 0) {
      const last = this.remainder.endsWith('\r')
        ? this.remainder.slice(0, -1)
        : this.remainder;
      this.remainder = '';
      if (last.length > 0) lines.push(last);
    }

    return lines;
  }
}

/**
 * Returns `[today, tomorrow]` as `{ yyyymmdd, weekday }` pairs in `Europe/Warsaw`.
 */
export function getWarsawTargetDates(
  nowMs: number = Date.now()
): { yyyymmdd: string; weekday: number }[] {
  const results: { yyyymmdd: string; weekday: number }[] = [];
  const wdMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  for (const offsetDays of [0, 1]) {
    const ms = nowMs + offsetDays * 86400000;
    try {
      const fmt = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Warsaw',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
      });
      const map: Record<string, string> = {};
      for (const p of fmt.formatToParts(new Date(ms))) {
        map[p.type] = p.value;
      }
      if (map.year && map.month && map.day && map.weekday in wdMap) {
        results.push({
          yyyymmdd: `${map.year}${map.month}${map.day}`,
          weekday: wdMap[map.weekday],
        });
        continue;
      }
    } catch {
      // Fallback to UTC
    }
    const d = new Date(ms);
    results.push({
      yyyymmdd: `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`,
      weekday: d.getUTCDay(),
    });
  }
  return results;
}

/**
 * Computes active GTFS `service_id` values for the given target dates.
 */
export function computeActiveServicesForDates(
  calendars: readonly GtfsCalendarRow[],
  calendarDates: readonly GtfsCalendarDateRow[],
  targetDates: readonly { yyyymmdd: string; weekday: number }[]
): Set<string> | null {
  if (calendars.length === 0 && calendarDates.length === 0) return null;

  const active = new Set<string>();
  const dayKeys = [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
  ] as const;

  for (const target of targetDates) {
    const daySet = new Set<string>();
    const dayKey = dayKeys[target.weekday] ?? 'monday';
    for (const cal of calendars) {
      if (
        cal[dayKey] === 1 &&
        target.yyyymmdd >= cal.startDate &&
        target.yyyymmdd <= cal.endDate
      ) {
        daySet.add(cal.serviceId);
      }
    }
    for (const cd of calendarDates) {
      if (cd.date !== target.yyyymmdd) continue;
      if (cd.exceptionType === 1) daySet.add(cd.serviceId);
      else if (cd.exceptionType === 2) daySet.delete(cd.serviceId);
    }
    for (const id of daySet) active.add(id);
  }
  return active;
}

function createAbortError(): Error {
  const err = new Error('GTFS import cancelled');
  err.name = 'AbortError';
  return err;
}

/**
 * Preflights the GTFS download with `HEAD` (`redirect: 'manual'`), ensuring every
 * redirect stays on the HTTPS host allowlist and `Content-Length <= MAX_ZIP_BYTES`.
 */
export async function preflightGtfsDownload(
  sourceUrl: string,
  signal?: AbortSignal
): Promise<GtfsPreflightInfo> {
  let currentUrl = validateGtfsSourceUrl(sourceUrl);
  if (!currentUrl) {
    throw new Error('GTFS source URL is not allowlisted');
  }
  const initialHost = new URL(currentUrl).hostname.toLowerCase();

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (signal?.aborted) throw createAbortError();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HEAD_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const res = await fetch(currentUrl, {
        method: 'HEAD',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'User-Agent': 'LocalWalkApp/1.0' },
      });

      if (
        res.status === 301 ||
        res.status === 302 ||
        res.status === 303 ||
        res.status === 307 ||
        res.status === 308
      ) {
        const loc = res.headers.get('location');
        if (!loc) throw new Error('GTFS redirect missing Location header');
        const resolved = new URL(loc, currentUrl).toString();
        const safeNext = validateGtfsSourceUrl(resolved);
        if (!safeNext) {
          throw new Error('GTFS redirect target is not allowlisted');
        }
        if (
          initialHost === 'gtfs.ztm.waw.pl' &&
          new URL(safeNext).hostname.toLowerCase() !== 'gtfs.ztm.waw.pl'
        ) {
          throw new Error('GTFS redirect target is not allowlisted');
        }
        currentUrl = safeNext;
        continue;
      }

      if (!res.ok) {
        throw new Error(`GTFS preflight HTTP ${res.status}`);
      }

      const rawLen = res.headers.get('content-length');
      const contentLength = rawLen ? Number.parseInt(rawLen, 10) : null;
      if (
        contentLength !== null &&
        Number.isFinite(contentLength) &&
        contentLength > MAX_ZIP_BYTES
      ) {
        throw new Error('GTFS archive exceeds maximum allowed size');
      }

      return {
        finalUrl: currentUrl,
        contentLength: contentLength !== null && Number.isFinite(contentLength) ? contentLength : null,
        etag: res.headers.get('etag'),
        lastModified: res.headers.get('last-modified'),
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  throw new Error('Too many GTFS redirects');
}

interface PendingBatch {
  sql: string;
  params: SqlParam[];
}

export interface StreamImportStats {
  stopsCount: number;
  routesCount: number;
  tripsCount: number;
  stopTimesCount: number;
  activeDates: string[];
  totalUncompressedBytes: number;
}

export interface StreamUnzipOptions {
  /** Reads next chunk of the ZIP file; return `null` or empty Uint8Array at EOF. */
  readChunk: () => Promise<Uint8Array | null>;
  /** Optional second-pass reader factory if `stop_times.txt` appeared before `trips.txt`. */
  reopenReader?: () => Promise<() => Promise<Uint8Array | null>>;
  db: GtfsDbAdapter;
  nowMs?: number;
  maxEntryBytes?: number;
  maxTotalBytes?: number;
  batchSize?: number;
  totalZipBytes?: number;
  filterActiveDates?: boolean;
  signal?: AbortSignal;
  onProgress?: (event: GtfsImportProgress) => void;
}

/**
 * Streams a GTFS ZIP into an initialized SQLite database using `fflate` `Unzip`,
 * enforcing actual emitted-byte zip-bomb limits, path-traversal guards, line-length
 * caps, duplicate-entry checks, active-service filtering, and batched transactions.
 */
export async function streamUnzipGtfsIntoDb(
  options: StreamUnzipOptions
): Promise<StreamImportStats> {
  const {
    db,
    nowMs = Date.now(),
    maxEntryBytes = MAX_ENTRY_BYTES,
    maxTotalBytes = MAX_TOTAL_UNCOMPRESSED_BYTES,
    batchSize = IMPORT_BATCH_SIZE,
    totalZipBytes = 0,
    filterActiveDates = true,
    signal,
    onProgress,
  } = options;

  const targetDates = getWarsawTargetDates(nowMs);
  const calendars: GtfsCalendarRow[] = [];
  const calendarDates: GtfsCalendarDateRow[] = [];
  const pendingTrips: { cols: string[]; header: Map<string, number> }[] = [];
  const activeTripIds = new Set<string>();

  let activeServices: Set<string> | null = null;
  let servicesComputed = false;
  let deferredStopTimes = false;

  let stopsCount = 0;
  let routesCount = 0;
  let tripsCount = 0;
  let stopTimesCount = 0;
  let totalUncompressedBytes = 0;
  let rowsIndexed = 0;

  const pendingOps: PendingBatch[] = [];
  const flushOps = async () => {
    if (pendingOps.length === 0) return;
    const batch = pendingOps.splice(0, pendingOps.length);
    await db.withTransaction(async () => {
      for (const op of batch) {
        await db.run(op.sql, op.params);
      }
    });
  };

  const ensureActiveServices = () => {
    if (servicesComputed) return activeServices;
    servicesComputed = true;
    if (!filterActiveDates) {
      activeServices = null;
      return null;
    }
    const computed = computeActiveServicesForDates(calendars, calendarDates, targetDates);
    activeServices = computed && computed.size > 0 ? computed : null;
    return activeServices;
  };

  const flushPendingTrips = async () => {
    if (pendingTrips.length === 0) return;
    const svcSet = ensureActiveServices();
    const list = pendingTrips.splice(0, pendingTrips.length);
    for (const { cols, header } of list) {
      const iTrip = header.get('trip_id') ?? -1;
      const iRoute = header.get('route_id') ?? -1;
      const iSvc = header.get('service_id') ?? -1;
      const iHead = header.get('trip_headsign') ?? -1;
      const iDir = header.get('direction_id') ?? -1;
      const row = sanitizeTripRow(
        cols[iTrip] ?? '',
        cols[iRoute] ?? '',
        iSvc >= 0 ? cols[iSvc] ?? '' : '',
        iHead >= 0 ? cols[iHead] ?? '' : '',
        iDir >= 0 ? cols[iDir] ?? '' : ''
      );
      if (!row) continue;
      if (svcSet && row.serviceId && !svcSet.has(row.serviceId)) continue;
      activeTripIds.add(row.tripId);
      pendingOps.push({
        sql: SQL_INSERT_TRIP,
        params: [row.tripId, row.routeId, row.serviceId, row.headsign, row.directionId],
      });
      tripsCount++;
      rowsIndexed++;
      if (pendingOps.length >= batchSize) await flushOps();
    }
  };

  const runPass = async (
    readChunk: () => Promise<Uint8Array | null>,
    mode: 'main' | 'stop_times_only'
  ) => {
    const seenEntries = new Set<string>();
    let passError: Error | null = null;
    let bytesRead = 0;

    // Buffer synchronous fflate emissions per readChunk for async SQLite backpressure
    let activeEntryLines: { entry: string; lines: string[]; header: Map<string, number> | null }[] = [];

    const unzipper = new Unzip((file) => {
      if (passError) return;
      const cleanName = sanitizeGtfsEntryName(file.name);
      if (!cleanName) return;
      if (mode === 'stop_times_only' && cleanName !== 'stop_times.txt') return;
      if (seenEntries.has(cleanName)) {
        passError = new Error(`Duplicate GTFS entry: ${cleanName}`);
        return;
      }
      seenEntries.add(cleanName);

      if (mode === 'main' && cleanName === 'stop_times.txt' && !seenEntries.has('trips.txt')) {
        deferredStopTimes = true;
        return;
      }

      const splitter = new StreamingUtf8LineSplitter(MAX_CSV_LINE_BYTES);
      const entryState = {
        entry: cleanName,
        lines: [] as string[],
        header: null as Map<string, number> | null,
      };
      let entryBytes = 0;

      file.ondata = (err, data, final) => {
        if (passError) return;
        if (err) {
          passError = err instanceof Error ? err : new Error(String(err));
          return;
        }
        entryBytes += data.byteLength;
        totalUncompressedBytes += data.byteLength;
        if (entryBytes > maxEntryBytes) {
          passError = new Error(`GTFS entry exceeds max allowed size: ${cleanName}`);
          return;
        }
        if (totalUncompressedBytes > maxTotalBytes) {
          passError = new Error('GTFS archive exceeds max uncompressed size');
          return;
        }
        try {
          const lines = splitter.push(data, final);
          if (lines.length > 0) {
            for (let i = 0; i < lines.length; i++) {
              entryState.lines.push(lines[i]);
            }
            if (!activeEntryLines.includes(entryState)) {
              activeEntryLines.push(entryState);
            }
          }
        } catch (splitErr) {
          passError = splitErr instanceof Error ? splitErr : new Error(String(splitErr));
        }
      };

      file.start();
    });
    unzipper.register(UnzipInflate);

    const headerMapByEntry = new Map<string, Map<string, number>>();
    const processLine = async (entry: string, line: string) => {
      const cols = parseGtfsCsvLine(line);
      let header = headerMapByEntry.get(entry);
      if (!header) {
        header = new Map<string, number>();
        for (let i = 0; i < cols.length; i++) {
          header.set(cols[i].trim(), i);
        }
        headerMapByEntry.set(entry, header);
        return;
      }

      if (entry === 'stops.txt') {
        const row = sanitizeStopRow(
          cols[header.get('stop_id') ?? -1] ?? '',
          cols[header.get('stop_name') ?? -1] ?? '',
          cols[header.get('stop_lat') ?? -1] ?? '',
          cols[header.get('stop_lon') ?? -1] ?? ''
        );
        if (!row) return;
        pendingOps.push({
          sql: SQL_INSERT_STOP,
          params: [row.stopId, row.name, row.lat, row.lon],
        });
        stopsCount++;
        rowsIndexed++;
      } else if (entry === 'routes.txt') {
        const iType = header.get('route_type');
        const row = sanitizeRouteRow(
          cols[header.get('route_id') ?? -1] ?? '',
          cols[header.get('route_short_name') ?? -1] ?? '',
          iType !== undefined ? cols[iType] : undefined
        );
        if (!row) return;
        pendingOps.push({
          sql: SQL_INSERT_ROUTE,
          params: [row.routeId, row.shortName, row.vehicleType],
        });
        routesCount++;
        rowsIndexed++;
      } else if (entry === 'calendar.txt') {
        const row = sanitizeCalendarRow({
          serviceId: cols[header.get('service_id') ?? -1] ?? '',
          monday: cols[header.get('monday') ?? -1] ?? '',
          tuesday: cols[header.get('tuesday') ?? -1] ?? '',
          wednesday: cols[header.get('wednesday') ?? -1] ?? '',
          thursday: cols[header.get('thursday') ?? -1] ?? '',
          friday: cols[header.get('friday') ?? -1] ?? '',
          saturday: cols[header.get('saturday') ?? -1] ?? '',
          sunday: cols[header.get('sunday') ?? -1] ?? '',
          startDate: cols[header.get('start_date') ?? -1] ?? '',
          endDate: cols[header.get('end_date') ?? -1] ?? '',
        });
        if (!row) return;
        calendars.push(row);
        pendingOps.push({
          sql: SQL_INSERT_CALENDAR,
          params: [
            row.serviceId,
            row.monday,
            row.tuesday,
            row.wednesday,
            row.thursday,
            row.friday,
            row.saturday,
            row.sunday,
            row.startDate,
            row.endDate,
          ],
        });
        rowsIndexed++;
      } else if (entry === 'calendar_dates.txt') {
        const row = sanitizeCalendarDateRow(
          cols[header.get('service_id') ?? -1] ?? '',
          cols[header.get('date') ?? -1] ?? '',
          cols[header.get('exception_type') ?? -1] ?? ''
        );
        if (!row) return;
        calendarDates.push(row);
        pendingOps.push({
          sql: SQL_INSERT_CALENDAR_DATE,
          params: [row.serviceId, row.date, row.exceptionType],
        });
        rowsIndexed++;
      } else if (entry === 'trips.txt') {
        pendingTrips.push({ cols, header });
        if (
          (servicesComputed ||
            (seenEntries.has('calendar.txt') && seenEntries.has('calendar_dates.txt'))) &&
          pendingTrips.length >= batchSize
        ) {
          await flushPendingTrips();
        }
      } else if (entry === 'stop_times.txt') {
        if (pendingTrips.length > 0) {
          await flushPendingTrips();
        }
        const row = sanitizeStopTimeRow(
          cols[header.get('trip_id') ?? -1] ?? '',
          cols[header.get('stop_id') ?? -1] ?? '',
          cols[header.get('stop_sequence') ?? -1] ?? '',
          cols[header.get('arrival_time') ?? -1] ?? '',
          cols[header.get('departure_time') ?? -1] ?? ''
        );
        if (!row) return;
        if (activeServices && !activeTripIds.has(row.tripId)) return;
        if (!activeServices && activeTripIds.size > 0 && !activeTripIds.has(row.tripId)) return;
        pendingOps.push({
          sql: SQL_INSERT_STOP_TIME,
          params: [row.tripId, row.stopId, row.stopSequence, row.arrivalSec, row.departureSec],
        });
        stopTimesCount++;
        rowsIndexed++;
      }

      if (pendingOps.length >= batchSize) {
        await flushOps();
      }
    };

    while (true) {
      if (signal?.aborted) throw createAbortError();
      const chunk = await readChunk();
      if (!chunk || chunk.byteLength === 0) {
        unzipper.push(new Uint8Array(0), true);
      } else {
        bytesRead += chunk.byteLength;
        unzipper.push(chunk, false);
      }

      if (passError) throw passError;

      if (activeEntryLines.length > 0) {
        const queued = activeEntryLines;
        activeEntryLines = [];
        for (const state of queued) {
          const lines = state.lines.splice(0, state.lines.length);
          for (const line of lines) {
            await processLine(state.entry, line);
          }
        }
      }

      if (totalZipBytes > 0) {
        const frac = Math.min(0.95, bytesRead / totalZipBytes);
        onProgress?.({
          phase: 'indexing',
          progress: frac,
          message: `Indexing GTFS (${rowsIndexed.toLocaleString('en-US')} rows)...`,
          bytesRead,
          totalBytes: totalZipBytes,
          rowsIndexed,
        });
      }

      if (!chunk || chunk.byteLength === 0) break;
    }
  };

  await runPass(options.readChunk, 'main');
  await flushPendingTrips();
  await flushOps();

  if (deferredStopTimes) {
    if (!options.reopenReader) {
      throw new Error('stop_times.txt appeared before trips.txt and no reopenReader was provided');
    }
    const secondRead = await options.reopenReader();
    await runPass(secondRead, 'stop_times_only');
    await flushOps();
  }

  return {
    stopsCount,
    routesCount,
    tripsCount,
    stopTimesCount,
    activeDates: targetDates.map((d) => d.yyyymmdd),
    totalUncompressedBytes,
  };
}

/**
 * Downloads Warsaw GTFS ZIP into app-private cache, streams it into
 * `gtfs_warsaw.tmp.db`, creates indexes, validates counts, and atomically
 * swaps into `gtfs_warsaw.db`. Always cleans up temp files in `finally`.
 */
export async function importWarsawGtfs(options?: {
  sourceUrl?: string;
  force?: boolean;
  signal?: AbortSignal;
  onProgress?: (event: GtfsImportProgress) => void;
}): Promise<GtfsImportResult> {
  const explicitSource = options?.sourceUrl !== undefined;
  const candidateUrls: string[] = [];
  if (explicitSource) {
    const validated = validateGtfsSourceUrl(options?.sourceUrl);
    if (!validated) {
      throw new Error('Invalid GTFS source URL');
    }
    candidateUrls.push(validated);
  } else {
    candidateUrls.push(DEFAULT_GTFS_SOURCE_URL, FALLBACK_GTFS_SOURCE_URL);
  }

  const { signal, onProgress } = options ?? {};

  onProgress?.({ phase: 'checking', progress: 0.02, message: 'Checking GTFS feed...' });
  let preflight: GtfsPreflightInfo | null = null;
  let lastPreflightErr: unknown = null;
  for (const candidateUrl of candidateUrls) {
    if (signal?.aborted) throw createAbortError();
    try {
      preflight = await preflightGtfsDownload(candidateUrl, signal);
      break;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastPreflightErr = err;
    }
  }
  if (!preflight) {
    throw lastPreflightErr instanceof Error
      ? lastPreflightErr
      : new Error('Unable to reach GTFS feed');
  }

  if (!options?.force && preflight.etag) {
    const existing = await getGtfsDbStatus();
    if (existing.ready && existing.meta && existing.meta.etag === preflight.etag) {
      onProgress?.({ phase: 'up_to_date', progress: 1, message: 'GTFS database is up to date' });
      return { status: 'up_to_date', meta: existing.meta };
    }
  }

  // Lazy-load Expo 54 native modules so Node tests never crash
  const fs = require('expo-file-system') as typeof import('expo-file-system');
  const ops = createExpoSwapFileOps();
  const tempZip = new fs.File(fs.Paths.cache, `gtfs_warsaw_${Date.now()}.zip`);
  let tmpDb: GtfsDbAdapter | null = null;
  let tmpDbClosed = false;

  try {
    if (signal?.aborted) throw createAbortError();
    onProgress?.({
      phase: 'downloading',
      progress: 0.05,
      message: 'Downloading Warsaw GTFS archive...',
      totalBytes: preflight.contentLength ?? undefined,
    });

    await fs.File.downloadFileAsync(preflight.finalUrl, tempZip, { idempotent: true });
    if (signal?.aborted) throw createAbortError();

    const actualSize = tempZip.size ?? 0;
    if (actualSize <= 0 || actualSize > MAX_ZIP_BYTES) {
      throw new Error('Downloaded GTFS archive size is out of allowed bounds');
    }

    cleanupTempDatabaseFiles(ops, GTFS_TMP_DB_NAME);
    tmpDb = await openExpoGtfsDatabase(GTFS_TMP_DB_NAME);
    await initializeGtfsSchema(tmpDb);

    const openChunkReader = () => {
      const handle = tempZip.open();
      return {
        readChunk: async (): Promise<Uint8Array | null> => {
          const bytes = handle.readBytes(STREAM_READ_CHUNK_BYTES);
          return bytes && bytes.byteLength > 0 ? bytes : null;
        },
        close: () => {
          try {
            handle.close();
          } catch {
            // ignore
          }
        },
      };
    };

    const firstHandle = openChunkReader();
    const extraHandles: ReturnType<typeof openChunkReader>[] = [];
    let stats: StreamImportStats;
    try {
      stats = await streamUnzipGtfsIntoDb({
        readChunk: firstHandle.readChunk,
        reopenReader: async () => {
          const handle = openChunkReader();
          extraHandles.push(handle);
          return handle.readChunk;
        },
        db: tmpDb,
        totalZipBytes: actualSize,
        signal,
        onProgress,
      });
    } finally {
      firstHandle.close();
      for (const h of extraHandles) h.close();
    }

    if (
      stats.stopsCount === 0 ||
      stats.routesCount === 0 ||
      stats.tripsCount === 0 ||
      stats.stopTimesCount === 0
    ) {
      throw new Error('Imported GTFS archive is missing required transit records');
    }

    onProgress?.({ phase: 'swapping', progress: 0.96, message: 'Creating SQLite indexes...' });
    await finalizeGtfsIndexes(tmpDb);

    const meta: GtfsDbMetadata = {
      importedAt: new Date().toISOString(),
      sourceUrl: preflight.finalUrl,
      etag: preflight.etag,
      lastModified: preflight.lastModified,
      byteSize: actualSize,
      stopsCount: stats.stopsCount,
      routesCount: stats.routesCount,
      tripsCount: stats.tripsCount,
      stopTimesCount: stats.stopTimesCount,
      activeDates: stats.activeDates,
    };
    await writeGtfsMetadata(tmpDb, meta);

    await checkpointAndCloseDb(tmpDb);
    tmpDbClosed = true;
    swapTempDatabaseFiles(ops, GTFS_TMP_DB_NAME, GTFS_DB_NAME);

    onProgress?.({ phase: 'ready', progress: 1, message: 'GTFS database ready', rowsIndexed: stats.stopTimesCount });
    return { status: 'imported', meta };
  } catch (err) {
    if (tmpDb && !tmpDbClosed) {
      try {
        await tmpDb.close();
      } catch {
        // ignore
      }
      tmpDbClosed = true;
    }
    cleanupTempDatabaseFiles(ops, GTFS_TMP_DB_NAME);
    const message = err instanceof Error ? err.message : 'GTFS import failed';
    onProgress?.({ phase: 'error', progress: 0, message });
    throw err;
  } finally {
    try {
      if (tempZip.exists) tempZip.delete();
    } catch {
      // Best-effort temp ZIP cleanup
    }
  }
}
