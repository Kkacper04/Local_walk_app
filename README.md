# LocalWalkApp

Aplikacja na Androida łącząca **Nawigację** po Warszawie w stylu Google Maps (komunikacja miejska ZTM/WTP, pieszo, rower, auto) z generatorem pętli spacerowych i rowerowych w osobnej zakładce **Spacery**.

Działa od razu po instalacji, bez konta i bez żadnych płatnych kluczy API — korzysta wyłącznie z otwartych map i darmowych serwisów (OpenStreetMap, OSRM, Overpass, Open-Meteo, Nominatim, WTP Warszawa). Nie fabrykuje opóźnień „na żywo” ani pozycji pojazdów GPS: bez skonfigurowanego własnego serwera proxy odjazdy są zawsze uczciwie oznaczone jako `Wg rozkładu`.

## Zrzuty ekranu

### Nawigacja (domyślna zakładka główna) i przełączanie zakładek

| Nawigacja (start) | Proponowane trasy (BUS + filtry) | Plan krok po kroku (M2) | Nawigacja aktywna (HUD) | Komunikaty WTP na żywo | Zakładka Spacery |
|---|---|---|---|---|---|
| ![Ekran główny Nawigacji](docs/screenshots/nav-home.png) | ![Opcje tras i rzeczywista geometria autobusu](docs/screenshots/nav-transit-routes.png) | ![Szczegóły krok po kroku z czasem czekania](docs/screenshots/nav-steps.png) | ![Aktywny HUD nawigacji krok po kroku](docs/screenshots/nav-active-hud.png) | ![Live komunikaty WTP i sekcja zakończone](docs/screenshots/nav-alerts.png) | ![Zakładka Spacery z paskiem zakładek](docs/screenshots/walks-tab.png) |

### Szczegółowe widoki zakładki Spacery (poprzednie ujęcia przed dodaniem dolnego paska zakładek)

| Trasa nad rzeką | Ustawienia trasy | Planer Metro + Spacer | Trasa M2 + Spacer | Śledzenie na żywo |
|---|---|---|---|---|
| ![Trasa nad rzeką i profil wysokości](docs/screenshots/route-riverside.png) | ![Ustawienia trasy](docs/screenshots/options-drawer.png) | ![Planer Metro + Spacer](docs/screenshots/metro-planner.png) | ![Trasa łączona M2 + Spacer](docs/screenshots/metro-route.png) | ![Śledzenie na żywo ze wskazówkami](docs/screenshots/tracking-hud.png) |

## Funkcje

### Zakładka **Nawigacja** (domyślny ekran startowy)

- **Wyszukiwarka celu i tryby podróży:** pasek start/cel z zamianą punktów, 4 równomierne tryby bez przycinania (`Komunikacja`, `Pieszo`, `Rower`, `Auto`), szybkie cele w Warszawie (`Centrum`, `Dworzec Centralny`, `Stare Miasto`, `Łazienki Królewskie`, `Stadion Narodowy`, `Wilanów`) oraz przycisk dzwonka ze statusem utrudnień WTP zawsze w zasięgu kciuka.
- **Filtry pojazdów warszawskiego transportu:** w trybie `Komunikacja` pasek wyboru `Wszystkie`, `Metro`, `Tramwaj`, `Autobus`, `SKM / WKD` przekazujący preferencję do silnika routingu (do 6 zróżnicowanych propozycji).
- **Rzeczywista geometria tras zamiast linii prostych:**
  - **Metro M1 / M2:** dokładne współrzędne 21 stacji M1 i 18 stacji M2 z przesiadką na Świętokrzyskiej.
  - **SKM i WKD:** zdefiniowane korytarze kolejowe `S1`, `S2`, `S3` i `WKD` z wielostacyjnymi sekwencjami przystanków.
  - **Tramwaj:** wyszukiwanie ścieżki po rzeczywistych torach `way["railway"="tram"]` z Overpass API (z cache i fallbackiem na OSRM `routed-car`).
  - **Autobus:** routing po realnych ulicach i mostach Warszawy przez OSRM `routed-car`.
