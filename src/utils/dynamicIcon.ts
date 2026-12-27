export type IconVariant = 'morning' | 'day' | 'evening' | 'night';

export const DYNAMIC_ICONS_KEY = '@WalkLoop_dynamicIcons';

let pendingDynamicIconsEnabled: boolean | null = null;

function isIconVariant(value: unknown): value is IconVariant {
  return (
    value === 'morning' ||
    value === 'day' ||
    value === 'evening' ||
    value === 'night'
  );
}

/**
 * Returns true only when it is safe to invoke Android PackageManager
 * `setComponentEnabledSetting` on launcher `<activity-alias>` entries.
 * On Android 16+, disabling the active task's launcher alias while foregrounded
 * causes WindowManager to immediately close the app task.
 */
export function shouldApplyDynamicIconNow(
  appState: string | null | undefined
): boolean {
  return appState === 'background' || appState === 'inactive';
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

function getReactNative(): {
  NativeModules?: { DynamicIconModule?: DynamicIconNativeModule };
  AppState?: { currentState?: string | null };
} | null {
  try {
    // Guarded lazy require so `node --test` can import this file without React Native.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native');
  } catch {
    return null;
  }
}

function getNativeModule(): DynamicIconNativeModule | null {
  return getReactNative()?.NativeModules?.DynamicIconModule ?? null;
}

function getCurrentAppState(): string | null {
  const rn = getReactNative();
  return rn?.AppState?.currentState ?? null;
}

/**
 * Queues a dynamic-icon preference sync to be flushed once the app moves
 * to the background (preventing foreground task kills on Android 16+).
 */
export function queueDynamicIconsSync(enabled: boolean): void {
  pendingDynamicIconsEnabled = enabled;
}

/**
 * Synchronizes the user's dynamic-icons preference with the native Android module.
 * Automatically defers (returns `null`) if the app is currently foregrounded (`active`)
 * unless `allowForegroundSwitch` is explicitly true.
 */
export async function syncDynamicIconsNative(
  enabled: boolean,
  options?: { allowForegroundSwitch?: boolean; appStateOverride?: string | null }
): Promise<IconVariant | null> {
  const state =
    options?.appStateOverride !== undefined
      ? options.appStateOverride
      : getCurrentAppState();

  if (!options?.allowForegroundSwitch && state !== null && !shouldApplyDynamicIconNow(state)) {
    pendingDynamicIconsEnabled = enabled;
    return null;
  }

  const mod = getNativeModule();
  if (!mod?.setDynamicIconsEnabled) {
    return null;
  }
  try {
    const result = await mod.setDynamicIconsEnabled(enabled);
    pendingDynamicIconsEnabled = null;
    return isIconVariant(result) ? result : null;
  } catch {
    pendingDynamicIconsEnabled = enabled;
    return null;
  }
}

/**
 * Triggers a native icon check/switch for the current local time.
 * Automatically skips (returns `null`) if the app is currently foregrounded (`active`)
 * unless `allowForegroundSwitch` is explicitly true.
 */
export async function applyDynamicIconNow(options?: {
  allowForegroundSwitch?: boolean;
  appStateOverride?: string | null;
}): Promise<IconVariant | null> {
  const state =
    options?.appStateOverride !== undefined
      ? options.appStateOverride
      : getCurrentAppState();

  if (!options?.allowForegroundSwitch && state !== null && !shouldApplyDynamicIconNow(state)) {
    return null;
  }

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

/**
 * Flushes any queued dynamic-icon preference change or refreshes the icon
 * once the app transitions to background/inactive.
 */
export async function flushPendingDynamicIcon(
  fallbackEnabled: boolean,
  options?: { appStateOverride?: string | null }
): Promise<IconVariant | null> {
  if (pendingDynamicIconsEnabled !== null) {
    const targetEnabled = pendingDynamicIconsEnabled;
    return syncDynamicIconsNative(targetEnabled, {
      appStateOverride: options?.appStateOverride,
    });
  }
  if (fallbackEnabled) {
    return applyDynamicIconNow({
      appStateOverride: options?.appStateOverride,
    });
  }
  return null;
}
