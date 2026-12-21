# Serwer proxy GTFS i opóźnień

Prosty serwer HTTP oparty wyłącznie na wbudowanych modułach Node.js 22+ (`node:http`, `node:https`, `node:zlib`), bez dodatkowych paczek. Łączy pozycje GPS warszawskich autobusów i tramwajów ze statycznym rozkładem GTFS, wylicza opóźnienia i udostępnia routing RAPTOR (0–5 przesiadek).

## Uruchomienie

Sama warstwa pozycji GPS (bez klucza API, domyślnie na `http://127.0.0.1:8787`):

```bash
node proxy/ztm-delay-server.mjs
```

Z załadowaniem pełnego rozkładu GTFS (`https://mkuran.pl/gtfs/warsaw.zip`):

```bash
LOAD_GTFS=1 node proxy/ztm-delay-server.mjs
```

Możesz też podać lokalny plik ZIP zamiast pobierania go przy starcie:

```bash
GTFS_ZIP_PATH=./warsaw.zip node proxy/ztm-delay-server.mjs
```

## Zmienne środowiskowe

- `HOST` (domyślnie `127.0.0.1`) i `PORT` (domyślnie `8787`) — adres nasłuchiwania.
- `LOAD_GTFS=1` lub `GTFS_ZIP_PATH` — włącza odjazdy z `stop_times`, obliczanie opóźnień i `/v1/plan`.
- `WARSAW_UM_API_KEY` — opcjonalny własny klucz z `api.um.warszawa.pl`; gdy brak, serwer używa `https://mkuran.pl/gtfs/warsaw/vehicles.pb` (odświeżanego nie częściej niż co 15 s). Klucz nie jest logowany ani zwracany w odpowiedziach.
- `CORS_ORIGIN` (domyślnie `*`) — nagłówek `Access-Control-Allow-Origin`.

## Endpointy

- `GET /health` — stan serwera, liczba pojazdów, dopasowanych opóźnień i załadowanych kursów GTFS.
- `GET /v1/vehicles` — pozycje GPS z opóźnieniami (jeśli załadowano GTFS). Parametry: `line`, `vehicleType`, `lat`, `lon`, `radiusKm` (domyślnie `5`), `limit` (domyślnie `150`, maks. `500`).
- `GET /v1/departures` — odjazdy z GTFS `stop_times` skorygowane o opóźnienia z GPS. Parametry: `stopId` (wymagany), `lines` (lista po przecinku), `limit` (domyślnie `6`, maks. `20`).
- `GET /v1/plan` — wyszukiwanie tras RAPTOR na rozkładzie GTFS z uwzględnieniem opóźnień. Parametry: `fromLat`, `fromLon`, `toLat`, `toLon`, `mode` (`transit`), `types` (np. `metro,tram`), `departureMs`, `maxOptions` (domyślnie `6`, maks. `8`), `maxTransfers` (`0..5`, domyślnie `5`).

## Podłączenie do aplikacji

Wystaw serwer po HTTPS i przekaż jego adres przy uruchomieniu lub budowaniu aplikacji:

```bash
EXPO_PUBLIC_ZTM_PROXY_URL=https://twoje-proxy.example.com npx expo start
```

## Źródła danych

Dane pochodzą z zasobów **Miasta Stołecznego Warszawy** (`https://api.um.warszawa.pl`), **ZTM / WTP Warszawa**, **mkuran.pl** oraz **OpenStreetMap contributors**.
