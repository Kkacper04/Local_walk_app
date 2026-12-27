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

const { enrichRouteTimingAndRisk, planRoutes } = await import(
  '../src/services/transitRouting.ts'
);
const { clearZtmTransitCaches } = await import('../src/services/ztmTransit.ts');
const {
  buildLiveVehiclesGeoJson,
  computeActiveTransitProgress,
  findApproachingFirstLegVehicle,
} = await import('../src/utils/navigationHelpers.ts');

test('F1: WTP disruption penalty, avoidsDisruptions, isLeastWalking, and routePreference modes', async () => {
  const originalFetch = globalThis.fetch;
  try {
    clearZtmTransitCaches();
    // Mock live WTP alert affecting Metro M1 (e.g., Centrum -> Politechnika)
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('wtp.waw.pl/wp-json/wp/v2/impediment')) {
        return new Response(
          JSON.stringify([
            {
              id: 77701,
              title: { rendered: 'Utrudnienia w kursowaniu linii M1' },
              content: { rendered: '<p>Opóźnienia pociągów metra M1.</p>' },
              line_number: [10182],
              link: 'https://www.wtp.waw.pl/utrudnienia/m1-test/',
              modified: '2026-12-27T12:00:00',
              meta: { _ztm_is_archived: '0' },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 503 });
    };

    // Centrum -> Politechnika / Pl. Konstytucji corridor (both M1 and Marszałkowska trams exist)
    const avoidRoutes = await planRoutes(
      { latitude: 52.2304, longitude: 21.0106 },
      { latitude: 52.2178, longitude: 21.0156 },
      'transit',
      {
        includeAlerts: true,
        includeNearbyStops: false,
        routePreference: 'avoid_disruptions',
      }
    );

    assert.ok(avoidRoutes.length >= 2, 'Expected multiple transit candidates');
    const disruptedCandidate = avoidRoutes.find((r) => r.hasTransitLeg && r.alerts.length > 0);
    const cleanCandidate = avoidRoutes.find((r) => r.hasTransitLeg && r.alerts.length === 0);
    assert.ok(disruptedCandidate, 'Expected M1 route to carry active WTP alert');
    assert.ok(cleanCandidate, 'Expected clean tram alternative without M1 alert');
    // Under avoid_disruptions, clean route MUST rank #1 ahead of disrupted M1 and carry avoidsDisruptions=true
    assert.equal(avoidRoutes[0].alerts.length, 0);
    assert.equal(avoidRoutes[0].avoidsDisruptions, true);

    // Under least_walking, top transit route has minimum walkingMinutes among transit candidates
    const leastWalkRoutes = await planRoutes(
      { latitude: 52.2304, longitude: 21.0106 },
      { latitude: 52.2178, longitude: 21.0156 },
      'transit',
      {
        includeAlerts: false,
        includeNearbyStops: false,
        routePreference: 'least_walking',
      }
    );
    const transitOnly = leastWalkRoutes.filter((r) => r.hasTransitLeg);
    assert.ok(transitOnly.length >= 1);
    const minWalk = Math.min(...transitOnly.map((r) => r.walkingMinutes));
    assert.equal(transitOnly[0].walkingMinutes, minWalk);
  } finally {
    clearZtmTransitCaches();
    globalThis.fetch = originalFetch;
  }
});

test('F2: enrichRouteTimingAndRisk computes honest leaveInMinutes (live-only) and transferRisk (safe/tight/risky)', () => {
  const nowMs = Date.parse('2026-12-27T12:00:00.000Z');
  const makeBaseRoute = (opts) => ({
    id: 'r-test',
    mode: 'transit',
    label: 'fastest',
    badges: ['17', '9'],
    totalDurationMinutes: 25,
    totalDistanceKm: 5,
    departureTime: '2026-12-27T12:00:00.000Z',
    arrivalTime: '2026-12-27T12:25:00.000Z',
    nextDepartureInMinutes: 10,
    transfers: opts.legs.filter((l) => l.mode !== 'walk').length - 1,
    walkingMinutes: 5,
    delayMinutes: null,
    status: opts.hasLiveSchedule ? 'on_time' : 'scheduled',
    isLive: Boolean(opts.hasLiveSchedule),
    hasLiveSchedule: Boolean(opts.hasLiveSchedule),
    hasTransitLeg: true,
    dataSource: 'gtfs_sqlite_local',
    legs: opts.legs,
    steps: [],
    alerts: [],
    warnings: [],
  });

  // 1. Without hasLiveSchedule -> leaveInMinutes MUST be null (never fabricated)
  const staticRoute = enrichRouteTimingAndRisk(
    makeBaseRoute({
      hasLiveSchedule: false,
      legs: [
        {
          id: 'w1',
          mode: 'walk',
          color: '#9CA3AF',
          fromName: 'A',
          toName: 'Stop 1',
          fromCoord: { latitude: 52.23, longitude: 21.01 },
          toCoord: { latitude: 52.231, longitude: 21.01 },
          distanceKm: 0.25,
          durationMinutes: 4,
          delayMinutes: null,
          status: 'scheduled',
          isLive: false,
          dataSource: 'warsaw_schedule_estimate',
          coordinates: [],
          alerts: [],
        },
        {
          id: 't1',
          mode: 'tram',
          line: '17',
          color: '#D97706',
          fromName: 'Stop 1',
          toName: 'Stop 2',
          fromCoord: { latitude: 52.231, longitude: 21.01 },
          toCoord: { latitude: 52.24, longitude: 21.01 },
          departureTime: '2026-12-27T12:10:00.000Z',
          arrivalTime: '2026-12-27T12:20:00.000Z',
          distanceKm: 1.5,
          durationMinutes: 10,
          delayMinutes: null,
          status: 'scheduled',
          isLive: false,
          dataSource: 'warsaw_schedule_estimate',
          coordinates: [],
          alerts: [],
        },
      ],
    }),
    nowMs
  );
  assert.equal(staticRoute.leaveInMinutes, null);
  assert.equal(staticRoute.minTransferBufferMin, null);
  assert.equal(staticRoute.transferRisk, null);

  // 2. Live schedule with 10 min until first board and 4 min access walk -> leaveInMinutes = 6
  //    Plus 6 min gap between legs with 1 min transfer walk -> 5 min buffer -> 'safe'
  const safeLive = enrichRouteTimingAndRisk(
    makeBaseRoute({
      hasLiveSchedule: true,
      legs: [
        {
          id: 'w1',
          mode: 'walk',
          color: '#9CA3AF',
          fromName: 'A',
          toName: 'S1',
          fromCoord: { latitude: 52.23, longitude: 21.01 },
          toCoord: { latitude: 52.231, longitude: 21.01 },
          distanceKm: 0.25,
          durationMinutes: 4,
          delayMinutes: null,
          status: 'scheduled',
          isLive: false,
          dataSource: 'gtfs_sqlite_local',
          coordinates: [],
          alerts: [],
        },
        {
          id: 't1',
          mode: 'tram',
          line: '17',
          color: '#D97706',
          fromName: 'S1',
          toName: 'S2',
          fromCoord: { latitude: 52.231, longitude: 21.01 },
          toCoord: { latitude: 52.235, longitude: 21.01 },
          departureTime: '2026-12-27T12:10:00.000Z',
          arrivalTime: '2026-12-27T12:16:00.000Z',
          distanceKm: 1.0,
          durationMinutes: 6,
          delayMinutes: 0,
          status: 'on_time',
          isLive: true,
          dataSource: 'gtfs_sqlite_live_gps',
          coordinates: [],
          alerts: [],
        },
        {
          id: 'w2',
          mode: 'walk',
          color: '#9CA3AF',
          fromName: 'S2',
          toName: 'S2b',
          fromCoord: { latitude: 52.235, longitude: 21.01 },
          toCoord: { latitude: 52.2352, longitude: 21.01 },
          distanceKm: 0.05,
          durationMinutes: 1,
          delayMinutes: null,
          status: 'scheduled',
          isLive: false,
          dataSource: 'gtfs_sqlite_local',
          coordinates: [],
          alerts: [],
        },
        {
          id: 't2',
          mode: 'tram',
          line: '9',
          color: '#D97706',
          fromName: 'S2b',
          toName: 'S3',
          fromCoord: { latitude: 52.2352, longitude: 21.01 },
          toCoord: { latitude: 52.24, longitude: 21.02 },
          departureTime: '2026-12-27T12:22:00.000Z',
          arrivalTime: '2026-12-27T12:28:00.000Z',
          distanceKm: 1.2,
          durationMinutes: 6,
          delayMinutes: null,
          status: 'scheduled',
          isLive: false,
          dataSource: 'gtfs_sqlite_local',
          coordinates: [],
          alerts: [],
        },
      ],
    }),
    nowMs
  );
  assert.equal(safeLive.leaveInMinutes, 6);
  assert.equal(safeLive.transferRisk, 'safe');
  assert.ok(safeLive.minTransferBufferMin >= 4);

  // 3. Same transfer with +3 min live delay on incoming leg -> buffer drops to ~2.3 min -> 'tight'
  const tightLegs = safeLive.legs.map((l) =>
    l.id === 't1' ? { ...l, delayMinutes: 3, status: 'delayed', isLive: true } : l
  );
  const tightLive = enrichRouteTimingAndRisk(
    makeBaseRoute({ hasLiveSchedule: true, legs: tightLegs }),
    nowMs
  );
  assert.equal(tightLive.transferRisk, 'tight');

  // 4. With +5 min live delay on incoming leg -> buffer < 2 min -> 'risky'
  const riskyLegs = safeLive.legs.map((l) =>
    l.id === 't1' ? { ...l, delayMinutes: 5, status: 'delayed', isLive: true } : l
  );
  const riskyLive = enrichRouteTimingAndRisk(
    makeBaseRoute({ hasLiveSchedule: true, legs: riskyLegs }),
    nowMs
  );
  assert.equal(riskyLive.transferRisk, 'risky');
});

test('F3: findApproachingFirstLegVehicle matches heading-aligned incoming tram, rejects passed vehicles, and sets isRadar in GeoJSON', () => {
  // Route: Tram 17 heading NORTH from (52.2300, 21.0100) to (52.2400, 21.0100)
  const route = {
    id: 'r-17',
    mode: 'transit',
    label: 'fastest',
    badges: ['17'],
    totalDurationMinutes: 10,
    totalDistanceKm: 1.2,
    departureTime: '2026-12-27T12:00:00.000Z',
    arrivalTime: '2026-12-27T12:10:00.000Z',
    nextDepartureInMinutes: 2,
    transfers: 0,
    walkingMinutes: 2,
    delayMinutes: null,
    status: 'scheduled',
    isLive: false,
    dataSource: 'warsaw_schedule_estimate',
    legs: [
      {
        id: 'l-tram',
        mode: 'tram',
        line: '17',
        color: '#D97706',
        fromName: 'Centrum',
        toName: 'Rondo ONZ',
        fromCoord: { latitude: 52.2300, longitude: 21.0100 },
        toCoord: { latitude: 52.2400, longitude: 21.0100 },
        distanceKm: 1.1,
        durationMinutes: 6,
        delayMinutes: null,
        status: 'scheduled',
        isLive: false,
        dataSource: 'warsaw_schedule_estimate',
        coordinates: [
          { latitude: 52.2300, longitude: 21.0100 },
          { latitude: 52.2400, longitude: 21.0100 },
        ],
        alerts: [],
      },
    ],
    steps: [],
    alerts: [],
    warnings: [],
  };

  const liveVehicles = [
    // Already 450m PAST boarding stop heading north -> MUST be rejected
    {
      id: 'tram-passed',
      line: '17',
      vehicleType: 'tram',
      coordinate: { latitude: 52.2340, longitude: 21.0100 },
      heading: 0,
      updatedAt: '2026-12-27T12:00:00.000Z',
      dataSource: 'warsaw_um_api_live',
    },
    // Opposite direction (heading south, away from boarding stop) -> MUST be rejected
    {
      id: 'tram-wrong-dir',
      line: '17',
      vehicleType: 'tram',
      coordinate: { latitude: 52.2280, longitude: 21.0100 },
      heading: 180,
      updatedAt: '2026-12-27T12:00:00.000Z',
      dataSource: 'warsaw_um_api_live',
    },
    // Approaching from ~550m south heading north (0 deg) -> MUST match!
    {
      id: 'tram-incoming',
      line: '17',
      vehicleType: 'tram',
      coordinate: { latitude: 52.2250, longitude: 21.0100 },
      speedMps: 5,
      updatedAt: '2026-12-27T12:00:00.000Z',
      dataSource: 'warsaw_um_api_live',
    },
  ];

  const match = findApproachingFirstLegVehicle(route, liveVehicles, {
    'tram-incoming': 0,
  });
  assert.ok(match, 'Expected approaching tram match');
  assert.equal(match.vehicle.id, 'tram-incoming');
  assert.equal(match.line, '17');
  assert.equal(match.vehicleType, 'tram');
  assert.equal(match.boardingStopName, 'Centrum');
  assert.ok(match.distanceMeters >= 500 && match.distanceMeters <= 600);
  assert.equal(match.etaMinutes, 2);

  // Verify buildLiveVehiclesGeoJson marks isRadar = 1 ONLY on matched vehicle
  const geo = buildLiveVehiclesGeoJson(liveVehicles, {
    radarVehicleId: match.vehicle.id,
  });
  const radarFeats = geo.features.filter((f) => f.properties.isRadar === 1);
  assert.equal(radarFeats.length, 1);
  assert.equal(radarFeats[0].properties.id, 'tram-incoming');
});

test('F4: computeActiveTransitProgress tracks stopsRemaining and shouldPrepareToAlight at 1 stop / <=250m', () => {
  const route = {
    id: 'r-m1',
    mode: 'transit',
    label: 'fastest',
    badges: ['M1'],
    totalDurationMinutes: 12,
    totalDistanceKm: 3.5,
    departureTime: '2026-12-27T12:00:00.000Z',
    arrivalTime: '2026-12-27T12:12:00.000Z',
    nextDepartureInMinutes: 2,
    transfers: 0,
    walkingMinutes: 2,
    delayMinutes: null,
    status: 'scheduled',
    isLive: false,
    dataSource: 'warsaw_schedule_estimate',
    legs: [
      {
        id: 'l-m1',
        mode: 'metro',
        line: 'M1',
        color: '#0052A5',
        fromName: 'Politechnika',
        toName: 'Ratusz Arsenał',
        fromCoord: { latitude: 52.2178, longitude: 21.0156 },
        toCoord: { latitude: 52.2442, longitude: 21.0012 },
        intermediateStops: [
          { id: 's-cent', name: 'Centrum', coordinate: { latitude: 52.2304, longitude: 21.0106 } },
          { id: 's-sw', name: 'Świętokrzyska', coordinate: { latitude: 52.2354, longitude: 21.0085 } },
        ],
        distanceKm: 3.1,
        durationMinutes: 7,
        delayMinutes: null,
        status: 'scheduled',
        isLive: false,
        dataSource: 'warsaw_schedule_estimate',
        coordinates: [
          { latitude: 52.2178, longitude: 21.0156 },
          { latitude: 52.2304, longitude: 21.0106 },
          { latitude: 52.2354, longitude: 21.0085 },
          { latitude: 52.2442, longitude: 21.0012 },
        ],
        alerts: [],
      },
    ],
    steps: [],
    alerts: [],
    warnings: [],
  };

  // Near Politechnika -> 3 stops remaining, shouldPrepareToAlight = false
  const startProg = computeActiveTransitProgress(route, { latitude: 52.2190, longitude: 21.0151 });
  assert.ok(startProg);
  assert.equal(startProg.stopsRemaining, 3);
  assert.equal(startProg.nextStopName, 'Centrum');
  assert.equal(startProg.alightStopName, 'Ratusz Arsenał');
  assert.equal(startProg.shouldPrepareToAlight, false);

  // Just past Świętokrzyska -> 1 stop remaining -> shouldPrepareToAlight = true
  const nearEndProg = computeActiveTransitProgress(route, { latitude: 52.2375, longitude: 21.0065 });
  assert.ok(nearEndProg);
  assert.equal(nearEndProg.stopsRemaining, 1);
  assert.equal(nearEndProg.nextStopName, 'Ratusz Arsenał');
  assert.equal(nearEndProg.shouldPrepareToAlight, true);

  // Far off-route (>1500m away) -> null
  assert.equal(computeActiveTransitProgress(route, { latitude: 52.1000, longitude: 21.2000 }), null);
});

test('F1-F4 UI/i18n wiring and UX-3 color purity check', () => {
  const forbidden = /#(?:7C3AED|6B21A8|6B4C9A|4ADE80)\b/i;
  const filesToCheck = [
    'src/components/DestinationSearchBar.tsx',
    'src/components/TransitRouteCard.tsx',
    'src/components/NavigationStepsSheet.tsx',
    'src/screens/NavigationScreen.tsx',
    'src/i18n.tsx',
  ];
  for (const rel of filesToCheck) {
    const content = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.doesNotMatch(content, forbidden, `Forbidden AI-slop color found in ${rel}`);
  }

  const cardSrc = fs.readFileSync(path.resolve('src/components/TransitRouteCard.tsx'), 'utf8');
  assert.match(cardSrc, /leaveInMinutes/);
  assert.match(cardSrc, /avoidsDisruptions/);
  assert.match(cardSrc, /isLeastWalking/);
  assert.match(cardSrc, /transferRisk/);

  const stepsSrc = fs.readFileSync(path.resolve('src/components/NavigationStepsSheet.tsx'), 'utf8');
  assert.match(stepsSrc, /transitProgress/);
  assert.match(stepsSrc, /shouldPrepareToAlight/);

  const i18nSrc = fs.readFileSync(path.resolve('src/i18n.tsx'), 'utf8');
  for (const key of [
    'navPrefFastest',
    'navPrefLeastWalking',
    'navPrefAvoidDisruptions',
    'navBadgeAvoidsDisruptions',
    'navBadgeLeastWalking',
    'navLeaveNow',
    'navLeaveInMin',
    'navTransferSafe',
    'navTransferTight',
    'navTransferRisky',
    'navRadarApproaching',
    'navAlightInStops',
    'navAlightNextStop',
  ]) {
    assert.match(i18nSrc, new RegExp(`${key}:`), `Missing i18n key ${key}`);
  }
});
