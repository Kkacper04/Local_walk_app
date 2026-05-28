
import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Platform,
  ScrollView,
} from 'react-native';
import Slider from '@react-native-community/slider';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import {
  DirectionSelector,
  DirectionKey,
} from './DirectionSelector';
import { RouteInfoBanner } from './RouteInfoBanner';
import { ActivityProfile } from '../services/osrm';
import { Feather, Ionicons } from '@expo/vector-icons';
import { formatDistance } from '../utils/geo';
import { useI18n, Language } from '../i18n';

interface SavedRouteInfo {
  id: string;
  distanceKm: number;
  durationMin: number;
}

interface Props {
  distance: number;
  onDistanceChange: (val: number) => void;
  direction: DirectionKey;
  onDirectionChange: (key: DirectionKey) => void;
  activity: ActivityProfile;
  onActivityChange: (profile: ActivityProfile) => void;
  preferGreen: boolean;
  onPreferGreenChange: (val: boolean) => void;
  onGenerate: () => void;
  loading: boolean;
  error: string | null;
  routeDistance: number | null;
  routeDuration: number | null;
  hasActiveRoute: boolean;
  onAcceptRoute: () => void;
  onRejectRoute: () => void;
  savedRoutes: SavedRouteInfo[];
  onClearSavedRoutes: () => void;
  onRemoveSavedRoute: (id: string) => void;
  onLoadSavedRoute: (id: string) => void;
}

const SAFE_BOTTOM = Platform.OS === 'ios' ? 38 : 28;

