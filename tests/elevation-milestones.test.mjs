import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeKmMilestones,
  reverseRouteCoordinates,
  destinationPoint,
  getDistanceKm,
} from '../src/utils/geo.ts';
import {
  computeElevationStats,
  reverseElevationProfile,
} from '../src/services/elevation.ts';

const START = { latitude: 52.2297, longitude: 21.0122 };

test('computeKmMilestones interpolates exact km positions and skips markers within 150m of end', () => {
  // Build a straight 3.10 km East polyline -> 3 km milestone is 0.10 km (< 0.15 km) from end and skipped
  const p310 = destinationPoint(START, 3.1, 90);
  const milestonesShortEnd = computeKmMilestones([START, p310], 1);
  assert.equal(milestonesShortEnd.length, 2);
  assert.equal(milestonesShortEnd[0].km, 1);
  assert.equal(milestonesShortEnd[0].label, '1 km');
  assert.equal(milestonesShortEnd[1].km, 2);
  assert.equal(milestonesShortEnd[1].label, '2 km');

  const d1 = getDistanceKm(START, milestonesShortEnd[0].coordinate);
  const d2 = getDistanceKm(START, milestonesShortEnd[1].coordinate);
  assert.ok(Math.abs(d1 - 1.0) < 0.01, `Expected 1 km milestone at ~1.0 km, got ${d1}`);
  assert.ok(Math.abs(d2 - 2.0) < 0.01, `Expected 2 km milestone at ~2.0 km, got ${d2}`);

  // Build a 3.25 km polyline -> 3 km milestone is 0.25 km (>= 0.15 km) from end and kept
  const p325 = destinationPoint(START, 3.25, 90);
  const milestonesKept = computeKmMilestones([START, p325], 1);
  assert.equal(milestonesKept.length, 3);
  assert.equal(milestonesKept[2].km, 3);
  assert.equal(milestonesKept[2].label, '3 km');

  assert.deepEqual(computeKmMilestones([START], 1), []);
});

test('reverseRouteCoordinates reverses without mutating original array', () => {
  const p1 = destinationPoint(START, 1, 0);
  const p2 = destinationPoint(START, 2, 90);
  const orig = [START, p1, p2];
  const rev = reverseRouteCoordinates(orig);

  assert.deepEqual(rev, [p2, p1, START]);
  assert.deepEqual(orig, [START, p1, p2]);
});

test('computeElevationStats rejects DEM jitter via deadband, filters invalid values, and sums climbs/descents', () => {
  // +/- 2m jitter should produce 0 gain/loss with default 3m deadband
  const flatJitter = computeElevationStats([100, 102, 99, 101, 98.5, 100]);
  assert.ok(flatJitter !== null);
  assert.equal(flatJitter.gainMeters, 0);
  assert.equal(flatJitter.lossMeters, 0);
  assert.equal(flatJitter.minMeters, 98.5);
  assert.equal(flatJitter.maxMeters, 102);

  // Real climb & descent with invalid values filtered out
  const hilly = computeElevationStats([100, null, 115, NaN, -800, 9500, 105, 130, 110]);
  assert.ok(hilly !== null);
  assert.deepEqual(hilly.elevations, [100, 115, 105, 130, 110]);
  // 100 -> 115 (+15), 115 -> 105 (-10), 105 -> 130 (+25), 130 -> 110 (-20)
  assert.equal(hilly.gainMeters, 40);
  assert.equal(hilly.lossMeters, 30);
  assert.equal(hilly.minMeters, 100);
  assert.equal(hilly.maxMeters, 130);

  // Too few valid points
  assert.equal(computeElevationStats([100, null, NaN]), null);
});

test('reverseElevationProfile reverses samples and swaps gain/loss', () => {
  const profile = computeElevationStats([100, 125, 115]);
  assert.ok(profile !== null);
  assert.equal(profile.gainMeters, 25);
  assert.equal(profile.lossMeters, 10);

  const reversed = reverseElevationProfile(profile);
  assert.deepEqual(reversed.elevations, [115, 125, 100]);
  assert.equal(reversed.gainMeters, 10);
  assert.equal(reversed.lossMeters, 25);
  assert.equal(reversed.minMeters, 100);
  assert.equal(reversed.maxMeters, 125);
});
