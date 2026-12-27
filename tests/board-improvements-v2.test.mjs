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

const { parseWarsawLocalTimestamp, parseWarsawUmVehicles } = await import(
  '../src/services/ztmTransit.ts'
);
const { resolveVehicleProgress } = await import('../src/services/vehicleRouteService.ts');

test('P-TA3: parseWarsawLocalTimestamp handles winter CET (UTC+1), summer CEST (UTC+2), ISO offsets, and malformed inputs', () => {
  // Winter CET (UTC+1)
  assert.equal(
    parseWarsawLocalTimestamp('2026-12-27 12:30:45'),
    '2026-12-27T11:30:45.000Z'
  );
  // Summer CEST (UTC+2)
  assert.equal(
    parseWarsawLocalTimestamp('2026-07-15 14:30:00'),
    '2026-07-15T12:30:00.000Z'
  );
  // Already-offset ISO strings pass through cleanly
  assert.equal(
    parseWarsawLocalTimestamp('2026-12-27T12:30:00Z'),
    '2026-12-27T12:30:00.000Z'
  );
  // Malformed & invalid calendar dates rejected
  assert.equal(parseWarsawLocalTimestamp(''), null);
  assert.equal(parseWarsawLocalTimestamp('not-a-timestamp'), null);
  assert.equal(parseWarsawLocalTimestamp('2026-02-30 12:00:00'), null);
  assert.equal(parseWarsawLocalTimestamp('2026-13-01 12:00:00'), null);
  assert.equal(parseWarsawLocalTimestamp('2026-01-01 25:00:00'), null);

  // Verify parseWarsawUmVehicles uses Europe/Warsaw CET conversion
  const nowMs = Date.parse('2026-12-27T11:31:00.000Z');
  const parsed = parseWarsawUmVehicles(
    {
      result: [
        {
          Lines: '9',
          Lat: 52.2304,
          Lon: 21.0106,
          VehicleNumber: '3112',
          Brigade: '4',
          Time: '2026-12-27 12:30:45',
        },
      ],
    },
    'tram',
    nowMs
  );
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.vehicles.length, 1);
    assert.equal(parsed.vehicles[0].updatedAt, '2026-12-27T11:30:45.000Z');
  }
});

test('P-TA2: resolveVehicleProgress measures curved polyline arc distance, blends speedMps, and keeps ETAs monotonic', () => {
  const nowMs = Date.parse('2026-12-27T12:00:00.000Z');
  const stopA = { id: 'a', name: 'Start', coordinate: { latitude: 52.2300, longitude: 21.0100 } };
  const stopB = { id: 'b', name: 'Mid', coordinate: { latitude: 52.2300, longitude: 21.0300 } };
  const stopC = { id: 'c', name: 'End', coordinate: { latitude: 52.2300, longitude: 21.0500 } };

  // Straight-line direction (empty geometry -> fallback straight * 1.15)
  const straightDir = {
    headsign: 'End',
    stops: [stopA, stopB, stopC],
    geometry: [],
  };

  // Curved detour geometry (goes far north between A and B, adding ~4+ km of track)
  const curvedDir = {
    headsign: 'End',
    stops: [stopA, stopB, stopC],
    geometry: [
      { latitude: 52.2300, longitude: 21.0100 },
      { latitude: 52.2500, longitude: 21.0100 },
      { latitude: 52.2500, longitude: 21.0300 },
      { latitude: 52.2300, longitude: 21.0300 },
      { latitude: 52.2300, longitude: 21.0500 },
    ],
  };

  const vehCoord = { latitude: 52.2300, longitude: 21.0100 };
  const straightRes = resolveVehicleProgress(vehCoord, straightDir, 90, 'tram', nowMs);
  const curvedRes = resolveVehicleProgress(vehCoord, curvedDir, 0, 'tram', nowMs);

  // Compare ETA to stopB (index 1): curved detour adds ~4.4 km of track vs ~1.4 km straight
  const straightStopBEta = straightRes.stops[1].etaMinutes;
  const curvedStopBEta = curvedRes.stops[1].etaMinutes;
  assert.ok(
    curvedStopBEta > straightStopBEta,
    `Expected curved polyline ETA to stopB (${curvedStopBEta}) > straight-line ETA (${straightStopBEta})`
  );

  // Speed blending: fast moving tram (10 m/s = 36 km/h) vs slow moving tram (3 m/s = 10.8 km/h)
  const fastRes = resolveVehicleProgress(vehCoord, curvedDir, 0, 'tram', nowMs, 10);
  const slowRes = resolveVehicleProgress(vehCoord, curvedDir, 0, 'tram', nowMs, 3);
  assert.ok(
    fastRes.stops[1].etaMinutes < slowRes.stops[1].etaMinutes,
    'Faster live speedMps should reduce ETA compared to slower live speedMps'
  );

  // Out-of-range speedMps (0.5 m/s or 40 m/s) safely ignored (matches baseline)
  const baselineRes = resolveVehicleProgress(vehCoord, curvedDir, 0, 'tram', nowMs);
  const absurdSlowRes = resolveVehicleProgress(vehCoord, curvedDir, 0, 'tram', nowMs, 0.5);
  const absurdFastRes = resolveVehicleProgress(vehCoord, curvedDir, 0, 'tram', nowMs, 40);
  assert.equal(absurdSlowRes.stops[1].etaMinutes, baselineRes.stops[1].etaMinutes);
  assert.equal(absurdFastRes.stops[1].etaMinutes, baselineRes.stops[1].etaMinutes);

  // Strict monotonicity across all upcoming stops
  for (const res of [straightRes, curvedRes, fastRes, slowRes]) {
    let prevEta = -1;
    for (const s of res.stops) {
      if (!s.passed && s.etaMinutes !== null) {
        assert.ok(
          s.etaMinutes >= prevEta,
          `Non-monotonic ETA: ${s.etaMinutes} < ${prevEta}`
        );
        prevEta = s.etaMinutes;
      }
    }
  }
});

test('P-TA1 + UX-NEXT-1: StopDeparturesModal, map onLongPress, nav-alt-legs tap, PL/EN i18n, and UX-3 color purity', () => {
  const modalPath = path.resolve('src/components/StopDeparturesModal.tsx');
  assert.ok(fs.existsSync(modalPath), 'StopDeparturesModal.tsx must exist');
  const modalSrc = fs.readFileSync(modalPath, 'utf8');
  assert.match(modalSrc, /fetchStopDepartures/);
  assert.match(modalSrc, /onSetDestination/);
  assert.doesNotMatch(modalSrc, /#(?:7C3AED|6B21A8|6B4C9A|4ADE80)\b/i);

  const navSrc = fs.readFileSync(path.resolve('src/screens/NavigationScreen.tsx'), 'utf8');
  assert.match(navSrc, /onLongPress=\{handleMapLongPress\}/);
  assert.match(navSrc, /onPress=\{handlePressAltRoute\}/);
  assert.match(navSrc, /onPress=\{handlePressRouteStop\}/);
  assert.match(navSrc, /<StopDeparturesModal/);

  const i18nSrc = fs.readFileSync(path.resolve('src/i18n.tsx'), 'utf8');
  for (const key of [
    'navMapPinLabel',
    'stopDeparturesBtn',
    'stopDeparturesTitle',
    'stopDeparturesLoading',
    'stopDeparturesEmpty',
    'stopDeparturesEmptyHint',
    'stopSetAsDestination',
  ]) {
    assert.match(i18nSrc, new RegExp(`${key}:`), `Missing i18n key ${key}`);
  }
});
