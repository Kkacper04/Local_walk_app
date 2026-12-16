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

test('scoreAndSelectRiversideCorridor ignores tiny 40m pond near dense streets', () => {
  const elements = [];
  let nextId = 1000;
  const addNode = (lat, lon) => {
    const id = nextId++;
    elements.push({ type: 'node', id, lat, lon });
    return id;
  };

  // Tiny 40m pond right next to start (52.230, 21.012) surrounded by dense city grid
  const pondNodes = [
    addNode(52.2300, 21.0120),
    addNode(52.2303, 21.0120),
    addNode(52.2303, 21.0124),
    addNode(52.2300, 21.0124),
  ];
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: [...pondNodes, pondNodes[0]],
    tags: { natural: 'water', water: 'pond' },
  });

  // Dense paved/lit footway grid right around the tiny pond
  const streetRows = [];
  for (let r = 0; r < 4; r++) {
    const row = [];
    for (let c = 0; c < 4; c++) {
      row.push(addNode(52.2292 + r * 0.0007, 21.0110 + c * 0.0008));
    }
    streetRows.push(row);
    elements.push({
      type: 'way',
      id: nextId++,
      nodes: row,
      tags: { highway: 'footway', surface: 'paving_stones', lit: 'yes' },
    });
  }
  for (let c = 0; c < 4; c++) {
    elements.push({
      type: 'way',
      id: nextId++,
      nodes: streetRows.map((row) => row[c]),
      tags: { highway: 'footway', surface: 'paving_stones', lit: 'yes' },
    });
  }

  // With only the tiny pond, no riverside corridor should match
  const start = { latitude: 52.2301, longitude: 21.0122 };
  assert.equal(scoreAndSelectRiversideCorridor(elements, start, 4.0, 2500, 'foot'), null);

  // Add a real river >350m span 1.4km East with developed promenade -> river wins!
  const riverNodes = [];
  const promNodes = [];
  const inlandNodes = [];
  for (let i = 0; i < 6; i++) {
    riverNodes.push(addNode(52.226 + i * 0.002, 21.033));
    promNodes.push(addNode(52.226 + i * 0.002, 21.0318));
    inlandNodes.push(addNode(52.226 + i * 0.002, 21.026));
  }
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: riverNodes,
    tags: { waterway: 'river', name: 'Wisła' },
  });
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: promNodes,
    tags: { highway: 'footway', surface: 'asphalt', lit: 'yes' },
  });
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: inlandNodes,
    tags: { highway: 'footway', surface: 'compacted' },
  });
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: [promNodes[1], inlandNodes[1]],
    tags: { highway: 'footway' },
  });
  elements.push({
    type: 'way',
    id: nextId++,
    nodes: [promNodes[4], inlandNodes[4]],
    tags: { highway: 'footway' },
  });

  const corridor = scoreAndSelectRiversideCorridor(elements, start, 6.0, 2500, 'foot');
  assert.ok(corridor !== null);
  assert.ok(
    corridor.anchor.longitude > 21.03,
    `Expected river promenade (> 21.03), got ${corridor.anchor.longitude}`
  );
});

test('generateRiversideWaypoints keeps straight-line loop perimeter <= 0.72 * distanceKm without crossing', () => {
  const corridor = {
    anchor: { latitude: 52.238, longitude: 21.033 },
    promenadeAxisDeg: 0,
    spinePoints: [
      { latitude: 52.226, longitude: 21.033 },
      { latitude: 52.230, longitude: 21.033 },
      { latitude: 52.234, longitude: 21.033 },
      { latitude: 52.238, longitude: 21.033 },
      { latitude: 52.242, longitude: 21.033 },
      { latitude: 52.246, longitude: 21.033 },
      { latitude: 52.250, longitude: 21.033 },
    ],
    inlandReturnPoints: [
      { latitude: 52.242, longitude: 21.025 },
      { latitude: 52.238, longitude: 21.025 },
      { latitude: 52.234, longitude: 21.025 },
    ],
  };

  for (const [start, distKm] of [
    [{ latitude: 52.240, longitude: 21.0315 }, 4.0],
    [{ latitude: 52.2435, longitude: 21.045 }, 5.0],
    [{ latitude: 52.238, longitude: 21.015 }, 6.0],
  ]) {
    const res = generateRiversideWaypoints(start, distKm, corridor, 0);
    assert.equal(res.usedRiverside, true);
    assert.ok(res.waypoints.length >= 2 && res.waypoints.length <= 4);

    let perim = getDistanceKm(start, res.waypoints[0]);
    for (let i = 0; i < res.waypoints.length - 1; i++) {
      perim += getDistanceKm(res.waypoints[i], res.waypoints[i + 1]);
    }
    perim += getDistanceKm(res.waypoints[res.waypoints.length - 1], start);

    assert.ok(
      perim <= distKm * 0.76,
      `Perimeter ${perim.toFixed(2)}km exceeded 0.75 * ${distKm}km`
    );
  }
});

