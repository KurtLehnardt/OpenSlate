import React, { useEffect, useMemo, useState, type ReactNode, type Ref } from 'react';
import { AccessibilityInfo, Alert, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text, TextInput } from '../ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme';
import { dishTitleProblem, MAX_DISHES, TOO_MANY_DISHES_MESSAGE } from '../../lib/meal-dishes';
import {
  dishActionLabels,
  dishWarningSentence,
  mealSheetTitle,
  movedDishIds,
  removeDishPrompt,
  removeMealPrompt,
  type DishView,
} from '../../lib/meal-sheet';
import { FOR_FOLLOWS_EVENT_NOTE, forChipHint, forChipLabel, mealMembersOf, nextMealMembers } from '../../lib/meal-members';
import type { AssignableMember } from '../../lib/member-assign';

export interface MealSheetProps {
  /** The household's name for the category (lib/meal-plan/categories.ts). */
  categoryName: string;
  /** The category colour, for the header dot only (graphics, never text). */
  categoryColor: string;
  /** The category tint, behind the header text (only textPrimary is drawn on it). */
  categoryTint: string;
  /** "Tuesday 23 December" (lib/dates.ts dayKeyLabel). */
  dayLabel: string;
  /** The meal's dishes in order (lib/meal-sheet.ts dishViews). */
  dishes: readonly DishView[];
  /** A change is being saved: every control waits. */
  busy?: boolean;
  /** The last save's error, shown and announced. */
  error?: string | null;
  onClose: () => void;
  onOpenRecipe: (recipeId: string) => void;
  /** Opens the picker in add mode (it appends a dish). */
  onAddDish: () => void;
  /** Resolves whether the new name was saved. */
  onRename: (dishId: string, title: string) => Promise<boolean>;
  /** The whole new order, for meals.reorderDishes. */
  onReorder: (orderedIds: string[]) => void;
  /** confirmedLast: it was the last dish and the family confirmed removing the meal. */
  onRemoveDish: (dishId: string, confirmedLast: boolean) => void;
  /** Called after the confirmation. */
  onRemoveMeal: () => void;
  /** The household's active members, for the "For" chips. None: the section is not shown. */
  members?: readonly AssignableMember[];
  /** The meal's member_ids as stored (empty, or no active member: the whole family). */
  memberIds?: readonly string[];
  /** Saves who the meal is for (meals.setMembers); [] is the whole family. Without it there are no "For" chips. */
  onSetMembers?: (memberIds: string[]) => void;
  /** The meal has a linked calendar event, whose members follow the chips: a note under them says so. */
  hasCalendarEvent?: boolean;
  /** The heading; default "Dinner · Tuesday 23 December". */
  title?: string;
  /** The header's leading button (default "Done"), which calls onClose. */
  closeLabel?: string;
  /** A header button after the title (a draft's Save). */
  onSave?: () => void;
  saveLabel?: string;
  /** False: the slot has no meal of its own (only repeats fall on it). The sheet offers "Plan a meal" instead of dishes. */
  planned?: boolean;
  /** With planned false: opens the picker to plan the slot's own meal. */
  onPlanMeal?: () => void;
  /** The only dish cannot be removed (a repeat's draft: Stop repeating removes it); its Remove button is disabled. */
  keepLastDish?: boolean;
  /** The removal button's words (default "Remove meal"). */
  removeMealLabel?: string;
  /** False: the removal button calls onRemoveMeal at once, for a caller that asks its own question. */
  confirmRemoval?: boolean;
  /** The meal's repeat (P6), before the removal button. */
  mealRepeat?: ReactNode;
  /** More sections after the meal: the repeats that fall on the day (P6). */
  children?: ReactNode;
  /** "Save leftovers" of a meal of today or yesterday. Without it there is no button. */
  onSaveLeftovers?: () => void;
  /** The Save and removal buttons, for an action sheet to point at on a regular-width screen. */
  saveRef?: Ref<ButtonHandle>;
  removeRef?: Ref<ButtonHandle>;
}

type ButtonHandle = React.ComponentRef<typeof TouchableOpacity>;

/** Read on the only dish's Remove button in a repeat's draft. */
export const KEEP_LAST_DISH_HINT = 'A repeating meal keeps at least one dish. Use Stop repeating to remove it.';

