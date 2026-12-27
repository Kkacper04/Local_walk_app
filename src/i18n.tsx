/**
 * i18n.tsx — Lightweight internationalization for LocalWalkApp.
 * Supports Polish (pl) and English (en).
 * Defaults to device locale and persists user choice in AsyncStorage.
 */

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type Language = 'pl' | 'en';

const STORAGE_KEY = '@WalkLoop_language';

export interface Translations {
  activity: string;
  walk: string;
  bicycle: string;
  savedRoutes: string;
  clearAll: string;
  hint: string;
  reject: string;
  accept: string;
  generating: string;
  generateLoop: string;
  language: string;
  options: string;
  hideOptions: string;

  directionLabel: string;
  random: string;

  distance: string;
  routeTime: string;
  hours: string;
  minutes: string;

  noLocationPermission: string;
  locationFailed: string;
  locationDisabled: string;
  locatingGps: string;
  noLocationPermissionShort: string;
  locateMeFailed: string;
  routeFailed: string;
  routeDistanceMismatch: (actual: string, requested: number) => string;
  noInternet: string;
  serverDown: string;
  serverTimeout: string;
  rateLimited: string;
  routeTimeout: string;
  unexpectedError: string;

  clearAllConfirmTitle: string;
  clearAllConfirmMessage: string;
  cancel: string;
  confirm: string;
  dismiss: string;
  savedRouteLabel: string;
  darkMap: string;
  lightMap: string;
  removeSavedRoute: string;
  toggleOptions: string;
  paramsLockedHint: string;

  searchPlace: string;
  searchPlaceholder: string;
  searchMinChars: string;
  searchNoResults: string;
  searchError: string;
  searchRateLimited: string;
  clearSearch: string;
  close: string;

  elevationGain: string;
  tryAnother: string;
  reverseLoop: string;
  elevationProfile: string;

  renameRoute: string;
  routeNamePlaceholder: string;
  saveName: string;
  shareRoute: string;
  shareRouteShort: string;
  closePreview: string;
  defaultWalkRouteName: string;
  defaultCycleRouteName: string;
  startPointLabel: string;
  gpxDataHeader: string;

  startRoute: string;
  trackingLive: string;
  trackingPaused: string;
  elapsedTime: string;
  remainingDist: string;
  paceLabel: string;
  speedLabel: string;
  offRouteWarning: string;
  pauseTracking: string;
  resumeTracking: string;
  finishTracking: string;
  finishConfirmTitle: string;
  finishConfirmMessage: string;
  activitySummaryTitle: string;
  coveredDist: string;
  followCamera: string;
  done: string;

  metroTitle: string;
  metroTabPlan: string;
  metroTabAlerts: string;
  metroStatusOk: string;
  metroStatusIssues: string;
  metroStatusOffline: string;
  metroRefresh: string;
  metroOpenWtp: string;
  metroRecentEnded: string;
  metroLine: string;
  metroDirection: string;
  metroStartStation: string;
  metroNearest: string;
  metroRideLength: string;
  metroStopsUnit: string;
  metroExitStation: string;
  metroAtTerminus: string;
  metroWalkAfter: string;
  metroModeLoop: string;
  metroModeReturn: string;
  metroPlanCta: string;
  metroPillLabel: string;

  routeStyleLabel: string;
  routeStyleStandard: string;
  routeStyleStandardSub: string;
  routeStyleGreen: string;
  routeStyleGreenSub: string;
  routeStyleRiverside: string;
  routeStyleRiversideSub: string;
  riversideFallbackNotice: string;

  turnLeft: string;
  turnRight: string;
  turnSlightLeft: string;
  turnSlightRight: string;
  turnUTurn: string;
  continueStraight: string;
  arriveDestination: string;
  ontoStreet: string;
  nextTurn: string;

  savedAndHistoryTitle: string;
  tabSaved: string;
  tabHistory: string;
  historyEmpty: string;
  historyEmptySub: string;
  totalSessions: string;
  totalDistance: string;
  totalDuration: string;
  clearHistory: string;
  clearHistoryConfirm: string;
  savedShort: string;

  dynamicIconsLabel: string;
  dynamicIconsSub: string;

  routePreviewTitle: string;
  targetDistanceLabel: string;
  mapThemeLabel: string;
  mapThemeDark: string;
  mapThemeLight: string;
  appSettingsTitle: string;