- **Uczciwe etykiety czasu i statusu:** sortowanie deterministyczne (`czas` → `przesiadki` → `pieszo`), pojedyncza etykieta `Najszybsza` wyłącznie na najszybszej karcie, automatyczny wybór najlepszej opcji, czytelny czas czekania na przesiadce (`X min czekania`), odliczanie `za X min` oraz status `Wg rozkładu` pokazywany **wyłącznie** dla tras z odcinkiem komunikacji publicznej (nigdy dla `Tylko pieszo` / `Pieszo` / `Rower` / `Auto`).
- **Komunikaty WTP Warszawa na żywo:** pobieranie utrudnień dla metra, tramwajów, autobusów, SKM i WKD z WTP WP REST API z rozdziałem aktywnych utrudnień i sekcji `Ostatnio zakończone` (w tym komunikatów zaczynających się od `ZAKOŃCZONO:`, `Odwołano:` czy `Przywrócono`), z bezpiecznym otwieraniem wyłącznie linków `https://`.
- **Plan krok po kroku i aktywny HUD:** kolorowa oś czasu etapów (odcinki piesze przerywaną linią, kolorowane linie metra/tramwaju/autobusu/kolei), przełącznik etapów `Poprzedni / Następny`, alert zejścia z trasy, pasek postępu, pauza/wznowienie i autorski dialog potwierdzenia wyjścia `AppDialog` (zero systemowych `Alert.alert`). Podczas aktywnej nawigacji dolny pasek zakładek automatycznie się chowa.

### Zakładka **Spacery** (pętle, metro + spacer, GPX, historia)

- **Pętle 1–50 km (Pieszo / Rower):** wybór dystansu suwakiem lub szybkimi chipami (`3 / 5 / 10 / 15 km`), kierunku pętli (`N / E / S / W / Losowo`), szybki pasek aktywności i stylu trasy, adaptacyjna kalibracja dystansu (`routePlanner.ts`, ±8%), inny wariant oraz odwrócenie kierunku.
- **3 style tras:** `Standard`, `Zieleń` (parki, lasy, ścieżki) oraz `Nad rzeką` z ukierunkowanym zapytaniem Overpass wzdłuż korytarza wodnego (`around.water`) i automatycznym fallbackiem poza terenami nadrzecznymi.
- **Metro + Spacer w Warszawie (M1 / M2):** baza wszystkich 21 stacji M1 i 18 stacji M2, podgląd statusu WTP na żywo oraz planowanie przejazdu metrem połączonego z pętlą lub pieszym powrotem.
- **Profil wysokości i znaczniki na mapie:** wykres wysokości i suma podejść (`+X m`) z Open-Meteo oraz znaczniki kilometrowe co `1 km`.
- **Wyszukiwarka miejsc i śledzenie na żywo:** OpenStreetMap Nominatim lub długie przytrzymanie na mapie, wskazówki manewrów OSRM `steps=true`, alert zejścia z trasy (`> 60 m`), pauza/wznowienie i śledzenie kamerą.
- **Zapisane trasy, historia i GPX:** zapis do 50 tras w `AsyncStorage` z eksportem tekstu + XML GPX 1.1 oraz osobna historia do 100 ukończonych sesji.
- **Ergonomia i wygląd:** wektorowe style OpenFreeMap Dark i Liberty, paleta *Forest Moss & Trail Terracotta*, dolny pasek zakładek `AppTabBar` z bezpiecznym odstępem dla `BottomPanel` i pływających przycisków, 4-fazowe dynamiczne ikony aplikacji na Androidzie (odkładane bezpiecznie do przejścia w tło, aby nigdy nie zamykać aktywności w Androidzie 16!), wyłączone pismo ręczne rysikiem (`plugins/withDisableStylusHandwriting.js`) oraz interfejs PL/EN.

## Źródła danych i ograniczenia live ZTM

Wszystkie połączenia sieciowe używają wyłącznie protokołu HTTPS. Aplikacja nie wymaga kluczy API ani kont deweloperskich:

