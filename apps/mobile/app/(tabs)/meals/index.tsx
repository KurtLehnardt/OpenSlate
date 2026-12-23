import { usePresented } from '../../../hooks/usePresented';
import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  Modal,
  TextInput,
  FlatList,
  ActivityIndicator,
  Alert,
  AccessibilityInfo,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useHousehold } from '../../../contexts/HouseholdContext';
import { useAppTheme, withAlpha, type Palette } from '../../../theme';
import { ScreenContainer } from '../../../components/layout/ScreenContainer';
import { useBreakpoint } from '../../../hooks/useBreakpoint';
import { useLayoutWidth } from '../../../hooks/useLayoutWidth';
import { getColumns } from '../../../lib/layout';
import { useMealsQuery, type MealWithRecipe } from '../../../hooks/queries/useMealsQuery';
import { useRecipesQuery } from '../../../hooks/queries/useRecipesQuery';
import { useMealHasEventQuery } from '../../../hooks/queries/useMealHasEventQuery';
import { useEditMealDishes, usePlanMeal, useRemoveMeal, useSetMealMembers } from '../../../hooks/mutations/useMealMutations';
import { MealCell } from '../../../components/meals/MealCell';
import { MealSheet } from '../../../components/meals/MealSheet';
import MemberFilterBar from '../../../components/calendar/MemberFilterBar';
import { RecipeCard } from '../../../components/meals/RecipeCard';
import { PlanWeekSheet } from '../../../components/meals/PlanWeekSheet';
import { AddWeekToListSheet } from '../../../components/meals/AddWeekToListSheet';
import { PantryToast } from '../../../components/pantry/PantryToast';
import { useAddedToast } from '../../../hooks/useAddedToast';
import { dayKeyLabel, householdTodayKey } from '../../../lib/dates';
import { weekDateKeys, weekRangeLabel } from '../../../lib/meal-week';
import { customPlanInput, planAndClose, recipePlanInput } from '../../../lib/meal-picker';
import { dishViews, mealSheetTitle, type DishView } from '../../../lib/meal-sheet';
import { mealMatchesFilter, normaliseDishTitle } from '../../../lib/meal-dishes';
import { effectiveSelection, toggleActiveMember } from '../../../lib/calendar-filter';
import {
  MEAL_FILTER_ALL_HINT,
  MEAL_FILTER_LABEL,
  mealFilterChipHint,
  mealFilterSummary,
  mealMembersOf,
} from '../../../lib/meal-members';
import { dietWarningText, recipeDietProblem } from '../../../lib/meal-plan/diet-check';
import { categoriesOf, categoryColor, categoryName, categoryTint, shownCategories } from '../../../lib/meal-plan/categories';
import type { MealType, Recipe } from '@skylite/shared';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const slotId = (date: string, mealType: string) => `${date}|${mealType}`;

/**
 * What the page sheet over the grid shows for a slot: the meal sheet of a
 * planned meal, the picker that plans an empty slot, or the picker in add mode,
 * which appends a dish to the slot's meal (docs/specs/meal-planner-depth.md
 * 10.2). One Modal holds all three, so adding a dish never stacks two sheets.
 */
type Panel = { date: string; mealType: MealType; view: 'sheet' | 'plan' | 'add' };

const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

