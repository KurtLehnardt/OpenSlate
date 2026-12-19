import { usePresented } from '../../../hooks/usePresented';
import React, { useMemo, useRef, useState, useCallback, useEffect } from 'react';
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
  AccessibilityInfo,
  Alert,
  Platform,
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
import { usePlanMeal } from '../../../hooks/mutations/useMealMutations';
import { MealCell } from '../../../components/meals/MealCell';
import { RecipeCard } from '../../../components/meals/RecipeCard';
import { PlanWeekSheet } from '../../../components/meals/PlanWeekSheet';
import { AddWeekToListSheet } from '../../../components/meals/AddWeekToListSheet';
import { PantryToast, type ToastMessage } from '../../../components/pantry/PantryToast';
import { useUndoWeekToList } from '../../../hooks/mutations/useWeekToList';
import { undoSummary, type WeekAdded } from '../../../lib/meal-plan/week-groceries';
import { householdTodayKey } from '../../../lib/dates';
import { weekDateKeys, weekRangeLabel } from '../../../lib/meal-week';
import { customPlanInput, planAndClose, recipePlanInput } from '../../../lib/meal-picker';
import { dietWarningText, recipeDietProblem } from '../../../lib/meal-plan/diet-check';
import type { MealType, Recipe } from '@skylite/shared';

/** The diet problem of a meal, for its cell. */
const dietProblemOf = (meal: MealWithRecipe | undefined, problems: ReadonlyMap<string, string>) => (meal ? problems.get(meal.id) : undefined);

const MEAL_TYPES: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function MealsScreen() {
  const router = useRouter();
  const { household, isLoading: householdLoading, timezone } = useHousehold();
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

  const [showPlanWeek, setShowPlanWeek] = useState(false);
  const [showWeekToList, setShowWeekToList] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoWeek = useUndoWeekToList();
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    []
  );
  const showToast = useCallback((next: ToastMessage) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(next);
    // Android: the toast's live region already speaks it; announcing too would read it twice.
    if (Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(next.text);
    toastTimer.current = setTimeout(() => setToast(null), 8000);
  }, []);
  const handleWeekAdded = useCallback(
    (text: string, done: WeekAdded) => {
      showToast({
        text,
        undo: () => {
          undoWeek
            .mutateAsync(done)
            .then((reverted) => showToast({ text: undoSummary(done, reverted) }))
            .catch(() => showToast({ text: 'Could not undo. Please try again.' }));
        },
      });
    },
    [showToast, undoWeek]
  );
  const [showPicker, setShowPicker] = useState(false);
  const pickerVisible = usePresented(showPicker);
  const [pickerDate, setPickerDate] = useState('');
  const [pickerMealType, setPickerMealType] = useState<MealType>('dinner');
  const [customTitle, setCustomTitle] = useState('');

  const getMeal = useCallback(
    (date: string, mealType: MealType): MealWithRecipe | undefined => {
      return meals?.find((m) => m.date === date && m.meal_type === mealType);
    },
    [meals]
  );

  // Stable: MealCell is memoised and the grid renders 28 of them.
  const handleAddMeal = useCallback((date: string, mealType: MealType) => {
    setPickerDate(date);
    setPickerMealType(mealType);
    setCustomTitle('');
    setShowPicker(true);
  }, []);

  const planningRef = useRef(false);
  const [pickerError, setPickerError] = useState<string | null>(null);

  const closePicker = useCallback(() => {
    setShowPicker(false);
    setCustomTitle('');
    setPickerError(null);
  }, []);

  // One tap on a recipe plans the slot (re-planning replaces it) and closes the picker.
  // A recipe that breaks the household's dietary restrictions asks first, naming the problem.
  const handleSelectRecipe = useCallback(
    async (recipe: Recipe) => {
      const input = recipePlanInput({ date: pickerDate, mealType: pickerMealType }, recipe);
      const save = async () => {
        const outcome = await planAndClose(planningRef, () => planMeal.mutateAsync(input), closePicker);
        if (outcome === 'failed') setPickerError('Could not save the meal. Please try again.');
      };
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
    [pickerDate, pickerMealType, planMeal, closePicker, household?.settings]
  );

  // Meals already in the plan that break the restrictions (kept, never removed), for a badge on their cell.
  const dietProblems = useMemo(() => {
    const out = new Map<string, string>();
    for (const m of meals ?? []) {
      if (!m.recipe) continue;
      const problem = recipeDietProblem(m.recipe, household?.settings);
      if (problem) out.set(m.id, problem);
    }
    return out;
  }, [meals, household?.settings]);

  const handleCustomMeal = async () => {
    const input = customPlanInput({ date: pickerDate, mealType: pickerMealType }, customTitle);
    if (!input) return;
    const outcome = await planAndClose(planningRef, () => planMeal.mutateAsync(input), closePicker);
    if (outcome === 'failed') setPickerError('Could not save the meal. Please try again.');
  };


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

      {/* Meal grid */}
      <ScrollView
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} />}
        style={styles.grid}
      >
        {/* Column headers */}
        <View style={styles.headerRow}>
          <View style={[styles.dayLabel, roomy && styles.dayLabelRoomy]} />
          {MEAL_TYPES.map((type) => (
            <View key={type} style={styles.mealTypeHeader}>
              <Text style={styles.mealTypeText}>{type.charAt(0).toUpperCase() + type.slice(1)}</Text>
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
              {MEAL_TYPES.map((type) => (
                <MealCell
                  key={`${date}-${type}`}
                  meal={getMeal(date, type)}
                  date={date}
                  mealType={type}
                  onAddMeal={handleAddMeal}
                  dietProblem={dietProblemOf(getMeal(date, type), dietProblems)}
                />
              ))}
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
      <PantryToast toast={toast} onDismiss={() => setToast(null)} />

      {/* Meal picker modal */}
      <Modal visible={pickerVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={closePicker}>
        <View style={styles.pickerContainer} onLayout={onPickerLayout}>
          <View style={styles.pickerHeader}>
            <TouchableOpacity
              onPress={closePicker}
              style={styles.pickerCloseButton}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <Text style={styles.pickerCloseText}>Cancel</Text>
            </TouchableOpacity>
            <Text style={styles.pickerTitle}>
              {pickerMealType.charAt(0).toUpperCase() + pickerMealType.slice(1)} - {pickerDate}
            </Text>
            <View style={styles.pickerCloseButton} />
          </View>

          {/* Custom title input */}
          <View style={styles.customMealRow}>
            <TextInput
              style={styles.customMealInput}
              value={customTitle}
              onChangeText={setCustomTitle}
              placeholder="Or type a meal name..."
              placeholderTextColor={colors.placeholder}
              accessibilityLabel="Custom meal name"
              onSubmitEditing={handleCustomMeal}
            />
            <TouchableOpacity
              style={[styles.customMealButton, { backgroundColor: accent }, !customTitle.trim() && styles.customMealButtonDisabled]}
              onPress={handleCustomMeal}
              accessibilityRole="button"
              accessibilityLabel="Add custom meal"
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
  mealTypeText: {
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
