import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme, spacing, MIN_TAP_TARGET } from '../../theme';
import {
  MAX_OPTION_LENGTH,
  normalizeNewOption,
  sameOption,
  selectOption,
  toggleOption,
} from '../../lib/chips';

interface ChipSelectProps {
  /** Every chip to show, already merged (see lib/chips mergeOptions). */
  options: readonly string[];
  selected: readonly string[];
  /** Multi-select (tags) or single-select where tapping the chosen chip clears it (category). */
  multi: boolean;
  onChange: (next: string[]) => void;
  /** A valid, new label typed into the '+' chip. The parent should select it. */
  onAddNew: (value: string) => void;
  /** Noun phrase for the '+' chip, e.g. "Add category". Also labels the input. */
  addLabel: string;
  /** Prefix for accessibility labels, e.g. "Category". */
  groupLabel?: string;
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
  onAddNew,
  addLabel,
  groupLabel,
}: ChipSelectProps) {
  const { accent, colors } = useAppTheme();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const closeInput = () => {
    setAdding(false);
    setDraft('');
    setError(null);
  };

  const submit = () => {
    const result = normalizeNewOption(draft, options);
    if (result.ok) {
      onAddNew(result.value);
      closeInput();
    } else if (result.reason === 'duplicate') {
      // Already a chip: just make sure it is selected.
      onChange(selectOption(selected, result.value, multi));
      closeInput();
    } else {
      setError(ERRORS[result.reason]);
    }
  };

  return (
    <View>
      <View style={styles.wrap} accessibilityRole={multi ? undefined : 'radiogroup'}>
        {options.map((option) => {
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
              accessibilityRole="button"
              accessibilityLabel={groupLabel ? `${groupLabel} ${option}` : option}
              accessibilityState={{ selected: isSelected }}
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
        {!adding && (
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
              { backgroundColor: colors.surface, borderColor: error ? colors.danger : colors.borderInput },
            ]}
            value={draft}
            onChangeText={(text) => {
              setDraft(text);
              if (error) setError(null);
            }}
            onSubmitEditing={submit}
            placeholder={addLabel}
            placeholderTextColor={colors.textTertiary}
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
        <Text style={[styles.error, { color: colors.danger }]} accessibilityRole="alert">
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