export function BottomPanel({
  distance,
  onDistanceChange,
  direction,
  onDirectionChange,
  activity,
  onActivityChange,
  preferGreen,
  onPreferGreenChange,
  onGenerate,
  loading,
  error,
  routeDistance,
  routeDuration,
  hasActiveRoute,
  onAcceptRoute,
  onRejectRoute,
  savedRoutes,
  onClearSavedRoutes,
  onRemoveSavedRoute,
  onLoadSavedRoute,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [savedExpanded, setSavedExpanded] = useState(false);
  const { t, language, setLanguage } = useI18n();

  return (
    <View style={styles.container}>
      {menuOpen && (
        <View style={styles.drawerContent}>
          <DirectionSelector
            selected={direction}
            onSelect={onDirectionChange}
          />

          <View style={styles.sectionRow}>
            <Text style={styles.sectionLabel}>{t.activity}</Text>
            <View style={styles.activityTabs}>
              <TouchableOpacity
                style={[styles.activityTab, activity === 'foot' && styles.activityTabActive]}
                onPress={() => onActivityChange('foot')}
                disabled={loading}
                activeOpacity={0.7}
              >
                <Ionicons
                  name="walk"
                  size={14}
                  color={activity === 'foot' ? COLORS.accentLight : COLORS.textMuted}
                />
                <Text style={[styles.activityText, activity === 'foot' && styles.activityTextActive]}>
                  {t.walk}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.activityTab, activity === 'bicycle' && styles.activityTabActive]}
                onPress={() => onActivityChange('bicycle')}
                disabled={loading}
                activeOpacity={0.7}
              >
                <Ionicons
                  name="bicycle"
                  size={14}
                  color={activity === 'bicycle' ? COLORS.accentLight : COLORS.textMuted}
                />
                <Text style={[styles.activityText, activity === 'bicycle' && styles.activityTextActive]}>
                  {t.bicycle}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.toggleRow}>
            <View style={styles.toggleTextContainer}>
              <View style={styles.toggleTitleRow}>
                <Ionicons name="leaf" size={13} color={preferGreen ? COLORS.success : COLORS.textMuted} />
                <Text style={styles.toggleLabel}>{t.preferGreenLabel}</Text>
              </View>
              <Text style={styles.toggleSublabel}>{t.preferGreenSub}</Text>
            </View>
            <TouchableOpacity
              style={[styles.switchTrack, preferGreen ? styles.switchTrackActive : styles.switchTrackInactive]}
              onPress={() => onPreferGreenChange(!preferGreen)}
              disabled={loading}
              activeOpacity={0.8}
            >
              <View style={[styles.switchThumb, preferGreen ? styles.switchThumbActive : styles.switchThumbInactive]} />
            </TouchableOpacity>
          </View>

          <View style={styles.sectionRow}>
            <Text style={styles.sectionLabel}>{t.language}</Text>
            <View style={styles.activityTabs}>
              {(['pl', 'en'] as Language[]).map((lang) => (
                <TouchableOpacity
                  key={lang}
                  style={[styles.activityTab, language === lang && styles.activityTabActive]}
                  onPress={() => setLanguage(lang)}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.activityText, language === lang && styles.activityTextActive]}>
                    {lang === 'pl' ? '🇵🇱 PL' : '🇬🇧 EN'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {savedRoutes.length > 0 && (
            <View style={styles.savedSection}>
              <TouchableOpacity
                style={styles.savedHeader}
                onPress={() => setSavedExpanded(!savedExpanded)}
                activeOpacity={0.7}
              >
                <View style={styles.savedHeaderLeft}>
                  <Feather name="bookmark" size={12} color={COLORS.routeSaved} />
                  <Text style={styles.savedTitle}>{t.savedRoutes} ({savedRoutes.length})</Text>
                </View>
                <View style={styles.savedHeaderRight}>
                  <TouchableOpacity
                    onPress={onClearSavedRoutes}
                    activeOpacity={0.7}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Text style={styles.clearAllText}>{t.clearAll}</Text>
                  </TouchableOpacity>
                  <Feather
                    name={savedExpanded ? 'chevron-up' : 'chevron-down'}
                    size={13}
                    color={COLORS.textMuted}
                  />
                </View>
              </TouchableOpacity>

              {savedExpanded && (
                <ScrollView
                  style={styles.savedList}
                  nestedScrollEnabled
                  showsVerticalScrollIndicator={false}
                >
                  {savedRoutes.map((route, index) => {
                    const hours = Math.floor(route.durationMin / 60);
                    const mins = route.durationMin % 60;
                    const timeStr = hours > 0 ? `${hours}h ${mins}m` : `${mins} min`;
                    return (
                      <TouchableOpacity
                        key={route.id}
                        style={styles.savedItem}
                        onPress={() => onLoadSavedRoute(route.id)}
                        activeOpacity={0.6}
                      >
                        <View style={styles.savedItemIndex}>
                          <Text style={styles.savedItemIndexText}>{index + 1}</Text>
                        </View>
                        <View style={styles.savedItemInfo}>
                          <Text style={styles.savedItemDistance}>{formatDistance(route.distanceKm)}</Text>
                          <Text style={styles.savedItemDuration}>{timeStr}</Text>
                        </View>
                        <TouchableOpacity
                          style={styles.savedItemRemove}
                          onPress={(e) => {
                            e.stopPropagation();
                            onRemoveSavedRoute(route.id);
                          }}
                          activeOpacity={0.6}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <Feather name="trash-2" size={12} color={COLORS.textMuted} />
                        </TouchableOpacity>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              )}
            </View>
          )}

          <View style={styles.hintContainer}>
            <Feather name="info" size={10} color={COLORS.textMuted} />
            <Text style={styles.hintText}>
              {t.hint}
            </Text>
          </View>
        </View>
      )}

      <View style={styles.bottomBar}>
        <TouchableOpacity
          style={styles.menuToggle}
          onPress={() => setMenuOpen(!menuOpen)}
          activeOpacity={0.7}
        >
          <Feather
            name={menuOpen ? 'chevron-down' : 'sliders'}
            size={16}
            color={COLORS.textSecondary}
          />
        </TouchableOpacity>

        {error && (
          <View style={styles.errorBox}>
            <Feather name="alert-circle" size={12} color={COLORS.error} style={{ marginRight: 4 }} />
            <Text style={styles.errorText} numberOfLines={1}>{error}</Text>
          </View>
        )}

        <View style={styles.distanceRow}>
          <View style={styles.distanceBadge}>
            <Text style={styles.distanceValue}>{distance.toFixed(1)}</Text>
            <Text style={styles.distanceUnit}>km</Text>
          </View>
          <Slider
            style={styles.slider}
            minimumValue={1}
            maximumValue={50}
            step={0.5}
            value={distance}
            onValueChange={onDistanceChange}
            minimumTrackTintColor={COLORS.accent}
            maximumTrackTintColor="#1F1F23"
            thumbTintColor={COLORS.accentLight}
          />
        </View>

        {hasActiveRoute && routeDistance !== null && routeDuration !== null ? (
          <View>
            <RouteInfoBanner distanceKm={routeDistance} durationMin={routeDuration} />
            <View style={styles.routeActions}>
              <TouchableOpacity
                style={styles.rejectBtn}
                onPress={onRejectRoute}
                activeOpacity={0.7}
              >
                <Feather name="x" size={15} color={COLORS.error} />
                <Text style={styles.rejectBtnText}>{t.reject}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.acceptBtn}
                onPress={onAcceptRoute}
                activeOpacity={0.7}
              >
                <Feather name="check" size={15} color="#09090B" />
                <Text style={styles.acceptBtnText}>{t.accept}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <TouchableOpacity
            style={[styles.generateBtn, loading && styles.generateBtnDisabled]}
            onPress={onGenerate}
            disabled={loading}
            activeOpacity={0.8}
          >
            {loading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator color={COLORS.bgPrimary} size="small" />
                <Text style={styles.generateBtnText}>{t.generating}</Text>
              </View>
            ) : (
              <View style={styles.loadingRow}>
                <Feather name="navigation" size={14} color={COLORS.bgPrimary} />
                <Text style={styles.generateBtnText}>{t.generateLoop}</Text>
              </View>
            )}
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },

  drawerContent: {
    backgroundColor: '#111115',
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.xs,
    borderTopWidth: 1,
    borderTopColor: '#2C2C32',
    borderBottomWidth: 1,
    borderBottomColor: '#1A1A1F',
  },

  bottomBar: {
    backgroundColor: '#111115',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SAFE_BOTTOM,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 24,
  },

  menuToggle: {
    alignSelf: 'center',
    paddingVertical: 4,
    paddingHorizontal: 20,
    marginBottom: SPACING.xs,
  },

  distanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  distanceBadge: {
    flexDirection: 'row',
    alignItems: 'baseline',
    backgroundColor: 'rgba(99, 102, 241, 0.1)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: 'rgba(99, 102, 241, 0.25)',
    minWidth: 56,
    justifyContent: 'center',
  },
  distanceValue: {
    color: COLORS.accentLight,
    fontSize: 15,
    ...FONTS.bold,
  },
  distanceUnit: {
    color: COLORS.textMuted,
    fontSize: 10,
    ...FONTS.medium,
    marginLeft: 2,
  },
  slider: {
    flex: 1,
    height: 32,
  },

  routeActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
  },
  rejectBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs,
    paddingVertical: 14,
    borderRadius: RADIUS.lg,
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.25)',
  },
  rejectBtnText: {
    color: COLORS.error,
    fontSize: 12,
    ...FONTS.bold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  acceptBtn: {
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs,
    paddingVertical: 14,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.routeSaved,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.5)',
    borderTopColor: 'rgba(255, 255, 255, 0.3)',
    shadowColor: '#2DD4BF',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 4,
  },
  acceptBtnText: {
    color: '#09090B',
    fontSize: 12,
    ...FONTS.bold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },

  generateBtn: {
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.lg,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(99, 102, 241, 0.5)',
    borderTopColor: 'rgba(255, 255, 255, 0.25)',
    shadowColor: '#6366F1',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 4,
  },
  generateBtnDisabled: {
    opacity: 0.6,
  },
  generateBtnText: {
    color: COLORS.bgPrimary,
    fontSize: 13,
    ...FONTS.bold,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
  },

  errorBox: {
    backgroundColor: COLORS.errorBg,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.error,
    padding: SPACING.sm,
    marginBottom: SPACING.sm,
    flexDirection: 'row',
    alignItems: 'center',
  },
  errorText: {
    color: COLORS.error,
    fontSize: 11,
    ...FONTS.semibold,
    flex: 1,
  },

  sectionRow: {
    marginBottom: SPACING.md,
  },
  sectionLabel: {
    color: COLORS.textSecondary,
    fontSize: 10,
    ...FONTS.medium,
    textTransform: 'uppercase',
    letterSpacing: 1.2,
    marginBottom: SPACING.xs,
  },
  activityTabs: {
    flexDirection: 'row',
    backgroundColor: '#09090B',
    borderRadius: RADIUS.md,
    padding: 3,
    gap: 4,
    borderWidth: 1,
    borderColor: '#222227',
  },
  activityTab: {
    flex: 1,
    flexDirection: 'row',
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: 'transparent',
    gap: 4,
  },
  activityTabActive: {
    backgroundColor: '#18181B',
    borderColor: 'rgba(99, 102, 241, 0.4)',
    borderTopColor: 'rgba(129, 140, 248, 0.6)',
  },
  activityText: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.semibold,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  activityTextActive: {
    color: COLORS.textPrimary,
  },

  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#09090B',
    borderRadius: RADIUS.md,
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.md,
    marginBottom: SPACING.md,
    borderWidth: 1,
    borderColor: '#222227',
  },
  toggleTextContainer: {
    flex: 1,
    paddingRight: SPACING.md,
  },
  toggleTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  toggleLabel: {
    color: COLORS.textPrimary,
    fontSize: 12,
    ...FONTS.semibold,
  },
  toggleSublabel: {
    color: COLORS.textMuted,
    fontSize: 10,
    marginTop: 2,
  },
  switchTrack: {
    width: 42,
    height: 22,
    borderRadius: 11,
    padding: 2,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#222227',
  },
  switchTrackActive: {
    backgroundColor: COLORS.success,
    borderColor: 'rgba(16, 185, 129, 0.4)',
  },
  switchTrackInactive: {
    backgroundColor: '#050507',
  },
  switchThumb: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.3,
    shadowRadius: 2,
    elevation: 2,
  },
  switchThumbActive: {
    alignSelf: 'flex-end',
  },
  switchThumbInactive: {
    alignSelf: 'flex-start',
    backgroundColor: COLORS.textMuted,
  },

  savedSection: {
    backgroundColor: '#0A0A0D',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: '#222227',
    marginBottom: SPACING.md,
    overflow: 'hidden',
  },
  savedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.md,
  },
  savedHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  savedTitle: {
    color: COLORS.textPrimary,
    fontSize: 11,
    ...FONTS.semibold,
  },
  savedHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  clearAllText: {
    color: COLORS.error,
    fontSize: 9,
    ...FONTS.semibold,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  savedList: {
    maxHeight: 110,
    borderTopWidth: 1,
    borderTopColor: '#1A1A1F',
  },
  savedItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: '#151518',
  },
  savedItemIndex: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(45, 212, 191, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACING.sm,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.25)',
  },
  savedItemIndexText: {
    color: COLORS.routeSaved,
    fontSize: 10,
    ...FONTS.bold,
  },
  savedItemInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  savedItemDistance: {
    color: COLORS.textPrimary,
    fontSize: 12,
    ...FONTS.semibold,
  },
  savedItemDuration: {
    color: COLORS.textMuted,
    fontSize: 10,
    ...FONTS.regular,
  },
  savedItemRemove: {
    padding: SPACING.xs,
    marginLeft: SPACING.sm,
  },

  hintContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.sm,
    gap: SPACING.xs,
  },
  hintText: {
    color: COLORS.textMuted,
    fontSize: 10,
    fontStyle: 'italic',
    ...FONTS.regular,
  },
});
