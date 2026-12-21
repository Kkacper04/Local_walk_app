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
  QUICK_WARSAW_DESTINATIONS,
  buildLiveVehiclesGeoJson,
  buildRoutesGeoJSON,
  computeRouteBounds,
  flattenRouteCoordinates,
  formatArrivalClock,
  formatDepartureCountdown,
  formatEtaMinutes,
  formatLocalizedStepInstruction,
  formatStepDistance,
  formatStopWaitMinutes,
  formatTransfersLabel,
  formatVehicleAge,
  getLegDisplayColor,
  getLiveVehicleColor,
  getRouteLabelText,
  getVehicleTypeDisplayName,
  hasPublicTransitLeg,
  mapFilterToVehicleTypes,
  resolveDepartureBadge,
} = await import('../src/utils/navigationHelpers.ts');

test('resolveDepartureBadge strictly refuses to show live status when isLive is false', () => {
  // Even if caller mistakenly passes delayed + delayMinutes: 5, !isLive MUST NOT claim live
  assert.equal(resolveDepartureBadge('delayed', 5, false, 'pl'), null);
  assert.equal(resolveDepartureBadge('on_time', 0, false, 'en'), null);
  assert.equal(resolveDepartureBadge('unavailable', null, false, 'pl'), null);
  assert.equal(resolveDepartureBadge('unavailable', null, true, 'en'), null);

  // Only real GTFS scheduled status displays Scheduled / Wg rozkładu
  const pl = resolveDepartureBadge('scheduled', null, false, 'pl');
  assert.equal(pl.kind, 'scheduled');
  assert.equal(pl.isLive, false);
  assert.equal(pl.label, 'Wg rozkładu');

  const en = resolveDepartureBadge('scheduled', null, false, 'en');
  assert.equal(en.kind, 'scheduled');
  assert.equal(en.isLive, false);
  assert.equal(en.label, 'Scheduled');

  // Approaching live GPS vehicle (no schedule delay computed)
  const gpsPl = resolveDepartureBadge('live_gps', null, true, 'pl');
  assert.equal(gpsPl.kind, 'live_gps');
  assert.equal(gpsPl.isLive, true);
  assert.equal(gpsPl.label, 'GPS na żywo');

  const gpsEn = resolveDepartureBadge('live_gps', null, true, 'en');
  assert.equal(gpsEn.label, 'Live GPS');
});

test('resolveDepartureBadge reports live on_time / delayed / early when isLive is true', () => {
  const onTime = resolveDepartureBadge('on_time', 0, true, 'pl');
  assert.equal(onTime.kind, 'live_on_time');
  assert.equal(onTime.isLive, true);

  const delayedPl = resolveDepartureBadge('delayed', 4, true, 'pl');
  assert.equal(delayedPl.kind, 'live_delayed');
  assert.equal(delayedPl.label, 'Opóźn. +4 min');

  const delayedEn = resolveDepartureBadge('delayed', 4, true, 'en');
  assert.equal(delayedEn.label, 'Delayed +4 min');

  const earlyEn = resolveDepartureBadge('early', -2, true, 'en');
  assert.equal(earlyEn.kind, 'live_early');
  assert.equal(earlyEn.label, '2 min early');
});

test('formatDepartureCountdown handles now, minutes, hours, and null safely', () => {
  assert.equal(formatDepartureCountdown(0, 'pl'), 'teraz');
  assert.equal(formatDepartureCountdown(-1, 'en'), 'now');
  assert.equal(formatDepartureCountdown(4, 'pl'), 'za 4 min');
  assert.equal(formatDepartureCountdown(4, 'en'), 'in 4 min');
  assert.equal(formatDepartureCountdown(60, 'pl'), 'za 1 h');
  assert.equal(formatDepartureCountdown(75, 'en'), 'in 1 hr 15 min');
  assert.equal(formatDepartureCountdown(null, 'pl'), '');
  assert.equal(formatDepartureCountdown(Number.NaN, 'en'), '');
});

