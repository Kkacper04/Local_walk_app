/**
 * StopDeparturesModal.tsx — Live & offline GTFS departure board for any tapped
 * Warsaw transit stop or Metro station.
 *
 * Strictly honest about live GPS vs scheduled departures and follows the
 * cartographic dark surface palette (zero purple/neon AI-slop colors).
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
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
import {
  fetchStopDepartures,
  type StopDeparturesResult,
  type TransitStop,
} from '../services/ztmTransit';
import {
  formatArrivalClock,
  getLiveVehicleColor,
  resolveDepartureBadge,
} from '../utils/navigationHelpers';
import { TransitIcon3D, type TransitIcon3DKind } from './TransitIcon3D';

export interface StopDeparturesModalProps {
  visible: boolean;
  stop: TransitStop | null;
  onClose: () => void;
  onSetDestination?: (stop: TransitStop) => void;
}

export function StopDeparturesModal({
  visible,
  stop,
  onClose,
  onSetDestination,
}: StopDeparturesModalProps) {
  const { t, language } = useI18n();
  const insets = useSafeAreaInsets();
  const [result, setResult] = useState<StopDeparturesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const loadDepartures = useCallback((target: TransitStop) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);

    fetchStopDepartures(target, {
      maxCount: 10,
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted && mountedRef.current) {
          setResult(res);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && mountedRef.current) {
          setResult(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && mountedRef.current) {
          setLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    if (!visible || !stop) {
      abortRef.current?.abort();
      setResult(null);
      setLoading(false);
      return;
    }
    loadDepartures(stop);
  }, [visible, stop, loadDepartures]);

  if (!stop) return null;

  const primaryType = stop.vehicleTypes[0] ?? 'bus';
  const accentColor = getLiveVehicleColor(primaryType);
  const departures = result?.departures ?? [];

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
          <View style={[styles.stopIconWrap, { backgroundColor: accentColor }]}>
            <Feather name="map-pin" size={16} color="#FFFFFF" />
          </View>
          <View style={styles.headerTextCol}>
            <Text style={styles.title} numberOfLines={1}>
              {stop.name}
            </Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {t.stopDeparturesTitle}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => loadDepartures(stop)}
            disabled={loading}
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            accessibilityRole="button"
            accessibilityLabel={t.metroRefresh}
          >
            {loading ? (
              <ActivityIndicator size="small" color={COLORS.accentLight} />
            ) : (
              <Feather name="refresh-cw" size={16} color={COLORS.textPrimary} />
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={onClose}
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            accessibilityRole="button"
            accessibilityLabel={t.close}
          >
            <Feather name="x" size={18} color={COLORS.textPrimary} />
          </TouchableOpacity>
        </View>

        {/* Line chips & quick Set-as-Destination action */}
        <View style={styles.actionBar}>
          <View style={styles.linesWrap}>
            {stop.lines.slice(0, 8).map((ln) => (
              <View key={ln} style={styles.lineChip}>
                <Text style={styles.lineChipText}>{ln}</Text>
              </View>
            ))}
            {stop.lines.length > 8 && (
              <View style={styles.lineChip}>
                <Text style={styles.lineChipText}>+{stop.lines.length - 8}</Text>
              </View>
            )}
          </View>
          {onSetDestination && (
            <TouchableOpacity
              style={styles.destBtn}
              onPress={() => onSetDestination(stop)}
              activeOpacity={0.82}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              accessibilityRole="button"
              accessibilityLabel={t.stopSetAsDestination}
            >
              <Feather name="navigation" size={13} color="#FFFFFF" />
              <Text style={styles.destBtnText} numberOfLines={1}>
                {t.stopSetAsDestination}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Departures body */}
        {loading && departures.length === 0 ? (
          <View style={styles.centerState}>
            <ActivityIndicator size="small" color={COLORS.accentLight} />
            <Text style={styles.centerText}>{t.stopDeparturesLoading}</Text>
          </View>
        ) : departures.length === 0 ? (
          <View style={styles.centerState}>
            <Feather name="clock" size={24} color={COLORS.textMuted} />
            <Text style={styles.centerText}>{t.stopDeparturesEmpty}</Text>
            <Text style={styles.centerSubText}>{t.stopDeparturesEmptyHint}</Text>
          </View>
        ) : (
          <ScrollView
            style={styles.listScroll}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {departures.map((dep) => {
              const vColor = getLiveVehicleColor(dep.vehicleType);
              const iconKind: TransitIcon3DKind | null =
                dep.vehicleType === 'metro' ||
                dep.vehicleType === 'tram' ||
                dep.vehicleType === 'bus'
                  ? dep.vehicleType
                  : null;
              const badge = resolveDepartureBadge(
                dep.status,
                dep.delayMinutes,
                dep.isLive,
                language
              );
              const dotColor =
                badge?.kind === 'live_delayed'
                  ? COLORS.error
                  : badge?.kind === 'live_early'
                    ? COLORS.water
                    : badge?.isLive
                      ? COLORS.success
                      : COLORS.textMuted;
              const clock = formatArrivalClock(dep.expectedTime);

              return (
                <View key={dep.id} style={styles.depRow}>
                  <View style={[styles.depLineBadge, { backgroundColor: vColor }]}>
                    {iconKind && <TransitIcon3D kind={iconKind} size={14} />}
                    <Text style={styles.depLineText} numberOfLines={1}>
                      {dep.line}
                    </Text>
                  </View>

                  <View style={styles.depInfoCol}>
                    <Text style={styles.depHeadsign} numberOfLines={1}>
                      {dep.headsign ? `→ ${dep.headsign}` : dep.stopName}
                    </Text>
                    {badge && (
                      <View style={styles.depStatusRow}>
                        <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
                        <Text
                          style={[
                            styles.depStatusText,
                            badge.kind === 'live_delayed' && styles.depStatusDelayed,
                            badge.kind === 'live_early' && styles.depStatusEarly,
                            badge.isLive &&
                              badge.kind !== 'live_delayed' &&
                              badge.kind !== 'live_early' &&
                              styles.depStatusLive,
                          ]}
                          numberOfLines={1}
                        >
                          {badge.label}
                        </Text>
                      </View>
                    )}
                  </View>

                  <View style={styles.depEtaCol}>
                    <Text
                      style={[
                        styles.depEtaMin,
                        dep.isLive && styles.depEtaMinLive,
                      ]}
                      numberOfLines={1}
                    >
                      {dep.etaMinutes <= 0
                        ? t.navVehicleEtaNow
                        : t.navVehicleEtaInMin(dep.etaMinutes)}
                    </Text>
                    {clock !== '' && (
                      <Text style={styles.depClock} numberOfLines={1}>
                        {clock}
                      </Text>
                    )}
                  </View>
                </View>
              );
            })}

            {result?.attribution ? (
              <Text style={styles.attribution}>{result.attribution}</Text>
            ) : null}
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
  stopIconWrap: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    color: COLORS.textPrimary,
    fontSize: 17,
    ...FONTS.bold,
  },
  subtitle: {
    color: COLORS.textSecondary,
    fontSize: 12,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.bgSegmentTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    backgroundColor: COLORS.bgSecondary,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
  },
  linesWrap: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  lineChip: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  lineChipText: {
    color: COLORS.textPrimary,
    fontSize: 11,
    ...FONTS.semibold,
  },
  destBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
  },
  destBtnText: {
    color: '#FFFFFF',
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
    fontSize: 14,
    ...FONTS.medium,
    textAlign: 'center',
  },
  centerSubText: {
    color: COLORS.textMuted,
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
  },
  listScroll: {
    flex: 1,
  },
  listContent: {
    gap: 8,
    paddingBottom: SPACING.xl,
  },
  depRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm + 2,
    backgroundColor: COLORS.bgSecondary,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 11,
  },
  depLineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minWidth: 46,
    height: 28,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  depLineText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    ...FONTS.bold,
  },
  depInfoCol: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  depHeadsign: {
    color: COLORS.textPrimary,
    fontSize: 13.5,
    ...FONTS.semibold,
  },
  depStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  depStatusText: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.medium,
  },
  depStatusLive: {
    color: COLORS.accentLight,
  },
  depStatusDelayed: {
    color: COLORS.error,
  },
  depStatusEarly: {
    color: COLORS.water,
  },
  depEtaCol: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    minWidth: 62,
  },
  depEtaMin: {
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  depEtaMinLive: {
    color: COLORS.accentLight,
  },
  depClock: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  attribution: {
    marginTop: SPACING.sm,
    color: COLORS.textMuted,
    fontSize: 11,
    textAlign: 'center',
  },
});
