import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getDistanceKm,
  destinationPoint,
  generateLoopWaypoints,
  detectOverlapPercentage,
} from '../src/utils/geo.ts';
import {
  parseNominatimResults,
  PlaceSearchError,
  searchPlaces,
} from '../src/services/nominatim.ts';

const WARSAW = { latitude: 52.2297, longitude: 21.0122 };
const KRAKOW = { latitude: 50.0647, longitude: 19.945 };

test('getDistanceKm computes accurate geodesic distances and avoids NaN on edge inputs', () => {
  assert.equal(getDistanceKm(WARSAW, WARSAW), 0);

  const warsawToKrakow = getDistanceKm(WARSAW, KRAKOW);
  assert.ok(
    warsawToKrakow > 245 && warsawToKrakow < 260,
    `Expected ~252 km, got ${warsawToKrakow}`
  );

  // Antipodal coordinates should stay finite and close to half Earth circumference
  const p1 = { latitude: 0, longitude: 0 };
  const p2 = { latitude: 0, longitude: 180 };
  const antipodal = getDistanceKm(p1, p2);
  assert.ok(Number.isFinite(antipodal));
  assert.ok(antipodal > 20000 && antipodal < 20050);
});

test('destinationPoint preserves distance at 52N and clamps near-pole coordinates', () => {
  const east = destinationPoint(WARSAW, 2.5, 90);
  const actualDist = getDistanceKm(WARSAW, east);
  assert.ok(Math.abs(actualDist - 2.5) < 0.01, `Expected 2.5 km, got ${actualDist}`);
  assert.ok(east.longitude > WARSAW.longitude);

  const northPole = destinationPoint({ latitude: 89.99, longitude: 10 }, 50, 0);
  assert.ok(Number.isFinite(northPole.latitude));
  assert.ok(Number.isFinite(northPole.longitude));
  assert.ok(northPole.latitude <= 90 && northPole.latitude >= -90);
});

test('generateLoopWaypoints separates short 1 km routes without collapsing dense waypoints', () => {
  const shortDense = generateLoopWaypoints(WARSAW, 1.0, 90, 45, true);
  assert.equal(shortDense.length, 3);

  for (let i = 0; i < shortDense.length; i++) {
    const distFromStartM = getDistanceKm(WARSAW, shortDense[i]) * 1000;
    assert.ok(distFromStartM > 100, `Waypoint ${i} too close to start: ${distFromStartM}m`);
    for (let j = i + 1; j < shortDense.length; j++) {
      const pairM = getDistanceKm(shortDense[i], shortDense[j]) * 1000;
      assert.ok(pairM > 100, `Waypoints ${i} and ${j} collapsed: ${pairM}m`);
    }
  }

  const mediumDense = generateLoopWaypoints(WARSAW, 6.0, 0, 45, true);
  assert.equal(mediumDense.length, 7);
});

test('detectOverlapPercentage distinguishes clean loops from hairpin out-and-back spurs', () => {
  // Clean 1.5 km radius circular loop (~9.4 km)
  const circle = [];
  const pointsCount = 120;
  for (let i = 0; i <= pointsCount; i++) {
    const bearing = (i / pointsCount) * 360;
    circle.push(destinationPoint(WARSAW, 1.5, bearing));
  }
  const circleOverlap = detectOverlapPercentage(circle);
  assert.ok(circleOverlap < 0.05, `Expected clean loop < 5% overlap, got ${circleOverlap}`);

  // Hairpin out-and-back spur (500m out North, 500m straight back South)
  const spur = [];
  for (let i = 0; i <= 20; i++) {
    spur.push(destinationPoint(WARSAW, (i / 20) * 0.5, 0));
  }
  for (let i = 19; i >= 0; i--) {
    spur.push(destinationPoint(WARSAW, (i / 20) * 0.5, 0));
  }
  const spurOverlap = detectOverlapPercentage(spur);
  assert.ok(spurOverlap > 0.6, `Expected hairpin spur > 60% overlap, got ${spurOverlap}`);

  // Short/degenerate inputs return 0
  assert.equal(detectOverlapPercentage([WARSAW, KRAKOW]), 0);
});

test('parseNominatimResults validates, splits title/subtitle, and deduplicates results', () => {
  assert.deepEqual(parseNominatimResults(null), []);
  assert.deepEqual(parseNominatimResults({ invalid: true }), []);

  const parsed = parseNominatimResults([
    {
      place_id: 101,
      lat: '52.2155',
      lon: '21.0352',
      name: 'Łazienki Królewskie',
      display_name: 'Łazienki Królewskie, Ujazdów, Śródmieście, Warszawa, Polska',
    },
    // Duplicate place_id
    {
      place_id: 101,
      lat: '52.2155',
      lon: '21.0352',
      display_name: 'Duplicate ID',
    },
    // Duplicate coordinate with different ID
    {
      place_id: 102,
      lat: '52.2155',
      lon: '21.0352',
      display_name: 'Duplicate Coord',
    },
    // Invalid empty/NaN/out-of-range coordinates
    { place_id: 103, lat: '', lon: '21.0', display_name: 'Empty lat' },
    { place_id: 104, lat: '95.0', lon: '21.0', display_name: 'Invalid lat' },
    { place_id: 105, lat: '52.0', lon: 'abc', display_name: 'NaN lon' },
    // Valid result without explicit name field
    {
      place_id: 106,
      lat: 50.0614,
      lon: 19.9366,
      display_name: 'Rynek Główny, Stare Miasto, Kraków',
    },
  ]);

  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], {
    id: '101',
    title: 'Łazienki Królewskie',
    subtitle: 'Ujazdów, Śródmieście, Warszawa, Polska',
    displayName: 'Łazienki Królewskie, Ujazdów, Śródmieście, Warszawa, Polska',
    coordinate: { latitude: 52.2155, longitude: 21.0352 },
  });
  assert.deepEqual(parsed[1], {
    id: '106',
    title: 'Rynek Główny',
    subtitle: 'Stare Miasto, Kraków',
    displayName: 'Rynek Główny, Stare Miasto, Kraków',
    coordinate: { latitude: 50.0614, longitude: 19.9366 },
  });
});

test('searchPlaces short-circuits queries under 3 chars and PlaceSearchError preserves code', async () => {
  const err = new PlaceSearchError('RATE_LIMITED', 'Slow down');
  assert.ok(err instanceof Error);
  assert.ok(err instanceof PlaceSearchError);
  assert.equal(err.code, 'RATE_LIMITED');
  assert.equal(err.name, 'PlaceSearchError');

  assert.deepEqual(await searchPlaces(''), []);
  assert.deepEqual(await searchPlaces('  ab '), []);
});
