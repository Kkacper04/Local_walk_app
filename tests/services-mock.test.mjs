import test from 'node:test';
import assert from 'node:assert/strict';

import { destinationPoint } from '../src/utils/geo.ts';
import { fetchElevationProfile } from '../src/services/elevation.ts';
import { searchPlaces, PlaceSearchError } from '../src/services/nominatim.ts';

const WARSAW = { latitude: 52.2297, longitude: 21.0122 };

test('fetchElevationProfile downsamples >48 points to <=48 in URL and computes profile on HTTP 200', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';

  try {
    globalThis.fetch = async (input) => {
      capturedUrl = String(input);
      const url = new URL(capturedUrl);
      const lats = (url.searchParams.get('latitude') || '').split(',').filter(Boolean);
      const elevations = lats.map((_, idx) => 100 + (idx % 4) * 5);
      return new Response(JSON.stringify({ elevation: elevations }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const route = [];
    for (let i = 0; i < 120; i++) {
      route.push(destinationPoint(WARSAW, (i / 119) * 5.0, 45));
    }

    const profile = await fetchElevationProfile(route);
    assert.ok(profile !== null);

    const parsedUrl = new URL(capturedUrl);
    assert.equal(parsedUrl.origin + parsedUrl.pathname, 'https://api.open-meteo.com/v1/elevation');
    const latList = (parsedUrl.searchParams.get('latitude') || '').split(',').filter(Boolean);
    const lonList = (parsedUrl.searchParams.get('longitude') || '').split(',').filter(Boolean);
    assert.ok(latList.length <= 48 && latList.length === 48, `Expected 48 sampled lats, got ${latList.length}`);
    assert.equal(lonList.length, 48);

    assert.equal(profile.elevations.length, 48);
    assert.ok(profile.gainMeters > 0);
    assert.equal(profile.minMeters, 100);
    assert.equal(profile.maxMeters, 115);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchElevationProfile returns null gracefully on HTTP 500 or network failure', async () => {
  const originalFetch = globalThis.fetch;
  const coords = [WARSAW, destinationPoint(WARSAW, 1.0, 90)];

  try {
    globalThis.fetch = async () =>
      new Response('Internal Server Error', { status: 500 });
    assert.equal(await fetchElevationProfile(coords), null);

    globalThis.fetch = async () => {
      throw new TypeError('Network request failed');
    };
    assert.equal(await fetchElevationProfile(coords), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('searchPlaces sends Accept-Language and viewbox params and parses HTTP 200 results', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedHeaders = null;

  try {
    globalThis.fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedHeaders = init?.headers ?? null;
      return new Response(
        JSON.stringify([
          {
            place_id: 901,
            lat: '52.2155',
            lon: '21.0352',
            name: 'Łazienki Królewskie',
            display_name: 'Łazienki Królewskie, Śródmieście, Warszawa, Polska',
          },
        ]),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    };

    const results = await searchPlaces('Łazienki', {
      near: WARSAW,
      language: 'pl',
    });

    assert.equal(results.length, 1);
    assert.equal(results[0].title, 'Łazienki Królewskie');
    assert.equal(results[0].subtitle, 'Śródmieście, Warszawa, Polska');

    const parsedUrl = new URL(capturedUrl);
    assert.equal(parsedUrl.searchParams.get('q'), 'Łazienki');
    assert.equal(parsedUrl.searchParams.get('bounded'), '0');
    const viewbox = parsedUrl.searchParams.get('viewbox') || '';
    assert.equal(viewbox.split(',').length, 4);

    assert.equal(capturedHeaders?.['Accept-Language'], 'pl');
    assert.ok(String(capturedHeaders?.['User-Agent'] || '').includes('LocalWalkApp/1.0'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('searchPlaces respects caller AbortSignal without misclassifying as TIMEOUT', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;

  try {
    globalThis.fetch = async (_input, init) => {
      fetchCalled = true;
      return new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    };

    const controller = new AbortController();
    controller.abort();

    await assert.rejects(
      () => searchPlaces('Warszawa', { signal: controller.signal }),
      (err) => err instanceof Error && err.name === 'AbortError' && !(err instanceof PlaceSearchError)
    );
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('searchPlaces throws PlaceSearchError RATE_LIMITED on HTTP 429 and enforces cooldown', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  try {
    globalThis.fetch = async () => {
      fetchCalls++;
      return new Response('Too Many Requests', { status: 429 });
    };

    await assert.rejects(
      () => searchPlaces('Kraków'),
      (err) => err instanceof PlaceSearchError && err.code === 'RATE_LIMITED'
    );
    assert.equal(fetchCalls, 1);

    // Subsequent call within 15s cooldown throws RATE_LIMITED without hitting fetch again
    await assert.rejects(
      () => searchPlaces('Gdańsk'),
      (err) => err instanceof PlaceSearchError && err.code === 'RATE_LIMITED'
    );
    assert.equal(fetchCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