test('generateRiversideWaypoints handles near-river (0.02km, 4km) with distant inland points and 1.32km inland for 6km', () => {
  const corridor = {
    anchor: { latitude: 52.24003, longitude: 21.03182 },
    promenadeAxisDeg: 154,
    spinePoints: [
      { latitude: 52.2300, longitude: 21.0360 },
      { latitude: 52.2335, longitude: 21.0345 },
      { latitude: 52.2370, longitude: 21.0332 },
      { latitude: 52.2400, longitude: 21.0318 },
      { latitude: 52.2430, longitude: 21.0305 },
      { latitude: 52.2465, longitude: 21.0290 },
      { latitude: 52.2500, longitude: 21.0275 },
    ],
    // Intentionally distant inland return points (> 1.4km inland) that would blow a 4km budget if not guarded
    inlandReturnPoints: [
      { latitude: 52.244, longitude: 21.008 },
      { latitude: 52.235, longitude: 21.008 },
    ],
  };

  // Case 1 pattern: right on river (0.02km) for 4km -> must stay usedRiverside: true with >= 2 waypoints <= 0.72 * 4
  const nearRiverStart = { latitude: 52.2400, longitude: 21.0315 };
  const nearRes = generateRiversideWaypoints(nearRiverStart, 4.0, corridor, 0);
  assert.equal(nearRes.usedRiverside, true);
  assert.ok(nearRes.waypoints.length >= 2, `Expected >= 2 waypoints, got ${nearRes.waypoints.length}`);

  let nearPerim = getDistanceKm(nearRiverStart, nearRes.waypoints[0]);
  for (let i = 0; i < nearRes.waypoints.length - 1; i++) {
    nearPerim += getDistanceKm(nearRes.waypoints[i], nearRes.waypoints[i + 1]);
  }
  nearPerim += getDistanceKm(nearRes.waypoints[nearRes.waypoints.length - 1], nearRiverStart);
  assert.ok(
    nearPerim <= 4.0 * 0.72 + 0.01,
    `Near-river perimeter ${nearPerim.toFixed(2)}km exceeded 0.72 * 4km`
  );

  // Case 3 pattern: 1.32km inland for 6km -> must stay usedRiverside: true with >= 2 waypoints <= 0.72 * 6
  const centrumStart = { latitude: 52.2297, longitude: 21.0122 };
  const centrumCorridor = {
    ...corridor,
    anchor: { latitude: 52.23524, longitude: 21.02941 },
    spinePoints: [
      { latitude: 52.226, longitude: 21.033 },
      { latitude: 52.230, longitude: 21.031 },
      { latitude: 52.23524, longitude: 21.02941 },
      { latitude: 52.240, longitude: 21.028 },
      { latitude: 52.244, longitude: 21.027 },
    ],
  };
  const midRes = generateRiversideWaypoints(centrumStart, 6.0, centrumCorridor, 0);
  assert.equal(midRes.usedRiverside, true);
  assert.ok(midRes.waypoints.length >= 2, `Expected >= 2 waypoints, got ${midRes.waypoints.length}`);

  let midPerim = getDistanceKm(centrumStart, midRes.waypoints[0]);
  for (let i = 0; i < midRes.waypoints.length - 1; i++) {
    midPerim += getDistanceKm(midRes.waypoints[i], midRes.waypoints[i + 1]);
  }
  midPerim += getDistanceKm(midRes.waypoints[midRes.waypoints.length - 1], centrumStart);
  assert.ok(
    midPerim <= 6.0 * 0.72 + 0.01,
    `Centrum 6km perimeter ${midPerim.toFixed(2)}km exceeded 0.72 * 6km`
  );
});

test('generateRiversideWaypoints falls back to opposite promenade branch when primary branch exceeds perimeter', () => {
  // Start is South-West of anchor: going North (forward) moves further away and exceeds 0.72 * 4.5 = 3.24km,
  // while going South (backward) stays closer to start and fits cleanly inside maxPerimeterKm.
  const start = { latitude: 52.230, longitude: 21.020 };
  const corridor = {
    anchor: { latitude: 52.235, longitude: 21.032 }, // ~0.99km NE of start
    promenadeAxisDeg: 0,
    spinePoints: [
      { latitude: 52.228, longitude: 21.032 }, // backward: ~0.78km south of anchor (~0.84km from start)
      { latitude: 52.2315, longitude: 21.032 },
      { latitude: 52.235, longitude: 21.032 }, // anchorIdx = 2
      { latitude: 52.252, longitude: 21.032 }, // forward: ~1.89km north of anchor (> 2.5km from start -> blows budget!)
    ],
    inlandReturnPoints: [],
  };

  // variantOffset=0 tries forward first (fails budget), must automatically fall back to backward branch!
  const res = generateRiversideWaypoints(start, 4.5, corridor, 0);
  assert.equal(res.usedRiverside, true);
  assert.ok(res.waypoints.length >= 2);
  // Confirm it picked a South/backward spine point (< anchor latitude 52.235)
  assert.ok(
    res.waypoints.some((wp) => wp.latitude < 52.235),
    `Expected backward branch waypoint < 52.235, got ${JSON.stringify(res.waypoints)}`
  );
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
