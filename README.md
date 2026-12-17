# LocalWalkApp

Aplikacja na Androida, która układa za Ciebie pętle na spacer lub rower. Wybierasz, ile kilometrów chcesz przejść, a apka wyznacza gotową trasę zaczynającą się i kończącą w tym samym miejscu — przez okoliczne parki, wzdłuż rzeki (np. Bulwarami Wiślanymi) albo w połączeniu z przejazdem warszawskim metrem.

Działa od razu po instalacji, bez konta i bez żadnych płatnych kluczy API — korzysta wyłącznie z otwartych map i darmowych serwisów (OpenStreetMap, OSRM, Open-Meteo, WTP).

## Zrzuty ekranu

| Trasa nad rzeką | Ustawienia trasy | Planer Metro + Spacer | Trasa M2 + Spacer | Śledzenie na żywo |
|---|---|---|---|---|
| ![Trasa nad rzeką i profil wysokości](docs/screenshots/route-riverside.png) | ![Ustawienia trasy](docs/screenshots/options-drawer.png) | ![Planer Metro + Spacer](docs/screenshots/metro-planner.png) | ![Trasa łączona M2 + Spacer](docs/screenshots/metro-route.png) | ![Śledzenie na żywo ze wskazówkami](docs/screenshots/tracking-hud.png) |

## Funkcje

- **Pętle 1–50 km (Pieszo / Rower):** wybór dystansu suwakiem lub szybkimi chipami (`3 / 5 / 10 / 15 km`), kierunku pętli (`N / E / S / W / Losowo`), szybki 1-kliknięciowy pasek wyboru aktywności i stylu trasy na zwiniętym panelu, adaptacyjna kalibracja dystansu (`routePlanner.ts`, akceptacja w ±8% i twarda kontrola rozbieżności), opcja innego wariantu oraz odwrócenia kierunku.
- **3 style tras:** `Standard`, `Zieleń` (parki, lasy, ścieżki) oraz `Nad rzeką` z ukierunkowanym zapytaniem Overpass wzdłuż korytarza wodnego (`around.water`), łączeniem klastrów tego samego brzegu pod wiaduktami, obsługą startu ~1 km od rzeki (np. centrum Warszawy → Bulwary Wiślane) oraz automatycznym fallbackiem poza terenami nadrzecznymi.
- **Metro + Spacer w Warszawie (M1 / M2):** baza wszystkich 21 stacji M1 i 18 stacji M2, podgląd utrudnień WTP na żywo oraz planowanie przejazdu metrem połączonego z pętlą od stacji docelowej lub pieszym powrotem do stacji początkowej.
- **Profil wysokości i znaczniki na mapie:** wykres wysokości i suma podejść (`+X m`) z Open-Meteo oraz znaczniki kilometrowe co `1 km` renderowane na mapie wektorowej.
- **Wyszukiwarka miejsc:** szybkie ustawienie punktu startowego przez OpenStreetMap Nominatim (z lokalnym biasem i limitem zapytań) lub długim przytrzymaniem na mapie.
- **Śledzenie na żywo:** pasek następnego manewru oparty na OSRM `steps=true` (z lokalnym fallbackiem geometrycznym dla tras odwróconych lub zapisanych), miernik postępu odporny na zamknięcie pętli (`Start === End`), alert zejścia z trasy (`> 60 m`), pauza/wznowienie i śledzenie kamerą.
- **Zapisane trasy, historia i GPX:** zapis do 50 tras w `AsyncStorage` z własnymi nazwami i eksportem tekstu + XML GPX 1.1 przez systemowe `Share`, oraz osobna historia do 100 ukończonych sesji ze zbiorczymi statystykami.
- **Mapa, ergonomia i wygląd:** wektorowe style OpenFreeMap Dark i Liberty z przełącznikiem motywu, stonowana naturalna paleta *Forest Moss & Trail Terracotta*, przyciski `Szukaj` i `GPS` w dolnej strefie kciuka, autorskie dialogi `AppDialog` (zero systemowych `Alert.alert`), 4-fazowe dynamiczne ikony aplikacji na Androidzie (rano / dzień / wieczór / noc przez `<activity-alias>` + `AlarmManager`), wyłączone pismo ręczne rysikiem (`plugins/withDisableStylusHandwriting.js`) oraz interfejs PL/EN wykrywany z ustawień urządzenia.

## Źródła danych

Wszystkie połączenia sieciowe używają wyłącznie protokołu HTTPS i nie wymagają kluczy API ani kont deweloperskich:

