import React, { useMemo } from 'react';
import { Alert, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from '../ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme';
import { dishActionLabels, dishWarningSentence, type DishView } from '../../lib/meal-sheet';
import { repeatActionLabels, skipDayPrompt, stopOwnRepeatPrompt, stopRepeatPrompt } from '../../lib/meal-repeat';
import type { RemovalPrompt } from '../../lib/meal-sheet';

const confirm = (prompt: RemovalPrompt, onConfirm: () => void) =>
  Alert.alert(prompt.title, prompt.message, [
    { text: 'Cancel', style: 'cancel' },
    { text: prompt.confirm, style: 'destructive', onPress: onConfirm },
  ]);

export interface OccurrenceSectionProps {
  /** The series' first dish, which names it ("Taco night"). */
  title: string;
  /** "Repeats every week on Tue, until Tuesday 5 January" (lib/meal-repeat.ts repeatsText, with the effective end). */
  repeatText: string;
  dishes: readonly DishView[];
  /** "Tuesday 23 December". */
  dayLabel: string;
  /** The day is the repeat's first day: stopping removes all of it. */
  firstDay: boolean;
  busy?: boolean;
  onOpenRecipe: (recipeId: string) => void;
  /** Called after the confirmation. */
  onSkip: () => void;
  onEdit: () => void;
  /** Called after the confirmation. */
  onStop: () => void;
}

/**
 * One repeating meal that falls on the sheet's day (docs/specs/meal-planner-depth.md
 * 10.2): its repeat in words, its dishes (each opens its recipe, with its diet
 * warning), then Skip this day, Edit and Stop repeating. Skip and Stop ask first.
 */
export function OccurrenceSection({ title, repeatText, dishes, dayLabel, firstDay, busy = false, onOpenRecipe, onSkip, onEdit, onStop }: OccurrenceSectionProps) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeRepeatSectionStyles(colors), [colors]);
  const labels = repeatActionLabels(title, dayLabel);
  return (
    <View style={styles.section} testID="repeat-section">
      <View style={styles.headLine}>
        <Ionicons name="repeat" size={16} color={colors.textSecondary} />
        <Text style={styles.sectionTitle} accessibilityRole="header" numberOfLines={2}>
          {`${title}: ${repeatText}`}
        </Text>
      </View>
      {dishes.map((dish) => (
        <View key={dish.id} style={styles.dish}>
          {dish.recipeId ? (
            <TouchableOpacity
              style={styles.dishTitleButton}
              onPress={() => onOpenRecipe(dish.recipeId!)}
              accessibilityRole="link"
              accessibilityLabel={dishActionLabels(dish.title).open}
            >
              <Ionicons name="book-outline" size={16} color={colors.textSecondary} />
              <Text style={[styles.dishTitle, styles.dishTitleLinked]} numberOfLines={2}>
                {dish.title}
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.dishTitleButton}>
              <Text style={styles.dishTitle} numberOfLines={2}>
                {dish.title}
              </Text>
            </View>
          )}
          {dish.problem ? (
            <View style={styles.warning} accessible accessibilityLabel={dishWarningSentence(dish)}>
              <Ionicons name="warning" size={14} color={colors.textPrimary} />
              <Text style={styles.warningText}>{dish.problem}</Text>
            </View>
          ) : null}
        </View>
      ))}
      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.action}
          onPress={() => confirm(skipDayPrompt(title, dayLabel), onSkip)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={labels.skip}
          accessibilityState={{ disabled: busy }}
        >
          <Text style={styles.actionText}>Skip this day</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.action}
          onPress={onEdit}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={labels.edit}
          accessibilityState={{ disabled: busy }}
        >
          <Text style={styles.actionText}>Edit</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.action}
          onPress={() => confirm(stopRepeatPrompt(title, dayLabel, firstDay), onStop)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={labels.stop}
          accessibilityState={{ disabled: busy }}
        >
          <Text style={[styles.actionText, { color: colors.dangerText }]}>Stop repeating</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

export interface MealRepeatRowProps {
  /** The meal's first dish. */
  title: string;
  /** The meal's day, "Tuesday 23 December". */
  dayLabel: string;
  /** The meal's repeat in words, or null when it does not repeat (any more). */
  repeatText: string | null;
  /** The day Stop starts from when it is not the day after the meal (today, for an older meal), for its question. */
  stopFromLabel?: string | null;
  /** False: the repeat already ended before Stop would start (an old meal), so there is nothing to stop. */
  canStop?: boolean;
  busy?: boolean;
  onMake: () => void;
  onChange: () => void;
  /** Called after the confirmation. */
  onStop: () => void;
}

/**
 * The repeat of a planned meal in its sheet (5.3, 10.2): "Make this meal
 * repeat" when it does not repeat, otherwise "Repeats every …" with a button
 * that changes that repeat (the same series, never a second one) and Stop
 * repeating, which asks first and keeps the meal.
 */
export function MealRepeatRow({ title, dayLabel, repeatText, stopFromLabel = null, canStop = true, busy = false, onMake, onChange, onStop }: MealRepeatRowProps) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeRepeatSectionStyles(colors), [colors]);
  const labels = repeatActionLabels(title, dayLabel);
  if (repeatText === null) {
    return (
      <TouchableOpacity
        style={[styles.wide, busy && styles.disabled]}
        onPress={onMake}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={labels.make}
        accessibilityState={{ disabled: busy }}
      >
        <Ionicons name="repeat" size={18} color={colors.textPrimary} />
        <Text style={styles.wideText}>Make this meal repeat</Text>
      </TouchableOpacity>
    );
  }
  return (
    <View style={styles.section} testID="meal-repeat">
      <View style={styles.headLine}>
        <Ionicons name="repeat" size={16} color={colors.textSecondary} />
        <Text style={styles.sectionTitle} accessibilityRole="header" numberOfLines={2}>
          {repeatText}
        </Text>
      </View>
      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.action}
          onPress={onChange}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={labels.change}
          accessibilityState={{ disabled: busy }}
        >
          <Text style={styles.actionText}>Change repeat</Text>
        </TouchableOpacity>
        {canStop ? (
        <TouchableOpacity
          style={styles.action}
          onPress={() => confirm(stopOwnRepeatPrompt(title, dayLabel, stopFromLabel), onStop)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={labels.stopOwn}
          accessibilityState={{ disabled: busy }}
        >
          <Text style={[styles.actionText, { color: colors.dangerText }]}>Stop repeating</Text>
        </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

/** Exported so the render test can check every control is at least MIN_TAP_TARGET points. */
export const makeRepeatSectionStyles = (colors: Palette) =>
  StyleSheet.create({
    section: {
      backgroundColor: colors.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 12,
      gap: 8,
    },
    headLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    sectionTitle: { flexShrink: 1, fontSize: 15, fontWeight: '600', color: colors.textPrimary },
    dish: { gap: 4 },
    dishTitleButton: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: MIN_TAP_TARGET },
    dishTitle: { flexShrink: 1, fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    dishTitleLinked: { textDecorationLine: 'underline' },
    warning: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      alignSelf: 'flex-start',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor: colors.warningLight,
    },
    warningText: { flexShrink: 1, fontSize: 13, fontWeight: '600', color: colors.textPrimary },
    actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
    action: {
      minWidth: MIN_TAP_TARGET,
      minHeight: MIN_TAP_TARGET,
      paddingHorizontal: 12,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surfaceSecondary,
    },
    actionText: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
    wide: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      minHeight: MIN_TAP_TARGET,
      minWidth: MIN_TAP_TARGET,
      borderRadius: 12,
      paddingVertical: 12,
      backgroundColor: colors.surfaceSecondary,
      borderWidth: 1,
      borderColor: colors.border,
    },
    disabled: { opacity: 0.5 },
    wideText: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
  });
