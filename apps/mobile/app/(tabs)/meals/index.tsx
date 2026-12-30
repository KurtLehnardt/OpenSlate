import { usePresented } from '../../../hooks/usePresented';
import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  View,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  Modal,
  FlatList,
  ActivityIndicator,
  Alert,
  AccessibilityInfo,
  ActionSheetIOS,
  Platform,
  findNodeHandle,
} from 'react-native';
import { Text, TextInput, useTextSize } from '../../../components/ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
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
import { useMealSeriesQuery, useSeriesLineagesQuery } from '../../../hooks/queries/useMealSeriesQuery';
import {
  useEditMealDishes,
  useMealSeriesAction,
  usePlanMeal,
  useRemoveMeal,
  useSetMealMembers,
  type MealSeriesAction,
} from '../../../hooks/mutations/useMealMutations';
import { MealCell } from '../../../components/meals/MealCell';
import { MealsActionBar } from '../../../components/meals/MealsActionBar';
import { MealSheet } from '../../../components/meals/MealSheet';
import { SaveLeftoversSheet } from '../../../components/meals/SaveLeftoversSheet';
import { MealRepeatRow, OccurrenceSection } from '../../../components/meals/RepeatSection';
import { RepeatRuleSheet } from '../../../components/meals/RepeatRuleSheet';
import { MealRepeatEditor } from '../../../components/meals/MealRepeatEditor';
import MemberFilterBar from '../../../components/calendar/MemberFilterBar';
import { RecipeCard } from '../../../components/meals/RecipeCard';
import { PlanWeekSheet } from '../../../components/meals/PlanWeekSheet';
import { AddWeekToListSheet } from '../../../components/meals/AddWeekToListSheet';
import { PantryToast } from '../../../components/pantry/PantryToast';
import { MealIdeas } from '../../../components/recipe-ideas/MealIdeas';
import { useAddedToast } from '../../../hooks/useAddedToast';
import { dayKeyLabel, householdTodayKey } from '../../../lib/dates';
import { getRepos } from '../../../lib/db/client';
import { saveLeftovers, undoSaveLeftovers } from '../../../lib/recipe-ideas/leftover-actions';
import { isLeftoverTitle } from '../../../lib/recipe-ideas/leftovers';
import { savedAndTell } from '../../../lib/recipe-ideas/plan-toast';
import { weekDateKeys, weekOffsetOf, weekRangeLabel } from '../../../lib/meal-week';
import { mealWeekStart } from '../../../lib/calendar-display';
import { weekdayName } from '../../../lib/weather/labels';
import { useCalendarDisplay } from '../../../hooks/useCalendarDisplay';
import { customPlanInput, planAndClose, recipePlanInput } from '../../../lib/meal-picker';
import { mealSheetTitle, type DishView } from '../../../lib/meal-sheet';
import { dishDietProblems, dishTitleProblem, linkedRecipe, normaliseDishTitle } from '../../../lib/meal-dishes';
import { modeForButton } from '../../../lib/event-edit-prompt';
import { sameRule, type CustomRepeat } from '../../../lib/event-repeat';
import type { MealSeriesRecord } from '../../../lib/db/rows';
import { addDays } from '../../../lib/task-schedule';
import { effectiveEnd, lineageOf, lineageRoot, repeatSeriesId } from '../../../lib/meal-series';
import {
  addDraftDish,
  customOfRule,
  defaultMealRepeat,
  draftChange,
  draftOf,
  endOfCustom,
  endPastNextProblem,
  firstRepeatDayAfter,
  mealOwnRepeat,
  ownStopDay,
  mealRepeatValueProblem,
  occurrencesBySlot,
  removeDraftDish,
  renameDraftDish,
  reorderDraftDishes,
  repeatChangePrompt,
  repeatsText,
  ruleOfCustom,
  slotView,
  type SeriesDraft,
  type SlotView,
} from '../../../lib/meal-repeat';
import { effectiveSelection, toggleActiveMember } from '../../../lib/calendar-filter';
import {
  MEAL_FILTER_ALL_HINT,
  MEAL_FILTER_LABEL,
  mealFilterChipHint,
  mealFilterSummary,
} from '../../../lib/meal-members';
import { dietWarningText, recipeDietProblem } from '../../../lib/meal-plan/diet-check';
import { categoriesOf, categoryColor, categoryName, categoryTint, shownCategories } from '../../../lib/meal-plan/categories';
import { installCalendarTraceFile } from '../../../lib/calendar-trace-file';
import type { MealType, Recipe } from '@skylite/shared';

// How long the suggestions take goes to Documents/calendar-trace.log, step 'ideas' (hooks/useSuggestions.ts).
installCalendarTraceFile();


const slotId = (date: string, mealType: string) => `${date}|${mealType}`;