export default function MealsScreen() {
  const router = useRouter();
  const { household, members, currentMember, isLoading: householdLoading, timezone } = useHousehold();
  const { accent, colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { breakpoint: bp } = useBreakpoint();
  const roomy = bp !== 'compact';
  const [pickerWidth, onPickerLayout] = useLayoutWidth();
  const pickerCols = getColumns(pickerWidth, 240, 2);
  const [weekOffset, setWeekOffset] = useState(0);
  // Household calendar day; also re-keys the memo so the grid rolls over at
  // household midnight instead of showing a stale week.
  const todayKey = householdTodayKey(timezone);
  const { dates, label: weekLabel } = useMemo(() => {
    const keys = weekDateKeys(new Date(), timezone, weekOffset);
    return { dates: keys, label: weekRangeLabel(keys) };
  }, [timezone, weekOffset, todayKey]);

  const startDate = dates[0];
  const endDate = dates[6];
  const { data: meals, isLoading, refetch } = useMealsQuery(startDate, endDate);
  const { data: recipes } = useRecipesQuery();
  const planMeal = usePlanMeal();
  const editDishes = useEditMealDishes();
  const removeMeal = useRemoveMeal();
  const setMealMembers = useSetMealMembers();
  // Names, colours and hidden flags of the meal categories (Settings > Tasks & meals > Meal categories).
  const allCategories = useMemo(() => categoriesOf(household?.settings), [household?.settings]);
  const columns = useMemo(() => shownCategories(allCategories), [allCategories]);

  const [showPlanWeek, setShowPlanWeek] = useState(false);
  const [showWeekToList, setShowWeekToList] = useState(false);
  const { toast, dismiss: dismissToast, onAdded: handleWeekAdded } = useAddedToast();
  const [panel, setPanel] = useState<Panel | null>(null);
  const pickerVisible = usePresented(panel !== null);
  const [customTitle, setCustomTitle] = useState('');

  const mealsBySlot = useMemo(() => {
    const out = new Map<string, MealWithRecipe>();
    for (const m of meals ?? []) out.set(slotId(m.date, m.meal_type), m);
    return out;
  }, [meals]);
  const getMeal = useCallback((date: string, mealType: MealType) => mealsBySlot.get(slotId(date, mealType)), [mealsBySlot]);

  // Every recipe by id: a later dish's link is not a foreign key, so an id that names no recipe reads as no link (5.6).
  const recipesById = useMemo(() => new Map((recipes ?? []).map((r) => [r.id, r])), [recipes]);

  // Each slot's dishes with their links and diet problems, computed over every linked dish and kept per slot (10.1).
  // One array per slot, rebuilt when the week's meals, the recipes or the settings change (then every cell re-renders once).
  const slotDishes = useMemo(() => {
    const out = new Map<string, DishView[]>();
    for (const [key, meal] of mealsBySlot) out.set(key, dishViews(meal, recipesById, household?.settings));
    return out;
  }, [mealsBySlot, recipesById, household?.settings]);

  // Who each slot's meal is for: its active members, in its order (none: the whole family, no avatars).
  const slotMembers = useMemo(() => {
    const out = new Map<string, typeof members>();
    for (const [key, meal] of mealsBySlot) {
      const forWhom = mealMembersOf(meal.member_ids, members);
      if (forWhom.length > 0) out.set(key, forWhom);
    }
    return out;
  }, [mealsBySlot, members]);

  // The member filter (10.1), with the Calendar's selection logic (lib/calendar-filter.ts): no chip on shows every
  // meal; with chips on, a meal shows when it is for one of them or for the whole family. Kept for the session only.
  const [storedFilter, setStoredFilter] = useState<string[]>([]);
  const activeMemberIds = useMemo(() => members.map((m) => m.id), [members]);
  const filterSelection = useMemo(() => effectiveSelection(storedFilter, activeMemberIds), [storedFilter, activeMemberIds]);
  const hiddenSlots = useMemo(() => {
    const out = new Set<string>();
    if (filterSelection.length === 0) return out;
    for (const [key, meal] of mealsBySlot) {
      if (!mealMatchesFilter(meal.member_ids, filterSelection, activeMemberIds)) out.add(key);
    }
    return out;
  }, [mealsBySlot, filterSelection, activeMemberIds]);
  const announceFilter = useCallback(
    (next: readonly string[]) => {
      const names = members.filter((m) => next.includes(m.id)).map((m) => m.name);
      AccessibilityInfo.announceForAccessibility(mealFilterSummary(names));
    },
    [members]
  );
  const handleToggleFilter = useCallback(
    (memberId: string) => {
      const next = toggleActiveMember(storedFilter, memberId, activeMemberIds);
      setStoredFilter(next);
      announceFilter(next);
    },
    [storedFilter, activeMemberIds, announceFilter]
  );
  const handleClearFilter = useCallback(() => {
    setStoredFilter([]);
    announceFilter([]);
  }, [announceFilter]);

  // Stable: MealCell is memoised and the grid renders 28 of them.
  const handleAddMeal = useCallback((date: string, mealType: MealType) => {
    setCustomTitle('');
    setPanel({ date, mealType, view: 'plan' });
  }, []);
  const handleOpenMeal = useCallback((date: string, mealType: MealType) => {
    setPanel({ date, mealType, view: 'sheet' });
  }, []);

  const planningRef = useRef(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);

  const closePanel = useCallback(() => {
    setPanel(null);
    setCustomTitle('');
    setPickerError(null);
    setSheetError(null);
  }, []);

  /** Leave the picker: back to the meal sheet in add mode, closed otherwise. */
  const closePicker = useCallback(() => {
    setCustomTitle('');
    setPickerError(null);
    setPanel((p) => (p && p.view === 'add' ? { ...p, view: 'sheet' } : null));
  }, []);

  const panelMeal = panel ? getMeal(panel.date, panel.mealType) : undefined;
  const panelDishes = panel ? slotDishes.get(slotId(panel.date, panel.mealType)) ?? [] : [];
  const { data: panelHasEvent } = useMealHasEventQuery(panel?.view === 'sheet' ? panelMeal?.id : null);

  // The meal sheet of a meal that is gone (its last dish removed, or removed on another device) closes.
  useEffect(() => {
    // Also when the week's meals are not loaded (a failed query, or a new key at a week rollover): never a blank sheet.
    if (panel?.view === 'sheet' && !panelMeal) closePanel();
  }, [panel?.view, panelMeal, closePanel]);

  /** Plan the empty slot (plan mode), or append a dish to its meal (add mode), then leave the picker. */
  const savePicked = useCallback(
    async (dish: { title: string; recipeId?: string }) => {
      if (!panel) return;
      const save =
        panel.view === 'add'
          ? async () => {
              if (!panelMeal) throw new Error('This meal is no longer planned.');
              // A recipe's title is stored as a dish name the way Plan my week stores it, cut to the dish limit (5.6);
              // a typed name is checked, and a refusal is shown.
              const title = dish.recipeId ? normaliseDishTitle(dish.title, categoryName(allCategories, panel.mealType)) : dish.title;
              await editDishes.mutateAsync({ kind: 'add', mealId: panelMeal.id, title, recipeId: dish.recipeId ?? null });
            }
          : () => planMeal.mutateAsync({ date: panel.date, mealType: panel.mealType, title: dish.title, recipeId: dish.recipeId });
      let failure: unknown = null;
      const outcome = await planAndClose(
        planningRef,
        async () => {
          try {
            await save();
          } catch (err) {
            failure = err;
            throw err;
          }
        },
        closePicker
      );
      if (outcome === 'failed') {
        setPickerError(panel.view === 'add' ? errorText(failure, 'Could not add the dish. Please try again.') : 'Could not save the meal. Please try again.');
      }
    },
    [panel, panelMeal, editDishes, planMeal, closePicker, allCategories]
  );

  // One tap on a recipe plans the slot, or adds it as a dish in add mode, and leaves the picker.
  // A recipe that breaks the household's dietary restrictions asks first, naming the problem (in both modes).
  const handleSelectRecipe = useCallback(
    async (recipe: Recipe) => {
      if (!panel) return;
      const input = recipePlanInput({ date: panel.date, mealType: panel.mealType }, recipe);
      const save = () => savePicked({ title: input.title, recipeId: input.recipeId });
      const problem = recipeDietProblem(recipe, household?.settings);
      if (problem) {
        Alert.alert('Check this recipe', dietWarningText(recipe.title, problem), [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Add anyway', onPress: () => void save() },
        ]);
        return;
      }
      await save();
    },
    [panel, savePicked, household?.settings]
  );

  const handleCustomMeal = async () => {
    if (!panel) return;
    const input = customPlanInput({ date: panel.date, mealType: panel.mealType }, customTitle);
    if (!input) return;
    await savePicked({ title: input.title });
  };

  /** One dish change from the meal sheet; a refusal (a limit, a dish gone) is shown in the sheet. */
  const changeDishes = useCallback(
    async (change: Parameters<typeof editDishes.mutateAsync>[0]): Promise<boolean> => {
      setSheetError(null);
      try {
        await editDishes.mutateAsync(change);
        return true;
      } catch (err) {
        setSheetError(errorText(err, 'Could not save the change. Please try again.'));
        return false;
      }
    },
    [editDishes]
  );

  /** Who the meal is for, from the sheet's "For" chips; a refusal is shown in the sheet. */
  const changeMembers = useCallback(
    async (memberIds: string[]) => {
      if (!panelMeal) return;
      setSheetError(null);
      try {
        await setMealMembers.mutateAsync({ mealId: panelMeal.id, memberIds });
      } catch (err) {
        setSheetError(errorText(err, 'Could not save who the meal is for. Please try again.'));
      }
    },
    [panelMeal, setMealMembers]
  );

  const handleRemoveMeal = useCallback(async () => {
    if (!panelMeal) return;
    setSheetError(null);
    try {
      await removeMeal.mutateAsync(panelMeal.id);
      closePanel();
    } catch (err) {
      setSheetError(errorText(err, 'Could not remove the meal. Please try again.'));
    }
  }, [panelMeal, removeMeal, closePanel]);

  const handleOpenRecipe = useCallback(
    (recipeId: string) => {
      // The recipe screen opens under the page sheet, so the sheet closes first.
      closePanel();
      router.push(`/recipe/${recipeId}`);
    },
    [closePanel, router]
  );

  const panelCategory = panel ? allCategories.find((c) => c.key === panel.mealType) : undefined;
  const panelName = panel ? categoryName(allCategories, panel.mealType) : '';
  const panelDay = panel ? dayKeyLabel(panel.date) : '';
  const adding = panel?.view === 'add';

  if (householdLoading) {
    return (
      <View style={styles.noHouseholdContainer}>
        <ActivityIndicator size="large" color={accent} />
      </View>
    );
  }

  if (!household) {
    return (
      <View style={styles.noHouseholdContainer}>
        <Text style={styles.noHouseholdTitle}>No Household</Text>
        <Text style={styles.noHouseholdText}>
          You need to join or create a household before you can plan meals.
        </Text>
        <TouchableOpacity
          style={[styles.noHouseholdButton, { backgroundColor: accent }]}
          onPress={() => router.push('/settings/household' as any)}
          accessibilityRole="button"
          accessibilityLabel="Go to household settings"
        >
          <Text style={styles.noHouseholdButtonText}>Set Up Household</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <SafeAreaView style={{flex: 1}} edges={['top']}>
    <ScreenContainer variant="wide" style={roomy ? undefined : styles.noSidePadding}>
      {/* Week navigation */}
      <View style={styles.weekNav}>
        <TouchableOpacity
          style={styles.weekNavButton}
          onPress={() => setWeekOffset((o) => o - 1)}
          accessibilityRole="button"
          accessibilityLabel="Previous week"
        >
          <Ionicons name="chevron-back" size={22} color={accent} />
        </TouchableOpacity>
        <Text style={styles.weekLabel} accessibilityRole="header">
          {weekLabel}
        </Text>
        <TouchableOpacity
          style={styles.weekNavButton}
          onPress={() => setWeekOffset((o) => o + 1)}
          accessibilityRole="button"
          accessibilityLabel="Next week"
        >
          <Ionicons name="chevron-forward" size={22} color={accent} />
        </TouchableOpacity>
      </View>

      {/* Member filter: All plus each active member; several can be on (10.1, 10.6: scrolls sideways when narrow). */}
      <MemberFilterBar
        members={members}
        selected={filterSelection}
        currentMemberId={currentMember?.id}
        onToggle={handleToggleFilter}
        onClear={handleClearFilter}
        label={MEAL_FILTER_LABEL}
        allHint={MEAL_FILTER_ALL_HINT}
        memberHint={mealFilterChipHint}
      />

      {/* Meal grid */}
      <ScrollView
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} />}
        style={styles.grid}
      >
        {/* Column headers */}
        <View style={styles.headerRow}>
          <View style={[styles.dayLabel, roomy && styles.dayLabelRoomy]} />
          {columns.map((c) => (
            <View key={c.key} style={styles.mealTypeHeader} accessible accessibilityRole="header" accessibilityLabel={c.name}>
              <View style={styles.mealTypeLine}>
                <View style={[styles.mealTypeDot, { backgroundColor: categoryColor(colors, c) }]} />
                <Text style={styles.mealTypeText} numberOfLines={1}>{c.name}</Text>
              </View>
              <View style={[styles.mealTypeUnderline, { backgroundColor: categoryColor(colors, c) }]} />
            </View>
          ))}
        </View>

        {/* Day rows */}
        {dates.map((date, idx) => {
          const isToday = date === todayKey;
          return (
            <View key={date} style={styles.dayRow}>
              <View style={[styles.dayLabel, roomy && styles.dayLabelRoomy, isToday && [styles.dayLabelToday, { backgroundColor: accent }]]}>
                <Text style={[styles.dayName, isToday && styles.dayNameToday]}>{DAY_NAMES[idx]}</Text>
                <Text style={[styles.dayDate, isToday && styles.dayDateToday]}>{date.split('-')[2]}</Text>
              </View>
              {columns.map((c) => {
                const key = slotId(date, c.key);
                const filteredOut = hiddenSlots.has(key);
                return (
                  <MealCell
                    key={`${date}-${c.key}`}
                    dishes={filteredOut ? undefined : slotDishes.get(key)}
                    members={filteredOut ? undefined : slotMembers.get(key)}
                    filteredOut={filteredOut}
                    date={date}
                    dayLabel={dayKeyLabel(date)}
                    mealType={c.key}
                    categoryName={c.name}
                    stripeColor={categoryColor(colors, c)}
                    onAddMeal={handleAddMeal}
                    onOpenMeal={handleOpenMeal}
                  />
                );
              })}
            </View>
          );
        })}
      </ScrollView>

      {/* Plan my week: proposals, review, then one apply (no PIN: planning is not an admin action) */}
      <TouchableOpacity
        style={[styles.generateButton, styles.planButton, !roomy && styles.generateButtonCompact, { backgroundColor: accent }]}
        onPress={() => setShowPlanWeek(true)}
        accessibilityRole="button"
        accessibilityLabel="Plan my week"
      >
        <Text style={styles.generateButtonText}>Plan my week</Text>
      </TouchableOpacity>

      {/* Add the week's ingredients to a shopping list: preview first, nothing written until confirmed */}
      <TouchableOpacity
        style={[styles.generateButton, !roomy && styles.generateButtonCompact, { backgroundColor: colors.success }]}
        onPress={() => setShowWeekToList(true)}
        accessibilityRole="button"
        accessibilityLabel="Add week to shopping list"
      >
        <Text style={[styles.generateButtonText, { color: colors.textOnSuccess }]}>Add week to shopping list</Text>
      </TouchableOpacity>

      {/* All recipes manager: search, open, edit, delete, and + New recipe live there */}
      <TouchableOpacity
        style={[styles.generateButton, !roomy && styles.generateButtonCompact, { backgroundColor: colors.purple }]}
        onPress={() => router.push('/recipe')}
        accessibilityRole="button"
        accessibilityLabel="All recipes"
      >
        <Text style={styles.generateButtonText}>All recipes</Text>
      </TouchableOpacity>

      {/* Pantry: what is on hand, what expires soon (no PIN: not an admin action) */}
      <TouchableOpacity
        style={[styles.generateButton, !roomy && styles.generateButtonCompact, { backgroundColor: colors.success }]}
        onPress={() => router.push('/pantry')}
        accessibilityRole="button"
        accessibilityLabel="Pantry"
      >
        <Text style={[styles.generateButtonText, { color: colors.textOnSuccess }]}>Pantry</Text>
      </TouchableOpacity>

      {/* Mounted only while open, so nothing from a cancelled visit survives. */}
      {showPlanWeek ? <PlanWeekSheet visible onClose={() => setShowPlanWeek(false)} startDate={startDate} /> : null}

      {showWeekToList ? (
        <AddWeekToListSheet visible onClose={() => setShowWeekToList(false)} startDate={startDate} endDate={endDate} onAdded={handleWeekAdded} />
      ) : null}
      <PantryToast toast={toast} onDismiss={dismissToast} />

      {/* One page sheet: the meal sheet of a planned meal, or the picker (plan an empty slot, or add a dish) */}
      <Modal visible={pickerVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={panel?.view === 'add' ? closePicker : closePanel}>
        {panel?.view === 'sheet' ? (
          panelMeal ? (
          <MealSheet
            categoryName={panelName}
            categoryColor={panelCategory ? categoryColor(colors, panelCategory) : colors.border}
            categoryTint={panelCategory ? categoryTint(colors, panelCategory) : colors.surface}
            dayLabel={panelDay}
            dishes={panelDishes}
            busy={editDishes.isPending || removeMeal.isPending || setMealMembers.isPending}
            error={sheetError}
            onClose={closePanel}
            onOpenRecipe={handleOpenRecipe}
            onAddDish={() => {
              setSheetError(null);
              setCustomTitle('');
              setPanel({ ...panel, view: 'add' });
            }}
            onRename={(dishId, title) => changeDishes({ kind: 'rename', mealId: panelMeal.id, dishId, title })}
            onReorder={(orderedIds) => void changeDishes({ kind: 'reorder', mealId: panelMeal.id, orderedIds })}
            onRemoveDish={(dishId, confirmedLast) => void changeDishes({ kind: 'remove', mealId: panelMeal.id, dishId, confirmedLast })}
            onRemoveMeal={() => void handleRemoveMeal()}
            members={members}
            memberIds={panelMeal.member_ids}
            onSetMembers={(ids) => void changeMembers(ids)}
            hasCalendarEvent={panelHasEvent === true}
          />
          ) : (
            <View style={styles.pickerContainer} />
          )
        ) : (
        <View style={styles.pickerContainer} onLayout={onPickerLayout}>
          <View style={styles.pickerHeader}>
            <TouchableOpacity
              onPress={closePicker}
              style={styles.pickerCloseButton}
              accessibilityRole="button"
              accessibilityLabel={adding ? 'Back to the meal' : 'Close'}
            >
              <Text style={styles.pickerCloseText}>{adding ? 'Back' : 'Cancel'}</Text>
            </TouchableOpacity>
            <Text style={styles.pickerTitle} accessibilityRole="header" numberOfLines={1}>
              {adding ? `Add a dish: ${mealSheetTitle(panelName, panelDay)}` : mealSheetTitle(panelName, panelDay)}
            </Text>
            <View style={styles.pickerCloseButton} />
          </View>

          {/* Custom title input */}
          <View style={styles.customMealRow}>
            <TextInput
              style={styles.customMealInput}
              value={customTitle}
              onChangeText={setCustomTitle}
              placeholder={adding ? 'Or type a dish name...' : 'Or type a meal name...'}
              placeholderTextColor={colors.placeholder}
              accessibilityLabel={adding ? 'Custom dish name' : 'Custom meal name'}
              onSubmitEditing={handleCustomMeal}
            />
            <TouchableOpacity
              style={[styles.customMealButton, { backgroundColor: accent }, !customTitle.trim() && styles.customMealButtonDisabled]}
              onPress={handleCustomMeal}
              accessibilityRole="button"
              accessibilityLabel={adding ? 'Add custom dish' : 'Add custom meal'}
              disabled={!customTitle.trim()}
            >
              <Text style={styles.customMealButtonText}>Add</Text>
            </TouchableOpacity>
          </View>

          {pickerError ? (
            <Text style={styles.pickerError} accessibilityLiveRegion="polite">{pickerError}</Text>
          ) : null}
          <Text style={styles.pickerSectionTitle}>Or pick a recipe:</Text>
          <FlatList
            key={pickerCols}
            numColumns={pickerCols}
            data={recipes ?? []}
            renderItem={({ item }) => (
              <View style={pickerCols > 1 ? styles.pickerCell : undefined}>
                <RecipeCard recipe={item} onSelect={handleSelectRecipe} />
              </View>
            )}
            keyExtractor={(item) => item.id}
            ListEmptyComponent={
              <View style={styles.empty}>
                <Text style={styles.emptyText}>No recipes yet</Text>
              </View>
            }
          />
        </View>
        )}
      </Modal>
    </ScreenContainer>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  noSidePadding: {
    paddingHorizontal: 0,
  },
  weekNav: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  weekNavButton: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  weekLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  grid: {
    flex: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  mealTypeHeader: {
    flex: 1,
    marginHorizontal: 4,
    alignItems: 'center',
  },
  mealTypeLine: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%' },
  mealTypeDot: { width: 8, height: 8, borderRadius: 4 },
  mealTypeUnderline: { height: 3, borderRadius: 2, alignSelf: 'stretch', marginTop: 4 },
  mealTypeText: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  dayRow: {
    flexDirection: 'row',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  dayLabel: {
    width: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  dayLabelRoomy: {
    width: 64,
  },
  dayLabelToday: {
    borderRadius: 8,
  },
  dayName: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textTertiary,
  },
  dayNameToday: {
    color: colors.textOnAccent,
  },
  dayDate: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  dayDateToday: {
    color: colors.textOnAccent,
  },
  generateButtonCompact: {
    alignSelf: 'stretch',
    marginHorizontal: 16,
    width: 'auto',
    maxWidth: undefined,
  },
  generateButton: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 480,
    marginVertical: 12,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    minHeight: 48,
  },
  planButton: {
    marginBottom: 0,
  },
  generateButtonText: {
    color: colors.textOnAccent,
    fontSize: 16,
    fontWeight: '600',
  },
  pickerContainer: {
    flex: 1,
    backgroundColor: colors.background,
  },
  pickerCell: {
    flex: 1,
    maxWidth: '50%',
  },
  pickerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  pickerCloseButton: {
    width: 60,
    minHeight: 44,
    justifyContent: 'center',
  },
  pickerCloseText: {
    fontSize: 16,
    color: colors.textSecondary,
  },
  pickerTitle: {
    flexShrink: 1,
    textAlign: 'center',
    fontSize: 17,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  customMealRow: {
    flexDirection: 'row',
    padding: 16,
    gap: 8,
  },
  customMealInput: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.textPrimary,
    minHeight: 44,
  },
  customMealButton: {
    borderRadius: 10,
    paddingHorizontal: 20,
    justifyContent: 'center',
    minHeight: 44,
  },
  customMealButtonDisabled: {
    backgroundColor: withAlpha(colors.primary, 0.4),
  },
  customMealButtonText: {
    color: colors.textOnAccent,
    fontWeight: '600',
    fontSize: 16,
  },
  pickerError: {
    fontSize: 14,
    color: colors.dangerText,
    paddingHorizontal: 16,
  },
  pickerSectionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
  },
  empty: {
    alignItems: 'center',
    padding: 32,
  },
  emptyText: {
    fontSize: 16,
    color: colors.textTertiary,
  },
  noHouseholdContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    backgroundColor: colors.background,
  },
  noHouseholdTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 12,
  },
  noHouseholdText: {
    fontSize: 16,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 24,
  },
  noHouseholdButton: {
    borderRadius: 12,
    paddingHorizontal: 24,
    paddingVertical: 14,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
  noHouseholdButtonText: {
    color: colors.textOnAccent,
    fontSize: 16,
    fontWeight: '600',
  },
});
