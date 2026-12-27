/**
 * DepartureTimeModal.tsx — Ergonomic departure date/time picker for Warsaw transit
 * route planning (Today / Tomorrow + quick offsets + hour/minute steppers).
 */

import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { useI18n } from '../i18n';

export interface DepartureTimeModalProps {
  visible: boolean;
  valueMs: number | null; // null = Now
  onClose: () => void;
  onConfirm: (nextMs: number | null) => void;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDepartureChipLabel(
  departureTimeMs: number | null,
  language: 'pl' | 'en' = 'pl',
  nowMs: number = Date.now()
): string {
  const isEn = language === 'en';
  if (departureTimeMs === null) {
    return isEn ? 'Now' : 'Teraz';
  }
  const target = new Date(departureTimeMs);
  const now = new Date(nowMs);
  const clock = `${pad2(target.getHours())}:${pad2(target.getMinutes())}`;
  const isSameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  if (isSameDay) {
    return clock;
  }
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow =
    target.getFullYear() === tomorrow.getFullYear() &&
    target.getMonth() === tomorrow.getMonth() &&
    target.getDate() === tomorrow.getDate();
  if (isTomorrow) {
    return isEn ? `Tom. ${clock}` : `Jutro ${clock}`;
  }
  return `${pad2(target.getDate())}.${pad2(target.getMonth() + 1)} ${clock}`;
}

export function DepartureTimeModal({
  visible,
  valueMs,
  onClose,
  onConfirm,
}: DepartureTimeModalProps) {
  const { t } = useI18n();
  const [dayOffset, setDayOffset] = useState<0 | 1>(0);
  const [hour, setHour] = useState<number>(() => new Date().getHours());
  const [minute, setMinute] = useState<number>(() => new Date().getMinutes());

  useEffect(() => {
    if (!visible) return;
    const now = new Date();
    const base = valueMs !== null ? new Date(valueMs) : now;
    const isSameDay =
      base.getFullYear() === now.getFullYear() &&
      base.getMonth() === now.getMonth() &&
      base.getDate() === now.getDate();
    setDayOffset(isSameDay ? 0 : 1);
    setHour(base.getHours());
    setMinute(base.getMinutes());
  }, [visible, valueMs]);

  const applyOffsetMinutes = (deltaMin: number) => {
    const target = new Date(Date.now() + deltaMin * 60_000);
    onConfirm(target.getTime());
  };

  const stepHour = (delta: number) => {
    setHour((h) => (h + delta + 24) % 24);
  };

  const stepMinute = (delta: number) => {
    setMinute((m) => {
      const next = m + delta;
      if (next >= 60) {
        setHour((h) => (h + 1) % 24);
        return next - 60;
      }
      if (next < 0) {
        setHour((h) => (h + 23) % 24);
        return next + 60;
      }
      return next;
    });
  };

  const handleConfirm = () => {
    const d = new Date();
    d.setDate(d.getDate() + dayOffset);
    d.setHours(hour, minute, 0, 0);
    onConfirm(d.getTime());
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={styles.headerTitleRow}>
              <Feather name="clock" size={16} color={COLORS.accentLight} />
              <Text style={styles.title}>{t.navDeparturePickerTitle}</Text>
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={onClose}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel={t.close}
            >
              <Feather name="x" size={16} color={COLORS.textSecondary} />
            </TouchableOpacity>
          </View>

          {/* Quick presets */}
          <View style={styles.presetsRow}>
            <TouchableOpacity
              style={[styles.presetBtn, valueMs === null && styles.presetBtnActive]}
              onPress={() => onConfirm(null)}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.presetText,
                  valueMs === null && styles.presetTextActive,
                ]}
              >
                {t.navDepartureNow}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.presetBtn}
              onPress={() => applyOffsetMinutes(15)}
              activeOpacity={0.8}
            >
              <Text style={styles.presetText}>+15 min</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.presetBtn}
              onPress={() => applyOffsetMinutes(30)}
              activeOpacity={0.8}
            >
              <Text style={styles.presetText}>+30 min</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.presetBtn}
              onPress={() => applyOffsetMinutes(60)}
              activeOpacity={0.8}
            >
              <Text style={styles.presetText}>+1 h</Text>
            </TouchableOpacity>
          </View>

          {/* Today / Tomorrow toggle */}
          <View style={styles.dayToggleRow}>
            <TouchableOpacity
              style={[styles.dayBtn, dayOffset === 0 && styles.dayBtnActive]}
              onPress={() => setDayOffset(0)}
              activeOpacity={0.8}
            >
              <Text style={[styles.dayBtnText, dayOffset === 0 && styles.dayBtnTextActive]}>
                {t.navDepartureToday}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.dayBtn, dayOffset === 1 && styles.dayBtnActive]}
              onPress={() => setDayOffset(1)}
              activeOpacity={0.8}
            >
              <Text style={[styles.dayBtnText, dayOffset === 1 && styles.dayBtnTextActive]}>
                {t.navDepartureTomorrow}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Hour : Minute steppers */}
          <View style={styles.stepperWrap}>
            <View style={styles.stepperCol}>
              <TouchableOpacity
                style={styles.stepBtn}
                onPress={() => stepHour(1)}
                activeOpacity={0.75}
              >
                <Feather name="chevron-up" size={20} color={COLORS.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.timeDigit}>{pad2(hour)}</Text>
              <TouchableOpacity
                style={styles.stepBtn}
                onPress={() => stepHour(-1)}
                activeOpacity={0.75}
              >
                <Feather name="chevron-down" size={20} color={COLORS.textPrimary} />
              </TouchableOpacity>
            </View>

            <Text style={styles.timeColon}>:</Text>

            <View style={styles.stepperCol}>
              <View style={styles.minBtnRow}>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => stepMinute(5)}
                  activeOpacity={0.75}
                >
                  <Text style={styles.stepSmallText}>+5</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => stepMinute(1)}
                  activeOpacity={0.75}
                >
                  <Feather name="chevron-up" size={20} color={COLORS.textPrimary} />
                </TouchableOpacity>
              </View>
              <Text style={styles.timeDigit}>{pad2(minute)}</Text>
              <View style={styles.minBtnRow}>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => stepMinute(-5)}
                  activeOpacity={0.75}
                >
                  <Text style={styles.stepSmallText}>−5</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => stepMinute(-1)}
                  activeOpacity={0.75}
                >
                  <Feather name="chevron-down" size={20} color={COLORS.textPrimary} />
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* Actions */}
          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={() => onConfirm(null)}
              activeOpacity={0.8}
            >
              <Text style={styles.secondaryBtnText}>{t.navDepartureNow}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={handleConfirm}
              activeOpacity={0.85}
            >
              <Text style={styles.primaryBtnText}>{t.navDepartureApply}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.lg,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: COLORS.bgSecondary,
    borderRadius: 20,
    padding: SPACING.lg,
    gap: SPACING.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    color: COLORS.textPrimary,
    fontSize: 16,
    ...FONTS.bold,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: COLORS.bgSegmentTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  presetBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bgSegmentTrack,
    alignItems: 'center',
  },
  presetBtnActive: {
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.accent,
  },
  presetText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.semibold,
  },
  presetTextActive: {
    color: COLORS.accentLight,
  },
  dayToggleRow: {
    flexDirection: 'row',
    gap: 6,
    backgroundColor: COLORS.bgPrimary,
    borderRadius: RADIUS.md,
    padding: 3,
  },
  dayBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
  },
  dayBtnActive: {
    backgroundColor: COLORS.bgSegmentActive,
  },
  dayBtnText: {
    color: COLORS.textMuted,
    fontSize: 13,
    ...FONTS.semibold,
  },
  dayBtnTextActive: {
    color: COLORS.textPrimary,
  },
  stepperWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    paddingVertical: 6,
  },
  stepperCol: {
    alignItems: 'center',
    gap: 6,
  },
  minBtnRow: {
    flexDirection: 'row',
    gap: 6,
  },
  stepBtn: {
    minWidth: 44,
    height: 36,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bgSegmentTrack,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  stepSmallText: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    ...FONTS.semibold,
  },
  timeDigit: {
    color: COLORS.textPrimary,
    fontSize: 34,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
    paddingVertical: 2,
  },
  timeColon: {
    color: COLORS.textMuted,
    fontSize: 28,
    ...FONTS.bold,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  secondaryBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bgSegmentTrack,
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13.5,
    ...FONTS.semibold,
  },
  primaryBtn: {
    flex: 1.4,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    ...FONTS.bold,
  },
});
