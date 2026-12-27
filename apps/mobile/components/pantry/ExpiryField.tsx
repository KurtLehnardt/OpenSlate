import React, { useState } from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Text, TextInput } from '../ui/Text';
import { useAppTheme, spacing, MIN_TAP_TARGET } from '../../theme';
import { DateChipStrip } from '../ui/DateChipStrip';
import { dateChipKeys } from '../../lib/date-chips';
import { expiryHint, expiryProblem } from '../../lib/pantry-view';

interface ExpiryFieldProps {
  /** 'YYYY-MM-DD' as typed; '' is no expiry. */
  value: string;
  onChange: (next: string) => void;
  /** The household's today ('YYYY-MM-DD'): the strip starts here, and the typed date is checked against it. */
  today: string;
  label?: string;
}

const STRIP_DAYS = 60;

/**
 * Optional expiry: "No expiry", a strip of the next 60 days (from the
 * household's today), and "More..." for a typed date beyond the strip. The
 * typed field takes a date from a year back to five years ahead; a past date
 * is allowed with a hint, anything else gets an error. No native date picker
 * is installed, so there is no calendar.
 */
export function ExpiryField({ value, onChange, today, label = 'Expires' }: ExpiryFieldProps) {
  const { accent, colors, isDark } = useAppTheme();
  const [more, setMore] = useState(false);
  // A date past the strip (typed earlier, or stored on the item) can only be shown and edited by typing.
  const inStrip = value !== '' && dateChipKeys(today, 0, STRIP_DAYS).includes(value);
  const typed = more || (value !== '' && !inStrip);
  const problem = expiryProblem(value, today);
  const hint = expiryHint(value, today);

  const chip = (selected: boolean) => [
    styles.chip,
    { backgroundColor: colors.surface, borderColor: colors.border },
    selected && { backgroundColor: accent, borderColor: accent },
  ];
  const chipColor = (selected: boolean) => (selected ? colors.textOnAccent : colors.textPrimary);

  return (
    <View>
      <Text style={[styles.label, { color: colors.textSecondary }]}>{label} (optional)</Text>
      <View style={styles.chips}>
        <TouchableOpacity
          style={chip(value === '')}
          onPress={() => onChange('')}
          accessibilityRole="button"
          accessibilityLabel="No expiry"
          accessibilityState={{ selected: value === '' }}
        >
          <Text style={[styles.chipText, { color: chipColor(value === '') }]}>No expiry</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={chip(typed)}
          onPress={() => setMore((m) => !m)}
          accessibilityRole="button"
          accessibilityLabel="More: type a date"
          accessibilityState={{ expanded: typed }}
        >
          <Text style={[styles.chipText, { color: chipColor(typed) }]}>More...</Text>
        </TouchableOpacity>
      </View>
      <DateChipStrip anchor={today} count={STRIP_DAYS} value={value} onChange={onChange} />
      {typed ? (
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: colors.surface,
              borderColor: problem ? colors.danger : colors.borderInput,
              color: colors.textPrimary,
            },
          ]}
          value={value}
          onChangeText={onChange}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={colors.placeholder}
          keyboardAppearance={isDark ? 'dark' : 'light'}
          keyboardType="numbers-and-punctuation"
          maxLength={10}
          autoCorrect={false}
          accessibilityLabel="Expiry date, year month day"
        />
      ) : null}
      {typed && problem ? (
        <Text style={[styles.note, { color: colors.dangerText }]} accessibilityRole="alert">
          {problem}
        </Text>
      ) : null}
      {typed && hint ? <Text style={[styles.note, { color: colors.textSecondary }]}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 13, fontWeight: '600', marginBottom: spacing.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: 14,
    borderRadius: MIN_TAP_TARGET / 2,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chipText: { fontSize: 14 },
  input: {
    minHeight: MIN_TAP_TARGET,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 16,
    marginTop: spacing.sm,
  },
  note: { fontSize: 13, marginTop: spacing.xs },
});
