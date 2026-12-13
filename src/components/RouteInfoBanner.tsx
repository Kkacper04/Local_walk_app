/**
 * RouteInfoBanner.tsx — Clean editorial 3-column metric bar and elevation sparkline
 * for active or saved routes.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { formatDistance } from '../utils/geo';
import { Feather } from '@expo/vector-icons';
import { useI18n, formatDuration } from '../i18n';

interface Props {
  distanceKm: number;
  durationMin: number;
  isSaved?: boolean;
  elevationGainM?: number | null;
  elevations?: number[];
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
}: Props) {
  const { t } = useI18n();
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
  const barColor = isSaved ? 'rgba(34, 181, 115, 0.75)' : 'rgba(239, 91, 53, 0.75)';

  return (
    <View style={styles.container}>
      {isSaved && (
        <View style={styles.savedPill}>
          <Feather name="bookmark" size={12} color={COLORS.routeSaved} />
          <Text style={styles.savedPillText} numberOfLines={1}>
            {t.savedRouteLabel}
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
  savedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    marginBottom: SPACING.sm,
  },
  savedPillText: {
    color: COLORS.routeSaved,
    fontSize: 12,
    ...FONTS.medium,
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
