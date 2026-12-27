import React, { useState } from 'react';
import { View, TouchableOpacity, StyleSheet, AccessibilityInfo } from 'react-native';
import { Text, TextInput } from './Text';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme, spacing, MIN_TAP_TARGET } from '../../theme';
import {
  MAX_OPTION_LENGTH,
  commitNewOptions,
  mergeOptions,
  sameOption,
  toggleOption,
} from '../../lib/chips';

interface ChipSelectProps {
  /** Every chip to show, already merged (see lib/chips mergeOptions). */
  options: readonly string[];
  selected: readonly string[];
  /** Multi-select (tags) or single-select where tapping the chosen chip clears it (category). */
  multi: boolean;
  onChange: (next: string[]) => void;
  /**
   * Text currently in the '+' input ('' when closed or after Add/Cancel). A
   * form keeps the latest value so Save can commit a pending draft with
   * commitNewOptions instead of losing it.
   */
  onDraftChange?: (draft: string) => void;
  /** Noun phrase for the '+' chip, e.g. "Add category". Also labels the input. */
  addLabel: string;
  /** Prefix for accessibility labels, e.g. "Category". */
  groupLabel?: string;
  /** Show the trailing '+' chip (default true). Off for filter rows that only pick existing chips. */
  allowAdd?: boolean;
  /** Read-only: chips cannot be pressed and VoiceOver announces them as dimmed (unavailable). */
  disabled?: boolean;
}

const ERRORS = {
  empty: 'Type a name first.',
  'too-long': `Keep it to ${MAX_OPTION_LENGTH} characters or fewer.`,
} as const;

/**
 * Wrapping row of tappable chips with a trailing '+' chip that opens a small
 * inline input for a new option. Shared by the task category and recipe tags.
 */
export function ChipSelect({
  options,
  selected,
  multi,
  onChange,
  onDraftChange,
  addLabel,
  groupLabel,
  allowAdd = true,
  disabled = false,
}: ChipSelectProps) {
  const { accent, colors, isDark } = useAppTheme();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Labels added since this form opened. The parent only knows the current
  // selection, so without this a new chip vanishes when another one is picked.
  const [added, setAdded] = useState<string[]>([]);

  const shown = mergeOptions(options, [], added);

  const changeDraft = (text: string) => {
    setDraft(text);
    if (error) setError(null);
    onDraftChange?.(text);
  };

  const closeInput = () => {
    setAdding(false);
    setDraft('');
    setError(null);
    onDraftChange?.('');
  };

  const submit = () => {
    const result = commitNewOptions(draft, shown, selected, multi);
    if (result.error) {
      // Return keeps focus (submitBehavior), so say what is wrong out loud too.
      const message = ERRORS[result.error];
      setError(message);
      AccessibilityInfo.announceForAccessibility(message);
      return;
    }
    if (result.added.length > 0) setAdded((prev) => [...prev, ...result.added]);
    onChange(result.selected);
    closeInput();
  };

  return (
    <View>
      <View style={styles.wrap}>
        {shown.map((option) => {
          const isSelected = selected.some((s) => sameOption(s, option));
          return (
            <TouchableOpacity
              key={option.toLowerCase()}
              style={[
                styles.chip,
                { backgroundColor: colors.surface, borderColor: colors.border },
                isSelected && { backgroundColor: accent, borderColor: accent },
              ]}
              onPress={() => onChange(toggleOption(selected, option, multi))}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={groupLabel ? `${groupLabel} ${option}` : option}
              accessibilityState={{ selected: isSelected, disabled }}
            >
              <Text
                style={[
                  styles.chipText,
                  { color: colors.textPrimary },
                  isSelected && { color: colors.textOnAccent },
                ]}
              >
                {option}
              </Text>
            </TouchableOpacity>
          );
        })}
        {allowAdd && !adding && !disabled && (
          <TouchableOpacity
            style={[styles.chip, styles.addChip, { borderColor: accent }]}
            onPress={() => setAdding(true)}
            accessibilityRole="button"
            accessibilityLabel={addLabel}
          >
            <Ionicons name="add" size={22} color={accent} />
          </TouchableOpacity>
        )}
      </View>

      {adding && (
        <View style={styles.addRow}>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: colors.surface,
                borderColor: error ? colors.danger : colors.borderInput,
                color: colors.textPrimary,
              },
            ]}
            value={draft}
            onChangeText={changeDraft}
            onSubmitEditing={submit}
            submitBehavior="submit"
            placeholder={addLabel}
            placeholderTextColor={colors.placeholder}
            keyboardAppearance={isDark ? 'dark' : 'light'}
            accessibilityLabel={addLabel}
            maxLength={MAX_OPTION_LENGTH + 10}
            returnKeyType="done"
            autoFocus
            autoCorrect={false}
          />
          <TouchableOpacity
            style={[styles.actionButton, { backgroundColor: accent }]}
            onPress={submit}
            accessibilityRole="button"
            accessibilityLabel={`${addLabel}: confirm`}
          >
            <Text style={[styles.actionText, { color: colors.textOnAccent }]}>Add</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.actionButton}
            onPress={closeInput}
            accessibilityRole="button"
            accessibilityLabel={`${addLabel}: cancel`}
          >
            <Text style={[styles.actionText, { color: colors.textSecondary }]}>Cancel</Text>
          </TouchableOpacity>
        </View>
      )}
      {adding && error && (
        <Text style={[styles.error, { color: colors.dangerText }]} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  chip: {
    minHeight: MIN_TAP_TARGET,
    minWidth: MIN_TAP_TARGET,
    paddingHorizontal: 14,
    borderRadius: MIN_TAP_TARGET / 2,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  addChip: {
    borderStyle: 'dashed',
    paddingHorizontal: 10,
  },
  chipText: {
    fontSize: 14,
  },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  input: {
    flex: 1,
    minHeight: MIN_TAP_TARGET,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 16,
  },
  actionButton: {
    minHeight: MIN_TAP_TARGET,
    minWidth: MIN_TAP_TARGET,
    paddingHorizontal: 14,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  actionText: {
    fontSize: 15,
    fontWeight: '600',
  },
  error: {
    fontSize: 13,
    marginTop: spacing.xs,
  },
});
