/**
 * TransitRouteCard.tsx — Flat, clean, Google Maps–inspired route row.
 * No heavy nested box borders: subtle left accent bar for selected option,
 * crisp tabular ETA, airy badge chain, single metadata line, and honest
 * live-vs-scheduled indicator (shown ONLY on public transit routes).
 */

import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { useI18n } from '../i18n';
import type { PlannedRoute, TransitLeg } from '../services/transitRouting';
import {
  formatArrivalClock,
  formatDepartureCountdown,
  formatEtaMinutes,
  formatTransfersLabel,
  getLegDisplayColor,
  getRouteLabelText,
  hasPublicTransitLeg,
  resolveDepartureBadge,
} from '../utils/navigationHelpers';
import { TransitIcon3D, type TransitIcon3DKind } from './TransitIcon3D';

export interface TransitRouteCardProps {
  route: PlannedRoute;
  selected: boolean;
  isFastest?: boolean;
  onSelect: () => void;
  onStart?: () => void;
  onToggleDetails?: () => void;
  detailsExpanded?: boolean;
}

function renderLegChip(leg: TransitLeg, idx: number, total: number) {
  const color = getLegDisplayColor(leg);
  const isWalk = leg.mode === 'walk';
  const isBike = leg.mode === 'bicycle';
  const isDrive = leg.mode === 'driving';
  const icon3d: TransitIcon3DKind | null =
    leg.mode === 'metro' || leg.mode === 'tram' || leg.mode === 'bus' ? leg.mode : null;
  const badgeText =
    leg.line?.trim() ||
    (leg.mode === 'tram'
      ? 'T'
      : leg.mode === 'bus'
        ? 'B'
        : leg.mode === 'skm'
          ? 'SKM'
          : leg.mode === 'wkd'
            ? 'WKD'
            : leg.mode === 'metro'
              ? 'M'
              : '');

  return (
    <React.Fragment key={leg.id}>
      {isWalk ? (
        <View style={styles.walkLegPill}>
          <Ionicons name="walk" size={12} color={COLORS.textSecondary} />
          <Text style={styles.walkLegText}>{Math.max(1, Math.round(leg.durationMinutes))}'</Text>
        </View>
      ) : isBike ? (
        <View style={[styles.transitBadge, { backgroundColor: COLORS.accent }]}>
          <Ionicons name="bicycle" size={12} color="#FFFFFF" />
        </View>
      ) : isDrive ? (
        <View style={[styles.transitBadge, { backgroundColor: COLORS.route }]}>
          <Ionicons name="car" size={12} color="#FFFFFF" />
        </View>
      ) : (
        <View style={[styles.transitBadge, { backgroundColor: color }]}>
          {icon3d && <TransitIcon3D kind={icon3d} size={14} />}
          <Text style={styles.transitBadgeText}>{badgeText}</Text>
        </View>
      )}
      {idx < total - 1 && (
        <Feather name="chevron-right" size={11} color={COLORS.textMuted} />
      )}
    </React.Fragment>
  );
}

