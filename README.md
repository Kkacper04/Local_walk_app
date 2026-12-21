# LocalWalkApp

Aplikacja na Androida łącząca **Nawigację** po Warszawie (komunikacja miejska ZTM/WTP, pieszo, rower, auto) z generatorem pętli spacerowych i rowerowych w zakładce **Spacery**.

Działa od razu po instalacji, bez konta i kluczy API — korzysta z otwartych map i publicznych serwisów (OpenStreetMap, OSRM, Overpass, Open-Meteo, Nominatim, WTP Warszawa).

## Zrzuty ekranu

### Nawigacja i zakładka Spacery

| Nawigacja (start) | Proponowane trasy (M1 + M2) | Plan krok po kroku | Nawigacja aktywna (HUD) | Komunikaty WTP | Zakładka Spacery |
|---|---|---|---|---|---|
| ![Ekran główny Nawigacji](docs/screenshots/nav-home.png) | ![Trasa M1 i M2 oraz opcje](docs/screenshots/nav-transit-routes.png) | ![Oś czasu etapów M1 i M2](docs/screenshots/nav-steps.png) | ![Kompaktowy HUD nawigacji](docs/screenshots/nav-active-hud.png) | ![Komunikaty WTP Warszawa](docs/screenshots/nav-alerts.png) | ![Zakładka Spacery](docs/screenshots/walks-tab.png) |

### Szczegółowe widoki zakładki Spacery

| Trasa nad rzeką | Ustawienia trasy | Planer Metro + Spacer | Trasa M2 + Spacer | Śledzenie na żywo |
|---|---|---|---|---|
| ![Trasa nad rzeką i profil wysokości](docs/screenshots/route-riverside.png) | ![Ustawienia trasy](docs/screenshots/options-drawer.png) | ![Planer Metro + Spacer](docs/screenshots/metro-planner.png) | ![Trasa łączona M2 + Spacer](docs/screenshots/metro-route.png) | ![Śledzenie na żywo ze wskazówkami](docs/screenshots/tracking-hud.png) |

## Funkcje

### Nawigacja

- **Wyszukiwanie i tryby podróży:** szybki pasek `Dokąd jedziesz?`, pływający przycisk utrudnień WTP z licznikiem, zamiana startu i celu, 4 tryby (`Komunikacja`, `Pieszo`, `Rower`, `Auto`) oraz szybkie cele w Warszawie.
- **Filtry transportu:** wybór `Wszystkie`, `Metro`, `Tramwaj`, `Autobus` lub `SKM / WKD` (do 6 propozycji tras).
- **Geometria tras:** dokładny graf stacji metra M1 (21) i M2 (18) z przesiadką na Świętokrzyskiej, korytarze kolejowe SKM (`S1`, `S2`, `S3`) i `WKD`, ścieżki tramwajowe z Overpass `way["railway"="tram"]` (fallback: OSRM `routed-car`) oraz autobusy po ulicach i mostach przez OSRM `routed-car`.
- **Komunikaty WTP Warszawa:** utrudnienia dla metra, tramwajów, autobusów, SKM i WKD z rozdziałem na aktywne i ostatnio zakończone (w tym `ZAKOŃCZONO`, `Odwołano`, `Przywrócono`).
- **Oś czasu i HUD:** kolorowe etapy trasy, czas czekania na przesiadce, zwijany układ nawigacji (pasek manewru u góry + wąski pasek sterowania na dole), alert zejścia z trasy, pauza/wznowienie oraz własne dialogi `AppDialog`.

### Spacery