/**
 * The meal sheet (docs/specs/meal-planner-depth.md 10.2): a planned meal's
 * dishes, each with Rename, Move up, Move down and Remove buttons (buttons,
 * not drag and drop, so VoiceOver can reorder), the diet warning of its
 * recipe, and the recipe it opens; then "Add dish", the "For" chips (P5:
 * "Everyone" and one chip per active member, several at once) and "Remove
 * meal". Drawn
 * inside the Meals tab's page sheet, which also holds the picker, so adding a
 * dish never stacks a second modal.
 */
export function MealSheet({
  categoryName,
  categoryColor,
  categoryTint,
  dayLabel,
  dishes,
  busy = false,
  error = null,
  onClose,
  onOpenRecipe,
  onAddDish,
  onRename,
  onReorder,
  onRemoveDish,
  onRemoveMeal,
  members = [],
  memberIds = [],
  onSetMembers,
  hasCalendarEvent = false,
  title,
  closeLabel = 'Done',
  onSave,
  saveLabel = 'Save',
  planned = true,
  onPlanMeal,
  keepLastDish = false,
  removeMealLabel = 'Remove meal',
  confirmRemoval = true,
  mealRepeat,
  children,
  onSaveLeftovers,
  saveRef,
  removeRef,
}: MealSheetProps) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeMealSheetStyles(colors), [colors]);
  const [editing, setEditing] = useState<{ id: string; text: string; problem: string | null } | null>(null);
  const ids = dishes.map((d) => d.id);

  // accessibilityLiveRegion only speaks on Android, so VoiceOver is told each new message; Android is not told
  // again, or TalkBack would read it twice.
  const renameProblem = editing?.problem ?? null;
  useEffect(() => {
    if (error && Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(error);
  }, [error]);
  useEffect(() => {
    if (renameProblem && Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(renameProblem);
  }, [renameProblem]);
  const forWhom = mealMembersOf(memberIds, members).map((m) => m.id);
  const tapFor = (memberId: string | null) => {
    const next = nextMealMembers(memberIds, memberId, members);
    if (next && onSetMembers) onSetMembers(next);
  };
  const full = dishes.length >= MAX_DISHES;
  const keepOnly = keepLastDish && dishes.length === 1;

  const saveRename = async () => {
    if (!editing) return;
    const problem = dishTitleProblem(editing.text);
    if (problem) {
      setEditing({ ...editing, problem });
      return;
    }
    if (await onRename(editing.id, editing.text)) setEditing(null);
  };

  const removeDish = (dish: DishView) => {
    const prompt = removeDishPrompt(dishes.length, dish.title, categoryName, dayLabel);
    if (!prompt) {
      onRemoveDish(dish.id, false);
      return;
    }
    Alert.alert(prompt.title, prompt.message, [
      { text: 'Cancel', style: 'cancel' },
      { text: prompt.confirm, style: 'destructive', onPress: () => onRemoveDish(dish.id, true) },
    ]);
  };

  const removeMeal = () => {
    if (!confirmRemoval) {
      onRemoveMeal();
      return;
    }
    const prompt = removeMealPrompt(dishes.length, categoryName, dayLabel);
    Alert.alert(prompt.title, prompt.message, [
      { text: 'Cancel', style: 'cancel' },
      { text: prompt.confirm, style: 'destructive', onPress: onRemoveMeal },
    ]);
  };

  const move = (dishId: string, delta: -1 | 1) => {
    const next = movedDishIds(ids, dishId, delta);
    if (next) onReorder(next);
  };

  const leftovers = onSaveLeftovers ? (
    <TouchableOpacity
      style={[styles.wideButton, styles.addButton, busy && styles.wideButtonDisabled]}
      onPress={onSaveLeftovers}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel="Save leftovers"
      accessibilityState={{ disabled: busy }}
    >
      <Text style={styles.wideButtonText}>Save leftovers</Text>
    </TouchableOpacity>
  ) : null;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.headerButton} onPress={onClose} accessibilityRole="button" accessibilityLabel={closeLabel}>
          <Text style={styles.headerButtonText}>{closeLabel}</Text>
        </TouchableOpacity>
        <View style={[styles.titleBox, { backgroundColor: categoryTint }]}>
          <View style={[styles.titleDot, { backgroundColor: categoryColor }]} />
          <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
            {title ?? mealSheetTitle(categoryName, dayLabel)}
          </Text>
        </View>
        {onSave ? (
          <TouchableOpacity
            ref={saveRef}
            style={[styles.headerButton, busy && styles.wideButtonDisabled]}
            onPress={onSave}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={saveLabel}
            accessibilityState={{ disabled: busy }}
          >
            <Text style={[styles.headerButtonText, styles.saveText]}>{saveLabel}</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.headerButton} />
        )}
      </View>

      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}

      <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        {planned ? null : (
          <TouchableOpacity
            style={[styles.wideButton, styles.addButton, busy && styles.wideButtonDisabled]}
            onPress={onPlanMeal}
            disabled={busy || !onPlanMeal}
            accessibilityRole="button"
            accessibilityLabel={`Plan a meal for ${categoryName} on ${dayLabel}`}
            accessibilityState={{ disabled: busy || !onPlanMeal }}
          >
            <Ionicons name="add" size={18} color={colors.textPrimary} />
            <Text style={styles.wideButtonText}>Plan a meal</Text>
          </TouchableOpacity>
        )}
        {planned ? (
          <>
        {dishes.map((dish, i) => {
          const labels = dishActionLabels(dish.title);
          const isEditing = editing?.id === dish.id;
          return (
            <View key={dish.id} style={styles.row} testID={`dish-${dish.id}`}>
              {isEditing ? (
                <View style={styles.renameBox}>
                  <TextInput
                    style={styles.renameInput}
                    value={editing.text}
                    onChangeText={(text) => setEditing({ id: dish.id, text, problem: null })}
                    onSubmitEditing={() => void saveRename()}
                    accessibilityLabel={`New name for ${dish.title}`}
                    placeholder={dish.title}
                    placeholderTextColor={colors.placeholder}
                    autoFocus
                    editable={!busy}
                  />
                  {editing.problem ? (
                    <Text style={styles.error} accessibilityLiveRegion="polite">
                      {editing.problem}
                    </Text>
                  ) : null}
                  <View style={styles.actions}>
                    <TouchableOpacity
                      style={styles.action}
                      onPress={() => setEditing(null)}
                      accessibilityRole="button"
                      accessibilityLabel={`Cancel renaming ${dish.title}`}
                    >
                      <Text style={styles.actionText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.action}
                      onPress={() => void saveRename()}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={`Save the new name for ${dish.title}`}
                      accessibilityState={{ disabled: busy }}
                    >
                      <Text style={styles.actionText}>Save</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <>
                  {dish.recipeId ? (
                    <TouchableOpacity
                      style={styles.dishTitleButton}
                      onPress={() => onOpenRecipe(dish.recipeId!)}
                      accessibilityRole="link"
                      accessibilityLabel={labels.open}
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
                  <View style={styles.actions}>
                    <TouchableOpacity
                      style={styles.action}
                      onPress={() => setEditing({ id: dish.id, text: dish.title, problem: null })}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={labels.rename}
                      accessibilityState={{ disabled: busy }}
                    >
                      <Ionicons name="pencil" size={18} color={colors.textSecondary} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.action}
                      onPress={() => move(dish.id, -1)}
                      disabled={busy || i === 0}
                      accessibilityRole="button"
                      accessibilityLabel={labels.up}
                      accessibilityState={{ disabled: busy || i === 0 }}
                    >
                      <Ionicons name="arrow-up" size={18} color={i === 0 ? colors.textTertiary : colors.textSecondary} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.action}
                      onPress={() => move(dish.id, 1)}
                      disabled={busy || i === dishes.length - 1}
                      accessibilityRole="button"
                      accessibilityLabel={labels.down}
                      accessibilityState={{ disabled: busy || i === dishes.length - 1 }}
                    >
                      <Ionicons
                        name="arrow-down"
                        size={18}
                        color={i === dishes.length - 1 ? colors.textTertiary : colors.textSecondary}
                      />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.action}
                      onPress={() => removeDish(dish)}
                      disabled={busy || keepOnly}
                      accessibilityRole="button"
                      accessibilityLabel={labels.remove}
                      accessibilityHint={keepOnly ? KEEP_LAST_DISH_HINT : undefined}
                      accessibilityState={{ disabled: busy || keepOnly }}
                    >
                      <Ionicons name="trash-outline" size={18} color={keepOnly ? colors.textTertiary : colors.dangerText} />
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </View>
          );
        })}

        <TouchableOpacity
          style={[styles.wideButton, styles.addButton, (busy || full) && styles.wideButtonDisabled]}
          onPress={onAddDish}
          disabled={busy || full}
          accessibilityRole="button"
          accessibilityLabel="Add dish"
          accessibilityHint={full ? TOO_MANY_DISHES_MESSAGE : undefined}
          accessibilityState={{ disabled: busy || full }}
        >
          <Ionicons name="add" size={18} color={colors.textPrimary} />
          <Text style={styles.wideButtonText}>Add dish</Text>
        </TouchableOpacity>
        {full ? <Text style={styles.hint}>{TOO_MANY_DISHES_MESSAGE}</Text> : null}
        {leftovers}

        {onSetMembers && members.length > 0 ? (
          <View style={styles.forSection} testID="meal-for">
            <Text style={styles.sectionTitle} accessibilityRole="header">
              For
            </Text>
            <View style={styles.chips}>
              {[{ id: null, name: null, color: null }, ...members].map((m) => {
                const on = m.id === null ? forWhom.length === 0 : forWhom.includes(m.id);
                return (
                  <TouchableOpacity
                    key={m.id ?? 'everyone'}
                    style={[styles.chip, on && styles.chipOn]}
                    onPress={() => tapFor(m.id)}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={forChipLabel(m.name)}
                    accessibilityHint={forChipHint(m.name, on, forWhom.length > 0)}
                    accessibilityState={{ selected: on, disabled: busy }}
                  >
                    {on ? <Ionicons name="checkmark" size={16} color={colors.textPrimary} /> : null}
                    {m.color ? <View style={[styles.chipDot, { backgroundColor: m.color }]} /> : null}
                    <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1}>
                      {m.name ?? 'Everyone'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {hasCalendarEvent ? <Text style={styles.hint}>{FOR_FOLLOWS_EVENT_NOTE}</Text> : null}
          </View>
        ) : null}

        {mealRepeat}

        <TouchableOpacity
          ref={removeRef}
          style={[styles.wideButton, styles.removeButton, busy && styles.wideButtonDisabled]}
          onPress={removeMeal}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={removeMealLabel}
          accessibilityState={{ disabled: busy }}
        >
          <Text style={[styles.wideButtonText, { color: colors.dangerText }]}>{removeMealLabel}</Text>
        </TouchableOpacity>
          </>
        ) : null}
        {/* A day with only repeating meals has no dishes of its own above. */}
        {planned ? null : leftovers}
        {children}
      </ScrollView>
    </View>
  );
}

/** Exported so the render test can check every control is at least MIN_TAP_TARGET points. */
export const makeMealSheetStyles = (colors: Palette) =>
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
    titleBox: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    titleDot: { width: 10, height: 10, borderRadius: 5 },
    title: { flexShrink: 1, fontSize: 17, fontWeight: '600', color: colors.textPrimary },
    list: { padding: 16, gap: 12 },
    row: {
      backgroundColor: colors.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 12,
      gap: 8,
    },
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
    actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
    action: {
      minWidth: MIN_TAP_TARGET,
      minHeight: MIN_TAP_TARGET,
      paddingHorizontal: 8,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surfaceSecondary,
    },
    actionText: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
    renameBox: { gap: 8 },
    renameInput: {
      minHeight: MIN_TAP_TARGET,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.background,
      paddingHorizontal: 12,
      fontSize: 16,
      color: colors.textPrimary,
    },
    wideButton: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      minHeight: MIN_TAP_TARGET,
      minWidth: MIN_TAP_TARGET,
      borderRadius: 12,
      paddingVertical: 12,
    },
    addButton: { backgroundColor: colors.surfaceSecondary, borderWidth: 1, borderColor: colors.border },
    removeButton: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    wideButtonDisabled: { opacity: 0.5 },
    wideButtonText: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    hint: { fontSize: 13, color: colors.textSecondary, textAlign: 'center' },
    forSection: { gap: 8 },
    sectionTitle: { fontSize: 15, fontWeight: '600', color: colors.textSecondary },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      minHeight: MIN_TAP_TARGET,
      minWidth: MIN_TAP_TARGET,
      maxWidth: '100%',
      paddingHorizontal: 14,
      borderRadius: 22,
      borderWidth: 1.5,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    chipOn: { borderColor: colors.primary, backgroundColor: colors.surfaceSecondary },
    chipDot: { width: 12, height: 12, borderRadius: 6 },
    chipText: { flexShrink: 1, fontSize: 15, color: colors.textPrimary },
    chipTextOn: { fontWeight: '700' },
    error: { fontSize: 14, color: colors.dangerText, paddingHorizontal: 16, paddingTop: 8 },
  });
