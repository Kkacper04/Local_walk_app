import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { useI18n, type Translations } from '../i18n';
import { ActivityProfile } from '../services/osrm';
import { formatDistance } from '../utils/geo';
import {
  formatElapsedTime,
  formatPaceOrSpeed,
  type NextRouteCue,
} from '../utils/tracking';
import { AppDialog } from './AppDialog';

export interface TrackingHudProps {
  activity: ActivityProfile;
  paused: boolean;
  elapsedSeconds: number;
  coveredMeters: number;
  remainingMeters: number;
  progressRatio: number;
  isOffRoute: boolean;
  distanceToRouteMeters: number;
  followUser: boolean;
  nextCue?: NextRouteCue | null;
  onToggleFollow: () => void;
  onTogglePause: () => void;
  onFinish: () => void;
}

function resolveCueDisplay(
  cue: NextRouteCue,
  t: Translations
): { icon: keyof typeof Feather.glyphMap; text: string; distanceLabel: string } {
  const { maneuverType, modifier, streetName } = cue.step;
  let icon: keyof typeof Feather.glyphMap = 'arrow-up';
  let actionText = t.continueStraight;

  if (maneuverType === 'arrive') {
    icon = 'flag';
    actionText = t.arriveDestination;
  } else if (modifier === 'uturn') {
    icon = 'rotate-ccw';
    actionText = t.turnUTurn;
  } else if (modifier === 'left' || modifier === 'sharp left') {
    icon = 'corner-up-left';
    actionText = t.turnLeft;
  } else if (modifier === 'slight left') {
    icon = 'corner-up-left';
    actionText = t.turnSlightLeft;
  } else if (modifier === 'right' || modifier === 'sharp right') {
    icon = 'corner-up-right';
    actionText = t.turnRight;
  } else if (modifier === 'slight right') {
    icon = 'corner-up-right';
    actionText = t.turnSlightRight;
  }

  const cleanStreet = streetName.trim();
  const text =
    maneuverType !== 'arrive' && cleanStreet
      ? `${actionText} ${t.ontoStreet} ${cleanStreet}`
      : actionText;
  const distM = Math.max(0, cue.distanceToTurnMeters);
  const distanceLabel = distM < 1000 ? `${Math.round(distM)} m` : formatDistance(distM / 1000);

  return { icon, text, distanceLabel };
}

