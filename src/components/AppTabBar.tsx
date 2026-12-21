/**
 * AppTabBar.tsx — Slim, safe-area-aware bottom tab bar (zero extra npm deps).
 * Switches between Nawigacja and Spacery with clean hairline separation.
 */

import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { useI18n } from '../i18n';

export type AppTabKey = 'navigation' | 'walks';

export const APP_TAB_BAR_BASE_HEIGHT = 54;

export function getAppTabBarHeight(bottomInset: number): number {
  return APP_TAB_BAR_BASE_HEIGHT + Math.max(bottomInset, 6);
}

export interface AppTabBarProps {
  activeTab: AppTabKey;
  onSelectTab: (tab: AppTabKey) => void;
  hidden?: boolean;
}

export function AppTabBar({ activeTab, onSelectTab, hidden = false }: AppTabBarProps) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();

  if (hidden) return null;

  const padBottom = Math.max(insets.bottom, 6);
  const tabs: {
    key: AppTabKey;
    label: string;
    icon: React.ComponentProps<typeof Feather>['name'];
  }[] = [
    { key: 'navigation', label: t.tabNavigation, icon: 'navigation' },
    { key: 'walks', label: t.tabWalks, icon: 'compass' },
  ];

  return (
    <View
      style={[
        styles.bar,
        {
          height: APP_TAB_BAR_BASE_HEIGHT + padBottom,
          paddingBottom: padBottom,
        },
      ]}
      accessibilityRole="tablist"
    >
      {tabs.map((tab) => {
        const isActive = activeTab === tab.key;
        return (
          <TouchableOpacity
            key={tab.key}
            style={styles.tabBtn}
            onPress={() => onSelectTab(tab.key)}
            activeOpacity={0.75}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: isActive }}
          >
            <View style={[styles.iconPill, isActive && styles.iconPillActive]}>
              <Feather
                name={tab.icon}
                size={18}
                color={isActive ? COLORS.accentLight : COLORS.textMuted}
              />
            </View>
            <Text
              style={[styles.label, isActive && styles.labelActive]}
              numberOfLines={1}
            >
              {tab.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: 'rgba(20, 23, 21, 0.97)',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.borderStrong,
    paddingTop: 4,
    paddingHorizontal: SPACING.xl,
    zIndex: 30,
  },
  tabBtn: {
    flex: 1,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  iconPill: {
    width: 44,
    height: 25,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPillActive: {
    backgroundColor: COLORS.accentSoft,
  },
  label: {
    fontSize: 10.5,
    color: COLORS.textMuted,
    ...FONTS.medium,
  },
  labelActive: {
    color: COLORS.accentLight,
    ...FONTS.semibold,
  },
});
