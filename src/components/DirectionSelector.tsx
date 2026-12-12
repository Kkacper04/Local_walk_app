import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { Feather } from '@expo/vector-icons';
import { useI18n } from '../i18n';

export type DirectionKey = 'N' | 'E' | 'S' | 'W' | 'RANDOM';

interface DirectionOption {
  key: DirectionKey;
  label: string;
  icon: keyof typeof Feather.glyphMap;
  bearing: number | null;
}

const COMPASS_DIRECTIONS: Omit<DirectionOption, 'label'>[] = [
  { key: 'N', icon: 'arrow-up', bearing: 0 },
  { key: 'E', icon: 'arrow-right', bearing: 90 },
  { key: 'S', icon: 'arrow-down', bearing: 180 },
  { key: 'W', icon: 'arrow-left', bearing: 270 },
];

interface Props {
  selected: DirectionKey;
  onSelect: (key: DirectionKey) => void;
  disabled?: boolean;
}

export function DirectionSelector({ selected, onSelect, disabled = false }: Props) {
  const { t } = useI18n();
  const options: DirectionOption[] = [
    ...COMPASS_DIRECTIONS.map(d => ({ ...d, label: d.key })),
    { key: 'RANDOM' as DirectionKey, label: t.random, icon: 'shuffle' as const, bearing: null },
  ];

  return (
    <View style={[styles.container, disabled && styles.containerDisabled]}>
      <Text style={styles.label}>{t.directionLabel}</Text>
      <View style={styles.segmentTrack}>
        {options.map((dir) => {
          const isActive = dir.key === selected;
          const isRandom = dir.key === 'RANDOM';
          return (
            <TouchableOpacity
              key={dir.key}
              style={[
                styles.segmentButton,
                isRandom && styles.randomSegmentButton,
                isActive && styles.segmentButtonActive,
              ]}
              onPress={() => onSelect(dir.key)}
              disabled={disabled}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={`${t.directionLabel}: ${dir.label}`}
              accessibilityState={{ selected: isActive, disabled }}
            >
              <Feather
                name={dir.icon}
                size={isRandom ? 13 : 14}
                color={isActive ? COLORS.accentLight : COLORS.textMuted}
              />
              <Text
                style={[
                  styles.segmentText,
                  isActive && styles.segmentTextActive,
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
              >
                {dir.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

export function resolveBearing(key: DirectionKey): number {
  if (key === 'RANDOM') return Math.floor(Math.random() * 360);
  const dir = COMPASS_DIRECTIONS.find((d) => d.key === key);
  if (!dir || dir.bearing === null) return Math.floor(Math.random() * 360);
  return dir.bearing;
}

const styles = StyleSheet.create({
  container: {
    paddingVertical: SPACING.sm,
  },
  containerDisabled: {
    opacity: 0.55,
  },
  label: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
    marginBottom: SPACING.sm,
  },
  segmentTrack: {
    flexDirection: 'row',
    alignItems: 'stretch',
    minHeight: 44,
    backgroundColor: COLORS.bgSegmentTrack,
    borderRadius: RADIUS.md,
    padding: 3,
    gap: 2,
  },
  segmentButton: {
    flex: 1,
    minHeight: 38,
    paddingHorizontal: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  randomSegmentButton: {
    flex: 1.75,
    paddingHorizontal: SPACING.sm,
  },
  segmentButtonActive: {
    backgroundColor: COLORS.bgSegmentActive,
    borderColor: COLORS.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    elevation: 2,
  },
  segmentText: {
    fontSize: 13,
    color: COLORS.textSecondary,
    ...FONTS.medium,
    flexShrink: 1,
  },
  segmentTextActive: {
    color: COLORS.textPrimary,
    ...FONTS.semibold,
  },
});