- **Pętle 1–50 km (Pieszo / Rower):** wybór dystansu (`3 / 5 / 10 / 15 km` lub suwak), kierunku (`N / E / S / W / Losowo`), inny wariant i odwrócenie kierunku.
- **3 style tras:** `Standard`, `Zieleń` (parki, lasy, ścieżki) oraz `Nad rzeką` (korytarz wodny Overpass z automatycznym fallbackiem).
- **Metro + Spacer (M1 / M2):** przejazd warszawskim metrem połączony z pętlą lub pieszym powrotem i podglądem statusu WTP.
- **Profil wysokości i śledzenie:** wykres wysokości z Open-Meteo, znaczniki co `1 km`, wskazówki OSRM `steps=true`, alert zejścia z trasy (`> 60 m`).
- **Zapisane trasy, historia i GPX:** do 50 zapisanych tras w `AsyncStorage`, eksport tekstu i GPX 1.1 oraz historia do 100 ukończonych sesji.
- **Wygląd i Android:** style OpenFreeMap Dark i Liberty, paleta *Forest Moss & Trail Terracotta*, dynamiczne ikony pór dnia na Androidzie (przełączane w tle), wyłączone pismo ręczne rysikiem oraz język PL/EN.

## Źródła danych

Wszystkie połączenia korzystają wyłącznie z HTTPS:

| Usługa | Rola w aplikacji |
|---|---|
| [OpenFreeMap](https://openfreemap.org) | Wektorowe style mapowe `dark` i `liberty` (`tiles.openfreemap.org`) |
| [OSRM](https://routing.openstreetmap.de) | Routing pieszy (`routed-foot`), rowerowy (`routed-bike`) i samochodowy/autobusowy (`routed-car`) |
| [Overpass API](https://overpass-api.de) | Graf dróg, tereny zielone, bulwary, przystanki i tory tramwajowe (fallback: `overpass.openstreetmap.fr`) |
| [Open-Meteo Elevation](https://open-meteo.com/en/docs/elevation-api) | Profil wysokości i suma podejść |
| [Nominatim](https://nominatim.openstreetmap.org) | Wyszukiwanie miejsc |
| [WTP Warszawa (WP REST)](https://www.wtp.waw.pl) | Komunikaty o utrudnieniach (metro, tramwaj, autobus, SKM, WKD) |
| `EXPO_PUBLIC_ZTM_PROXY_URL` | Opcjonalny własny backend HTTPS dla odjazdów, opóźnień i pozycji pojazdów GPS na żywo |

Komunikaty WTP działają bez konfiguracji. Czasy odjazdów pochodzą z szacowanego rozkładu (`Wg rozkładu`), chyba że ustawisz `EXPO_PUBLIC_ZTM_PROXY_URL` (np. nad `api.um.warszawa.pl` lub feedami GTFS-RT `mkuran.pl/gtfs/warsaw/`).

## Uruchomienie i testy

Wymagania: Node.js 18+ (testy korzystają z `node:test` w Node 24), Android Studio / Android SDK oraz Java JDK 17+.

```bash
npm install
npm test              # 91 testów jednostkowych (tests/*.test.mjs)
npx tsc --noEmit      # sprawdzanie typów TypeScript
```

Uruchomienie na Androidzie:

```bash
npx expo prebuild --platform android
npx expo run:android
```

Budowanie samodzielnego APK (bez Metro):

```powershell
cd android
.\gradlew.bat assembleRelease
```

Plik wyjściowy: `android/app/build/outputs/apk/release/app-release.apk` (domyślnie podpisywany `debug.keystore` do lokalnej instalacji).

Opcjonalny proxy serwer ZTM live:

```bash
EXPO_PUBLIC_ZTM_PROXY_URL=https://twoje-proxy.example.com
```

## Struktura projektu

```text
Local_walk_app/
├── App.tsx                                  # Powłoka aplikacji i AppTabBar (Nawigacja / Spacery)
├── app.json                                 # Konfiguracja Expo, uprawnień i pluginów
├── index.ts                                 # Rejestracja aplikacji
├── package.json                             # Zależności (React Native 0.81, Expo 54, MapLibre 11.2)
├── tsconfig.json                            # Konfiguracja TypeScript
├── docs/screenshots/                        # Zrzuty ekranu z emulatora Android
├── plugins/
│   ├── withDisableStylusHandwriting.js      # autoHandwritingEnabled=false i allowBackup=false
│   └── withDynamicIcons.js                  # 4-fazowe dynamiczne ikony Android
├── src/
│   ├── i18n.tsx                             # Tłumaczenia PL/EN
│   ├── theme.ts                             # Tokeny kolorów i typografii
│   ├── components/
│   │   ├── AppDialog.tsx                    # Autorskie dialogi (modal + inline)
│   │   ├── AppTabBar.tsx                    # Dolny pasek zakładek (Nawigacja / Spacery)
│   │   ├── BottomPanel.tsx                  # Panel sterowania zakładki Spacery
│   │   ├── DestinationSearchBar.tsx         # Pasek celu, dzwonek WTP, tryby i filtry
│   │   ├── DirectionSelector.tsx            # Wybór kierunku pętli (N/E/S/W/Losowo)
│   │   ├── MetroPlannerModal.tsx            # Planer Metro + Spacer i status M1/M2
│   │   ├── NavigationStepsSheet.tsx         # Oś czasu kroków i aktywny HUD nawigacji
│   │   ├── PlaceSearchModal.tsx             # Wyszukiwarka miejsc Nominatim
│   │   ├── RenameRouteModal.tsx             # Zmiana nazwy zapisanej trasy
│   │   ├── RouteInfoBanner.tsx              # Statystyki trasy i wykres wysokości
│   │   ├── SavedAndHistoryModal.tsx         # Zapisane trasy i historia sesji
│   │   ├── TrackingHud.tsx                  # HUD śledzenia pętli na żywo
│   │   └── TransitRouteCard.tsx             # Karta opcji trasy
│   ├── data/
│   │   └── warsawMetro.ts                   # Stacje i odcinki M1 (21) i M2 (18)
│   ├── hooks/
│   │   └── useRouteTracking.ts              # Subskrypcja GPS, timer i postęp
│   ├── screens/
│   │   ├── NavigationScreen.tsx             # Ekran Nawigacji (MapLibre, trasy, alerty WTP)
│   │   └── WalkMapScreen.tsx                # Ekran Spacery (pętle, metro+spacer, zapisane)
│   ├── services/
│   │   ├── elevation.ts                     # Klient Open-Meteo Elevation
│   │   ├── metroAlerts.ts                   # Alerty metra WTP, stripHtml, isSafeHttpsUrl
│   │   ├── nominatim.ts                     # Klient Nominatim
│   │   ├── osrm.ts                          # Klient OSRM
│   │   ├── overpass.ts                      # Graf Overpass, parki i rzeki
│   │   ├── routePlanner.ts                  # Kalibracja dystansu pętli i powrotu
│   │   ├── transitRouting.ts                # Router multimodalny (ZTM, pieszo, rower, auto)
│   │   └── ztmTransit.ts                    # Alerty WTP, przystanki, SKM/WKD, tory tramwajowe, proxy
│   └── utils/
│       ├── dynamicIcon.ts                   # Logika pór dnia i bezpieczne przełączanie w tle
│       ├── geo.ts                           # Matematyka geo i warianty pętli
│       ├── gpx.ts                           # Eksport GPX 1.1
│       ├── navigationHelpers.ts             # Helpery Nawigacji i GeoJSON
│       ├── storage.ts                       # Zapisane trasy i historia
│       └── tracking.ts                      # Dopasowanie do trasy i wskazówki
└── tests/                                   # 91 testów jednostkowych (node:test)
    ├── code-review-fixes.test.mjs
    ├── dynamic-icon.test.mjs
    ├── elevation-milestones.test.mjs
    ├── geo-and-nominatim.test.mjs
    ├── gpx.test.mjs
    ├── metro.test.mjs
    ├── navigation-helpers.test.mjs
    ├── osrm-mock.test.mjs
    ├── riverside.test.mjs
    ├── route-accuracy-and-riverside.test.mjs
    ├── services-mock.test.mjs
    ├── storage.test.mjs
    ├── tracking.test.mjs
    ├── transit-routing.test.mjs
    └── ztm-transit.test.mjs
```