| Usługa | Rola w aplikacji |
|---|---|
| [OpenFreeMap](https://openfreemap.org) | Wektorowe style mapowe `dark` i `liberty` (`tiles.openfreemap.org`) |
| [OSRM](https://routing.openstreetmap.de) | Routing pieszy (`routed-foot`) i rowerowy (`routed-bike`) z instrukcjami `steps=true` |
| [Overpass API](https://overpass-api.de) | Graf dróg, tereny zielone, cieki wodne i bulwary (z automatycznym fallbackiem na `overpass.openstreetmap.fr`) |
| [Open-Meteo Elevation](https://open-meteo.com/en/docs/elevation-api) | Próbkowanie wysokości wzdłuż trasy i wyliczanie przewyższenia |
| [Nominatim](https://nominatim.openstreetmap.org) | Geokodowanie i wyszukiwanie miejsc startowych |
| [WTP Warszawa (WP REST)](https://www.wtp.waw.pl) | Komunikaty o utrudnieniach dla linii metra M1 i M2 |

## Uruchomienie i testy

Wymagania: Node.js 18+ (testy jednostkowe korzystają z wbudowanego `node:test` w Node 24), Android Studio / Android SDK oraz Java JDK 17+.

```bash
npm install
```

Weryfikacja statyczna i testy jednostkowe:

```bash
npm test              # 56 testów jednostkowych w node:test (tests/*.test.mjs)
npx tsc --noEmit      # sprawdzanie typów TypeScript
```

Generacja projektu natywnego i uruchomienie na Androidzie:

```bash
npx expo prebuild --platform android
npx expo run:android
```

Budowanie samodzielnego APK (bez wymaganego Metro):

```powershell
cd android
.\gradlew.bat assembleRelease
```

Gotowy plik powstaje w `android/app/build/outputs/apk/release/app-release.apk`. Konfiguracja `release` w generowanym `build.gradle` korzysta domyślnie z `debug.keystore` do lokalnego sideloadingu — przed publikacją w sklepie należy skonfigurować własny klucz podpisujący.

## Struktura projektu

```text
Local_walk_app/
├── App.tsx                                  # SafeAreaProvider i I18nProvider
├── app.json                                 # Konfiguracja Expo, uprawnień i pluginów
├── index.ts                                 # Rejestracja aplikacji
├── package.json                             # Zależności (React Native 0.81, Expo 54, MapLibre 11.2)
├── tsconfig.json                            # Konfiguracja TypeScript
├── plugins/
│   ├── withDisableStylusHandwriting.js      # Plugin Expo: autoHandwritingEnabled=false i allowBackup=false
│   └── withDynamicIcons.js                  # Plugin Expo: 4-fazowe dynamiczne ikony Android (<activity-alias> + AlarmManager)
├── src/
│   ├── i18n.tsx                             # Tłumaczenia PL/EN i formatowanie czasu
│   ├── theme.ts                             # Tokeny kolorów (Forest Moss & Trail Terracotta) i typografii
│   ├── components/
│   │   ├── AppDialog.tsx                    # Autorskie dialogi potwierdzeń i podsumowań (modal + inline)
│   │   ├── BottomPanel.tsx                  # Główny panel sterowania, szybki pasek trybów i akcje trasy
│   │   ├── DirectionSelector.tsx            # Wybór kierunku pętli (N/E/S/W/Losowo)
│   │   ├── MetroPlannerModal.tsx            # Planer Metro + Spacer i status M1/M2 WTP
│   │   ├── PlaceSearchModal.tsx             # Wyszukiwarka miejsc Nominatim
│   │   ├── RenameRouteModal.tsx             # Zmiana nazwy zapisanej trasy
│   │   ├── RouteInfoBanner.tsx              # Statystyki trasy, pasek metra i wykres wysokości
│   │   ├── SavedAndHistoryModal.tsx         # Zakładki zapisanych tras i historii sesji
│   │   └── TrackingHud.tsx                  # HUD śledzenia na żywo i kolejny manewr
│   ├── data/
│   │   └── warsawMetro.ts                   # Współrzędne i kalkulacja odcinków M1 (21) i M2 (18)
│   ├── hooks/
│   │   └── useRouteTracking.ts              # Subskrypcja GPS, timer i postęp na trasie
│   ├── screens/
│   │   └── WalkMapScreen.tsx                # Mapa MapLibre, warstwy, strefa kciuka i orkiestracja stanów
│   ├── services/
│   │   ├── elevation.ts                     # Klient Open-Meteo Elevation i filtracja szumu DEM
│   │   ├── metroAlerts.ts                   # Parser i cache komunikatów WTP dla M1/M2
│   │   ├── nominatim.ts                     # Klient Nominatim z debouncingiem i throttlingiem
│   │   ├── osrm.ts                          # Klient OSRM dla pętli i tras punkt-punkt
│   │   ├── overpass.ts                      # Graf Overpass, tereny zielone i bulwary nadrzeczne
│   │   └── routePlanner.ts                  # Kalibracja dystansu (±8%), retry nadrzeczny i planowanie powrotu
│   └── utils/
│       ├── dynamicIcon.ts                   # Logika pór dnia (rano/dzień/wieczór/noc) i natywny przełącznik ikon
│       ├── geo.ts                           # Matematyka geo, pętle, kamienie milowe i warianty
│       ├── gpx.ts                           # Generator XML GPX 1.1 i tekstu udostępniania
│       ├── storage.ts                       # Walidacja i migracja zapisanych tras oraz historii
│       └── tracking.ts                      # Dopasowanie do pętli, histereza off-route i wskazówki
└── tests/                                   # 56 testów jednostkowych (node:test)
    ├── dynamic-icon.test.mjs
    ├── elevation-milestones.test.mjs
    ├── geo-and-nominatim.test.mjs
    ├── gpx.test.mjs
    ├── metro.test.mjs
    ├── osrm-mock.test.mjs
    ├── riverside.test.mjs
    ├── route-accuracy-and-riverside.test.mjs
    ├── services-mock.test.mjs
    ├── storage.test.mjs
    └── tracking.test.mjs
```
