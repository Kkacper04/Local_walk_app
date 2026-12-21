/**
 * NavigationStepsSheet.tsx — Step-by-step route breakdown & active turn-by-turn HUD.
 *
 * Uses custom AppDialog for exit confirmations (zero Alert.alert) and strictly
 * validates any external WTP alert link with isSafeHttpsUrl before Linking.openURL.
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather, Ionicons } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { useI18n, formatMetroStops } from '../i18n';
import { isSafeHttpsUrl } from '../services/metroAlerts';
import type { PlannedRoute, TransitLeg } from '../services/transitRouting';
import {
  formatArrivalClock,
  formatDepartureCountdown,
  formatEtaMinutes,
  formatLocalizedStepInstruction,
  formatStepDistance,
  getLegDisplayColor,
  resolveDepartureBadge,
} from '../utils/navigationHelpers';
import { formatElapsedTime, formatPaceOrSpeed, type NextRouteCue } from '../utils/tracking';
import { AppDialog } from './AppDialog';

async function openAlertUrl(url: string): Promise<void> {
  if (!isSafeHttpsUrl(url)) return;
  try {
    const clean = url.trim();
    const ok = await Linking.canOpenURL(clean);
    if (ok) {
      await Linking.openURL(clean);
    }
  } catch {
    // Ignore unsupported external links
  }
}

export interface RouteDetailsViewProps {
  route: PlannedRoute;
  onBack: () => void;
  onStart: () => void;
}

export function RouteDetailsView({ route, onBack, onStart }: RouteDetailsViewProps) {
  const { t, language } = useI18n();

  return (
    <View style={styles.detailsWrap}>
      <View style={styles.detailsHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={onBack}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel={t.navHideDetails}
        >
          <Feather name="chevron-left" size={18} color={COLORS.textPrimary} />
        </TouchableOpacity>
        <View style={styles.detailsHeaderText}>
          <Text style={styles.detailsTitle} numberOfLines={1}>
            {t.navStepsTitle}
          </Text>
          <Text style={styles.detailsSub} numberOfLines={1}>
            {formatEtaMinutes(route.totalDurationMinutes, language)} ·{' '}
            {t.navArriveBy(formatArrivalClock(route.arrivalTime))}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.headerStartBtn}
          onPress={onStart}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={t.navStartNavigation}
        >
          <Feather name="navigation" size={14} color="#FFFFFF" />
          <Text style={styles.headerStartText}>{t.navStartNavigation}</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.stepsScroll}
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled
        contentContainerStyle={styles.stepsScrollContent}
      >
        {route.legs.map((leg, idx) => {
          const color = getLegDisplayColor(leg);
          const isWalk = leg.mode === 'walk';
          const badge = resolveDepartureBadge(leg.status, leg.delayMinutes, leg.isLive, language);
          const countdown = formatDepartureCountdown(leg.etaMinutes, language);
          const isTransitLeg =
            leg.mode === 'metro' ||
            leg.mode === 'tram' ||
            leg.mode === 'bus' ||
            leg.mode === 'skm' ||
            leg.mode === 'wkd';

          return (
            <View key={leg.id} style={styles.legRow}>
              <View style={styles.timelineCol}>
                <View
                  style={[
                    styles.timelineDot,
                    { backgroundColor: isWalk ? COLORS.textMuted : color },
                  ]}
                />
                {idx < route.legs.length - 1 && (
                  <View
                    style={[
                      styles.timelineLine,
                      {
                        backgroundColor: isWalk ? COLORS.borderStrong : color,
                      },
                    ]}
                  />
                )}
              </View>

              <View style={styles.legCard}>
                <View style={styles.legTopRow}>
                  {isTransitLeg ? (
                    <View style={[styles.legLineBadge, { backgroundColor: color }]}>
                      <Text style={styles.legLineBadgeText}>
                        {leg.line || leg.mode.toUpperCase()}
                      </Text>
                    </View>
                  ) : (
                    <View style={styles.legModeIcon}>
                      <Ionicons
                        name={
                          leg.mode === 'bicycle'
                            ? 'bicycle'
                            : leg.mode === 'driving'
                              ? 'car'
                              : 'walk'
                        }
                        size={14}
                        color={isWalk ? COLORS.textSecondary : COLORS.accentLight}
                      />
                    </View>
                  )}
                  <Text style={styles.legTitle} numberOfLines={2}>
                    {leg.fromName} → {leg.toName}
                  </Text>
                </View>

                <Text style={styles.legMeta} numberOfLines={2}>
                  {formatEtaMinutes(leg.durationMinutes, language)} ·{' '}
                  {formatStepDistance(leg.distanceKm * 1000)}
                  {leg.stops ? ` · ${formatMetroStops(leg.stops, language)}` : ''}
                  {leg.headsign ? ` · ${leg.headsign}` : ''}
                </Text>

                {isTransitLeg && (
                  <View style={styles.legStatusRow}>
                    {leg.departureTime && (
                      <Text style={styles.legClock}>
                        {formatArrivalClock(leg.departureTime)} → {formatArrivalClock(leg.arrivalTime)}
                      </Text>
                    )}
                    {countdown !== '' && (
                      <Text style={styles.legCountdown}>{countdown}</Text>
                    )}
                    <Text
                      style={[
                        styles.legStatusLabel,
                        badge.isLive && { color: COLORS.accentLight },
                      ]}
                    >
                      {badge.label}
                    </Text>
                  </View>
                )}

                {leg.alerts.map((alert) => (
                  <View key={alert.id} style={styles.legAlertBox}>
                    <Feather name="alert-triangle" size={12} color={COLORS.markerWaypoint} />
                    <View style={styles.legAlertCol}>
                      <Text style={styles.legAlertTitle} numberOfLines={2}>
                        {alert.title}
                      </Text>
                      {isSafeHttpsUrl(alert.url) && (
                        <TouchableOpacity
                          onPress={() => void openAlertUrl(alert.url)}
                          hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                          accessibilityRole="link"
                        >
                          <Text style={styles.legAlertLink}>{t.navAlertsOpenWtp}</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                ))}
              </View>
            </View>
          );
        })}

        {route.steps.length > 0 && route.mode !== 'transit' && (
          <View style={styles.turnsSection}>
            {route.steps.map((step) => (
              <View key={step.id} style={styles.turnRow}>
                <Feather name="corner-up-right" size={13} color={COLORS.accentLight} />
                <Text style={styles.turnText} numberOfLines={2}>
                  {formatLocalizedStepInstruction(step, language)}
                </Text>
              </View>
            ))}
          </View>
        )}

        {route.mode === 'transit' && !route.isLive && (
          <Text style={styles.disclaimerText}>{t.navScheduleDisclaimer}</Text>
        )}
      </ScrollView>
    </View>
  );
}

export interface ActiveNavigationHudProps {
  route: PlannedRoute;
  activeLegIndex: number;
  onLegIndexChange: (index: number) => void;
  elapsedSeconds: number;
  coveredMeters: number;
  remainingMeters: number;
  progressRatio: number;
  isOffRoute: boolean;
  distanceToRouteMeters: number;
  followUser: boolean;
  paused: boolean;
  nextCue: NextRouteCue | null;
  onToggleFollow: () => void;
  onTogglePause: () => void;
  onExit: () => void;
}

export function ActiveNavigationHud({
  route,
  activeLegIndex,
  onLegIndexChange,
  elapsedSeconds,
  coveredMeters,
  remainingMeters,
  progressRatio,
  isOffRoute,
  distanceToRouteMeters,
  followUser,
  paused,
  nextCue,
  onToggleFollow,
  onTogglePause,
  onExit,
}: ActiveNavigationHudProps) {
  const { t, language } = useI18n();
  const insets = useSafeAreaInsets();
  const [confirmExit, setConfirmExit] = useState(false);

  const safeIndex = Math.max(0, Math.min(route.legs.length - 1, activeLegIndex));
  const currentLeg: TransitLeg | undefined = route.legs[safeIndex];
  const progressPct = Math.round(Math.max(0, Math.min(1, progressRatio)) * 100);
  const legColor = currentLeg ? getLegDisplayColor(currentLeg) : COLORS.accent;
  const remainingText = formatStepDistance(remainingMeters);
  const paceActivity = route.mode === 'cycling' ? 'bicycle' : 'foot';
  const speedOrPace =
    route.mode === 'transit' || route.mode === 'driving'
      ? formatArrivalClock(route.arrivalTime)
      : formatPaceOrSpeed(coveredMeters, elapsedSeconds, paceActivity);
  const thirdMetricLabel =
    route.mode === 'transit' || route.mode === 'driving'
      ? t.navArriveBy('').trim()
      : route.mode === 'cycling'
        ? t.speedLabel
        : t.paceLabel;

  const badge = currentLeg
    ? resolveDepartureBadge(
        currentLeg.status,
        currentLeg.delayMinutes,
        currentLeg.isLive,
        language
      )
    : null;

  const cueInfo = (() => {
    if (!nextCue) return null;
    const { maneuverType, modifier, streetName } = nextCue.step;
    let icon: React.ComponentProps<typeof Feather>['name'] = 'arrow-up';
    let action = t.continueStraight;
    if (maneuverType === 'arrive') {
      icon = 'flag';
      action = t.arriveDestination;
    } else if (modifier === 'uturn') {
      icon = 'rotate-ccw';
      action = t.turnUTurn;
    } else if (modifier === 'left' || modifier === 'sharp left') {
      icon = 'corner-up-left';
      action = t.turnLeft;
    } else if (modifier === 'slight left') {
      icon = 'corner-up-left';
      action = t.turnSlightLeft;
    } else if (modifier === 'right' || modifier === 'sharp right') {
      icon = 'corner-up-right';
      action = t.turnRight;
    } else if (modifier === 'slight right') {
      icon = 'corner-up-right';
      action = t.turnSlightRight;
    }
    const cleanStreet = streetName?.trim() || '';
    const text =
      maneuverType !== 'arrive' && cleanStreet
        ? `${action} ${t.ontoStreet} ${cleanStreet}`
        : action;
    return {
      icon,
      text: `${text} · ${formatStepDistance(nextCue.distanceToTurnMeters)}`,
    };
  })();

  const cueLabel = cueInfo
    ? cueInfo.text
    : currentLeg
      ? `${currentLeg.fromName} → ${currentLeg.toName}`
      : '';

  return (
    <>
      <View
        style={[
          styles.activeSheet,
          { paddingBottom: Math.max(insets.bottom, 16) },
        ]}
      >
        <View style={styles.activeHeaderRow}>
          <View style={styles.activePill}>
            <View
              style={[
                styles.activeDot,
                { backgroundColor: paused ? COLORS.markerWaypoint : COLORS.success },
              ]}
            />
            <Text style={styles.activePillText} numberOfLines={1}>
              {paused ? t.trackingPaused : t.navActiveTitle} ·{' '}
              {formatEtaMinutes(route.totalDurationMinutes, language)}
            </Text>
          </View>
          <TouchableOpacity
            style={[styles.followBtn, followUser && styles.followBtnActive]}
            onPress={onToggleFollow}
            activeOpacity={0.78}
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

        {isOffRoute && (
          <View style={styles.offRouteBox} accessibilityRole="alert">
            <Feather name="alert-triangle" size={14} color={COLORS.markerWaypoint} />
            <Text style={styles.offRouteText} numberOfLines={2}>
              {t.offRouteWarning} ({Math.round(distanceToRouteMeters)} m)
            </Text>
          </View>
        )}

        {currentLeg && (
          <View style={[styles.activeLegCard, { borderLeftColor: legColor }]}>
            <View style={styles.activeLegTop}>
              {currentLeg.line ? (
                <View style={[styles.legLineBadge, { backgroundColor: legColor }]}>
                  <Text style={styles.legLineBadgeText}>{currentLeg.line}</Text>
                </View>
              ) : (
                <Ionicons
                  name={
                    currentLeg.mode === 'bicycle'
                      ? 'bicycle'
                      : currentLeg.mode === 'driving'
                        ? 'car'
                        : 'walk'
                  }
                  size={16}
                  color={COLORS.accentLight}
                />
              )}
              <Text style={styles.activeLegTitle} numberOfLines={2}>
                {route.mode === 'transit'
                  ? `${currentLeg.fromName} → ${currentLeg.toName}`
                  : cueLabel}
              </Text>
            </View>
            <View style={styles.activeLegMetaRow}>
              <Text style={styles.activeLegMeta} numberOfLines={1}>
                {route.legs.length > 1
                  ? `${t.navLegProgress(safeIndex + 1, route.legs.length)} · `
                  : ''}
                {formatEtaMinutes(currentLeg.durationMinutes, language)}
                {currentLeg.stops ? ` · ${formatMetroStops(currentLeg.stops, language)}` : ''}
              </Text>
              {badge && route.mode === 'transit' && (
                <Text style={styles.activeLegBadgeText} numberOfLines={1}>
                  {badge.label}
                </Text>
              )}
            </View>
          </View>
        )}

        {route.mode === 'transit' && route.legs.length > 1 && (
          <View style={styles.stepperRow}>
            <TouchableOpacity
              style={[styles.stepperBtn, safeIndex === 0 && styles.stepperDisabled]}
              disabled={safeIndex === 0}
              onPress={() => onLegIndexChange(Math.max(0, safeIndex - 1))}
              accessibilityRole="button"
              accessibilityLabel={t.navPrevLeg}
            >
              <Feather name="chevron-left" size={14} color={COLORS.textPrimary} />
              <Text style={styles.stepperText}>{t.navPrevLeg}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.stepperBtn,
                safeIndex >= route.legs.length - 1 && styles.stepperDisabled,
              ]}
              disabled={safeIndex >= route.legs.length - 1}
              onPress={() =>
                onLegIndexChange(Math.min(route.legs.length - 1, safeIndex + 1))
              }
              accessibilityRole="button"
              accessibilityLabel={t.navNextLeg}
            >
              <Text style={styles.stepperText}>{t.navNextLeg}</Text>
              <Feather name="chevron-right" size={14} color={COLORS.textPrimary} />
            </TouchableOpacity>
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

        <View style={styles.metricsRow}>
          <View style={styles.metricCol}>
            <Text style={styles.metricValue} numberOfLines={1}>
              {formatElapsedTime(elapsedSeconds)}
            </Text>
            <Text style={styles.metricLabel}>{t.elapsedTime}</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metricCol}>
            <Text style={styles.metricValue} numberOfLines={1}>
              {remainingText}
            </Text>
            <Text style={styles.metricLabel}>{t.remainingDist}</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metricCol}>
            <Text style={styles.metricValue} numberOfLines={1}>
              {speedOrPace}
            </Text>
            <Text style={styles.metricLabel}>{thirdMetricLabel}</Text>
          </View>
        </View>

        <View style={styles.activeActionsRow}>
          <TouchableOpacity
            style={styles.pauseBtn}
            onPress={onTogglePause}
            activeOpacity={0.78}
            accessibilityRole="button"
            accessibilityLabel={paused ? t.resumeTracking : t.pauseTracking}
          >
            <Feather
              name={paused ? 'play' : 'pause'}
              size={15}
              color={COLORS.textPrimary}
            />
            <Text style={styles.pauseBtnText}>
              {paused ? t.resumeTracking : t.pauseTracking}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.exitBtn}
            onPress={() => setConfirmExit(true)}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={t.navExitNavigation}
          >
            <Feather name="x" size={16} color="#FFFFFF" />
            <Text style={styles.exitBtnText}>{t.navExitNavigation}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <AppDialog
        visible={confirmExit}
        icon="navigation-2"
        tone="danger"
        title={t.navExitConfirmTitle}
        message={t.navExitConfirmMessage}
        actions={[
          {
            label: t.cancel,
            variant: 'secondary',
            onPress: () => setConfirmExit(false),
          },
          {
            label: t.navExitNavigation,
            variant: 'destructive',
            onPress: () => {
              setConfirmExit(false);
              onExit();
            },
          },
        ]}
        onRequestClose={() => setConfirmExit(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  detailsWrap: {
    flexShrink: 1,
  },
  detailsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailsHeaderText: {
    flex: 1,
    minWidth: 0,
  },
  detailsTitle: {
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.bold,
  },
  detailsSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.medium,
    fontVariant: ['tabular-nums'],
  },
  headerStartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
  },
  headerStartText: {
    color: '#FFFFFF',
    fontSize: 13,
    ...FONTS.semibold,
  },
  stepsScroll: {
    flexShrink: 1,
  },
  stepsScrollContent: {
    paddingBottom: SPACING.sm,
  },
  legRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  timelineCol: {
    width: 14,
    alignItems: 'center',
  },
  timelineDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginTop: 12,
  },
  timelineLine: {
    width: 2.5,
    flex: 1,
    marginTop: 4,
    marginBottom: -8,
    borderRadius: 2,
  },
  legCard: {
    flex: 1,
    backgroundColor: COLORS.bgPrimary,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.sm + 2,
    marginBottom: SPACING.sm,
    gap: 4,
  },
  legTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  legLineBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  legLineBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    ...FONTS.bold,
  },
  legModeIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: COLORS.bgSegmentTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  legTitle: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.semibold,
  },
  legMeta: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.regular,
    fontVariant: ['tabular-nums'],
  },
  legStatusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  legClock: {
    color: COLORS.textPrimary,
    fontSize: 11,
    ...FONTS.semibold,
    fontVariant: ['tabular-nums'],
  },
  legCountdown: {
    color: COLORS.accentLight,
    fontSize: 11,
    ...FONTS.semibold,
  },
  legStatusLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.medium,
  },
  legAlertBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: 4,
    padding: SPACING.xs + 2,
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(229, 160, 55, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(229, 160, 55, 0.28)',
  },
  legAlertCol: {
    flex: 1,
    gap: 2,
  },
  legAlertTitle: {
    color: COLORS.textPrimary,
    fontSize: 11,
    ...FONTS.medium,
  },
  legAlertLink: {
    color: COLORS.markerWaypoint,
    fontSize: 11,
    ...FONTS.semibold,
    textDecorationLine: 'underline',
  },
  turnsSection: {
    marginTop: SPACING.xs,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: SPACING.sm,
    gap: SPACING.xs + 2,
  },
  turnRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.sm,
  },
  turnText: {
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    ...FONTS.regular,
  },
  disclaimerText: {
    color: COLORS.textMuted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: SPACING.xs,
  },

  activeSheet: {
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
    zIndex: 25,
  },
  activeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
  },
  activePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  activeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  activePillText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.semibold,
    fontVariant: ['tabular-nums'],
  },
  followBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  followBtnActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accentLight,
  },
  offRouteBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(229, 160, 55, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(229, 160, 55, 0.38)',
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs + 2,
    marginBottom: SPACING.sm,
  },
  offRouteText: {
    flex: 1,
    color: COLORS.markerWaypoint,
    fontSize: 12,
    ...FONTS.semibold,
  },
  activeLegCard: {
    backgroundColor: COLORS.bgPrimary,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderLeftWidth: 4,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    marginBottom: SPACING.sm,
    gap: 4,
  },
  activeLegTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  activeLegTitle: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 14,
    ...FONTS.semibold,
  },
  activeLegMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  activeLegMeta: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.medium,
  },
  activeLegBadgeText: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.medium,
  },
  stepperRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  stepperBtn: {
    flex: 1,
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  stepperDisabled: {
    opacity: 0.4,
  },
  stepperText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    ...FONTS.semibold,
  },
  progressTrack: {
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    overflow: 'hidden',
    marginBottom: SPACING.sm,
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.xs + 2,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: COLORS.border,
    marginBottom: SPACING.md,
  },
  metricCol: {
    flex: 1,
    alignItems: 'center',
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
    marginTop: 1,
  },
  metricDivider: {
    width: 1,
    height: 28,
    backgroundColor: COLORS.border,
  },
  activeActionsRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  pauseBtn: {
    flex: 1.4,
    height: 48,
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
    fontSize: 14,
    ...FONTS.semibold,
  },
  exitBtn: {
    flex: 1,
    height: 48,
    borderRadius: RADIUS.lg,
    backgroundColor: '#C9423B',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  exitBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    ...FONTS.semibold,
  },
});
