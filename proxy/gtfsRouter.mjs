/**
 * gtfsRouter.mjs — Pure Node.js RAPTOR-style time-dependent GTFS transit router.
 *
 * Zero external dependencies (Node.js 22+ built-ins only).
 * Supports 0..5 transfers, vehicle type filtering, calendar/calendar_dates filtering,
 * spatial-grid walking transfers (~400 m), and live GPS-matched delay injection
 * from `delayCalculator.mjs`.
 */

import {
  classifyDelayStatus,
  epochMsToWarsawSecOfDay,
  haversineMeters,
  parseCsvLine,
} from './delayCalculator.mjs';

const WALK_SPEED_MPS = 1.33; // ~4.8 km/h
const MAX_ACCESS_WALK_METERS = 1200;
const MAX_TRANSFER_WALK_METERS = 400;
const TRANSFER_MIN_BUFFER_SEC = 120; // 2 min platform change buffer
const GRID_CELL_DEG = 0.005; // ~550 m latitude cell

const LEG_COLORS = {
  metro_M1: '#0052A5',
  metro_M2: '#D52B1E',
  tram: '#E07A2F',
  bus: '#6B4C9A',
  skm: '#2E7D32',
  wkd: '#00838F',
  walk: '#8F9890',
};

function legColor(vehicleType, line) {
  if (vehicleType === 'metro') {
    return String(line).toUpperCase() === 'M2' ? LEG_COLORS.metro_M2 : LEG_COLORS.metro_M1;
  }
  return LEG_COLORS[vehicleType] || LEG_COLORS.bus;
}

/**
 * Returns today's date string (`YYYYMMDD`) and weekday index (`0=Sun..6=Sat`)
 * in `Europe/Warsaw` timezone.
 */
export function getWarsawDateParts(epochMs = Date.now()) {
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Warsaw',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
    });
    const parts = {};
    for (const p of fmt.formatToParts(new Date(epochMs))) {
      parts[p.type] = p.value;
    }
    const wdMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    if (parts.year && parts.month && parts.day && parts.weekday in wdMap) {
      return {
        yyyymmdd: `${parts.year}${parts.month}${parts.day}`,
        weekday: wdMap[parts.weekday],
      };
    }
  } catch {
    // Fallback to UTC
  }
  const d = new Date(epochMs);
  const y = String(d.getUTCFullYear());
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return { yyyymmdd: `${y}${m}${day}`, weekday: d.getUTCDay() };
}

/**
 * Builds the set of active GTFS `service_id` values for a given date using
 * `calendar.txt` and `calendar_dates.txt` (if present). Returns `null` when
 * neither file exists so callers know not to filter out trips.
 */
export function buildActiveServiceIds(entries, yyyymmdd, weekday) {
  const calBuf = entries.get('calendar.txt');
  const cdBuf = entries.get('calendar_dates.txt');
  if (!calBuf && !cdBuf) return null;

  const active = new Set();
  const dayCols = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const todayCol = dayCols[weekday] ?? 'monday';

  if (calBuf) {
    const lines = calBuf.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
    if (lines.length > 1) {
      const hdr = parseCsvLine(lines[0]);
      const iSvc = hdr.indexOf('service_id');
      const iDay = hdr.indexOf(todayCol);
      const iStart = hdr.indexOf('start_date');
      const iEnd = hdr.indexOf('end_date');
      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        const svc = cols[iSvc];
        if (!svc) continue;
        if (
          cols[iDay] === '1' &&
          (!cols[iStart] || yyyymmdd >= cols[iStart]) &&
          (!cols[iEnd] || yyyymmdd <= cols[iEnd])
        ) {
          active.add(svc);
        }
      }
    }
  }

  if (cdBuf) {
    const lines = cdBuf.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
    if (lines.length > 1) {
      const hdr = parseCsvLine(lines[0]);
      const iSvc = hdr.indexOf('service_id');
      const iDate = hdr.indexOf('date');
      const iType = hdr.indexOf('exception_type');
      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        if (cols[iDate] !== yyyymmdd) continue;
        const svc = cols[iSvc];
        if (!svc) continue;
        if (cols[iType] === '1') active.add(svc);
        else if (cols[iType] === '2') active.delete(svc);
      }
    }
  }

  return active;
}

