/**
 * RouteInfoBanner.tsx — Clean editorial 3-column metric bar, optional Metro leg strip,
 * and elevation sparkline for active or saved routes.
 */

import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { formatDistance, RoutePreference } from '../utils/geo';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useI18n, formatDuration, formatMetroStops } from '../i18n';
import type { MetroRideSegment } from '../data/warsawMetro';

interface Props {
  distanceKm: number;
  durationMin: number;
  isSaved?: boolean;
  elevationGainM?: number | null;
  elevations?: number[];
  routeName?: string;
  metroLeg?: MetroRideSegment | null;
  routePreference?: RoutePreference;
  onClose?: () => void;
  onShare?: () => void;
}

const SPARKLINE_BAR_COUNT = 28;
const SPARKLINE_MIN_BAR_H = 5;
const SPARKLINE_MAX_BAR_H = 28;
const FLAT_TERRAIN_BAR_H = 10;

function sampleElevations(values: number[], targetCount = SPARKLINE_BAR_COUNT): number[] {
  const valid = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (valid.length <= targetCount) return valid;
  const sampled: number[] = [];
  for (let i = 0; i < targetCount; i++) {
    const idx = Math.round((i / (targetCount - 1)) * (valid.length - 1));
    sampled.push(valid[idx]);
  }
  return sampled;
}

