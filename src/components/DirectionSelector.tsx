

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
}

export function DirectionSelector({ selected, onSelect }: Props) {
  const { t } = useI18n();
  const DIRECTIONS: DirectionOption[] = [
    ...COMPASS_DIRECTIONS.map(d => ({ ...d, label: d.key })),
    { key: 'RANDOM' as DirectionKey, label: t.random, icon: 'shuffle' as const, bearing: null },
  ];

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{t.directionLabel}</Text>
      <View style={styles.mainRow}>
        <View style={styles.compassGroup}>
          {DIRECTIONS.slice(0, 4).map((dir, idx) => {
            const isActive = dir.key === selected;
            return (
              <React.Fragment key={dir.key}>
                {idx > 0 && <View style={styles.divider} />}
                <TouchableOpacity
                  style={[
                    styles.compassButton,
                    isActive && styles.compassButtonActive,
                  ]}
                  onPress={() => onSelect(dir.key)}
                  activeOpacity={0.7}
                >
                  <Feather
                    name={dir.icon}
                    size={14}
                    color={isActive ? COLORS.accentLight : COLORS.textMuted}
                  />
                  <Text
                    style={[
                      styles.compassText,
                      isActive && styles.compassTextActive,
                    ]}
                  >
                    {dir.label}
                  </Text>
                </TouchableOpacity>
              </React.Fragment>
            );
          })}
        </View>

        {(() => {
          const randDir = DIRECTIONS[4];
          const isActive = randDir.key === selected;
          return (
            <TouchableOpacity
              style={[
                styles.randomButton,
                isActive && styles.randomButtonActive,
              ]}
              onPress={() => onSelect(randDir.key)}
              activeOpacity={0.7}
            >
              <Feather
                name={randDir.icon}
                size={13}
                color={isActive ? COLORS.accentLight : COLORS.textMuted}
                style={styles.randomIcon}
              />
              <Text
                style={[
                  styles.randomText,
                  isActive && styles.randomTextActive,
                ]}
              >
                {randDir.label}
              </Text>
            </TouchableOpacity>
          );
        })()}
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
    marginBottom: SPACING.md,
  },
  label: {
    color: COLORS.textSecondary,
    fontSize: 11,
    ...FONTS.medium,
    marginBottom: SPACING.sm,
    textTransform: 'uppercase',
    letterSpacing: 1.5,
  },
  mainRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    height: 44,
  },
  compassGroup: {
    flex: 7.2,
    flexDirection: 'row',
    backgroundColor: '#09090B',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: '#222227',
    padding: 3,
    alignItems: 'stretch',
  },
  compassButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.sm,
    flexDirection: 'row',
    gap: 4,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  compassButtonActive: {
    backgroundColor: '#18181B',
    borderColor: 'rgba(99, 102, 241, 0.4)',
    borderTopColor: 'rgba(129, 140, 248, 0.6)',
    shadowColor: '#6366F1',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },
  divider: {
    width: 1,
    backgroundColor: '#27272A',
    marginVertical: 8,
    opacity: 0.6,
  },
  compassText: {
    fontSize: 11,
    color: COLORS.textMuted,
    ...FONTS.bold,
  },
  compassTextActive: {
    color: COLORS.textPrimary,
  },
  randomButton: {
    flex: 2.8,
    backgroundColor: '#09090B',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: '#222227',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  randomButtonActive: {
    backgroundColor: '#18181B',
    borderColor: 'rgba(99, 102, 241, 0.4)',
    borderTopColor: 'rgba(129, 140, 248, 0.6)',
    shadowColor: '#6366F1',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },
  randomIcon: {
    marginRight: 1,
  },
  randomText: {
    fontSize: 11,
    color: COLORS.textMuted,
    ...FONTS.semibold,
  },
  randomTextActive: {
    color: COLORS.textPrimary,
  },
});
