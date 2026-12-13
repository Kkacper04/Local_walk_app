import React, { useState, useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { useI18n } from '../i18n';
import { LatLng } from '../utils/geo';
import {
  PlaceSearchResult,
  PlaceSearchError,
  searchPlaces,
} from '../services/nominatim';

export interface PlaceSearchModalProps {
  visible: boolean;
  near: LatLng;
  onSelectPlace: (place: PlaceSearchResult) => void;
  onClose: () => void;
}

export function PlaceSearchModal({
  visible,
  near,
  onSelectPlace,
  onClose,
}: PlaceSearchModalProps) {
  const { t, language } = useI18n();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inputRef = useRef<TextInput>(null);
  const abortRef = useRef<AbortController | null>(null);
  const nearRef = useRef<LatLng>(near);
  nearRef.current = near;

  useEffect(() => {
    if (!visible) return;
    const focusTimer = setTimeout(() => {
      inputRef.current?.focus();
    }, 120);
    return () => clearTimeout(focusTimer);
  }, [visible]);

  useEffect(() => {
    if (!visible) {
      abortRef.current?.abort();
      abortRef.current = null;
      setQuery('');
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }

    const trimmed = query.trim();
    if (trimmed.length < 3) {
      abortRef.current?.abort();
      abortRef.current = null;
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }

    setError(null);
    setLoading(true);
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    const timer = setTimeout(async () => {
      try {
        const found = await searchPlaces(trimmed, {
          near: nearRef.current,
          language,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setResults(found);
          setError(null);
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        if (err instanceof PlaceSearchError && err.code === 'RATE_LIMITED') {
          setError(t.searchRateLimited);
        } else {
          setError(t.searchError);
        }
        setResults([]);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 550);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [visible, query, language, t]);

  const handleSelect = (place: PlaceSearchResult) => {
    abortRef.current?.abort();
    setQuery('');
    setResults([]);
    setError(null);
    onSelectPlace(place);
  };

  const handleClear = () => {
    abortRef.current?.abort();
    setQuery('');
    setResults([]);
    setError(null);
    inputRef.current?.focus();
  };

  const trimmedLength = query.trim().length;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[
          styles.container,
          {
            paddingTop: Math.max(insets.top, 14),
            paddingBottom: Math.max(insets.bottom, 12),
          },
        ]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <Text style={styles.title}>{t.searchPlace}</Text>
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

        <View style={styles.searchBar}>
          <Feather name="search" size={16} color={COLORS.textMuted} style={styles.searchIcon} />
          <TextInput
            ref={inputRef}
            style={styles.input}
            value={query}
            onChangeText={setQuery}
            placeholder={t.searchPlaceholder}
            placeholderTextColor={COLORS.textMuted}
            returnKeyType="search"
            autoCapitalize="words"
            autoCorrect={false}
            disableFullscreenUI={true}
            keyboardAppearance="dark"
            importantForAutofill="no"
            accessibilityLabel={t.searchPlace}
          />
          {query.length > 0 && (
            <TouchableOpacity
              style={styles.clearButton}
              onPress={handleClear}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel={t.clearSearch}
            >
              <Feather name="x-circle" size={16} color={COLORS.textMuted} />
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.body}>
          {trimmedLength < 3 ? (
            <View style={styles.stateBox}>
              <Feather name="map-pin" size={22} color={COLORS.textMuted} />
              <Text style={styles.stateText}>{t.searchMinChars}</Text>
            </View>
          ) : loading ? (
            <View style={styles.stateBox}>
              <ActivityIndicator size="small" color={COLORS.accent} />
            </View>
          ) : error ? (
            <View style={styles.errorBox}>
              <Feather name="alert-circle" size={16} color={COLORS.error} style={styles.errorIcon} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : results.length === 0 ? (
            <View style={styles.stateBox}>
              <Feather name="search" size={22} color={COLORS.textMuted} />
              <Text style={styles.stateText}>{t.searchNoResults}</Text>
            </View>
          ) : (
            <FlatList
              data={results}
              keyExtractor={(item) => item.id}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.listContent}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.resultRow}
                  onPress={() => handleSelect(item)}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={item.displayName}
                >
                  <View style={styles.pinBadge}>
                    <Feather name="map-pin" size={15} color={COLORS.accentLight} />
                  </View>
                  <View style={styles.resultTextWrap}>
                    <Text style={styles.resultTitle} numberOfLines={1}>
                      {item.title}
                    </Text>
                    {item.subtitle ? (
                      <Text style={styles.resultSubtitle} numberOfLines={2}>
                        {item.subtitle}
                      </Text>
                    ) : null}
                  </View>
                  <Feather name="chevron-right" size={16} color={COLORS.textMuted} />
                </TouchableOpacity>
              )}
            />
          )}
        </View>
      </KeyboardAvoidingView>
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
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    backgroundColor: COLORS.bgSecondary,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingHorizontal: SPACING.md,
    marginBottom: SPACING.md,
  },
  searchIcon: {
    marginRight: SPACING.sm,
  },
  input: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.regular,
    paddingVertical: SPACING.sm,
  },
  clearButton: {
    minWidth: 32,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: SPACING.xs,
  },
  body: {
    flex: 1,
  },
  stateBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.xxxl,
    gap: SPACING.sm,
  },
  stateText: {
    color: COLORS.textMuted,
    fontSize: 14,
    ...FONTS.regular,
    textAlign: 'center',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: COLORS.errorBg,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: 'rgba(229, 83, 75, 0.3)',
    padding: SPACING.md,
  },
  errorIcon: {
    marginRight: SPACING.sm,
    marginTop: 2,
  },
  errorText: {
    flex: 1,
    color: COLORS.error,
    fontSize: 13,
    lineHeight: 18,
    ...FONTS.medium,
  },
  listContent: {
    paddingBottom: SPACING.lg,
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: SPACING.md,
  },
  pinBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultTextWrap: {
    flex: 1,
  },
  resultTitle: {
    color: COLORS.textPrimary,
    fontSize: 15,
    ...FONTS.semibold,
  },
  resultSubtitle: {
    color: COLORS.textSecondary,
    fontSize: 13,
    ...FONTS.regular,
    marginTop: 2,
  },
});
