/**
 * RouteInfoBanner.tsx — Displays route statistics after generation.
 * Shows total distance and estimated activity time.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { formatDistance } from '../utils/geo';
import { Feather } from '@expo/vector-icons';
import { useI18n } from '../i18n';

interface Props {
  distanceKm: number;
  durationMin: number;
}

export function RouteInfoBanner({ distanceKm, durationMin }: Props) {
  const { t } = useI18n();
  const hours = Math.floor(durationMin / 60);
  const mins = durationMin % 60;
  const timeStr = hours > 0 ? `${hours}${t.hours} ${mins}${t.minutes}` : `${mins} ${t.minutes}`;

  return (
    <View style={styles.container}>
      <View style={styles.stat}>
        <Feather name="map" size={18} color={COLORS.accent} style={styles.icon} />
        <View>
          <Text style={styles.value}>{formatDistance(distanceKm)}</Text>
          <Text style={styles.label}>{t.distance}</Text>
        </View>
      </View>
      <View style={styles.divider} />
      <View style={styles.stat}>
        <Feather name="clock" size={18} color={COLORS.accent} style={styles.icon} />
        <View>
          <Text style={styles.value}>{timeStr}</Text>
          <Text style={styles.label}>{t.routeTime}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#09090B',
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: '#222227',
    paddingVertical: 14,
    paddingHorizontal: SPACING.xl,
    marginBottom: SPACING.md,
  },
  stat: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: SPACING.md,
    paddingHorizontal: SPACING.sm,
  },
  icon: {
    backgroundColor: 'rgba(99, 102, 241, 0.1)',
    padding: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: 'rgba(99, 102, 241, 0.2)',
    overflow: 'hidden',
  },
  value: {
    color: COLORS.textPrimary,
    fontSize: 18,
    ...FONTS.bold,
    letterSpacing: -0.3,
  },
  label: {
    color: COLORS.textMuted,
    fontSize: 9,
    ...FONTS.semibold,
    textTransform: 'uppercase',
    letterSpacing: 1.5,
    marginTop: 2,
  },
  divider: {
    width: 1,
    height: 32,
    backgroundColor: '#222227',
    marginHorizontal: SPACING.sm,
    opacity: 0.8,
  },
});
