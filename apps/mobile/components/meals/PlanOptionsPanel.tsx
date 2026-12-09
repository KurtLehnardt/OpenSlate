import React, { useMemo } from 'react';
import { View, Text, TouchableOpacity, Switch, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { PlanSlot } from '@skylite/shared';
import { PLAN_SLOTS } from '@skylite/shared';
import { useAppTheme, spacing, MIN_TAP_TARGET, type Palette } from '../../theme';
import { ChipSelect } from '../ui/ChipSelect';
import { addDaysToKey } from '../../lib/meal-week';
import { slotLabel, weekText, type ReviewOptions } from '../../lib/meal-plan/review';

const DIET_OPTIONS = ['Vegetarian', 'Vegan', 'Gluten-free', 'Dairy-free'];
const EXCLUDE_OPTIONS = ['Peanut', 'Tree nut', 'Shellfish', 'Egg', 'Soy', 'Fish', 'Sesame'];
const SLOT_OPTIONS = PLAN_SLOTS.map(slotLabel);

interface Props {
  options: ReviewOptions;
  onChange: (patch: Partial<ReviewOptions>) => void;
  /** The week shown has days before today: offer to plan them too. */
  showPastOption?: boolean;
}

/** A labelled on/off row. The whole row is the 44pt target. */
export function ToggleRow({
  label,
  hint,
  value,
  onValueChange,
  disabled,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <TouchableOpacity
      style={[styles.toggleRow, disabled && styles.disabled]}
      onPress={() => onValueChange(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={label}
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

/**
 * Week, slots and constraints. The diet and excluded-ingredient chips are local
 * toggles until the meal planning settings (#82) can supply them.
 */
export function PlanOptionsPanel({ options, onChange, showPastOption = false }: Props) {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  const week = (delta: number) => onChange({ startDate: addDaysToKey(options.startDate, delta * 7) });

  return (
    <View style={styles.panel}>
      <View style={styles.weekRow}>
        <TouchableOpacity style={styles.weekButton} onPress={() => week(-1)} accessibilityRole="button" accessibilityLabel="Plan the previous week">
          <Ionicons name="chevron-back" size={22} color={accent} />
        </TouchableOpacity>
        <Text style={styles.weekLabel} accessibilityRole="header">
          Week of {weekText(options.startDate)}
        </Text>
        <TouchableOpacity style={styles.weekButton} onPress={() => week(1)} accessibilityRole="button" accessibilityLabel="Plan the next week">
          <Ionicons name="chevron-forward" size={22} color={accent} />
        </TouchableOpacity>
      </View>

      {showPastOption ? (
        <ToggleRow
          label="Include days that have passed"
          hint="Off: only today and later get meals, events and groceries."
          value={options.includePast}
          onValueChange={(includePast) => onChange({ includePast })}
        />
      ) : null}

      <Text style={styles.heading}>Meals to plan</Text>
      <ChipSelect
        options={SLOT_OPTIONS}
        selected={options.slots.map(slotLabel)}
        multi
        allowAdd={false}
        groupLabel="Plan"
        addLabel="Add meal"
        onChange={(labels) => {
          const slots = PLAN_SLOTS.filter((s: PlanSlot) => labels.includes(slotLabel(s)));
          // At least one meal stays on.
          if (slots.length > 0) onChange({ slots });
        }}
      />

      <Text style={styles.heading}>Diet</Text>
      <ChipSelect
        options={DIET_OPTIONS}
        selected={options.diet.map((d) => DIET_OPTIONS.find((o) => o.toLowerCase() === d) ?? d)}
        multi
        allowAdd={false}
        groupLabel="Diet"
        addLabel="Add diet"
        onChange={(next) => onChange({ diet: next.map((n) => n.toLowerCase()) })}
      />

      <Text style={styles.heading}>Leave out</Text>
      <ChipSelect
        options={EXCLUDE_OPTIONS}
        selected={options.excludeIngredients}
        multi
        groupLabel="Leave out"
        addLabel="Add ingredient to leave out"
        onChange={(next) => onChange({ excludeIngredients: next })}
      />
      <Text style={styles.hint}>A time saver, not an allergy check. Hidden ingredients can slip through.</Text>
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    panel: { gap: spacing.sm },
    weekRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    weekButton: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    weekLabel: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    heading: { fontSize: 14, fontWeight: '600', color: colors.textSecondary, marginTop: spacing.sm },
    hint: { fontSize: 12, color: colors.textSecondary },
    toggleRow: {
      minHeight: MIN_TAP_TARGET,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.md,
    },
    toggleText: { flex: 1 },
    toggleLabel: { fontSize: 15, color: colors.textPrimary },
    disabled: { opacity: 0.5 },
  });
