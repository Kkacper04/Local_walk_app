import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  Alert,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Slider from '@react-native-community/slider';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import {
  DirectionSelector,
  DirectionKey,
} from './DirectionSelector';
import { RouteInfoBanner } from './RouteInfoBanner';
import { ActivityProfile } from '../services/osrm';
import type { MetroRideSegment } from '../data/warsawMetro';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { formatDistance, RoutePreference } from '../utils/geo';
import { useI18n, Language, formatDuration } from '../i18n';

const QUICK_DISTANCES = [3, 5, 10, 15];

function formatShortDate(ts?: number): string | null {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return null;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}`;
}

export interface SavedRouteInfo {
  id: string;
  distanceKm: number;
  durationMin: number;
  name?: string;
  activity?: ActivityProfile;
  createdAt?: number;
  elevationGainM?: number | null;
  routePreference?: RoutePreference;
}

export interface BottomPanelProps {
  distance: number;
  onDistanceChange: (val: number) => void;
  direction: DirectionKey;
  onDirectionChange: (key: DirectionKey) => void;
  activity: ActivityProfile;
  onActivityChange: (profile: ActivityProfile) => void;
  preferGreen?: boolean;
  onPreferGreenChange?: (val: boolean) => void;
  routePreference?: RoutePreference;
  onRoutePreferenceChange?: (pref: RoutePreference) => void;
  activeRoutePreference?: RoutePreference;
  onGenerate: () => void;
  loading: boolean;
  error: string | null;
  onDismissError?: () => void;
  infoNotice?: string | null;
  onDismissInfoNotice?: () => void;
  routeDistance: number | null;
  routeDuration: number | null;
  elevationGainM?: number | null;
  elevations?: number[];
  metroLeg?: MetroRideSegment | null;
  hasActiveRoute: boolean;
  onAcceptRoute: () => void;
  onRejectRoute: () => void;
  onTryAnother?: () => void;
  onReverseRoute?: () => void;
  onShareRoute?: () => void;
  onStartRoute?: () => void;
  savedRoutes: SavedRouteInfo[];
  selectedSavedId?: string | null;
  onClearSavedRoutes: () => void;
  onRemoveSavedRoute: (id: string) => void;
  onLoadSavedRoute: (id: string) => void;
  onRenameSavedRoute?: (id: string, name: string) => void;
  onCloseSavedRoute?: () => void;
}

export function BottomPanel({
  distance,
  onDistanceChange,
  direction,
  onDirectionChange,
  activity,
  onActivityChange,
  preferGreen = false,
  onPreferGreenChange,
  routePreference,
  onRoutePreferenceChange,
  activeRoutePreference = 'standard',
  onGenerate,
  loading,
  error,
  onDismissError,
  infoNotice = null,
  onDismissInfoNotice,
  routeDistance,
  routeDuration,
  elevationGainM = null,
  elevations,
  metroLeg = null,
  hasActiveRoute,
  onAcceptRoute,
  onRejectRoute,
  onTryAnother,
  onReverseRoute,
  onShareRoute,
  onStartRoute,
  savedRoutes,
  selectedSavedId = null,
  onClearSavedRoutes,
  onRemoveSavedRoute,
  onLoadSavedRoute,
  onRenameSavedRoute,
  onCloseSavedRoute,
}: BottomPanelProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [savedExpanded, setSavedExpanded] = useState(false);
  const [renamingRouteId, setRenamingRouteId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const { t, language, setLanguage } = useI18n();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();

  const sheetMaxHeight = Math.max(
    320,
    Math.round(Math.min(windowHeight * 0.72, windowHeight - insets.top - 110))
  );
  const paramsDisabled = loading || hasActiveRoute;
  const selectedSaved = selectedSavedId
    ? savedRoutes.find((r) => r.id === selectedSavedId) ?? null
    : null;

  const effectivePref: RoutePreference =
    routePreference ?? (preferGreen ? 'green' : 'standard');

  const handleSelectPreference = (next: RoutePreference) => {
    if (onRoutePreferenceChange) {
      onRoutePreferenceChange(next);
    } else if (onPreferGreenChange) {
      onPreferGreenChange(next !== 'standard');
    }
  };

  const prefSubtitle =
    effectivePref === 'riverside'
      ? t.routeStyleRiversideSub
      : effectivePref === 'green'
        ? t.routeStyleGreenSub
        : t.routeStyleStandardSub;

  const handleClearPress = () => {
    Alert.alert(
      t.clearAllConfirmTitle,
      t.clearAllConfirmMessage,
      [
        { text: t.cancel, style: 'cancel' },
        { text: t.confirm, style: 'destructive', onPress: onClearSavedRoutes },
      ],
      { cancelable: true }
    );
  };

  const openRenameModal = (route: SavedRouteInfo, fallbackTitle: string) => {
    setRenamingRouteId(route.id);
    setRenameDraft(route.name?.trim() ? route.name.trim() : fallbackTitle);
  };

  const handleSaveRename = () => {
    const trimmed = renameDraft.trim().slice(0, 60);
    if (renamingRouteId && trimmed && onRenameSavedRoute) {
      onRenameSavedRoute(renamingRouteId, trimmed);
    }
    setRenamingRouteId(null);
  };

  return (
    <>
      <View
      style={[
        styles.sheet,
        {
          maxHeight: sheetMaxHeight,
          paddingBottom: Math.max(insets.bottom, 16),
        },
      ]}
    >
      <View style={styles.sheetHeader}>
        <View style={styles.grabberRow}>
          <View style={styles.grabber} />
        </View>

        <View style={styles.headerRow}>
          <View style={styles.distanceHeader}>
            <Text style={styles.distanceLabel}>{t.distance}</Text>
            <Text style={styles.distanceReadout}>{distance.toFixed(1)} km</Text>
          </View>

          <TouchableOpacity
            style={[styles.optionsPill, menuOpen && styles.optionsPillActive]}
            onPress={() => setMenuOpen(!menuOpen)}
            activeOpacity={0.7}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel={t.toggleOptions}
            accessibilityState={{ expanded: menuOpen }}
          >
            <Feather
              name="sliders"
              size={14}
              color={menuOpen ? COLORS.textPrimary : COLORS.textSecondary}
            />
            <Text style={[styles.optionsPillText, menuOpen && styles.optionsPillTextActive]}>
              {menuOpen ? t.hideOptions : t.options}
            </Text>
            <Feather
              name={menuOpen ? 'chevron-down' : 'chevron-up'}
              size={14}
              color={menuOpen ? COLORS.textPrimary : COLORS.textSecondary}
            />
          </TouchableOpacity>
        </View>
      </View>

      {menuOpen && (
        <View style={styles.drawerWrap}>
          <ScrollView
            style={styles.drawerScroll}
            bounces={false}
            showsVerticalScrollIndicator={false}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.drawerScrollContent}
          >
            {hasActiveRoute && (
              <View style={styles.lockedHintRow}>
                <Feather name="lock" size={13} color={COLORS.textMuted} />
                <Text style={styles.lockedHintText}>{t.paramsLockedHint}</Text>
              </View>
            )}

            <DirectionSelector
              selected={direction}
              onSelect={onDirectionChange}
              disabled={paramsDisabled}
            />

            <View style={styles.hairline} />

            <View style={[styles.sectionBlock, paramsDisabled && styles.disabledBlock]}>
              <Text style={styles.sectionLabel}>{t.activity}</Text>
              <View style={styles.segmentTrack}>
                <TouchableOpacity
                  style={[styles.segmentBtn, activity === 'foot' && styles.segmentBtnActive]}
                  onPress={() => onActivityChange('foot')}
                  disabled={paramsDisabled}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.activity}: ${t.walk}`}
                  accessibilityState={{ selected: activity === 'foot', disabled: paramsDisabled }}
                >
                  <Ionicons
                    name="walk"
                    size={15}
                    color={activity === 'foot' ? COLORS.accentLight : COLORS.textMuted}
                  />
                  <Text style={[styles.segmentText, activity === 'foot' && styles.segmentTextActive]}>
                    {t.walk}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.segmentBtn, activity === 'bicycle' && styles.segmentBtnActive]}
                  onPress={() => onActivityChange('bicycle')}
                  disabled={paramsDisabled}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.activity}: ${t.bicycle}`}
                  accessibilityState={{ selected: activity === 'bicycle', disabled: paramsDisabled }}
                >
                  <Ionicons
                    name="bicycle"
                    size={15}
                    color={activity === 'bicycle' ? COLORS.accentLight : COLORS.textMuted}
                  />
                  <Text style={[styles.segmentText, activity === 'bicycle' && styles.segmentTextActive]}>
                    {t.bicycle}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.hairline} />

            <View style={[styles.sectionBlock, paramsDisabled && styles.disabledBlock]}>
              <Text style={styles.sectionLabel}>{t.routeStyleLabel}</Text>
              <View style={styles.segmentTrack}>
                <TouchableOpacity
                  style={[styles.segmentBtn, effectivePref === 'standard' && styles.segmentBtnActive]}
                  onPress={() => handleSelectPreference('standard')}
                  disabled={paramsDisabled}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.routeStyleLabel}: ${t.routeStyleStandard}`}
                  accessibilityState={{ selected: effectivePref === 'standard', disabled: paramsDisabled }}
                >
                  <Feather
                    name="compass"
                    size={14}
                    color={effectivePref === 'standard' ? COLORS.textPrimary : COLORS.textMuted}
                  />
                  <Text
                    style={[styles.segmentText, effectivePref === 'standard' && styles.segmentTextActive]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                  >
                    {t.routeStyleStandard}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.segmentBtn, effectivePref === 'green' && styles.segmentBtnActive]}
                  onPress={() => handleSelectPreference('green')}
                  disabled={paramsDisabled}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.routeStyleLabel}: ${t.routeStyleGreen}`}
                  accessibilityState={{ selected: effectivePref === 'green', disabled: paramsDisabled }}
                >
                  <Ionicons
                    name="leaf"
                    size={14}
                    color={effectivePref === 'green' ? COLORS.accentLight : COLORS.textMuted}
                  />
                  <Text
                    style={[styles.segmentText, effectivePref === 'green' && styles.segmentTextActive]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                  >
                    {t.routeStyleGreen}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.segmentBtn, effectivePref === 'riverside' && styles.segmentBtnActive]}
                  onPress={() => handleSelectPreference('riverside')}
                  disabled={paramsDisabled}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.routeStyleLabel}: ${t.routeStyleRiverside}`}
                  accessibilityState={{ selected: effectivePref === 'riverside', disabled: paramsDisabled }}
                >
                  <MaterialCommunityIcons
                    name="waves"
                    size={15}
                    color={effectivePref === 'riverside' ? COLORS.water : COLORS.textMuted}
                  />
                  <Text
                    style={[styles.segmentText, effectivePref === 'riverside' && styles.segmentTextActive]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                  >
                    {t.routeStyleRiverside}
                  </Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.prefSubtitle} numberOfLines={2}>
                {prefSubtitle}
              </Text>
            </View>

            <View style={styles.hairline} />

            <View style={[styles.sectionBlock, loading && styles.disabledBlock]}>
              <Text style={styles.sectionLabel}>{t.language}</Text>
              <View style={styles.segmentTrack}>
                {(['pl', 'en'] as Language[]).map((lang) => {
                  const isSelected = language === lang;
                  return (
                    <TouchableOpacity
                      key={lang}
                      style={[styles.segmentBtn, isSelected && styles.segmentBtnActive]}
                      onPress={() => setLanguage(lang)}
                      disabled={loading}
                      activeOpacity={0.7}
                      accessibilityRole="button"
                      accessibilityLabel={`${t.language}: ${lang === 'pl' ? 'Polski' : 'English'}`}
                      accessibilityState={{ selected: isSelected, disabled: loading }}
                    >
                      <Text style={[styles.segmentText, isSelected && styles.segmentTextActive]}>
                        {lang === 'pl' ? 'Polski (PL)' : 'English (EN)'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {savedRoutes.length > 0 && (
              <>
                <View style={styles.hairline} />
                <View style={[styles.savedSection, loading && styles.disabledBlock]}>
                  <View style={styles.savedHeader}>
                    <TouchableOpacity
                      style={styles.savedHeaderToggle}
                      onPress={() => setSavedExpanded(!savedExpanded)}
                      activeOpacity={0.7}
                      accessibilityRole="button"
                      accessibilityLabel={`${t.savedRoutes} (${savedRoutes.length})`}
                      accessibilityState={{ expanded: savedExpanded }}
                    >
                      <View style={styles.savedHeaderLeft}>
                        <Feather name="bookmark" size={14} color={COLORS.routeSaved} />
                        <Text style={styles.savedTitle}>
                          {t.savedRoutes} ({savedRoutes.length})
                        </Text>
                      </View>
                      <Feather
                        name={savedExpanded ? 'chevron-up' : 'chevron-down'}
                        size={15}
                        color={COLORS.textMuted}
                      />
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.clearAllBtn}
                      onPress={handleClearPress}
                      disabled={loading}
                      activeOpacity={0.7}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      accessibilityRole="button"
                      accessibilityLabel={t.clearAll}
                      accessibilityState={{ disabled: loading }}
                    >
                      <Text style={styles.clearAllText}>{t.clearAll}</Text>
                    </TouchableOpacity>
                  </View>

                  {savedExpanded && (
                    <ScrollView
                      style={styles.savedList}
                      nestedScrollEnabled
                      showsVerticalScrollIndicator={false}
                    >
                      {savedRoutes.map((route, index) => {
                        const timeStr = formatDuration(route.durationMin, t);
                        const isSelected = route.id === selectedSavedId;
                        const isBike = route.activity === 'bicycle';
                        const fallbackName = `${
                          isBike ? t.defaultCycleRouteName : t.defaultWalkRouteName
                        } #${index + 1}`;
                        const displayName = route.name?.trim() ? route.name.trim() : fallbackName;
                        const shortDate = formatShortDate(route.createdAt);
                        const elevText =
                          route.elevationGainM != null && Number.isFinite(route.elevationGainM)
                            ? ` · +${Math.round(route.elevationGainM)} m`
                            : '';
                        const dateText = shortDate ? ` · ${shortDate}` : '';
                        return (
                          <View
                            key={route.id}
                            style={[styles.savedItem, isSelected && styles.savedItemSelected]}
                          >
                            <TouchableOpacity
                              style={styles.savedItemMain}
                              onPress={() => onLoadSavedRoute(route.id)}
                              disabled={loading}
                              activeOpacity={0.6}
                              accessibilityRole="button"
                              accessibilityLabel={`${displayName}, ${formatDistance(route.distanceKm)}, ${timeStr}`}
                              accessibilityState={{ selected: isSelected, disabled: loading }}
                            >
                              <View
                                style={[
                                  styles.savedItemIconBadge,
                                  isSelected && styles.savedItemIconBadgeSelected,
                                ]}
                              >
                                <MaterialCommunityIcons
                                  name={isBike ? 'bike' : 'walk'}
                                  size={15}
                                  color={isSelected ? COLORS.routeSaved : COLORS.textSecondary}
                                />
                              </View>
                              <View style={styles.savedItemTextCol}>
                                <View style={styles.savedItemNameRow}>
                                  {route.routePreference === 'riverside' && (
                                    <MaterialCommunityIcons
                                      name="waves"
                                      size={12}
                                      color={COLORS.water}
                                    />
                                  )}
                                  {route.routePreference === 'green' && (
                                    <Ionicons
                                      name="leaf"
                                      size={12}
                                      color={COLORS.accentLight}
                                    />
                                  )}
                                  <Text style={styles.savedItemName} numberOfLines={1}>
                                    {displayName}
                                  </Text>
                                </View>
                                <Text style={styles.savedItemMeta} numberOfLines={1}>
                                  {`${formatDistance(route.distanceKm)} · ${timeStr}${elevText}${dateText}`}
                                </Text>
                              </View>
                            </TouchableOpacity>

                            {onRenameSavedRoute && (
                              <TouchableOpacity
                                style={styles.savedItemAction}
                                onPress={() => openRenameModal(route, displayName)}
                                disabled={loading}
                                activeOpacity={0.6}
                                hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                                accessibilityRole="button"
                                accessibilityLabel={`${t.renameRoute}: ${displayName}`}
                                accessibilityState={{ disabled: loading }}
                              >
                                <Feather name="edit-2" size={14} color={COLORS.textMuted} />
                              </TouchableOpacity>
                            )}

                            <TouchableOpacity
                              style={styles.savedItemAction}
                              onPress={() => onRemoveSavedRoute(route.id)}
                              disabled={loading}
                              activeOpacity={0.6}
                              hitSlop={{ top: 6, bottom: 6, left: 4, right: 6 }}
                              accessibilityRole="button"
                              accessibilityLabel={`${t.removeSavedRoute} ${displayName}`}
                              accessibilityState={{ disabled: loading }}
                            >
                              <Feather name="trash-2" size={14} color={COLORS.textMuted} />
                            </TouchableOpacity>
                          </View>
                        );
                      })}
                    </ScrollView>
                  )}
                </View>
              </>
            )}
          </ScrollView>
        </View>
      )}

      <View style={styles.sheetFooter}>
        {infoNotice && (
          <View style={styles.infoNoticeBox}>
            <MaterialCommunityIcons
              name="waves"
              size={15}
              color={COLORS.water}
              style={styles.infoNoticeIcon}
            />
            <Text style={styles.infoNoticeText}>{infoNotice}</Text>
            {onDismissInfoNotice && (
              <TouchableOpacity
                style={styles.errorDismiss}
                onPress={onDismissInfoNotice}
                activeOpacity={0.7}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="button"
                accessibilityLabel={t.dismiss}
              >
                <Feather name="x" size={15} color={COLORS.water} />
              </TouchableOpacity>
            )}
          </View>
        )}

        {error && (
          <View style={styles.errorBox}>
            <Feather name="alert-circle" size={15} color={COLORS.error} style={styles.errorIcon} />
            <Text style={styles.errorText}>{error}</Text>
            {onDismissError && (
              <TouchableOpacity
                style={styles.errorDismiss}
                onPress={onDismissError}
                activeOpacity={0.7}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="button"
                accessibilityLabel={t.dismiss}
              >
                <Feather name="x" size={15} color={COLORS.error} />
              </TouchableOpacity>
            )}
          </View>
        )}

        <View style={[styles.sliderSection, paramsDisabled && styles.disabledBlock]}>
          <Slider
            style={styles.slider}
            minimumValue={1}
            maximumValue={50}
            step={0.5}
            value={distance}
            onValueChange={onDistanceChange}
            disabled={paramsDisabled}
            minimumTrackTintColor={COLORS.accent}
            maximumTrackTintColor="rgba(255, 255, 255, 0.14)"
            thumbTintColor={COLORS.textPrimary}
            accessibilityLabel={t.distance}
            accessibilityValue={{ min: 1, max: 50, now: distance, text: `${distance.toFixed(1)} km` }}
          />

          {!hasActiveRoute && !loading && (
            <View style={styles.quickChipsRow}>
              {QUICK_DISTANCES.map((km) => {
                const isSelected = Math.abs(distance - km) < 0.01;
                return (
                  <TouchableOpacity
                    key={km}
                    style={[styles.quickChip, isSelected && styles.quickChipActive]}
                    onPress={() => onDistanceChange(km)}
                    activeOpacity={0.7}
                    hitSlop={{ top: 5, bottom: 5, left: 2, right: 2 }}
                    accessibilityRole="button"
                    accessibilityLabel={`${t.distance}: ${km} km`}
                    accessibilityState={{ selected: isSelected }}
                  >
                    <Text style={[styles.quickChipText, isSelected && styles.quickChipTextActive]}>
                      {km} km
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>

        {hasActiveRoute && routeDistance !== null && routeDuration !== null ? (
          <View>
            <RouteInfoBanner
              distanceKm={routeDistance}
              durationMin={routeDuration}
              elevationGainM={elevationGainM}
              elevations={elevations}
              metroLeg={metroLeg}
              routePreference={activeRoutePreference}
            />
            {loading ? (
              <View style={styles.retryingRow}>
                <ActivityIndicator color={COLORS.accent} size="small" />
                <Text style={styles.retryingText} numberOfLines={1}>
                  {t.generating}
                </Text>
              </View>
            ) : (
              (onTryAnother || onReverseRoute || onShareRoute) && (
                <View style={styles.secondaryActions}>
                  {onTryAnother && (
                    <TouchableOpacity
                      style={styles.secondaryActionBtn}
                      onPress={onTryAnother}
                      activeOpacity={0.75}
                      hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                      accessibilityRole="button"
                      accessibilityLabel={t.tryAnother}
                    >
                      <Feather name="refresh-cw" size={14} color={COLORS.textSecondary} />
                      <Text
                        style={styles.secondaryActionText}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.8}
                      >
                        {t.tryAnother}
                      </Text>
                    </TouchableOpacity>
                  )}
                  {onReverseRoute && (
                    <TouchableOpacity
                      style={styles.secondaryActionBtn}
                      onPress={onReverseRoute}
                      activeOpacity={0.75}
                      hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                      accessibilityRole="button"
                      accessibilityLabel={t.reverseLoop}
                    >
                      <Feather name="repeat" size={14} color={COLORS.textSecondary} />
                      <Text
                        style={styles.secondaryActionText}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.8}
                      >
                        {t.reverseLoop}
                      </Text>
                    </TouchableOpacity>
                  )}
                  {onShareRoute && (
                    <TouchableOpacity
                      style={styles.secondaryActionBtn}
                      onPress={onShareRoute}
                      activeOpacity={0.75}
                      hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                      accessibilityRole="button"
                      accessibilityLabel={t.shareRoute}
                    >
                      <Feather name="share-2" size={14} color={COLORS.textSecondary} />
                      <Text
                        style={styles.secondaryActionText}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.8}
                      >
                        {t.shareRouteShort}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              )
            )}
            {onStartRoute ? (
              <View style={styles.routeActions}>
                <TouchableOpacity
                  style={[styles.rejectBtnCompact, loading && styles.ctaDisabled]}
                  onPress={onRejectRoute}
                  disabled={loading}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel={t.reject}
                  accessibilityState={{ disabled: loading }}
                >
                  <Feather name="x" size={15} color={COLORS.textPrimary} />
                  <Text
                    style={styles.rejectBtnText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                  >
                    {t.reject}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.saveOutlineBtn, loading && styles.ctaDisabled]}
                  onPress={onAcceptRoute}
                  disabled={loading}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel={t.accept}
                  accessibilityState={{ disabled: loading }}
                >
                  <Feather name="bookmark" size={15} color={COLORS.accentLight} />
                  <Text
                    style={styles.saveOutlineBtnText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                  >
                    {t.saveName}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.startRouteBtn, loading && styles.ctaDisabled]}
                  onPress={onStartRoute}
                  disabled={loading}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel={t.startRoute}
                  accessibilityState={{ disabled: loading }}
                >
                  <Feather name="play" size={15} color="#FFFFFF" />
                  <Text
                    style={styles.acceptBtnText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                  >
                    {t.startRoute}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.routeActions}>
                <TouchableOpacity
                  style={[styles.rejectBtn, loading && styles.ctaDisabled]}
                  onPress={onRejectRoute}
                  disabled={loading}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel={t.reject}
                  accessibilityState={{ disabled: loading }}
                >
                  <Feather name="x" size={16} color={COLORS.textPrimary} />
                  <Text style={styles.rejectBtnText}>{t.reject}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.acceptBtn, loading && styles.ctaDisabled]}
                  onPress={onAcceptRoute}
                  disabled={loading}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel={t.accept}
                  accessibilityState={{ disabled: loading }}
                >
                  <Feather name="check" size={16} color="#FFFFFF" />
                  <Text style={styles.acceptBtnText}>{t.accept}</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        ) : (
          <View>
            {selectedSaved && (
              <RouteInfoBanner
                distanceKm={selectedSaved.distanceKm}
                durationMin={selectedSaved.durationMin}
                elevationGainM={selectedSaved.elevationGainM ?? elevationGainM}
                elevations={elevations}
                routeName={selectedSaved.name}
                metroLeg={metroLeg}
                routePreference={selectedSaved.routePreference}
                onClose={onCloseSavedRoute}
                onShare={onShareRoute}
                isSaved
              />
            )}

            {selectedSaved && onStartRoute ? (
              <TouchableOpacity
                style={styles.generateBtn}
                onPress={onStartRoute}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel={t.startRoute}
              >
                <View style={styles.ctaContent}>
                  <Feather name="play" size={16} color="#FFFFFF" />
                  <Text style={styles.generateBtnText}>{t.startRoute}</Text>
                </View>
              </TouchableOpacity>
            ) : (
              <>
                <TouchableOpacity
                  style={[styles.generateBtn, loading && styles.generateBtnDisabled]}
                  onPress={onGenerate}
                  disabled={loading}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel={loading ? t.generating : t.generateLoop}
                  accessibilityState={{ disabled: loading, busy: loading }}
                >
                  {loading ? (
                    <View style={styles.ctaContent}>
                      <ActivityIndicator color="#FFFFFF" size="small" />
                      <Text style={styles.generateBtnText}>{t.generating}</Text>
                    </View>
                  ) : (
                    <View style={styles.ctaContent}>
                      <Feather name="navigation" size={16} color="#FFFFFF" />
                      <Text style={styles.generateBtnText}>{t.generateLoop}</Text>
                    </View>
                  )}
                </TouchableOpacity>

                <Text style={styles.hintCaption} numberOfLines={2}>
                  {t.hint}
                </Text>
              </>
            )}
          </View>
        )}
      </View>
    </View>

      <Modal
        visible={renamingRouteId !== null}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setRenamingRouteId(null)}
      >
        <KeyboardAvoidingView
          style={styles.renameOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.renameCard}>
            <Text style={styles.renameTitle}>{t.renameRoute}</Text>
            <TextInput
              style={styles.renameInput}
              value={renameDraft}
              onChangeText={setRenameDraft}
              maxLength={60}
              placeholder={t.routeNamePlaceholder}
              placeholderTextColor={COLORS.textMuted}
              autoFocus
              selectTextOnFocus
              returnKeyType="done"
              onSubmitEditing={handleSaveRename}
              disableFullscreenUI={true}
              keyboardAppearance="dark"
              importantForAutofill="no"
              accessibilityLabel={t.renameRoute}
            />
            <View style={styles.renameActions}>
              <TouchableOpacity
                style={styles.renameCancelBtn}
                onPress={() => setRenamingRouteId(null)}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={t.cancel}
              >
                <Text style={styles.renameCancelText}>{t.cancel}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.renameSaveBtn,
                  !renameDraft.trim() && styles.renameSaveBtnDisabled,
                ]}
                onPress={handleSaveRename}
                disabled={!renameDraft.trim()}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel={t.saveName}
              >
                <Text style={styles.renameSaveText}>{t.saveName}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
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
    paddingTop: SPACING.sm,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.38,
    shadowRadius: 16,
    elevation: 24,
  },
  grabberRow: {
    alignItems: 'center',
    paddingBottom: SPACING.sm,
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },

  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.xs,
  },
  distanceHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: SPACING.sm,
  },
  distanceLabel: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
  },
  distanceReadout: {
    color: COLORS.textPrimary,
    fontSize: 24,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  optionsPill: {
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
  optionsPillActive: {
    backgroundColor: COLORS.bgSegmentActive,
    borderColor: COLORS.borderStrong,
  },
  optionsPillText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
  },
  optionsPillTextActive: {
    color: COLORS.textPrimary,
    ...FONTS.semibold,
  },

  drawerWrap: {
    flexShrink: 1,
    overflow: 'hidden',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: COLORS.border,
    marginTop: SPACING.sm,
    marginBottom: SPACING.xs,
  },
  drawerScroll: {
    flexShrink: 1,
  },
  drawerScrollContent: {
    paddingVertical: SPACING.sm,
  },
  sheetHeader: {
    flexShrink: 0,
  },
  sheetFooter: {
    flexShrink: 0,
  },
  hairline: {
    height: 1,
    backgroundColor: COLORS.border,
    marginVertical: SPACING.xs,
  },

  lockedHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: SPACING.xs,
    marginBottom: SPACING.xs,
  },
  lockedHintText: {
    flex: 1,
    color: COLORS.textMuted,
    fontSize: 12,
    ...FONTS.regular,
  },
  disabledBlock: {
    opacity: 0.5,
  },

  sectionBlock: {
    paddingVertical: SPACING.sm,
  },
  sectionLabel: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
    marginBottom: SPACING.sm,
  },
  segmentTrack: {
    flexDirection: 'row',
    backgroundColor: COLORS.bgSegmentTrack,
    borderRadius: RADIUS.md,
    padding: 3,
    gap: 2,
    minHeight: 44,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: SPACING.sm,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  segmentBtnActive: {
    backgroundColor: COLORS.bgSegmentActive,
    borderColor: COLORS.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    elevation: 2,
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

  prefSubtitle: {
    color: COLORS.textMuted,
    fontSize: 12,
    ...FONTS.regular,
    marginTop: 6,
  },
  infoNoticeBox: {
    backgroundColor: COLORS.waterSoft,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.md,
    marginTop: SPACING.xs,
    marginBottom: SPACING.xs,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  infoNoticeIcon: {
    marginRight: SPACING.sm,
    marginTop: 2,
  },
  infoNoticeText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    lineHeight: 17,
    ...FONTS.medium,
    flex: 1,
    flexShrink: 1,
  },
  savedItemNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.md,
    gap: SPACING.md,
  },
  toggleIcon: {
    width: 24,
    alignItems: 'center',
  },
  toggleTextContainer: {
    flex: 1,
  },
  toggleLabel: {
    color: COLORS.textPrimary,
    fontSize: 14,
    ...FONTS.medium,
  },
  toggleSublabel: {
    color: COLORS.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  switchTrack: {
    width: 46,
    height: 26,
    borderRadius: 13,
    padding: 3,
    justifyContent: 'center',
  },
  switchTrackActive: {
    backgroundColor: COLORS.accent,
  },
  switchTrackInactive: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  switchThumb: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.28,
    shadowRadius: 2,
    elevation: 2,
  },
  switchThumbActive: {
    alignSelf: 'flex-end',
  },
  switchThumbInactive: {
    alignSelf: 'flex-start',
    backgroundColor: COLORS.textSecondary,
  },

  savedSection: {
    paddingTop: SPACING.xs,
  },
  savedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  savedHeaderToggle: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: SPACING.md,
  },
  savedHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  savedTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    ...FONTS.medium,
  },
  clearAllBtn: {
    minHeight: 36,
    justifyContent: 'center',
    paddingLeft: SPACING.sm,
  },
  clearAllText: {
    color: COLORS.error,
    fontSize: 13,
    ...FONTS.medium,
  },
  savedList: {
    maxHeight: 150,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  savedItem: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  savedItemSelected: {
    backgroundColor: COLORS.accentSoft,
    borderRadius: RADIUS.sm,
  },
  savedItemMain: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 6,
    paddingHorizontal: SPACING.xs,
  },
  savedItemIconBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: COLORS.bgSegmentTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  savedItemIconBadgeSelected: {
    backgroundColor: COLORS.accentSoft,
  },
  savedItemTextCol: {
    flex: 1,
  },
  savedItemName: {
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.semibold,
  },
  savedItemMeta: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.regular,
    fontVariant: ['tabular-nums'],
    marginTop: 1,
  },
  savedItemAction: {
    minWidth: 38,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },

  renameOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
  },
  renameCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: COLORS.bgSecondary,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    padding: SPACING.lg,
  },
  renameTitle: {
    color: COLORS.textPrimary,
    fontSize: 17,
    ...FONTS.bold,
    marginBottom: SPACING.md,
  },
  renameInput: {
    minHeight: 46,
    backgroundColor: COLORS.bgPrimary,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.regular,
    marginBottom: SPACING.md,
  },
  renameActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  renameCancelBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameCancelText: {
    color: COLORS.textPrimary,
    fontSize: 14,
    ...FONTS.semibold,
  },
  renameSaveBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameSaveBtnDisabled: {
    opacity: 0.5,
  },
  renameSaveText: {
    color: '#FFFFFF',
    fontSize: 14,
    ...FONTS.semibold,
  },

  errorBox: {
    backgroundColor: COLORS.errorBg,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: 'rgba(229, 83, 75, 0.3)',
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.md,
    marginTop: SPACING.xs,
    marginBottom: SPACING.xs,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  errorIcon: {
    marginRight: SPACING.sm,
    marginTop: 2,
  },
  errorText: {
    color: COLORS.error,
    fontSize: 13,
    lineHeight: 18,
    ...FONTS.medium,
    flex: 1,
    flexShrink: 1,
  },
  errorDismiss: {
    minWidth: 28,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: SPACING.xs,
    marginTop: -3,
    marginRight: -4,
  },

  sliderSection: {
    marginBottom: SPACING.sm,
  },
  slider: {
    width: '100%',
    minHeight: 44,
    height: 44,
  },
  quickChipsRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: 2,
    marginBottom: SPACING.xs,
  },
  quickChip: {
    flex: 1,
    minHeight: 34,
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

  retryingRow: {
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  retryingText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
  },
  ctaDisabled: {
    opacity: 0.45,
  },
  secondaryActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  secondaryActionBtn: {
    flex: 1,
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  secondaryActionText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
  },

  routeActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  rejectBtn: {
    flex: 1,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  rejectBtnCompact: {
    flex: 0.9,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: SPACING.xs,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  saveOutlineBtn: {
    flex: 0.95,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: SPACING.xs,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.accent,
  },
  saveOutlineBtnText: {
    color: COLORS.accentLight,
    fontSize: 14,
    ...FONTS.semibold,
  },
  startRouteBtn: {
    flex: 1.25,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: SPACING.xs,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.accent,
  },
  rejectBtnText: {
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.semibold,
  },
  acceptBtn: {
    flex: 1.8,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.accent,
  },
  acceptBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    ...FONTS.semibold,
  },

  generateBtn: {
    height: 52,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  generateBtnDisabled: {
    opacity: 0.65,
  },
  generateBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    ...FONTS.semibold,
  },
  ctaContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
  },
  hintCaption: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.regular,
    textAlign: 'center',
    marginTop: SPACING.sm,
  },
});
