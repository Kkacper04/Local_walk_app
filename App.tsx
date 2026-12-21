/**
 * App.tsx — Entry point for the LocalWalkApp app.
 *
 * Hosts two tabs separated by a custom safe-area-aware bottom tab bar:
 * - Nawigacja (default): Google Maps–style Warsaw transit & multimodal routing
 * - Spacery: existing WalkLoop circular route generator
 *
 * Unmounts the inactive MapLibre screen cleanly to prevent Android GL surface
 * conflicts and conserve battery while keeping navigation draft state intact
 * (Spacery persists saved routes, history, language, and theme in AsyncStorage).
 */

import React, { useState, useCallback, useEffect } from 'react';
import { View, StyleSheet, AppState } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { I18nProvider } from './src/i18n';
import { WalkMapScreen } from './src/screens/WalkMapScreen';
import {
  NavigationScreen,
  type NavigationDraftState,
} from './src/screens/NavigationScreen';
import {
  AppTabBar,
  getAppTabBarHeight,
  type AppTabKey,
} from './src/components/AppTabBar';
import {
  DYNAMIC_ICONS_KEY,
  flushPendingDynamicIcon,
} from './src/utils/dynamicIcon';
import { COLORS } from './src/theme';

function AppShell() {
  const insets = useSafeAreaInsets();
  const [activeTab, setActiveTab] = useState<AppTabKey>('navigation');
  const [navTrackingActive, setNavTrackingActive] = useState(false);
  const [walksTrackingActive, setWalksTrackingActive] = useState(false);
  const [navDraft, setNavDraft] = useState<NavigationDraftState>({
    origin: null,
    destination: null,
    mode: 'transit',
    vehicleFilter: 'all',
    routes: [],
    selectedRouteId: null,
    detailsOpen: false,
  });

  // Safely flush dynamic-icon launcher alias changes only when app enters background
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background') {
        AsyncStorage.getItem(DYNAMIC_ICONS_KEY)
          .then((stored) =>
            flushPendingDynamicIcon(stored !== 'false', { appStateOverride: nextState })
          )
          .catch(() => {});
      }
    });
    return () => sub.remove();
  }, []);

  const hideTabBar =
    (activeTab === 'navigation' && navTrackingActive) ||
    (activeTab === 'walks' && walksTrackingActive);
  const tabBarHeight = hideTabBar ? 0 : getAppTabBarHeight(insets.bottom);

  const handleSelectTab = useCallback((tab: AppTabKey) => {
    setActiveTab(tab);
  }, []);

  return (
    <View style={styles.root}>
      {activeTab === 'navigation' ? (
        <NavigationScreen
          tabBarHeight={tabBarHeight}
          draftState={navDraft}
          onDraftStateChange={setNavDraft}
          onTrackingChange={setNavTrackingActive}
        />
      ) : (
        <WalkMapScreen
          tabBarHeight={tabBarHeight}
          onTrackingChange={setWalksTrackingActive}
        />
      )}

      <AppTabBar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        hidden={hideTabBar}
      />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <AppShell />
      </I18nProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bgPrimary,
  },
});