/**
 * What the page sheet over the grid shows for a slot: the meal sheet of a
 * planned slot (its meal and the repeats that fall on the day), the picker that
 * plans an empty slot, the picker in add mode, which appends a dish to the
 * slot's meal or to the repeat being edited, the edit of one repeat on the day
 * ('series', P6), or the repeat of the meal itself ('repeat': make it repeat,
 * or change its repeat) (docs/specs/meal-planner-depth.md 10.2, 10.3), or
 * "Save leftovers" of a meal of today or yesterday ('leftovers'). One
 * Modal holds them all, so nothing stacks two sheets.
 */
type Panel = {
  date: string;
  mealType: MealType;
  view: 'sheet' | 'plan' | 'add' | 'series' | 'repeat' | 'leftovers';
  /** 'series' (and 'add' from it): the repeat edited, the member covering the day. */
  seriesId?: string;
  /** 'add': where the picked dish goes; 'draft' is the repeat being edited. */
  addTo?: 'meal' | 'draft';
};

/** The meal's own repeat being made or changed ('repeat' view). */
type RuleDraft = { custom: CustomRepeat; anchor: string; seriesId: string | null; shownEnd: string | null; rule: string | null };

const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

export default function MealsScreen() {
  const router = useRouter();
  const { household, members, currentMember, isLoading: householdLoading, timezone } = useHousehold();
  const { accent, colors } = useAppTheme();
  const { factor, box, roomy: airy } = useTextSize();
  const styles = useMemo(() => airy(makeStyles(colors), ['weekNav', 'headerRow', 'dayRow']), [colors, airy]);
  const { breakpoint: bp } = useBreakpoint();
  const roomy = bp !== 'compact';
  const larger = factor > 1;
  const [pickerWidth, onPickerLayout] = useLayoutWidth();
  const pickerCols = getColumns(pickerWidth, 240, 2);
  // A ?week=YYYY-MM-DD param (a repeating meal tapped on the calendar, P7) shows the week holding that day. It is
  // read in the initializer, so a first open draws that week at once, and by the effect for a later link while the
  // tab is mounted; then it is cleared so the same link works again later (as the Tasks tab's ?segment= does).
  const { week: weekParam } = useLocalSearchParams<{ week?: string }>();
  // Settings > Appearance > Calendar > Week starts on: Monday until a person chooses another day.
  const display = useCalendarDisplay();
  const weekStartsOn = mealWeekStart(display.weekStart);
  const [weekOffset, setWeekOffset] = useState(() =>
    weekParam && display.loaded ? weekOffsetOf(weekParam, new Date(), timezone, weekStartsOn) ?? 0 : 0
  );
  // A change of the start day keeps the days in view, as on the calendar: the week that holds the middle of the
  // one shown. This week stays this week.
  const [offsetStart, setOffsetStart] = useState(weekStartsOn);
  if (offsetStart !== weekStartsOn) {
    setOffsetStart(weekStartsOn);
    if (weekOffset !== 0) {
      const middle = weekDateKeys(new Date(), timezone, weekOffset, offsetStart)[3];
      setWeekOffset(weekOffsetOf(middle, new Date(), timezone, weekStartsOn) ?? weekOffset);
    }
  }
  useEffect(() => {
    // Not before the week start is known: the day could fall in the week before or after.
    if (weekParam === undefined || !display.loaded) return;
    const offset = weekOffsetOf(weekParam, new Date(), timezone, weekStartsOn);
    if (offset !== null) setWeekOffset(offset);
    router.setParams({ week: undefined });
  }, [weekParam, timezone, router, display.loaded, weekStartsOn]);
  // Household calendar day; also re-keys the memo so the grid rolls over at
  // household midnight instead of showing a stale week.
  const todayKey = householdTodayKey(timezone);
  const { dates, label: weekLabel } = useMemo(() => {
    const keys = weekDateKeys(new Date(), timezone, weekOffset, weekStartsOn);
    return { dates: keys, label: weekRangeLabel(keys) };
  }, [timezone, weekOffset, todayKey, weekStartsOn]);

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
  const { toast, dismiss: dismissToast, showToast, onAdded: handleWeekAdded } = useAddedToast();
  // A finger is on the week: the suggestion above it waits, so that nothing moves under the finger.
  const touchingWeek = useRef(false);
  // The toast floats above the action cards, not over them.
  const [actionBarHeight, setActionBarHeight] = useState(0);
  const [panel, setPanel] = useState<Panel | null>(null);
  const pickerVisible = usePresented(panel !== null);
  const [customTitle, setCustomTitle] = useState('');

  const mealsBySlot = useMemo(() => {
    const out = new Map<string, MealWithRecipe>();
    for (const m of meals ?? []) out.set(slotId(m.date, m.meal_type), m);
    return out;
  }, [meals]);
  const getMeal = useCallback((date: string, mealType: MealType) => mealsBySlot.get(slotId(date, mealType)), [mealsBySlot]);

  // The week's repeating meals (P6): a slot lists its meal, then every repeat that falls on it, oldest first (5.3).
  const { data: seriesRows } = useMealSeriesQuery(startDate, endDate);
  const occurring = useMemo(() => occurrencesBySlot(seriesRows ?? [], startDate, endDate), [seriesRows, startDate, endDate]);

  // Every recipe by id: a later dish's link is not a foreign key, so an id that names no recipe reads as no link (5.6).
  const recipesById = useMemo(() => new Map((recipes ?? []).map((r) => [r.id, r])), [recipes]);

  // The member filter (10.1), with the Calendar's selection logic (lib/calendar-filter.ts): no chip on shows every
  // meal; with chips on, a meal or repeat shows when it is for one of them or for the whole family. Kept for the session only.
  const [storedFilter, setStoredFilter] = useState<string[]>([]);
  const activeMemberIds = useMemo(() => members.map((m) => m.id), [members]);
  const filterSelection = useMemo(() => effectiveSelection(storedFilter, activeMemberIds), [storedFilter, activeMemberIds]);

  // Each slot as its cell draws it: the meal's dishes, then each repeat's (with the repeat glyph), diet problems over
  // every linked dish of both, kept per slot (10.1), who it is for, and the member filter applied row by row.
  // Rebuilt when the week, the recipes, the settings, the members or the filter change (then every cell re-renders once).
  const slotViews = useMemo(() => {
    const out = new Map<string, SlotView<MealSeriesRecord, (typeof members)[number]>>();
    for (const key of new Set([...mealsBySlot.keys(), ...occurring.keys()])) {
      const view = slotView({
        meal: mealsBySlot.get(key),
        series: occurring.get(key) ?? [],
        recipesById,
        settings: household?.settings,
        members,
        selection: filterSelection,
        activeMemberIds,
      });
      if (view) out.set(key, view);
    }
    return out;
  }, [mealsBySlot, occurring, recipesById, household?.settings, members, filterSelection, activeMemberIds]);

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
  // The repeat being edited on the day ('series'), and the meal's own repeat being made or changed ('repeat').
  const [draft, setDraft] = useState<SeriesDraft | null>(null);
  const [ruleDraft, setRuleDraft] = useState<RuleDraft | null>(null);
  const newDishCount = useRef(0);

  const closePanel = useCallback(() => {
    setPanel(null);
    setCustomTitle('');
    setPickerError(null);
    setSheetError(null);
    setDraft(null);
    setRuleDraft(null);
  }, []);

  /** Back to the slot's meal sheet from an edit, dropping the edit. */
  const backToSheet = useCallback(() => {
    setSheetError(null);
    setDraft(null);
    setRuleDraft(null);
    setPanel((p) => (p ? { date: p.date, mealType: p.mealType, view: 'sheet' } : null));
  }, []);

  /** Leave the picker: back to the meal sheet or the repeat's edit in add mode, closed otherwise. */
  const closePicker = useCallback(() => {
    setCustomTitle('');
    setPickerError(null);
    setPanel((p) => (p && p.view === 'add' ? { ...p, view: p.addTo === 'draft' ? 'series' : 'sheet' } : null));
  }, []);

  const panelKey = panel ? slotId(panel.date, panel.mealType) : null;
  const panelMeal = panel ? getMeal(panel.date, panel.mealType) : undefined;
  const panelView = panelKey ? slotViews.get(panelKey) : undefined;
  const panelDishes: readonly DishView[] = panelView?.rows.find((r) => r.kind === 'meal')?.dishes ?? [];
  const panelSeries: readonly MealSeriesRecord[] = (panelKey ? occurring.get(panelKey) : undefined) ?? [];
  const editSeries = panel?.seriesId ? (seriesRows ?? []).find((x) => x.id === panel.seriesId) ?? null : null;
  const { data: panelHasEvent } = useMealHasEventQuery(panel?.view === 'sheet' ? panelMeal?.id : null);

  // Whole lineages of the repeats the sheet shows, and of the meal's own repeat: an effective end (N2) and a meal's
  // own repeat need every member, also the ones that start after the week shown.
  const lineageRoots = panel
    ? [...(panelMeal ? [repeatSeriesId(panelMeal.id)] : []), ...panelSeries.map(lineageRoot), ...(editSeries ? [lineageRoot(editSeries)] : [])]
    : [];
  const lineageQuery = useSeriesLineagesQuery(lineageRoots);
  const lineageRows = lineageQuery.data;
  // Until the whole lineages have loaded (not a previous sheet's, kept while the next loads), the effective end and
  // the meal's own repeat are not known for sure, so the repeat buttons wait (#329 review, F7).
  const lineageReady = lineageRoots.length === 0 || (lineageQuery.data !== undefined && !lineageQuery.isPlaceholderData);
  const lineageFor = useCallback(
    (x: MealSeriesRecord): MealSeriesRecord[] => {
      const root = lineageRoot(x);
      const loaded = lineageOf(lineageRows ?? [], root);
      return loaded.length > 0 ? loaded : lineageOf(seriesRows ?? [], root);
    },
    [lineageRows, seriesRows]
  );
  // The meal's own repeat (5.3): its series still shows after the meal's day. Editing it edits that series (N1).
  const ownRepeat = useMemo(
    () => (panelMeal ? mealOwnRepeat(panelMeal, (lineageQuery.isPlaceholderData ? undefined : lineageRows) ?? seriesRows ?? []) : null),
    [panelMeal, lineageRows, seriesRows, lineageQuery.isPlaceholderData]
  );
  // The earliest end of the meal's own repeat being made or changed: its first shown day after the meal, past the
  // member's skipped days when it is changed (#329 review, F3 and N4).
  const ruleMinEnd =
    panelMeal && ruleDraft
      ? firstRepeatDayAfter(ruleDraft.custom, ruleDraft.anchor, panelMeal.date, ruleDraft.seriesId && ownRepeat ? ownRepeat.member.skip_dates : [])
      : null;

  // The meal sheet of a slot that is empty now (its last dish removed, its repeat skipped or stopped, or a change on
  // another device) closes; an edit of a repeat that is gone goes back to the sheet.
  useEffect(() => {
    // Also when the week's meals are not loaded (a failed query, or a new key at a week rollover): never a blank sheet.
    if (panel?.view === 'sheet' && !panelMeal && panelSeries.length === 0) closePanel();
    else if (panel?.view === 'repeat' && !panelMeal) closePanel();
    else if (panel?.view === 'series' && !editSeries) backToSheet();
  }, [panel?.view, panelMeal, panelSeries.length, editSeries, closePanel, backToSheet]);

  /** Plan the empty slot (plan mode), or append a dish to its meal or to the repeat being edited (add mode), then leave the picker. */
  const savePicked = useCallback(
    async (dish: { title: string; recipeId?: string }) => {
      if (!panel) return;
      // A recipe's title is stored as a dish name the way Plan my week stores it, cut to the dish limit (5.6);
      // a typed name is checked, and a refusal is shown.
      const dishTitle = () => (dish.recipeId ? normaliseDishTitle(dish.title, categoryName(allCategories, panel.mealType)) : dish.title);
      if (panel.view === 'add' && panel.addTo === 'draft') {
        // Into the repeat's draft: nothing is written until the edit is saved.
        const title = dishTitle();
        const problem = dishTitleProblem(title);
        if (problem || !draft) {
          setPickerError(problem ?? 'Could not add the dish. Please try again.');
          return;
        }
        try {
          setDraft(addDraftDish(draft, { title, recipe_id: dish.recipeId ?? null }, ++newDishCount.current));
        } catch (err) {
          setPickerError(errorText(err, 'Could not add the dish. Please try again.'));
          return;
        }
        closePicker();
        return;
      }
      const save =
        panel.view === 'add'
          ? async () => {
              if (!panelMeal) throw new Error('This meal is no longer planned.');
              await editDishes.mutateAsync({ kind: 'add', mealId: panelMeal.id, title: dishTitle(), recipeId: dish.recipeId ?? null });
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
    [panel, panelMeal, editDishes, planMeal, closePicker, allCategories, draft]
  );

  // One tap on a recipe plans the slot, or adds it as a dish in add mode (to the meal or to a repeat), and leaves the
  // picker. A recipe that breaks the household's dietary restrictions asks first, naming the problem (in every mode).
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
      // The sheet stays open while a repeat still falls on the day.
      if (panelSeries.length === 0) closePanel();
    } catch (err) {
      setSheetError(errorText(err, 'Could not remove the meal. Please try again.'));
    }
  }, [panelMeal, removeMeal, closePanel, panelSeries.length]);

  const handleOpenRecipe = useCallback(
    (recipeId: string) => {
      // The recipe screen opens under the page sheet, so the sheet closes first.
      closePanel();
      router.push(`/recipe/${recipeId}`);
    },
    [closePanel, router]
  );

  // --- Repeating meals (P6) --------------------------------------------------------------------------------------

  const seriesAction = useMealSeriesAction();
  /** One repeat change through the meal_series repository; a refusal is shown in the sheet. Resolves whether it saved. */
  const runRepeat = useCallback(
    async (action: MealSeriesAction): Promise<boolean> => {
      setSheetError(null);
      try {
        await seriesAction.mutateAsync(action);
        return true;
      } catch (err) {
        setSheetError(errorText(err, 'Could not save the repeat. Please try again.'));
        return false;
      }
    },
    [seriesAction]
  );

  /**
   * "This day only" or "This and future days" (10.3), with the shapes of lib/event-edit-prompt.ts: an action sheet
   * on iOS, an alert elsewhere. Cancel does nothing.
   */
  const saveButtonRef = useRef<React.ComponentRef<typeof TouchableOpacity>>(null);
  const removeButtonRef = useRef<React.ComponentRef<typeof TouchableOpacity>>(null);
  const askWhichDays = useCallback((
    prompt: ReturnType<typeof repeatChangePrompt>,
    run: (mode: 'this' | 'thisAndFollowing') => void,
    anchorRef: { current: React.ComponentRef<typeof TouchableOpacity> | null }
  ) => {
    const choose = (mode: string | null) => {
      if (mode === 'this' || mode === 'thisAndFollowing') run(mode);
    };
    if (Platform.OS === 'ios') {
      // On a regular-width screen the sheet is a popover: it points at the button that asked, as the event form's does.
      const anchor = Platform.isPad ? (findNodeHandle(anchorRef.current) ?? undefined) : undefined;
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: prompt.title,
          message: prompt.message,
          options: [...prompt.labels, 'Cancel'],
          cancelButtonIndex: prompt.cancelIndex,
          destructiveButtonIndex: prompt.destructiveIndex,
          anchor,
        },
        (index) => choose(modeForButton(prompt, index))
      );
    } else {
      Alert.alert(prompt.title, prompt.message, [
        ...prompt.modes.map((mode, i) => ({ text: prompt.alertLabels[i], onPress: () => choose(mode) })),
        { text: 'Cancel', style: 'cancel' as const },
      ]);
    }
  }, []);

  /** "Edit" on a repeat that falls on the day: its dishes, members and repeat, as a draft until saved. */
  const handleEditOccurrence = useCallback(
    (x: MealSeriesRecord) => {
      if (!panel) return;
      setSheetError(null);
      setDraft(draftOf(x, lineageFor(x)));
      setPanel({ date: panel.date, mealType: panel.mealType, view: 'series', seriesId: x.id });
    },
    [panel, lineageFor]
  );

  /** The day is the first day of the whole repeat (not of a later change): "This and future days" then means all of it. */
  const isFirstDay = useCallback((x: MealSeriesRecord, day: string) => x.start_date === day && lineageFor(x)[0]?.id === x.id, [lineageFor]);

  const saveDraft = useCallback(() => {
    if (!panel || !draft || !editSeries) return;
    let made: ReturnType<typeof draftChange>;
    try {
      made = draftChange(editSeries, lineageFor(editSeries), draft, panel.date);
    } catch (err) {
      setSheetError(errorText(err, 'Could not save the repeat. Please try again.'));
      return;
    }
    if (made.empty) {
      backToSheet();
      return;
    }
    const day = panel.date;
    const seriesId = editSeries.id;
    askWhichDays(repeatChangePrompt('save', { thisDay: made.dishesOnly, firstDay: isFirstDay(editSeries, day) }), (mode) => {
      void (async () => {
        const ok =
          mode === 'this'
            ? await runRepeat({ kind: 'editDay', seriesId, day, dishes: made.change.dishes ?? [] })
            : await runRepeat({ kind: 'editFrom', seriesId, day, change: made.change });
        if (ok) backToSheet();
      })();
    }, saveButtonRef);
  }, [panel, draft, editSeries, lineageFor, askWhichDays, isFirstDay, runRepeat, backToSheet]);

  const removeDraftDay = useCallback(() => {
    if (!panel || !editSeries) return;
    const day = panel.date;
    const seriesId = editSeries.id;
    askWhichDays(repeatChangePrompt('remove', { thisDay: true, firstDay: isFirstDay(editSeries, day) }), (mode) => {
      void (async () => {
        const ok = await runRepeat(mode === 'this' ? { kind: 'skipDay', seriesId, day } : { kind: 'stopFrom', seriesId, day });
        if (ok) backToSheet();
      })();
    }, removeButtonRef);
  }, [panel, editSeries, askWhichDays, isFirstDay, runRepeat, backToSheet]);

  // The draft's dishes as the meal sheet shows them, each with its diet problem (10.1).
  const draftDishes: DishView[] = useMemo(() => {
    if (!draft) return [];
    const problems = dishDietProblems(draft.dishes, recipesById, household?.settings);
    return draft.dishes.map((d) => ({ id: d.id, title: d.title, recipeId: linkedRecipe(d, recipesById)?.id ?? null, problem: problems.get(d.id) ?? null }));
  }, [draft, recipesById, household?.settings]);

  /** "Make this meal repeat", or "Change repeat" of a meal whose repeat still has later days. */
  const openRuleEditor = useCallback(() => {
    if (!panel || !panelMeal) return;
    setSheetError(null);
    setRuleDraft(
      ownRepeat
        ? {
            custom: customOfRule(ownRepeat.member.recurrence, ownRepeat.end),
            anchor: ownRepeat.member.start_date,
            seriesId: ownRepeat.member.id,
            shownEnd: ownRepeat.end,
            rule: ownRepeat.member.recurrence,
          }
        : { custom: defaultMealRepeat(panelMeal.date), anchor: panelMeal.date, seriesId: null, shownEnd: null, rule: null }
    );
    setPanel({ date: panel.date, mealType: panel.mealType, view: 'repeat' });
  }, [panel, panelMeal, ownRepeat]);

  const saveRule = useCallback(async () => {
    if (!panelMeal || !ruleDraft) return;
    const problem =
      mealRepeatValueProblem(ruleDraft.custom, ruleDraft.anchor, ruleMinEnd) ??
      // An end raised past a later member of the lineage would do nothing (#329 review, F6).
      (ruleDraft.seriesId && ownRepeat && endOfCustom(ruleDraft.custom) !== ruleDraft.shownEnd
        ? endPastNextProblem(ownRepeat.member, ownRepeat.lineage, endOfCustom(ruleDraft.custom))
        : null);
    if (problem) {
      setSheetError(problem);
      return;
    }
    let rule: string;
    try {
      rule = ruleOfCustom(ruleDraft.custom, ruleDraft.anchor);
    } catch (err) {
      setSheetError(errorText(err, 'Could not save the repeat. Please try again.'));
      return;
    }
    const end = endOfCustom(ruleDraft.custom);
    let action: MealSeriesAction;
    if (ruleDraft.seriesId) {
      // The meal's repeat is that series, changed in place (#322 review, N1); an end left as shown is not written (N2).
      const change = {
        ...(ruleDraft.rule === null || !sameRule(rule, ruleDraft.rule) ? { recurrence: rule } : {}),
        ...(end !== ruleDraft.shownEnd ? { end_date: end } : {}),
      };
      if (Object.keys(change).length === 0) {
        backToSheet();
        return;
      }
      action = { kind: 'update', seriesId: ruleDraft.seriesId, change };
    } else {
      action = { kind: 'makeRepeat', mealId: panelMeal.id, rule, endDate: end };
    }
    if (await runRepeat(action)) backToSheet();
  }, [panelMeal, ruleDraft, runRepeat, backToSheet, ownRepeat, ruleMinEnd]);

  const panelCategory = panel ? allCategories.find((c) => c.key === panel.mealType) : undefined;
  const panelName = panel ? categoryName(allCategories, panel.mealType) : '';
  const panelDay = panel ? dayKeyLabel(panel.date) : '';
  const adding = panel?.view === 'add';
  const sheetBusy = editDishes.isPending || removeMeal.isPending || setMealMembers.isPending || seriesAction.isPending;
  const repeatBusy = sheetBusy || !lineageReady;
  // The meal's own Stop starts the day after the meal, or today for an older meal, so past days stay (#329 review, F5).
  const ownStop = panelMeal ? ownStopDay(panelMeal.date, todayKey) : null;
  const headerColor = panelCategory ? categoryColor(colors, panelCategory) : colors.border;
  const headerTint = panelCategory ? categoryTint(colors, panelCategory) : colors.surface;

  // What of the sheet's day can be saved as leftovers: today's and yesterday's dishes that are no leftovers themselves.
  // A dish of a recipe is named as the recipe is, which is how its food warning is found again.
  const leftoverDishes =
    panel && (panel.date === todayKey || panel.date === addDays(todayKey, -1))
      ? [
          ...new Set(
            (panelView?.rows ?? [])
              .flatMap((r) => r.dishes)
              .filter((d) => !isLeftoverTitle(d.title))
              .map((d) => (d.recipeId ? recipesById.get(d.recipeId)?.title : undefined) ?? d.title)
          ),
        ]
      : [];

  /** The repeats that fall on the sheet's day, each with its repeat in words, Skip this day, Edit and Stop repeating. */
  const occurrenceSections = panel
    ? panelSeries.map((x) => (
        <OccurrenceSection
          key={x.id}
          title={x.title}
          repeatText={repeatsText(x.recurrence, effectiveEnd(x, lineageFor(x)))}
          dishes={panelView?.rows.find((r) => r.kind === 'series' && r.id === x.id)?.dishes ?? []}
          dayLabel={panelDay}
          firstDay={isFirstDay(x, panel.date)}
          busy={repeatBusy}
          onOpenRecipe={handleOpenRecipe}
          onSkip={() => void runRepeat({ kind: 'skipDay', seriesId: x.id, day: panel.date })}
          onEdit={() => handleEditOccurrence(x)}
          onStop={() => void runRepeat({ kind: 'stopFrom', seriesId: x.id, day: panel.date })}
        />
      ))
    : null;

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
        // The rows share the height that is left over, so a week that fits fills the screen.
        contentContainerStyle={styles.gridContent}
        onTouchStart={() => {
          touchingWeek.current = true;
        }}
        onTouchEnd={(e) => {
          touchingWeek.current = e.nativeEvent.touches.length > 0;
        }}
        onTouchCancel={() => {
          touchingWeek.current = false;
        }}
      >
        {/* One slim line, in the current week only; it scrolls away with the week where that does not fit. */}
        <MealIdeas active={weekOffset === 0} touching={touchingWeek} showToast={showToast} />

        {/* Column headers */}
        <View style={styles.headerRow}>
          <View style={[styles.dayLabel, roomy && styles.dayLabelRoomy]} />
          {columns.map((c) => (
            <View key={c.key} style={styles.mealTypeHeader} accessible accessibilityRole="header" accessibilityLabel={c.name}>
              <View style={styles.mealTypeLine}>
                <View style={[styles.mealTypeDot, { backgroundColor: categoryColor(colors, c) }]} />
                <Text style={styles.mealTypeText} numberOfLines={1} adjustsFontSizeToFit={larger || undefined}>{c.name}</Text>
              </View>
              <View style={[styles.mealTypeUnderline, { backgroundColor: categoryColor(colors, c) }]} />
            </View>
          ))}
        </View>

        {/* Day rows */}
        {dates.map((date) => {
          const isToday = date === todayKey;
          return (
            <View key={date} style={styles.dayRow}>
              <View style={[styles.dayLabel, roomy && styles.dayLabelRoomy, isToday && [styles.dayLabelToday, { backgroundColor: accent }]]}>
                <Text style={[styles.dayName, isToday && styles.dayNameToday]}>{weekdayName(date).slice(0, 3)}</Text>
                <Text style={[styles.dayDate, isToday && styles.dayDateToday]}>{date.split('-')[2]}</Text>
              </View>
              {columns.map((c) => {
                const view = slotViews.get(slotId(date, c.key));
                const filteredOut = view?.filteredOut === true;
                return (
                  <MealCell
                    key={`${date}-${c.key}`}
                    dishes={filteredOut ? undefined : view?.dishes}
                    members={filteredOut ? undefined : view?.members}
                    repeats={filteredOut ? undefined : view?.repeats}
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

      <MealsActionBar
        // Plan my week: proposals, review, then one apply (no PIN: planning is not an admin action)
        onPlanWeek={() => setShowPlanWeek(true)}
        // The week's ingredients to a shopping list: preview first, nothing written until confirmed
        onAddToList={() => setShowWeekToList(true)}
        // All recipes manager: search, open, edit, delete, and + New recipe live there
        onAllRecipes={() => router.push('/recipe')}
        // Pantry: what is on hand, what expires soon (no PIN: not an admin action)
        onPantry={() => router.push('/pantry')}
        onHeight={setActionBarHeight}
      />

      {/* Mounted only while open, so nothing from a cancelled visit survives. */}
      {showPlanWeek ? <PlanWeekSheet visible onClose={() => setShowPlanWeek(false)} startDate={startDate} /> : null}

      {showWeekToList ? (
        <AddWeekToListSheet visible onClose={() => setShowWeekToList(false)} startDate={startDate} endDate={endDate} onAdded={handleWeekAdded} />
      ) : null}
      <PantryToast toast={toast} onDismiss={dismissToast} bottomOffset={actionBarHeight} />

      {/* One page sheet: the meal sheet of a planned meal, or the picker (plan an empty slot, or add a dish) */}
      <Modal
        visible={pickerVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={panel?.view === 'add' ? closePicker : panel?.view === 'series' || panel?.view === 'repeat' || panel?.view === 'leftovers' ? backToSheet : closePanel}
      >
        {panel?.view === 'sheet' ? (
          panelMeal || panelSeries.length > 0 ? (
          <MealSheet
            categoryName={panelName}
            categoryColor={headerColor}
            categoryTint={headerTint}
            dayLabel={panelDay}
            dishes={panelDishes}
            planned={!!panelMeal}
            onPlanMeal={() => {
              setCustomTitle('');
              setPanel({ ...panel, view: 'plan' });
            }}
            busy={sheetBusy}
            error={sheetError}
            onClose={closePanel}
            onOpenRecipe={handleOpenRecipe}
            onAddDish={() => {
              setSheetError(null);
              setCustomTitle('');
              setPanel({ ...panel, view: 'add', addTo: 'meal' });
            }}
            onRename={(dishId, title) => (panelMeal ? changeDishes({ kind: 'rename', mealId: panelMeal.id, dishId, title }) : Promise.resolve(false))}
            onReorder={(orderedIds) => panelMeal && void changeDishes({ kind: 'reorder', mealId: panelMeal.id, orderedIds })}
            onRemoveDish={(dishId, confirmedLast) => panelMeal && void changeDishes({ kind: 'remove', mealId: panelMeal.id, dishId, confirmedLast })}
            onRemoveMeal={() => void handleRemoveMeal()}
            members={members}
            memberIds={panelMeal?.member_ids ?? []}
            onSetMembers={(ids) => void changeMembers(ids)}
            onSaveLeftovers={leftoverDishes.length > 0 ? () => setPanel({ ...panel, view: 'leftovers' }) : undefined}
            hasCalendarEvent={panelHasEvent === true}
            mealRepeat={
              panelMeal ? (
                <MealRepeatRow
                  title={panelMeal.title}
                  dayLabel={panelDay}
                  repeatText={ownRepeat ? repeatsText(ownRepeat.member.recurrence, ownRepeat.end) : null}
                  stopFromLabel={ownStop && ownStop !== addDays(panelMeal.date, 1) ? dayKeyLabel(ownStop) : null}
                  canStop={!(ownRepeat && ownStop && ownRepeat.end !== null && ownRepeat.end < ownStop)}
                  busy={repeatBusy}
                  onMake={openRuleEditor}
                  onChange={openRuleEditor}
                  onStop={() =>
                    ownRepeat && ownStop && void runRepeat({ kind: 'stopFrom', seriesId: ownRepeat.member.id, day: ownStop })
                  }
                />
              ) : null
            }
          >
            {occurrenceSections}
          </MealSheet>
          ) : (
            <View style={styles.pickerContainer} />
          )
        ) : panel?.view === 'leftovers' ? (
          <SaveLeftoversSheet
            dishes={leftoverDishes}
            mealDate={panel.date}
            today={todayKey}
            onCancel={backToSheet}
            onSave={async (choice) => {
              const saved = await saveLeftovers(await getRepos(), { ...choice, today: todayKey });
              closePanel();
              savedAndTell({ saved, today: todayKey, takeBack: async (what) => undoSaveLeftovers(await getRepos(), what), showToast });
            }}
          />
        ) : panel?.view === 'series' && draft && editSeries ? (
          // One repeat on the day, as a draft: saving asks "This day only" or "This and future days" (10.3).
          <MealSheet
            title={`Edit ${editSeries.title} · ${panelDay}`}
            categoryName={panelName}
            categoryColor={headerColor}
            categoryTint={headerTint}
            dayLabel={panelDay}
            dishes={draftDishes}
            busy={sheetBusy}
            error={sheetError}
            closeLabel="Cancel"
            onClose={backToSheet}
            onSave={saveDraft}
            saveRef={saveButtonRef}
            removeRef={removeButtonRef}
            onOpenRecipe={handleOpenRecipe}
            onAddDish={() => {
              setSheetError(null);
              setCustomTitle('');
              setPanel({ ...panel, view: 'add', addTo: 'draft' });
            }}
            onRename={async (dishId, title) => {
              setDraft(renameDraftDish(draft, dishId, title));
              return true;
            }}
            onReorder={(orderedIds) => setDraft(reorderDraftDishes(draft, orderedIds))}
            onRemoveDish={(dishId) => setDraft(removeDraftDish(draft, dishId))}
            keepLastDish
            removeMealLabel="Remove this repeating meal"
            confirmRemoval={false}
            onRemoveMeal={removeDraftDay}
            members={members}
            memberIds={draft.memberIds}
            onSetMembers={(ids) => setDraft({ ...draft, memberIds: ids })}
            mealRepeat={<MealRepeatEditor value={draft.custom} anchor={panel.date} onChange={(custom) => setDraft({ ...draft, custom })} />}
          />
        ) : panel?.view === 'series' ? (
          <View style={styles.pickerContainer} />
        ) : panel?.view === 'repeat' && ruleDraft && panelMeal ? (
          <RepeatRuleSheet
            title={ruleDraft.seriesId ? `Change how ${panelMeal.title} repeats` : `Make ${panelMeal.title} repeat`}
            value={ruleDraft.custom}
            anchor={ruleDraft.anchor}
            minEnd={ruleMinEnd}
            onChange={(custom) => setRuleDraft({ ...ruleDraft, custom })}
            onCancel={backToSheet}
            onSave={() => void saveRule()}
            busy={sheetBusy}
            error={sheetError}
          />
        ) : panel?.view === 'repeat' ? (
          <View style={styles.pickerContainer} />
        ) : (
        <View style={styles.pickerContainer} onLayout={onPickerLayout}>
          <View style={styles.pickerHeader}>
            <TouchableOpacity
              onPress={closePicker}
              style={[styles.pickerCloseButton, larger && { width: box(60) }]}
              accessibilityRole="button"
              accessibilityLabel={adding ? 'Back to the meal' : 'Close'}
            >
              <Text style={styles.pickerCloseText}>{adding ? 'Back' : 'Cancel'}</Text>
            </TouchableOpacity>
            <Text style={styles.pickerTitle} accessibilityRole="header" numberOfLines={1}>
              {adding ? `Add a dish: ${mealSheetTitle(panelName, panelDay)}` : mealSheetTitle(panelName, panelDay)}
            </Text>
            <View style={[styles.pickerCloseButton, larger && { width: box(60) }]} />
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
          <View style={styles.pickerSectionRow}>
            <Text style={styles.pickerSectionTitle}>Or pick a recipe:</Text>
            {/* For an empty dinner (docs/specs/recipe-ideas.md 5.2). */}
            {!adding && panel?.mealType === 'dinner' ? (
              <TouchableOpacity
                style={styles.pickerMake}
                onPress={() => {
                  // The screen opens under the page sheet, so the sheet closes first.
                  closePanel();
                  router.push('/recipe/ideas');
                }}
                accessibilityRole="button"
                accessibilityLabel="What can I make?"
              >
                <Text style={[styles.pickerMakeText, { color: accent }]}>What can I make?</Text>
              </TouchableOpacity>
            ) : null}
          </View>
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
    paddingVertical: 4,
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
  gridContent: {
    flexGrow: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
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
    flexGrow: 1,
    paddingVertical: 4,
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
  pickerSectionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pickerMake: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 16 },
  pickerMakeText: { fontSize: 14, fontWeight: '600' },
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
