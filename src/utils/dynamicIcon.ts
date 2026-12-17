export type IconVariant = 'morning' | 'day' | 'evening' | 'night';

export const DYNAMIC_ICONS_KEY = '@WalkLoop_dynamicIcons';

function isIconVariant(value: unknown): value is IconVariant {
  return (
    value === 'morning' ||
    value === 'day' ||
    value === 'evening' ||
    value === 'night'
  );
}

/**
 * Maps an hour of day (0-23, normalized modulo 24) to the active icon variant:
 * - `5..9` -> `'morning'`
 * - `10..16` -> `'day'`
 * - `17..20` -> `'evening'`
 * - `21..23` and `0..4` -> `'night'`
 */
export function getIconVariantForHour(hour: number): IconVariant {
  const normalized = Number.isFinite(hour)
    ? ((Math.floor(hour) % 24) + 24) % 24
    : 12;

  if (normalized >= 5 && normalized <= 9) {
    return 'morning';
  }
  if (normalized >= 10 && normalized <= 16) {
    return 'day';
  }
  if (normalized >= 17 && normalized <= 20) {
    return 'evening';
  }
  return 'night';
}

/**
 * Computes milliseconds from `now` until the next dynamic icon boundary
 * (`05:00`, `10:00`, `17:00`, or `21:00` local time), clamped to at least `1000ms`.
 */
export function getNextIconTransitionDelayMs(now: Date = new Date()): number {
  const hour = now.getHours();
  let targetHour: number;
  let dayOffset = 0;

  if (hour < 5) {
    targetHour = 5;
  } else if (hour < 10) {
    targetHour = 10;
  } else if (hour < 17) {
    targetHour = 17;
  } else if (hour < 21) {
    targetHour = 21;
  } else {
    targetHour = 5;
    dayOffset = 1;
  }

  const target = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + dayOffset,
    targetHour,
    0,
    0,
    0
  );

  return Math.max(1000, target.getTime() - now.getTime());
}

interface DynamicIconNativeModule {
  setDynamicIconsEnabled?: (enabled: boolean) => Promise<unknown>;
  applyIconForCurrentTime?: () => Promise<unknown>;
}

function getNativeModule(): DynamicIconNativeModule | null {
  try {
    // Guarded lazy require so `node --test` can import this file without React Native.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native');
    return rn?.NativeModules?.DynamicIconModule ?? null;
  } catch {
    return null;
  }
}

/**
 * Synchronizes the user's dynamic-icons preference with the native Android module.
 * Returns the applied `IconVariant`, or `null` if unavailable (e.g. web/tests).
 */
export async function syncDynamicIconsNative(
  enabled: boolean
): Promise<IconVariant | null> {
  const mod = getNativeModule();
  if (!mod?.setDynamicIconsEnabled) {
    return null;
  }
  try {
    const result = await mod.setDynamicIconsEnabled(enabled);
    return isIconVariant(result) ? result : null;
  } catch {
    return null;
  }
}

/**
 * Triggers an immediate native icon check/switch for the current local time.
 * Returns the applied `IconVariant`, or `null` if unavailable.
 */
export async function applyDynamicIconNow(): Promise<IconVariant | null> {
  const mod = getNativeModule();
  if (!mod?.applyIconForCurrentTime) {
    return null;
  }
  try {
    const result = await mod.applyIconForCurrentTime();
    return isIconVariant(result) ? result : null;
  } catch {
    return null;
  }
}
