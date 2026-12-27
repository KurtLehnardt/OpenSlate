import React, { useMemo } from 'react';
import { View, TouchableOpacity, Switch, StyleSheet } from 'react-native';
import { Text } from './Text';
import { useAppTheme, spacing, MIN_TAP_TARGET, type Palette } from '../../theme';

/**
 * A labelled on/off row. The whole row is the 44pt target and reads as one switch (role, label, hint, checked
 * state); the native Switch inside is hidden from VoiceOver so it is not read twice. `accessibilityLabel` is for
 * a row whose visible label needs context ("Show Dinner on the meal planner" for "Show on the meal planner").
 */
export function ToggleRow({
  label,
  hint,
  value,
  onValueChange,
  disabled,
  accessibilityLabel,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <TouchableOpacity
      style={[styles.toggleRow, disabled && styles.disabled]}
      onPress={() => onValueChange(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value, disabled: !!disabled }}
    >
      <View style={styles.toggleText}>
        <Text style={styles.toggleLabel}>{label}</Text>
        {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ false: colors.border, true: accent }}
        thumbColor={value ? colors.textOnAccent : colors.textSecondary}
        accessible={false}
        importantForAccessibility="no"
        pointerEvents="none"
      />
    </TouchableOpacity>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    toggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: MIN_TAP_TARGET,
      gap: spacing.md,
    },
    toggleText: { flex: 1 },
    toggleLabel: { fontSize: 15, color: colors.textPrimary },
    hint: { fontSize: 12, color: colors.textSecondary },
    disabled: { opacity: 0.5 },
  });