  tabNavigation: string;
  tabWalks: string;
  navYourLocation: string;
  navOriginPlaceholder: string;
  navDestPlaceholder: string;
  navPickOrigin: string;
  navPickDestination: string;
  navSwapLocations: string;
  navClearDestination: string;
  navModeTransit: string;
  navModeWalking: string;
  navModeCycling: string;
  navModeDriving: string;
  navRoutesTitle: string;
  navQuickDestinations: string;
  navEmptyTitle: string;
  navEmptySub: string;
  navPlanning: string;
  navNoRoutes: string;
  navRouteError: string;
  navFallbackNotice: string;
  navAlertsButton: string;
  navAlertsTitle: string;
  navAlertsActiveCount: (n: number) => string;
  navAlertsNone: string;
  navAlertsOffline: string;
  navAlertsOpenWtp: string;
  navAlertsRecentEnded: string;
  navStartNavigation: string;
  navDetails: string;
  navHideDetails: string;
  navCollapseRoutes: string;
  navExpandRoutes: string;
  navRoutesCount: (n: number) => string;
  navMapPinLabel: string;
  stopDeparturesBtn: string;
  stopDeparturesTitle: string;
  stopDeparturesLoading: string;
  stopDeparturesEmpty: string;
  stopDeparturesEmptyHint: string;
  stopSetAsDestination: string;
  navStepsTitle: string;
  navWalkTotal: (min: number) => string;
  navArriveBy: (clock: string) => string;
  navScheduleDisclaimer: string;
  navActiveTitle: string;
  navLegProgress: (current: number, total: number) => string;
  navPrevLeg: string;
  navNextLeg: string;
  navExitNavigation: string;
  navExitConfirmTitle: string;
  navExitConfirmMessage: string;
  navArrivedTitle: string;
  navArrivedMessage: string;
  navRecenter: string;
  navDataAttribution: string;
  navUseGpsOrigin: string;
  navAlertsLoadError: string;
  navFilterAll: string;
  navFilterMetro: string;
  navFilterTram: string;
  navFilterBus: string;
  navFilterRail: string;
  navTransfersLabel: string;
  navTransfersDirect: string;
  navTransfersMax1: string;
  navTransfersMax2: string;
  navTransfersAny: string;
  navPrefFastest: string;
  navPrefLeastWalking: string;
  navPrefAvoidDisruptions: string;
  navBadgeAvoidsDisruptions: string;
  navBadgeLeastWalking: string;
  navLeaveNow: string;
  navLeaveInMin: (min: number) => string;
  navTransferSafe: (min: number) => string;
  navTransferTight: (min: number) => string;
  navTransferRisky: (min: number) => string;
  navRadarApproaching: (vehicleLabel: string, line: string, distText: string, etaMin: number) => string;
  navAlightInStops: (stops: number, alightStop: string) => string;
  navAlightNextStop: (alightStop: string) => string;
  navDepartureLabel: string;
  navDeparturePickerTitle: string;
  navDepartureNow: string;
  navDepartureToday: string;
  navDepartureTomorrow: string;
  navDepartureApply: string;
  navLiveVehiclesToggle: string;
  navLiveVehiclesGpsOnly: string;
  navLiveVehiclesAttribution: string;
  navLiveVehiclesNextStop: string;
  navLiveVehiclesCount: (n: number) => string;
  navLiveBarLabel: string;
  navLiveApiMissingTitle: string;
  navLiveApiMissingSub: string;
  navLiveApiConfigureBtn: string;
  navLiveNoVehiclesForFilter: string;
  navLiveMetroNotice: string;
  navLiveMetroAlertsBtn: string;
  navLiveBrigade: string;
  navLiveMetroStation: string;
  navLiveMetroTransfer: string;
  navLiveMetroFrequency: (min: number) => string;
  navVehicleDetailsBtn: string;
  navVehicleDirectionLabel: string;
  navVehicleRouteLoading: string;
  navVehicleRouteUnavailable: string;
  navVehicleSwitchDirection: string;
  navVehicleNextStopTag: string;
  navVehicleTerminusTag: string;
  navVehicleStopsRemaining: (remaining: number, total: number) => string;
  navVehicleEtaNow: string;
  navVehicleEtaInMin: (min: number) => string;
  navVehicleEtaToTerminus: (min: number) => string;
  navVehicleSourceGtfs: string;
  navVehicleSourceOsm: string;
  navVehicleSourceCurated: string;
  gtfsChipMissing: string;
  gtfsChipReady: string;
  liveApiOnlineChip: string;
  liveApiOnlineWithOfflineChip: string;
  gtfsModalTitle: string;
  gtfsModalSub: string;
  gtfsStatusReady: string;
  gtfsStatusMissing: string;
  gtfsDownloadHint: string;
  gtfsUpdatedAt: string;
  gtfsStopsLabel: string;
  gtfsRoutesLabel: string;
  gtfsTripsLabel: string;
  gtfsRowsUnit: string;
  gtfsDownloadBtn: string;
  gtfsUpdateBtn: string;
  gtfsDeleteBtn: string;
  gtfsPhaseChecking: string;
  gtfsPhaseDownloading: string;
  gtfsPhaseIndexing: string;
  gtfsPhaseSwapping: string;
  gtfsPhaseReady: string;
  gtfsPhaseUpToDate: string;
  gtfsImportError: string;
  gtfsDeleteError: string;
  gtfsConfirmDownloadTitle: string;
  gtfsConfirmDownloadMessage: string;
  gtfsConfirmDeleteTitle: string;
  gtfsConfirmDeleteMessage: string;
  gtfsSourceAttribution: string;
  liveApiSectionTitle: string;
  liveApiSectionSub: string;
  liveApiKeyPlaceholder: string;
  liveApiProxyPlaceholder: string;
  liveApiStatusCustom: string;
  liveApiStatusDefault: string;
  liveApiTestBtn: string;
  liveApiSaveBtn: string;
  liveApiClearBtn: string;
  liveApiTestOk: (count: number) => string;
  liveApiTestInvalidFormat: string;
  liveApiTestInvalidKey: string;
  liveApiTestNetworkErr: string;
  liveApiSavedMsg: string;
  liveApiClearedMsg: string;
  liveApiInvalidProxyMsg: string;
  liveApiGetKeyLink: string;
}

