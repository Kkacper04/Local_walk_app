/**
 * App.tsx — Entry point for the LocalWalkApp circular route generator.
 *
 * Uses MapLibre GL with OpenStreetMap / CARTO basemap tiles,
 * OSRM public API for pedestrian & bicycle routing,
 * Overpass API for park/green-area & intersection snapping,
 * and trigonometric waypoint generation.
 */

import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { I18nProvider } from './src/i18n';
import { WalkMapScreen } from './src/screens/WalkMapScreen';

export default function App() {
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <WalkMapScreen />
      </I18nProvider>
    </SafeAreaProvider>
  );
}
