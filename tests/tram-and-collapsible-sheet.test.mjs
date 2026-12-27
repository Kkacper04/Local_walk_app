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

const { planRoutes } = await import('../src/services/transitRouting.ts');
const { clearZtmTransitCaches, findNearbyTransitStops } = await import(
  '../src/services/ztmTransit.ts'
);

test('transit mode prefers tram over walking on ~1.7 km and ~2.8 km Warsaw corridors with zero generic BUS/TRAM badges', async () => {
  const originalFetch = globalThis.fetch;
  try {
    clearZtmTransitCaches();
    // Simulate offline OSRM/Overpass/WTP so curated Warsaw tram network handles the corridor cleanly
    globalThis.fetch = async () => new Response('', { status: 503 });

    // ~1.7 km corridor: Centrum -> Pl. Narutowicza (tram lines 7, 9, 25 along Al. Jerozolimskie / Grójecka)
    const shortTramRoutes = await planRoutes(
      { latitude: 52.2304, longitude: 21.0106 },
      { latitude: 52.2225, longitude: 20.9888 },
      'transit',
      {
        includeAlerts: false,
        includeNearbyStops: false,
        preferredVehicleTypes: ['tram'],
      }
    );

    assert.ok(shortTramRoutes.length >= 1, 'Expected at least 1 route');
    assert.equal(
      shortTramRoutes[0].hasTransitLeg,
      true,
      `Expected tram route ranked #1 ahead of walk_only, got label=${shortTramRoutes[0].label}`
    );
    assert.notEqual(shortTramRoutes[0].label, 'walk_only');
    assert.ok(
      shortTramRoutes[0].legs.some((l) => l.mode === 'tram' && l.line && /^\d+$/.test(l.line)),
      'Top route must contain a numbered tram leg'
    );

    // ~2.8 km corridor: Centrum -> Rondo Waszyngtona (all transit modes enabled)
    const medRoutes = await planRoutes(
      { latitude: 52.2304, longitude: 21.0106 },
      { latitude: 52.2389, longitude: 21.0504 },
      'transit',
      {
        includeAlerts: false,
        includeNearbyStops: false,
      }
    );

    assert.ok(medRoutes.length >= 1);
    assert.equal(medRoutes[0].hasTransitLeg, true, 'Transit route must outrank walk_only on 2.8 km trip');
    assert.notEqual(medRoutes[0].label, 'walk_only');

    // Verify ZERO unlabeled generic 'BUS' or 'TRAM' badges across all returned routes
    for (const r of [...shortTramRoutes, ...medRoutes]) {
      for (const badge of r.badges) {
        assert.notEqual(badge.toUpperCase(), 'BUS', `Found generic BUS badge in route ${r.id}`);
        assert.notEqual(badge.toUpperCase(), 'TRAM', `Found generic TRAM badge in route ${r.id}`);
      }
    }
  } finally {
    clearZtmTransitCaches();
    globalThis.fetch = originalFetch;
  }
});

test('findNearbyTransitStops extracts line refs from Overpass parent route relations when stop nodes omit route_ref', async () => {
  const originalFetch = globalThis.fetch;
  try {
    clearZtmTransitCaches();
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 1001,
              lat: 52.2219,
              lon: 21.0156,
              tags: {
                name: 'Pl. Konstytucji',
                railway: 'tram_stop',
              },
            },
            {
              type: 'relation',
              id: 9001,
              tags: {
                type: 'route',
                route: 'tram',
                ref: '15',
              },
              members: [{ type: 'node', ref: 1001, role: 'stop' }],
            },
            {
              type: 'relation',
              id: 9002,
              tags: {
                type: 'route',
                route: 'tram',
                ref: '18',
              },
              members: [{ type: 'node', ref: 1001, role: 'stop' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const stops = await findNearbyTransitStops(
      { latitude: 52.2219, longitude: 21.0156 },
      { radiusKm: 0.5 }
    );
    const plac = stops.find((s) => s.name === 'Pl. Konstytucji');
    assert.ok(plac, 'Expected Pl. Konstytucji tram stop from Overpass');
    assert.ok(plac.lines.includes('15'), `Expected line 15 from parent relation, got ${plac.lines}`);
    assert.ok(plac.lines.includes('18'), `Expected line 18 from parent relation, got ${plac.lines}`);
  } finally {
    clearZtmTransitCaches();
    globalThis.fetch = originalFetch;
  }
});

test('collapsible routes sheet wiring and PL/EN i18n keys are intact', () => {
  const navSrc = fs.readFileSync(path.resolve('src/screens/NavigationScreen.tsx'), 'utf8');
  assert.match(navSrc, /routesSheetCollapsed/);
  assert.match(navSrc, /PanResponder\.create/);
  assert.match(navSrc, /collapsedBar/);
  assert.match(navSrc, /collapseSheetBtn/);
  assert.match(navSrc, /onCollapse=\{\(\) => setRoutesSheetCollapsed\(true\)\}/);

  const stepsSrc = fs.readFileSync(
    path.resolve('src/components/NavigationStepsSheet.tsx'),
    'utf8'
  );
  assert.match(stepsSrc, /onCollapse\?:\s*\(\) => void/);
  assert.match(stepsSrc, /chevron-down/);

  const i18nSrc = fs.readFileSync(path.resolve('src/i18n.tsx'), 'utf8');
  assert.match(i18nSrc, /navCollapseRoutes:\s*'Ukryj trasy'/);
  assert.match(i18nSrc, /navExpandRoutes:\s*'Pokaż trasy'/);
  assert.match(i18nSrc, /navCollapseRoutes:\s*'Hide routes'/);
  assert.match(i18nSrc, /navExpandRoutes:\s*'Show routes'/);
  assert.match(i18nSrc, /navRoutesCount:/);
});