export function TransitRouteCard({
  route,
  selected,
  isFastest = false,
  onSelect,
  onStart,
  onToggleDetails,
  detailsExpanded = false,
}: TransitRouteCardProps) {
  const { t, language } = useI18n();

  const hasTransit = hasPublicTransitLeg(route);
  const hasLiveSched = hasTransit && route.hasLiveSchedule === true;
  const etaStr = formatEtaMinutes(route.totalDurationMinutes, language);
  const depClock = formatArrivalClock(route.departureTime);
  const arrClock = formatArrivalClock(route.arrivalTime);
  const clockPrefix = hasTransit && !hasLiveSched ? '~' : '';
  const arriveClock =
    depClock && arrClock
      ? `${clockPrefix}${depClock} → ${clockPrefix}${arrClock}`
      : arrClock
        ? `${clockPrefix}${arrClock}`
        : '';
  const countdown =
    hasLiveSched && route.nextDepartureInMinutes !== null
      ? formatDepartureCountdown(route.nextDepartureInMinutes, language)
      : '';
  const badge = hasTransit
    ? resolveDepartureBadge(route.status, route.delayMinutes, route.isLive, language)
    : null;
  const effectiveLabel =
    route.label === 'fastest' && !isFastest ? 'alternative' : route.label;
  const showLabelPill = effectiveLabel !== 'alternative';
  const labelText = getRouteLabelText(effectiveLabel, language);
  const transfersText = formatTransfersLabel(route.transfers, language);
  const distText =
    route.totalDistanceKm < 1
      ? `${Math.round(route.totalDistanceKm * 1000)} m`
      : `${route.totalDistanceKm.toFixed(1)} km`;

  const displayLegs = route.legs.filter(
    (l, i) => !(l.mode === 'walk' && l.distanceKm < 0.04 && i > 0 && i < route.legs.length - 1)
  );

  const badgeDotColor =
    badge?.kind === 'live_on_time' || badge?.kind === 'live_gps'
      ? COLORS.success
      : badge?.kind === 'live_delayed'
        ? COLORS.error
        : badge?.kind === 'live_early'
          ? COLORS.water
          : COLORS.textMuted;

  const badgeTextColor =
    badge?.kind === 'live_on_time' || badge?.kind === 'live_gps'
      ? COLORS.accentLight
      : badge?.kind === 'live_delayed'
        ? COLORS.error
        : badge?.kind === 'live_early'
          ? COLORS.water
          : COLORS.textSecondary;

  const hasLeaveCountdown =
    hasLiveSched &&
    typeof route.leaveInMinutes === 'number' &&
    Number.isFinite(route.leaveInMinutes);
  const leaveLabel = hasLeaveCountdown
    ? route.leaveInMinutes! <= 0
      ? t.navLeaveNow
      : t.navLeaveInMin(route.leaveInMinutes!)
    : '';
  const transferRiskLabel =
    hasTransit && route.transferRisk && typeof route.minTransferBufferMin === 'number'
      ? route.transferRisk === 'risky'
        ? t.navTransferRisky(route.minTransferBufferMin)
        : route.transferRisk === 'tight'
          ? t.navTransferTight(route.minTransferBufferMin)
          : t.navTransferSafe(route.minTransferBufferMin)
      : '';
  const showSmartBadges =
    hasTransit &&
    (leaveLabel !== '' ||
      route.avoidsDisruptions === true ||
      route.isLeastWalking === true ||
      transferRiskLabel !== '');

  return (
    <TouchableOpacity
      style={[styles.row, selected && styles.rowSelected]}
      onPress={onSelect}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${etaStr}, ${labelText}${badge ? `, ${badge.label}` : ''}`}
    >
      {selected && <View style={styles.selectedRail} />}

      <View style={styles.body}>
        <View style={styles.topRow}>
          <View style={styles.etaWrap}>
            <Text style={styles.etaText} numberOfLines={1}>
              {etaStr}
            </Text>
            {arriveClock !== '' && (
              <Text style={styles.clockText} numberOfLines={1}>
                {arriveClock}
              </Text>
            )}
            {showLabelPill && (
              <Text
                style={[
                  styles.labelText,
                  effectiveLabel === 'fastest' && styles.labelFastText,
                ]}
                numberOfLines={1}
              >
                {labelText}
              </Text>
            )}
          </View>

          {route.alerts.length > 0 && (
            <View style={styles.alertInline}>
              <Feather name="alert-triangle" size={11} color={COLORS.markerWaypoint} />
              <Text style={styles.alertInlineText}>{route.alerts.length}</Text>
            </View>
          )}
        </View>

        <View style={styles.legsChain}>
          {displayLegs.map((leg, idx) => renderLegChip(leg, idx, displayLegs.length))}
        </View>

        {/* F1 & F2: Live leave-countdown, WTP disruption avoidance, least-walking & transfer confidence */}
        {showSmartBadges && (
          <View style={styles.smartBadgesRow}>
            {leaveLabel !== '' && (
              <View
                style={[
                  styles.smartBadge,
                  route.leaveInMinutes! <= 1
                    ? styles.smartBadgeUrgent
                    : styles.smartBadgeLeave,
                ]}
              >
                <Feather
                  name="clock"
                  size={10.5}
                  color={
                    route.leaveInMinutes! <= 1
                      ? COLORS.markerWaypoint
                      : COLORS.accentLight
                  }
                />
                <Text
                  style={[
                    styles.smartBadgeText,
                    {
                      color:
                        route.leaveInMinutes! <= 1
                          ? COLORS.markerWaypoint
                          : COLORS.accentLight,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {leaveLabel}
                </Text>
              </View>
            )}

            {route.avoidsDisruptions && (
              <View style={[styles.smartBadge, styles.smartBadgeSafe]}>
                <Feather name="shield" size={10.5} color={COLORS.accentLight} />
                <Text
                  style={[styles.smartBadgeText, { color: COLORS.accentLight }]}
                  numberOfLines={1}
                >
                  {t.navBadgeAvoidsDisruptions}
                </Text>
              </View>
            )}

            {route.isLeastWalking && (
              <View style={[styles.smartBadge, styles.smartBadgeWater]}>
                <Ionicons name="walk" size={11} color={COLORS.water} />
                <Text
                  style={[styles.smartBadgeText, { color: COLORS.water }]}
                  numberOfLines={1}
                >
                  {t.navBadgeLeastWalking}
                </Text>
              </View>
            )}

            {transferRiskLabel !== '' && (
              <View
                style={[
                  styles.smartBadge,
                  route.transferRisk === 'risky'
                    ? styles.smartBadgeRisky
                    : route.transferRisk === 'tight'
                      ? styles.smartBadgeUrgent
                      : styles.smartBadgeSafe,
                ]}
              >
                <Feather
                  name={
                    route.transferRisk === 'safe' ? 'check-circle' : 'alert-triangle'
                  }
                  size={10.5}
                  color={
                    route.transferRisk === 'risky'
                      ? COLORS.error
                      : route.transferRisk === 'tight'
                        ? COLORS.markerWaypoint
                        : COLORS.accentLight
                  }
                />
                <Text
                  style={[
                    styles.smartBadgeText,
                    {
                      color:
                        route.transferRisk === 'risky'
                          ? COLORS.error
                          : route.transferRisk === 'tight'
                            ? COLORS.markerWaypoint
                            : COLORS.accentLight,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {transferRiskLabel}
                </Text>
              </View>
            )}
          </View>
        )}

        {/* Single crisp status + metadata line */}
        <View style={styles.metaLine}>
          {hasTransit && countdown !== '' && (
            <Text style={styles.countdownText} numberOfLines={1}>
              {countdown}
            </Text>
          )}
          {hasTransit && badge && (
            <View style={styles.statusInline}>
              <View style={[styles.statusDot, { backgroundColor: badgeDotColor }]} />
              <Text style={[styles.statusText, { color: badgeTextColor }]} numberOfLines={1}>
                {badge.label}
              </Text>
            </View>
          )}
          <Text style={styles.metaText} numberOfLines={1}>
            {distText}
            {hasTransit ? ` · ${transfersText}` : ''}
          </Text>
        </View>

        {selected && (onStart || onToggleDetails) && (
          <View style={styles.actionsRow}>
            {onToggleDetails && (
              <TouchableOpacity
                style={styles.detailsBtn}
                onPress={onToggleDetails}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={detailsExpanded ? t.navHideDetails : t.navDetails}
              >
                <Feather name="list" size={14} color={COLORS.textPrimary} />
                <Text style={styles.detailsBtnText} numberOfLines={1}>
                  {t.navDetails}
                </Text>
              </TouchableOpacity>
            )}
            {onStart && (
              <TouchableOpacity
                style={styles.startBtn}
                onPress={onStart}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel={t.navStartNavigation}
              >
                <Feather name="navigation" size={13} color="#FFFFFF" />
                <Text style={styles.startBtnText} numberOfLines={1}>
                  {t.navStartNavigation}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    position: 'relative',
    paddingVertical: 11,
    paddingHorizontal: SPACING.md,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
  },
  rowSelected: {
    backgroundColor: 'rgba(61, 122, 82, 0.11)',
  },
  selectedRail: {
    position: 'absolute',
    left: 0,
    top: 10,
    bottom: 10,
    width: 3,
    borderRadius: 2,
    backgroundColor: COLORS.accentLight,
  },
  body: {
    flex: 1,
    gap: 5,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  etaWrap: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    flexShrink: 1,
  },
  etaText: {
    color: COLORS.textPrimary,
    fontSize: 18,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  clockText: {
    color: COLORS.textMuted,
    fontSize: 12,
    ...FONTS.medium,
    fontVariant: ['tabular-nums'],
  },
  labelText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    ...FONTS.semibold,
  },
  labelFastText: {
    color: COLORS.accentLight,
  },
  alertInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(229, 160, 55, 0.14)',
  },
  alertInlineText: {
    color: COLORS.markerWaypoint,
    fontSize: 10.5,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  legsChain: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
  },
  walkLegPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  walkLegText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    ...FONTS.medium,
    fontVariant: ['tabular-nums'],
  },
  transitBadge: {
    flexDirection: 'row',
    gap: 4,
    minWidth: 26,
    height: 21,
    paddingHorizontal: 6,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  transitBadgeText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    ...FONTS.bold,
  },
  metaLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  smartBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
  },
  smartBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: RADIUS.pill,
  },
  smartBadgeLeave: {
    backgroundColor: COLORS.accentSoft,
  },
  smartBadgeSafe: {
    backgroundColor: COLORS.accentSoft,
  },
  smartBadgeWater: {
    backgroundColor: COLORS.waterSoft,
  },
  smartBadgeUrgent: {
    backgroundColor: 'rgba(229, 160, 55, 0.16)',
  },
  smartBadgeRisky: {
    backgroundColor: COLORS.errorBg,
  },
  smartBadgeText: {
    fontSize: 10.5,
    ...FONTS.semibold,
    fontVariant: ['tabular-nums'],
  },
  countdownText: {
    color: COLORS.accentLight,
    fontSize: 11.5,
    ...FONTS.semibold,
    fontVariant: ['tabular-nums'],
  },
  statusInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statusDot: {
    width: 5.5,
    height: 5.5,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 11.5,
    ...FONTS.medium,
  },
  metaText: {
    color: COLORS.textMuted,
    fontSize: 11.5,
    ...FONTS.regular,
    fontVariant: ['tabular-nums'],
  },
  actionsRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: 4,
  },
  detailsBtn: {
    flex: 1,
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  detailsBtnText: {
    color: COLORS.textPrimary,
    fontSize: 12.5,
    ...FONTS.semibold,
  },
  startBtn: {
    flex: 1.35,
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
  },
  startBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    ...FONTS.semibold,
  },
});