export function TrackingHud({
  activity,
  paused,
  elapsedSeconds,
  coveredMeters,
  remainingMeters,
  progressRatio,
  isOffRoute,
  distanceToRouteMeters,
  followUser,
  nextCue = null,
  onToggleFollow,
  onTogglePause,
  onFinish,
}: TrackingHudProps) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [finishConfirmVisible, setFinishConfirmVisible] = useState(false);

  const clampedProgress = Math.max(0, Math.min(1, Number.isFinite(progressRatio) ? progressRatio : 0));
  const progressPct = Math.round(clampedProgress * 100);
  const safeCovered = Math.max(0, Number.isFinite(coveredMeters) ? coveredMeters : 0);
  const safeRemaining = Math.max(0, Number.isFinite(remainingMeters) ? remainingMeters : 0);
  const totalMeters = safeCovered + safeRemaining;
  const statusLabel =
    totalMeters > 0
      ? `${paused ? `${t.trackingPaused} · ` : ''}${(safeCovered / 1000).toFixed(1)} / ${(totalMeters / 1000).toFixed(1)} km`
      : paused
        ? t.trackingPaused
        : t.trackingLive;
  const remainingLabel =
    safeRemaining < 1000
      ? `${Math.round(safeRemaining)} m`
      : formatDistance(safeRemaining / 1000);
  const paceOrSpeedValue = formatPaceOrSpeed(coveredMeters, elapsedSeconds, activity);
  const paceOrSpeedLabel = activity === 'bicycle' ? t.speedLabel : t.paceLabel;
  const cueDisplay = nextCue ? resolveCueDisplay(nextCue, t) : null;

  return (
    <>
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
      <View style={styles.headerRow}>
        <View style={styles.statusPill}>
          <View
            style={[
              styles.statusDot,
              { backgroundColor: paused ? COLORS.markerWaypoint : COLORS.success },
            ]}
          />
          <MaterialCommunityIcons
            name={activity === 'bicycle' ? 'bike' : 'walk'}
            size={14}
            color={COLORS.textSecondary}
          />
          <Text style={styles.statusText} numberOfLines={1}>
            {statusLabel}
          </Text>
        </View>

        <View style={styles.headerRight}>
          <Text style={styles.progressPct}>{progressPct}%</Text>
          <TouchableOpacity
            style={[styles.followBtn, followUser && styles.followBtnActive]}
            onPress={onToggleFollow}
            activeOpacity={0.75}
            hitSlop={{ top: 5, bottom: 5, left: 5, right: 5 }}
            accessibilityRole="button"
            accessibilityLabel={t.followCamera}
            accessibilityState={{ selected: followUser }}
          >
            <Feather
              name="navigation"
              size={15}
              color={followUser ? '#FFFFFF' : COLORS.textSecondary}
            />
          </TouchableOpacity>
        </View>
      </View>

      {isOffRoute && (
        <View style={styles.offRouteBanner} accessibilityRole="alert">
          <Feather name="alert-triangle" size={15} color={COLORS.markerWaypoint} />
          <Text style={styles.offRouteText} numberOfLines={2}>
            {t.offRouteWarning} ({Math.round(distanceToRouteMeters)} m)
          </Text>
        </View>
      )}

      {cueDisplay && (
        <View
          style={styles.cueStrip}
          accessible
          accessibilityLabel={`${t.nextTurn}: ${cueDisplay.text}, ${cueDisplay.distanceLabel}`}
        >
          <View style={styles.cueIconBadge}>
            <Feather name={cueDisplay.icon} size={15} color={COLORS.accentLight} />
          </View>
          <Text style={styles.cueText} numberOfLines={2}>
            {cueDisplay.text}
          </Text>
          <Text style={styles.cueDistance} numberOfLines={1}>
            {cueDisplay.distanceLabel}
          </Text>
        </View>
      )}

      <View style={styles.progressTrack}>
        <View
          style={[
            styles.progressFill,
            {
              width: `${progressPct}%`,
              backgroundColor: paused ? COLORS.markerWaypoint : COLORS.accent,
            },
          ]}
        />
      </View>

      <View style={styles.metricsStrip}>
        <View style={styles.metricCol}>
          <Text style={styles.metricValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {formatElapsedTime(elapsedSeconds)}
          </Text>
          <Text style={styles.metricLabel} numberOfLines={1}>
            {t.elapsedTime}
          </Text>
        </View>

        <View style={styles.metricDivider} />

        <View style={styles.metricCol}>
          <Text style={styles.metricValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {remainingLabel}
          </Text>
          <Text style={styles.metricLabel} numberOfLines={1}>
            {t.remainingDist}
          </Text>
        </View>

        <View style={styles.metricDivider} />

        <View style={styles.metricCol}>
          <Text style={styles.metricValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {paceOrSpeedValue}
          </Text>
          <Text style={styles.metricLabel} numberOfLines={1}>
            {paceOrSpeedLabel}
          </Text>
        </View>
      </View>

      <View style={styles.actionsRow}>
        <TouchableOpacity
          style={styles.pauseBtn}
          onPress={onTogglePause}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel={paused ? t.resumeTracking : t.pauseTracking}
        >
          <Feather name={paused ? 'play' : 'pause'} size={16} color={COLORS.textPrimary} />
          <Text style={styles.pauseBtnText}>
            {paused ? t.resumeTracking : t.pauseTracking}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.finishBtn}
          onPress={() => setFinishConfirmVisible(true)}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={t.finishTracking}
        >
          <Feather name="square" size={14} color="#FFFFFF" />
          <Text style={styles.finishBtnText}>{t.finishTracking}</Text>
        </TouchableOpacity>
      </View>
      </View>

      <AppDialog
        visible={finishConfirmVisible}
        icon="square"
        tone="danger"
        title={t.finishConfirmTitle}
        message={t.finishConfirmMessage}
        actions={[
          {
            label: t.cancel,
            variant: 'secondary',
            onPress: () => setFinishConfirmVisible(false),
          },
          {
            label: t.finishTracking,
            variant: 'destructive',
            onPress: () => {
              setFinishConfirmVisible(false);
              onFinish();
            },
          },
        ]}
        onRequestClose={() => setFinishConfirmVisible(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: COLORS.bgSecondary,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.38,
    shadowRadius: 16,
    elevation: 24,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.semibold,
    fontVariant: ['tabular-nums'],
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  progressPct: {
    color: COLORS.textSecondary,
    fontSize: 14,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  followBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  followBtnActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  offRouteBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.4)',
    borderRadius: RADIUS.md,
    paddingVertical: SPACING.xs + 2,
    paddingHorizontal: SPACING.md,
    marginBottom: SPACING.sm,
  },
  offRouteText: {
    flex: 1,
    color: '#FCD34D',
    fontSize: 12,
    ...FONTS.semibold,
    fontVariant: ['tabular-nums'],
  },
  cueStrip: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    marginBottom: SPACING.sm,
  },
  cueIconBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: COLORS.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cueText: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 13,
    lineHeight: 18,
    ...FONTS.semibold,
  },
  cueDistance: {
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    overflow: 'hidden',
    marginBottom: SPACING.md,
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  metricsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.sm,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: COLORS.border,
    marginBottom: SPACING.md,
  },
  metricCol: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: SPACING.xs,
  },
  metricValue: {
    color: COLORS.textPrimary,
    fontSize: 18,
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
    height: 30,
    backgroundColor: COLORS.border,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  pauseBtn: {
    flex: 1.55,
    height: 50,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pauseBtnText: {
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.semibold,
  },
  finishBtn: {
    flex: 1,
    height: 50,
    borderRadius: RADIUS.lg,
    backgroundColor: '#C9423B',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  finishBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    ...FONTS.semibold,
  },
});