test('formatEtaMinutes, formatStepDistance, formatArrivalClock, and formatTransfersLabel', () => {
  assert.equal(formatEtaMinutes(18, 'pl'), '18 min');
  assert.equal(formatEtaMinutes(60, 'en'), '1 hr');
  assert.equal(formatEtaMinutes(72, 'pl'), '1 h 12 min');
  assert.equal(formatStepDistance(350), '350 m');
  assert.equal(formatStepDistance(1450), '1.4 km');
  assert.equal(formatArrivalClock('invalid'), '--:--');
  assert.match(formatArrivalClock('2026-05-10T12:05:00.000Z'), /^\d{2}:\d{2}$/);

  assert.equal(formatTransfersLabel(0, 'pl'), 'Bez przesiadek');
  assert.equal(formatTransfersLabel(1, 'pl'), '1 przesiadka');
  assert.equal(formatTransfersLabel(2, 'pl'), '2 przesiadki');
  assert.equal(formatTransfersLabel(5, 'pl'), '5 przesiadek');
  assert.equal(formatTransfersLabel(1, 'en'), '1 transfer');
  assert.equal(formatTransfersLabel(3, 'en'), '3 transfers');
});

test('formatLocalizedStepInstruction builds PL and EN cues from structured fields', () => {
  const metroStep = {
    id: 's1',
    mode: 'metro',
    instruction: 'PL fallback should not leak to EN',
    line: 'M1',
    headsign: 'Młociny',
    fromName: 'Centrum',
    toName: 'Ratusz Arsenał',
    stopsCount: 2,
    distanceMeters: 1800,
    durationMinutes: 4,
    coordinate: { latitude: 52.2304, longitude: 21.0106 },
  };
  const en = formatLocalizedStepInstruction(metroStep, 'en');
  assert.equal(en, 'Metro M1 towards Młociny from Centrum to Ratusz Arsenał (2 stops)');
  assert.ok(!en.includes('PL fallback'));

  const pl = formatLocalizedStepInstruction(metroStep, 'pl');
  assert.equal(pl, 'Metro M1 w kierunku Młociny z Centrum do Ratusz Arsenał (2 stacje)');

  const walkStep = {
    id: 's2',
    mode: 'walk',
    instruction: '',
    streetName: 'Marszałkowska',
    distanceMeters: 420,
    durationMinutes: 5,
    coordinate: { latitude: 52.23, longitude: 21.01 },
  };
  assert.equal(formatLocalizedStepInstruction(walkStep, 'en'), 'Walk via Marszałkowska (420 m)');
  assert.equal(formatLocalizedStepInstruction(walkStep, 'pl'), 'Idź pieszo: Marszałkowska (420 m)');
});

test('getLegDisplayColor rejects invalid hex strings and falls back safely', () => {
  assert.equal(getLegDisplayColor({ mode: 'metro', line: 'M1', color: '#0052A5' }), '#0052A5');
  assert.equal(getLegDisplayColor({ mode: 'metro', line: 'M2', color: 'not-a-color' }), '#D52B1E');
  assert.equal(getLegDisplayColor({ mode: 'tram', line: '9', color: '' }), '#D97706');
  assert.equal(getLegDisplayColor({ mode: 'walk', color: 'javascript:alert(1)' }), '#9CA3AF');
});

