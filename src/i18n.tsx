/**
 * i18n.ts — Lightweight internationalization for WalkLoop app.
 * Supports Polish (pl) and English (en).
 * Language preference is persisted in AsyncStorage.
 */

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type Language = 'pl' | 'en';

const STORAGE_KEY = '@WalkLoop_language';


const translations = {
  pl: {
    activity: 'Aktywność',
    walk: 'Pieszo',
    bicycle: 'Rower',
    preferGreenLabel: 'Preferuj parki i zieleń',
    preferGreenSub: 'Trasy omijają beton i szukają przyrody',
    savedRoutes: 'Zapisane',
    clearAll: 'Wyczyść',
    hint: 'Przytrzymaj palec na mapie, aby zmienić punkt startowy',
    reject: 'Odrzuć',
    accept: 'Akceptuj',
    generating: 'Projektowanie trasy...',
    generateLoop: 'Generuj pętlę',
    language: 'Język',

    directionLabel: 'Kierunek pętli',
    random: 'Losuj',

    distance: 'Dystans',
    routeTime: 'Czas trasy',
    hours: 'h',
    minutes: 'min',

    noLocationPermission: 'Brak dostępu do lokalizacji. Użyj domyślnego punktu lub przytrzymaj mapę, aby wybrać start.',
    locationFailed: 'Nie udało się ustalić lokalizacji. Przytrzymaj mapę, aby ręcznie wybrać punkt startowy.',
    locatingGps: 'Ustalanie pozycji GPS...',
    noLocationPermissionShort: 'Brak dostępu do lokalizacji.',
    locateMeFailed: 'Nie udało się pobrać aktualnej lokalizacji.',
    routeFailed: 'Nie udało się wygenerować trasy. Spróbuj ponownie.',
    routeDistanceMismatch: (actual: string, requested: number) =>
      `Trasa (${actual} km) odbiega za bardzo od żądanego dystansu (${requested} km). Spróbuj zmienić kierunek lub dystans.`,
    noInternet: 'Brak połączenia z internetem. Twój telefon nie ma dostępu do sieci. Włącz dane mobilne (LTE/5G) lub połącz się z Wi-Fi, a następnie spróbuj ponownie.',
    serverDown: 'Serwery OpenStreetMap (routing.openstreetmap.de) są chwilowo niedostępne. Twój telefon MA internet, ale serwer tras nie odpowiada. Spróbuj ponownie za kilka minut.',
    serverTimeout: 'Serwer tras nie odpowiedział w czasie. Spróbuj ponownie za chwilę.',
    unexpectedError: 'Wystąpił nieoczekiwany błąd. Spróbuj ponownie.',
  },
  en: {
    activity: 'Activity',
    walk: 'Walk',
    bicycle: 'Bicycle',
    preferGreenLabel: 'Prefer parks & green areas',
    preferGreenSub: 'Routes avoid concrete and seek nature',
    savedRoutes: 'Saved',
    clearAll: 'Clear',
    hint: 'Long press on the map to change the start point',
    reject: 'Discard',
    accept: 'Accept',
    generating: 'Designing route...',
    generateLoop: 'Generate loop',
    language: 'Language',

    directionLabel: 'Loop direction',
    random: 'Random',

    distance: 'Distance',
    routeTime: 'Route time',
    hours: 'h',
    minutes: 'min',

    noLocationPermission: 'Location access denied. Use the default point or long-press the map to set a start.',
    locationFailed: 'Could not determine location. Long-press the map to set the start point manually.',
    locatingGps: 'Acquiring GPS position...',
    noLocationPermissionShort: 'Location access denied.',
    locateMeFailed: 'Could not get current location.',
    routeFailed: 'Could not generate a route. Please try again.',
    routeDistanceMismatch: (actual: string, requested: number) =>
      `Route (${actual} km) deviates too much from requested distance (${requested} km). Try changing direction or distance.`,
    noInternet: 'No internet connection. Your phone has no network access. Enable mobile data (LTE/5G) or connect to Wi-Fi and try again.',
    serverDown: 'OpenStreetMap servers (routing.openstreetmap.de) are temporarily unavailable. Your phone HAS internet, but the routing server is not responding. Try again in a few minutes.',
    serverTimeout: 'The routing server did not respond in time. Please try again shortly.',
    unexpectedError: 'An unexpected error occurred. Please try again.',
  },
} as const;

export type TranslationKey = keyof typeof translations.pl;
export type Translations = typeof translations.pl;


interface I18nContextValue {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: Translations;
}

const I18nContext = createContext<I18nContextValue>({
  language: 'pl',
  setLanguage: () => {},
  t: translations.pl,
});


export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<Language>('pl');

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then(stored => {
        if (stored === 'pl' || stored === 'en') {
          setLanguageState(stored);
        }
      })
      .catch(() => {});
  }, []);

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    AsyncStorage.setItem(STORAGE_KEY, lang).catch(() => {});
  }, []);

  return (
    <I18nContext.Provider value={{ language, setLanguage, t: translations[language] }}>
      {children}
    </I18nContext.Provider>
  );
}


export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
