/**
 * DestinationSearchBar.tsx — Sleek Google Maps–style top search bar.
 *
 * - Home state (no destination): single floating search pill ("Dokąd jedziesz?")
 *   + separate 48×48 floating WTP alerts button with clean corner count badge.
 * - Route state (destination chosen): compact single-surface origin/destination
 *   card, soft borderless 4-mode switcher, and airy transit vehicle filter chips.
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
import type { TravelMode, TransitRoutePreference } from '../services/transitRouting';
import {
  LIVE_MAP_FILTERS,
  TRANSIT_VEHICLE_FILTERS,
  type TransitVehicleFilter,
} from '../utils/navigationHelpers';
import { TransitIcon3D, type TransitIcon3DKind } from './TransitIcon3D';
import { formatDepartureChipLabel } from './DepartureTimeModal';

const TRANSFER_OPTIONS: { value: number; key: 'direct' | 'max1' | 'max2' | 'any' }[] = [
  { value: 0, key: 'direct' },
  { value: 1, key: 'max1' },
  { value: 2, key: 'max2' },
  { value: 5, key: 'any' },
];

const FILTER_3D_ICON: Partial<Record<TransitVehicleFilter, TransitIcon3DKind>> = {
  metro: 'metro',
  tram: 'tram',
  bus: 'bus',
};

export interface DestinationSearchBarProps {
  originLabel: string;
  originIsGps: boolean;
  destinationLabel: string | null;
  mode: TravelMode;
  vehicleFilter: TransitVehicleFilter;
  maxTransfers?: number;
  routePreference?: TransitRoutePreference;
  departureTimeMs?: number | null;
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
  onMaxTransfersChange?: (value: number) => void;
  onRoutePreferenceChange?: (pref: TransitRoutePreference) => void;
  onPressDepartureTime?: () => void;
  onOpenAlerts: () => void;
  onHeightChange?: (height: number) => void;
  liveVehiclesEnabled?: boolean;
  onToggleLiveVehicles?: () => void;
  liveVehiclesCount?: number;
  metroHasIssue?: boolean;
}

export function DestinationSearchBar({
  originLabel,
  originIsGps,
  destinationLabel,
  mode,
  vehicleFilter,
  maxTransfers = 5,
  routePreference = 'fastest',
  departureTimeMs = null,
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
  onMaxTransfersChange,
  onRoutePreferenceChange,
  onPressDepartureTime,
  onOpenAlerts,
  onHeightChange,
  liveVehiclesEnabled = false,
  onToggleLiveVehicles,
  liveVehiclesCount = 0,
  metroHasIssue = false,
}: DestinationSearchBarProps) {
  const { t, language } = useI18n();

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
  const surfaceBg = isLightMap ? 'rgba(255, 255, 255, 0.96)' : '#1C1F1D';
  const textMain = isLightMap ? '#141615' : COLORS.textPrimary;
  const textSub = isLightMap ? '#5A615B' : COLORS.textMuted;
  const gpsAccent = isLightMap ? COLORS.accent : COLORS.accentLight;
  const hairline = isLightMap ? 'rgba(17, 19, 18, 0.09)' : 'rgba(255, 255, 255, 0.07)';
  const alertDotColor =
    activeAlertsCount > 0
      ? COLORS.error
      : alertsOffline || alertsLoading
        ? COLORS.textMuted
        : COLORS.success;

  const renderAlertsFab = (size: number) => (
    <TouchableOpacity
      style={[
        styles.alertsFab,
        surfaceStyle,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
        },
      ]}
      onPress={onOpenAlerts}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={
        activeAlertsCount > 0
          ? `${t.navAlertsButton} (${activeAlertsCount})`
          : t.navAlertsButton
      }
    >
      <Feather name="bell" size={18} color={textMain} />
      {activeAlertsCount > 0 ? (
        <View
          style={[
            styles.badgeCount,
            { backgroundColor: COLORS.error, borderColor: surfaceBg },
          ]}
        >
          <Text style={styles.badgeCountText} numberOfLines={1}>
            {activeAlertsCount > 9 ? '9+' : String(activeAlertsCount)}
          </Text>
        </View>
      ) : (
        <View
          style={[
            styles.badgeDot,
            { backgroundColor: alertDotColor, borderColor: surfaceBg },
          ]}
        />
      )}
    </TouchableOpacity>
  );

  // Home state: sleek single floating Google Maps–style pill + circular alerts button
  // + compact Live Vehicles mode filter strip directly beneath
  if (!destinationLabel) {
    return (
      <View
        style={[styles.container, { top: topOffset }]}
        pointerEvents="box-none"
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (h > 0) onHeightChange?.(h);
        }}
      >
        <View style={styles.homeRow}>
          <TouchableOpacity
            style={[styles.homePill, surfaceStyle]}
            onPress={onPressDestination}
            activeOpacity={0.82}
            accessibilityRole="button"
            accessibilityLabel={t.navPickDestination}
          >
            <Feather name="search" size={18} color={gpsAccent} />
            <Text style={[styles.homePillText, { color: textMain }]} numberOfLines={1}>
              {t.navDestPlaceholder}
            </Text>
          </TouchableOpacity>
          {renderAlertsFab(48)}
        </View>

        {mode === 'transit' && onToggleLiveVehicles && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
            keyboardShouldPersistTaps="handled"
          >
            <TouchableOpacity
              style={[
                styles.liveToggleChip,
                liveVehiclesEnabled
                  ? styles.liveToggleChipActive
                  : {
                      backgroundColor: isLightMap
                        ? 'rgba(255, 255, 255, 0.92)'
                        : 'rgba(28, 31, 29, 0.90)',
                    },
              ]}
              onPress={onToggleLiveVehicles}
              activeOpacity={0.8}
              hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
              accessibilityRole="button"
              accessibilityLabel={t.navLiveVehiclesToggle}
              accessibilityState={{ selected: liveVehiclesEnabled }}
            >
              <View
                style={[
                  styles.liveStatusDot,
                  {
                    backgroundColor: liveVehiclesEnabled ? COLORS.accentLight : textSub,
                  },
                ]}
              />
              <Text
                style={[
                  styles.filterChipText,
                  { color: liveVehiclesEnabled ? '#FFFFFF' : textMain },
                ]}
                numberOfLines={1}
              >
                {liveVehiclesEnabled && liveVehiclesCount > 0 && vehicleFilter !== 'metro'
                  ? `${t.navLiveBarLabel} · ${liveVehiclesCount}`
                  : t.navLiveBarLabel}
              </Text>
            </TouchableOpacity>

            {liveVehiclesEnabled &&
              LIVE_MAP_FILTERS.map((filterKey) => {
                const selected = vehicleFilter === filterKey;
                const iconKind = FILTER_3D_ICON[filterKey];
                return (
                  <TouchableOpacity
                    key={filterKey}
                    style={[
                      styles.filterChip,
                      selected
                        ? styles.filterChipActive
                        : {
                            backgroundColor: isLightMap
                              ? 'rgba(255, 255, 255, 0.92)'
                              : 'rgba(28, 31, 29, 0.90)',
                          },
                    ]}
                    onPress={() => onVehicleFilterChange(filterKey)}
                    activeOpacity={0.78}
                    hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                    accessibilityRole="button"
                    accessibilityLabel={filterLabels[filterKey]}
                    accessibilityState={{ selected }}
                  >
                    {iconKind && <TransitIcon3D kind={iconKind} size={15} />}
                    <Text
                      style={[
                        styles.filterChipText,
                        { color: selected ? '#FFFFFF' : textMain },
                      ]}
                      numberOfLines={1}
                    >
                      {filterLabels[filterKey]}
                    </Text>
                    {filterKey === 'metro' && (
                      <View
                        style={[
                          styles.liveStatusDot,
                          {
                            backgroundColor: metroHasIssue ? COLORS.error : '#2E9E5B',
                          },
                        ]}
                      />
                    )}
                  </TouchableOpacity>
                );
              })}
          </ScrollView>
        )}
      </View>
    );
  }

  // Active route state: compact single surface + soft pill modes + airy transit filters
  return (
    <View
      style={[styles.container, { top: topOffset }]}
      pointerEvents="box-none"
      onLayout={(e) => {
        const h = Math.round(e.nativeEvent.layout.height);
        if (h > 0) onHeightChange?.(h);
      }}
    >
      <View style={styles.activeTopRow}>
        <View style={[styles.card, surfaceStyle]}>
          <View style={styles.rail}>
            <View style={[styles.originDot, { backgroundColor: gpsAccent }]} />
            <View style={[styles.connectorLine, { backgroundColor: hairline }]} />
            <View style={styles.destDot} />
          </View>

          <View style={styles.fieldsCol}>
            <TouchableOpacity
              style={[
                styles.fieldRow,
                { borderBottomColor: hairline, borderBottomWidth: StyleSheet.hairlineWidth },
              ]}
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
                  style={[styles.fieldText, styles.destFieldText, { color: textMain }]}
                  numberOfLines={1}
                >
                  {destinationLabel}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.clearBtn}
                onPress={onClearDestination}
                hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                accessibilityRole="button"
                accessibilityLabel={t.navClearDestination}
              >
                <Feather name="x" size={16} color={textSub} />
              </TouchableOpacity>
            </View>
          </View>

          <TouchableOpacity
            style={styles.swapBtn}
            onPress={onSwap}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={t.navSwapLocations}
          >
            <Feather
              name="repeat"
              size={15}
              color={textSub}
              style={{ transform: [{ rotate: '90deg' }] }}
            />
          </TouchableOpacity>
        </View>

        {renderAlertsFab(44)}
      </View>

      {/* Soft borderless 4-mode switcher */}
      <View
        style={[
          styles.modeBar,
          {
            backgroundColor: isLightMap
              ? 'rgba(255, 255, 255, 0.92)'
              : 'rgba(26, 29, 27, 0.90)',
          },
        ]}
      >
        {modes.map((m) => {
          const active = mode === m.key;
          return (
            <TouchableOpacity
              key={m.key}
              style={[styles.modeChip, active && styles.modeChipActive]}
              onPress={() => onModeChange(m.key)}
              activeOpacity={0.8}
              hitSlop={{ top: 7, bottom: 7, left: 2, right: 2 }}
              accessibilityRole="button"
              accessibilityLabel={m.label}
              accessibilityState={{ selected: active }}
            >
              <Ionicons
                name={m.icon}
                size={14}
                color={active ? '#FFFFFF' : textSub}
              />
              <Text
                style={[
                  styles.modeChipText,
                  { color: active ? '#FFFFFF' : textMain },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.76}
              >
                {m.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Airy horizontal transit vehicle filter chips with Blender 3D icons */}
      {mode === 'transit' && (
        <>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
            keyboardShouldPersistTaps="handled"
          >
            {onPressDepartureTime && (
              <TouchableOpacity
                style={[
                  styles.filterChip,
                  departureTimeMs !== null
                    ? styles.filterChipActive
                    : {
                        backgroundColor: isLightMap
                          ? 'rgba(255, 255, 255, 0.90)'
                          : 'rgba(28, 31, 29, 0.88)',
                      },
                ]}
                onPress={onPressDepartureTime}
                activeOpacity={0.78}
                hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                accessibilityRole="button"
                accessibilityLabel={t.navDeparturePickerTitle}
              >
                <Feather
                  name="clock"
                  size={13}
                  color={departureTimeMs !== null ? '#FFFFFF' : COLORS.accentLight}
                />
                <Text
                  style={[
                    styles.filterChipText,
                    { color: departureTimeMs !== null ? '#FFFFFF' : textMain },
                  ]}
                  numberOfLines={1}
                >
                  {t.navDepartureLabel}:{' '}
                  {formatDepartureChipLabel(departureTimeMs, language)}
                </Text>
              </TouchableOpacity>
            )}
            {TRANSIT_VEHICLE_FILTERS.map((filterKey) => {
              const selected = vehicleFilter === filterKey;
              const iconKind = FILTER_3D_ICON[filterKey];
              return (
                <TouchableOpacity
                  key={filterKey}
                  style={[
                    styles.filterChip,
                    selected
                      ? styles.filterChipActive
                      : {
                          backgroundColor: isLightMap
                            ? 'rgba(255, 255, 255, 0.90)'
                            : 'rgba(28, 31, 29, 0.88)',
                        },
                  ]}
                  onPress={() => onVehicleFilterChange(filterKey)}
                  activeOpacity={0.78}
                  hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                  accessibilityRole="button"
                  accessibilityLabel={filterLabels[filterKey]}
                  accessibilityState={{ selected }}
                >
                  {iconKind && <TransitIcon3D kind={iconKind} size={16} />}
                  <Text
                    style={[
                      styles.filterChipText,
                      { color: selected ? '#FFFFFF' : textMain },
                    ]}
                    numberOfLines={1}
                  >
                    {filterLabels[filterKey]}
                  </Text>
                  {filterKey === 'metro' && (
                    <View
                      style={[
                        styles.liveStatusDot,
                        {
                          backgroundColor: metroHasIssue ? COLORS.error : '#2E9E5B',
                        },
                      ]}
                    />
                  )}
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {onRoutePreferenceChange && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterRow}
              keyboardShouldPersistTaps="handled"
            >
              {(
                [
                  { key: 'fastest', label: t.navPrefFastest, icon: 'zap' },
                  { key: 'least_walking', label: t.navPrefLeastWalking, icon: 'feather' },
                  {
                    key: 'avoid_disruptions',
                    label: t.navPrefAvoidDisruptions,
                    icon: 'shield',
                  },
                ] as const
              ).map((pref) => {
                const selected = routePreference === pref.key;
                return (
                  <TouchableOpacity
                    key={pref.key}
                    style={[
                      styles.filterChip,
                      selected
                        ? styles.filterChipActive
                        : {
                            backgroundColor: isLightMap
                              ? 'rgba(255, 255, 255, 0.90)'
                              : 'rgba(28, 31, 29, 0.88)',
                          },
                    ]}
                    onPress={() => onRoutePreferenceChange(pref.key)}
                    activeOpacity={0.78}
                    hitSlop={{ top: 6, bottom: 6, left: 2, right: 2 }}
                    accessibilityRole="button"
                    accessibilityLabel={pref.label}
                    accessibilityState={{ selected }}
                  >
                    <Feather
                      name={pref.icon}
                      size={12}
                      color={selected ? '#FFFFFF' : COLORS.accentLight}
                    />
                    <Text
                      style={[
                        styles.filterChipText,
                        { color: selected ? '#FFFFFF' : textMain },
                      ]}
                      numberOfLines={1}
                    >
                      {pref.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}

          {onMaxTransfersChange && (
            <View
              style={[
                styles.transfersBar,
                {
                  backgroundColor: isLightMap
                    ? 'rgba(255, 255, 255, 0.90)'
                    : 'rgba(26, 29, 27, 0.88)',
                },
              ]}
            >
              <View style={styles.transfersLabelWrap}>
                <Feather name="repeat" size={12} color={textSub} />
                <Text style={[styles.transfersLabel, { color: textSub }]} numberOfLines={1}>
                  {t.navTransfersLabel}
                </Text>
              </View>
              <View style={styles.transfersChips}>
                {TRANSFER_OPTIONS.map((opt) => {
                  const active = maxTransfers === opt.value;
                  const label =
                    opt.key === 'direct'
                      ? t.navTransfersDirect
                      : opt.key === 'max1'
                        ? t.navTransfersMax1
                        : opt.key === 'max2'
                          ? t.navTransfersMax2
                          : t.navTransfersAny;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      style={[
                        styles.transferChip,
                        active && styles.transferChipActive,
                      ]}
                      onPress={() => onMaxTransfersChange(opt.value)}
                      activeOpacity={0.78}
                      hitSlop={{ top: 9, bottom: 9, left: 1, right: 1 }}
                      accessibilityRole="button"
                      accessibilityLabel={`${t.navTransfersLabel}: ${label}`}
                      accessibilityState={{ selected: active }}
                    >
                      <Text
                        style={[
                          styles.transferChipText,
                          { color: active ? '#FFFFFF' : textMain },
                        ]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.8}
                      >
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}
        </>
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
    gap: 8,
  },
  surfaceDark: {
    backgroundColor: 'rgba(28, 31, 29, 0.96)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.30,
    shadowRadius: 10,
    elevation: 7,
  },
  surfaceLight: {
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
    elevation: 5,
  },

  homeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  homePill: {
    flex: 1,
    height: 48,
    borderRadius: RADIUS.pill,
    paddingHorizontal: SPACING.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm + 2,
  },
  homePillText: {
    flex: 1,
    fontSize: 15,
    ...FONTS.medium,
  },

  alertsFab: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  badgeCount: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeCountText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  badgeDot: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 1.5,
  },

  activeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  card: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    paddingLeft: 12,
    paddingRight: 4,
  },
  rail: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 14,
    marginRight: 10,
  },
  originDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  connectorLine: {
    width: 1.5,
    height: 18,
    marginVertical: 3,
  },
  destDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: COLORS.route,
  },
  fieldsCol: {
    flex: 1,
    minWidth: 0,
  },
  fieldRow: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 6,
  },
  destRow: {
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
  },
  destTouch: {
    flex: 1,
    height: '100%',
    justifyContent: 'center',
  },
  fieldText: {
    fontSize: 13.5,
    ...FONTS.medium,
    flexShrink: 1,
  },
  destFieldText: {
    ...FONTS.semibold,
  },
  clearBtn: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swapBtn: {
    width: 36,
    height: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },

  modeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.pill,
    padding: 3,
    gap: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.22,
    shadowRadius: 6,
    elevation: 4,
  },
  modeChip: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 6,
    borderRadius: RADIUS.pill,
  },
  modeChipActive: {
    backgroundColor: COLORS.accent,
  },
  modeChipText: {
    fontSize: 11.5,
    ...FONTS.semibold,
    flexShrink: 1,
  },

  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: SPACING.md,
  },
  liveToggleChip: {
    flexDirection: 'row',
    height: 30,
    paddingHorizontal: 10,
    gap: 6,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 5,
    elevation: 4,
  },
  liveToggleChipActive: {
    backgroundColor: '#1E3A2F',
    borderWidth: 1,
    borderColor: 'rgba(99, 166, 118, 0.45)',
  },
  liveStatusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  filterChip: {
    flexDirection: 'row',
    height: 30,
    paddingHorizontal: 10,
    gap: 5,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 4,
    elevation: 3,
  },
  filterChipActive: {
    backgroundColor: COLORS.accent,
  },
  filterChipText: {
    fontSize: 11.5,
    ...FONTS.semibold,
  },
  transfersBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.pill,
    paddingVertical: 3,
    paddingLeft: 10,
    paddingRight: 3,
    gap: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 5,
    elevation: 3,
  },
  transfersLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  transfersLabel: {
    fontSize: 11,
    ...FONTS.semibold,
  },
  transfersChips: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  transferChip: {
    flex: 1,
    height: 26,
    paddingHorizontal: 4,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  transferChipActive: {
    backgroundColor: COLORS.accent,
  },
  transferChipText: {
    fontSize: 10.5,
    ...FONTS.semibold,
  },
});
