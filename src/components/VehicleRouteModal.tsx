/**
 * VehicleRouteModal.tsx — Detailed stop-by-stop route viewer for a live Warsaw
 * tram or bus tapped on the map.
 */

import React, { useRef, useEffect, useCallback } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { useI18n } from '../i18n';
import type { LiveVehiclePosition } from '../services/ztmTransit';
import type {
  ResolvedVehicleRoute,
  VehicleRouteStop,
} from '../services/vehicleRouteService';
import {
  formatVehicleAge,
  getLiveVehicleColor,
  getVehicleTypeDisplayName,
} from '../utils/navigationHelpers';
import { TransitIcon3D, type TransitIcon3DKind } from './TransitIcon3D';

export interface VehicleRouteModalProps {
  visible: boolean;
  vehicle: LiveVehiclePosition | null;
  route: ResolvedVehicleRoute | null;
  loading: boolean;
  onClose: () => void;
  onSwitchDirection: () => void;
  onSelectStop: (stop: VehicleRouteStop) => void;
}

export function VehicleRouteModal({
  visible,
  vehicle,
  route,
  loading,
  onClose,
  onSwitchDirection,
  onSelectStop,
}: VehicleRouteModalProps) {
  const { t, language } = useI18n();
  const insets = useSafeAreaInsets();
  const scrollViewRef = useRef<ScrollView | null>(null);
  const stopYOffsetsRef = useRef<Record<number, number>>({});
  const lastScrolledKeyRef = useRef<string | null>(null);

  const scrollToNextStop = useCallback(
    (animated: boolean) => {
      if (!route || route.stops.length === 0) return;
      const nextIdx = route.stops.findIndex((s) => s.isNext);
      if (nextIdx < 0) return;
      const measuredY = stopYOffsetsRef.current[nextIdx];
      const targetY =
        measuredY !== undefined ? Math.max(0, measuredY - 96) : Math.max(0, nextIdx * 52 - 96);
      scrollViewRef.current?.scrollTo({ y: targetY, animated });
    },
    [route]
  );

  useEffect(() => {
    if (!visible) {
      lastScrolledKeyRef.current = null;
      stopYOffsetsRef.current = {};
      return;
    }
    if (!route || route.stops.length === 0) return;
    const scrollKey = `${vehicle?.id ?? ''}:${route.directionIndex}:${route.stops.length}`;
    if (lastScrolledKeyRef.current === scrollKey) return;
    lastScrolledKeyRef.current = scrollKey;
    const timer = setTimeout(() => {
      scrollToNextStop(true);
    }, 60);
    return () => clearTimeout(timer);
  }, [visible, vehicle?.id, route?.directionIndex, route?.stops.length, scrollToNextStop]);

  if (!vehicle) return null;

  const vColor = getLiveVehicleColor(vehicle.vehicleType);
  const iconKind: TransitIcon3DKind =
    vehicle.vehicleType === 'tram'
      ? 'tram'
      : vehicle.vehicleType === 'metro'
        ? 'metro'
        : 'bus';
  const ageText = formatVehicleAge(vehicle.updatedAt, Date.now(), language);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.container,
          {
            paddingTop: Math.max(insets.top, 14),
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={[styles.lineBadge, { backgroundColor: vColor }]}>
            <TransitIcon3D kind={iconKind} size={16} />
            <Text style={styles.lineText}>{vehicle.line || '?'}</Text>
          </View>
          <View style={styles.headerTextCol}>
            <Text style={styles.title} numberOfLines={1}>
              {route
                ? `→ ${route.headsign}`
                : `${getVehicleTypeDisplayName(vehicle.vehicleType, language)}${
                    vehicle.label ? ` #${vehicle.label}` : ''
                  }`}
            </Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {[
                `${getVehicleTypeDisplayName(vehicle.vehicleType, language)}${
                  vehicle.label ? ` #${vehicle.label}` : ''
                }`,
                vehicle.brigade ? `${t.navLiveBrigade} ${vehicle.brigade}` : null,
                ageText || null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.closeBtn}
            onPress={onClose}
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            accessibilityRole="button"
            accessibilityLabel={t.close}
          >
            <Feather name="x" size={18} color={COLORS.textPrimary} />
          </TouchableOpacity>
        </View>

        {/* Direction summary & switch bar */}
        {route && (
          <View style={styles.summaryBar}>
            <View style={styles.summaryLeft}>
              <Text style={styles.summaryFromTo} numberOfLines={1}>
                {route.from} → {route.headsign}
              </Text>
              <Text style={styles.summaryMeta}>
                {route.etaToTerminusMinutes !== null
                  ? `${t.navVehicleEtaToTerminus(route.etaToTerminusMinutes)} · `
                  : ''}
                {t.navVehicleStopsRemaining(route.remainingStops, route.stops.length)}
              </Text>
            </View>
            {route.directionCount > 1 && (
              <TouchableOpacity
                style={styles.switchDirBtn}
                onPress={onSwitchDirection}
                activeOpacity={0.8}
                hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                accessibilityRole="button"
                accessibilityLabel={t.navVehicleSwitchDirection}
              >
                <Feather name="repeat" size={14} color={COLORS.accentLight} />
                <Text style={styles.switchDirText}>
                  {t.navVehicleSwitchDirection}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Body */}
        {loading && !route ? (
          <View style={styles.centerState}>
            <ActivityIndicator size="small" color={vColor} />
            <Text style={styles.centerText}>{t.navVehicleRouteLoading}</Text>
          </View>
        ) : !route || route.stops.length === 0 ? (
          <View style={styles.centerState}>
            <Feather name="map-pin" size={24} color={COLORS.textMuted} />
            <Text style={styles.centerText}>{t.navVehicleRouteUnavailable}</Text>
          </View>
        ) : (
          <ScrollView
            ref={scrollViewRef}
            style={styles.listScroll}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {route.stops.map((stop, idx) => {
              const isLast = idx === route.stops.length - 1;
              const isFirst = idx === 0;
              return (
                <TouchableOpacity
                  key={`${stop.id}-${idx}`}
                  style={[
                    styles.stopRow,
                    stop.isNext && styles.stopRowNext,
                  ]}
                  onLayout={(e) => {
                    stopYOffsetsRef.current[idx] = e.nativeEvent.layout.y;
                  }}
                  onPress={() => onSelectStop(stop)}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                >
                  <View style={styles.timelineCol}>
                    <View
                      style={[
                        styles.lineSegmentTop,
                        isFirst && styles.lineSegmentHidden,
                        {
                          backgroundColor: stop.passed
                            ? 'rgba(255,255,255,0.16)'
                            : vColor,
                        },
                      ]}
                    />
                    <View
                      style={[
                        styles.stopDot,
                        stop.isNext
                          ? [styles.stopDotNext, { backgroundColor: vColor, borderColor: '#FFFFFF' }]
                          : stop.passed
                            ? styles.stopDotPassed
                            : [styles.stopDotUpcoming, { borderColor: vColor }],
                      ]}
                    />
                    <View
                      style={[
                        styles.lineSegmentBottom,
                        isLast && styles.lineSegmentHidden,
                        {
                          backgroundColor:
                            stop.passed && !stop.isNext
                              ? 'rgba(255,255,255,0.16)'
                              : vColor,
                        },
                      ]}
                    />
                  </View>

                  <View style={styles.stopInfoCol}>
                    <View style={styles.stopNameRow}>
                      <Text
                        style={[
                          styles.stopName,
                          stop.passed && styles.stopNamePassed,
                          stop.isNext && styles.stopNameNext,
                        ]}
                        numberOfLines={1}
                      >
                        {stop.name}
                      </Text>
                      {stop.isNext && (
                        <View style={[styles.nextBadge, { backgroundColor: vColor }]}>
                          <Text style={styles.nextBadgeText}>
                            {t.navVehicleNextStopTag}
                          </Text>
                        </View>
                      )}
                      {isLast && !stop.isNext && (
                        <View style={styles.terminusBadge}>
                          <Text style={styles.terminusBadgeText}>
                            {t.navVehicleTerminusTag}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>

                  {!stop.passed && stop.etaMinutes !== undefined ? (
                    <View style={styles.etaCol}>
                      <Text
                        style={[
                          styles.etaMinText,
                          stop.isNext && styles.etaMinTextNext,
                        ]}
                      >
                        {stop.etaMinutes === 0
                          ? t.navVehicleEtaNow
                          : t.navVehicleEtaInMin(stop.etaMinutes)}
                      </Text>
                      {stop.etaClock && (
                        <Text style={styles.etaClockText}>{stop.etaClock}</Text>
                      )}
                    </View>
                  ) : (
                    <Feather
                      name="check"
                      size={13}
                      color="rgba(255, 255, 255, 0.22)"
                    />
                  )}
                </TouchableOpacity>
              );
            })}

            <Text style={styles.sourceNote}>
              {route.source === 'gtfs_sqlite'
                ? t.navVehicleSourceGtfs
                : route.source === 'overpass_osm'
                  ? t.navVehicleSourceOsm
                  : t.navVehicleSourceCurated}
            </Text>
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bgPrimary,
    paddingHorizontal: SPACING.lg,
    gap: SPACING.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  lineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.md,
  },
  lineText: {
    color: '#FFFFFF',
    fontSize: 15,
    ...FONTS.bold,
  },
  headerTextCol: {
    flex: 1,
    gap: 2,
  },
  title: {
    color: COLORS.textPrimary,
    fontSize: 17,
    ...FONTS.bold,
  },
  subtitle: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.bgSegmentTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    backgroundColor: COLORS.bgSecondary,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
  },
  summaryLeft: {
    flex: 1,
    gap: 2,
  },
  summaryFromTo: {
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.semibold,
  },
  summaryMeta: {
    color: COLORS.textMuted,
    fontSize: 11.5,
  },
  switchDirBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
  },
  switchDirText: {
    color: COLORS.accentLight,
    fontSize: 12,
    ...FONTS.semibold,
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.xl,
  },
  centerText: {
    color: COLORS.textSecondary,
    fontSize: 13.5,
    textAlign: 'center',
  },
  listScroll: {
    flex: 1,
  },
  listContent: {
    paddingBottom: SPACING.xl,
  },
  stopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    minHeight: 46,
    paddingRight: 8,
    borderRadius: RADIUS.md,
  },
  stopRowNext: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  timelineCol: {
    width: 24,
    alignItems: 'center',
    alignSelf: 'stretch',
    justifyContent: 'center',
  },
  lineSegmentTop: {
    width: 2.5,
    flex: 1,
  },
  lineSegmentBottom: {
    width: 2.5,
    flex: 1,
  },
  lineSegmentHidden: {
    opacity: 0,
  },
  stopDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  stopDotPassed: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  stopDotUpcoming: {
    backgroundColor: COLORS.bgPrimary,
    borderWidth: 2.5,
  },
  stopDotNext: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2.5,
  },
  stopInfoCol: {
    flex: 1,
    paddingVertical: 10,
  },
  stopNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stopName: {
    flexShrink: 1,
    color: COLORS.textPrimary,
    fontSize: 14,
    ...FONTS.medium,
  },
  stopNamePassed: {
    color: COLORS.textMuted,
  },
  stopNameNext: {
    color: '#FFFFFF',
    ...FONTS.bold,
  },
  nextBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  nextBadgeText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    ...FONTS.bold,
  },
  terminusBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  terminusBadgeText: {
    color: COLORS.textSecondary,
    fontSize: 10.5,
    ...FONTS.semibold,
  },
  etaCol: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    minWidth: 62,
  },
  etaMinText: {
    color: COLORS.textPrimary,
    fontSize: 12.5,
    ...FONTS.semibold,
    fontVariant: ['tabular-nums'],
  },
  etaMinTextNext: {
    color: COLORS.accentLight,
    ...FONTS.bold,
  },
  etaClockText: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  sourceNote: {
    marginTop: SPACING.md,
    color: COLORS.textMuted,
    fontSize: 11,
    textAlign: 'center',
  },
});
