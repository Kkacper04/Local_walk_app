import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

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

const {
  isSafeProxyUrl,
  isSafeWarsawApiKey,
  normalizeWarsawApiKey,
  parseWtpServiceAlerts,
} = await import('../src/services/ztmTransit.ts');

const { isSafeHttpsUrl, parseWtpMetroAlerts } = await import('../src/services/metroAlerts.ts');
const { escapeXml, buildGpxString } = await import('../src/utils/gpx.ts');
const { sanitizeGtfsEntryName, validateGtfsSourceUrl } = await import(
  '../src/services/gtfsImporter.ts'
);

function walkFiles(dir, exts) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

test('Security audit: zero hardcoded secrets, real JWTs, or private keys in src/', () => {
  const srcFiles = walkFiles(path.resolve('src'), ['.ts', '.tsx', '.js', '.json']);
  assert.ok(srcFiles.length > 20);

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    // No private keys
    assert.doesNotMatch(content, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, `Private key in ${file}`);
    // No hardcoded JWT tokens (3 dot-separated base64url segments starting with eyJ)
    assert.doesNotMatch(
      content,
      /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
      `Hardcoded JWT in ${file}`
    );
    // No hardcoded apikey=<secret> literal
    assert.doesNotMatch(
      content,
      /[?&]apikey=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
      `Hardcoded Warsaw API key in ${file}`
    );
    // No dangerous dynamic code execution
    assert.doesNotMatch(content, /\beval\s*\(/, `eval() in ${file}`);
    assert.doesNotMatch(content, /\bnew\s+Function\s*\(/, `new Function() in ${file}`);
    assert.doesNotMatch(content, /dangerouslySetInnerHTML/, `dangerouslySetInnerHTML in ${file}`);
  }
});

test('Security audit: normalizeWarsawApiKey and isSafeWarsawApiKey block injection, CRLF, evil hosts, and DoS payloads', () => {
  const maliciousInputs = [
    '',
    'short',
    '12345678&type=2&extra=1',
    '12345678?foo=bar',
    '12345678#fragment',
    '12345678/../../etc/passwd',
    '12345678\r\nX-Injected: evil',
    '12345678 space inside',
    'https://evil.example.com/pl/key-api/success?key=123e4567-e89b-12d3-a456-426614174000',
    'https://fakeum.warszawa.pl/pl/key-api/success?key=123e4567-e89b-12d3-a456-426614174000',
    'javascript:alert(1)//123e4567-e89b-12d3-a456-426614174000',
    'A'.repeat(2049), // >2048 DoS cap
  ];

  for (const bad of maliciousInputs) {
    assert.equal(isSafeWarsawApiKey(bad), false, `isSafeWarsawApiKey should reject: ${bad.slice(0, 40)}`);
    if (!bad.includes('\r\n')) {
      assert.equal(normalizeWarsawApiKey(bad), null, `normalizeWarsawApiKey should reject: ${bad.slice(0, 40)}`);
    }
  }
  // CRLF header injection must specifically be blocked (stripped newlines leave colon+space -> rejected!)
  assert.equal(normalizeWarsawApiKey('12345678\r\nX-Injected: evil'), null);
});

test('Security audit: strict HTTPS URL validators block unsafe schemes, credentials, and control chars', () => {
  const unsafeUrls = [
    '',
    'http://wtp.waw.pl/utrudnienia',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'https://user:pass@wtp.waw.pl/feed',
    'https://wtp.waw.pl/feed\r\nEvil: 1',
    'https://wtp.waw.pl/feed with spaces',
  ];

  for (const u of unsafeUrls) {
    assert.equal(isSafeHttpsUrl(u), false, `isSafeHttpsUrl should reject: ${u}`);
    assert.equal(isSafeProxyUrl(u), false, `isSafeProxyUrl should reject: ${u}`);
  }

  // Proxy URL must also reject query strings & fragments
  assert.equal(isSafeProxyUrl('https://proxy.example.com?token=1'), false);
  assert.equal(isSafeProxyUrl('https://proxy.example.com#hash'), false);
  assert.equal(isSafeProxyUrl('https://proxy.example.com'), true);
  assert.equal(isSafeHttpsUrl('https://dane.um.warszawa.pl/pl/key-api'), true);
});

test('Security audit: GTFS importer host allowlist and Zip Slip sanitizer block unsafe feeds/paths', () => {
  assert.equal(validateGtfsSourceUrl('https://gtfs.ztm.waw.pl/last'), 'https://gtfs.ztm.waw.pl/last');
  assert.equal(validateGtfsSourceUrl('https://mkuran.pl/gtfs/warsaw.zip'), 'https://mkuran.pl/gtfs/warsaw.zip');
  assert.equal(validateGtfsSourceUrl('http://gtfs.ztm.waw.pl/last'), null);
  assert.equal(validateGtfsSourceUrl('https://evil.gtfs.ztm.waw.pl.attacker.com/last'), null);
  assert.equal(validateGtfsSourceUrl('https://user:pass@gtfs.ztm.waw.pl/last'), null);
  assert.equal(validateGtfsSourceUrl('https://127.0.0.1/warsaw.zip'), null);

  // Zip Slip / path traversal defense
  assert.equal(sanitizeGtfsEntryName('stops.txt'), 'stops.txt');
  assert.equal(sanitizeGtfsEntryName('../etc/passwd'), null);
  assert.equal(sanitizeGtfsEntryName('subdir/stops.txt'), null);
  assert.equal(sanitizeGtfsEntryName('..\\stops.txt'), null);
  assert.equal(sanitizeGtfsEntryName('evil.exe'), null);
});

test('Security audit: alert parsers and GPX builder neutralize XSS, HTML, and XML injection payloads', () => {
  const xssAlertPayload = [
    {
      id: 999,
      title: { rendered: '<b>M1</b> <script>alert(1)</script> Utrudnienia' },
      excerpt: { rendered: '<img src=x onerror=alert(1)> Awaria na stacji Centrum' },
      link: 'javascript:alert(1)',
      date: '2026-12-27T12:00:00',
    },
  ];

  const metroAlerts = parseWtpMetroAlerts(xssAlertPayload);
  const m1Alerts = metroAlerts.activeByLine.M1;
  assert.equal(m1Alerts.length, 1);
  assert.doesNotMatch(m1Alerts[0].title, /<script|<b/i);
  assert.doesNotMatch(m1Alerts[0].summary, /<img|onerror/i);
  assert.equal(m1Alerts[0].url, '');

  const serviceAlerts = parseWtpServiceAlerts(xssAlertPayload);
  assert.equal(serviceAlerts.active.length, 1);
  assert.doesNotMatch(serviceAlerts.active[0].title, /<script/i);
  assert.equal(serviceAlerts.active[0].url, '');

  // XML injection in GPX export
  const escaped = escapeXml('<tag attr="x" & \'y\'>');
  assert.equal(escaped, '&lt;tag attr=&quot;x&quot; &amp; &apos;y&apos;&gt;');
  const gpx = buildGpxString({
    coordinates: [
      { latitude: 52.23, longitude: 21.01 },
      { latitude: 52.24, longitude: 21.02 },
    ],
    name: 'Walk <script>alert(1)</script>',
    activity: 'walk',
  });
  assert.doesNotMatch(gpx, /<script>/);
  assert.match(gpx, /&lt;script&gt;/);
});
