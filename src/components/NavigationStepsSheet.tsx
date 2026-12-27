/**
 * NavigationStepsSheet.tsx — Sleek borderless timeline details view and
 * Google Maps–style split active navigation HUD (compact top maneuver banner
 * + ultra-slim bottom control strip, leaving ~75% of the screen as live map).
 *
 * Uses custom AppDialog for exit confirmations and validates external WTP
 * links with isSafeHttpsUrl before Linking.openURL.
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
  formatEtaMinutes,
  formatLocalizedStepInstruction,
  formatStepDistance,
  formatStopWaitMinutes,
  getLegDisplayColor,
  hasPublicTransitLeg,
  resolveDepartureBadge,
  type ActiveTransitProgress,
} from '../utils/navigationHelpers';
import { formatElapsedTime, formatPaceOrSpeed, type NextRouteCue } from '../utils/tracking';
import { AppDialog } from './AppDialog';
import { TransitIcon3D } from './TransitIcon3D';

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
  onCollapse?: () => void;
}

export function RouteDetailsView({
  route,
  onBack,
  onStart,
  onCollapse,
}: RouteDetailsViewProps) {
  const { t, language } = useI18n();

  return (
    <View style={styles.detailsWrap}>
      <View style={styles.detailsHeader}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={onBack}
          activeOpacity={0.75}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          accessibilityRole="button"
          accessibilityLabel={t.navHideDetails}
        >
          <Feather name="chevron-left" size={18} color={COLORS.textPrimary} />
        </TouchableOpacity>
        <View style={styles.detailsHeaderText}>
          <Text style={styles.detailsTitle} numberOfLines={1}>
            {formatEtaMinutes(route.totalDurationMinutes, language)}
            {route.departureTime && route.arrivalTime && (
              <Text style={styles.detailsSubInline}>
                {'  '}
                {hasPublicTransitLeg(route) && !route.hasLiveSchedule ? '~' : ''}
                {formatArrivalClock(route.departureTime)} →{' '}
                {hasPublicTransitLeg(route) && !route.hasLiveSchedule ? '~' : ''}
                {formatArrivalClock(route.arrivalTime)}
              </Text>
            )}
          </Text>
          <Text style={styles.detailsSub} numberOfLines={1}>
            {t.navStepsTitle}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.headerStartBtn}
          onPress={onStart}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={t.navStartNavigation}
        >
          <Feather name="navigation" size={13} color="#FFFFFF" />
          <Text style={styles.headerStartText}>{t.navStartNavigation}</Text>
        </TouchableOpacity>
        {onCollapse && (
          <TouchableOpacity
            style={styles.backBtn}
            onPress={onCollapse}
            activeOpacity={0.75}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel={t.navCollapseRoutes}
          >
            <Feather name="chevron-down" size={18} color={COLORS.textPrimary} />
          </TouchableOpacity>
        )}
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
          const waitLabel = formatStopWaitMinutes(leg.etaMinutes, language);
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

              <View
                style={[
                  styles.legBody,
                  idx < route.legs.length - 1 && styles.legBodyDivider,
                ]}
              >
                <View style={styles.legTopRow}>
                  {isTransitLeg ? (
                    <View style={[styles.legLineBadge, { backgroundColor: color }]}>
                      {(leg.mode === 'metro' || leg.mode === 'tram' || leg.mode === 'bus') && (
                        <TransitIcon3D kind={leg.mode} size={15} />
                      )}
                      <Text style={styles.legLineBadgeText}>
                        {leg.line || leg.mode.toUpperCase()}
                      </Text>
                    </View>
                  ) : (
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

                {isTransitLeg && (Boolean(leg.departureTime && leg.arrivalTime) || waitLabel !== '' || badge !== null) && (
                  <View style={styles.legStatusRow}>
                    {leg.departureTime && leg.arrivalTime && (
                      <Text style={styles.legClock}>
                        {leg.isLive || route.hasLiveSchedule ? '' : '~'}
                        {formatArrivalClock(leg.departureTime)} →{' '}
                        {leg.isLive || route.hasLiveSchedule ? '' : '~'}
                        {formatArrivalClock(leg.arrivalTime)}
                      </Text>
                    )}
                    {leg.status !== 'unavailable' && waitLabel !== '' && (
                      <Text style={styles.legCountdown}>{waitLabel}</Text>
                    )}
                    {badge && (
                      <Text
                        style={[
                          styles.legStatusLabel,
                          badge.isLive && { color: COLORS.accentLight },
                        ]}
                      >
                        {badge.label}
                      </Text>
                    )}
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

        {hasPublicTransitLeg(route) && !route.hasLiveSchedule && (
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
  transitProgress?: ActiveTransitProgress | null;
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
  transitProgress = null,
  onToggleFollow,
  onTogglePause,
  onExit,
}: ActiveNavigationHudProps) {
  const { t, language } = useI18n();
  const insets = useSafeAreaInsets();
  const [confirmExit, setConfirmExit] = useState(false);

  const hasTransit = hasPublicTransitLeg(route);
  const safeIndex = Math.max(0, Math.min(route.legs.length - 1, activeLegIndex));
  const currentLeg: TransitLeg | undefined = route.legs[safeIndex];
  const progressPct = Math.round(Math.max(0, Math.min(1, progressRatio)) * 100);
  const legColor = currentLeg ? getLegDisplayColor(currentLeg) : COLORS.accent;
  const remainingText = formatStepDistance(remainingMeters);
  const paceActivity = route.mode === 'cycling' ? 'bicycle' : 'foot';
  const hasRealArrival = !hasTransit || route.hasLiveSchedule === true;
  const thirdMetricVal =
    hasTransit || route.mode === 'driving'
      ? hasRealArrival
        ? formatArrivalClock(route.arrivalTime)
        : formatEtaMinutes(route.totalDurationMinutes, language)
      : formatPaceOrSpeed(coveredMeters, elapsedSeconds, paceActivity);
  const thirdMetricLabel =
    hasTransit || route.mode === 'driving'
      ? hasRealArrival
        ? t.navArriveBy('').trim()
        : t.routeTime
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
      text,
      dist: formatStepDistance(nextCue.distanceToTurnMeters),
    };
  })();

  const topTitle = hasTransit && currentLeg
    ? `${currentLeg.fromName} → ${currentLeg.toName}`
    : cueInfo?.text ?? (currentLeg ? `${currentLeg.fromName} → ${currentLeg.toName}` : '');

  const topSub = (() => {
    if (hasTransit && currentLeg) {
      const parts: string[] = [];
      if (route.legs.length > 1) {
        parts.push(t.navLegProgress(safeIndex + 1, route.legs.length));
      }
      parts.push(formatEtaMinutes(currentLeg.durationMinutes, language));
      if (currentLeg.stops) {
        parts.push(formatMetroStops(currentLeg.stops, language));
      }
      if (badge) {
        parts.push(badge.label);
      }
      return parts.join(' · ');
    }
    if (cueInfo) return cueInfo.dist;
    return formatEtaMinutes(route.totalDurationMinutes, language);
  })();

  return (
    <>
      {/* Sleek Google Maps–style floating top maneuver banner */}
      <View
        style={[
          styles.topBannerWrap,
          { top: Math.max(insets.top, 10) + 6 },
        ]}
        pointerEvents="box-none"
      >
        <View style={styles.topBanner}>
          <View style={[styles.bannerAccentBar, { backgroundColor: legColor }]} />
          <View
            style={[
              styles.bannerBadge,
              {
                backgroundColor:
                  hasTransit && currentLeg?.line ? legColor : COLORS.accentSoft,
              },
            ]}
          >
            {hasTransit && currentLeg?.line ? (
              <Text style={styles.bannerLineText}>{currentLeg.line}</Text>
            ) : !hasTransit && cueInfo ? (
              <Feather name={cueInfo.icon} size={19} color={COLORS.accentLight} />
            ) : (
              <Ionicons
                name={
                  currentLeg?.mode === 'bicycle'
                    ? 'bicycle'
                    : currentLeg?.mode === 'driving'
                      ? 'car'
                      : 'walk'
                }
                size={18}
                color={COLORS.accentLight}
              />
            )}
          </View>

          <View style={styles.bannerTextCol}>
            <Text style={styles.bannerTitle} numberOfLines={1}>
              {topTitle}
            </Text>
            <Text style={styles.bannerSub} numberOfLines={1}>
              {topSub}
            </Text>
          </View>

          <TouchableOpacity
            style={[styles.bannerFollowBtn, followUser && styles.bannerFollowActive]}
            onPress={onToggleFollow}
            activeOpacity={0.8}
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

        {hasTransit && transitProgress && (
          <View
            style={[
              styles.alightPill,
              transitProgress.shouldPrepareToAlight && styles.alightPillUrgent,
            ]}
            accessibilityRole="alert"
          >
            <Feather
              name={transitProgress.shouldPrepareToAlight ? 'bell' : 'map-pin'}
              size={13}
              color={
                transitProgress.shouldPrepareToAlight
                  ? COLORS.markerWaypoint
                  : COLORS.accentLight
              }
            />
            <Text
              style={[
                styles.alightText,
                transitProgress.shouldPrepareToAlight && styles.alightTextUrgent,
              ]}
              numberOfLines={1}
            >
              {transitProgress.shouldPrepareToAlight
                ? t.navAlightNextStop(transitProgress.alightStopName)
                : t.navAlightInStops(
                    transitProgress.stopsRemaining,
                    transitProgress.alightStopName
                  )}
            </Text>
          </View>
        )}

        {isOffRoute && (
          <View style={styles.offRoutePill} accessibilityRole="alert">
            <Feather name="alert-triangle" size={13} color={COLORS.markerWaypoint} />
            <Text style={styles.offRouteText} numberOfLines={1}>
              {t.offRouteWarning} ({Math.round(distanceToRouteMeters)} m)
            </Text>
          </View>
        )}
      </View>

      {/* Ultra-slim bottom control strip (~110dp, leaving ~75% live map!) */}
      <View
        style={[
          styles.bottomStrip,
          { paddingBottom: Math.max(insets.bottom, 12) },
        ]}
      >
        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              {
                width: `${progressPct}%`,
                backgroundColor: paused ? COLORS.markerWaypoint : COLORS.accentLight,
              },
            ]}
          />
        </View>

        <View style={styles.stripRow}>
          <View style={styles.metricsGroup}>
            <View style={styles.miniMetric}>
              <Text style={styles.miniMetricVal} numberOfLines={1}>
                {formatElapsedTime(elapsedSeconds)}
              </Text>
              <Text style={styles.miniMetricLbl} numberOfLines={1}>
                {t.elapsedTime}
              </Text>
            </View>
            <View style={styles.miniMetric}>
              <Text style={styles.miniMetricVal} numberOfLines={1}>
                {remainingText}
              </Text>
              <Text style={styles.miniMetricLbl} numberOfLines={1}>
                {t.remainingDist}
              </Text>
            </View>
            <View style={styles.miniMetric}>
              <Text style={styles.miniMetricVal} numberOfLines={1}>
                {thirdMetricVal}
              </Text>
              <Text style={styles.miniMetricLbl} numberOfLines={1}>
                {thirdMetricLabel}
              </Text>
            </View>
          </View>

          <View style={styles.controlsGroup}>
            {hasTransit && route.legs.length > 1 && (
              <>
                <TouchableOpacity
                  style={[styles.circleBtn, safeIndex === 0 && styles.ctrlDisabled]}
                  disabled={safeIndex === 0}
                  onPress={() => onLegIndexChange(Math.max(0, safeIndex - 1))}
                  accessibilityRole="button"
                  accessibilityLabel={t.navPrevLeg}
                >
                  <Feather name="chevron-left" size={17} color={COLORS.textPrimary} />
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.circleBtn,
                    safeIndex >= route.legs.length - 1 && styles.ctrlDisabled,
                  ]}
                  disabled={safeIndex >= route.legs.length - 1}
                  onPress={() =>
                    onLegIndexChange(Math.min(route.legs.length - 1, safeIndex + 1))
                  }
                  accessibilityRole="button"
                  accessibilityLabel={t.navNextLeg}
                >
                  <Feather name="chevron-right" size={17} color={COLORS.textPrimary} />
                </TouchableOpacity>
              </>
            )}

            <TouchableOpacity
              style={styles.circleBtn}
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
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.exitCircleBtn}
              onPress={() => setConfirmExit(true)}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={t.navExitNavigation}
            >
              <Feather name="x" size={18} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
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
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailsHeaderText: {
    flex: 1,
    minWidth: 0,
  },
  detailsTitle: {
    color: COLORS.textPrimary,
    fontSize: 16,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  detailsSubInline: {
    color: COLORS.textMuted,
    fontSize: 12.5,
    ...FONTS.medium,
  },
  detailsSub: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.medium,
  },
  headerStartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 34,
    paddingHorizontal: 13,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
  },
  headerStartText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    ...FONTS.semibold,
  },
  stepsScroll: {
    flexShrink: 1,
  },
  stepsScrollContent: {
    paddingBottom: SPACING.xs,
  },
  legRow: {
    flexDirection: 'row',
    gap: SPACING.sm + 2,
  },
  timelineCol: {
    width: 12,
    alignItems: 'center',
  },
  timelineDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    marginTop: 6,
  },
  timelineLine: {
    width: 2.5,
    flex: 1,
    marginTop: 4,
    marginBottom: -4,
    borderRadius: 2,
  },
  legBody: {
    flex: 1,
    paddingBottom: SPACING.sm + 2,
    marginBottom: SPACING.sm,
    gap: 3,
  },
  legBodyDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  legTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  legLineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  legLineBadgeText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    ...FONTS.bold,
  },
  legTitle: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 13.5,
    ...FONTS.semibold,
  },
  legMeta: {
    color: COLORS.textSecondary,
    fontSize: 11.5,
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
    padding: 7,
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(229, 160, 55, 0.12)',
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
    marginTop: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
    paddingTop: SPACING.sm,
    gap: 5,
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
  },
  disclaimerText: {
    color: COLORS.textMuted,
    fontSize: 10.5,
    lineHeight: 14,
    marginTop: 2,
  },

  // Split Active Navigation HUD
  topBannerWrap: {
    position: 'absolute',
    left: SPACING.md,
    right: SPACING.md,
    zIndex: 26,
    gap: 6,
  },
  topBanner: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm + 2,
    backgroundColor: 'rgba(22, 26, 23, 0.96)',
    borderRadius: 18,
    overflow: 'hidden',
    paddingVertical: 10,
    paddingLeft: SPACING.md + 4,
    paddingRight: SPACING.md,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.38,
    shadowRadius: 12,
    elevation: 10,
  },
  bannerAccentBar: {
    position: 'absolute',
    left: 0,
    top: 10,
    bottom: 10,
    width: 3.5,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
  },
  bannerBadge: {
    minWidth: 38,
    height: 38,
    paddingHorizontal: 6,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerLineText: {
    color: '#FFFFFF',
    fontSize: 13,
    ...FONTS.bold,
  },
  bannerTextCol: {
    flex: 1,
    minWidth: 0,
  },
  bannerTitle: {
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.bold,
  },
  bannerSub: {
    color: COLORS.textSecondary,
    fontSize: 11.5,
    ...FONTS.medium,
    fontVariant: ['tabular-nums'],
    marginTop: 1,
  },
  bannerFollowBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerFollowActive: {
    backgroundColor: COLORS.accent,
  },
  offRoutePill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(34, 28, 16, 0.95)',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  offRouteText: {
    color: COLORS.markerWaypoint,
    fontSize: 11.5,
    ...FONTS.semibold,
  },
  alightPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(22, 28, 24, 0.95)',
    borderWidth: 1,
    borderColor: 'rgba(99, 166, 118, 0.35)',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  alightPillUrgent: {
    backgroundColor: 'rgba(38, 28, 16, 0.96)',
    borderColor: 'rgba(229, 160, 55, 0.55)',
  },
  alightText: {
    color: COLORS.textPrimary,
    fontSize: 11.5,
    ...FONTS.semibold,
  },
  alightTextUrgent: {
    color: COLORS.markerWaypoint,
    ...FONTS.bold,
  },

  bottomStrip: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(22, 25, 23, 0.97)',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: SPACING.md,
    paddingTop: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 24,
    zIndex: 25,
  },
  progressTrack: {
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    overflow: 'hidden',
    marginBottom: 10,
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  stripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  metricsGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  miniMetric: {
    flexShrink: 1,
  },
  miniMetricVal: {
    color: COLORS.textPrimary,
    fontSize: 14,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  miniMetricLbl: {
    color: COLORS.textMuted,
    fontSize: 10,
    ...FONTS.regular,
  },
  controlsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  circleBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctrlDisabled: {
    opacity: 0.35,
  },
  exitCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#C9423B',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