const translations: Record<Language, Translations> = {
  pl: {
    activity: 'Aktywność',
    walk: 'Pieszo',
    bicycle: 'Rower',
    savedRoutes: 'Zapisane trasy',
    clearAll: 'Wyczyść',
    hint: 'Przytrzymaj mapę, aby przesunąć punkt startowy',
    reject: 'Odrzuć',
    accept: 'Zapisz trasę',
    generating: 'Wyznaczanie trasy...',
    generateLoop: 'Wyznacz pętlę',
    language: 'Język',
    options: 'Opcje',
    hideOptions: 'Ukryj',

    directionLabel: 'Kierunek pętli',
    random: 'Losowo',

    distance: 'Dystans',
    routeTime: 'Czas trasy',
    hours: 'h',
    minutes: 'min',

    noLocationPermission: 'Brak dostępu do lokalizacji. Użyj domyślnego punktu lub przytrzymaj mapę, aby wybrać start.',
    locationFailed: 'Nie udało się ustalić lokalizacji. Przytrzymaj mapę, aby ręcznie wybrać punkt startowy.',
    locationDisabled: 'Usługi lokalizacji (GPS) są wyłączone. Włącz GPS w ustawieniach urządzenia lub przytrzymaj mapę, aby wybrać start.',
    locatingGps: 'Ustalanie pozycji GPS...',
    noLocationPermissionShort: 'Brak dostępu do lokalizacji.',
    locateMeFailed: 'Nie udało się pobrać aktualnej lokalizacji.',
    routeFailed: 'Nie udało się wygenerować trasy. Spróbuj ponownie.',
    routeDistanceMismatch: (actual: string, requested: number) =>
      `Trasa (${actual} km) odbiega za bardzo od żądanego dystansu (${requested} km). Spróbuj zmienić kierunek lub dystans.`,
    noInternet: 'Brak połączenia z internetem. Włącz dane mobilne lub Wi-Fi i spróbuj ponownie.',
    serverDown: 'Serwery OpenStreetMap (routing.openstreetmap.de) są chwilowo niedostępne. Spróbuj ponownie za kilka minut.',
    serverTimeout: 'Serwer tras nie odpowiedział w czasie. Spróbuj ponownie za chwilę.',
    rateLimited: 'Zbyt wiele zapytań do serwera tras. Odczekaj chwilę i spróbuj ponownie.',
    routeTimeout: 'Przekroczono czas oczekiwania na wyznaczenie trasy. Spróbuj ponownie lub zmniejsz dystans.',
    unexpectedError: 'Wystąpił nieoczekiwany błąd. Spróbuj ponownie.',

    clearAllConfirmTitle: 'Wyczyścić zapisane trasy?',
    clearAllConfirmMessage: 'Wszystkie zapisane trasy zostaną trwale usunięte.',
    cancel: 'Anuluj',
    confirm: 'Wyczyść',
    dismiss: 'Zamknij',
    savedRouteLabel: 'Zapisana trasa',
    darkMap: 'Ciemna mapa',
    lightMap: 'Jasna mapa',
    removeSavedRoute: 'Usuń zapisaną trasę',
    toggleOptions: 'Opcje trasy',
    paramsLockedHint: 'Zapisz lub odrzuć obecną trasę, aby zmienić parametry',

    searchPlace: 'Szukaj miejsca',
    searchPlaceholder: 'Szukaj parku, ulicy lub miasta...',
    searchMinChars: 'Wpisz co najmniej 3 znaki',
    searchNoResults: 'Nie znaleziono pasujących miejsc',
    searchError: 'Nie udało się wyszukać miejsca. Spróbuj ponownie.',
    searchRateLimited: 'Zbyt wiele zapytań wyszukiwania. Odczekaj chwilę.',
    clearSearch: 'Wyczyść wyszukiwanie',
    close: 'Zamknij',

    elevationGain: 'Przewyższenie',
    tryAnother: 'Inna trasa',
    reverseLoop: 'Odwróć',
    elevationProfile: 'Profil wysokości',

    renameRoute: 'Zmień nazwę',
    routeNamePlaceholder: 'Nazwa trasy, np. Poranny spacer',
    saveName: 'Zapisz',
    shareRoute: 'Udostępnij GPX',
    shareRouteShort: 'Udostępnij',
    closePreview: 'Zamknij podgląd',
    defaultWalkRouteName: 'Pętla piesza',
    defaultCycleRouteName: 'Pętla rowerowa',
    startPointLabel: 'Punkt startu',
    gpxDataHeader: 'Dane GPX 1.1',

    startRoute: 'Rozpocznij',
    trackingLive: 'Aktywna trasa',
    trackingPaused: 'Wstrzymano',
    elapsedTime: 'Czas',
    remainingDist: 'Pozostało',
    paceLabel: 'Tempo',
    speedLabel: 'Prędkość',
    offRouteWarning: 'Zboczyłeś z trasy — wróć na szlak',
    pauseTracking: 'Pauza',
    resumeTracking: 'Wznów',
    finishTracking: 'Zakończ',
    finishConfirmTitle: 'Zakończyć aktywność?',
    finishConfirmMessage: 'Zakończyć śledzenie bieżącej trasy?',
    activitySummaryTitle: 'Trasa zakończona',
    coveredDist: 'Przebyto',
    followCamera: 'Śledź pozycję',
    done: 'Gotowe',

    metroTitle: 'Metro + Spacer',
    metroTabPlan: 'Zaplanuj trasę',
    metroTabAlerts: 'Status M1 / M2',
    metroStatusOk: 'Brak utrudnień',
    metroStatusIssues: 'Utrudnienia',
    metroStatusOffline: 'Brak połączenia z WTP',
    metroRefresh: 'Odśwież',
    metroOpenWtp: 'Otwórz komunikat WTP',
    metroRecentEnded: 'Ostatnio zakończone',
    metroLine: 'Linia metra',
    metroDirection: 'Kierunek jazdy',
    metroStartStation: 'Stacja startowa',
    metroNearest: 'Najbliższa',
    metroRideLength: 'Przejazd metrem',
    metroStopsUnit: 'stacji',
    metroExitStation: 'Wysiadasz na',
    metroAtTerminus: 'Stacja końcowa w tym kierunku — zmień kierunek lub stację.',
    metroWalkAfter: 'Spacer po wyjściu z metra',
    metroModeLoop: 'Pętla od stacji',
    metroModeReturn: 'Powrót pieszo',
    metroPlanCta: 'Zaplanuj Metro + Spacer',
    metroPillLabel: 'Metro M1 i M2 — status i planer',

    routeStyleLabel: 'Styl trasy',
    routeStyleStandard: 'Standard',
    routeStyleStandardSub: 'Zrównoważona pętla po ulicach i ścieżkach',
    routeStyleGreen: 'Zieleń',
    routeStyleGreenSub: 'Parki, lasy i tereny zielone',
    routeStyleRiverside: 'Nad rzeką',
    routeStyleRiversideSub: 'Bulwary, ścieżki nad wodą i sąsiednie parki',
    riversideFallbackNotice: 'Brak rozwiniętych ścieżek nad wodą w pobliżu — użyto trasy zielonej',

    turnLeft: 'Skręć w lewo',
    turnRight: 'Skręć w prawo',
    turnSlightLeft: 'Lekko w lewo',
    turnSlightRight: 'Lekko w prawo',
    turnUTurn: 'Zawróć',
    continueStraight: 'Idź prosto',
    arriveDestination: 'Cel trasy',
    ontoStreet: 'w',
    nextTurn: 'Następny manewr',

    savedAndHistoryTitle: 'Trasy i historia',
    tabSaved: 'Zapisane',
    tabHistory: 'Historia',
    historyEmpty: 'Brak ukończonych aktywności',
    historyEmptySub: 'Ukończ spacer lub przejazd w trybie na żywo, aby zapisać statystyki.',
    totalSessions: 'Sesje',
    totalDistance: 'Łącznie',
    totalDuration: 'Czas łączny',
    clearHistory: 'Wyczyść historię',
    clearHistoryConfirm: 'Wszystkie zapisane sesje historii zostaną trwale usunięte.',
    savedShort: 'Zapisane',

    dynamicIconsLabel: 'Dynamiczne ikony',
    dynamicIconsSub: 'Rano (5–10) · Dzień (10–17) · Wieczór (17–21) · Noc (21–5)',

    routePreviewTitle: 'Trasa',
    targetDistanceLabel: 'Cel',
    mapThemeLabel: 'Motyw mapy',
    mapThemeDark: 'Ciemna',
    mapThemeLight: 'Jasna',
    appSettingsTitle: 'Ustawienia',

    tabNavigation: 'Nawigacja',
    tabWalks: 'Spacery',
    navYourLocation: 'Twoja lokalizacja',
    navOriginPlaceholder: 'Punkt startowy...',
    navDestPlaceholder: 'Dokąd jedziesz?',
    navPickOrigin: 'Wybierz punkt startowy',
    navPickDestination: 'Wybierz cel podróży',
    navSwapLocations: 'Zamień start i cel',
    navClearDestination: 'Wyczyść cel',
    navModeTransit: 'Komunikacja',
    navModeWalking: 'Pieszo',
    navModeCycling: 'Rower',
    navModeDriving: 'Auto',
    navRoutesTitle: 'Proponowane trasy',
    navQuickDestinations: 'Szybkie cele w Warszawie',
    navEmptyTitle: 'Zaplanuj trasę po Warszawie',
    navEmptySub: 'Wyszukaj cel lub wybierz miejsce poniżej, aby zobaczyć opcje komunikacji miejskiej, piesze, rowerowe lub samochodowe.',
    navPlanning: 'Szukanie najlepszych tras...',
    navNoRoutes: 'Nie znaleziono trasy dla wybranego środka transportu.',
    navRouteError: 'Nie udało się wyznaczyć trasy. Sprawdź połączenie i spróbuj ponownie.',
    navFallbackNotice: 'Trasa przybliżona — serwer tras był chwilowo niedostępny',
    navAlertsButton: 'Utrudnienia WTP',
    navAlertsTitle: 'Komunikaty WTP Warszawa',
    navAlertsActiveCount: (n: number) => {
      if (n === 1) return '1 utrudnienie';
      const mod10 = n % 10;
      const mod100 = n % 100;
      if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
        return `${n} utrudnienia`;
      }
      return `${n} utrudnień`;
    },
    navAlertsNone: 'Brak aktywnych utrudnień w komunikacji miejskiej.',
    navAlertsOffline: 'Nie udało się pobrać aktualnych komunikatów WTP.',
    navAlertsOpenWtp: 'Otwórz komunikat WTP',
    navAlertsRecentEnded: 'Ostatnio zakończone',
    navStartNavigation: 'Rozpocznij',
    navDetails: 'Szczegóły',
    navHideDetails: 'Ukryj kroki',
    navCollapseRoutes: 'Ukryj trasy',
    navExpandRoutes: 'Pokaż trasy',
    navRoutesCount: (n: number) => {
      if (n === 1) return '1 trasa';
      const mod10 = n % 10;
      const mod100 = n % 100;
      if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
        return `${n} trasy`;
      }
      return `${n} tras`;
    },
    navMapPinLabel: 'Punkt na mapie',
    stopDeparturesBtn: 'Odjazdy',
    stopDeparturesTitle: 'Najbliższe odjazdy',
    stopDeparturesLoading: 'Pobieranie odjazdów…',
    stopDeparturesEmpty: 'Brak najbliższych odjazdów dla tego przystanku.',
    stopDeparturesEmptyHint: 'Pobierz rozkład offline GTFS lub włącz GPS na żywo, aby zobaczyć odjazdy.',
    stopSetAsDestination: 'Ustaw jako cel',
    navStepsTitle: 'Plan krok po kroku',
    navWalkTotal: (min: number) => `${min} min pieszo`,
    navArriveBy: (clock: string) => `Przyjazd ${clock}`,
    navScheduleDisclaimer: 'Brak rozkładu na żywo — pobierz rozkład offline GTFS, aby zobaczyć godziny odjazdów i opóźnienia.',
    navActiveTitle: 'Nawigacja',
    navLegProgress: (current: number, total: number) => `Etap ${current} / ${total}`,
    navPrevLeg: 'Poprzedni',
    navNextLeg: 'Następny',
    navExitNavigation: 'Zakończ',
    navExitConfirmTitle: 'Zakończyć nawigację?',
    navExitConfirmMessage: 'Czy chcesz zakończyć aktywną nawigację do celu?',
    navArrivedTitle: 'Dotarłeś do celu',
    navArrivedMessage: 'Nawigacja została zakończona.',
    navRecenter: 'Wycentruj mapę',
    navDataAttribution: 'Dane: WTP / ZTM Warszawa · OpenStreetMap · OSRM',
    navUseGpsOrigin: 'Użyj GPS',
    navAlertsLoadError: 'Nie udało się załadować alertów WTP.',
    navFilterAll: 'Wszystkie',
    navFilterMetro: 'Metro',
    navFilterTram: 'Tramwaj',
    navFilterBus: 'Autobus',
    navFilterRail: 'SKM / WKD',
    navTransfersLabel: 'Przesiadki',
    navTransfersDirect: 'Bez',
    navTransfersMax1: 'Maks. 1',
    navTransfersMax2: 'Maks. 2',
    navTransfersAny: 'Dowolnie',
    navPrefFastest: 'Najszybciej',
    navPrefLeastWalking: 'Mniej pieszo',
    navPrefAvoidDisruptions: 'Bez utrudnień',
    navBadgeAvoidsDisruptions: 'Omija utrudnienia',
    navBadgeLeastWalking: 'Najmniej chodzenia',
    navLeaveNow: 'Wyjdź teraz!',
    navLeaveInMin: (min: number) => `Wyjdź za ${min} min`,
    navTransferSafe: (min: number) => `Pewna przesiadka · ${min} min`,
    navTransferTight: (min: number) => `Ciasna przesiadka · ${min} min`,
    navTransferRisky: (min: number) => `Ryzykowna przesiadka · ${min} min`,
    navRadarApproaching: (vehicleLabel: string, line: string, distText: string, etaMin: number) =>
      `Twój ${vehicleLabel} ${line} · ${distText} · ${etaMin <= 0 ? '< 1 min' : `~${etaMin} min`}`,
    navAlightInStops: (stops: number, alightStop: string) => {
      const n = Math.max(1, Math.round(stops));
      const mod10 = n % 10;
      const mod100 = n % 100;
      const unit =
        n === 1
          ? 'przystanek'
          : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
            ? 'przystanki'
            : 'przystanków';
      return `Wysiądź za ${n} ${unit} · ${alightStop}`;
    },
    navAlightNextStop: (alightStop: string) => `Następny przystanek — wysiadaj! (${alightStop})`,
    navDepartureLabel: 'Odjazd',
    navDeparturePickerTitle: 'Godzina odjazdu',
    navDepartureNow: 'Teraz',
    navDepartureToday: 'Dziś',
    navDepartureTomorrow: 'Jutro',
    navDepartureApply: 'Ustaw godzinę',
    navLiveVehiclesToggle: 'Pojazdy na żywo (GPS)',
    navLiveVehiclesGpsOnly: 'GPS na żywo',
    navLiveVehiclesAttribution: 'GPS: Miasto Stołeczne Warszawa (dane.um.warszawa.pl)',
    navLiveVehiclesNextStop: 'Następny przystanek',
    navLiveVehiclesCount: (n: number) => `${n} na żywo`,
    navLiveBarLabel: 'Na żywo',
    navLiveApiMissingTitle: 'GPS na żywo (UM Warszawa)',
    navLiveApiMissingSub: 'Dodaj darmowy klucz API UM Warszawa, aby pobierać pojazdy bezpośrednio.',
    navLiveApiConfigureBtn: 'Dodaj klucz',
    navLiveNoVehiclesForFilter: 'Brak aktywnych pojazdów w pobliżu',
    navLiveMetroNotice: 'Metro M1 i M2 · API UM nie udostępnia GPS pociągów',
    navLiveMetroAlertsBtn: 'Status metra',
    navLiveBrigade: 'Brygada',
    navLiveMetroStation: 'Stacja metra',
    navLiveMetroTransfer: 'Przesiadka M1 · M2',
    navLiveMetroFrequency: (min: number) => `co ~${min} min · brak GPS w tunelu`,
    navVehicleDetailsBtn: 'Szczegóły',
    navVehicleDirectionLabel: 'Kierunek',
    navVehicleRouteLoading: 'Pobieranie trasy i przystanków…',
    navVehicleRouteUnavailable: 'Brak zapisanej sekwencji przystanków dla tej linii.',
    navVehicleSwitchDirection: 'Odwróć',
    navVehicleNextStopTag: 'Następny',
    navVehicleTerminusTag: 'Pętla',
    navVehicleStopsRemaining: (remaining: number, total: number) =>
      `Pozostało ${remaining} z ${total} przystanków`,
    navVehicleEtaNow: '< 1 min',
    navVehicleEtaInMin: (min: number) => `za ${min} min`,
    navVehicleEtaToTerminus: (min: number) => `~${min} min do pętli`,
    navVehicleSourceGtfs: 'Trasa: lokalny rozkład GTFS · WTP Warszawa',
    navVehicleSourceOsm: 'Trasa: OpenStreetMap · WTP Warszawa',
    navVehicleSourceCurated: 'Trasa: sieć tramwajowa Warszawy · WTP',
    gtfsChipMissing: 'Rozkład offline · ~50 MB',
    gtfsChipReady: 'Rozkład offline',
    liveApiOnlineChip: 'Tryb Online (API)',
    liveApiOnlineWithOfflineChip: 'Online API · Rozkład offline',
    gtfsModalTitle: 'Dane na żywo i rozkład',
    gtfsModalSub: 'Pobierz oficjalny rozkład ZTM Warszawa na telefon, aby wyznaczać trasy z godzinami odjazdów i opóźnieniami z GPS bez serwera proxy.',
    gtfsStatusReady: 'Baza gotowa',
    gtfsStatusMissing: 'Brak lokalnego rozkładu',
    gtfsDownloadHint: 'Paczka zajmuje ok. 50 MB. Najlepiej pobrać ją przez Wi-Fi.',
    gtfsUpdatedAt: 'Zaktualizowano',
    gtfsStopsLabel: 'Przystanki',
    gtfsRoutesLabel: 'Linie',
    gtfsTripsLabel: 'Kursy',
    gtfsRowsUnit: 'wierszy',
    gtfsDownloadBtn: 'Pobierz rozkład (~50 MB)',
    gtfsUpdateBtn: 'Sprawdź aktualizację',
    gtfsDeleteBtn: 'Usuń bazę',
    gtfsPhaseChecking: 'Sprawdzanie...',
    gtfsPhaseDownloading: 'Pobieranie...',
    gtfsPhaseIndexing: 'Indeksowanie...',
    gtfsPhaseSwapping: 'Zapisywanie bazy...',
    gtfsPhaseReady: 'Gotowe',
    gtfsPhaseUpToDate: 'Rozkład jest aktualny',
    gtfsImportError: 'Nie udało się pobrać rozkładu GTFS.',
    gtfsDeleteError: 'Nie udało się usunąć lokalnej bazy.',
    gtfsConfirmDownloadTitle: 'Pobrać rozkład Warszawy?',
    gtfsConfirmDownloadMessage: 'Oficjalny plik GTFS ZTM ma ok. 50 MB. Po pobraniu aplikacja zaindeksuje dzisiejsze i jutrzejsze kursy w bazie SQLite na urządzeniu.',
    gtfsConfirmDeleteTitle: 'Usunąć bazę GTFS?',
    gtfsConfirmDeleteMessage: 'Lokalny rozkład i dopasowania opóźnień GPS zostaną usunięte z urządzenia.',
    gtfsSourceAttribution: 'Źródło: ZTM Warszawa (gtfs.ztm.waw.pl) · dane.um.warszawa.pl',
    liveApiSectionTitle: 'Własny klucz API (na żywo)',
    liveApiSectionSub:
      'Opcjonalnie wklej własny klucz z dane.um.warszawa.pl (UUID, token JWT lub pełny link ?key=...), aby pobierać pozycje autobusów i tramwajów bezpośrednio z serwerów UM Warszawa (zapisywany wyłącznie lokalnie na telefonie).',
    liveApiKeyPlaceholder: 'Wklej klucz API z dane.um.warszawa.pl…',
    liveApiProxyPlaceholder: 'Opcjonalny adres HTTPS proxy (np. https://...)',
    liveApiStatusCustom: 'Tryb Online aktywny (dane.um.warszawa.pl)',
    liveApiStatusDefault: 'Domyślny kanał bez klucza (mkuran.pl)',
    liveApiTestBtn: 'Testuj',
    liveApiSaveBtn: 'Zapisz',
    liveApiClearBtn: 'Usuń klucz',
    liveApiTestOk: (count: number) => `Klucz działa — aktywnych autobusów: ${count}`,
    liveApiTestInvalidFormat: 'Nieprawidłowy format klucza (min. 8 znaków, bez spacji).',
    liveApiTestInvalidKey: 'Serwer UM Warszawa odrzucił ten klucz API.',
    liveApiTestNetworkErr: 'Nie udało się połączyć z serwerem UM Warszawa.',
    liveApiSavedMsg: 'Zapisano ustawienia API na urządzeniu.',
    liveApiClearedMsg: 'Usunięto własny klucz — przywrócono domyślny kanał.',
    liveApiInvalidProxyMsg: 'Adres proxy musi zaczynać się od https:// bez parametrów.',
    liveApiGetKeyLink: 'Pobierz darmowy klucz na dane.um.warszawa.pl',
  },
  en: {
    activity: 'Activity',
    walk: 'Walk',
    bicycle: 'Cycle',
    savedRoutes: 'Saved routes',
    clearAll: 'Clear all',
    hint: 'Long-press the map to move the start point',
    reject: 'Discard',
    accept: 'Save route',
    generating: 'Finding route...',
    generateLoop: 'Generate loop',
    language: 'Language',
    options: 'Options',
    hideOptions: 'Hide',

    directionLabel: 'Loop direction',
    random: 'Random',

    distance: 'Distance',
    routeTime: 'Est. time',
    hours: 'h',
    minutes: 'min',

    noLocationPermission: 'Location access denied. Use the default point or long-press the map to set a start.',
    locationFailed: 'Could not determine location. Long-press the map to set the start point manually.',
    locationDisabled: 'Location services (GPS) are disabled. Enable GPS in device settings or long-press the map to set a start.',
    locatingGps: 'Acquiring GPS position...',
    noLocationPermissionShort: 'Location access denied.',
    locateMeFailed: 'Could not get current location.',
    routeFailed: 'Could not generate a route. Please try again.',
    routeDistanceMismatch: (actual: string, requested: number) =>
      `Route (${actual} km) deviates too much from requested distance (${requested} km). Try changing direction or distance.`,
    noInternet: 'No internet connection. Enable mobile data or Wi-Fi and try again.',
    serverDown: 'OpenStreetMap servers (routing.openstreetmap.de) are temporarily unavailable. Try again in a few minutes.',
    serverTimeout: 'The routing server did not respond in time. Please try again shortly.',
    rateLimited: 'Too many requests to the routing server. Please wait a moment and try again.',
    routeTimeout: 'Route calculation timed out. Please try again or choose a shorter distance.',
    unexpectedError: 'An unexpected error occurred. Please try again.',

    clearAllConfirmTitle: 'Clear saved routes?',
    clearAllConfirmMessage: 'All saved routes will be permanently deleted.',
    cancel: 'Cancel',
    confirm: 'Clear',
    dismiss: 'Dismiss',
    savedRouteLabel: 'Saved route',
    darkMap: 'Dark map',
    lightMap: 'Light map',
    removeSavedRoute: 'Remove saved route',
    toggleOptions: 'Route options',
    paramsLockedHint: 'Save or discard the current route to edit parameters',

    searchPlace: 'Search place',
    searchPlaceholder: 'Search park, street or city...',
    searchMinChars: 'Type at least 3 characters',
    searchNoResults: 'No matching places found',
    searchError: 'Could not search places. Please try again.',
    searchRateLimited: 'Too many search requests. Please wait a moment.',
    clearSearch: 'Clear search',
    close: 'Close',

    elevationGain: 'Elev. gain',
    tryAnother: 'Try another',
    reverseLoop: 'Reverse',
    elevationProfile: 'Elevation profile',

    renameRoute: 'Rename route',
    routeNamePlaceholder: 'Route name, e.g. Morning walk',
    saveName: 'Save',
    shareRoute: 'Share GPX',
    shareRouteShort: 'Share',
    closePreview: 'Close preview',
    defaultWalkRouteName: 'Walking loop',
    defaultCycleRouteName: 'Cycling loop',
    startPointLabel: 'Start point',
    gpxDataHeader: 'GPX 1.1 data',

    startRoute: 'Start',
    trackingLive: 'Live',
    trackingPaused: 'Paused',
    elapsedTime: 'Elapsed',
    remainingDist: 'Remaining',
    paceLabel: 'Pace',
    speedLabel: 'Speed',
    offRouteWarning: 'Off route — return to the trail',
    pauseTracking: 'Pause',
    resumeTracking: 'Resume',
    finishTracking: 'Finish',
    finishConfirmTitle: 'Finish activity?',
    finishConfirmMessage: 'Stop tracking your current route?',
    activitySummaryTitle: 'Activity finished',
    coveredDist: 'Covered',
    followCamera: 'Follow location',
    done: 'Done',

    metroTitle: 'Metro + Walk',
    metroTabPlan: 'Plan trip',
    metroTabAlerts: 'M1 / M2 status',
    metroStatusOk: 'No disruptions',
    metroStatusIssues: 'Disruptions',
    metroStatusOffline: 'WTP status unavailable',
    metroRefresh: 'Refresh',
    metroOpenWtp: 'Open WTP notice',
    metroRecentEnded: 'Recently ended',
    metroLine: 'Metro line',
    metroDirection: 'Direction',
    metroStartStation: 'Start station',
    metroNearest: 'Nearest',
    metroRideLength: 'Metro ride',
    metroStopsUnit: 'stops',
    metroExitStation: 'Get off at',
    metroAtTerminus: 'Terminus in this direction — change direction or station.',
    metroWalkAfter: 'Walk after metro',
    metroModeLoop: 'Loop at exit',
    metroModeReturn: 'Walk back',
    metroPlanCta: 'Plan Metro + Walk',
    metroPillLabel: 'Metro M1 & M2 — status and planner',

    routeStyleLabel: 'Route style',
    routeStyleStandard: 'Standard',
    routeStyleStandardSub: 'Balanced loop along streets and paths',
    routeStyleGreen: 'Green',
    routeStyleGreenSub: 'Parks, woods and green trails',
    routeStyleRiverside: 'Riverside',
    routeStyleRiversideSub: 'Promenades, waterfront paths and nearby parks',
    riversideFallbackNotice: 'No developed waterfront paths nearby — used green route instead',

    turnLeft: 'Turn left',
    turnRight: 'Turn right',
    turnSlightLeft: 'Slight left',
    turnSlightRight: 'Slight right',
    turnUTurn: 'Make a U-turn',
    continueStraight: 'Continue straight',
    arriveDestination: 'Arrive at finish',
    ontoStreet: 'onto',
    nextTurn: 'Next turn',

    savedAndHistoryTitle: 'Routes & History',
    tabSaved: 'Saved',
    tabHistory: 'History',
    historyEmpty: 'No completed activities yet',
    historyEmptySub: 'Finish a tracked walk or ride to record your stats.',
    totalSessions: 'Sessions',
    totalDistance: 'Total dist.',
    totalDuration: 'Total time',
    clearHistory: 'Clear history',
    clearHistoryConfirm: 'All recorded activity history entries will be permanently deleted.',
    savedShort: 'Saved',

    dynamicIconsLabel: 'Dynamic icons',
    dynamicIconsSub: 'Morning (5–10) · Day (10–17) · Evening (17–21) · Night (21–5)',

    routePreviewTitle: 'Route',
    targetDistanceLabel: 'Target',
    mapThemeLabel: 'Map theme',
    mapThemeDark: 'Dark',
    mapThemeLight: 'Light',
    appSettingsTitle: 'Settings',

    tabNavigation: 'Navigation',
    tabWalks: 'Walks',
    navYourLocation: 'Your location',
    navOriginPlaceholder: 'Starting point...',
    navDestPlaceholder: 'Where to?',
    navPickOrigin: 'Choose starting point',
    navPickDestination: 'Choose destination',
    navSwapLocations: 'Swap origin and destination',
    navClearDestination: 'Clear destination',
    navModeTransit: 'Transit',
    navModeWalking: 'Walk',
    navModeCycling: 'Bike',
    navModeDriving: 'Drive',
    navRoutesTitle: 'Suggested routes',
    navQuickDestinations: 'Quick Warsaw destinations',
    navEmptyTitle: 'Plan a trip across Warsaw',
    navEmptySub: 'Search for a destination or tap a landmark below for transit, walking, cycling, or driving options.',
    navPlanning: 'Finding best routes...',
    navNoRoutes: 'No routes found for the selected travel mode.',
    navRouteError: 'Could not calculate routes. Check your connection and try again.',
    navFallbackNotice: 'Estimated route geometry — routing server temporarily unavailable',
    navAlertsButton: 'WTP alerts',
    navAlertsTitle: 'Warsaw WTP Service Alerts',
    navAlertsActiveCount: (n: number) => (n === 1 ? '1 active alert' : `${n} active alerts`),
    navAlertsNone: 'No active public transit disruptions reported.',
    navAlertsOffline: 'Could not fetch live WTP service alerts.',
    navAlertsOpenWtp: 'Open WTP notice',
    navAlertsRecentEnded: 'Recently ended',
    navStartNavigation: 'Start',
    navDetails: 'Details',
    navHideDetails: 'Hide steps',
    navCollapseRoutes: 'Hide routes',
    navExpandRoutes: 'Show routes',
    navRoutesCount: (n: number) => (n === 1 ? '1 route' : `${n} routes`),
    navMapPinLabel: 'Dropped pin',
    stopDeparturesBtn: 'Departures',
    stopDeparturesTitle: 'Upcoming departures',
    stopDeparturesLoading: 'Loading departures…',
    stopDeparturesEmpty: 'No upcoming departures for this stop.',
    stopDeparturesEmptyHint: 'Download the offline GTFS timetable or enable live GPS to see departures.',
    stopSetAsDestination: 'Set as destination',
    navStepsTitle: 'Step-by-step plan',
    navWalkTotal: (min: number) => `${min} min walk`,
    navArriveBy: (clock: string) => `Arrive ${clock}`,
    navScheduleDisclaimer: 'No live timetable — download the offline GTFS timetable for departure times and live GPS delays.',
    navActiveTitle: 'Navigation',
    navLegProgress: (current: number, total: number) => `Leg ${current} / ${total}`,
    navPrevLeg: 'Previous',
    navNextLeg: 'Next',
    navExitNavigation: 'Exit',
    navExitConfirmTitle: 'End navigation?',
    navExitConfirmMessage: 'Stop active navigation to your destination?',
    navArrivedTitle: 'You have arrived',
    navArrivedMessage: 'Navigation finished.',
    navRecenter: 'Recenter map',
    navDataAttribution: 'Data: WTP / ZTM Warszawa · OpenStreetMap · OSRM',
    navUseGpsOrigin: 'Use GPS',
    navAlertsLoadError: 'Failed to load WTP alerts.',
    navFilterAll: 'All',
    navFilterMetro: 'Metro',
    navFilterTram: 'Tram',
    navFilterBus: 'Bus',
    navFilterRail: 'SKM / WKD',
    navTransfersLabel: 'Transfers',
    navTransfersDirect: 'Direct',
    navTransfersMax1: 'Max 1',
    navTransfersMax2: 'Max 2',
    navTransfersAny: 'Any',
    navPrefFastest: 'Fastest',
    navPrefLeastWalking: 'Less walk',
    navPrefAvoidDisruptions: 'Avoid delays',
    navBadgeAvoidsDisruptions: 'Avoids disruptions',
    navBadgeLeastWalking: 'Least walking',
    navLeaveNow: 'Leave now!',
    navLeaveInMin: (min: number) => `Leave in ${min} min`,
    navTransferSafe: (min: number) => `Safe transfer · ${min} min`,
    navTransferTight: (min: number) => `Tight transfer · ${min} min`,
    navTransferRisky: (min: number) => `Risky transfer · ${min} min`,
    navRadarApproaching: (vehicleLabel: string, line: string, distText: string, etaMin: number) =>
      `Your ${vehicleLabel} ${line} · ${distText} · ${etaMin <= 0 ? '< 1 min' : `~${etaMin} min`}`,
    navAlightInStops: (stops: number, alightStop: string) => {
      const n = Math.max(1, Math.round(stops));
      return `Get off in ${n === 1 ? '1 stop' : `${n} stops`} · ${alightStop}`;
    },
    navAlightNextStop: (alightStop: string) => `Next stop — get off! (${alightStop})`,
    navDepartureLabel: 'Depart',
    navDeparturePickerTitle: 'Departure time',
    navDepartureNow: 'Now',
    navDepartureToday: 'Today',
    navDepartureTomorrow: 'Tomorrow',
    navDepartureApply: 'Set time',
    navLiveVehiclesToggle: 'Live vehicles (GPS)',
    navLiveVehiclesGpsOnly: 'Live GPS',
    navLiveVehiclesAttribution: 'GPS: City of Warsaw (dane.um.warszawa.pl)',
    navLiveVehiclesNextStop: 'Next stop',
    navLiveVehiclesCount: (n: number) => `${n} live`,
    navLiveBarLabel: 'Live',
    navLiveApiMissingTitle: 'Live GPS (Warsaw UM API)',
    navLiveApiMissingSub: 'Add a free Warsaw UM API key for direct real-time vehicle GPS.',
    navLiveApiConfigureBtn: 'Add key',
    navLiveNoVehiclesForFilter: 'No live vehicles nearby',
    navLiveMetroNotice: 'Metro M1 & M2 · UM API does not broadcast train GPS',
    navLiveMetroAlertsBtn: 'Metro status',
    navLiveBrigade: 'Brigade',
    navLiveMetroStation: 'Metro station',
    navLiveMetroTransfer: 'Transfer M1 · M2',
    navLiveMetroFrequency: (min: number) => `every ~${min} min · no tunnel GPS`,
    navVehicleDetailsBtn: 'Details',
    navVehicleDirectionLabel: 'Direction',
    navVehicleRouteLoading: 'Loading route & stops…',
    navVehicleRouteUnavailable: 'No stop sequence available for this line.',
    navVehicleSwitchDirection: 'Reverse',
    navVehicleNextStopTag: 'Next',
    navVehicleTerminusTag: 'Terminus',
    navVehicleStopsRemaining: (remaining: number, total: number) =>
      `${remaining} of ${total} stops remaining`,
    navVehicleEtaNow: '< 1 min',
    navVehicleEtaInMin: (min: number) => `in ${min} min`,
    navVehicleEtaToTerminus: (min: number) => `~${min} min to terminus`,
    navVehicleSourceGtfs: 'Route: Offline GTFS · WTP Warsaw',
    navVehicleSourceOsm: 'Route: OpenStreetMap · WTP Warsaw',
    navVehicleSourceCurated: 'Route: Warsaw tram network · WTP',
    gtfsChipMissing: 'Offline timetable · ~50 MB',
    gtfsChipReady: 'Offline timetable',
    liveApiOnlineChip: 'Online API mode',
    liveApiOnlineWithOfflineChip: 'Online API · Offline DB',
    gtfsModalTitle: 'Live API & Timetable',
    gtfsModalSub: 'Download the official ZTM Warsaw timetable onto your device for departure times and live GPS delays without a proxy server.',
    gtfsStatusReady: 'Database ready',
    gtfsStatusMissing: 'No local timetable',
    gtfsDownloadHint: 'Archive is about 50 MB. Wi-Fi is recommended.',
    gtfsUpdatedAt: 'Updated',
    gtfsStopsLabel: 'Stops',
    gtfsRoutesLabel: 'Lines',
    gtfsTripsLabel: 'Trips',
    gtfsRowsUnit: 'rows',
    gtfsDownloadBtn: 'Download (~50 MB)',
    gtfsUpdateBtn: 'Check for update',
    gtfsDeleteBtn: 'Delete database',
    gtfsPhaseChecking: 'Checking...',
    gtfsPhaseDownloading: 'Downloading...',
    gtfsPhaseIndexing: 'Indexing...',
    gtfsPhaseSwapping: 'Saving database...',
    gtfsPhaseReady: 'Ready',
    gtfsPhaseUpToDate: 'Already up to date',
    gtfsImportError: 'Failed to download GTFS timetable.',
    gtfsDeleteError: 'Failed to delete local database.',
    gtfsConfirmDownloadTitle: 'Download Warsaw timetable?',
    gtfsConfirmDownloadMessage: 'The official ZTM Warsaw GTFS feed is ~50 MB. Today and tomorrow trips will be indexed into an on-device SQLite database.',
    gtfsConfirmDeleteTitle: 'Delete GTFS database?',
    gtfsConfirmDeleteMessage: 'The local timetable and GPS delay matching will be removed from this device.',
    gtfsSourceAttribution: 'Source: ZTM Warszawa (gtfs.ztm.waw.pl) · dane.um.warszawa.pl',
    liveApiSectionTitle: 'Custom Live API Key',
    liveApiSectionSub:
      'Optionally paste your own dane.um.warszawa.pl key (UUID, JWT token, or full ?key=... URL) to fetch live Warsaw buses and trams directly from City Hall servers (stored strictly on your device).',
    liveApiKeyPlaceholder: 'Paste dane.um.warszawa.pl API key…',
    liveApiProxyPlaceholder: 'Optional HTTPS proxy URL (e.g. https://...)',
    liveApiStatusCustom: 'Online mode active (dane.um.warszawa.pl)',
    liveApiStatusDefault: 'Default keyless feed (mkuran.pl)',
    liveApiTestBtn: 'Test',
    liveApiSaveBtn: 'Save',
    liveApiClearBtn: 'Remove key',
    liveApiTestOk: (count: number) => `Key valid — ${count} live buses detected`,
    liveApiTestInvalidFormat: 'Invalid key format (at least 8 chars, no spaces).',
    liveApiTestInvalidKey: 'Warsaw UM API rejected this key.',
    liveApiTestNetworkErr: 'Could not reach Warsaw UM API server.',
    liveApiSavedMsg: 'API settings saved locally on device.',
    liveApiClearedMsg: 'Custom key removed — using default feed.',
    liveApiInvalidProxyMsg: 'Proxy URL must start with https:// without query params.',
    liveApiGetKeyLink: 'Get a free key at dane.um.warszawa.pl',
  },
};

