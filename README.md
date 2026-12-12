# LocalWalkApp

<p align="center">
  <img src="assets/icon.png" alt="LocalWalkApp Icon" width="120" />
</p>

<p align="center">
  <strong>Darmowa aplikacja mobilna do generowania tras spacerowych i rowerowych w formie pętli.</strong><br/>
  <em>A free mobile app for generating circular walking & cycling routes.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/React_Native-0.81-blue?logo=react" alt="React Native 0.81" />
  <img src="https://img.shields.io/badge/Expo-54-000020?logo=expo" alt="Expo 54" />
  <img src="https://img.shields.io/badge/MapLibre_GL-11.2-orange?logo=maplibre" alt="MapLibre GL 11.2" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript" alt="TypeScript 5.9" />
  <img src="https://img.shields.io/badge/License-MIT-green" alt="License MIT" />
</p>

---

## Zrzuty ekranu / Screenshots

<p align="center">
  <img src="docs/screenshots/home-dark.png" alt="Dark map home screen" width="210" />
  <img src="docs/screenshots/options-light.png" alt="Light map with options drawer" width="210" />
  <img src="docs/screenshots/route-walk.png" alt="Generated walking loop route" width="210" />
  <img src="docs/screenshots/route-cycle.png" alt="Generated cycling green loop route" width="210" />
</p>

---

## Funkcje / Features

| 🇵🇱 Polski | 🇬🇧 English |
|---|---|
| Generowanie tras pętlowych (1–50 km) suwakiem oraz szybkimi chipami (`3 / 5 / 10 / 15 km`) | Loop route generation (1–50 km) with slider & quick distance chips (`3 / 5 / 10 / 15 km`) |
| Tryby aktywności: **Pieszo** i **Rower** | **Walk** and **Cycle** activity modes |
| **Tereny zielone** — preferowanie parków, lasów, ścieżek i dróg rowerowych (`cycleway` / `path` / `track`) | **Green routes** — favors parks, woods, footpaths, and `cycleway` / `path` / `track` networks |
| Wybór kierunku pętli (`N / E / S / W / Losowo`) | Loop direction selector (`N / E / S / W / Random`) |
| Ciemna i jasna mapa wektorowa (**OpenFreeMap** Dark & Liberty) z adaptacyjnymi kontrolkami i markerem startu | Dark & Light vector maps (**OpenFreeMap** Dark & Liberty) with adaptive controls & trailhead start marker |
| Zapisywanie, podgląd i zarządzanie trasami lokalnie (do 50 zapisanych tras) | Save, preview, and manage routes locally (up to 50 saved routes) |
| Interfejs Outdoor Cartographic z obsługą Safe Area / Edge-to-Edge | Outdoor Cartographic UI with Safe Area & Edge-to-Edge support |
| Dwujęzyczny interfejs (**PL / EN**) z automatycznym wykrywaniem języka urządzenia | Bilingual UI (**PL / EN**) with automatic device-locale detection & manual switcher |
| 100% darmowe — brak kluczy API i płatnych usług | 100% free — zero API keys or paid services |

---

## Stack technologiczny / Tech Stack

- **React Native** 0.81 + **Expo** 54
- **MapLibre GL Native** (`@maplibre/maplibre-react-native` 11.2) — darmowe wektorowe style mapowe **OpenFreeMap** (Dark & Liberty)
- **OSRM** — otwarty routing pieszy i rowerowy (`routing.openstreetmap.de`)
- **Overpass API** — dane o terenach zielonych, parkach, ścieżkach i skrzyżowaniach z OpenStreetMap
- **TypeScript** 5.9
- **react-native-safe-area-context** — obsługa wycięć ekranu i pasków nawigacji Edge-to-Edge
- **AsyncStorage** — lokalne zapisywanie tras, motywu mapy i wybranego języka

> **Brak kluczy API / No API Keys Required** — aplikacja nie wymaga żadnych kluczy, tokenów ani płatnych kont. Wszystkie użyte usługi mapowe i routingowe są publiczne i otwarte.

---

## Instalacja / Installation

### Wymagania / Prerequisites

