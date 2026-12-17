import React, { useState, useEffect, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  FlatList,
  StatusBar,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { useI18n, formatDuration } from '../i18n';
import { formatDistance, type RoutePreference } from '../utils/geo';
import type { ActivityProfile } from '../services/osrm';
import {
  summarizeActivityHistory,
  type ActivityEntry,
} from '../utils/storage';
import { formatElapsedTime, formatPaceOrSpeed } from '../utils/tracking';
import { RenameRouteModal } from './RenameRouteModal';
import { AppDialog } from './AppDialog';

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

export interface SavedAndHistoryModalProps {
  visible: boolean;
  initialTab?: 'saved' | 'history';
  savedRoutes: SavedRouteInfo[];
  selectedSavedId?: string | null;
  activityHistory: ActivityEntry[];
  disabled?: boolean;
  onLoadSavedRoute: (id: string) => void;
  onRenameSavedRoute?: (id: string, name: string) => void;
  onRemoveSavedRoute: (id: string) => void;
  onClearSavedRoutes: () => void;
  onClearActivityHistory?: () => void;
  onClose: () => void;
}

function formatShortDate(ts?: number): string | null {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return null;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}`;
}

function formatDateTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm} · ${hh}:${min}`;
}

export function SavedAndHistoryModal({
  visible,
  initialTab = 'saved',
  savedRoutes,
  selectedSavedId = null,
  activityHistory,
  disabled = false,
  onLoadSavedRoute,
  onRenameSavedRoute,
  onRemoveSavedRoute,
  onClearSavedRoutes,
  onClearActivityHistory,
  onClose,
}: SavedAndHistoryModalProps) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [activeTab, setActiveTab] = useState<'saved' | 'history'>(initialTab);
  const [renamingTarget, setRenamingTarget] = useState<{
    id: string;
    initialName: string;
  } | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<
    | { type: 'clearSaved' }
    | { type: 'clearHistory' }
    | { type: 'deleteSingle'; id: string; name: string }
    | null
  >(null);

  useEffect(() => {
    if (visible) {
      setActiveTab(initialTab);
      setRenamingTarget(null);
      setConfirmDialog(null);
    }
  }, [visible, initialTab]);

  const summary = useMemo(
    () => summarizeActivityHistory(activityHistory),
    [activityHistory]
  );

  const totalTimeLabel =
    summary.totalSeconds >= 60
      ? formatDuration(Math.round(summary.totalSeconds / 60), t)
      : formatElapsedTime(summary.totalSeconds);

  const handleClearSavedPress = () => {
    setConfirmDialog({ type: 'clearSaved' });
  };

  const handleClearHistoryPress = () => {
    if (!onClearActivityHistory) return;
    setConfirmDialog({ type: 'clearHistory' });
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
            paddingTop: Math.max(insets.top, 14),
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}
      >
        {visible && (
          <StatusBar
            barStyle="light-content"
            translucent
            backgroundColor="transparent"
          />
        )}
        <View style={styles.header}>
          <Text style={styles.title}>{t.savedAndHistoryTitle}</Text>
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
            style={[styles.tabBtn, activeTab === 'saved' && styles.tabBtnActive]}
            onPress={() => setActiveTab('saved')}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel={t.tabSaved}
            accessibilityState={{ selected: activeTab === 'saved' }}
          >
            <Text style={[styles.tabText, activeTab === 'saved' && styles.tabTextActive]}>
              {t.tabSaved}
            </Text>
            {savedRoutes.length > 0 && (
              <View style={styles.tabBadge}>
                <Text style={styles.tabBadgeText}>{savedRoutes.length}</Text>
              </View>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'history' && styles.tabBtnActive]}
            onPress={() => setActiveTab('history')}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel={t.tabHistory}
            accessibilityState={{ selected: activeTab === 'history' }}
          >
            <Text style={[styles.tabText, activeTab === 'history' && styles.tabTextActive]}>
              {t.tabHistory}
            </Text>
            {activityHistory.length > 0 && (
              <View style={styles.tabBadge}>
                <Text style={styles.tabBadgeText}>{activityHistory.length}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {activeTab === 'saved' ? (
          <View style={styles.tabBody}>
            {savedRoutes.length > 0 && (
              <View style={styles.listToolbar}>
                <Text style={styles.listToolbarTitle}>
                  {t.savedRoutes} ({savedRoutes.length})
                </Text>
                <TouchableOpacity
                  style={styles.clearLinkBtn}
                  onPress={handleClearSavedPress}
                  disabled={disabled}
                  activeOpacity={0.7}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel={t.clearAll}
                  accessibilityState={{ disabled }}
                >
                  <Text style={styles.clearLinkText}>{t.clearAll}</Text>
                </TouchableOpacity>
              </View>
            )}

            {savedRoutes.length === 0 ? (
              <View style={styles.emptyState}>
                <Feather name="bookmark" size={26} color={COLORS.textMuted} />
                <Text style={styles.emptyTitle}>{t.savedRoutes}</Text>
                <Text style={styles.emptySub}>{t.hint}</Text>
              </View>
            ) : (
              <FlatList
                data={savedRoutes}
                keyExtractor={(item) => item.id}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.listContent}
                renderItem={({ item: route, index }) => {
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
                      style={[
                        styles.rowCard,
                        isSelected && styles.rowCardSelected,
                        disabled && styles.rowDisabled,
                      ]}
                    >
                      <TouchableOpacity
                        style={styles.rowMain}
                        onPress={() => {
                          onLoadSavedRoute(route.id);
                          onClose();
                        }}
                        disabled={disabled}
                        activeOpacity={0.7}
                        accessibilityRole="button"
                        accessibilityLabel={`${displayName}, ${formatDistance(route.distanceKm)}, ${timeStr}`}
                        accessibilityState={{ selected: isSelected, disabled }}
                      >
                        <View
                          style={[
                            styles.rowIconBadge,
                            isSelected && styles.rowIconBadgeSelected,
                          ]}
                        >
                          <MaterialCommunityIcons
                            name={isBike ? 'bike' : 'walk'}
                            size={16}
                            color={isSelected ? COLORS.routeSaved : COLORS.textSecondary}
                          />
                        </View>
                        <View style={styles.rowTextCol}>
                          <View style={styles.rowTitleLine}>
                            {route.routePreference === 'riverside' && (
                              <MaterialCommunityIcons
                                name="waves"
                                size={13}
                                color={COLORS.water}
                              />
                            )}
                            {route.routePreference === 'green' && (
                              <Ionicons
                                name="leaf"
                                size={13}
                                color={COLORS.accentLight}
                              />
                            )}
                            <Text style={styles.rowTitle} numberOfLines={1}>
                              {displayName}
                            </Text>
                          </View>
                          <Text style={styles.rowMeta} numberOfLines={1}>
                            {`${formatDistance(route.distanceKm)} · ${timeStr}${elevText}${dateText}`}
                          </Text>
                        </View>
                      </TouchableOpacity>

                      <View style={styles.rowActions}>
                        {onRenameSavedRoute && (
                          <TouchableOpacity
                            style={styles.rowActionBtn}
                            onPress={() =>
                              setRenamingTarget({ id: route.id, initialName: displayName })
                            }
                            disabled={disabled}
                            activeOpacity={0.65}
                            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                            accessibilityRole="button"
                            accessibilityLabel={`${t.renameRoute}: ${displayName}`}
                            accessibilityState={{ disabled }}
                          >
                            <Feather name="edit-2" size={15} color={COLORS.textMuted} />
                          </TouchableOpacity>
                        )}

                        <TouchableOpacity
                          style={styles.rowActionBtn}
                          onPress={() =>
                            setConfirmDialog({
                              type: 'deleteSingle',
                              id: route.id,
                              name: displayName,
                            })
                          }
                          disabled={disabled}
                          activeOpacity={0.65}
                          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                          accessibilityRole="button"
                          accessibilityLabel={`${t.removeSavedRoute} ${displayName}`}
                          accessibilityState={{ disabled }}
                        >
                          <Feather name="trash-2" size={15} color={COLORS.textMuted} />
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                }}
              />
            )}
          </View>
        ) : (
          <View style={styles.tabBody}>
            {activityHistory.length > 0 && (
              <>
                <View style={styles.summaryStrip}>
                  <View style={styles.summaryCol}>
                    <Text style={styles.summaryValue}>{summary.totalSessions}</Text>
                    <Text style={styles.summaryLabel}>{t.totalSessions}</Text>
                  </View>
                  <View style={styles.summaryDivider} />
                  <View style={styles.summaryCol}>
                    <Text style={styles.summaryValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                      {formatDistance(summary.totalMeters / 1000)}
                    </Text>
                    <Text style={styles.summaryLabel}>{t.totalDistance}</Text>
                  </View>
                  <View style={styles.summaryDivider} />
                  <View style={styles.summaryCol}>
                    <Text style={styles.summaryValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                      {totalTimeLabel}
                    </Text>
                    <Text style={styles.summaryLabel}>{t.totalDuration}</Text>
                  </View>
                </View>

                {onClearActivityHistory && (
                  <View style={styles.listToolbar}>
                    <Text style={styles.listToolbarTitle}>
                      {t.tabHistory} ({activityHistory.length})
                    </Text>
                    <TouchableOpacity
                      style={styles.clearLinkBtn}
                      onPress={handleClearHistoryPress}
                      activeOpacity={0.7}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityRole="button"
                      accessibilityLabel={t.clearHistory}
                    >
                      <Text style={styles.clearLinkText}>{t.clearHistory}</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </>
            )}

            {activityHistory.length === 0 ? (
              <View style={styles.emptyState}>
                <Feather name="activity" size={26} color={COLORS.textMuted} />
                <Text style={styles.emptyTitle}>{t.historyEmpty}</Text>
                <Text style={styles.emptySub}>{t.historyEmptySub}</Text>
              </View>
            ) : (
              <FlatList
                data={activityHistory}
                keyExtractor={(item) => item.id}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.listContent}
                renderItem={({ item: entry }) => {
                  const isBike = entry.activity === 'bicycle';
                  const title =
                    entry.routeName?.trim() ||
                    (isBike ? t.defaultCycleRouteName : t.defaultWalkRouteName);
                  const coveredLabel =
                    entry.coveredMeters < 1000
                      ? `${Math.round(entry.coveredMeters)} m`
                      : formatDistance(entry.coveredMeters / 1000);
                  const elapsedLabel = formatElapsedTime(entry.elapsedSeconds);
                  const paceLabel = formatPaceOrSpeed(
                    entry.coveredMeters,
                    entry.elapsedSeconds,
                    entry.activity
                  );
                  const dateLabel = formatDateTime(entry.completedAt);

                  return (
                    <View style={styles.rowCard}>
                      <View style={styles.rowMain}>
                        <View style={styles.rowIconBadge}>
                          <MaterialCommunityIcons
                            name={isBike ? 'bike' : 'walk'}
                            size={16}
                            color={COLORS.accentLight}
                          />
                        </View>
                        <View style={styles.rowTextCol}>
                          <View style={styles.rowTitleLine}>
                            {entry.routePreference === 'riverside' && (
                              <MaterialCommunityIcons
                                name="waves"
                                size={13}
                                color={COLORS.water}
                              />
                            )}
                            {entry.routePreference === 'green' && (
                              <Ionicons
                                name="leaf"
                                size={13}
                                color={COLORS.accentLight}
                              />
                            )}
                            <Text style={styles.rowTitle} numberOfLines={1}>
                              {title}
                            </Text>
                          </View>
                          <Text style={styles.rowMeta} numberOfLines={1}>
                            {`${coveredLabel} · ${elapsedLabel} · ${paceLabel}${
                              dateLabel ? ` · ${dateLabel}` : ''
                            }`}
                          </Text>
                        </View>
                      </View>
                    </View>
                  );
                }}
              />
            )}
          </View>
        )}

        <RenameRouteModal
          inline
          visible={renamingTarget !== null}
          initialName={renamingTarget?.initialName ?? ''}
          onSave={(newName) => {
            if (renamingTarget && onRenameSavedRoute) {
              onRenameSavedRoute(renamingTarget.id, newName);
            }
            setRenamingTarget(null);
          }}
          onClose={() => setRenamingTarget(null)}
        />

        <AppDialog
          inline
          visible={confirmDialog !== null}
          icon="trash-2"
          tone="danger"
          title={
            confirmDialog?.type === 'clearHistory'
              ? t.clearHistory
              : confirmDialog?.type === 'deleteSingle'
                ? t.removeSavedRoute
                : t.clearAllConfirmTitle
          }
          message={
            confirmDialog?.type === 'clearHistory'
              ? t.clearHistoryConfirm
              : confirmDialog?.type === 'deleteSingle'
                ? confirmDialog.name
                : t.clearAllConfirmMessage
          }
          actions={[
            {
              label: t.cancel,
              variant: 'secondary',
              onPress: () => setConfirmDialog(null),
            },
            {
              label: t.confirm,
              variant: 'destructive',
              onPress: () => {
                const action = confirmDialog;
                setConfirmDialog(null);
                if (action?.type === 'clearHistory') {
                  onClearActivityHistory?.();
                } else if (action?.type === 'clearSaved') {
                  onClearSavedRoutes();
                } else if (action?.type === 'deleteSingle') {
                  onRemoveSavedRoute(action.id);
                }
              },
            },
          ]}
          onRequestClose={() => setConfirmDialog(null)}
        />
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.md,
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
    backgroundColor: COLORS.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBadgeText: {
    color: COLORS.accentLight,
    fontSize: 11,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  tabBody: {
    flex: 1,
  },
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.bgSecondary,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingVertical: SPACING.md,
    marginBottom: SPACING.md,
  },
  summaryCol: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: SPACING.xs,
  },
  summaryValue: {
    color: COLORS.textPrimary,
    fontSize: 17,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  summaryLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
    ...FONTS.regular,
    marginTop: 2,
  },
  summaryDivider: {
    width: 1,
    height: 28,
    backgroundColor: COLORS.border,
  },
  listToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
  },
  listToolbarTitle: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.medium,
  },
  clearLinkBtn: {
    minHeight: 32,
    justifyContent: 'center',
  },
  clearLinkText: {
    color: COLORS.error,
    fontSize: 13,
    ...FONTS.medium,
  },
  listContent: {
    paddingBottom: SPACING.xl,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    paddingVertical: 4,
  },
  rowCardSelected: {
    backgroundColor: COLORS.accentSoft,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.xs,
  },
  rowDisabled: {
    opacity: 0.5,
  },
  rowMain: {
    flex: 1,
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 6,
  },
  rowIconBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: COLORS.bgSegmentTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowIconBadgeSelected: {
    backgroundColor: COLORS.accentSoft,
  },
  rowTextCol: {
    flex: 1,
  },
  rowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  rowTitle: {
    flexShrink: 1,
    color: COLORS.textPrimary,
    fontSize: 14,
    ...FONTS.semibold,
  },
  rowMeta: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.regular,
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginLeft: SPACING.xs,
  },
  rowActionBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  emptyTitle: {
    color: COLORS.textPrimary,
    fontSize: 16,
    ...FONTS.semibold,
    textAlign: 'center',
  },
  emptySub: {
    color: COLORS.textMuted,
    fontSize: 13,
    ...FONTS.regular,
    textAlign: 'center',
    lineHeight: 19,
  },
});
