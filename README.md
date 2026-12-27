# LocalWalkApp

Aplikacja na Androida łącząca nawigację po Warszawie (komunikacja miejska, pieszo, rower, auto) z generatorem pętli spacerowych i rowerowych. Nie wymaga konta ani kluczy API — korzysta z otwartych map OpenFreeMap, OSRM, Overpass, Open-Meteo, Nominatim i publicznych źródeł warszawskiego transportu.

Aplikacja ma dwie zakładki: **Nawigacja** (ekran startowy) i **Spacery**.

## Zrzuty ekranu

### Nawigacja i zakładka Spacery

| Start | Trasa (M1 + pieszo do Łazienek) | Kroki trasy | Nawigacja aktywna | Komunikaty WTP | Spacery |
|---|---|---|---|---|---|
| ![Start Nawigacji](docs/screenshots/nav-home.png) | ![Trasa M1 i odcinek pieszy do Łazienek](docs/screenshots/nav-transit-routes.png) | ![Plan krok po kroku dla M1 i dojścia pieszego](docs/screenshots/nav-steps.png) | ![Widok aktywnej nawigacji](docs/screenshots/nav-active-hud.png) | ![Komunikaty o utrudnieniach WTP](docs/screenshots/nav-alerts.png) | ![Zakładka Spacery](docs/screenshots/walks-tab.png) |

### Widoki szczegółowe zakładki Spacery

| Trasa nad rzeką | Ustawienia | Planer Metro + Spacer | Trasa M2 + Spacer | Śledzenie |
|---|---|---|---|---|
| ![Trasa nad rzeką i profil wysokości](docs/screenshots/route-riverside.png) | ![Ustawienia trasy](docs/screenshots/options-drawer.png) | ![Planer Metro + Spacer](docs/screenshots/metro-planner.png) | ![Trasa M2 + Spacer](docs/screenshots/metro-route.png) | ![Śledzenie na żywo](docs/screenshots/tracking-hud.png) |

## Jak to działa

### Nawigacja

U góry jest pasek `Dokąd jedziesz?`, przycisk komunikatów WTP z licznikiem aktywnych utrudnień oraz pasek pojazdów na żywo (`Wszystkie`, `Tramwaj`, `Autobus`, `Metro`). Po wybraniu celu możesz przełączać się między komunikacją miejską, pieszo, rowerem i autem, ustawić limit przesiadek (`Bez`, `Maks. 1`, `Maks. 2`, `Dowolnie`) oraz wybrać godzinę odjazdu (`Teraz`, presety `+15/+30/+60 min` albo dowolna godzina dziś lub jutro).

Na mapie widać bieżące pozycje GPS autobusów i tramwajów w całej Warszawie wraz ze strzałkami kierunku jazdy. Ruch między odczytami z GPS (co 10 s) jest płynnie interpolowany na podstawie zmierzonej prędkości, a przy kolejnym odczycie korygowany do rzeczywistej pozycji z serwera (przy rozbieżności powyżej 45 m pojazd wraca od razu na faktyczny punkt GPS). W trybie `Metro` zamiast pojazdów naziemnych wyświetlana jest siatka linii M1/M2 z interaktywnymi stacjami i typową częstotliwością kursowania.

Kliknięcie dowolnego tramwaju lub autobusu rysuje na mapie jego trasę z przystankami, pokazuje kierunek jazdy, numer taborowy, brygadę i najbliższy przystanek z szacowanym czasem dojazdu. Przycisk `Szczegóły` otwiera pełną listę przystanków z ETA (`za X min` i godzina `HH:MM`) oraz możliwością odwrócenia kierunku dla linii dwukierunkowych.

Trzy tryby danych rozkładowych i GPS:

- **Bez konfiguracji (domyślnie):** pozycje GPS z publicznego kanału `mkuran.pl/gtfs/warsaw/vehicles.pb`, trasy po statycznej sieci (`warsawMetro.ts`, `warsawTramNetwork.ts`, `WARSAW_RAIL_CORRIDORS`) oraz szacunkowe godziny odcinków oznaczone tyldą (`~HH:MM`).
- **Własny klucz `dane.um.warszawa.pl` i/lub lokalny GTFS offline (w ustawieniach aplikacji):** w oknie `Dane na żywo i rozkład` można wkleić darmowy token JWT z `dane.um.warszawa.pl` (albo cały link `?key=...` — zapisywany wyłącznie lokalnie w `AsyncStorage`) oraz pobrać oficjalną bazę GTFS bezpośrednio z `https://gtfs.ztm.waw.pl/last` (~50 MB) do lokalnego SQLite. Zapewnia to bezpośredni GPS z serwerów miasta oraz pełne rozkłady i trasowanie RAPTOR (0–5 przesiadek) bez żadnego serwera proxy.
- **Opcjonalne proxy (`proxy/` lub `EXPO_PUBLIC_ZTM_PROXY_URL`):** jeśli wolisz trzymać rozkład po stronie serwera, dołączone proxy wystawia `/v1/departures` i `/v1/plan` z opóźnieniami wyliczanymi z GPS.

### Spacery

