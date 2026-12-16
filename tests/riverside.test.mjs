import test from 'node:test';
import assert from 'node:assert/strict';

import {
  generateRiversideWaypoints,
  getDistanceKm,
} from '../src/utils/geo.ts';
import {
  scoreAndSelectRiversideCorridor,
  fetchOverpassJson,
  resetOverpassCooldown,
} from '../src/services/overpass.ts';

function buildSyntheticTwoBankElements() {
  const elements = [];
  let nextId = 1;

  const addNode = (lat, lon) => {
    const id = nextId++;
    elements.push({ type: 'node', id, lat, lon });
    return id;
  };

  // River centerline running North-South at lon = 21.0365
  const riverNodes = [];
  for (let i = 0; i < 8; i++) {
    riverNodes.push(addNode(52.234 + i * 0.002, 21.0365));
  }
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: riverNodes,
    tags: { waterway: 'river', name: 'Wisła' },
  });

  // West bank (lon = 21.0350, ~100m west of river): dense paved, lit promenade + 3-way connectors + park
  const westNodes = [];
  for (let i = 0; i < 8; i++) {
    westNodes.push(addNode(52.234 + i * 0.002, 21.035));
  }
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: westNodes,
    tags: { highway: 'footway', surface: 'paving_stones', lit: 'yes' },
  });

  // West inland park streets & park polygon (~450m west, lon = 21.0285)
  const westInlandNodes = [];
  for (let i = 0; i < 4; i++) {
    westInlandNodes.push(addNode(52.236 + i * 0.003, 21.0285));
  }
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: westInlandNodes,
    tags: { highway: 'footway', surface: 'compacted' },
  });
  // Connect west promenade to west inland path at two junctions (gives degree >= 3 on west promenade)
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: [westNodes[2], westInlandNodes[0], westInlandNodes[1]],
    tags: { highway: 'footway', surface: 'paving_stones' },
  });
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: [westNodes[5], westInlandNodes[2], westInlandNodes[3]],
    tags: { highway: 'footway', surface: 'paving_stones' },
  });

  // Adjacent West Bank Park
  elements.push({
    type: 'way',
    id: nextId++,
    center: { lat: 52.239, lon: 21.0338 },
    tags: { leisure: 'park', name: 'Park Bulwarowy' },
  });

  // East bank (lon = 21.0380, ~100m east of river): sparse unpaved dirt trail, no parks
  const eastNodes = [];
  for (let i = 0; i < 6; i++) {
    eastNodes.push(addNode(52.235 + i * 0.002, 21.038));
  }
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: eastNodes,
    tags: { highway: 'path', surface: 'sand' },
  });
  // Dead-end side spur on east bank (pruned)
  const eastSpurTip = addNode(52.237, 21.0395);
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: [eastNodes[2], eastSpurTip],
    tags: { highway: 'path', surface: 'dirt' },
  });

  // Bridge connecting West Bank (westNodes[3]) across the river to East Bank (eastNodes[2])
  const bridgeDeck = addNode(52.24, 21.0365);
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: [westNodes[3], bridgeDeck, eastNodes[2]],
    tags: { highway: 'footway', bridge: 'yes', surface: 'asphalt' },
  });

  return elements;
}

test('scoreAndSelectRiversideCorridor picks dense paved/lit West Bank over sparse East Bank and isolates bridge', () => {
  const elements = buildSyntheticTwoBankElements();
  // Start near the middle of the river (slightly closer to East Bank to verify quality beats slight distance!)
  const start = { latitude: 52.239, longitude: 21.0372 };

  const corridor = scoreAndSelectRiversideCorridor(elements, start, 5.0, 2500, 'foot');
  assert.ok(corridor !== null);

  // Anchor and all spinePoints must lie on the developed West Bank (lon < 21.0365), NOT East Bank!
  assert.ok(
    corridor.anchor.longitude < 21.0365,
    `Expected West Bank anchor (< 21.0365), got ${corridor.anchor.longitude}`
  );
  for (const pt of corridor.spinePoints) {
    assert.ok(
      pt.longitude < 21.0365,
      `Bridge leaked East Bank node into spinePoints: ${pt.longitude}`
    );
  }
  // Inland return points must also remain on the West Bank side (lon < 21.035)
  assert.ok(corridor.inlandReturnPoints.length >= 1);
  for (const ret of corridor.inlandReturnPoints) {
    assert.ok(ret.longitude < 21.035, `Expected West Bank inland return, got ${ret.longitude}`);
  }
});

test('generateRiversideWaypoints handles Scenario A (near), Scenario B (mid-range), and Scenario C (too far)', () => {
  const corridor = {
    anchor: { latitude: 52.238, longitude: 21.034 },
    promenadeAxisDeg: 0,
    spinePoints: [
      { latitude: 52.232, longitude: 21.034 },
      { latitude: 52.235, longitude: 21.034 },
      { latitude: 52.238, longitude: 21.034 },
      { latitude: 52.241, longitude: 21.034 },
      { latitude: 52.244, longitude: 21.034 },
    ],
    inlandReturnPoints: [
      { latitude: 52.241, longitude: 21.026 },
      { latitude: 52.235, longitude: 21.026 },
    ],
  };

  // Scenario A: start right next to river (< 0.5 km)
  const nearStart = { latitude: 52.238, longitude: 21.032 };
  const resA = generateRiversideWaypoints(nearStart, 4.0, corridor, 0);
  assert.equal(resA.usedRiverside, true);
  assert.ok(resA.waypoints.length >= 2);

  // Scenario B: start ~1.3 km inland for a 5 km walk -> pulls loop to river anchor + spine + inland return
  const midStart = { latitude: 52.238, longitude: 21.015 };
  const distB = getDistanceKm(midStart, corridor.anchor);
  assert.ok(distB > 1.0 && distB < 1.6);
  const resB = generateRiversideWaypoints(midStart, 5.0, corridor, 0);
  assert.equal(resB.usedRiverside, true);
  assert.ok(resB.waypoints.some((w) => Math.abs(w.longitude - 21.034) < 0.001));

  // Scenario C: start ~3 km away for a 3 km walk -> gracefully reports usedRiverside: false
  const farStart = { latitude: 52.238, longitude: 20.985 };
  const resC = generateRiversideWaypoints(farStart, 3.0, corridor, 0);
  assert.equal(resC.usedRiverside, false);
  assert.deepEqual(resC.waypoints, []);
});

test('fetchOverpassJson falls back to overpass.openstreetmap.fr when primary returns HTTP 502', async () => {
  const originalFetch = globalThis.fetch;
  const calledUrls = [];
  resetOverpassCooldown();

  try {
    globalThis.fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes('overpass-api.de')) {
        return new Response('Bad Gateway', { status: 502 });
      }
      return new Response(JSON.stringify({ elements: [{ type: 'node', id: 1, lat: 52.23, lon: 21.03 }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const data = await fetchOverpassJson('[out:json];node(1);out;', 5000);
    assert.ok(data !== null);
    assert.equal(data.elements.length, 1);
    assert.equal(calledUrls.length, 2);
    assert.ok(calledUrls[0].includes('overpass-api.de'));
    assert.ok(calledUrls[1].includes('overpass.openstreetmap.fr'));
  } finally {
    globalThis.fetch = originalFetch;
    resetOverpassCooldown();
  }
});
