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

U góry jest pasek `Dokąd jedziesz?` i przycisk komunikatów WTP z licznikiem aktywnych utrudnień. Po wybraniu celu możesz przełączać się między komunikacją miejską, pieszo, rowerem i autem oraz filtrować środki transportu (`Metro`, `Tramwaj`, `Autobus`, `SKM / WKD`).

Na mapie widać bieżące pozycje GPS autobusów i tramwajów w Warszawie pobierane z `mkuran.pl/gtfs/warsaw/vehicles.pb` (można je wyłączyć przyciskiem nad centrowaniem mapy). Kliknięcie pojazdu pokazuje numer linii, numer taborowy i czas ostatniego odświeżenia. Komunikaty WTP (metro, tramwaje, autobusy, SKM, WKD) są pobierane z REST API WTP z podziałem na aktywne i ostatnio zakończone.

W aplikacji nie ma wpisanych na sztywno godzin odjazdów ani szacowanych interwałów:

- **Bez proxy (`EXPO_PUBLIC_ZTM_PROXY_URL`):** aplikacja pokazuje pozycje pojazdów z `vehicles.pb`, zbliżające się pojazdy GPS w pobliżu przystanków (bez udawanych godzin rozkładowych) oraz trasy po statycznej sieci (`warsawMetro.ts`, `warsawTramNetwork.ts`, `WARSAW_RAIL_CORRIDORS`) z obsługą do 5 przesiadek.
- **Z lokalnym proxy (`proxy/`):** endpointy `/v1/departures` i `/v1/plan` zwracają odjazdy i trasy z pełnego rozkładu GTFS (router RAPTOR, 0–5 przesiadek) wraz z opóźnieniami wyliczonymi na podstawie pozycji GPS.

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
| [mkuran.pl](https://mkuran.pl/gtfs/warsaw/) | Pozycje GPS pojazdów (`vehicles.pb`) i archiwum GTFS (`warsaw.zip`, używane przez proxy) |
| `EXPO_PUBLIC_ZTM_PROXY_URL` | Opcjonalny serwer HTTPS z `proxy/` dla rozkładu GTFS, trasowania RAPTOR i opóźnień |

Wszystkie zapytania idą po HTTPS.

## Uruchomienie i testy

Wymagania: Node.js 18+ (testy używają `node:test`, a `proxy/` wymaga Node 22+), JDK 17+ i Android SDK.

```bash
npm install
npm test              # 108 testów jednostkowych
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
├── plugins/                 # pluginy Android (ikony pór dnia, konfiguracja manifestu)
├── proxy/                   # opcjonalny serwer GTFS + obliczanie opóźnień z GPS
├── docs/screenshots/        # zrzuty ekranu z emulatora Android
├── src/
│   ├── components/          # pasek zakładek, karty tras, HUD, wyszukiwarka, modale
│   ├── data/                # statyczne grafy M1/M2 i głównych linii tramwajowych
│   ├── hooks/               # śledzenie GPS i postępu na trasie
│   ├── screens/             # NavigationScreen i WalkMapScreen
│   ├── services/            # OSRM, Overpass, Nominatim, WTP, GTFS-RT, routing
│   ├── utils/               # geo, GPX, storage, śledzenie, helpery nawigacji
│   ├── i18n.tsx             # tłumaczenia PL/EN
│   └── theme.ts             # kolory i typografia
└── tests/                   # testy jednostkowe (node:test)
```
