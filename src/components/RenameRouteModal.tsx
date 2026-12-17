import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import { COLORS, SPACING, RADIUS, FONTS } from '../theme';
import { useI18n } from '../i18n';

export interface RenameRouteModalProps {
  visible: boolean;
  initialName: string;
  onSave: (name: string) => void;
  onClose: () => void;
}

export function RenameRouteModal({
  visible,
  initialName,
  onSave,
  onClose,
}: RenameRouteModalProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(initialName);

  useEffect(() => {
    if (visible) {
      setDraft(initialName);
    }
  }, [visible, initialName]);

  const handleSave = () => {
    const trimmed = draft.trim().slice(0, 60);
    if (!trimmed) return;
    onSave(trimmed);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.card}>
          <Text style={styles.title}>{t.renameRoute}</Text>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            maxLength={60}
            placeholder={t.routeNamePlaceholder}
            placeholderTextColor={COLORS.textMuted}
            autoFocus
            selectTextOnFocus
            returnKeyType="done"
            onSubmitEditing={handleSave}
            disableFullscreenUI={true}
            keyboardAppearance="dark"
            importantForAutofill="no"
            accessibilityLabel={t.renameRoute}
          />
          <View style={styles.actions}>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={onClose}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel={t.cancel}
            >
              <Text style={styles.cancelText}>{t.cancel}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.saveBtn, !draft.trim() && styles.saveBtnDisabled]}
              onPress={handleSave}
              disabled={!draft.trim()}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={t.saveName}
            >
              <Text style={styles.saveText}>{t.saveName}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: COLORS.bgSecondary,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    padding: SPACING.lg,
  },
  title: {
    color: COLORS.textPrimary,
    fontSize: 17,
    ...FONTS.bold,
    marginBottom: SPACING.md,
  },
  input: {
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
  actions: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  cancelBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bgSegmentTrack,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    color: COLORS.textPrimary,
    fontSize: 14,
    ...FONTS.semibold,
  },
  saveBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnDisabled: {
    opacity: 0.5,
  },
  saveText: {
    color: '#FFFFFF',
    fontSize: 14,
    ...FONTS.semibold,
  },
});
