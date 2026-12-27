/**
 * OfflineGtfsModal.tsx — On-device Warsaw GTFS SQLite manager.
 *
 * Uses streaming `importWarsawGtfs` (zero proxy, zero API key) with live progress,
 * AbortController cancellation, and AppDialog confirmations (zero Alert.alert).
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
  Linking,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { useI18n } from '../i18n';
import {
  deleteGtfsDb,
  getGtfsDbStatus,
  type GtfsDbStatus,
} from '../services/gtfsDatabase';
import {
  importWarsawGtfs,
  type GtfsImportProgress,
} from '../services/gtfsImporter';
import {
  clearZtmTransitCaches,
  isSafeProxyUrl,
  normalizeWarsawApiKey,
  testWarsawApiKey,
  WARSAW_TRANSIT_DATA_SOURCES,
} from '../services/ztmTransit';
import {
  loadSavedTransitApiConfig,
  saveWarsawApiKey,
  saveZtmProxyUrl,
} from '../utils/transitApiConfig';
import { isSafeHttpsUrl } from '../services/metroAlerts';
import { AppDialog } from './AppDialog';

export interface OfflineGtfsModalProps {
  visible: boolean;
  onClose: () => void;
  onDbChanged: (status: GtfsDbStatus) => void;
  onApiConfigChanged?: () => void;
}

function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm} ${hh}:${min}`;
}

export function OfflineGtfsModal({
  visible,
  onClose,
  onDbChanged,
  onApiConfigChanged,
}: OfflineGtfsModalProps) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState<GtfsDbStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<GtfsImportProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDownload, setConfirmDownload] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // User-supplied Live Warsaw API key + optional HTTPS proxy URL
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [proxyUrlInput, setProxyUrlInput] = useState('');
  const [savedApiKey, setSavedApiKey] = useState<string | null>(null);
  const [showApiKey, setShowApiKey] = useState(false);
  const [testingKey, setTestingKey] = useState(false);
  const [apiFeedback, setApiFeedback] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const refreshStatus = useCallback(async (): Promise<GtfsDbStatus | null> => {
    setLoadingStatus(true);
    try {
      const s = await getGtfsDbStatus();
      if (mountedRef.current) setStatus(s);
      return s;
    } catch {
      return null;
    } finally {
      if (mountedRef.current) setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      setErrorMsg(null);
      setApiFeedback(null);
      void refreshStatus();
      void loadSavedTransitApiConfig().then((cfg) => {
        if (!mountedRef.current) return;
        setSavedApiKey(cfg.warsawApiKey);
        setApiKeyInput(cfg.warsawApiKey ?? '');
        setProxyUrlInput(cfg.proxyUrl ?? '');
      });
    }
  }, [visible, refreshStatus]);

  const handleTestApiKey = useCallback(async () => {
    const normalized = normalizeWarsawApiKey(apiKeyInput);
    if (!normalized) {
      setApiFeedback({ kind: 'err', text: t.liveApiTestInvalidFormat });
      return;
    }
    if (normalized !== apiKeyInput) {
      setApiKeyInput(normalized);
    }
    setTestingKey(true);
    setApiFeedback(null);
    try {
      const res = await testWarsawApiKey(normalized);
      if (!mountedRef.current) return;
      if (res.ok) {
        setApiFeedback({ kind: 'ok', text: t.liveApiTestOk(res.vehicleCount) });
      } else if (res.error === 'invalid_key') {
        setApiFeedback({ kind: 'err', text: t.liveApiTestInvalidKey });
      } else if (res.error === 'invalid_format') {
        setApiFeedback({ kind: 'err', text: t.liveApiTestInvalidFormat });
      } else {
        setApiFeedback({ kind: 'err', text: t.liveApiTestNetworkErr });
      }
    } finally {
      if (mountedRef.current) setTestingKey(false);
    }
  }, [apiKeyInput, t]);

  const handleSaveApiConfig = useCallback(async () => {
    const rawKey = apiKeyInput.trim();
    const normalizedKey = rawKey ? normalizeWarsawApiKey(rawKey) : null;
    const trimmedProxy = proxyUrlInput.trim();

    if (rawKey && !normalizedKey) {
      setApiFeedback({ kind: 'err', text: t.liveApiTestInvalidFormat });
      return;
    }
    if (trimmedProxy && !isSafeProxyUrl(trimmedProxy)) {
      setApiFeedback({ kind: 'err', text: t.liveApiInvalidProxyMsg });
      return;
    }

    const persistedKey = await saveWarsawApiKey(normalizedKey);
    await saveZtmProxyUrl(trimmedProxy || null);
    clearZtmTransitCaches();
    if (!mountedRef.current) return;
    setSavedApiKey(persistedKey);
    if (persistedKey) {
      setApiKeyInput(persistedKey);
    }
    setApiFeedback({ kind: 'ok', text: t.liveApiSavedMsg });
    onApiConfigChanged?.();
  }, [apiKeyInput, proxyUrlInput, t, onApiConfigChanged]);

  const handleClearApiKey = useCallback(async () => {
    await saveWarsawApiKey(null);
    await saveZtmProxyUrl(null);
    clearZtmTransitCaches();
    if (!mountedRef.current) return;
    setSavedApiKey(null);
    setApiKeyInput('');
    setProxyUrlInput('');
    setApiFeedback({ kind: 'ok', text: t.liveApiClearedMsg });
    onApiConfigChanged?.();
  }, [t, onApiConfigChanged]);

  const handleOpenUmPortal = useCallback(async () => {
    const url = WARSAW_TRANSIT_DATA_SOURCES.cityHallOpenDataUrl;
    if (!isSafeHttpsUrl(url)) return;
    try {
      const ok = await Linking.canOpenURL(url);
      if (ok) await Linking.openURL(url);
    } catch {
      // Ignore link open error
    }
  }, []);

  const handleStartImport = useCallback(async () => {
    if (importing) return;
    setConfirmDownload(false);
    setErrorMsg(null);
    setImporting(true);
    setProgress({ phase: 'checking', progress: 0.02, message: t.gtfsPhaseChecking });

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await importWarsawGtfs({
        signal: controller.signal,
        onProgress: (e) => {
          if (
            mountedRef.current &&
            !controller.signal.aborted &&
            abortRef.current === controller
          ) {
            setProgress(e);
          }
        },
      });
      if (controller.signal.aborted || !mountedRef.current || abortRef.current !== controller) {
        return;
      }
      clearZtmTransitCaches();
      const updated = await refreshStatus();
      if (updated && abortRef.current === controller) onDbChanged(updated);
    } catch (err: unknown) {
      if (controller.signal.aborted || !mountedRef.current || abortRef.current !== controller) {
        return;
      }
      const isAbort = err instanceof Error && err.name === 'AbortError';
      if (!isAbort) {
        setErrorMsg(
          err instanceof Error && err.message ? err.message : t.gtfsImportError
        );
      }
      setProgress(null);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        if (mountedRef.current) {
          setImporting(false);
        }
      }
    }
  }, [importing, onDbChanged, refreshStatus, t.gtfsImportError, t.gtfsPhaseChecking]);

  const handleCancelImport = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setImporting(false);
    setProgress(null);
  }, []);

  const handleDeleteDb = useCallback(async () => {
    setConfirmDelete(false);
    setErrorMsg(null);
    try {
      await deleteGtfsDb();
      clearZtmTransitCaches();
      const updated: GtfsDbStatus = { exists: false, ready: false, meta: null };
      if (mountedRef.current) {
        setStatus(updated);
        setProgress(null);
      }
      onDbChanged(updated);
    } catch {
      if (mountedRef.current) setErrorMsg(t.gtfsDeleteError);
    }
  }, [onDbChanged, t.gtfsDeleteError]);

  const phaseLabel = (() => {
    if (!progress) return '';
    switch (progress.phase) {
      case 'checking':
        return t.gtfsPhaseChecking;
      case 'downloading':
        return t.gtfsPhaseDownloading;
      case 'indexing':
        return t.gtfsPhaseIndexing;
      case 'swapping':
        return t.gtfsPhaseSwapping;
      case 'ready':
        return t.gtfsPhaseReady;
      case 'up_to_date':
        return t.gtfsPhaseUpToDate;
      case 'error':
        return t.gtfsImportError;
    }
  })();

  const progressPct = Math.round(
    Math.max(0, Math.min(1, progress?.progress ?? 0)) * 100
  );
  const meta = status?.meta ?? null;
  const isReady = Boolean(status?.ready && meta);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      statusBarTranslucent
      onRequestClose={() => {
        if (!importing) onClose();
      }}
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
        <View style={styles.header}>
          <Text style={styles.title}>{t.gtfsModalTitle}</Text>
          <TouchableOpacity
            style={styles.closeBtn}
            onPress={onClose}
            disabled={importing}
            accessibilityRole="button"
            accessibilityLabel={t.close}
          >
            <Feather
              name="x"
              size={18}
              color={importing ? COLORS.textMuted : COLORS.textPrimary}
            />
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.bodyScroll}
          contentContainerStyle={styles.bodyScrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
        <Text style={styles.subtitle}>{t.gtfsModalSub}</Text>

        <View style={styles.card}>
          {loadingStatus && !status ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator size="small" color={COLORS.accentLight} />
            </View>
          ) : isReady && meta ? (
            <View style={styles.readyWrap}>
              <View style={styles.statusRow}>
                <View style={styles.readyDot} />
                <Text style={styles.statusTitle}>{t.gtfsStatusReady}</Text>
                <Text style={styles.sizeTag}>{formatBytesMb(meta.byteSize)}</Text>
              </View>
              <Text style={styles.metaDate}>
                {t.gtfsUpdatedAt}: {formatShortDate(meta.importedAt)}
              </Text>
              <View style={styles.statsGrid}>
                <View style={styles.statCell}>
                  <Text style={styles.statVal}>{meta.stopsCount.toLocaleString()}</Text>
                  <Text style={styles.statLbl}>{t.gtfsStopsLabel}</Text>
                </View>
                <View style={styles.statCell}>
                  <Text style={styles.statVal}>{meta.routesCount.toLocaleString()}</Text>
                  <Text style={styles.statLbl}>{t.gtfsRoutesLabel}</Text>
                </View>
                <View style={styles.statCell}>
                  <Text style={styles.statVal}>{meta.tripsCount.toLocaleString()}</Text>
                  <Text style={styles.statLbl}>{t.gtfsTripsLabel}</Text>
                </View>
              </View>
            </View>
          ) : (
            <View style={styles.emptyWrap}>
              <Feather name="database" size={22} color={COLORS.textMuted} />
              <Text style={styles.emptyTitle}>{t.gtfsStatusMissing}</Text>
              <Text style={styles.emptyHint}>{t.gtfsDownloadHint}</Text>
            </View>
          )}
        </View>

        {progress && (importing || progress.phase === 'ready' || progress.phase === 'up_to_date') && (
          <View style={styles.progressCard}>
            <View style={styles.progressTop}>
              <Text style={styles.progressPhase}>{phaseLabel}</Text>
              <Text style={styles.progressPct}>{progressPct}%</Text>
            </View>
            <View style={styles.progressTrack}>
              <View
                style={[styles.progressFill, { width: `${progressPct}%` }]}
              />
            </View>
            {progress.bytesRead !== undefined && progress.totalBytes !== undefined && (
              <Text style={styles.progressDetail}>
                {formatBytesMb(progress.bytesRead)} / {formatBytesMb(progress.totalBytes)}
              </Text>
            )}
            {progress.phase === 'indexing' && progress.rowsIndexed !== undefined && (
              <Text style={styles.progressDetail}>
                {progress.rowsIndexed.toLocaleString()} {t.gtfsRowsUnit}
              </Text>
            )}
          </View>
        )}

        {errorMsg && (
          <View style={styles.errorBox}>
            <Feather name="alert-circle" size={15} color={COLORS.error} />
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        <View style={styles.actions}>
          {importing ? (
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={handleCancelImport}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={t.cancel}
            >
              <Feather name="x" size={16} color={COLORS.textPrimary} />
              <Text style={styles.cancelBtnText}>{t.cancel}</Text>
            </TouchableOpacity>
          ) : (
            <>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => setConfirmDownload(true)}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel={isReady ? t.gtfsUpdateBtn : t.gtfsDownloadBtn}
              >
                <Feather
                  name={isReady ? 'refresh-cw' : 'download'}
                  size={16}
                  color="#FFFFFF"
                />
                <Text style={styles.primaryBtnText}>
                  {isReady ? t.gtfsUpdateBtn : t.gtfsDownloadBtn}
                </Text>
              </TouchableOpacity>

              {(isReady || Boolean(status?.exists)) && (
                <TouchableOpacity
                  style={styles.deleteBtn}
                  onPress={() => setConfirmDelete(true)}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel={t.gtfsDeleteBtn}
                >
                  <Feather name="trash-2" size={15} color={COLORS.error} />
                  <Text style={styles.deleteBtnText}>{t.gtfsDeleteBtn}</Text>
                </TouchableOpacity>
              )}
            </>
          )}
        </View>

        {/* Manual Live Warsaw API key & optional HTTPS proxy section */}
        <View style={styles.apiCard}>
          <View style={styles.apiHeaderRow}>
            <Feather name="key" size={16} color={COLORS.accentLight} />
            <Text style={styles.apiTitle}>{t.liveApiSectionTitle}</Text>
          </View>
          <Text style={styles.apiSub}>{t.liveApiSectionSub}</Text>

          <View style={styles.apiStatusRow}>
            <View
              style={[
                styles.apiStatusDot,
                { backgroundColor: savedApiKey ? COLORS.success : COLORS.textMuted },
              ]}
            />
            <Text style={styles.apiStatusText} numberOfLines={1}>
              {savedApiKey ? t.liveApiStatusCustom : t.liveApiStatusDefault}
            </Text>
          </View>

          <View style={styles.inputRow}>
            <TextInput
              style={styles.apiInput}
              value={apiKeyInput}
              onChangeText={setApiKeyInput}
              placeholder={t.liveApiKeyPlaceholder}
              placeholderTextColor={COLORS.textMuted}
              secureTextEntry={!showApiKey}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              accessibilityLabel={t.liveApiSectionTitle}
            />
            <TouchableOpacity
              style={styles.eyeBtn}
              onPress={() => setShowApiKey((v) => !v)}
              activeOpacity={0.75}
              accessibilityRole="button"
            >
              <Feather
                name={showApiKey ? 'eye-off' : 'eye'}
                size={16}
                color={COLORS.textSecondary}
              />
            </TouchableOpacity>
          </View>

          <TextInput
            style={styles.proxyInput}
            value={proxyUrlInput}
            onChangeText={setProxyUrlInput}
            placeholder={t.liveApiProxyPlaceholder}
            placeholderTextColor={COLORS.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            spellCheck={false}
          />

          {apiFeedback && (
            <View
              style={[
                styles.feedbackBox,
                apiFeedback.kind === 'ok' ? styles.feedbackOk : styles.feedbackErr,
              ]}
            >
              <Feather
                name={apiFeedback.kind === 'ok' ? 'check-circle' : 'alert-circle'}
                size={14}
                color={apiFeedback.kind === 'ok' ? COLORS.accentLight : COLORS.error}
              />
              <Text
                style={[
                  styles.feedbackText,
                  { color: apiFeedback.kind === 'ok' ? COLORS.accentLight : COLORS.error },
                ]}
              >
                {apiFeedback.text}
              </Text>
            </View>
          )}

          <View style={styles.apiButtonsRow}>
            <TouchableOpacity
              style={styles.apiSecondaryBtn}
              onPress={() => void handleTestApiKey()}
              disabled={testingKey}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={t.liveApiTestBtn}
            >
              {testingKey ? (
                <ActivityIndicator size="small" color={COLORS.textPrimary} />
              ) : (
                <Text style={styles.apiSecondaryBtnText}>{t.liveApiTestBtn}</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.apiPrimaryBtn}
              onPress={() => void handleSaveApiConfig()}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={t.liveApiSaveBtn}
            >
              <Text style={styles.apiPrimaryBtnText}>{t.liveApiSaveBtn}</Text>
            </TouchableOpacity>

            {(savedApiKey || proxyUrlInput.trim().length > 0) && (
              <TouchableOpacity
                style={styles.apiClearBtn}
                onPress={() => void handleClearApiKey()}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={t.liveApiClearBtn}
              >
                <Feather name="trash-2" size={14} color={COLORS.error} />
              </TouchableOpacity>
            )}
          </View>

          <TouchableOpacity
            style={styles.portalLinkRow}
            onPress={() => void handleOpenUmPortal()}
            activeOpacity={0.75}
            accessibilityRole="link"
          >
            <Feather name="external-link" size={12} color={COLORS.accentLight} />
            <Text style={styles.portalLinkText}>{t.liveApiGetKeyLink}</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.sourceNote}>{t.gtfsSourceAttribution}</Text>
        </ScrollView>
      </View>

      <AppDialog
        visible={confirmDownload}
        icon="download"
        tone="accent"
        title={t.gtfsConfirmDownloadTitle}
        message={t.gtfsConfirmDownloadMessage}
        actions={[
          {
            label: t.cancel,
            variant: 'secondary',
            onPress: () => setConfirmDownload(false),
          },
          {
            label: isReady ? t.gtfsUpdateBtn : t.gtfsDownloadBtn,
            variant: 'primary',
            onPress: () => void handleStartImport(),
          },
        ]}
        onRequestClose={() => setConfirmDownload(false)}
      />

      <AppDialog
        visible={confirmDelete}
        icon="trash-2"
        tone="danger"
        title={t.gtfsConfirmDeleteTitle}
        message={t.gtfsConfirmDeleteMessage}
        actions={[
          {
            label: t.cancel,
            variant: 'secondary',
            onPress: () => setConfirmDelete(false),
          },
          {
            label: t.gtfsDeleteBtn,
            variant: 'destructive',
            onPress: () => void handleDeleteDb(),
          },
        ]}
        onRequestClose={() => setConfirmDelete(false)}
      />
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bgPrimary,
    paddingHorizontal: SPACING.lg,
    gap: SPACING.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 20,
    ...FONTS.bold,
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.bgSegmentTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtitle: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  card: {
    backgroundColor: COLORS.bgSecondary,
    borderRadius: 16,
    padding: SPACING.lg,
  },
  loadingRow: {
    paddingVertical: SPACING.lg,
    alignItems: 'center',
  },
  readyWrap: {
    gap: SPACING.sm,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  readyDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.success,
  },
  statusTitle: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.semibold,
  },
  sizeTag: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.medium,
    fontVariant: ['tabular-nums'],
  },
  metaDate: {
    color: COLORS.textMuted,
    fontSize: 12,
  },
  statsGrid: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: 4,
  },
  statCell: {
    flex: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderRadius: RADIUS.md,
    paddingVertical: 10,
    alignItems: 'center',
  },
  statVal: {
    color: COLORS.textPrimary,
    fontSize: 16,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  statLbl: {
    color: COLORS.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  emptyWrap: {
    alignItems: 'center',
    gap: 6,
    paddingVertical: SPACING.md,
  },
  emptyTitle: {
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.semibold,
  },
  emptyHint: {
    color: COLORS.textMuted,
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
  },
  progressCard: {
    backgroundColor: COLORS.bgSecondary,
    borderRadius: 14,
    padding: SPACING.md,
    gap: 8,
  },
  progressTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  progressPhase: {
    color: COLORS.textPrimary,
    fontSize: 13,
    ...FONTS.semibold,
  },
  progressPct: {
    color: COLORS.accentLight,
    fontSize: 13,
    ...FONTS.bold,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: COLORS.accentLight,
  },
  progressDetail: {
    color: COLORS.textMuted,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.errorBg,
  },
  errorText: {
    flex: 1,
    color: COLORS.error,
    fontSize: 12.5,
    lineHeight: 18,
  },
  actions: {
    gap: SPACING.sm,
  },
  primaryBtn: {
    height: 48,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    ...FONTS.semibold,
  },
  cancelBtn: {
    height: 48,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSegmentTrack,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  cancelBtnText: {
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.semibold,
  },
  deleteBtn: {
    height: 44,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.errorBg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  deleteBtnText: {
    color: COLORS.error,
    fontSize: 14,
    ...FONTS.semibold,
  },
  sourceNote: {
    color: COLORS.textMuted,
    fontSize: 11,
    textAlign: 'center',
    marginTop: SPACING.sm,
  },
  bodyScroll: {
    flex: 1,
  },
  bodyScrollContent: {
    gap: SPACING.md,
    paddingBottom: SPACING.lg,
  },
  apiCard: {
    backgroundColor: COLORS.bgSecondary,
    borderRadius: 16,
    padding: SPACING.lg,
    gap: SPACING.sm + 2,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  apiHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  apiTitle: {
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.semibold,
  },
  apiSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  apiStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  apiStatusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  apiStatusText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    ...FONTS.medium,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.bgPrimary,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingLeft: 12,
    paddingRight: 4,
  },
  apiInput: {
    flex: 1,
    height: 44,
    color: COLORS.textPrimary,
    fontSize: 13.5,
  },
  eyeBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  proxyInput: {
    height: 40,
    backgroundColor: COLORS.bgPrimary,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    color: COLORS.textPrimary,
    fontSize: 12.5,
  },
  feedbackBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
  },
  feedbackOk: {
    backgroundColor: COLORS.accentSoft,
  },
  feedbackErr: {
    backgroundColor: COLORS.errorBg,
  },
  feedbackText: {
    flex: 1,
    fontSize: 12,
    ...FONTS.medium,
  },
  apiButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  apiSecondaryBtn: {
    flex: 1,
    height: 40,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgSegmentTrack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  apiSecondaryBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13.5,
    ...FONTS.semibold,
  },
  apiPrimaryBtn: {
    flex: 1.2,
    height: 40,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  apiPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    ...FONTS.semibold,
  },
  apiClearBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.errorBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  portalLinkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingTop: 2,
  },
  portalLinkText: {
    color: COLORS.accentLight,
    fontSize: 12,
    ...FONTS.medium,
  },
});