export type TranslationKey = keyof Translations;

/**
 * Formats a route duration (in minutes) consistently using the active translations.
 */
export function formatDuration(durationMin: number, t: Translations): string {
  const totalMins = Math.max(0, Math.round(durationMin));
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours}${t.hours} ${mins} ${t.minutes}` : `${hours}${t.hours}`;
  }
  return `${mins} ${t.minutes}`;
}

/**
 * Formats a Warsaw Metro stop count with proper Polish / English pluralization.
 * PL: 1 stacja, 2–4 stacje, 5+ stacji (12–14 -> stacji; n%10 in 2..4 -> stacje).
 * EN: 1 stop, N stops.
 */
export function formatMetroStops(stops: number, language: Language): string {
  const n = Math.max(0, Math.round(stops));
  if (language === 'en') {
    return n === 1 ? '1 stop' : `${n} stops`;
  }
  if (n === 1) return '1 stacja';
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${n} stacje`;
  }
  return `${n} stacji`;
}

function getDefaultLanguage(): Language {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (locale && locale.toLowerCase().startsWith('pl')) {
      return 'pl';
    }
    if (locale) {
      return 'en';
    }
  } catch {
    // Fallback if Intl is unavailable
  }
  return 'en';
}

const INITIAL_LANGUAGE: Language = getDefaultLanguage();

interface I18nContextValue {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: Translations;
}

const I18nContext = createContext<I18nContextValue>({
  language: INITIAL_LANGUAGE,
  setLanguage: () => {},
  t: translations[INITIAL_LANGUAGE],
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => getDefaultLanguage());

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then(stored => {
        if (active && (stored === 'pl' || stored === 'en')) {
          setLanguageState(stored);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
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
