import React, { useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  Pressable,
  BackHandler,
  StyleSheet,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';

export interface AppDialogMetric {
  label: string;
  value: string;
}

export interface AppDialogAction {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'destructive';
}

export interface AppDialogProps {
  visible: boolean;
  title: string;
  message?: string;
  icon?: React.ComponentProps<typeof Feather>['name'];
  tone?: 'accent' | 'danger' | 'neutral';
  metrics?: AppDialogMetric[];
  actions: AppDialogAction[];
  inline?: boolean;
  onRequestClose: () => void;
}

export function AppDialog({
  visible,
  title,
  message,
  icon,
  tone = 'accent',
  metrics,
  actions,
  inline = false,
  onRequestClose,
}: AppDialogProps) {
  useEffect(() => {
    if (!inline || !visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onRequestClose();
      return true;
    });
    return () => sub.remove();
  }, [inline, visible, onRequestClose]);

  const iconBadgeBg =
    tone === 'danger'
      ? COLORS.errorBg
      : tone === 'neutral'
        ? COLORS.bgSegmentTrack
        : COLORS.accentSoft;
  const iconColor =
    tone === 'danger'
      ? COLORS.error
      : tone === 'neutral'
        ? COLORS.textSecondary
        : COLORS.accentLight;

  const content = (
    <View style={[styles.overlay, inline && styles.inlineOverlay]}>
      <Pressable
        style={StyleSheet.absoluteFillObject}
        onPress={onRequestClose}
        accessibilityRole="button"
      />
      <View style={styles.card} accessibilityViewIsModal>
        {icon && (
          <View style={[styles.iconBadge, { backgroundColor: iconBadgeBg }]}>
            <Feather name={icon} size={22} color={iconColor} />
          </View>
        )}

        <Text style={styles.title}>{title}</Text>

        {message ? <Text style={styles.message}>{message}</Text> : null}

        {metrics && metrics.length > 0 && (
          <View style={styles.metricsCard}>
            {metrics.map((metric, idx) => (
              <React.Fragment key={`${metric.label}-${idx}`}>
                {idx > 0 && <View style={styles.metricDivider} />}
                <View style={styles.metricCol}>
                  <Text
                    style={styles.metricValue}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    {metric.value}
                  </Text>
                  <Text style={styles.metricLabel} numberOfLines={1}>
                    {metric.label}
                  </Text>
                </View>
              </React.Fragment>
            ))}
          </View>
        )}

        <View style={styles.actionsRow}>
          {actions.map((action, idx) => {
            const variant = action.variant ?? 'secondary';
            const btnStyle =
              variant === 'primary'
                ? styles.primaryBtn
                : variant === 'destructive'
                  ? styles.destructiveBtn
                  : styles.secondaryBtn;
            const textStyle =
              variant === 'secondary'
                ? styles.secondaryBtnText
                : styles.solidBtnText;

            return (
              <TouchableOpacity
                key={`${action.label}-${idx}`}
                style={[styles.actionBtn, btnStyle]}
                onPress={action.onPress}
                activeOpacity={0.82}
                accessibilityRole="button"
                accessibilityLabel={action.label}
              >
                <Text
                  style={textStyle}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                >
                  {action.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </View>
  );

  if (inline) {
    return visible ? content : null;
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onRequestClose}
    >
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(8, 10, 9, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
  },
  inlineOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 40,
    elevation: 40,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: COLORS.bgSecondary,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingHorizontal: 22,
    paddingTop: 24,
    paddingBottom: 20,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.45,
    shadowRadius: 24,
    elevation: 20,
  },
  iconBadge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    color: COLORS.textPrimary,
    fontSize: 19,
    ...FONTS.semibold,
    textAlign: 'center',
    marginBottom: 8,
  },
  message: {
    color: COLORS.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    ...FONTS.regular,
    textAlign: 'center',
    marginBottom: 18,
  },
  metricsCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.bgPrimary,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingVertical: 12,
    paddingHorizontal: SPACING.xs,
    marginBottom: 18,
  },
  metricCol: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  metricValue: {
    color: COLORS.textPrimary,
    fontSize: 17,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  metricLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.regular,
    marginTop: 2,
  },
  metricDivider: {
    width: 1,
    height: 28,
    backgroundColor: COLORS.border,
  },
  actionsRow: {
    width: '100%',
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  actionBtn: {
    flex: 1,
    height: 46,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.sm,
  },
  primaryBtn: {
    backgroundColor: COLORS.accent,
  },
  destructiveBtn: {
    backgroundColor: COLORS.error,
  },
  secondaryBtn: {
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  solidBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    ...FONTS.semibold,
  },
  secondaryBtnText: {
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.semibold,
  },
});