test('buildRoutesGeoJSON separates selected solid, walk dashed, alt routes, and stops', () => {
  const routes = [
    {
      id: 'r1',
      mode: 'transit',
      label: 'fastest',
      badges: ['M1'],
      totalDurationMinutes: 15,
      totalDistanceKm: 4.2,
      departureTime: '2026-05-10T10:00:00.000Z',
      arrivalTime: '2026-05-10T10:15:00.000Z',
      nextDepartureInMinutes: 3,
      transfers: 0,
      walkingMinutes: 5,
      delayMinutes: null,
      status: 'scheduled',
      isLive: false,
      dataSource: 'warsaw_schedule_estimate',
      legs: [
        {
          id: 'l1',
          mode: 'walk',
          color: '#9CA3AF',
          fromName: 'Start',
          toName: 'Centrum',
          fromCoord: { latitude: 52.229, longitude: 21.01 },
          toCoord: { latitude: 52.2304, longitude: 21.0106 },
          distanceKm: 0.2,
          durationMinutes: 3,
          delayMinutes: null,
          status: 'scheduled',
          isLive: false,
          dataSource: 'warsaw_schedule_estimate',
          coordinates: [
            { latitude: 52.229, longitude: 21.01 },
            { latitude: 52.2304, longitude: 21.0106 },
          ],
          alerts: [],
        },
        {
          id: 'l2',
          mode: 'metro',
          line: 'M1',
          color: '#0052A5',
          fromName: 'Centrum',
          toName: 'Świętokrzyska',
          fromCoord: { latitude: 52.2304, longitude: 21.0106 },
          toCoord: { latitude: 52.2354, longitude: 21.0085 },
          stops: 1,
          distanceKm: 0.7,
          durationMinutes: 2,
          delayMinutes: null,
          status: 'scheduled',
          isLive: false,
          dataSource: 'warsaw_schedule_estimate',
          coordinates: [
            { latitude: 52.2304, longitude: 21.0106 },
            { latitude: 52.2354, longitude: 21.0085 },
          ],
          alerts: [],
        },
      ],
      steps: [],
      alerts: [],
      warnings: [],
    },
    {
      id: 'r2',
      mode: 'walking',
      label: 'walk_only',
      badges: [],
      totalDurationMinutes: 25,
      totalDistanceKm: 1.8,
      departureTime: '2026-05-10T10:00:00.000Z',
      arrivalTime: '2026-05-10T10:25:00.000Z',
      nextDepartureInMinutes: null,
      transfers: 0,
      walkingMinutes: 25,
      delayMinutes: null,
      status: 'scheduled',
      isLive: false,
      dataSource: 'warsaw_schedule_estimate',
      legs: [
        {
          id: 'l3',
          mode: 'walk',
          color: '#9CA3AF',
          fromName: 'Start',
          toName: 'End',
          fromCoord: { latitude: 52.229, longitude: 21.01 },
          toCoord: { latitude: 52.2354, longitude: 21.0085 },
          distanceKm: 1.8,
          durationMinutes: 25,
          delayMinutes: null,
          status: 'scheduled',
          isLive: false,
          dataSource: 'warsaw_schedule_estimate',
          coordinates: [
            { latitude: 52.229, longitude: 21.01 },
            { latitude: 52.2354, longitude: 21.0085 },
          ],
          alerts: [],
        },
      ],
      steps: [],
      alerts: [],
      warnings: [],
    },
  ];

  const geo = buildRoutesGeoJSON(routes, 'r1');
  assert.equal(geo.selectedSolidLegs.features.length, 1);
  assert.equal(geo.selectedWalkLegs.features.length, 1);
  assert.equal(geo.altLegs.features.length, 1);
  assert.equal(geo.stops.features.length, 2);

  const flat = flattenRouteCoordinates(routes[0]);
  assert.equal(flat.length, 3);
  const bounds = computeRouteBounds(flat);
  assert.ok(bounds !== null);
  assert.equal(bounds.length, 4);
  assert.ok(bounds[0] <= bounds[2] && bounds[1] <= bounds[3]);

  assert.equal(getRouteLabelText('fastest', 'pl'), 'Najszybsza');
  assert.equal(getRouteLabelText('fewest_transfers', 'en'), 'Fewest transfers');
  assert.equal(getRouteLabelText('alternative', 'pl'), 'Opcja');
  assert.equal(getRouteLabelText('alternative', 'en'), 'Option');
  assert.ok(QUICK_WARSAW_DESTINATIONS.length >= 4);
});

test('hasPublicTransitLeg distinguishes transit vs walk_only/driving/cycling routes', () => {
  assert.equal(hasPublicTransitLeg(null), false);
  assert.equal(
    hasPublicTransitLeg({
      legs: [{ mode: 'walk' }],
    }),
    false
  );
  assert.equal(
    hasPublicTransitLeg({
      hasTransitLeg: false,
      legs: [{ mode: 'walk' }],
    }),
    false
  );
  assert.equal(
    hasPublicTransitLeg({
      legs: [{ mode: 'walk' }, { mode: 'tram' }],
    }),
    true
  );
  assert.equal(
    hasPublicTransitLeg({
      hasTransitLeg: true,
      legs: [{ mode: 'metro' }],
    }),
    true
  );
  assert.equal(
    hasPublicTransitLeg({
      legs: [{ mode: 'bicycle' }],
    }),
    false
  );
  assert.equal(
    hasPublicTransitLeg({
      legs: [{ mode: 'driving' }],
    }),
    false
  );
});

