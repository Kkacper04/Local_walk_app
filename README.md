# LocalWalkApp

<p align="center">
  <img src="assets/icon.png" alt="LocalWalkApp Icon" width="120" />
</p>

<p align="center">
  <strong>Darmowa aplikacja mobilna do generowania tras spacerowych i rowerowych w formie pętli.</strong><br/>
  <em>A free mobile app for generating circular walking & cycling routes.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/React_Native-0.81-blue?logo=react" />
  <img src="https://img.shields.io/badge/Expo-54-000020?logo=expo" />
  <img src="https://img.shields.io/badge/MapLibre_GL-11.2-orange?logo=maplibre" />
  <img src="https://img.shields.io/badge/License-MIT-green" />
</p>

---

## Funkcje / Features

| 🇵🇱 Polski | 🇬🇧 English |
|---|---|
| Generowanie tras pętlowych (1–50 km) | Loop route generation (1–50 km) |
| Tryb pieszy i rowerowy | Walking & cycling modes |
| Preferowanie terenów zielonych i parków | Prefer parks & green areas |
| Wybór kierunku pętli (N/E/S/W/losowy) | Loop direction selector (N/E/S/W/random) |
| Zapisywanie i zarządzanie trasami | Save & manage routes |
| Ciemny motyw z kolorową mapą | Dark theme with colorful map |
| Dwujęzyczny interfejs (PL/EN) | Bilingual interface (PL/EN) |
| 100% darmowe — brak płatnych API | 100% free — no paid APIs |

---

##  Stack technologiczny / Tech Stack

- **React Native** 0.81 + **Expo** 54
- **MapLibre GL Native** — darmowe kafelki mapowe (CARTO)
- **OSRM** — darmowy routing pieszych i rowerowy (routing.openstreetmap.de)
- **Overpass API** — dane o terenach zielonych z OpenStreetMap
- **TypeScript** 5.9
- **AsyncStorage** — lokalne przechowywanie ustawień i tras

>  **Brak kluczy API** — aplikacja nie wymaga żadnych kluczy, tokenów ani kont developerskich. Wszystkie usługi są w pełni otwarte i darmowe.

---

##  Instalacja / Installation

### Wymagania / Prerequisites

- [Node.js](https://nodejs.org/) v18+
- [npm](https://www.npmjs.com/) lub [yarn](https://yarnpkg.com/)
- [Android Studio](https://developer.android.com/studio) (Android SDK, emulator lub urządzenie fizyczne)
- [Java JDK 17](https://adoptium.net/)

### Kroki / Steps

1. **Sklonuj repozytorium / Clone the repo:**
   ```bash
   git clone https://github.com/<your-username>/LocalWalkApp.git
   cd LocalWalkApp
   ```

2. **Zainstaluj zależności / Install dependencies:**
   ```bash
   npm install
   ```

3. **Prebuild natywnych projektów / Prebuild native projects:**
   ```bash
   npx expo prebuild
   ```

4. **Uruchom na Androidzie / Run on Android:**
   ```bash
   npx expo run:android
   ```

   Lub zbuduj release APK / Or build a release APK:
   ```bash
   cd android
   ./gradlew assembleRelease
   ```
   Gotowy plik APK znajdziesz w / The APK will be at:
   ```
   android/app/build/outputs/apk/release/app-release.apk
   ```

---

## Struktura projektu / Project Structure

```
LocalWalkApp/
├── App.tsx                  # Punkt wejściowy / Entry point
├── index.ts                 # Rejestracja komponentu / Component registration
├── app.json                 # Konfiguracja Expo / Expo config
├── package.json             # Zależności / Dependencies
├── tsconfig.json            # Konfiguracja TypeScript
├── assets/                  # Ikony i splash screen
│   ├── icon.png
│   ├── adaptive-icon.png
│   └── splash-icon.png
├── src/
│   ├── i18n.tsx             # System tłumaczeń (PL/EN)
│   ├── theme.ts             # Kolory, czcionki, spacing
│   ├── components/
│   │   ├── BottomPanel.tsx   # Panel ustawień i akcji
│   │   ├── DirectionSelector.tsx  # Wybór kierunku pętli
│   │   └── RouteInfoBanner.tsx    # Informacje o trasie
│   ├── screens/
│   │   └── WalkMapScreen.tsx # Główny ekran z mapą
│   ├── services/
│   │   ├── osrm.ts          # Klient OSRM (routing)
│   │   └── overpass.ts      # Klient Overpass API (tereny zielone)
│   └── utils/
│       ├── geo.ts           # Obliczenia geometryczne
│       └── colorfulMapStyle.json  # Styl mapy MapLibre
└── android/                 # Natywny projekt Android
```

---

##  Użyte API / APIs Used

| Usługa / Service | Cel / Purpose 
|---|---|
| [CARTO Basemaps](https://carto.com/basemaps) | Kafelki mapowe / Map tiles 
| [OSRM Demo](https://routing.openstreetmap.de) | Routing pieszych/rowerowy 
| [Overpass API](https://overpass-api.de) | Dane o parkach/zieleni 
---

## 🌐 Języki / Languages

Aplikacja obsługuje dwa języki, przełączane w ustawieniach:
- 🇵🇱 **Polski** (domyślny)
- 🇬🇧 **English**

Wybór języka jest zapisywany lokalnie i zapamiętywany między uruchomieniami.

---

## Licencja / License

Ten projekt jest udostępniony na licencji [MIT](LICENSE).

---

<p align="center">
  Made with ❤️ using React Native, MapLibre & OpenStreetMap
</p>
