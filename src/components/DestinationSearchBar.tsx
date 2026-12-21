/**
 * DestinationSearchBar.tsx — Google Maps–style origin/destination header
 * with swap button, full-width 4-mode row (zero clipping on 360dp+ screens),
 * always-visible WTP alerts pill, and transit vehicle filter chips.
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
import {
  TRANSIT_VEHICLE_FILTERS,
  type TransitVehicleFilter,
} from '../utils/navigationHelpers';

export interface DestinationSearchBarProps {
  originLabel: string;
  originIsGps: boolean;
  destinationLabel: string | null;
  mode: TravelMode;
  vehicleFilter: TransitVehicleFilter;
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
  onVehicleFilterChange: (filter: TransitVehicleFilter) => void;
  onOpenAlerts: () => void;
  onHeightChange?: (height: number) => void;
}

export function DestinationSearchBar({
  originLabel,
  originIsGps,
  destinationLabel,
  mode,
  vehicleFilter,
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
  onVehicleFilterChange,
  onOpenAlerts,
  onHeightChange,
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

  const filterLabels: Record<TransitVehicleFilter, string> = {
    all: t.navFilterAll,
    metro: t.navFilterMetro,
    tram: t.navFilterTram,
    bus: t.navFilterBus,
    rail: t.navFilterRail,
  };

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
    <View
      style={[styles.container, { top: topOffset }]}
      pointerEvents="box-none"
      onLayout={(e) => {
        const h = Math.round(e.nativeEvent.layout.height);
        if (h > 0) onHeightChange?.(h);
      }}
    >
      <View style={[styles.card, surfaceStyle]}>
        <View style={styles.rail}>
          <View
            style={[
              styles.originDot,
              { borderColor: isLightMap ? '#FFFFFF' : COLORS.bgSecondary },
            ]}
          />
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

        <View style={[styles.rightRail, { borderLeftColor: hairline }]}>
          <TouchableOpacity
            style={[styles.rightRailBtn, !canSwap && styles.swapDisabled]}
            onPress={onSwap}
            disabled={!canSwap}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={t.navSwapLocations}
            accessibilityState={{ disabled: !canSwap }}
          >
            <Feather
              name="repeat"
              size={15}
              color={canSwap ? textMain : textSub}
              style={{ transform: [{ rotate: '90deg' }] }}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.rightRailBtn, styles.alertRailBtn, { borderTopColor: hairline }]}
            onPress={onOpenAlerts}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel={t.navAlertsButton}
          >
            <View style={styles.alertIconWrap}>
              <Feather name="bell" size={14} color={textMain} />
              <View style={[styles.alertMiniDot, { backgroundColor: alertDotColor }]} />
            </View>
            {activeAlertsCount > 0 && (
              <Text style={[styles.alertCountText, { color: COLORS.error }]} numberOfLines={1}>
                {activeAlertsCount}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </View>

      {/* Non-scrolling full-width 4-mode row: zero clipping on 360dp+ phones */}
      <View style={[styles.modeBar, surfaceStyle]}>
        {modes.map((m) => {
          const active = mode === m.key;
          return (
            <TouchableOpacity
              key={m.key}
              style={[styles.modeChip, active && styles.modeChipActive]}
              onPress={() => onModeChange(m.key)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={m.label}
              accessibilityState={{ selected: active }}
            >
              <Ionicons
                name={m.icon}
                size={14}
                color={active ? '#FFFFFF' : textMain}
              />
              <Text
                style={[
                  styles.modeChipText,
                  { color: active ? '#FFFFFF' : textMain },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.78}
              >
                {m.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Warsaw public transit vehicle filter chips */}
      {mode === 'transit' && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
          keyboardShouldPersistTaps="handled"
        >
          {TRANSIT_VEHICLE_FILTERS.map((filterKey) => {
            const selected = vehicleFilter === filterKey;
            return (
              <TouchableOpacity
                key={filterKey}
                style={[
                  styles.filterChip,
                  selected ? styles.filterChipActive : surfaceStyle,
                ]}
                onPress={() => onVehicleFilterChange(filterKey)}
                activeOpacity={0.78}
                accessibilityRole="button"
                accessibilityLabel={filterLabels[filterKey]}
                accessibilityState={{ selected }}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    { color: selected ? '#FFFFFF' : textMain },
                  ]}
                  numberOfLines={1}
                >
                  {filterLabels[filterKey]}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: SPACING.md,
    right: SPACING.md,
    zIndex: 12,
    gap: 6,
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
    height: 41,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: SPACING.sm,
    gap: SPACING.xs,
  },
  destRow: {
    height: 43,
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
  rightRail: {
    width: 44,
    borderLeftWidth: 1,
  },
  rightRailBtn: {
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertRailBtn: {
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: 2,
  },
  alertIconWrap: {
    position: 'relative',
  },
  alertMiniDot: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  alertCountText: {
    fontSize: 10,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  swapDisabled: {
    opacity: 0.4,
  },
  modeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.pill,
    padding: 3,
    gap: 2,
  },
  modeChip: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 32,
    paddingHorizontal: 6,
    borderRadius: RADIUS.pill,
  },
  modeChipActive: {
    backgroundColor: COLORS.accent,
  },
  modeChipText: {
    fontSize: 12,
    ...FONTS.semibold,
    flexShrink: 1,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: SPACING.md,
  },
  filterChip: {
    height: 28,
    paddingHorizontal: 11,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipActive: {
    backgroundColor: COLORS.bgSegmentActive,
    borderWidth: 1,
    borderColor: COLORS.accentLight,
  },
  filterChipText: {
    fontSize: 11,
    ...FONTS.semibold,
  },
});
