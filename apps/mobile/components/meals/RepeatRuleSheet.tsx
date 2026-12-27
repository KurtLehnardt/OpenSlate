import React, { useEffect, useMemo } from 'react';
import { AccessibilityInfo, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from '../ui/Text';
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme';
import type { CustomRepeat } from '../../lib/event-repeat';
import { MealRepeatEditor } from './MealRepeatEditor';

export interface RepeatRuleSheetProps {
  /** "Make Tacos repeat" or "Change how Tacos repeats". */
  title: string;
  value: CustomRepeat;
  /** The repeat's first day: its weekday is locked. */
  anchor: string;
  onChange: (next: CustomRepeat) => void;
  /** The earliest end that still shows a day (MealRepeatEditor). */
  minEnd?: string | null;
  onCancel: () => void;
  onSave: () => void;
  busy?: boolean;
  /** The last save's error, shown and announced. */
  error?: string | null;
}

/**
 * The repeat of a planned meal, edited on its own (docs/specs/meal-planner-depth.md
 * 5.3, 10.2): "Make this meal repeat", or "Change repeat" for a meal whose
 * repeat still has later days (that series is changed in place). Drawn in the
 * Meals tab's page sheet, like the meal sheet.
 */
export function RepeatRuleSheet({ title, value, anchor, onChange, minEnd = null, onCancel, onSave, busy = false, error = null }: RepeatRuleSheetProps) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeRepeatRuleSheetStyles(colors), [colors]);
  // accessibilityLiveRegion only speaks on Android, so VoiceOver is told; TalkBack is not told twice.
  useEffect(() => {
    if (error && Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(error);
  }, [error]);
  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.headerButton} onPress={onCancel} accessibilityRole="button" accessibilityLabel="Cancel">
          <Text style={styles.headerButtonText}>Cancel</Text>
        </TouchableOpacity>
        <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
          {title}
        </Text>
        <TouchableOpacity
          style={[styles.headerButton, busy && styles.disabled]}
          onPress={onSave}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Save"
          accessibilityState={{ disabled: busy }}
        >
          <Text style={[styles.headerButtonText, styles.saveText]}>Save</Text>
        </TouchableOpacity>
      </View>
      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <ScrollView contentContainerStyle={styles.body}>
        <MealRepeatEditor value={value} anchor={anchor} onChange={onChange} minEnd={minEnd} />
      </ScrollView>
    </View>
  );
}

/** Exported so the render test can check every control is at least MIN_TAP_TARGET points. */
export const makeRepeatRuleSheetStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 12,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    headerButton: { minWidth: 60, minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    headerButtonText: { fontSize: 16, fontWeight: '600', color: colors.textSecondary },
    saveText: { color: colors.textPrimary, textAlign: 'right' },
    disabled: { opacity: 0.5 },
    title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600', color: colors.textPrimary },
    body: { padding: 16, gap: 12 },
    error: { fontSize: 14, color: colors.dangerText, paddingHorizontal: 16, paddingTop: 8 },
  });
