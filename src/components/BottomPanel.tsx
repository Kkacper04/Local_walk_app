import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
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
import {
  SavedAndHistoryModal,
  type SavedRouteInfo,
} from './SavedAndHistoryModal';
import { ActivityProfile } from '../services/osrm';
import type { MetroRideSegment } from '../data/warsawMetro';
import type { ActivityEntry } from '../utils/storage';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { RoutePreference } from '../utils/geo';
import { useI18n, Language } from '../i18n';

export type { SavedRouteInfo };

const QUICK_DISTANCES = [3, 5, 10, 15];

export interface BottomPanelProps {
  distance: number;
  onDistanceChange: (val: number) => void;
  direction: DirectionKey;
  onDirectionChange: (key: DirectionKey) => void;
  activity: ActivityProfile;
  onActivityChange: (profile: ActivityProfile) => void;
  routePreference: RoutePreference;
  onRoutePreferenceChange: (pref: RoutePreference) => void;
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
  activityHistory?: ActivityEntry[];
  onClearActivityHistory?: () => void;
  dynamicIconsEnabled?: boolean;
  onDynamicIconsChange?: (enabled: boolean) => void;
  mapTheme?: 'dark' | 'light';
  onToggleMapTheme?: () => void;
  bottomOffset?: number;
  onHeightChange?: (height: number) => void;
}