- [Node.js](https://nodejs.org/) v18+
- [npm](https://www.npmjs.com/) lub [yarn](https://yarnpkg.com/)
- [Android Studio](https://developer.android.com/studio) (Android SDK, emulator lub urządzenie fizyczne)
- [Java JDK 17+](https://adoptium.net/)

### Kroki / Steps

1. **Sklonuj repozytorium / Clone the repo:**
   ```bash
   git clone https://github.com/Kkacper04/Local_walk_app.git
   cd Local_walk_app
   ```

2. **Zainstaluj zależności / Install dependencies:**
   ```bash
   npm install
   ```

3. **Zbuduj i uruchom na Androidzie / Build & run on Android:**
   ```bash
   npx expo run:android
   ```

   Opcjonalnie wygeneruj czystą konfigurację natywną lub release APK / Optionally prebuild or build a release APK:
   ```bash
   npx expo prebuild --platform android
   cd android
   ./gradlew assembleRelease
   ```
   Gotowy plik APK znajdziesz w / The APK will be at:
   ```text
   android/app/build/outputs/apk/release/app-release.apk
   ```

---

## Struktura projektu / Project Structure

```text
Local_walk_app/
├── App.tsx                          # Punkt wejściowy z SafeAreaProvider i I18nProvider / Entry point
├── index.ts                         # Rejestracja komponentu / Component registration
├── app.json                         # Konfiguracja Expo / Expo config
├── package.json                     # Zależności / Dependencies
├── tsconfig.json                    # Konfiguracja TypeScript
├── assets/                          # Ikony i splash screen
│   ├── icon.png
│   ├── adaptive-icon.png
│   └── splash-icon.png
├── docs/
│   └── screenshots/                 # Zrzuty ekranu do dokumentacji / App screenshots
│       ├── home-dark.png
│       ├── options-light.png
│       ├── route-walk.png
│       └── route-cycle.png
├── src/
│   ├── i18n.tsx                     # System tłumaczeń (PL/EN) i formatowanie czasu / Translations & duration helper
│   ├── theme.ts                     # Paleta Outdoor Cartographic / Design tokens
│   ├── components/
│   │   ├── BottomPanel.tsx          # Wysuwany panel sterowania, chipy dystansu i lista tras / Control sheet
│   │   ├── DirectionSelector.tsx    # Segmentowy wybór kierunku pętli / Loop direction segmented control
│   │   └── RouteInfoBanner.tsx      # Pasek statystyk dystansu i czasu / Route metrics bar
│   ├── screens/
│   │   └── WalkMapScreen.tsx        # Główny ekran mapy, GPS i logika generowania pętli / Main map screen
│   ├── services/
│   │   ├── osrm.ts                  # Klient OSRM (routing pieszy/rowerowy i timeouty) / OSRM client
│   │   └── overpass.ts              # Klient Overpass API (parki, ścieżki, skrzyżowania) / Overpass client
│   └── utils/
│       ├── geo.ts                   # Obliczenia geometryczne i wykrywanie nakładania tras / Geo math
│       ├── darkMapStyle.json        # Zapasowy styl ciemny / Fallback dark raster style
│       └── colorfulMapStyle.json    # Zapasowy styl jasny / Fallback light raster style
└── android/                         # Natywny projekt Android (generowany lokalnie przez prebuild) / Native Android project (generated locally via prebuild)
```

---

## Użyte API / APIs Used

| Usługa / Service | Cel / Purpose |
|---|---|
| [OpenFreeMap](https://openfreemap.org) | Wektorowe style mapowe Dark i Liberty (`tiles.openfreemap.org`, bez klucza API) / Vector map styles |
| [OSRM Demo](https://routing.openstreetmap.de) | Routing pieszy i rowerowy (`routed-foot`, `routed-bike`) / Pedestrian & bicycle routing |
| [Overpass API](https://overpass-api.de) | Dane o parkach, terenach zielonych, ścieżkach rowerowych i skrzyżowaniach / Parks, greenways & intersections |

---

## Języki / Languages

Aplikacja automatycznie wykrywa język urządzenia przy starcie i pozwala przełączać go w panelu **Opcje / Options**:
- 🇵🇱 **Polski (PL)**
- 🇬🇧 **English (EN)**

Wybór języka oraz motywu mapy jest zapisywany lokalnie w `AsyncStorage`.

---

## Licencja / License

Projekt udostępniony na licencji **MIT** / Released under the **MIT** License.

---

<p align="center">
  Made with ❤️ using React Native, MapLibre & OpenStreetMap
</p>
