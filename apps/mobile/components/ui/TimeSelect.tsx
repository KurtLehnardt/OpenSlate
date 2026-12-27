import React, { useMemo } from 'react';
import { View, TouchableOpacity, ScrollView, StyleSheet } from 'react-native';
import { Text } from './Text';
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme';
import { useTimeFormat } from '../../hooks/useTimeFormat';

interface Props {
  /** Visible name and accessibility prefix, e.g. "Dinner". */
  label: string;
  /** 'HH:mm'. */
  value: string;
  onChange: (next: string) => void;
  /** The list is open (the parent keeps one open at a time). */
  open: boolean;
  onToggle: () => void;
  disabled?: boolean;
  /** Offer only whole hours (the ':00' steps) instead of five-minute steps. */
  wholeHours?: boolean;
  /** Times that cannot be picked (shown dimmed, not pressable). */
  isOptionDisabled?: (value: string) => boolean;
  /** Spoken hint for a time that cannot be picked. */
  disabledOptionHint?: string;
}

const ROW_HEIGHT = MIN_TAP_TARGET;

/**
 * A time field: a button showing the time that opens a list of five-minute
 * steps (or whole hours with `wholeHours`), the same picker the event form
 * uses (lib/dates timeOptions5Min, no native module). The list opens scrolled
 * to the chosen time. `isOptionDisabled` dims times that cannot be picked.
 */
export function TimeSelect({ label, value, onChange, open, onToggle, disabled, wholeHours, isOptionDisabled, disabledOptionHint }: Props) {
  const { accent, colors } = useAppTheme();
  const { formatHHmm, timeOptions } = useTimeFormat();
  const intervals = useMemo(() => (wholeHours ? timeOptions().filter((i) => i.value.endsWith(':00')) : timeOptions()), [timeOptions, wholeHours]);
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const index = intervals.findIndex((i) => i.value === value);

  return (
    <View style={styles.field}>
      <View style={styles.row}>
        <Text style={styles.label}>{label}</Text>
        <TouchableOpacity
          style={[styles.button, disabled && styles.disabled]}
          onPress={onToggle}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={`${label} time: ${formatHHmm(value)}`}
          accessibilityHint="Opens a list of times"
          accessibilityState={{ expanded: open, disabled: !!disabled }}
        >
          <Text style={styles.buttonText}>{formatHHmm(value)}</Text>
        </TouchableOpacity>
      </View>
      {open && (
        <ScrollView
          style={styles.list}
          nestedScrollEnabled
          contentOffset={{ x: 0, y: Math.max(0, index - 1) * ROW_HEIGHT }}
        >
          {intervals.map((interval) => {
            const selected = interval.value === value;
            const blocked = isOptionDisabled?.(interval.value) ?? false;
            return (
              <TouchableOpacity
                key={interval.value}
                style={[styles.option, selected && { backgroundColor: colors.primaryLight }, blocked && styles.optionDisabled]}
                onPress={() => onChange(interval.value)}
                disabled={blocked}
                accessibilityHint={blocked ? disabledOptionHint : undefined}
                accessibilityRole="button"
                accessibilityLabel={`${label} at ${interval.label}`}
                accessibilityState={{ selected, disabled: blocked }}
              >
                <Text style={[styles.optionText, selected && { color: accent, fontWeight: '600' }]}>{interval.label}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    field: { marginBottom: 8 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: MIN_TAP_TARGET, gap: 12 },
    label: { flexShrink: 1, fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    button: {
      minHeight: MIN_TAP_TARGET,
      minWidth: 110,
      borderWidth: 1,
      borderColor: colors.borderInput,
      borderRadius: 8,
      paddingHorizontal: 12,
      backgroundColor: colors.background,
      justifyContent: 'center',
      alignItems: 'center',
    },
    buttonText: { fontSize: 15, color: colors.textPrimary },
    disabled: { opacity: 0.6 },
    optionDisabled: { opacity: 0.4 },
    list: { maxHeight: ROW_HEIGHT * 4, borderWidth: 1, borderColor: colors.border, borderRadius: 8 },
    option: {
      minHeight: ROW_HEIGHT,
      height: ROW_HEIGHT,
      paddingHorizontal: 12,
      justifyContent: 'center',
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.borderLight,
    },
    optionText: { fontSize: 15, color: colors.textSecondary },
  });