export function BottomPanel({
  distance,
  onDistanceChange,
  direction,
  onDirectionChange,
  activity,
  onActivityChange,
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
  activityHistory = [],
  onClearActivityHistory,
  dynamicIconsEnabled = true,
  onDynamicIconsChange,
  mapTheme = 'dark',
  onToggleMapTheme,
  bottomOffset = 0,
  onHeightChange,
}: BottomPanelProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [savedModalOpen, setSavedModalOpen] = useState(false);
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

  const handleGeneratePress = () => {
    setMenuOpen(false);
    onGenerate();
  };

  return (
    <>
      <View
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (h > 0) onHeightChange?.(h);
        }}
        style={[
          styles.sheet,
          {
            bottom: bottomOffset,
            maxHeight: Math.max(280, sheetMaxHeight - bottomOffset),
            paddingBottom: bottomOffset > 0 ? 14 : Math.max(insets.bottom, 16),
          },
        ]}
      >
        <View style={styles.sheetHeader}>
          <View style={styles.grabberRow}>
            <View style={styles.grabber} />
          </View>

          <View style={styles.headerRow}>
            {hasActiveRoute ? (
              <View style={styles.previewHeader}>
                <Text style={styles.previewTitle} numberOfLines={1}>
                  {t.routePreviewTitle}
                </Text>
                <View style={styles.targetPill}>
                  <Text style={styles.targetPillText} numberOfLines={1}>
                    {t.targetDistanceLabel}: {distance.toFixed(1)} km
                  </Text>
                </View>
              </View>
            ) : (
              <View style={styles.distanceHeader}>
                <Text style={styles.distanceLabel} numberOfLines={1}>
                  {t.distance}
                </Text>
                <Text
                  style={styles.distanceReadout}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                >
                  {distance.toFixed(1)} km
                </Text>
              </View>
            )}

            <View style={styles.headerPills}>
              <TouchableOpacity
                style={styles.savedPillBtn}
                onPress={() => setSavedModalOpen(true)}
                activeOpacity={0.7}
                hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                accessibilityRole="button"
                accessibilityLabel={t.savedAndHistoryTitle}
              >
                <Feather name="bookmark" size={14} color={COLORS.routeSaved} />
                {savedRoutes.length > 0 ? (
                  <View style={styles.savedCountBadge}>
                    <Text style={styles.savedCountText}>{savedRoutes.length}</Text>
                  </View>
                ) : (
                  <Text style={styles.savedPillText} numberOfLines={1}>
                    {t.savedShort}
                  </Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.optionsPill, menuOpen && styles.optionsPillActive]}
                onPress={() => setMenuOpen(!menuOpen)}
                activeOpacity={0.7}
                hitSlop={{ top: 6, bottom: 6, left: 4, right: 6 }}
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
              <View style={[styles.settingsGroup, loading && styles.disabledBlock]}>
                <Text style={styles.settingsGroupLabel}>{t.appSettingsTitle}</Text>

                {onToggleMapTheme && (
                  <View style={styles.settingInlineRow}>
                    <View style={styles.settingInlineLeft}>
                      <View style={styles.dynamicIconBadge}>
                        <Feather
                          name={mapTheme === 'dark' ? 'moon' : 'sun'}
                          size={14}
                          color={COLORS.textSecondary}
                        />
                      </View>
                      <Text style={styles.settingInlineLabel} numberOfLines={1}>
                        {t.mapThemeLabel}
                      </Text>
                    </View>
                    <View style={styles.compactSegmentTrack}>
                      {(['dark', 'light'] as const).map((themeOpt) => {
                        const isSelected = mapTheme === themeOpt;
                        return (
                          <TouchableOpacity
                            key={themeOpt}
                            style={[
                              styles.compactSegmentBtn,
                              isSelected && styles.compactSegmentBtnActive,
                            ]}
                            onPress={() => {
                              if (!isSelected) onToggleMapTheme();
                            }}
                            disabled={loading}
                            activeOpacity={0.75}
                            accessibilityRole="button"
                            accessibilityLabel={`${t.mapThemeLabel}: ${
                              themeOpt === 'dark' ? t.mapThemeDark : t.mapThemeLight
                            }`}
                            accessibilityState={{ selected: isSelected, disabled: loading }}
                          >
                            <Text
                              style={[
                                styles.compactSegmentText,
                                isSelected && styles.compactSegmentTextActive,
                              ]}
                              numberOfLines={1}
                            >
                              {themeOpt === 'dark' ? t.mapThemeDark : t.mapThemeLight}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                )}

                <View style={styles.dynamicToggleRow}>
                  <View
                    style={[
                      styles.dynamicIconBadge,
                      dynamicIconsEnabled && styles.dynamicIconBadgeActive,
                    ]}
                  >
                    <Feather
                      name={dynamicIconsEnabled ? 'sun' : 'moon'}
                      size={14}
                      color={dynamicIconsEnabled ? COLORS.accentLight : COLORS.textMuted}
                    />
                  </View>
                  <View style={styles.dynamicToggleTextCol}>
                    <Text style={styles.dynamicToggleLabel} numberOfLines={1}>
                      {t.dynamicIconsLabel}
                    </Text>
                    <Text style={styles.dynamicToggleSub} numberOfLines={1}>
                      {t.dynamicIconsSub}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={[
                      styles.dynamicSwitchTrack,
                      dynamicIconsEnabled
                        ? styles.dynamicSwitchTrackActive
                        : styles.dynamicSwitchTrackInactive,
                    ]}
                    onPress={() => onDynamicIconsChange?.(!dynamicIconsEnabled)}
                    disabled={loading || !onDynamicIconsChange}
                    activeOpacity={0.8}
                    hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
                    accessibilityRole="switch"
                    accessibilityLabel={t.dynamicIconsLabel}
                    accessibilityState={{
                      checked: Boolean(dynamicIconsEnabled),
                      disabled: loading || !onDynamicIconsChange,
                    }}
                  >
                    <View
                      style={[
                        styles.dynamicSwitchThumb,
                        dynamicIconsEnabled
                          ? styles.dynamicSwitchThumbActive
                          : styles.dynamicSwitchThumbInactive,
                      ]}
                    />
                  </TouchableOpacity>
                </View>

                <View style={styles.settingInlineRow}>
                  <View style={styles.settingInlineLeft}>
                    <View style={styles.dynamicIconBadge}>
                      <Feather name="globe" size={14} color={COLORS.textSecondary} />
                    </View>
                    <Text style={styles.settingInlineLabel} numberOfLines={1}>
                      {t.language}
                    </Text>
                  </View>
                  <View style={styles.compactSegmentTrack}>
                    {(['pl', 'en'] as Language[]).map((lang) => {
                      const isSelected = language === lang;
                      return (
                        <TouchableOpacity
                          key={lang}
                          style={[
                            styles.compactSegmentBtn,
                            isSelected && styles.compactSegmentBtnActive,
                          ]}
                          onPress={() => setLanguage(lang)}
                          disabled={loading}
                          activeOpacity={0.75}
                          accessibilityRole="button"
                          accessibilityLabel={`${t.language}: ${lang === 'pl' ? 'Polski' : 'English'}`}
                          accessibilityState={{ selected: isSelected, disabled: loading }}
                        >
                          <Text
                            style={[
                              styles.compactSegmentText,
                              isSelected && styles.compactSegmentTextActive,
                            ]}
                            numberOfLines={1}
                          >
                            {lang.toUpperCase()}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              </View>

              <View style={styles.hairline} />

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

          {!hasActiveRoute && (
            <View style={[styles.quickControlsRow, paramsDisabled && styles.disabledBlock]}>
              <View style={styles.activityQuickTrack}>
                <TouchableOpacity
                  style={[
                    styles.activityQuickBtn,
                    activity === 'foot' && styles.segmentBtnActive,
                  ]}
                  onPress={() => onActivityChange('foot')}
                  disabled={paramsDisabled}
                  activeOpacity={0.7}
                  hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.activity}: ${t.walk}`}
                  accessibilityState={{ selected: activity === 'foot', disabled: paramsDisabled }}
                >
                  <Ionicons
                    name="walk"
                    size={16}
                    color={activity === 'foot' ? COLORS.accentLight : COLORS.textMuted}
                  />
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.activityQuickBtn,
                    activity === 'bicycle' && styles.segmentBtnActive,
                  ]}
                  onPress={() => onActivityChange('bicycle')}
                  disabled={paramsDisabled}
                  activeOpacity={0.7}
                  hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.activity}: ${t.bicycle}`}
                  accessibilityState={{
                    selected: activity === 'bicycle',
                    disabled: paramsDisabled,
                  }}
                >
                  <Ionicons
                    name="bicycle"
                    size={16}
                    color={activity === 'bicycle' ? COLORS.accentLight : COLORS.textMuted}
                  />
                </TouchableOpacity>
              </View>

              <View style={styles.styleQuickTrack}>
                <TouchableOpacity
                  style={[
                    styles.styleQuickBtn,
                    routePreference === 'standard' && styles.segmentBtnActive,
                  ]}
                  onPress={() => onRoutePreferenceChange('standard')}
                  disabled={paramsDisabled}
                  activeOpacity={0.7}
                  hitSlop={{ top: 4, bottom: 4, left: 1, right: 1 }}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.routeStyleLabel}: ${t.routeStyleStandard}`}
                  accessibilityState={{
                    selected: routePreference === 'standard',
                    disabled: paramsDisabled,
                  }}
                >
                  <Feather
                    name="compass"
                    size={13}
                    color={routePreference === 'standard' ? COLORS.textPrimary : COLORS.textMuted}
                  />
                  <Text
                    style={[
                      styles.styleQuickText,
                      routePreference === 'standard' && styles.segmentTextActive,
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    {t.routeStyleStandard}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.styleQuickBtn,
                    routePreference === 'green' && styles.segmentBtnActive,
                  ]}
                  onPress={() => onRoutePreferenceChange('green')}
                  disabled={paramsDisabled}
                  activeOpacity={0.7}
                  hitSlop={{ top: 4, bottom: 4, left: 1, right: 1 }}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.routeStyleLabel}: ${t.routeStyleGreen}`}
                  accessibilityState={{
                    selected: routePreference === 'green',
                    disabled: paramsDisabled,
                  }}
                >
                  <Ionicons
                    name="leaf"
                    size={13}
                    color={routePreference === 'green' ? COLORS.accentLight : COLORS.textMuted}
                  />
                  <Text
                    style={[
                      styles.styleQuickText,
                      routePreference === 'green' && styles.segmentTextActive,
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    {t.routeStyleGreen}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.styleQuickBtn,
                    routePreference === 'riverside' && styles.segmentBtnActive,
                  ]}
                  onPress={() => onRoutePreferenceChange('riverside')}
                  disabled={paramsDisabled}
                  activeOpacity={0.7}
                  hitSlop={{ top: 4, bottom: 4, left: 1, right: 1 }}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.routeStyleLabel}: ${t.routeStyleRiverside}`}
                  accessibilityState={{
                    selected: routePreference === 'riverside',
                    disabled: paramsDisabled,
                  }}
                >
                  <MaterialCommunityIcons
                    name="waves"
                    size={14}
                    color={routePreference === 'riverside' ? COLORS.water : COLORS.textMuted}
                  />
                  <Text
                    style={[
                      styles.styleQuickText,
                      routePreference === 'riverside' && styles.segmentTextActive,
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    {t.routeStyleRiverside}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {!hasActiveRoute && (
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

              {!loading && (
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
          )}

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
                      <Feather name="refresh-cw" size={13} color={COLORS.textSecondary} />
                      <Text
                        style={styles.secondaryActionText}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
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
                      <Feather name="repeat" size={13} color={COLORS.textSecondary} />
                      <Text
                        style={styles.secondaryActionText}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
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
                      <Feather name="share-2" size={13} color={COLORS.textSecondary} />
                      <Text
                        style={styles.secondaryActionText}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
                      >
                        {t.shareRouteShort}
                      </Text>
                    </TouchableOpacity>
                  )}
                  {onStartRoute && (
                    <TouchableOpacity
                      style={[styles.secondaryActionBtn, styles.secondaryActionBtnDanger]}
                      onPress={onRejectRoute}
                      activeOpacity={0.75}
                      hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                      accessibilityRole="button"
                      accessibilityLabel={t.reject}
                    >
                      <Feather name="x" size={14} color={COLORS.error} />
                      <Text
                        style={styles.secondaryActionDangerText}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
                      >
                        {t.reject}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
              {onStartRoute ? (
                <View style={styles.routeActions}>
                  <TouchableOpacity
                    style={[styles.saveOutlineBtn, loading && styles.ctaDisabled]}
                    onPress={onAcceptRoute}
                    disabled={loading}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel={t.accept}
                    accessibilityState={{ disabled: loading }}
                  >
                    <Feather name="bookmark" size={16} color={COLORS.accentLight} />
                    <Text
                      style={styles.saveOutlineBtnText}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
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
                    <Feather name="play" size={16} color="#FFFFFF" />
                    <Text
                      style={styles.acceptBtnText}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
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
                    onPress={handleGeneratePress}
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

      <SavedAndHistoryModal
        visible={savedModalOpen}
        savedRoutes={savedRoutes}
        selectedSavedId={selectedSavedId}
        activityHistory={activityHistory}
        disabled={loading}
        onLoadSavedRoute={onLoadSavedRoute}
        onRenameSavedRoute={onRenameSavedRoute}
        onRemoveSavedRoute={onRemoveSavedRoute}
        onClearSavedRoutes={onClearSavedRoutes}
        onClearActivityHistory={onClearActivityHistory}
        onClose={() => setSavedModalOpen(false)}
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
    gap: SPACING.sm,
  },
  distanceHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: SPACING.sm,
    flexShrink: 1,
  },
  previewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    flexShrink: 1,
  },
  previewTitle: {
    color: COLORS.textPrimary,
    fontSize: 16,
    ...FONTS.bold,
    flexShrink: 1,
  },
  targetPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  targetPillText: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.medium,
    fontVariant: ['tabular-nums'],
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
    flexShrink: 1,
  },
  headerPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  savedPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  savedPillText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.medium,
  },
  savedCountBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    backgroundColor: COLORS.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  savedCountText: {
    color: COLORS.routeSaved,
    fontSize: 11,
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

  quickControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginTop: 4,
    marginBottom: 2,
  },
  activityQuickTrack: {
    flexDirection: 'row',
    backgroundColor: COLORS.bgSegmentTrack,
    borderRadius: RADIUS.md,
    padding: 3,
    gap: 2,
    height: 40,
  },
  activityQuickBtn: {
    width: 36,
    height: 34,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  styleQuickTrack: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: COLORS.bgSegmentTrack,
    borderRadius: RADIUS.md,
    padding: 3,
    gap: 2,
    height: 40,
  },
  styleQuickBtn: {
    flex: 1,
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 4,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  styleQuickText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.medium,
    flexShrink: 1,
  },
  settingsGroup: {
    paddingVertical: SPACING.xs,
    gap: SPACING.xs + 2,
  },
  settingsGroupLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.semibold,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  settingInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    paddingVertical: 3,
  },
  settingInlineLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    flex: 1,
    minWidth: 0,
  },
  settingInlineLabel: {
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.medium,
    flexShrink: 1,
  },
  compactSegmentTrack: {
    flexDirection: 'row',
    backgroundColor: COLORS.bgSegmentTrack,
    borderRadius: RADIUS.sm + 2,
    padding: 2,
    gap: 2,
  },
  compactSegmentBtn: {
    minWidth: 52,
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  compactSegmentBtnActive: {
    backgroundColor: COLORS.bgSegmentActive,
    borderColor: COLORS.borderStrong,
  },
  compactSegmentText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.medium,
  },
  compactSegmentTextActive: {
    color: COLORS.textPrimary,
    ...FONTS.semibold,
  },
  dynamicToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    gap: SPACING.sm,
  },
  dynamicIconBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: COLORS.bgSegmentTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dynamicIconBadgeActive: {
    backgroundColor: COLORS.accentSoft,
  },
  dynamicToggleTextCol: {
    flex: 1,
  },
  dynamicToggleLabel: {
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.medium,
  },
  dynamicToggleSub: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.regular,
    marginTop: 1,
  },
  dynamicSwitchTrack: {
    width: 46,
    height: 26,
    borderRadius: 13,
    padding: 3,
    justifyContent: 'center',
  },
  dynamicSwitchTrackActive: {
    backgroundColor: COLORS.accent,
  },
  dynamicSwitchTrackInactive: {
    backgroundColor: COLORS.bgSegmentActive,
  },
  dynamicSwitchThumb: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
  },
  dynamicSwitchThumbActive: {
    alignSelf: 'flex-end',
  },
  dynamicSwitchThumbInactive: {
    alignSelf: 'flex-start',
    backgroundColor: COLORS.textSecondary,
  },
  infoNoticeBox: {
    backgroundColor: COLORS.waterSoft,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: 'rgba(91, 164, 201, 0.32)',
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

  errorBox: {
    backgroundColor: COLORS.errorBg,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: 'rgba(214, 90, 82, 0.3)',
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
    gap: 6,
    marginBottom: SPACING.sm,
  },
  secondaryActionBtn: {
    flex: 1,
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  secondaryActionBtnDanger: {
    backgroundColor: COLORS.errorBg,
    borderColor: 'rgba(214, 90, 82, 0.25)',
  },
  secondaryActionText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.medium,
    flexShrink: 1,
  },
  secondaryActionDangerText: {
    color: COLORS.error,
    fontSize: 12,
    ...FONTS.medium,
    flexShrink: 1,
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
  saveOutlineBtn: {
    flex: 1,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.accent,
  },
  saveOutlineBtnText: {
    color: COLORS.accentLight,
    fontSize: 15,
    ...FONTS.semibold,
  },
  startRouteBtn: {
    flex: 1.4,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: SPACING.sm,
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
