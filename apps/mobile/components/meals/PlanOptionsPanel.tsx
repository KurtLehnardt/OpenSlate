import React, { useMemo, useRef } from 'react';
import { View, Text, TouchableOpacity, Switch, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { PlanSlot } from '@skylite/shared';
import { normalizeTag } from '@skylite/shared';
import { useHousehold } from '../../contexts/HouseholdContext';
import { categoriesOf, shownCategories } from '../../lib/meal-plan/categories';
import { useAppTheme, spacing, MIN_TAP_TARGET, type Palette } from '../../theme';
import { ChipSelect } from '../ui/ChipSelect';
import { addDaysToKey } from '../../lib/meal-week';
import { mergeOptions, sameOption } from '../../lib/chips';
import { ALLERGEN_CHOICES, ALLERGY_DISCLAIMER, DIET_CHOICES } from '../../lib/meal-plan/settings';
import { mergeExclusions, weekText, type ReviewOptions } from '../../lib/meal-plan/review';

interface Props {
  options: ReviewOptions;
  onChange: (patch: Partial<ReviewOptions>) => void;
  /** The week shown has days before today: offer to plan them too. */
  showPastOption?: boolean;
}

/** The default chips plus every selected value ever seen, so a chip does not vanish when it is turned off. */
function useStickyOptions(defaults: readonly string[], selected: readonly string[]): string[] {
  const seen = useRef<string[]>([]);
  seen.current = mergeOptions(defaults, seen.current, selected);
  return seen.current;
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
 * Week, slots and constraints. Everything but the week starts from the
 * household's meal planning settings (Settings > Meal planning) when the sheet
 * opens; a change here applies to this visit only and is not saved.
 */
export function PlanOptionsPanel({ options, onChange, showPastOption = false }: Props) {
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { household } = useHousehold();
  const shown = useMemo(() => shownCategories(categoriesOf(household?.settings)), [household?.settings]);
  const slotOptions = useMemo(() => shown.map((c) => c.name), [shown]);
  const slotNames = useMemo(() => new Map(shown.map((c) => [c.key, c.name])), [shown]);

  // The settings may hold a diet, ingredient or tag the default chips do not offer: it gets its own chip, which
  // stays when the user turns it off so it can be turned back on.
  const dietOptions = useStickyOptions(DIET_CHOICES, options.diet);
  // Household exclusions are locked here (an admin changes them in Settings); the chips below are this visit's extras.
  const locked = options.lockedExclusions;
  const isLocked = (name: string) => locked.some((l) => sameOption(l, name));
  const extras = options.excludeIngredients.filter((n) => !isLocked(n));
  const excludeOptions = useStickyOptions(
    ALLERGEN_CHOICES.filter((c) => !isLocked(c)),
    extras
  );
  const excludeTagOptions = useStickyOptions([], options.excludeTags);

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
        options={slotOptions}
        selected={options.slots.flatMap((s) => (slotNames.has(s) ? [slotNames.get(s)!] : []))}
        multi
        allowAdd={false}
        groupLabel="Plan"
        addLabel="Add meal"
        onChange={(labels) => {
          // Only the shown categories are offered, under the household's names; hidden ones are never planned.
          const slots = shown.filter((c) => labels.includes(c.name)).map((c) => c.key as PlanSlot);
          // At least one meal stays on.
          if (slots.length > 0) onChange({ slots });
        }}
      />

      <Text style={styles.heading}>Diet</Text>
      <ChipSelect
        options={dietOptions}
        selected={options.diet}
        multi
        allowAdd={false}
        groupLabel="Diet"
        addLabel="Add diet"
        onChange={(next) => onChange({ diet: next.map(normalizeTag).filter((n) => n !== '') })}
      />

      <Text style={styles.heading}>Leave out</Text>
      {locked.length > 0 ? (
        <View style={styles.lockedRow}>
          {locked.map((name) => (
            <View
              key={name.toLowerCase()}
              style={[styles.lockedChip, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
              accessible
              accessibilityRole="text"
              accessibilityLabel={`${name}, household exclusion, locked`}
              accessibilityHint="Change in More, Tasks & meals, Meal planning"
              accessibilityState={{ disabled: true }}
            >
              <Ionicons name="lock-closed" size={14} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no" />
              <Text style={styles.lockedText}>{name}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {locked.length > 0 ? <Text style={styles.hint}>Household exclusions. Change in More &gt; Tasks &amp; meals &gt; Meal planning.</Text> : null}
      <ChipSelect
        options={excludeOptions}
        selected={extras}
        multi
        groupLabel="Leave out"
        addLabel="Add ingredient to leave out"
        onChange={(next) => onChange({ excludeIngredients: mergeExclusions(locked, next) })}
      />
      <Text style={styles.hint}>{ALLERGY_DISCLAIMER}</Text>

      {excludeTagOptions.length > 0 ? (
        <>
          <Text style={styles.heading}>Skip tags</Text>
          <ChipSelect
            options={excludeTagOptions}
            selected={options.excludeTags}
            multi
            allowAdd={false}
            groupLabel="Skip tag"
            addLabel="Add tag to skip"
            onChange={(next) => onChange({ excludeTags: next.map(normalizeTag).filter((n) => n !== '') })}
          />
        </>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    panel: { gap: spacing.sm },
    weekRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    weekButton: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    weekLabel: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    lockedRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    lockedChip: {
      minHeight: MIN_TAP_TARGET,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingHorizontal: 14,
      borderRadius: MIN_TAP_TARGET / 2,
      borderWidth: 1,
    },
    lockedText: { fontSize: 14, color: colors.textSecondary },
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
