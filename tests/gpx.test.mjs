import test from 'node:test';
import assert from 'node:assert/strict';

import {
  escapeXml,
  buildGpxString,
  buildShareRouteText,
} from '../src/utils/gpx.ts';

test('escapeXml escapes all 5 XML special characters', () => {
  assert.equal(
    escapeXml(`Walk & <Bike> "Park" 'Loop'`),
    'Walk &amp; &lt;Bike&gt; &quot;Park&quot; &apos;Loop&apos;'
  );
});

test('buildGpxString emits valid GPX 1.1 XML, escapes names, filters invalid coords, and sets activity type', () => {
  const gpx = buildGpxString({
    name: 'Park & Trail <5km>',
    activity: 'bicycle',
    createdAt: Date.UTC(2026, 11, 13, 10, 30, 0),
    coordinates: [
      { latitude: 52.2297123, longitude: 21.0122456 },
      { latitude: NaN, longitude: 21.0 },
      { latitude: 95, longitude: 21.0 },
      { latitude: 52.235, longitude: 21.02 },
    ],
  });

  assert.ok(gpx.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(
    gpx.includes(
      '<gpx version="1.1" creator="LocalWalkApp" xmlns="http://www.topografix.com/GPX/1/1">'
    )
  );
  assert.ok(gpx.includes('<name>Park &amp; Trail &lt;5km&gt;</name>'));
  assert.ok(gpx.includes('<time>2026-12-13T10:30:00.000Z</time>'));
  assert.ok(gpx.includes('<type>cycling</type>'));
  assert.ok(gpx.includes('<trkpt lat="52.229712" lon="21.012246" />'));
  assert.ok(gpx.includes('<trkpt lat="52.235000" lon="21.020000" />'));
  // Filtered out NaN and out-of-range coordinates
  assert.equal((gpx.match(/<trkpt /g) || []).length, 2);
  assert.ok(gpx.endsWith('</gpx>'));

  const walkGpx = buildGpxString({
    name: 'Morning Walk',
    coordinates: [],
  });
  assert.ok(walkGpx.includes('<type>walking</type>'));
  assert.ok(walkGpx.includes('<trkseg />'));
});

test('buildShareRouteText formats summary metrics, OSM link, and GPX payload', () => {
  const text = buildShareRouteText(
    {
      name: 'Łazienki Loop',
      activity: 'foot',
      distanceKm: 5.24,
      durationMin: 63,
      elevationGainM: 42.3,
      createdAt: Date.UTC(2026, 11, 13, 12, 0, 0),
      coordinates: [
        { latitude: 52.21551, longitude: 21.03521 },
        { latitude: 52.22, longitude: 21.04 },
      ],
    },
    {
      distance: 'Distance',
      duration: 'Est. time',
      elevation: 'Elev. gain',
      startPoint: 'Start point',
      gpxHeader: 'GPX 1.1 data',
    }
  );

  assert.ok(text.includes('Łazienki Loop'));
  assert.ok(text.includes('Distance: 5.2 km'));
  assert.ok(text.includes('Est. time: 1h 3 min'));
  assert.ok(text.includes('Elev. gain: +42 m'));
  assert.ok(
    text.includes(
      'Start point: https://www.openstreetmap.org/?mlat=52.21551&mlon=21.03521#map=15/52.21551/21.03521'
    )
  );
  assert.ok(text.includes('GPX 1.1 data:'));
  assert.ok(text.includes('<gpx version="1.1"'));
});