export function RouteInfoBanner({
  distanceKm,
  durationMin,
  isSaved = false,
  elevationGainM = null,
  elevations,
  routeName,
  metroLeg = null,
  routePreference = 'standard',
  onClose,
  onShare,
}: Props) {
  const { t, language } = useI18n();
  const timeStr = formatDuration(durationMin, t);
  const iconColor = isSaved ? COLORS.routeSaved : COLORS.accentLight;
  const elevGainText =
    elevationGainM !== null && Number.isFinite(elevationGainM)
      ? `+${Math.round(elevationGainM)} m`
      : '—';

  const bars = elevations && elevations.length >= 2 ? sampleElevations(elevations) : [];
  const hasSparkline = bars.length >= 2;
  const minElev = hasSparkline ? Math.min(...bars) : 0;
  const maxElev = hasSparkline ? Math.max(...bars) : 0;
  const elevSpan = maxElev - minElev;
  const barColor = isSaved ? COLORS.routeSavedSparkline : COLORS.routeSparkline;

  const showPrefPill = routePreference === 'green' || routePreference === 'riverside';
  const showHeader = isSaved || Boolean(routeName) || Boolean(onClose) || showPrefPill;
  const headerTitle = routeName?.trim() ? routeName.trim() : t.savedRouteLabel;
  const metroBadgeColor = metroLeg?.line === 'M2' ? COLORS.metroM2 : COLORS.metroM1;

  return (
    <View style={styles.container}>
      {showHeader && (
        <View style={styles.headerRow}>
          <View style={styles.headerTitleWrap}>
            {isSaved && <View style={styles.savedDot} />}
            {(isSaved || Boolean(routeName)) && (
              <Text style={styles.headerTitle} numberOfLines={1}>
                {headerTitle}
              </Text>
            )}
            {showPrefPill && (
              <View
                style={[
                  styles.prefPill,
                  routePreference === 'riverside' ? styles.prefPillWater : styles.prefPillGreen,
                ]}
              >
                {routePreference === 'riverside' ? (
                  <MaterialCommunityIcons name="waves" size={12} color={COLORS.water} />
                ) : (
                  <Ionicons name="leaf" size={12} color={COLORS.accentLight} />
                )}
                <Text
                  style={[
                    styles.prefPillText,
                    { color: routePreference === 'riverside' ? COLORS.water : COLORS.accentLight },
                  ]}
                  numberOfLines={1}
                >
                  {routePreference === 'riverside' ? t.routeStyleRiverside : t.routeStyleGreen}
                </Text>
              </View>
            )}
          </View>
          {(onShare || onClose) && (
            <View style={styles.headerActions}>
              {onShare && (
                <TouchableOpacity
                  style={styles.headerIconBtn}
                  onPress={onShare}
                  activeOpacity={0.7}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessibilityRole="button"
                  accessibilityLabel={t.shareRoute}
                >
                  <Feather name="share-2" size={14} color={COLORS.textSecondary} />
                </TouchableOpacity>
              )}
              {onClose && (
                <TouchableOpacity
                  style={styles.headerIconBtn}
                  onPress={onClose}
                  activeOpacity={0.7}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessibilityRole="button"
                  accessibilityLabel={t.closePreview}
                >
                  <Feather name="x" size={15} color={COLORS.textSecondary} />
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      )}

      {metroLeg && (
        <View style={styles.metroStrip}>
          <View style={[styles.metroLineBadge, { backgroundColor: metroBadgeColor }]}>
            <Text style={styles.metroLineBadgeText}>{metroLeg.line}</Text>
          </View>
          <Text style={styles.metroStationsText} numberOfLines={1}>
            {metroLeg.fromStation.name} → {metroLeg.toStation.name}
          </Text>
          <Text style={styles.metroMetaText} numberOfLines={1}>
            {formatMetroStops(metroLeg.stops, language)} · ~{metroLeg.estimatedMinutes} {t.minutes}
          </Text>
        </View>
      )}

      <View style={styles.statsRow}>
        <View style={styles.stat}>
          <View style={styles.valueRow}>
            <Feather name="map" size={14} color={iconColor} />
            <Text
              style={styles.value}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
            >
              {formatDistance(distanceKm)}
            </Text>
          </View>
          <Text style={styles.label} numberOfLines={1}>
            {t.distance}
          </Text>
        </View>

        <View style={styles.divider} />

        <View style={styles.stat}>
          <View style={styles.valueRow}>
            <Feather name="clock" size={14} color={iconColor} />
            <Text
              style={styles.value}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
            >
              {timeStr}
            </Text>
          </View>
          <Text style={styles.label} numberOfLines={1}>
            {t.routeTime}
          </Text>
        </View>

        <View style={styles.divider} />

        <View style={styles.stat}>
          <View style={styles.valueRow}>
            <Feather name="trending-up" size={14} color={iconColor} />
            <Text
              style={styles.value}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
            >
              {elevGainText}
            </Text>
          </View>
          <Text style={styles.label} numberOfLines={1}>
            {t.elevationGain}
          </Text>
        </View>
      </View>

      {hasSparkline && (
        <View
          style={styles.sparklineSection}
          accessible
          accessibilityLabel={`${t.elevationProfile}: ${Math.round(minElev)}–${Math.round(maxElev)} m`}
        >
          <View style={styles.sparklineMetaRow}>
            <Text style={styles.sparklineLabel} numberOfLines={1}>
              {t.elevationProfile}
            </Text>
            <Text style={styles.sparklineRange} numberOfLines={1}>
              {Math.round(minElev)} m – {Math.round(maxElev)} m
            </Text>
          </View>
          <View style={styles.sparklineTrack}>
            {bars.map((val, idx) => {
              const height =
                elevSpan < 2
                  ? FLAT_TERRAIN_BAR_H
                  : Math.round(
                      SPARKLINE_MIN_BAR_H +
                        ((val - minElev) / elevSpan) *
                          (SPARKLINE_MAX_BAR_H - SPARKLINE_MIN_BAR_H)
                    );
              return (
                <View
                  key={idx}
                  style={[
                    styles.sparklineBar,
                    {
                      height,
                      backgroundColor: barColor,
                    },
                  ]}
                />
              );
            })}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.xs,
    marginBottom: SPACING.sm,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: COLORS.border,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
    gap: SPACING.sm,
  },
  headerTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  savedDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.routeSaved,
  },
  headerTitle: {
    flexShrink: 1,
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.semibold,
  },
  prefPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  prefPillGreen: {
    backgroundColor: COLORS.accentSoft,
  },
  prefPillWater: {
    backgroundColor: COLORS.waterSoft,
  },
  prefPillText: {
    fontSize: 11,
    ...FONTS.semibold,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metroStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: COLORS.bgSegmentTrack,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    marginBottom: SPACING.sm,
  },
  metroLineBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
  },
  metroLineBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    ...FONTS.bold,
  },
  metroStationsText: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 12,
    ...FONTS.semibold,
  },
  metroMetaText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    ...FONTS.medium,
    fontVariant: ['tabular-nums'],
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  stat: {
    flex: 1,
    paddingHorizontal: SPACING.xs,
    paddingVertical: 2,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  value: {
    color: COLORS.textPrimary,
    fontSize: 17,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  label: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.regular,
    marginTop: 2,
  },
  divider: {
    width: 1,
    height: 32,
    backgroundColor: COLORS.border,
  },
  sparklineSection: {
    marginTop: SPACING.sm,
    paddingTop: SPACING.xs,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  sparklineMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  sparklineLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.regular,
  },
  sparklineRange: {
    color: COLORS.textSecondary,
    fontSize: 11,
    ...FONTS.medium,
    fontVariant: ['tabular-nums'],
  },
  sparklineTrack: {
    height: 30,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 2,
  },
  sparklineBar: {
    flex: 1,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    borderBottomLeftRadius: 1,
    borderBottomRightRadius: 1,
  },
});
