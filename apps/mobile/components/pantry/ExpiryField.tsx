import React from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native';
import { useAppTheme, spacing, MIN_TAP_TARGET } from '../../theme';
import { addDaysKey } from '../../lib/pantry-view';

interface ExpiryFieldProps {
  /** 'YYYY-MM-DD' as typed; '' is no expiry. */
  value: string;
  onChange: (next: string) => void;
  /** The household's today ('YYYY-MM-DD'), the base for the shortcut chips. */
  today: string;
  label?: string;
}

const SHORTCUTS: ReadonlyArray<{ label: string; days: number }> = [
  { label: '3 days', days: 3 },
  { label: '1 week', days: 7 },
  { label: '2 weeks', days: 14 },
  { label: '1 month', days: 30 },
];

/** Optional expiry: a date field plus shortcut chips (no native date picker is installed). */
export function ExpiryField({ value, onChange, today, label = 'Expires' }: ExpiryFieldProps) {
  const { accent, colors, isDark } = useAppTheme();
  return (
    <View>
      <Text style={[styles.label, { color: colors.textSecondary }]}>{label} (optional)</Text>
      <TextInput
        style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.borderInput, color: colors.textPrimary }]}
        value={value}
        onChangeText={onChange}
        placeholder="YYYY-MM-DD"
        placeholderTextColor={colors.textTertiary}
        keyboardAppearance={isDark ? 'dark' : 'light'}
        keyboardType="numbers-and-punctuation"
        maxLength={10}
        autoCorrect={false}
        accessibilityLabel="Expiry date, year month day"
      />
      <View style={styles.chips}>
        {SHORTCUTS.map((s) => {
          const target = addDaysKey(today, s.days);
          const selected = value === target;
          return (
            <TouchableOpacity
              key={s.label}
              style={[
                styles.chip,
                { backgroundColor: colors.surface, borderColor: colors.border },
                selected && { backgroundColor: accent, borderColor: accent },
              ]}
              onPress={() => onChange(target)}
              accessibilityRole="button"
              accessibilityLabel={`Expires in ${s.label}`}
              accessibilityState={{ selected }}
            >
              <Text style={[styles.chipText, { color: selected ? colors.textOnAccent : colors.textPrimary }]}>
                {s.label}
              </Text>
            </TouchableOpacity>
          );
        })}
        {value !== '' ? (
          <TouchableOpacity
            style={[styles.chip, { backgroundColor: colors.surface, borderColor: colors.border }]}
            onPress={() => onChange('')}
            accessibilityRole="button"
            accessibilityLabel="Clear expiry date"
          >
            <Text style={[styles.chipText, { color: colors.dangerText }]}>Clear</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 13, fontWeight: '600', marginBottom: spacing.xs },
  input: {
    minHeight: MIN_TAP_TARGET,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 16,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  chip: {
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: 14,
    borderRadius: MIN_TAP_TARGET / 2,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chipText: { fontSize: 14 },
});