test('mapFilterToVehicleTypes and formatStopWaitMinutes map filters and wait labels cleanly', () => {
  assert.equal(mapFilterToVehicleTypes('all'), undefined);
  assert.deepEqual(mapFilterToVehicleTypes('metro'), ['metro']);
  assert.deepEqual(mapFilterToVehicleTypes('tram'), ['tram']);
  assert.deepEqual(mapFilterToVehicleTypes('bus'), ['bus']);
  assert.deepEqual(mapFilterToVehicleTypes('rail'), ['skm', 'wkd']);

  assert.equal(formatStopWaitMinutes(4, 'pl'), '4 min czekania');
  assert.equal(formatStopWaitMinutes(4, 'en'), '4 min wait');
  assert.equal(formatStopWaitMinutes(0, 'pl'), 'odjazd teraz');
  assert.equal(formatStopWaitMinutes(0, 'en'), 'departing now');
  assert.equal(formatStopWaitMinutes(null, 'pl'), '');
});

test('buildLiveVehiclesGeoJson filters invalid coords and keeps null delays honest', () => {
  const nowMs = Date.parse('2026-12-21T12:00:30.000Z');
  const vehicles = [
    {
      id: 'V/17/1',
      line: '17',
      vehicleType: 'tram',
      coordinate: { latitude: 52.2304, longitude: 21.0106 },
      label: '3426',
      delayMinutes: null,
      updatedAt: '2026-12-21T12:00:15.000Z',
      dataSource: 'gtfs_rt_mkuran_live',
    },
    {
      id: 'V/514/2',
      line: '514',
      vehicleType: 'bus',
      coordinate: { latitude: 52.2297, longitude: 21.0122 },
      label: '8338',
      delayMinutes: 4,
      status: 'delayed',
      updatedAt: '2026-12-21T12:00:25.000Z',
      dataSource: 'ztm_proxy_live',
    },
    {
      id: 'BAD/1',
      line: '999',
      vehicleType: 'bus',
      coordinate: { latitude: Number.NaN, longitude: 21.0 },
      updatedAt: '2026-12-21T12:00:00.000Z',
      dataSource: 'gtfs_rt_mkuran_live',
    },
    {
      id: 'BAD/2',
      line: '998',
      vehicleType: 'tram',
      coordinate: { latitude: 95, longitude: 21.0 },
      updatedAt: '2026-12-21T12:00:00.000Z',
      dataSource: 'gtfs_rt_mkuran_live',
    },
  ];

  const fc = buildLiveVehiclesGeoJson(vehicles);
  assert.equal(fc.type, 'FeatureCollection');
  assert.equal(fc.features.length, 2);

  const tram = fc.features[0];
  assert.equal(tram.properties.line, '17');
  assert.equal(tram.properties.color, getLiveVehicleColor('tram'));
  assert.equal(tram.properties.delayMinutes, null);
  assert.equal(tram.properties.status, null);
  assert.deepEqual(tram.geometry.coordinates, [21.0106, 52.2304]);

  const bus = fc.features[1];
  assert.equal(bus.properties.line, '514');
  assert.equal(bus.properties.color, getLiveVehicleColor('bus'));
  assert.equal(bus.properties.delayMinutes, 4);
  assert.equal(bus.properties.status, 'delayed');

  assert.equal(getVehicleTypeDisplayName('tram', 'pl'), 'Tramwaj');
  assert.equal(getVehicleTypeDisplayName('bus', 'en'), 'Bus');
  assert.equal(formatVehicleAge('2026-12-21T12:00:25.000Z', nowMs, 'pl'), 'przed chwilą');
  assert.equal(formatVehicleAge('2026-12-21T12:00:15.000Z', nowMs, 'en'), '15s ago');
});
