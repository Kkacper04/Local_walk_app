import test from 'node:test';
import assert from 'node:assert/strict';

import { destinationPoint } from '../src/utils/geo.ts';
import {
  buildRouteTrackIndex,
  computeRouteProgress,
  splitRouteAtDistance,
  updateOffRouteState,
  formatElapsedTime,
  formatPaceOrSpeed,
  indexRouteSteps,
  deriveTurnCuesFromGeometry,
  getNextRouteCue,
} from '../src/utils/tracking.ts';

const START = { latitude: 52.2297, longitude: 21.0122 };

function buildClosedSquareLoop(sideKm = 1.0) {
  const a = destinationPoint(START, sideKm, 0);
  const b = destinationPoint(a, sideKm, 90);
  const c = destinationPoint(b, sideKm, 180);
  // Closed back to START
  return [START, a, b, c, START];
}

test('buildRouteTrackIndex computes cumulative distances for a closed 4 km square loop', () => {
  const coords = buildClosedSquareLoop(1.0);
  const index = buildRouteTrackIndex(coords);
  assert.equal(index.coordinates.length, 5);
  assert.equal(index.cumDistMeters[0], 0);
  assert.ok(
    Math.abs(index.totalDistMeters - 4000) < 30,
    `Expected ~4000m loop, got ${index.totalDistMeters}`
  );
});

test('computeRouteProgress prevents Start/End loop-closure jump and advances smoothly past 85%', () => {
  const coords = buildClosedSquareLoop(1.0);
  const index = buildRouteTrackIndex(coords);

  // User right next to Start/End at the beginning of the walk must match ~0%, NOT 100%
  const nearStart = destinationPoint(START, 0.015, 30);
  const startMatch = computeRouteProgress(index, nearStart, 0);
  assert.ok(
    startMatch.progressRatio < 0.05,
    `Expected progress < 5% near start, got ${startMatch.progressRatio}`
  );
  assert.ok(startMatch.matchedDistMeters < 100);

  // User mid-loop near top-right corner (~2000m) advances progress
  const nearMid = destinationPoint(coords[2], 0.01, 45);
  const midMatch = computeRouteProgress(index, nearMid, startMatch.matchedDistMeters);
  assert.ok(
    midMatch.progressRatio > 0.45 && midMatch.progressRatio < 0.55,
    `Expected ~50% progress, got ${midMatch.progressRatio}`
  );

  // Past 70% threshold (at ~3500m), tail segments up to 100% unlock
  const nearFinish = destinationPoint(START, 0.02, 90);
  const endMatch = computeRouteProgress(index, nearFinish, index.totalDistMeters * 0.85);
  assert.ok(
    endMatch.progressRatio > 0.95,
    `Expected > 95% progress near finish, got ${endMatch.progressRatio}`
  );

  // Completely off-route (> 120m) preserves lastMatchedDistMeters
  const farOffRoute = destinationPoint(START, 0.5, 225);
  const offRouteMatch = computeRouteProgress(index, farOffRoute, 1200);
  assert.equal(offRouteMatch.matchedDistMeters, 1200);
  assert.ok(offRouteMatch.distanceToRouteMeters > 120);
});

test('splitRouteAtDistance splits polyline accurately into completed and remaining segments', () => {
  const p1 = destinationPoint(START, 1.0, 90);
  const p2 = destinationPoint(p1, 1.0, 90);
  const index = buildRouteTrackIndex([START, p1, p2]);

  const atZero = splitRouteAtDistance(index, 0);
  assert.equal(atZero.completed.length, 0);
  assert.equal(atZero.remaining.length, 3);

  const atMid = splitRouteAtDistance(index, index.totalDistMeters / 2);
  assert.equal(atMid.completed.length, 2);
  assert.equal(atMid.remaining.length, 2);

  const atThreeQuarter = splitRouteAtDistance(index, index.totalDistMeters * 0.75);
  assert.equal(atThreeQuarter.completed.length, 3);
  assert.equal(atThreeQuarter.remaining.length, 2);

  const atEnd = splitRouteAtDistance(index, index.totalDistMeters);
  assert.equal(atEnd.completed.length, 3);
  assert.equal(atEnd.remaining.length, 0);
});

test('updateOffRouteState enforces 2-fix > 60m entry and < 45m exit hysteresis', () => {
  // Single fix > 60m does not trigger off-route yet
  let state = updateOffRouteState(false, 0, 72);
  assert.deepEqual(state, { isOffRoute: false, consecutiveFarFixes: 1 });

  // Second consecutive fix > 60m enters off-route
  state = updateOffRouteState(state.isOffRoute, state.consecutiveFarFixes, 65);
  assert.deepEqual(state, { isOffRoute: true, consecutiveFarFixes: 2 });

  // Moving into 45..60m hysteresis band keeps off-route active
  state = updateOffRouteState(state.isOffRoute, state.consecutiveFarFixes, 52);
  assert.equal(state.isOffRoute, true);

  // Returning within < 45m clears off-route
  state = updateOffRouteState(state.isOffRoute, state.consecutiveFarFixes, 38);
  assert.deepEqual(state, { isOffRoute: false, consecutiveFarFixes: 0 });
});

