import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Slider from '@react-native-community/slider';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { useI18n, formatMetroStops } from '../i18n';
import type { LatLng, RoutePreference } from '../utils/geo';
import {
  MetroLineId,
  MetroDirection,
  MetroWalkMode,
  MetroStation,
  MetroRideSegment,
  getMetroLine,
  findNearestMetroStation,
  getMaxStopsInDirection,
  computeMetroRide,
} from '../data/warsawMetro';
import {
  isSafeHttpsUrl,
  type MetroAlert,
  type MetroAlertsSnapshot,
} from '../services/metroAlerts';

const WALK_QUICK_DISTANCES = [2, 4, 6, 10];

export interface MetroWalkPlanRequest {
  ride: MetroRideSegment;
  walkMode: MetroWalkMode;
  walkDistanceKm: number;
  routePreference: RoutePreference;
}

export interface MetroPlannerModalProps {
  visible: boolean;
  startPoint: LatLng;
  alerts: MetroAlertsSnapshot | null;
  alertsLoading: boolean;
  initialTab?: 'plan' | 'alerts';
  defaultWalkDistanceKm: number;
  defaultRoutePreference?: RoutePreference;
  onRefreshAlerts: () => void;
  onPlanTrip: (req: MetroWalkPlanRequest) => void;
  onClose: () => void;
}

function formatAlertDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm} ${hh}:${min}`;
}

async function openWtpUrl(url: string): Promise<void> {
  if (!isSafeHttpsUrl(url)) return;
  try {
    const cleanUrl = url.trim();
    const supported = await Linking.canOpenURL(cleanUrl);
    if (supported) {
      await Linking.openURL(cleanUrl);
    }
  } catch {
    // Ignore unsupported or failed external links
  }
}

export function MetroPlannerModal({
  visible,
  startPoint,
  alerts,
  alertsLoading,
  initialTab = 'plan',
  defaultWalkDistanceKm,
  defaultRoutePreference = 'standard',
  onRefreshAlerts,
  onPlanTrip,
  onClose,
}: MetroPlannerModalProps) {
  const { t, language } = useI18n();
  const insets = useSafeAreaInsets();
  const stationsScrollRef = useRef<ScrollView>(null);
  const stationChipXRef = useRef<Record<string, number>>({});

  const scrollToStation = useCallback((stationId: string, animated = true) => {
    const x = stationChipXRef.current[stationId];
    if (typeof x === 'number') {
      stationsScrollRef.current?.scrollTo({ x: Math.max(0, x - 24), animated });
    }
  }, []);

  const [activeTab, setActiveTab] = useState<'plan' | 'alerts'>(initialTab);
  const [selectedLine, setSelectedLine] = useState<MetroLineId>('M1');
  const [selectedStationId, setSelectedStationId] = useState<string>('m1-centrum');
  const [direction, setDirection] = useState<MetroDirection>('forward');
  const [stops, setStops] = useState<number>(4);
  const [walkMode, setWalkMode] = useState<MetroWalkMode>('loop');
  const [walkDistanceKm, setWalkDistanceKm] = useState<number>(4);
  const [routePreference, setRoutePreference] = useState<RoutePreference>(defaultRoutePreference);

  useEffect(() => {
    if (!visible) return;
    setActiveTab(initialTab);

    const nearest = findNearestMetroStation(startPoint);
    const line = nearest.station.line;
    const stationId = nearest.station.id;
    const fwdMax = getMaxStopsInDirection(line, stationId, 'forward');
    const dir: MetroDirection = fwdMax > 0 ? 'forward' : 'backward';
    const dirMax = getMaxStopsInDirection(line, stationId, dir);

    setSelectedLine(line);
    setSelectedStationId(stationId);
    setDirection(dir);
    setStops(Math.max(1, Math.min(dirMax || 1, 4)));
    setWalkDistanceKm(
      Math.max(1, Math.min(30, Math.round(defaultWalkDistanceKm * 2) / 2))
    );
    setRoutePreference(defaultRoutePreference);
  }, [visible, initialTab, startPoint, defaultWalkDistanceKm, defaultRoutePreference]);

  const lineMeta = useMemo(() => getMetroLine(selectedLine), [selectedLine]);

  useEffect(() => {
    if (!visible || activeTab !== 'plan') return;
    const timer = setTimeout(() => {
      scrollToStation(selectedStationId, true);
    }, 60);
    return () => clearTimeout(timer);
  }, [visible, activeTab, selectedLine, selectedStationId, scrollToStation]);
  const nearestOnLine = useMemo(
    () => findNearestMetroStation(startPoint, selectedLine),
    [startPoint, selectedLine]
  );

  const maxStops = useMemo(
    () => getMaxStopsInDirection(selectedLine, selectedStationId, direction),
    [selectedLine, selectedStationId, direction]
  );

  const clampedStops = maxStops > 0 ? Math.max(1, Math.min(maxStops, stops)) : 0;

  const ride = useMemo(
    () =>
      maxStops > 0
        ? computeMetroRide(selectedLine, selectedStationId, direction, clampedStops)
        : null,
    [selectedLine, selectedStationId, direction, clampedStops, maxStops]
  );

  const handleSelectLine = (nextLine: MetroLineId) => {
    const nearest = findNearestMetroStation(startPoint, nextLine);
    const stationId = nearest.station.id;
    const keepDirMax = getMaxStopsInDirection(nextLine, stationId, direction);
    const nextDir: MetroDirection =
      keepDirMax > 0 ? direction : direction === 'forward' ? 'backward' : 'forward';
    const nextMax = getMaxStopsInDirection(nextLine, stationId, nextDir);

    setSelectedLine(nextLine);
    setSelectedStationId(stationId);
    setDirection(nextDir);
    setStops((prev) => Math.max(1, Math.min(nextMax || 1, prev)));
  };

  const handleSelectStation = (station: MetroStation) => {
    const keepDirMax = getMaxStopsInDirection(selectedLine, station.id, direction);
    const nextDir: MetroDirection =
      keepDirMax > 0 ? direction : direction === 'forward' ? 'backward' : 'forward';
    const nextMax = getMaxStopsInDirection(selectedLine, station.id, nextDir);

    setSelectedStationId(station.id);
    setDirection(nextDir);
    setStops((prev) => Math.max(1, Math.min(nextMax || 1, prev)));
  };

  const handleSelectDirection = (nextDir: MetroDirection) => {
    const nextMax = getMaxStopsInDirection(selectedLine, selectedStationId, nextDir);
    setDirection(nextDir);
    if (nextMax > 0) {
      setStops((prev) => Math.max(1, Math.min(nextMax, prev)));
    }
  };

  const handlePlanPress = () => {
    if (!ride) return;
    onPlanTrip({
      ride,
      walkMode,
      walkDistanceKm,
      routePreference,
    });
  };

  const routeStyleSubtitle =
    routePreference === 'riverside'
      ? t.routeStyleRiversideSub
      : routePreference === 'green'
        ? t.routeStyleGreenSub
        : t.routeStyleStandardSub;

  const m1ActiveCount = alerts?.activeByLine.M1.length ?? 0;
  const m2ActiveCount = alerts?.activeByLine.M2.length ?? 0;
  const totalActiveAlerts = alerts?.allActive.length ?? 0;
  const selectedLineAlerts = alerts?.activeByLine[selectedLine] ?? [];
  const activeLineColor = selectedLine === 'M2' ? COLORS.metroM2 : COLORS.metroM1;
  const activeLineSoft = selectedLine === 'M2' ? COLORS.metroM2Soft : COLORS.metroM1Soft;

  const renderLineStatusDot = (line: MetroLineId) => {
    if (alerts?.offlineFallback) {
      return <View style={[styles.statusDot, { backgroundColor: COLORS.textMuted }]} />;
    }
    const count = line === 'M1' ? m1ActiveCount : m2ActiveCount;
    return (
      <View
        style={[
          styles.statusDot,
          { backgroundColor: count > 0 ? COLORS.error : COLORS.success },
        ]}
      />
    );
  };

  const renderAlertCard = (line: MetroLineId, lineAlerts: MetroAlert[]) => {
    const badgeColor = line === 'M2' ? COLORS.metroM2 : COLORS.metroM1;
    const isChecking = alerts === null && alertsLoading;
    const isOffline = Boolean(alerts?.offlineFallback) && lineAlerts.length === 0;
    return (
      <View key={line} style={styles.alertLineCard}>
        <View style={styles.alertLineHeader}>
          <View style={[styles.lineBadge, { backgroundColor: badgeColor }]}>
            <Text style={styles.lineBadgeText}>{line}</Text>
          </View>
          <Text style={styles.alertLineTitle}>
            {getMetroLine(line).name}
          </Text>
          <View style={styles.alertLineStatus}>
            {isChecking ? (
              <>
                <ActivityIndicator size="small" color={COLORS.accent} />
                <Text style={styles.alertStatusMuted}>{t.metroRefresh}...</Text>
              </>
            ) : isOffline ? (
              <>
                <Feather name="wifi-off" size={14} color={COLORS.textMuted} />
                <Text style={styles.alertStatusMuted}>{t.metroStatusOffline}</Text>
              </>
            ) : lineAlerts.length === 0 ? (
              <>
                <Feather name="check-circle" size={14} color={COLORS.success} />
                <Text style={styles.alertStatusOk}>{t.metroStatusOk}</Text>
              </>
            ) : (
              <>
                <Feather name="alert-triangle" size={14} color={COLORS.error} />
                <Text style={styles.alertStatusIssues}>
                  {t.metroStatusIssues} ({lineAlerts.length})
                </Text>
              </>
            )}
          </View>
        </View>

        {lineAlerts.map((alert) => (
          <View key={alert.id} style={styles.alertItem}>
            <Text style={styles.alertItemTitle}>{alert.title}</Text>
            {alert.summary ? (
              <Text style={styles.alertItemSummary}>{alert.summary}</Text>
            ) : null}
            <View style={styles.alertItemFooter}>
              <Text style={styles.alertItemDate}>{formatAlertDate(alert.updatedAt)}</Text>
              {isSafeHttpsUrl(alert.url) ? (
                <TouchableOpacity
                  style={styles.wtpLinkBtn}
                  onPress={() => openWtpUrl(alert.url)}
                  activeOpacity={0.7}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessibilityRole="link"
                  accessibilityLabel={t.metroOpenWtp}
                >
                  <Text style={styles.wtpLinkText}>{t.metroOpenWtp}</Text>
                  <Feather name="external-link" size={12} color={COLORS.accentLight} />
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        ))}
      </View>
    );
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.container,
          {
            paddingTop: Math.max(insets.top, 10),
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}
      >
        <View style={styles.grabberRow}>
          <View style={styles.grabber} />
        </View>

        <View style={styles.header}>
          <Text style={styles.title}>{t.metroTitle}</Text>
          <TouchableOpacity
            style={styles.closeButton}
            onPress={onClose}
            activeOpacity={0.7}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel={t.close}
          >
            <Feather name="x" size={20} color={COLORS.textPrimary} />
          </TouchableOpacity>
        </View>

        <View style={styles.tabTrack}>
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'plan' && styles.tabBtnActive]}
            onPress={() => setActiveTab('plan')}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel={t.metroTabPlan}
            accessibilityState={{ selected: activeTab === 'plan' }}
          >
            <Text style={[styles.tabText, activeTab === 'plan' && styles.tabTextActive]}>
              {t.metroTabPlan}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'alerts' && styles.tabBtnActive]}
            onPress={() => setActiveTab('alerts')}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel={t.metroTabAlerts}
            accessibilityState={{ selected: activeTab === 'alerts' }}
          >
            <Text style={[styles.tabText, activeTab === 'alerts' && styles.tabTextActive]}>
              {t.metroTabAlerts}
            </Text>
            {totalActiveAlerts > 0 && (
              <View style={styles.tabBadge}>
                <Text style={styles.tabBadgeText}>{totalActiveAlerts}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {activeTab === 'plan' ? (
          <View style={styles.planBody}>
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.scrollContent}
            >
              {selectedLineAlerts.length > 0 && (
                <TouchableOpacity
                  style={styles.warningCard}
                  onPress={() => setActiveTab('alerts')}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel={`${selectedLine} ${t.metroStatusIssues}`}
                >
                  <Feather name="alert-triangle" size={16} color={COLORS.error} />
                  <View style={styles.warningTextWrap}>
                    <Text style={styles.warningTitle}>
                      {selectedLine} · {t.metroStatusIssues} ({selectedLineAlerts.length})
                    </Text>
                    <Text style={styles.warningSub} numberOfLines={2}>
                      {selectedLineAlerts[0].title}
                    </Text>
                  </View>
                  <Feather name="chevron-right" size={16} color={COLORS.error} />
                </TouchableOpacity>
              )}

              <View style={styles.section}>
                <Text style={styles.sectionLabel}>{t.metroLine}</Text>
                <View style={styles.lineRow}>
                  {(['M1', 'M2'] as MetroLineId[]).map((line) => {
                    const meta = getMetroLine(line);
                    const isSelected = selectedLine === line;
                    const badgeBg = line === 'M1' ? COLORS.metroM1 : COLORS.metroM2;
                    const softBg = line === 'M1' ? COLORS.metroM1Soft : COLORS.metroM2Soft;
                    return (
                      <TouchableOpacity
                        key={line}
                        style={[
                          styles.lineCard,
                          isSelected && { backgroundColor: softBg, borderColor: badgeBg },
                        ]}
                        onPress={() => handleSelectLine(line)}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        accessibilityLabel={meta.name}
                        accessibilityState={{ selected: isSelected }}
                      >
                        <View style={styles.lineCardTop}>
                          <View style={[styles.lineBadge, { backgroundColor: badgeBg }]}>
                            <Text style={styles.lineBadgeText}>{line}</Text>
                          </View>
                          {renderLineStatusDot(line)}
                        </View>
                        <Text style={styles.lineTerminus} numberOfLines={1}>
                          {meta.backwardTerminus} ↔ {meta.forwardTerminus}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              <View style={styles.hairline} />

              <View style={styles.section}>
                <Text style={styles.sectionLabel}>{t.metroDirection}</Text>
                <View style={styles.segmentTrack}>
                  {(['forward', 'backward'] as MetroDirection[]).map((dir) => {
                    const isSelected = direction === dir;
                    const terminus =
                      dir === 'forward'
                        ? lineMeta.forwardTerminus
                        : lineMeta.backwardTerminus;
                    return (
                      <TouchableOpacity
                        key={dir}
                        style={[styles.segmentBtn, isSelected && styles.segmentBtnActive]}
                        onPress={() => handleSelectDirection(dir)}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        accessibilityLabel={`→ ${terminus}`}
                        accessibilityState={{ selected: isSelected }}
                      >
                        <Text
                          style={[styles.segmentText, isSelected && styles.segmentTextActive]}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.8}
                        >
                          → {terminus}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              <View style={styles.hairline} />

              <View style={styles.section}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionLabel}>{t.metroStartStation}</Text>
                  <TouchableOpacity
                    style={styles.nearestPillBtn}
                    onPress={() => {
                      handleSelectStation(nearestOnLine.station);
                      scrollToStation(nearestOnLine.station.id, true);
                    }}
                    activeOpacity={0.75}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    accessibilityRole="button"
                    accessibilityLabel={`${t.metroNearest}: ${nearestOnLine.station.name}`}
                  >
                    <Feather name="crosshair" size={11} color={COLORS.accentLight} />
                    <Text style={styles.nearestMeta} numberOfLines={1}>
                      {t.metroNearest}: {nearestOnLine.station.name} ({nearestOnLine.distanceKm.toFixed(1)} km)
                    </Text>
                  </TouchableOpacity>
                </View>

                <ScrollView
                  ref={stationsScrollRef}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.stationsRow}
                >
                  {lineMeta.stations.map((station) => {
                    const isSelected = station.id === selectedStationId;
                    return (
                      <TouchableOpacity
                        key={station.id}
                        onLayout={(e) => {
                          const x = e.nativeEvent.layout.x;
                          stationChipXRef.current[station.id] = x;
                          if (station.id === selectedStationId && visible) {
                            stationsScrollRef.current?.scrollTo({
                              x: Math.max(0, x - 24),
                              animated: false,
                            });
                          }
                        }}
                        style={[
                          styles.stationPill,
                          isSelected && {
                            backgroundColor: activeLineSoft,
                            borderColor: activeLineColor,
                          },
                        ]}
                        onPress={() => handleSelectStation(station)}
                        activeOpacity={0.75}
                        hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                        accessibilityRole="button"
                        accessibilityLabel={station.name}
                        accessibilityState={{ selected: isSelected }}
                      >
                        <Text
                          style={[
                            styles.stationPillText,
                            isSelected && styles.stationPillTextActive,
                          ]}
                        >
                          {station.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>

              <View style={styles.hairline} />

              <View style={styles.section}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionLabel}>{t.metroRideLength}</Text>
                  {ride && (
                    <Text style={styles.rideSummaryText}>
                      {formatMetroStops(ride.stops, language)} · ~{ride.estimatedMinutes} {t.minutes}
                    </Text>
                  )}
                </View>

                {maxStops <= 0 || !ride ? (
                  <View style={styles.terminusBox}>
                    <Feather name="info" size={14} color={COLORS.markerWaypoint} />
                    <Text style={styles.terminusText}>{t.metroAtTerminus}</Text>
                  </View>
                ) : (
                  <>
                    <View style={styles.stepperRow}>
                      <TouchableOpacity
                        style={[styles.stepperBtn, clampedStops <= 1 && styles.stepperBtnDisabled]}
                        onPress={() => setStops((s) => Math.max(1, s - 1))}
                        disabled={clampedStops <= 1}
                        activeOpacity={0.75}
                        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                        accessibilityRole="button"
                        accessibilityLabel="-1"
                      >
                        <Feather name="minus" size={16} color={COLORS.textPrimary} />
                      </TouchableOpacity>

                      <Slider
                        style={styles.metroSlider}
                        minimumValue={1}
                        maximumValue={Math.max(2, maxStops)}
                        step={1}
                        value={clampedStops}
                        disabled={maxStops <= 1}
                        onValueChange={(v) => setStops(Math.max(1, Math.min(maxStops, Math.round(v))))}
                        minimumTrackTintColor={activeLineColor}
                        maximumTrackTintColor="rgba(255, 255, 255, 0.14)"
                        thumbTintColor={COLORS.textPrimary}
                        accessibilityLabel={t.metroRideLength}
                      />

                      <TouchableOpacity
                        style={[
                          styles.stepperBtn,
                          clampedStops >= maxStops && styles.stepperBtnDisabled,
                        ]}
                        onPress={() => setStops((s) => Math.min(maxStops, s + 1))}
                        disabled={clampedStops >= maxStops}
                        activeOpacity={0.75}
                        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                        accessibilityRole="button"
                        accessibilityLabel="+1"
                      >
                        <Feather name="plus" size={16} color={COLORS.textPrimary} />
                      </TouchableOpacity>
                    </View>

                    <View style={styles.exitStationCard}>
                      <Feather name="log-out" size={15} color={activeLineColor} />
                      <Text style={styles.exitStationLabel}>{t.metroExitStation}:</Text>
                      <Text style={styles.exitStationName} numberOfLines={1}>
                        {ride.toStation.name}
                      </Text>
                    </View>
                  </>
                )}
              </View>

              <View style={styles.hairline} />

              <View style={styles.section}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionLabel}>{t.metroWalkAfter}</Text>
                  <Text style={styles.walkDistReadout}>{walkDistanceKm.toFixed(1)} km</Text>
                </View>

                <View style={[styles.segmentTrack, { marginBottom: SPACING.sm }]}>
                  {(['loop', 'return'] as MetroWalkMode[]).map((mode) => {
                    const isSelected = walkMode === mode;
                    const label = mode === 'loop' ? t.metroModeLoop : t.metroModeReturn;
                    return (
                      <TouchableOpacity
                        key={mode}
                        style={[styles.segmentBtn, isSelected && styles.segmentBtnActive]}
                        onPress={() => setWalkMode(mode)}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                        accessibilityState={{ selected: isSelected }}
                      >
                        <Text
                          style={[styles.segmentText, isSelected && styles.segmentTextActive]}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.85}
                        >
                          {label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Slider
                  style={styles.walkSlider}
                  minimumValue={1}
                  maximumValue={30}
                  step={0.5}
                  value={walkDistanceKm}
                  onValueChange={setWalkDistanceKm}
                  minimumTrackTintColor={COLORS.accent}
                  maximumTrackTintColor="rgba(255, 255, 255, 0.14)"
                  thumbTintColor={COLORS.textPrimary}
                  accessibilityLabel={t.metroWalkAfter}
                />

                <View style={styles.quickChipsRow}>
                  {WALK_QUICK_DISTANCES.map((km) => {
                    const isSelected = Math.abs(walkDistanceKm - km) < 0.01;
                    return (
                      <TouchableOpacity
                        key={km}
                        style={[styles.quickChip, isSelected && styles.quickChipActive]}
                        onPress={() => setWalkDistanceKm(km)}
                        activeOpacity={0.7}
                        hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                        accessibilityRole="button"
                        accessibilityLabel={`${km} km`}
                        accessibilityState={{ selected: isSelected }}
                      >
                        <Text
                          style={[styles.quickChipText, isSelected && styles.quickChipTextActive]}
                        >
                          {km} km
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.sectionLabel}>{t.routeStyleLabel}</Text>
                <View style={styles.segmentTrack}>
                  <TouchableOpacity
                    style={[styles.segmentBtn, routePreference === 'standard' && styles.segmentBtnActive]}
                    onPress={() => setRoutePreference('standard')}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel={`${t.routeStyleLabel}: ${t.routeStyleStandard}`}
                    accessibilityState={{ selected: routePreference === 'standard' }}
                  >
                    <Feather
                      name="compass"
                      size={14}
                      color={routePreference === 'standard' ? COLORS.textPrimary : COLORS.textMuted}
                    />
                    <Text
                      style={[
                        styles.segmentText,
                        routePreference === 'standard' && styles.segmentTextActive,
                      ]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                    >
                      {t.routeStyleStandard}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.segmentBtn, routePreference === 'green' && styles.segmentBtnActive]}
                    onPress={() => setRoutePreference('green')}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel={`${t.routeStyleLabel}: ${t.routeStyleGreen}`}
                    accessibilityState={{ selected: routePreference === 'green' }}
                  >
                    <Ionicons
                      name="leaf"
                      size={14}
                      color={routePreference === 'green' ? COLORS.accentLight : COLORS.textMuted}
                    />
                    <Text
                      style={[styles.segmentText, routePreference === 'green' && styles.segmentTextActive]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                    >
                      {t.routeStyleGreen}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.segmentBtn, routePreference === 'riverside' && styles.segmentBtnActive]}
                    onPress={() => setRoutePreference('riverside')}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel={`${t.routeStyleLabel}: ${t.routeStyleRiverside}`}
                    accessibilityState={{ selected: routePreference === 'riverside' }}
                  >
                    <MaterialCommunityIcons
                      name="waves"
                      size={15}
                      color={routePreference === 'riverside' ? COLORS.water : COLORS.textMuted}
                    />
                    <Text
                      style={[
                        styles.segmentText,
                        routePreference === 'riverside' && styles.segmentTextActive,
                      ]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                    >
                      {t.routeStyleRiverside}
                    </Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.prefSubtitle} numberOfLines={2}>
                  {routeStyleSubtitle}
                </Text>
              </View>
            </ScrollView>

            <View style={styles.footerCtaWrap}>
              <TouchableOpacity
                style={[styles.planCtaBtn, !ride && styles.planCtaBtnDisabled]}
                onPress={handlePlanPress}
                disabled={!ride}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel={t.metroPlanCta}
                accessibilityState={{ disabled: !ride }}
              >
                <Feather name="navigation" size={16} color="#FFFFFF" />
                <Text style={styles.planCtaText}>{t.metroPlanCta}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.alertsScrollContent}
          >
            <View style={styles.refreshRow}>
              <Text style={styles.fetchedText}>
                {alerts?.fetchedAt ? formatAlertDate(new Date(alerts.fetchedAt).toISOString()) : ''}
              </Text>
              <TouchableOpacity
                style={styles.refreshBtn}
                onPress={onRefreshAlerts}
                disabled={alertsLoading}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={t.metroRefresh}
              >
                {alertsLoading ? (
                  <ActivityIndicator size="small" color={COLORS.accent} />
                ) : (
                  <Feather name="refresh-cw" size={14} color={COLORS.textPrimary} />
                )}
                <Text style={styles.refreshBtnText}>{t.metroRefresh}</Text>
              </TouchableOpacity>
            </View>

            {renderAlertCard('M1', alerts?.activeByLine.M1 ?? [])}
            {renderAlertCard('M2', alerts?.activeByLine.M2 ?? [])}

            {(alerts?.recentEnded.length ?? 0) > 0 && (
              <View style={styles.recentSection}>
                <Text style={styles.recentHeader}>{t.metroRecentEnded}</Text>
                {alerts!.recentEnded.slice(0, 5).map((item) => (
                  <View key={item.id} style={styles.recentItem}>
                    <View style={styles.recentBadgesRow}>
                      {item.lines.map((line) => (
                        <View
                          key={line}
                          style={[
                            styles.smallLineBadge,
                            {
                              backgroundColor:
                                line === 'M2' ? COLORS.metroM2 : COLORS.metroM1,
                            },
                          ]}
                        >
                          <Text style={styles.smallLineBadgeText}>{line}</Text>
                        </View>
                      ))}
                      <Text style={styles.recentDate}>
                        {formatAlertDate(item.updatedAt)}
                      </Text>
                    </View>
                    <Text style={styles.recentTitle}>{item.title}</Text>
                    {isSafeHttpsUrl(item.url) ? (
                      <TouchableOpacity
                        style={styles.wtpLinkBtn}
                        onPress={() => openWtpUrl(item.url)}
                        activeOpacity={0.7}
                        accessibilityRole="link"
                        accessibilityLabel={t.metroOpenWtp}
                      >
                        <Text style={styles.wtpLinkText}>{t.metroOpenWtp}</Text>
                        <Feather name="external-link" size={12} color={COLORS.accentLight} />
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ))}
              </View>
            )}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bgPrimary,
    paddingHorizontal: SPACING.lg,
  },
  grabberRow: {
    alignItems: 'center',
    paddingTop: 2,
    paddingBottom: SPACING.xs + 2,
  },
  grabber: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
  },
  title: {
    color: COLORS.textPrimary,
    fontSize: 20,
    ...FONTS.bold,
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabTrack: {
    flexDirection: 'row',
    backgroundColor: COLORS.bgSegmentTrack,
    borderRadius: RADIUS.md,
    padding: 3,
    gap: 3,
    marginBottom: SPACING.md,
  },
  tabBtn: {
    flex: 1,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  tabBtnActive: {
    backgroundColor: COLORS.bgSegmentActive,
    borderColor: COLORS.border,
  },
  tabText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
  },
  tabTextActive: {
    color: COLORS.textPrimary,
    ...FONTS.semibold,
  },
  tabBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    backgroundColor: COLORS.error,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },

  planBody: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: SPACING.lg,
  },
  hairline: {
    height: 1,
    backgroundColor: COLORS.border,
    marginVertical: SPACING.xs + 2,
  },
  section: {
    paddingVertical: 2,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.xs + 2,
    gap: SPACING.sm,
  },
  sectionLabel: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
    marginBottom: SPACING.xs,
  },
  nearestPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
    flexShrink: 1,
  },
  nearestMeta: {
    color: COLORS.accentLight,
    fontSize: 12,
    ...FONTS.medium,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },

  warningCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: COLORS.errorBg,
    borderWidth: 1,
    borderColor: 'rgba(214, 90, 82, 0.35)',
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    marginBottom: SPACING.md,
  },
  warningTextWrap: {
    flex: 1,
  },
  warningTitle: {
    color: COLORS.error,
    fontSize: 13,
    ...FONTS.semibold,
  },
  warningSub: {
    color: COLORS.textPrimary,
    fontSize: 12,
    ...FONTS.regular,
    marginTop: 2,
  },

  lineRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  lineCard: {
    flex: 1,
    backgroundColor: COLORS.bgSecondary,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
  },
  lineCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  lineBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  lineBadgeText: {
    color: '#FFFFFF',
    fontSize: 12,
    ...FONTS.bold,
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  lineTerminus: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.medium,
  },

  segmentTrack: {
    flexDirection: 'row',
    backgroundColor: COLORS.bgSegmentTrack,
    borderRadius: RADIUS.md,
    padding: 3,
    gap: 3,
    minHeight: 42,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 36,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: SPACING.xs + 2,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: {
    backgroundColor: COLORS.bgSegmentActive,
    borderColor: COLORS.border,
  },
  segmentText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
  },
  segmentTextActive: {
    color: COLORS.textPrimary,
    ...FONTS.semibold,
  },

  stationsRow: {
    gap: SPACING.xs + 2,
    paddingVertical: 2,
  },
  stationPill: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stationPillText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
  },
  stationPillTextActive: {
    color: COLORS.textPrimary,
    ...FONTS.semibold,
  },

  rideSummaryText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.semibold,
    fontVariant: ['tabular-nums'],
  },
  terminusBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderRadius: RADIUS.md,
    padding: SPACING.md,
  },
  terminusText: {
    flex: 1,
    color: '#FCD34D',
    fontSize: 13,
    ...FONTS.medium,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  stepperBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperBtnDisabled: {
    opacity: 0.4,
  },
  metroSlider: {
    flex: 1,
    height: 40,
  },
  exitStationCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: COLORS.bgSecondary,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
  },
  exitStationLabel: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.regular,
  },
  exitStationName: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 14,
    ...FONTS.bold,
  },

  walkDistReadout: {
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  walkSlider: {
    width: '100%',
    height: 40,
  },
  quickChipsRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  quickChip: {
    flex: 1,
    minHeight: 40,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickChipActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  quickChipText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
    fontVariant: ['tabular-nums'],
  },
  quickChipTextActive: {
    color: COLORS.accentLight,
    ...FONTS.semibold,
  },

  prefSubtitle: {
    color: COLORS.textMuted,
    fontSize: 12,
    ...FONTS.regular,
    marginTop: 6,
  },

  footerCtaWrap: {
    paddingTop: SPACING.sm,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  planCtaBtn: {
    height: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
  },
  planCtaBtnDisabled: {
    opacity: 0.45,
  },
  planCtaText: {
    color: '#FFFFFF',
    fontSize: 16,
    ...FONTS.semibold,
  },

  alertsScrollContent: {
    paddingBottom: SPACING.xl,
    gap: SPACING.md,
  },
  refreshRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  fetchedText: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  refreshBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.medium,
  },

  alertLineCard: {
    backgroundColor: COLORS.bgSecondary,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  alertLineHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  alertLineTitle: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.semibold,
  },
  alertLineStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  alertStatusOk: {
    color: COLORS.success,
    fontSize: 12,
    ...FONTS.medium,
  },
  alertStatusIssues: {
    color: COLORS.error,
    fontSize: 12,
    ...FONTS.semibold,
  },
  alertStatusMuted: {
    color: COLORS.textMuted,
    fontSize: 12,
    ...FONTS.regular,
  },
  alertItem: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: SPACING.sm,
    gap: 4,
  },
  alertItemTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    ...FONTS.semibold,
  },
  alertItemSummary: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  alertItemFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  alertItemDate: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  wtpLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  wtpLinkText: {
    color: COLORS.accentLight,
    fontSize: 12,
    ...FONTS.semibold,
  },

  recentSection: {
    paddingTop: SPACING.xs,
    gap: SPACING.sm,
  },
  recentHeader: {
    color: COLORS.textMuted,
    fontSize: 12,
    ...FONTS.medium,
  },
  recentItem: {
    backgroundColor: COLORS.bgSecondary,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: 4,
  },
  recentBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  smallLineBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  smallLineBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    ...FONTS.bold,
  },
  recentDate: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  recentTitle: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
  },
});
