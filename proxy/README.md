# Lokalny serwer proxy opóźnień ZTM / WTP

Lekki serwer oparty wyłącznie na wbudowanych modułach Node.js 22+ (`node:http`, `node:zlib`), bez dodatkowych zależności. Łączy pozycje GPS na żywo z Warszawy z rozkładem GTFS i oblicza realne opóźnienia pojazdów (`early` / `on_time` / `delayed`).

## Uruchomienie (bez klucza API)

```bash
node proxy/ztm-delay-server.mjs
```

Domyślnie nasłuchuje na `http://127.0.0.1:8787` i pobiera żywy strumień `https://mkuran.pl/gtfs/warsaw/vehicles.pb` (maks. raz na 15 s).

Aby włączyć dopasowanie opóźnień do statycznego rozkładu GTFS:

```bash
# Pobierz i załaduj archiwum GTFS w tle (https://mkuran.pl/gtfs/warsaw.zip):
LOAD_GTFS=1 node proxy/ztm-delay-server.mjs

# Lub wskaż lokalny plik ZIP:
GTFS_ZIP_PATH=./warsaw.zip node proxy/ztm-delay-server.mjs
```

## Opcjonalny klucz `api.um.warszawa.pl`

Serwer może korzystać z własnego, darmowego klucza z Urzędu m.st. Warszawy przekazanego wyłącznie zmienną środowiskową:

```bash
WARSAW_UM_API_KEY=twoj_klucz LOAD_GTFS=1 node proxy/ztm-delay-server.mjs
```

Klucz nigdy nie jest logowany ani zwracany przez API.

## Podłączenie do aplikacji mobilnej

Ustaw adres HTTPS swojego proxy (np. przez tunel lub własny hosting):

```bash
EXPO_PUBLIC_ZTM_PROXY_URL=https://twoj-proxy.example.com npx expo start
```

Aplikacja automatycznie wykryje proxy i zacznie wyświetlać realne opóźnienia (`delayMinutes`, `status`) na odjazdach i pojazdach. Bez proxy aplikacja nadal pokazuje żywe pozycje GPS pojazdów z `vehicles.pb` (bez obliczonych opóźnień).

## Endpointy

- `GET /health` — stan serwera, liczba żywych pojazdów, stan załadowanego GTFS.
- `GET /v1/vehicles?line=175&vehicleType=bus&lat=52.23&lon=21.01&radiusKm=5&limit=120` — pozycje GPS na żywo (z opóźnieniem, gdy GTFS jest załadowany).
- `GET /v1/departures?stopId=...&lines=175,517&limit=6` — rzeczywiste odjazdy z GTFS `stop_times` + żywe korekty opóźnień GPS.
- `GET /v1/plan?fromLat=...&fromLon=...&toLat=...&toLon=...&mode=transit&types=metro,tram&departureMs=...&maxOptions=6&maxTransfers=5` — routing RAPTOR (0–5 przesiadek) na pełnym rozkładzie GTFS z żywymi opóźnieniami.

## Atrybucja danych

Dane udostępniane na podstawie: **Miasto Stołeczne Warszawa** (`https://api.um.warszawa.pl`), **ZTM / WTP Warszawa**, **mkuran.pl** oraz **OpenStreetMap contributors**.