/**
 * Builds spatial-grid walking footpaths and route-pattern indices on top of
 * `buildGtfsIndex()` output so RAPTOR queries run in milliseconds.
 */
export function buildRaptorIndex(gtfsIndex) {
  const stopGrid = new Map();
  const cellKey = (lat, lon) =>
    `${Math.floor(lat / GRID_CELL_DEG)}:${Math.floor(lon / GRID_CELL_DEG)}`;

  for (const stop of gtfsIndex.stops.values()) {
    const key = cellKey(stop.lat, stop.lon);
    let bucket = stopGrid.get(key);
    if (!bucket) {
      bucket = [];
      stopGrid.set(key, bucket);
    }
    bucket.push(stop);
  }

  // Group trips by identical stop sequence signature (RAPTOR routes)
  const routePatterns = new Map();
  const stopToPatterns = new Map();

  for (const [tripId, stopTimes] of gtfsIndex.tripStopTimes) {
    if (!stopTimes || stopTimes.length < 2) continue;
    const trip = gtfsIndex.trips.get(tripId);
    if (!trip) continue;
    const patternKey = `${trip.line}|${stopTimes.map((s) => s.stopId).join('>')}`;
    let pattern = routePatterns.get(patternKey);
    if (!pattern) {
      pattern = {
        id: patternKey,
        line: trip.line,
        vehicleType: trip.vehicleType,
        headsign: trip.headsign,
        stopIds: stopTimes.map((s) => s.stopId),
        trips: [],
      };
      routePatterns.set(patternKey, pattern);
      for (let idx = 0; idx < pattern.stopIds.length; idx++) {
        const sId = pattern.stopIds[idx];
        let list = stopToPatterns.get(sId);
        if (!list) {
          list = [];
          stopToPatterns.set(sId, list);
        }
        list.push({ pattern, stopPos: idx });
      }
    }
    pattern.trips.push({
      tripId,
      serviceId: trip.serviceId || '',
      headsign: trip.headsign,
      stopTimes,
      firstDep: stopTimes[0].departureSec,
    });
  }

  // Sort trips within each pattern by first departure for fast earliest-trip scan
  for (const pattern of routePatterns.values()) {
    pattern.trips.sort((a, b) => a.firstDep - b.firstDep);
  }

  // Precompute walking transfers lazily via spatial grid helper
  const transferCache = new Map();
  function getWalkingTransfers(stopId) {
    const cached = transferCache.get(stopId);
    if (cached) return cached;
    const stop = gtfsIndex.stops.get(stopId);
    if (!stop) return [];

    const cy = Math.floor(stop.lat / GRID_CELL_DEG);
    const cx = Math.floor(stop.lon / GRID_CELL_DEG);
    const out = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const bucket = stopGrid.get(`${cy + dy}:${cx + dx}`);
        if (!bucket) continue;
        for (const other of bucket) {
          if (other.id === stopId) continue;
          const distM = haversineMeters(stop, other);
          if (distM <= MAX_TRANSFER_WALK_METERS) {
            out.push({
              toStopId: other.id,
              distanceM: distM,
              walkSec: Math.max(60, Math.round(distM / WALK_SPEED_MPS) + TRANSFER_MIN_BUFFER_SEC),
            });
          }
        }
      }
    }
    transferCache.set(stopId, out);
    return out;
  }

  function findNearbyStops(lat, lon, maxMeters = MAX_ACCESS_WALK_METERS) {
    const origin = { lat, lon };
    const radiusCells = Math.ceil(maxMeters / (GRID_CELL_DEG * 111320)) + 1;
    const cy = Math.floor(lat / GRID_CELL_DEG);
    const cx = Math.floor(lon / GRID_CELL_DEG);
    const matches = [];
    for (let dy = -radiusCells; dy <= radiusCells; dy++) {
      for (let dx = -radiusCells; dx <= radiusCells; dx++) {
        const bucket = stopGrid.get(`${cy + dy}:${cx + dx}`);
        if (!bucket) continue;
        for (const stop of bucket) {
          const distM = haversineMeters(origin, stop);
          if (distM <= maxMeters) {
            matches.push({ stop, distM, walkSec: Math.round(distM / WALK_SPEED_MPS) });
          }
        }
      }
    }
    matches.sort((a, b) => a.distM - b.distM);
    return matches.slice(0, 24);
  }

  return {
    stopToPatterns,
    getWalkingTransfers,
    findNearbyStops,
  };
}