| Usługa | Rola w aplikacji |
|---|---|
| [OpenFreeMap](https://openfreemap.org) | Wektorowe style mapowe `dark` i `liberty` (`tiles.openfreemap.org`) |
| [OSRM](https://routing.openstreetmap.de) | Routing pieszy (`routed-foot`), rowerowy (`routed-bike`) i samochodowy/autobusowy (`routed-car`) z `steps=true` |
| [Overpass API](https://overpass-api.de) | Graf dróg, tereny zielone, bulwary nadrzeczne, przystanki komunikacji miejskiej oraz tory tramwajowe `way["railway"="tram"]` (z fallbackiem na `overpass.openstreetmap.fr`) |
| [Open-Meteo Elevation](https://open-meteo.com/en/docs/elevation-api) | Próbkowanie wysokości wzdłuż trasy i wyliczanie przewyższenia |
| [Nominatim](https://nominatim.openstreetmap.org) | Geokodowanie i wyszukiwanie miejsc |
| [WTP Warszawa (WP REST)](https://www.wtp.waw.pl) | Komunikaty na żywo `impediment` dla metra (M1/M2/ZM1/ZM2), tramwajów, autobusów, SKM i WKD |
| Opcjonalne proxy (`EXPO_PUBLIC_ZTM_PROXY_URL`) | Opcjonalny własny backend HTTPS (bez poświadczeń/query/fragmentu) dostarczający rzeczywiste odjazdy, opóźnienia i pozycje pojazdów GPS |

> **Uczciwa uwaga o bezkluczowych danych ZTM:** oficjalne API pozycji pojazdów m.st. Warszawy (`api.um.warszawa.pl`) wymaga osobistego klucza API i nie udostępnia bezpośrednio prognoz opóźnień per przystanek bez dopasowywania do rozkładu. Statyczne paczki GTFS ([gtfs.ztm.waw.pl/last](https://gtfs.ztm.waw.pl/last), ~50 MB; [mkuran.pl/gtfs/warsaw.zip](https://mkuran.pl/gtfs/warsaw.zip), ~90 MB) oraz strumienie protobuf GTFS-RT (`alerts.pb`, `vehicles.pb` na `mkuran.pl/gtfs/warsaw/`) są udokumentowane pod przyszły lekki serwer proxy — nie są pobierane bezpośrednio na telefon, a `trips.pb` nie jest publicznie serwowany. Klucz `WARSAW_UM_API_KEY` nigdy nie znajduje się w kodzie klienta. Bez ustawionego `EXPO_PUBLIC_ZTM_PROXY_URL` aplikacja zawsze raportuje `isLive: false`, `status: 'scheduled'`, `delayMinutes: null` i `Wg rozkładu`.

## Uruchomienie i testy

Wymagania: Node.js 18+ (testy jednostkowe korzystają z wbudowanego `node:test` w Node 24), Android Studio / Android SDK oraz Java JDK 17+.

```bash
npm install
```

Weryfikacja statyczna i testy jednostkowe:

```bash
npm test              # 91 testów jednostkowych w node:test (tests/*.test.mjs)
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

Opcjonalnie, jeśli uruchamiasz własny serwer proxy z danymi ZTM live:

```bash
EXPO_PUBLIC_ZTM_PROXY_URL=https://twoje-proxy.example.com
```

## Struktura projektu

```text
Local_walk_app/
├── App.tsx                                  # Powłoka z AppTabBar (domyślnie Nawigacja / Spacery) i flush ikon w tle
├── app.json                                 # Konfiguracja Expo, uprawnień i pluginów
├── index.ts                                 # Rejestracja aplikacji
├── package.json                             # Zależności (React Native 0.81, Expo 54, MapLibre 11.2)
├── tsconfig.json                            # Konfiguracja TypeScript
├── docs/screenshots/                        # Zweryfikowane zrzuty ekranu z emulatora Android
├── plugins/
│   ├── withDisableStylusHandwriting.js      # Plugin Expo: autoHandwritingEnabled=false i allowBackup=false
│   └── withDynamicIcons.js                  # Plugin Expo: 4-fazowe dynamiczne ikony Android (<activity-alias> + AlarmManager)
├── src/
│   ├── i18n.tsx                             # Tłumaczenia PL/EN, filtry pojazdów i formatowanie czasu
│   ├── theme.ts                             # Tokeny kolorów (Forest Moss & Trail Terracotta) i typografii
│   ├── components/
│   │   ├── AppDialog.tsx                    # Autorskie dialogi potwierdzeń i podsumowań (modal + inline)
│   │   ├── AppTabBar.tsx                    # Dolny pasek zakładek (Nawigacja / Spacery) z safe-area
│   │   ├── BottomPanel.tsx                  # Panel sterowania zakładki Spacery i akcje trasy
│   │   ├── DestinationSearchBar.tsx         # Pasek start/cel, dzwonek WTP, 4 tryby i filtry pojazdów
│   │   ├── DirectionSelector.tsx            # Wybór kierunku pętli (N/E/S/W/Losowo)
│   │   ├── MetroPlannerModal.tsx            # Planer Metro + Spacer i status M1/M2 WTP
│   │   ├── NavigationStepsSheet.tsx         # Widok krok po kroku i aktywny HUD nawigacji
│   │   ├── PlaceSearchModal.tsx             # Wyszukiwarka miejsc Nominatim
│   │   ├── RenameRouteModal.tsx             # Zmiana nazwy zapisanej trasy
│   │   ├── RouteInfoBanner.tsx              # Statystyki trasy, pasek metra i wykres wysokości
│   │   ├── SavedAndHistoryModal.tsx         # Zakładki zapisanych tras i historii sesji
│   │   ├── TrackingHud.tsx                  # HUD śledzenia pętli na żywo
│   │   └── TransitRouteCard.tsx             # Karta opcji trasy (ETA, odznaki, uczciwy badge statusu)
│   ├── data/
│   │   └── warsawMetro.ts                   # Współrzędne i kalkulacja odcinków M1 (21) i M2 (18)
│   ├── hooks/
│   │   └── useRouteTracking.ts              # Subskrypcja GPS, timer i postęp na trasie
│   ├── screens/
│   │   ├── NavigationScreen.tsx             # Ekran Nawigacji (MapLibre, wieloetapowe trasy, alerty WTP)
│   │   └── WalkMapScreen.tsx                # Ekran Spacery (pętle, metro+spacer, zapisane trasy)
│   ├── services/
│   │   ├── elevation.ts                     # Klient Open-Meteo Elevation i filtracja szumu DEM
│   │   ├── metroAlerts.ts                   # Parser, stripHtml, isSafeHttpsUrl i cache alertów metra WTP
│   │   ├── nominatim.ts                     # Klient Nominatim z debouncingiem i throttlingiem
│   │   ├── osrm.ts                          # Klient OSRM dla pętli i tras punkt-punkt
│   │   ├── overpass.ts                      # Graf Overpass, tereny zielone i bulwary nadrzeczne
│   │   ├── routePlanner.ts                  # Kalibracja dystansu (±8%), retry nadrzeczny i planowanie powrotu
│   │   ├── transitRouting.ts                # Multimodalny router (metro, tram, bus, SKM/WKD, walk, bike, car)
│   │   └── ztmTransit.ts                    # Alerty WTP, przystanki, korytarze SKM/WKD, tory tramwajowe i proxy
│   └── utils/
│       ├── dynamicIcon.ts                   # Logika pór dnia i kolejkowanie zmian ikon wyłącznie w tle
│       ├── geo.ts                           # Matematyka geo, pętle, kamienie milowe i warianty
│       ├── gpx.ts                           # Generator XML GPX 1.1 i tekstu udostępniania
│       ├── navigationHelpers.ts             # Czyste helpery Nawigacji (isLive guard, filtry, GeoJSON)
│       ├── storage.ts                       # Walidacja i migracja zapisanych tras oraz historii
│       └── tracking.ts                      # Dopasowanie do pętli, histereza off-route i wskazówki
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
