/**
 * RouteInfoBanner.tsx — Clean editorial 2-column metric bar for active or saved routes.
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
}

export function RouteInfoBanner({ distanceKm, durationMin, isSaved = false }: Props) {
  const { t } = useI18n();
  const timeStr = formatDuration(durationMin, t);
  const iconColor = isSaved ? COLORS.routeSaved : COLORS.accentLight;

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
            <Feather name="map" size={16} color={iconColor} />
            <Text
              style={styles.value}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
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
            <Feather name="clock" size={16} color={iconColor} />
            <Text
              style={styles.value}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {timeStr}
            </Text>
          </View>
          <Text style={styles.label} numberOfLines={1}>
            {t.routeTime}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.xs,
    marginBottom: SPACING.md,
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
    paddingHorizontal: SPACING.sm,
    paddingVertical: 2,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  value: {
    color: COLORS.textPrimary,
    fontSize: 20,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  label: {
    color: COLORS.textMuted,
    fontSize: 12,
    ...FONTS.regular,
    marginTop: 2,
    marginLeft: 24,
  },
  divider: {
    width: 1,
    height: 36,
    backgroundColor: COLORS.border,
  },
});
