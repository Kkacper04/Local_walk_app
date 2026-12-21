/**
 * TransitRouteCard.tsx — Route option card showing ETA, "za X min" countdown,
 * color-coded leg badge chain, honest live-vs-scheduled indicator, and WTP alerts.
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
  const badgeText = leg.line?.trim() || (
    leg.mode === 'tram' ? 'T'
      : leg.mode === 'bus' ? 'B'
        : leg.mode === 'skm' ? 'SKM'
          : leg.mode === 'wkd' ? 'WKD'
            : leg.mode === 'metro' ? 'M'
              : ''
  );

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
          <Text style={styles.transitBadgeText}>{badgeText}</Text>
        </View>
      )}
      {idx < total - 1 && (
        <Feather name="chevron-right" size={12} color={COLORS.textMuted} />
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
  const etaStr = formatEtaMinutes(route.totalDurationMinutes, language);
  const arriveClock = formatArrivalClock(route.arrivalTime);
  const countdown = hasTransit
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

  // Filter out 0-min micro walk connectors when summarizing legs in chain
  const displayLegs = route.legs.filter(
    (l, i) => !(l.mode === 'walk' && l.distanceKm < 0.04 && i > 0 && i < route.legs.length - 1)
  );

  const badgeToneStyle =
    badge?.kind === 'live_on_time'
      ? styles.statusOnTime
      : badge?.kind === 'live_delayed'
        ? styles.statusDelayed
        : badge?.kind === 'live_early'
          ? styles.statusEarly
          : styles.statusScheduled;

  const badgeDotColor =
    badge?.kind === 'live_on_time'
      ? COLORS.success
      : badge?.kind === 'live_delayed'
        ? COLORS.error
        : badge?.kind === 'live_early'
          ? COLORS.water
          : COLORS.textMuted;

  const badgeTextColor =
    badge?.kind === 'live_on_time'
      ? COLORS.accentLight
      : badge?.kind === 'live_delayed'
        ? COLORS.error
        : badge?.kind === 'live_early'
          ? COLORS.water
          : COLORS.textSecondary;

  return (
    <TouchableOpacity
      style={[styles.card, selected && styles.cardSelected]}
      onPress={onSelect}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${etaStr}, ${labelText}${badge ? `, ${badge.label}` : ''}`}
    >
      <View style={styles.topRow}>
        <View style={styles.etaWrap}>
          <Text style={styles.etaText} numberOfLines={1}>
            {etaStr}
          </Text>
          <Text style={styles.clockText} numberOfLines={1}>
            {t.navArriveBy(arriveClock)}
          </Text>
        </View>

        {showLabelPill && (
          <View
            style={[
              styles.labelPill,
              effectiveLabel === 'fastest' && styles.labelPillFast,
            ]}
          >
            <Text
              style={[
                styles.labelPillText,
                effectiveLabel === 'fastest' && styles.labelPillFastText,
              ]}
              numberOfLines={1}
            >
              {labelText}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.legsChain}>
        {displayLegs.map((leg, idx) => renderLegChip(leg, idx, displayLegs.length))}
      </View>

      {(hasTransit || route.alerts.length > 0) && (
        <View style={styles.statusRow}>
          {hasTransit && countdown !== '' && (
            <View style={styles.countdownPill}>
              <Feather name="clock" size={11} color={COLORS.accentLight} />
              <Text style={styles.countdownText} numberOfLines={1}>
                {countdown}
              </Text>
            </View>
          )}

          {hasTransit && badge && (
            <View style={[styles.statusBadge, badgeToneStyle]}>
              <View style={[styles.statusDot, { backgroundColor: badgeDotColor }]} />
              <Text style={[styles.statusText, { color: badgeTextColor }]} numberOfLines={1}>
                {badge.label}
              </Text>
            </View>
          )}

          {route.alerts.length > 0 && (
            <View style={styles.alertBadge}>
              <Feather name="alert-triangle" size={11} color={COLORS.markerWaypoint} />
              <Text style={styles.alertBadgeText} numberOfLines={1}>
                {t.navAlertsActiveCount(route.alerts.length)}
              </Text>
            </View>
          )}
        </View>
      )}

      <View style={styles.metaRow}>
        <Text style={styles.metaText} numberOfLines={1}>
          {distText}
          {hasTransit ? ` · ${transfersText}` : ''}
          {hasTransit && route.walkingMinutes > 0
            ? ` · ${t.navWalkTotal(Math.round(route.walkingMinutes))}`
            : ''}
        </Text>
      </View>

      {selected && (onStart || onToggleDetails) && (
        <View style={styles.actionsRow}>
          {onToggleDetails && (
            <TouchableOpacity
              style={styles.detailsBtn}
              onPress={onToggleDetails}
              activeOpacity={0.78}
              accessibilityRole="button"
              accessibilityLabel={detailsExpanded ? t.navHideDetails : t.navDetails}
            >
              <Feather
                name={detailsExpanded ? 'chevron-down' : 'list'}
                size={14}
                color={COLORS.textPrimary}
              />
              <Text style={styles.detailsBtnText} numberOfLines={1}>
                {detailsExpanded ? t.navHideDetails : t.navDetails}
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
              <Feather name="navigation" size={14} color="#FFFFFF" />
              <Text style={styles.startBtnText} numberOfLines={1}>
                {t.navStartNavigation}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.bgPrimary,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    gap: SPACING.xs + 2,
  },
  cardSelected: {
    borderColor: COLORS.accent,
    backgroundColor: 'rgba(61, 122, 82, 0.08)',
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
    gap: SPACING.sm,
    flexShrink: 1,
  },
  etaText: {
    color: COLORS.textPrimary,
    fontSize: 20,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  clockText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.medium,
    fontVariant: ['tabular-nums'],
  },
  labelPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  labelPillFast: {
    backgroundColor: COLORS.accentSoft,
    borderColor: 'rgba(99, 166, 118, 0.35)',
  },
  labelPillText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    ...FONTS.semibold,
  },
  labelPillFastText: {
    color: COLORS.accentLight,
  },
  legsChain: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
    marginTop: 1,
  },
  walkLegPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: COLORS.bgSegmentTrack,
  },
  walkLegText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    ...FONTS.medium,
    fontVariant: ['tabular-nums'],
  },
  transitBadge: {
    minWidth: 26,
    height: 21,
    paddingHorizontal: 6,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  transitBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    ...FONTS.bold,
  },
  statusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  countdownPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
  },
  countdownText: {
    color: COLORS.accentLight,
    fontSize: 11,
    ...FONTS.semibold,
    fontVariant: ['tabular-nums'],
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  statusScheduled: {
    backgroundColor: COLORS.bgSegmentTrack,
    borderColor: COLORS.border,
  },
  statusOnTime: {
    backgroundColor: COLORS.accentSoft,
    borderColor: 'rgba(78, 148, 101, 0.35)',
  },
  statusDelayed: {
    backgroundColor: COLORS.errorBg,
    borderColor: 'rgba(214, 90, 82, 0.35)',
  },
  statusEarly: {
    backgroundColor: COLORS.waterSoft,
    borderColor: 'rgba(91, 164, 201, 0.35)',
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 11,
    ...FONTS.medium,
  },
  alertBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(229, 160, 55, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(229, 160, 55, 0.35)',
  },
  alertBadgeText: {
    color: COLORS.markerWaypoint,
    fontSize: 11,
    ...FONTS.semibold,
  },
  metaRow: {
    marginTop: 1,
  },
  metaText: {
    color: COLORS.textMuted,
    fontSize: 12,
    ...FONTS.regular,
    fontVariant: ['tabular-nums'],
  },
  actionsRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  detailsBtn: {
    flex: 1,
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  detailsBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.semibold,
  },
  startBtn: {
    flex: 1.4,
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
  },
  startBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    ...FONTS.semibold,
  },
});