/**
 * Runs a bounded RAPTOR transit search over real GTFS `stop_times` with optional
 * live GPS delay injection (`tripDelayMap`). Returns ranked `PlannedRoute`-compatible
 * itinerary objects.
 */
export function planGtfsRoutes(gtfsIndex, params) {
  const {
    fromLat,
    fromLon,
    toLat,
    toLon,
    departureMs = Date.now(),
    allowedTypes = null,
    maxTransfers = 5,
    maxOptions = 6,
    tripDelayMap = new Map(),
    activeServices = null,
  } = params;

  if (
    !gtfsIndex?.loaded ||
    !Number.isFinite(fromLat) ||
    !Number.isFinite(fromLon) ||
    !Number.isFinite(toLat) ||
    !Number.isFinite(toLon)
  ) {
    return [];
  }

  const raptor = gtfsIndex.raptor ?? (gtfsIndex.raptor = buildRaptorIndex(gtfsIndex));
  const safeMaxTransfers = Math.max(0, Math.min(5, Math.round(maxTransfers)));
  const safeMaxOptions = Math.max(1, Math.min(8, Math.round(maxOptions)));
  const depSecOfDay = epochMsToWarsawSecOfDay(departureMs);
  const typeSet =
    Array.isArray(allowedTypes) && allowedTypes.length > 0
      ? new Set(allowedTypes.map((t) => String(t).toLowerCase()))
      : null;

  const originStops = raptor.findNearbyStops(fromLat, fromLon, MAX_ACCESS_WALK_METERS);
  const destStops = raptor.findNearbyStops(toLat, toLon, MAX_ACCESS_WALK_METERS);
  if (originStops.length === 0 || destStops.length === 0) return [];

  const destWalkMap = new Map(destStops.map((d) => [d.stop.id, d]));

  // Round-indexed best arrival times and parent pointers: round[k] = Map<stopId, { timeSec, parent }>
  const bestAtStop = new Map();
  const rounds = [];
  const r0 = new Map();
  let markedStops = new Set();

  for (const o of originStops) {
    const arrSec = depSecOfDay + o.walkSec;
    r0.set(o.stop.id, { timeSec: arrSec, parent: null, walkAccessM: o.distM, walkAccessSec: o.walkSec });
    bestAtStop.set(o.stop.id, arrSec);
    markedStops.add(o.stop.id);
  }
  rounds.push(r0);

  const isServiceActive = (serviceId) => {
    if (!activeServices || !serviceId) return true;
    return activeServices.has(serviceId);
  };

  for (let k = 1; k <= safeMaxTransfers + 1; k++) {
    const currRound = new Map();
    const prevRound = rounds[k - 1];
    const nextMarked = new Set();

    // Collect patterns to scan from marked stops (earliest marked stopPos per pattern)
    const queuePatterns = new Map();
    for (const stopId of markedStops) {
      const hits = raptor.stopToPatterns.get(stopId);
      if (!hits) continue;
      for (const hit of hits) {
        if (typeSet && !typeSet.has(hit.pattern.vehicleType)) continue;
        const prevPos = queuePatterns.get(hit.pattern.id);
        if (!prevPos || hit.stopPos < prevPos.stopPos) {
          queuePatterns.set(hit.pattern.id, { pattern: hit.pattern, stopPos: hit.stopPos });
        }
      }
    }

    for (const { pattern, stopPos } of queuePatterns.values()) {
      let activeTrip = null;
      let boardPos = -1;
      let boardDelaySec = 0;
      let boardIsLive = false;
      let boardDepSec = 0;

      for (let pos = stopPos; pos < pattern.stopIds.length; pos++) {
        const stopId = pattern.stopIds[pos];

        // Propagate aboard active trip
        if (activeTrip) {
          const st = activeTrip.stopTimes[pos];
          const arrSec = st.arrivalSec + boardDelaySec;
          const knownBest = bestAtStop.get(stopId) ?? Infinity;
          if (arrSec < knownBest) {
            bestAtStop.set(stopId, arrSec);
            currRound.set(stopId, {
              timeSec: arrSec,
              parent: {
                kind: 'ride',
                prevRound: k - 1,
                fromStopId: pattern.stopIds[boardPos],
                toStopId: stopId,
                boardPos,
                alightPos: pos,
                pattern,
                trip: activeTrip,
                boardSec: boardDepSec,
                alightSec: arrSec,
                delaySec: boardDelaySec,
                isLive: boardIsLive,
              },
            });
            nextMarked.add(stopId);
          }
        }

        // Check if we can board an earlier (or first) trip at this stop
        const prevEntry = prevRound.get(stopId);
        if (prevEntry) {
          const needBoardBy = prevEntry.timeSec + (k > 1 ? TRANSFER_MIN_BUFFER_SEC : 0);
          for (const trip of pattern.trips) {
            if (!isServiceActive(trip.serviceId)) continue;
            const liveMatch = tripDelayMap instanceof Map ? tripDelayMap.get(trip.tripId) : null;
            const delaySec = liveMatch?.matched ? liveMatch.delaySeconds : 0;
            const depSec = trip.stopTimes[pos].departureSec + delaySec;
            if (depSec >= needBoardBy) {
              if (
                !activeTrip ||
                depSec < activeTrip.stopTimes[pos].departureSec + boardDelaySec
              ) {
                activeTrip = trip;
                boardPos = pos;
                boardDelaySec = delaySec;
                boardIsLive = Boolean(liveMatch?.matched);
                boardDepSec = depSec;
              }
              break;
            }
          }
        }
      }
    }

    // Footpath transfers from newly improved stops (available to next round)
    const rideImproved = Array.from(nextMarked);
    for (const stopId of rideImproved) {
      const baseEntry = currRound.get(stopId);
      if (!baseEntry) continue;
      for (const xfer of raptor.getWalkingTransfers(stopId)) {
        const arrSec = baseEntry.timeSec + xfer.walkSec;
        if (arrSec < (bestAtStop.get(xfer.toStopId) ?? Infinity)) {
          bestAtStop.set(xfer.toStopId, arrSec);
          currRound.set(xfer.toStopId, {
            timeSec: arrSec,
            parent: {
              kind: 'walk_transfer',
              prevRound: k,
              fromStopId: stopId,
              toStopId: xfer.toStopId,
              distanceM: xfer.distanceM,
              walkSec: xfer.walkSec,
            },
          });
          nextMarked.add(xfer.toStopId);
        }
      }
    }

    rounds.push(currRound);
    if (nextMarked.size === 0) break;
    markedStops = nextMarked;
  }

  // Reconstruct candidate journeys ending at destination-adjacent stops
  const candidates = [];
  const seenSig = new Set();

  for (let k = 1; k < rounds.length; k++) {
    for (const [stopId, dInfo] of destWalkMap) {
      const entry = rounds[k].get(stopId);
      if (!entry) continue;

      const rawLegs = [];
      let cursor = entry;
      let guard = 0;
      while (cursor && cursor.parent && guard++ < 20) {
        const p = cursor.parent;
        rawLegs.push(p);
        cursor = rounds[p.prevRound]?.get(p.fromStopId);
      }
      if (rawLegs.length === 0 || !cursor) continue;
      rawLegs.reverse();

      const rideLegs = rawLegs.filter((l) => l.kind === 'ride');
      if (rideLegs.length === 0) continue;

      const sig = rideLegs.map((l) => `${l.pattern.line}:${l.fromStopId}->${l.toStopId}:${l.trip.tripId}`).join('|');
      if (seenSig.has(sig)) continue;
      seenSig.add(sig);

      const legs = [];
      const steps = [];
      let totalDistanceKm = 0;
      let walkingMinutes = 0;
      let anyLive = false;
      let firstDelayMin = null;
      let firstStatus = 'scheduled';
      let nextDepartureInMinutes = null;

      const secToIso = (secOfDay) => new Date(departureMs + (secOfDay - depSecOfDay) * 1000).toISOString();

      // Access walk
      const accessDistKm = (cursor.walkAccessM ?? 0) / 1000;
      const accessMin = Math.round((cursor.walkAccessSec ?? 0) / 60);
      const firstStop = gtfsIndex.stops.get(rawLegs[0].fromStopId);
      if (accessDistKm >= 0.04 && firstStop) {
        legs.push({
          id: `gtfs-walk-access-${firstStop.id}`,
          mode: 'walk',
          color: LEG_COLORS.walk,
          fromName: 'Start',
          toName: firstStop.name,
          fromCoord: { latitude: fromLat, longitude: fromLon },
          toCoord: { latitude: firstStop.lat, longitude: firstStop.lon },
          distanceKm: accessDistKm,
          durationMinutes: Math.max(1, accessMin),
          departureTime: new Date(departureMs).toISOString(),
          arrivalTime: secToIso(depSecOfDay + (cursor.walkAccessSec ?? 0)),
          delayMinutes: null,
          status: 'scheduled',
          isLive: false,
          dataSource: 'ztm_proxy_live',
          coordinates: [
            { latitude: fromLat, longitude: fromLon },
            { latitude: firstStop.lat, longitude: firstStop.lon },
          ],
          alerts: [],
        });
        totalDistanceKm += accessDistKm;
        walkingMinutes += Math.max(1, accessMin);
      }

      // Ride & transfer legs
      for (let i = 0; i < rawLegs.length; i++) {
        const seg = rawLegs[i];
        const sFrom = gtfsIndex.stops.get(seg.fromStopId);
        const sTo = gtfsIndex.stops.get(seg.toStopId);
        if (!sFrom || !sTo) continue;

        if (seg.kind === 'walk_transfer') {
          const distKm = seg.distanceM / 1000;
          const mins = Math.max(1, Math.round(seg.walkSec / 60));
          legs.push({
            id: `gtfs-xfer-${i}-${seg.fromStopId}`,
            mode: 'walk',
            color: LEG_COLORS.walk,
            fromName: sFrom.name,
            toName: sTo.name,
            fromCoord: { latitude: sFrom.lat, longitude: sFrom.lon },
            toCoord: { latitude: sTo.lat, longitude: sTo.lon },
            distanceKm: distKm,
            durationMinutes: mins,
            delayMinutes: null,
            status: 'scheduled',
            isLive: false,
            dataSource: 'ztm_proxy_live',
            coordinates: [
              { latitude: sFrom.lat, longitude: sFrom.lon },
              { latitude: sTo.lat, longitude: sTo.lon },
            ],
            alerts: [],
          });
          steps.push({
            id: `gtfs-xfer-step-${i}`,
            mode: 'walk',
            instruction: `Przesiadka: ${sFrom.name} → ${sTo.name}`,
            fromName: sFrom.name,
            toName: sTo.name,
            distanceMeters: Math.round(seg.distanceM),
            durationMinutes: mins,
            coordinate: { latitude: sFrom.lat, longitude: sFrom.lon },
          });
          totalDistanceKm += distKm;
          walkingMinutes += mins;
          continue;
        }

        const interStops = seg.trip.stopTimes
          .slice(seg.boardPos, seg.alightPos + 1)
          .map((st) => ({
            id: st.stopId,
            name: st.stopName,
            coordinate: { latitude: st.lat, longitude: st.lon },
          }));
        const coords = interStops.map((s) => s.coordinate);
        let segDistKm = 0;
        for (let c = 1; c < coords.length; c++) {
          segDistKm +=
            haversineMeters(
              { lat: coords[c - 1].latitude, lon: coords[c - 1].longitude },
              { lat: coords[c].latitude, lon: coords[c].longitude }
            ) / 1000;
        }
        const durMin = Math.max(1, Math.round((seg.alightSec - seg.boardSec) / 60));
        const delayMin = seg.isLive ? Math.round(seg.delaySec / 60) : null;
        const status = seg.isLive ? classifyDelayStatus(delayMin) : 'scheduled';
        const etaMin = Math.max(0, Math.round((seg.boardSec - depSecOfDay) / 60));

        if (nextDepartureInMinutes === null) {
          nextDepartureInMinutes = etaMin;
          firstDelayMin = delayMin;
          firstStatus = status;
        }
        if (seg.isLive) anyLive = true;

        legs.push({
          id: `gtfs-ride-${i}-${seg.pattern.line}-${seg.trip.tripId}`,
          mode: seg.pattern.vehicleType,
          line: seg.pattern.line,
          vehicleType: seg.pattern.vehicleType,
          color: legColor(seg.pattern.vehicleType, seg.pattern.line),
          headsign: seg.trip.headsign || sTo.name,
          fromName: sFrom.name,
          toName: sTo.name,
          fromCoord: { latitude: sFrom.lat, longitude: sFrom.lon },
          toCoord: { latitude: sTo.lat, longitude: sTo.lon },
          stops: Math.max(1, interStops.length - 1),
          intermediateStops: interStops,
          distanceKm: segDistKm,
          durationMinutes: durMin,
          departureTime: secToIso(seg.boardSec),
          arrivalTime: secToIso(seg.alightSec),
          etaMinutes: etaMin,
          delayMinutes: delayMin,
          status,
          isLive: seg.isLive,
          dataSource: 'ztm_proxy_live',
          coordinates: coords,
          alerts: [],
        });

        steps.push({
          id: `gtfs-step-${i}-${seg.pattern.line}`,
          mode: seg.pattern.vehicleType,
          instruction: `${seg.pattern.line} → ${seg.trip.headsign || sTo.name}`,
          line: seg.pattern.line,
          headsign: seg.trip.headsign || sTo.name,
          fromName: sFrom.name,
          toName: sTo.name,
          stopsCount: Math.max(1, interStops.length - 1),
          distanceMeters: Math.round(segDistKm * 1000),
          durationMinutes: durMin,
          coordinate: { latitude: sFrom.lat, longitude: sFrom.lon },
        });
        totalDistanceKm += segDistKm;
      }

      // Egress walk
      const egressDistKm = dInfo.distM / 1000;
      const egressMin = Math.round(dInfo.walkSec / 60);
      const finalArrSec = entry.timeSec + dInfo.walkSec;
      if (egressDistKm >= 0.04) {
        legs.push({
          id: `gtfs-walk-egress-${dInfo.stop.id}`,
          mode: 'walk',
          color: LEG_COLORS.walk,
          fromName: dInfo.stop.name,
          toName: 'Cel',
          fromCoord: { latitude: dInfo.stop.lat, longitude: dInfo.stop.lon },
          toCoord: { latitude: toLat, longitude: toLon },
          distanceKm: egressDistKm,
          durationMinutes: Math.max(1, egressMin),
          departureTime: secToIso(entry.timeSec),
          arrivalTime: secToIso(finalArrSec),
          delayMinutes: null,
          status: 'scheduled',
          isLive: false,
          dataSource: 'ztm_proxy_live',
          coordinates: [
            { latitude: dInfo.stop.lat, longitude: dInfo.stop.lon },
            { latitude: toLat, longitude: toLon },
          ],
          alerts: [],
        });
        totalDistanceKm += egressDistKm;
        walkingMinutes += Math.max(1, egressMin);
      }

      const totalDurationMinutes = Math.max(1, Math.round((finalArrSec - depSecOfDay) / 60));
      const transfers = Math.max(0, rideLegs.length - 1);

      candidates.push({
        id: `gtfs-${rideLegs.map((l) => l.pattern.line).join('-')}-${rideLegs[0].fromStopId}-${rideLegs[rideLegs.length - 1].toStopId}-${totalDurationMinutes}`,
        mode: 'transit',
        label: 'alternative',
        hasTransitLeg: true,
        hasLiveSchedule: true,
        badges: rideLegs.map((l) => l.pattern.line),
        totalDurationMinutes,
        totalDistanceKm,
        departureTime: new Date(departureMs).toISOString(),
        arrivalTime: secToIso(finalArrSec),
        nextDepartureInMinutes,
        transfers,
        walkingMinutes,
        delayMinutes: firstDelayMin,
        status: firstStatus,
        isLive: anyLive,
        dataSource: 'ztm_proxy_live',
        legs,
        steps,
        alerts: [],
        warnings: [],
      });
    }
  }

  // Sort deterministically & assign single 'fastest' + optional 'fewest_transfers'
  candidates.sort(
    (a, b) =>
      a.totalDurationMinutes - b.totalDurationMinutes ||
      a.transfers - b.transfers ||
      a.walkingMinutes - b.walkingMinutes
  );

  if (candidates.length > 0) {
    candidates[0].label = 'fastest';
    const fewest = candidates.find(
      (r) => r.id !== candidates[0].id && r.transfers < candidates[0].transfers
    );
    if (fewest) {
      fewest.label = 'fewest_transfers';
    }
  }

  return candidates.slice(0, safeMaxOptions);
}
