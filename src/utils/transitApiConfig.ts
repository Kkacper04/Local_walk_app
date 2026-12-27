import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  isSafeProxyUrl,
  normalizeWarsawApiKey,
  setRuntimeWarsawApiKey,
  setRuntimeZtmProxyUrl,
} from '../services/ztmTransit';

export const WARSAW_UM_API_KEY_STORAGE = '@WalkLoop_warsawUmApiKey';
export const ZTM_PROXY_URL_STORAGE = '@WalkLoop_ztmProxyUrl';

export interface SavedTransitApiConfig {
  warsawApiKey: string | null;
  proxyUrl: string | null;
}

/**
 * Loads user-supplied Warsaw UM API key and optional HTTPS ZTM proxy URL from
 * local device storage and hydrates the runtime transit service.
 */
export async function loadSavedTransitApiConfig(): Promise<SavedTransitApiConfig> {
  let warsawApiKey: string | null = null;
  let proxyUrl: string | null = null;

  try {
    const [rawKey, rawProxy] = await Promise.all([
      AsyncStorage.getItem(WARSAW_UM_API_KEY_STORAGE),
      AsyncStorage.getItem(ZTM_PROXY_URL_STORAGE),
    ]);
    const normalizedKey = normalizeWarsawApiKey(rawKey);
    if (normalizedKey) {
      warsawApiKey = normalizedKey;
    }
    if (isSafeProxyUrl(rawProxy)) {
      proxyUrl = rawProxy.trim().replace(/\/+$/, '');
    }
  } catch {
    // Ignore storage read errors; service continues with keyless feeds
  }

  setRuntimeWarsawApiKey(warsawApiKey);
  setRuntimeZtmProxyUrl(proxyUrl);
  return { warsawApiKey, proxyUrl };
}

/**
 * Persists or clears the user's own `api.um.warszawa.pl` API key locally on device.
 */
export async function saveWarsawApiKey(key: string | null): Promise<string | null> {
  const clean = normalizeWarsawApiKey(key);
  if (clean) {
    await AsyncStorage.setItem(WARSAW_UM_API_KEY_STORAGE, clean);
  } else {
    await AsyncStorage.removeItem(WARSAW_UM_API_KEY_STORAGE);
  }
  setRuntimeWarsawApiKey(clean);
  return clean;
}

/**
 * Persists or clears an optional user-hosted HTTPS ZTM proxy base URL locally on device.
 */
export async function saveZtmProxyUrl(url: string | null): Promise<string | null> {
  const clean = url && isSafeProxyUrl(url) ? url.trim().replace(/\/+$/, '') : null;
  if (clean) {
    await AsyncStorage.setItem(ZTM_PROXY_URL_STORAGE, clean);
  } else {
    await AsyncStorage.removeItem(ZTM_PROXY_URL_STORAGE);
  }
  setRuntimeZtmProxyUrl(clean);
  return clean;
}
