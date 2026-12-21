/**
 * DestinationSearchBar.tsx — Google Maps–style origin/destination header
 * with swap button, travel mode chips, and compact WTP alerts status pill.
 */

import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { useI18n } from '../i18n';
import type { TravelMode } from '../services/transitRouting';

export interface DestinationSearchBarProps {
  originLabel: string;
  originIsGps: boolean;
  destinationLabel: string | null;
  mode: TravelMode;
  isLightMap: boolean;
  activeAlertsCount: number;
  alertsOffline: boolean;
  alertsLoading: boolean;
  topOffset: number;
  onPressOrigin: () => void;
  onPressDestination: () => void;
  onClearDestination: () => void;
  onSwap: () => void;
  onModeChange: (mode: TravelMode) => void;
  onOpenAlerts: () => void;
}

export function DestinationSearchBar({
  originLabel,
  originIsGps,
  destinationLabel,
  mode,
  isLightMap,
  activeAlertsCount,
  alertsOffline,
  alertsLoading,
  topOffset,
  onPressOrigin,
  onPressDestination,
  onClearDestination,
  onSwap,
  onModeChange,
  onOpenAlerts,
}: DestinationSearchBarProps) {
  const { t } = useI18n();

  const modes: {
    key: TravelMode;
    label: string;
    icon: React.ComponentProps<typeof Ionicons>['name'];
  }[] = [
    { key: 'transit', label: t.navModeTransit, icon: 'train-outline' },
    { key: 'walking', label: t.navModeWalking, icon: 'walk-outline' },
    { key: 'cycling', label: t.navModeCycling, icon: 'bicycle-outline' },
    { key: 'driving', label: t.navModeDriving, icon: 'car-outline' },
  ];

  const surfaceStyle = isLightMap ? styles.surfaceLight : styles.surfaceDark;
  const textMain = isLightMap ? '#141615' : COLORS.textPrimary;
  const textSub = isLightMap ? '#5A615B' : COLORS.textMuted;
  const gpsAccent = isLightMap ? COLORS.accent : COLORS.accentLight;
  const hairline = isLightMap ? 'rgba(17, 19, 18, 0.10)' : COLORS.border;
  const alertDotColor =
    activeAlertsCount > 0
      ? COLORS.error
      : alertsOffline || alertsLoading
        ? COLORS.textMuted
        : COLORS.success;

  const canSwap = Boolean(destinationLabel);

  return (
    <View style={[styles.container, { top: topOffset }]} pointerEvents="box-none">
      <View style={[styles.card, surfaceStyle]}>
        <View style={styles.rail}>
          <View style={[styles.originDot, { borderColor: isLightMap ? '#FFFFFF' : COLORS.bgSecondary }]} />
          <View style={[styles.connectorLine, { backgroundColor: hairline }]} />
          <Feather name="map-pin" size={14} color={COLORS.route} />
        </View>

        <View style={styles.fieldsCol}>
          <TouchableOpacity
            style={[styles.fieldRow, { borderBottomColor: hairline, borderBottomWidth: 1 }]}
            onPress={onPressOrigin}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={t.navPickOrigin}
          >
            <Text
              style={[
                styles.fieldText,
                { color: originIsGps ? gpsAccent : textMain },
              ]}
              numberOfLines={1}
            >
              {originLabel}
            </Text>
            {originIsGps && (
              <Feather name="crosshair" size={13} color={gpsAccent} />
            )}
          </TouchableOpacity>

          <View style={styles.destRow}>
            <TouchableOpacity
              style={styles.destTouch}
              onPress={onPressDestination}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={t.navPickDestination}
            >
              <Text
                style={[
                  styles.fieldText,
                  destinationLabel ? { color: textMain } : { color: textSub },
                ]}
                numberOfLines={1}
              >
                {destinationLabel || t.navDestPlaceholder}
              </Text>
            </TouchableOpacity>
            {destinationLabel ? (
              <TouchableOpacity
                style={styles.clearBtn}
                onPress={onClearDestination}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={t.navClearDestination}
              >
                <Feather name="x-circle" size={16} color={textSub} />
              </TouchableOpacity>
            ) : (
              <Feather name="search" size={15} color={textSub} />
            )}
          </View>
        </View>

        <TouchableOpacity
          style={[
            styles.swapBtn,
            { borderLeftColor: hairline },
            !canSwap && styles.swapDisabled,
          ]}
          onPress={onSwap}
          disabled={!canSwap}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={t.navSwapLocations}
          accessibilityState={{ disabled: !canSwap }}
        >
          <Feather
            name="repeat"
            size={16}
            color={canSwap ? textMain : textSub}
            style={{ transform: [{ rotate: '90deg' }] }}
          />
        </TouchableOpacity>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipsRow}
        keyboardShouldPersistTaps="handled"
      >
        {modes.map((m) => {
          const active = mode === m.key;
          return (
            <TouchableOpacity
              key={m.key}
              style={[
                styles.modeChip,
                active ? styles.modeChipActive : surfaceStyle,
              ]}
              onPress={() => onModeChange(m.key)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={m.label}
              accessibilityState={{ selected: active }}
            >
              <Ionicons
                name={m.icon}
                size={15}
                color={active ? '#FFFFFF' : textMain}
              />
              <Text
                style={[
                  styles.modeChipText,
                  { color: active ? '#FFFFFF' : textMain },
                ]}
                numberOfLines={1}
              >
                {m.label}
              </Text>
            </TouchableOpacity>
          );
        })}

        <TouchableOpacity
          style={[styles.alertsChip, surfaceStyle]}
          onPress={onOpenAlerts}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel={t.navAlertsButton}
        >
          <View style={[styles.alertDot, { backgroundColor: alertDotColor }]} />
          <Text style={[styles.alertsChipText, { color: textMain }]} numberOfLines={1}>
            WTP{activeAlertsCount > 0 ? ` (${activeAlertsCount})` : ''}
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: SPACING.md,
    right: SPACING.md,
    zIndex: 12,
    gap: SPACING.sm,
  },
  surfaceDark: {
    backgroundColor: 'rgba(26, 29, 27, 0.94)',
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.34,
    shadowRadius: 10,
    elevation: 8,
  },
  surfaceLight: {
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(17, 19, 18, 0.10)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.16,
    shadowRadius: 8,
    elevation: 5,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.lg,
    paddingLeft: SPACING.md,
    overflow: 'hidden',
  },
  rail: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.sm,
    marginRight: SPACING.sm,
    width: 18,
  },
  originDot: {
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: COLORS.accentLight,
    borderWidth: 2,
  },
  connectorLine: {
    width: 1.5,
    height: 18,
    marginVertical: 3,
  },
  fieldsCol: {
    flex: 1,
    minWidth: 0,
  },
  fieldRow: {
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: SPACING.sm,
    gap: SPACING.xs,
  },
  destRow: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: SPACING.sm,
    gap: SPACING.xs,
  },
  destTouch: {
    flex: 1,
    height: '100%',
    justifyContent: 'center',
  },
  fieldText: {
    fontSize: 14,
    ...FONTS.medium,
    flexShrink: 1,
  },
  clearBtn: {
    minWidth: 28,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swapBtn: {
    width: 44,
    height: 86,
    alignItems: 'center',
    justifyContent: 'center',
    borderLeftWidth: 1,
  },
  swapDisabled: {
    opacity: 0.4,
  },
  chipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingRight: SPACING.md,
  },
  modeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 36,
    paddingHorizontal: 13,
    borderRadius: RADIUS.pill,
  },
  modeChipActive: {
    backgroundColor: COLORS.accent,
    borderWidth: 1,
    borderColor: COLORS.accentLight,
  },
  modeChipText: {
    fontSize: 13,
    ...FONTS.semibold,
  },
  alertsChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: RADIUS.pill,
  },
  alertDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  alertsChipText: {
    fontSize: 12,
    ...FONTS.semibold,
    fontVariant: ['tabular-nums'],
  },
});