Generator wyznacza pętle 1–50 km (pieszo lub rowerem) w wybranym kierunku albo losowo, w jednym z trzech stylów: `Standard`, `Zieleń` (parki i lasy) lub `Nad rzeką` (korytarz wodny Overpass z fallbackiem). Jest też planer Metro + Spacer dla linii M1 (21 stacji) i M2 (18 stacji), profil wysokości z Open-Meteo, znaczniki co 1 km, wyszukiwarka miejsc (Nominatim) oraz śledzenie trasy z alertem zejścia powyżej 60 m.

Trasy można zapisywać lokalnie w `AsyncStorage` (do 50 tras, eksport tekstu i GPX 1.1), a ukończone sesje trafiają do historii (do 100 wpisów). Interfejs działa po polsku i angielsku i obsługuje ciemny oraz jasny styl mapy.

## Źródła danych

| Źródło | Do czego służy |
|---|---|
| [OpenFreeMap](https://openfreemap.org) | Wektorowe style map `dark` i `liberty` |
| [OSRM](https://routing.openstreetmap.de) | Trasy piesze (`routed-foot`), rowerowe (`routed-bike`) i drogowe (`routed-car`) |
| [Overpass API](https://overpass-api.de) | Drogi, parki, rzeki, przystanki i tory tramwajowe (fallback: `overpass.openstreetmap.fr`) |
| [Open-Meteo](https://open-meteo.com/en/docs/elevation-api) | Profil wysokości trasy |
| [Nominatim](https://nominatim.openstreetmap.org) | Wyszukiwanie adresów i miejsc |
| [WTP Warszawa](https://www.wtp.waw.pl) | Komunikaty o utrudnieniach (WP REST) |
| [dane.um.warszawa.pl](https://dane.um.warszawa.pl) | Bezpośredni GPS autobusów i tramwajów (`POST /api/action/get_ztm_lokalizacja_pojazdow`, opcjonalny własny klucz JWT) |
| [ZTM Warszawa GTFS](https://gtfs.ztm.waw.pl/last) | Oficjalny rozkład jazdy GTFS (~50 MB) pobierany do lokalnej bazy SQLite |
| [mkuran.pl](https://mkuran.pl/gtfs/warsaw/) | Domyślny bezkluczowy feed GPS (`vehicles.pb`) i zapasowy mirror GTFS |
| `EXPO_PUBLIC_ZTM_PROXY_URL` | Opcjonalny serwer HTTPS z `proxy/` dla rozkładu GTFS, trasowania RAPTOR i opóźnień |

Wszystkie zapytania idą po HTTPS.

## Uruchomienie i testy

Wymagania: Node.js 18+ (testy używają `node:test`, a `proxy/` wymaga Node 22+), JDK 17+ i Android SDK.

```bash
npm install
npm test              # 161 testów jednostkowych i bezpieczeństwa
npx tsc --noEmit      # sprawdzenie typów TypeScript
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

Gotowy plik ląduje w `android/app/build/outputs/apk/release/app-release.apk` (domyślnie podpisywany `debug.keystore` do lokalnej instalacji).

### Opcjonalny serwer proxy (GTFS + opóźnienia)

Jeśli chcesz w aplikacji pełne rozkłady GTFS, routing RAPTOR i opóźnienia z GPS, uruchom dołączony serwer:

```bash
LOAD_GTFS=1 node proxy/ztm-delay-server.mjs
```

Wystaw go po HTTPS i uruchom aplikację ze zmienną:

```bash
EXPO_PUBLIC_ZTM_PROXY_URL=https://twoje-proxy.example.com npx expo start
```

Więcej szczegółów (w tym opcjonalny klucz `WARSAW_UM_API_KEY`) znajdziesz w [proxy/README.md](proxy/README.md).

## Struktura katalogów

```text
├── App.tsx                  # przełączanie zakładek Nawigacja / Spacery
├── app.json                 # konfiguracja Expo i uprawnień
├── assets/icons/            # autorskie ikony 3D (tramwaj, autobus, metro) i ikony pór dnia
├── plugins/                 # pluginy Android (ikony pór dnia, konfiguracja manifestu)
├── proxy/                   # opcjonalny serwer GTFS + obliczanie opóźnień z GPS
├── docs/screenshots/        # zrzuty ekranu z emulatora Android
├── src/
│   ├── components/          # karty tras, wyszukiwarka, HUD, modale (trasa pojazdu, odjazd, GTFS/API)
│   ├── data/                # statyczne grafy M1/M2 i głównych linii tramwajowych
│   ├── hooks/               # śledzenie GPS i postępu na trasie
│   ├── screens/             # NavigationScreen i WalkMapScreen
│   ├── services/            # OSRM, Overpass, Nominatim, WTP, GTFS SQLite, trasy pojazdów, routing
│   ├── utils/               # geo, GPX, storage, śledzenie, konfiguracja API, helpery nawigacji
│   ├── i18n.tsx             # tłumaczenia PL/EN
│   └── theme.ts             # kolory i typografia
└── tests/                   # testy jednostkowe, brzegowe i bezpieczeństwa (node:test)
```
