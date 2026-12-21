import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyWarsawLine,
  extractLineFromVehicleOrTrip,
  MAX_GTFS_RT_BYTES,
  parseGtfsRtVehicles,
} from '../src/services/gtfsRtDecoder.ts';

function encodeVarint(num) {
  const bytes = [];
  let v = BigInt(num);
  while (v >= 0x80n) {
    bytes.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  bytes.push(Number(v));
  return bytes;
}

function encodeTag(field, wt) {
  return encodeVarint((field << 3) | wt);
}

function encodeBytes(field, payload) {
  return [...encodeTag(field, 2), ...encodeVarint(payload.length), ...payload];
}

function encodeString(field, str) {
  const bytes = Array.from(new TextEncoder().encode(str));
  return encodeBytes(field, bytes);
}

function encodeFloat32(field, value) {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setFloat32(0, value, true);
  return [...encodeTag(field, 5), ...Array.from(new Uint8Array(buf))];
}

function encodeUint64(field, value) {
  return [...encodeTag(field, 0), ...encodeVarint(value)];
}

function buildFeedMessage(headerTsSec, entities) {
  const header = encodeUint64(3, headerTsSec);
  const parts = [...encodeBytes(1, header)];

  for (const e of entities) {
    const trip = [
      ...(e.tripId ? encodeString(1, e.tripId) : []),
      ...(e.routeId ? encodeString(5, e.routeId) : []),
    ];
    const pos = [
      ...encodeFloat32(1, e.lat),
      ...encodeFloat32(2, e.lon),
      ...(e.bearing !== undefined ? encodeFloat32(3, e.bearing) : []),
      ...(e.speed !== undefined ? encodeFloat32(5, e.speed) : []),
    ];
    const veh = [
      ...(e.vehicleId ? encodeString(1, e.vehicleId) : []),
      ...(e.label ? encodeString(2, e.label) : []),
    ];
    const vp = [
      ...(trip.length ? encodeBytes(1, trip) : []),
      ...encodeBytes(2, pos),
      ...(e.timestampSec ? encodeUint64(5, e.timestampSec) : []),
      ...(veh.length ? encodeBytes(8, veh) : []),
    ];
    const entity = [
      ...encodeString(1, e.id),
      ...encodeBytes(4, vp),
    ];
    parts.push(...encodeBytes(2, entity));
  }
  return new Uint8Array(parts);
}

test('classifyWarsawLine and extractLineFromVehicleOrTrip handle live Warsaw formats including L-1', () => {
  assert.equal(classifyWarsawLine('M1'), 'metro');
  assert.equal(classifyWarsawLine('M2'), 'metro');
  assert.equal(classifyWarsawLine('S1'), 'skm');
  assert.equal(classifyWarsawLine('S30'), 'skm');
  assert.equal(classifyWarsawLine('WKD'), 'wkd');
  assert.equal(classifyWarsawLine('17'), 'tram');
  assert.equal(classifyWarsawLine('9'), 'tram');
  assert.equal(classifyWarsawLine('514'), 'bus');
  assert.equal(classifyWarsawLine('L-1'), 'bus');
  assert.equal(classifyWarsawLine('L21'), 'bus');
  assert.equal(classifyWarsawLine('N01'), 'bus');
  assert.equal(classifyWarsawLine('E-2'), 'bus');
  assert.equal(classifyWarsawLine('ZM1'), 'bus');

  assert.equal(
    extractLineFromVehicleOrTrip('V/514/4', 'V/514/4', '2026-12-21:514:PcS:4:1303', ''),
    '514'
  );
  assert.equal(
    extractLineFromVehicleOrTrip('ent-1', '', '2026-12-21:L-4:PcS:1:0900', ''),
    'L-4'
  );
  assert.equal(
    extractLineFromVehicleOrTrip('ent-2', '', '', '17'),
    '17'
  );
});

test('parseGtfsRtVehicles decodes valid Warsaw bus/tram entities and normalizes signed bearing', () => {
  const nowSec = 1797854000;
  const payload = buildFeedMessage(nowSec, [
    {
      id: 'V/514/4',
      vehicleId: 'V/514/4',
      label: '8338',
      tripId: '2026-12-21:514:PcS:4:1303',
      lat: 52.2192,
      lon: 21.01546,
      bearing: -163,
      speed: 8.5,
      timestampSec: nowSec - 15,
    },
    {
      id: 'V/17/2',
      vehicleId: 'V/17/2',
      label: '3612',
      tripId: '2026-12-21:17:PcS:2:1200',
      lat: 52.2304,
      lon: 21.0106,
      bearing: 12,
      timestampSec: nowSec - 10,
    },
  ]);

  const decoded = parseGtfsRtVehicles(payload, nowSec * 1000);
  assert.equal(decoded.totalEntities, 2);
  assert.equal(decoded.feedTimestampMs, nowSec * 1000);
  assert.equal(decoded.truncated, undefined);
  assert.equal(decoded.vehicles.length, 2);

  assert.equal(decoded.vehicles[0].line, '514');
  assert.equal(decoded.vehicles[0].vehicleType, 'bus');
  assert.equal(decoded.vehicles[0].label, '8338');
  assert.equal(decoded.vehicles[0].heading, 197); // -163 normalized
  assert.equal(decoded.vehicles[0].speedMps, 8.5);
  assert.equal(decoded.vehicles[0].tripId, '2026-12-21:514:PcS:4:1303');

  assert.equal(decoded.vehicles[1].line, '17');
  assert.equal(decoded.vehicles[1].vehicleType, 'tram');
  assert.equal(decoded.vehicles[1].heading, 12);
});

test('parseGtfsRtVehicles filters stale timestamps, future skew, and out-of-Warsaw coordinates', () => {
  const nowSec = 1797854000;
  const payload = buildFeedMessage(nowSec, [
    {
      id: 'V/175/1',
      lat: 52.23,
      lon: 21.01,
      timestampSec: nowSec - 400, // stale > 5 min
    },
    {
      id: 'V/175/2',
      lat: 52.23,
      lon: 21.01,
      timestampSec: nowSec + 300, // future > 2 min
    },
    {
      id: 'V/175/3',
      lat: 50.06, // Kraków (outside Warsaw bbox)
      lon: 19.94,
      timestampSec: nowSec - 5,
    },
    {
      id: 'V/175/4',
      lat: 52.23,
      lon: 21.01,
      timestampSec: nowSec - 5,
    },
  ]);

  const decoded = parseGtfsRtVehicles(payload, nowSec * 1000);
  assert.equal(decoded.vehicles.length, 1);
  assert.equal(decoded.vehicles[0].id, 'V/175/4');
});

test('parseGtfsRtVehicles safely handles empty, truncated, corrupt, and oversized payloads', () => {
  assert.equal(parseGtfsRtVehicles(new Uint8Array(0)).vehicles.length, 0);

  const corrupt = parseGtfsRtVehicles(new Uint8Array([0xff, 0xff, 0x0a, 0x7f, 0x01]));
  assert.equal(corrupt.vehicles.length, 0);
  assert.equal(corrupt.truncated, true);

  const oversized = new Uint8Array(MAX_GTFS_RT_BYTES + 10);
  const resOver = parseGtfsRtVehicles(oversized);
  assert.equal(resOver.vehicles.length, 0);
  assert.equal(resOver.truncated, true);
});
