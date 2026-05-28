/**
 * App.tsx — Entry point for the WalkLoop walking loop generator.
 *
 * A 100% free mobile app that generates circular walking routes using:
 * - react-native-maps (Apple Maps on iOS, OSM tiles on Android)
 * - OSRM public API for pedestrian routing
 * - Trigonometric calculations for loop waypoint generation
 *
 * No paid APIs (Google Maps, etc.) are used.
 */

import React from 'react';
import { I18nProvider } from './src/i18n';
import { WalkMapScreen } from './src/screens/WalkMapScreen';

export default function App() {
  return (
    <I18nProvider>
      <WalkMapScreen />
    </I18nProvider>
  );
}
