import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DYNAMIC_ICONS_KEY,
  getIconVariantForHour,
  getNextIconTransitionDelayMs,
  shouldApplyDynamicIconNow,
  queueDynamicIconsSync,
  syncDynamicIconsNative,
  applyDynamicIconNow,
  flushPendingDynamicIcon,
} from '../src/utils/dynamicIcon.ts';

test('getIconVariantForHour maps all 24 hours and boundary hours accurately', () => {
  assert.equal(DYNAMIC_ICONS_KEY, '@WalkLoop_dynamicIcons');

  // Night: 0..4 and 21..23
  for (const h of [0, 1, 2, 3, 4, 21, 22, 23]) {
    assert.equal(getIconVariantForHour(h), 'night', `Hour ${h} should be night`);
  }

  // Morning: 5..9
  for (let h = 5; h <= 9; h++) {
    assert.equal(getIconVariantForHour(h), 'morning', `Hour ${h} should be morning`);
  }

  // Day: 10..16
  for (let h = 10; h <= 16; h++) {
    assert.equal(getIconVariantForHour(h), 'day', `Hour ${h} should be day`);
  }

  // Evening: 17..20
  for (let h = 17; h <= 20; h++) {
    assert.equal(getIconVariantForHour(h), 'evening', `Hour ${h} should be evening`);
  }

  // Out-of-range normalization modulo 24
  assert.equal(getIconVariantForHour(-1), 'night');
  assert.equal(getIconVariantForHour(24), 'night');
  assert.equal(getIconVariantForHour(29), 'morning');
  assert.equal(getIconVariantForHour(34), 'day');
  assert.equal(getIconVariantForHour(42), 'evening');
  assert.equal(getIconVariantForHour(NaN), 'day');
});

test('getNextIconTransitionDelayMs computes delays across all 4 windows including midnight wrap-around', () => {
  // 02:30 -> 05:00 same day (2.5h = 9,000,000 ms)
  const earlyNight = new Date(2026, 11, 17, 2, 30, 0, 0);
  assert.equal(getNextIconTransitionDelayMs(earlyNight), 2.5 * 3600 * 1000);

  // 07:30 -> 10:00 same day (2.5h = 9,000,000 ms)
  const morning = new Date(2026, 11, 17, 7, 30, 0, 0);
  assert.equal(getNextIconTransitionDelayMs(morning), 2.5 * 3600 * 1000);

  // 12:00 -> 17:00 same day (5h = 18,000,000 ms)
  const day = new Date(2026, 11, 17, 12, 0, 0, 0);
  assert.equal(getNextIconTransitionDelayMs(day), 5 * 3600 * 1000);

  // 18:15 -> 21:00 same day (2h 45m)
  const evening = new Date(2026, 11, 17, 18, 15, 0, 0);
  assert.equal(getNextIconTransitionDelayMs(evening), (2 * 60 + 45) * 60 * 1000);

  // 22:00 -> 05:00 next day (7h)
  const lateNight = new Date(2026, 11, 17, 22, 0, 0, 0);
  assert.equal(getNextIconTransitionDelayMs(lateNight), 7 * 3600 * 1000);

  // Clamped >= 1000ms just before boundary
  const justBefore = new Date(2026, 11, 17, 9, 59, 59, 700);
  assert.equal(getNextIconTransitionDelayMs(justBefore), 1000);
});

test('native dynamic icon wrappers return null safely outside React Native', async () => {
  assert.equal(await syncDynamicIconsNative(true), null);
  assert.equal(await applyDynamicIconNow(), null);
});

test('shouldApplyDynamicIconNow blocks foreground launcher alias swaps on Android 16+', async () => {
  assert.equal(shouldApplyDynamicIconNow('active'), false);
  assert.equal(shouldApplyDynamicIconNow('unknown'), false);
  assert.equal(shouldApplyDynamicIconNow(null), false);
  assert.equal(shouldApplyDynamicIconNow(undefined), false);
  assert.equal(shouldApplyDynamicIconNow('background'), true);
  assert.equal(shouldApplyDynamicIconNow('inactive'), true);

  // Explicit active state must defer and return null safely
  queueDynamicIconsSync(true);
  assert.equal(
    await syncDynamicIconsNative(true, { appStateOverride: 'active' }),
    null
  );
  assert.equal(
    await applyDynamicIconNow({ appStateOverride: 'active' }),
    null
  );
  assert.equal(
    await flushPendingDynamicIcon(true, { appStateOverride: 'active' }),
    null
  );
});