test('formatElapsedTime and formatPaceOrSpeed format walking/cycling metrics cleanly', () => {
  assert.equal(formatElapsedTime(0), '00:00');
  assert.equal(formatElapsedTime(65), '01:05');
  assert.equal(formatElapsedTime(3665), '1:01:05');

  assert.equal(formatPaceOrSpeed(20, 30, 'foot'), '—');
  assert.equal(formatPaceOrSpeed(500, 3, 'bicycle'), '—');

  // 1000m in 600s -> 10:00 /km
  assert.equal(formatPaceOrSpeed(1000, 600, 'foot'), '10:00 /km');
  // Very slow pace capped at 30:00 /km
  assert.equal(formatPaceOrSpeed(50, 300, 'foot'), '30:00 /km');

  // 5000m in 900s (0.25h) -> 20.0 km/h
  assert.equal(formatPaceOrSpeed(5000, 900, 'bicycle'), '20.0 km/h');
});

test('indexRouteSteps and getNextRouteCue index steps monotonically along closed loops and advance cleanly', () => {
  const coords = buildClosedSquareLoop(1.0);
  const index = buildRouteTrackIndex(coords);

  const steps = [
    {
      maneuverType: 'depart',
      modifier: 'straight',
      streetName: 'Start St',
      distanceMeters: 1000,
      coordinate: coords[0],
    },
    {
      maneuverType: 'turn',
      modifier: 'right',
      streetName: 'Top Ave',
      distanceMeters: 1000,
      coordinate: coords[1],
    },
    {
      maneuverType: 'turn',
      modifier: 'right',
      streetName: 'East Rd',
      distanceMeters: 1000,
      coordinate: coords[2],
    },
    {
      maneuverType: 'arrive',
      streetName: 'Finish',
      distanceMeters: 0,
      coordinate: coords[4],
    },
  ];

  const indexed = indexRouteSteps(index, steps);
  // Initial depart at 0m is skipped; final arrive stays at totalDistMeters
  assert.equal(indexed.length, 3);
  assert.equal(indexed[0].step.streetName, 'Top Ave');
  assert.ok(indexed[0].alongDistMeters > 900 && indexed[0].alongDistMeters < 1100);
  assert.equal(indexed[2].step.maneuverType, 'arrive');
  assert.ok(Math.abs(indexed[2].alongDistMeters - index.totalDistMeters) < 1);

  const cue1 = getNextRouteCue(indexed, 600);
  assert.equal(cue1?.step.streetName, 'Top Ave');
  assert.ok(cue1.distanceToTurnMeters > 350 && cue1.distanceToTurnMeters < 450);

  // Within 12m past turn still shows 0m grace before advancing
  const cueGrace = getNextRouteCue(indexed, indexed[0].alongDistMeters + 8);
  assert.equal(cueGrace?.step.streetName, 'Top Ave');
  assert.equal(cueGrace?.distanceToTurnMeters, 0);

  // Past 12m advances to East Rd
  const cue2 = getNextRouteCue(indexed, indexed[0].alongDistMeters + 25);
  assert.equal(cue2?.step.streetName, 'East Rd');
});

test('deriveTurnCuesFromGeometry detects left, right, and uturn cues from coordinates', () => {
  // Walk North 200m -> turn right East 200m -> turn left North 200m
  const p0 = START;
  const p1 = destinationPoint(p0, 0.2, 0);
  const p2 = destinationPoint(p1, 0.2, 90);
  const p3 = destinationPoint(p2, 0.2, 0);

  const cues = deriveTurnCuesFromGeometry([p0, p1, p2, p3]);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].modifier, 'right');
  assert.equal(cues[1].modifier, 'left');
});

test('indexRouteSteps skips intermediate waypoint arrive/depart splits and stays anchored across self-crossings', () => {
  // Figure-8 style self-crossing loop: Start -> East -> North -> West -> South (crosses center) -> West -> South -> Start
  const p0 = START;
  const p1 = destinationPoint(p0, 0.4, 90);
  const p2 = destinationPoint(p1, 0.4, 0);
  const p3 = destinationPoint(p2, 0.4, 270); // directly North of p0
  const crossPoint = destinationPoint(p0, 0.2, 90); // midpoint on p0->p1
  const p4 = destinationPoint(p3, 0.4, 180); // back to p0
  const index = buildRouteTrackIndex([p0, p1, p2, crossPoint, p3, p4]);

  const multiLegSteps = [
    { maneuverType: 'depart', modifier: 'straight', streetName: 'Leg1Start', distanceMeters: 400, coordinate: p0 },
    { maneuverType: 'turn', modifier: 'left', streetName: 'FirstTurn', distanceMeters: 400, coordinate: p1 },
    // Intermediate waypoint split emitted by OSRM between leg 0 and leg 1 -> MUST be skipped
    { maneuverType: 'arrive', streetName: 'Waypoint1', distanceMeters: 0, coordinate: p2 },
    { maneuverType: 'depart', modifier: 'straight', streetName: 'Leg2Start', distanceMeters: 400, coordinate: p2 },
    // Step near crossPoint later in the route -> must index past FirstTurn, not snap backward
    { maneuverType: 'turn', modifier: 'right', streetName: 'CrossTurn', distanceMeters: 400, coordinate: crossPoint },
    { maneuverType: 'arrive', streetName: 'Finish', distanceMeters: 0, coordinate: p4 },
  ];

  const indexed = indexRouteSteps(index, multiLegSteps);
  assert.equal(indexed.length, 3);
  assert.deepEqual(
    indexed.map((item) => item.step.streetName),
    ['FirstTurn', 'CrossTurn', 'Finish']
  );
  assert.ok(indexed[0].alongDistMeters < indexed[1].alongDistMeters);
  assert.ok(indexed[1].alongDistMeters > 900);
  assert.ok(Math.abs(indexed[2].alongDistMeters - index.totalDistMeters) < 1);
});
