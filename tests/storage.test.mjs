import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_SAVED_ROUTES,
  MAX_ACTIVITY_HISTORY,
  MAX_ROUTE_COORDS,
  MAX_STORAGE_ID_LENGTH,
  isValidLatLng,
  parseStoredSavedRoutes,
  parseStoredActivityHistory,
  summarizeActivityHistory,
} from '../src/utils/storage.ts';

test('isValidLatLng validates finite geographic bounds', () => {
  assert.equal(isValidLatLng({ latitude: 52.23, longitude: 21.01 }), true);
  assert.equal(isValidLatLng({ latitude: 90, longitude: -180 }), true);
  assert.equal(isValidLatLng({ latitude: 90.1, longitude: 21.0 }), false);
  assert.equal(isValidLatLng({ latitude: 52.0, longitude: NaN }), false);
  assert.equal(isValidLatLng(null), false);
});

test('parseStoredSavedRoutes migrates v1/v2/v2.1 entries, filters invalid data, and caps at 50', () => {
  assert.deepEqual(parseStoredSavedRoutes('not json'), []);
  assert.deepEqual(parseStoredSavedRoutes(JSON.stringify({ wrong: true })), []);

  const validCoords = [
    { latitude: 52.23, longitude: 21.01 },
    { latitude: 52.24, longitude: 21.02 },
  ];

  const payload = [
    // v1 legacy with preferGreen boolean
    {
      id: 'v1-green',
      coordinates: [...validCoords, { latitude: 999, longitude: 21.0 }],
      distanceKm: 4.2,
      durationMin: 50,
      preferGreen: true,
    },
    // v2.1 entry with whitespace/long name & invalid elevation points
    {
      id: 'v21-riverside',
      coordinates: validCoords,
      distanceKm: 5.5,
      durationMin: 21,
      name: `  ${'A'.repeat(80)}  `,
      activity: 'bicycle',
      routePreference: 'riverside',
      createdAt: 1700000000000,
      elevationGainM: 34,
      elevations: [100, null, -900, 120],
    },
    // Invalid (missing coords / non-positive distance)
    { id: 'bad-dist', coordinates: validCoords, distanceKm: 0, durationMin: 10 },
    { id: 'bad-coords', coordinates: [{ latitude: 52.23, longitude: 21.01 }], distanceKm: 2, durationMin: 20 },
  ];

  const parsed = parseStoredSavedRoutes(JSON.stringify(payload));
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].routePreference, 'green');
  assert.equal(parsed[0].coordinates.length, 2);

  assert.equal(parsed[1].name?.length, 60);
  assert.equal(parsed[1].activity, 'bicycle');
  assert.equal(parsed[1].routePreference, 'riverside');
  assert.deepEqual(parsed[1].elevations, [100, 120]);

  // 50-route cap keeps the latest MAX_SAVED_ROUTES
  const oversized = Array.from({ length: MAX_SAVED_ROUTES + 15 }, (_, i) => ({
    id: `r-${i}`,
    coordinates: validCoords,
    distanceKm: 3.0,
    durationMin: 35,
  }));
  const capped = parseStoredSavedRoutes(JSON.stringify(oversized));
  assert.equal(capped.length, MAX_SAVED_ROUTES);
  assert.equal(capped[0].id, 'r-15');
  assert.equal(capped[MAX_SAVED_ROUTES - 1].id, `r-${MAX_SAVED_ROUTES + 14}`);
});

test('parseStoredActivityHistory and summarizeActivityHistory validate, cap, and aggregate stats', () => {
  assert.deepEqual(parseStoredActivityHistory('bad'), []);

  const rawEntries = [
    {
      id: 'act-1',
      completedAt: 1700000001000,
      activity: 'foot',
      routePreference: 'riverside',
      routeName: '  Bulwary Wiślane  ',
      coveredMeters: 4200,
      elapsedSeconds: 3100,
    },
    {
      id: 'act-2',
      completedAt: 1700000002000,
      activity: 'bicycle',
      routePreference: 'unknown',
      coveredMeters: 12500,
      elapsedSeconds: 2700,
    },
    // Invalid negative distance -> filtered out
    {
      id: 'act-bad',
      completedAt: 1700000003000,
      activity: 'foot',
      coveredMeters: -10,
      elapsedSeconds: 100,
    },
  ];

  const entries = parseStoredActivityHistory(JSON.stringify(rawEntries));
  assert.equal(entries.length, 2);
  assert.equal(entries[0].routeName, 'Bulwary Wiślane');
  assert.equal(entries[1].routePreference, 'standard');

  const summary = summarizeActivityHistory(entries);
  assert.deepEqual(summary, {
    totalSessions: 2,
    totalMeters: 16700,
    totalSeconds: 5800,
    walkSessions: 1,
    cycleSessions: 1,
  });

  // Cap check at MAX_ACTIVITY_HISTORY (100)
  const many = Array.from({ length: MAX_ACTIVITY_HISTORY + 10 }, (_, i) => ({
    id: `a-${i}`,
    completedAt: 1700000000000 + i,
    activity: 'foot',
    routePreference: 'standard',
    coveredMeters: 1000,
    elapsedSeconds: 600,
  }));
  assert.equal(parseStoredActivityHistory(JSON.stringify(many)).length, MAX_ACTIVITY_HISTORY);
});

test('storage parsers enforce MAX_ROUTE_COORDS and MAX_STORAGE_ID_LENGTH caps', () => {
  const validCoords = [
    { latitude: 52.23, longitude: 21.01 },
    { latitude: 52.24, longitude: 21.02 },
  ];
  const hugeCoords = Array.from({ length: MAX_ROUTE_COORDS + 200 }, (_, i) => ({
    latitude: 52.23 + i * 0.00001,
    longitude: 21.01,
  }));

  const routes = parseStoredSavedRoutes(
    JSON.stringify([
      {
        id: 'x'.repeat(MAX_STORAGE_ID_LENGTH + 1),
        coordinates: validCoords,
        distanceKm: 2,
        durationMin: 20,
      },
      {
        id: 'ok-route',
        coordinates: hugeCoords,
        distanceKm: 10,
        durationMin: 120,
      },
    ])
  );
  assert.equal(routes.length, 1);
  assert.equal(routes[0].id, 'ok-route');
  assert.equal(routes[0].coordinates.length, MAX_ROUTE_COORDS);

  const history = parseStoredActivityHistory(
    JSON.stringify([
      {
        id: 'y'.repeat(MAX_STORAGE_ID_LENGTH + 1),
        completedAt: 1700000000000,
        activity: 'foot',
        coveredMeters: 500,
        elapsedSeconds: 300,
      },
      {
        id: 'ok-act',
        completedAt: 1700000000000,
        activity: 'foot',
        coveredMeters: 500,
        elapsedSeconds: 300,
      },
    ])
  );
  assert.equal(history.length, 1);
  assert.equal(history[0].id, 'ok-act');
});
