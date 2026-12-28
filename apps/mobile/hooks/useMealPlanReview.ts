import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { householdTodayKey } from '../lib/dates';
import { createParseCache, createSuggestCache } from '@skylite/shared';
import { useHousehold } from '../contexts/HouseholdContext';
import { useMealsQuery } from './queries/useMealsQuery';
import { useMealSeriesQuery } from './queries/useMealSeriesQuery';
import { useRecipesQuery } from './queries/useRecipesQuery';
import { useMealHistoryQuery } from './queries/useMealHistoryQuery';
import { buildMealHistory, UPCOMING_DAYS, type MealHistory } from '../lib/recipe-ideas/history';
import { ideaStock } from '../lib/recipe-ideas/stock';
import { usePantryQuery } from './queries/usePantryQuery';
import { useListsQuery } from './queries/useListsQuery';
import { useIdeaSettings } from './useIdeaSettings';
import { toPlannerRecipe } from '../lib/meal-plan/apply';
import { addDaysToKey } from '../lib/meal-week';
import { shoppingListsOnly } from '../lib/list-types';
import { categoriesFromOverrides, categoryNames as categoryNamesOf_ } from '../lib/meal-plan/categories';
import { resolveMealPlanSettings } from '../lib/meal-plan/settings';
import { getMealPreferences, planningHouseholdSize } from '../lib/meal-prefs';
import {
  assemblePlan,
  buildApplyOptions,
  debounceDelay,
  emptyPreview,
  existingSlots,
  optionsFromSettings,
  resolveTargetListId,
  initialState,
  keepRowWords,
  keptRows,
  lostNotice,
  planKey,
  planWeek,
  reviewReducer,
  rowWordsSteps,
  shoppingPreview,
  weekEnd,
  type PlanRow,
  type ReviewData,
  type ReviewState,
  type SlotKey,
} from '../lib/meal-plan/review';
import { canChoose } from '../lib/meal-plan/swap';
import { storedFoodRules } from '../lib/recipe-ideas/food-check';
import { dismissedOn } from '../lib/recipe-ideas/store';
import { ingredientsKnownIn } from '../lib/recipe-ideas/suggestions';
import { runInPieces } from '../lib/recipe-ideas/pieces';
import { logError } from '../lib/logger';

/** Lets the sheet paint its busy state before the planner blocks the JS thread. */
const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * State and data of the Plan my week sheet (issue #80).
 *
 * Loads recipes, pantry, the week's meals, the meal history and the lists, keeps the pure
 * ReviewState (lib/meal-plan/review.ts) in a reducer, and re-plans when
 * `planKey` changes. Planning runs off the render path: the reducer is put in
 * its busy state first, the planner runs one timer tick later, and a result
 * that is no longer the latest request is dropped. The words under the rows are
 * worked out after that in pieces of at most 8 ms (lib/recipe-ideas/pieces.ts);
 * until a new plan has them the rows before it stay, and the sheet stays busy.
 * One parse cache lives as
 * long as the sheet is mounted, so Shuffle and Swap skip ingredient parsing.
 * Swap itself is `choose`: the sheet offers other recipes (lib/meal-plan/swap.ts).
 *
 * Defaults come from the household's meal planning settings
 * (households.settings.meal_plan, lib/meal-plan/settings.ts): the meals, diet,
 * exclusions, "add to calendar", the target list, the no-repeat window and the
 * staples (settings plus pantry items flagged as staples). They are read each
 * time the sheet opens and again for data that is not a choice here (staples,
 * no-repeat days). A change made in the sheet lasts for that visit and is never
 * written back; a settings change made while the sheet is open does not
 * overwrite what the user chose in it. Allergies, diets and foods to leave out
 * that are stored meanwhile are the exception: they count at once.
 *
 * `active` false (sheet closed) keeps the hook idle and loads nothing new.
 */
export function useMealPlanReview(startDate: string, active: boolean) {
  const { members, timezone, household } = useHousehold();
  const settings = useMemo(() => resolveMealPlanSettings(household?.settings), [household?.settings]);
  const recipesQuery = useRecipesQuery();
  const pantryQuery = usePantryQuery();
  const listsQuery = useListsQuery();

  const [state, dispatch] = useReducer(reviewReducer, startDate, (start) => initialState(optionsFromSettings(start, settings)));
  const weekStart = state.options.startDate;
  const mealsQuery = useMealsQuery(weekStart, weekEnd(weekStart));
  const seriesQuery = useMealSeriesQuery(weekStart, weekEnd(weekStart));
  const today = householdTodayKey(timezone);
  // What was made before and is planned until the no-repeat window after this week ends (lib/recipe-ideas/history.ts):
  // Swap must not offer a dish that is planned soon after the meal.
  const historyThrough = addDaysToKey(weekEnd(weekStart), Math.max(UPCOMING_DAYS, settings.noRepeatDays - 1));
  const historyQuery = useMealHistoryQuery('plan', today, historyThrough, active);

  // One cache for the life of the sheet.
  const parseCache = useRef(createParseCache());
  const ideaCache = useMemo(() => {
    const caches = { list: createSuggestCache(), row: createSuggestCache() };
    caches.list.lines = caches.row.lines = parseCache.current;
    return caches;
  }, []);
  const [rowWords] = useState(keepRowWords);

  const shoppingLists = useMemo(() => shoppingListsOnly(listsQuery.data ?? []), [listsQuery.data]);

  const recipes = useMemo(() => (recipesQuery.data ?? []).map(toPlannerRecipe), [recipesQuery.data]);
  const ingredientsKnown = useMemo(() => ingredientsKnownIn(recipesQuery.data ?? []), [recipesQuery.data]);
  // "Never suggest" and "Not tonight" hold for the ideas of Swap as for the suggestions above the week.
  const ideaSettings = useIdeaSettings();
  const putAside = useMemo(
    () => (ideaSettings ? [...ideaSettings.never, ...dismissedOn(ideaSettings.dismissed, today)] : []),
    [ideaSettings?.never, ideaSettings?.dismissed, today]
  );
  const pantry = pantryQuery.data;
  // Staples: the names saved in the settings plus pantry items flagged as staples (one concept, two places).
  const { pantry: pantryItems, staples } = useMemo(() => ideaStock(pantry ?? [], settings.staples), [pantry, settings.staples]);
  // A slot is existing when it has a meal or a repeating meal falls on it; every linked dish of both counts: the first
  // goes to the planner as the slot's recipe, the others as eaten that day (design section 9).
  const existing = useMemo(
    () => existingSlots(mealsQuery.data ?? [], seriesQuery.data ?? [], weekStart, weekEnd(weekStart)),
    [mealsQuery.data, seriesQuery.data, weekStart]
  );
  const food = useMemo(() => storedFoodRules(household?.settings), [household?.settings]);
  // Meal preferences (#173): restrictions filter, cuisines nudge, family size is who the plan feeds.
  const prefs = useMemo(() => getMealPreferences(household?.settings), [household?.settings]);
  const householdSize = planningHouseholdSize(prefs, members.length);
  // Built one tick after the rows arrive, not during render, so "Planning..." is drawn first. While the same week is
  // built again the last history stays: a re-plan would undo a swap, so it happens only when the history differs.
  const [built, setBuilt] = useState<{ today: string; through: string; history: MealHistory }>();
  const historyRows = historyQuery.data;
  const recipeRows = recipesQuery.data;
  useEffect(() => {
    if (!historyRows || !recipeRows) return;
    const timer = setTimeout(() => {
      const history = buildMealHistory({ ...historyRows, today, through: historyThrough, recipes: recipeRows });
      setBuilt({ today, through: historyThrough, history });
    }, 0);
    return () => clearTimeout(timer);
  }, [historyRows, recipeRows, today, historyThrough]);
  const history = historyRows && built?.today === today && built.through === historyThrough ? built.history : undefined;

  const categoryNames = useMemo(() => categoryNamesOf_(categoriesFromOverrides(settings.categories)), [settings.categories]);
  const hiddenSlots = useMemo(
    () => categoriesFromOverrides(settings.categories).filter((c) => c.hidden).map((c) => c.key),
    [settings.categories]
  );
  const data: ReviewData = useMemo(
    () => ({
      recipes,
      pantry: pantryItems,
      staples,
      existing,
      history,
      householdSize,
      dietaryRestrictions: food.dietaryRestrictions,
      food,
      ingredientsKnown,
      putAside,
      preferredCuisines: prefs.cuisines,
      noRepeatDays: settings.noRepeatDays,
      today,
      parseCache: parseCache.current,
      ideaCache,
      rowWords,
      categoryNames,
      hiddenSlots,
    }),
    [recipes, pantryItems, staples, existing, history, householdSize, food, ingredientsKnown, putAside, prefs, settings.noRepeatDays, today, ideaCache, rowWords, categoryNames, hiddenSlots]
  );
  const loaded =
    recipesQuery.data !== undefined && pantry !== undefined && mealsQuery.data !== undefined && seriesQuery.data !== undefined && listsQuery.data !== undefined &&
    // A history that cannot be read does not hold the sheet back: it plans from the week alone.
    (history !== undefined || historyQuery.isError);

  // The latest values, for work that finishes after a tick.
  const latest = useRef({ state, data });
  latest.current = { state, data };
  // What the sheet starts from when it opens (read then, not while it is open).
  const defaults = useRef({ settings, lists: shoppingLists });
  defaults.current = { settings, lists: shoppingLists };
  const request = useRef(0);

  // Every time the sheet opens, start clean on the week the tab shows. A Replace or a lock from a visit
  // that was cancelled must never come back (the 'open' action drops all of it).
  useEffect(() => {
    if (active) dispatch({ type: 'open', startDate, options: optionsFromSettings(startDate, defaults.current.settings, defaults.current.lists) });
  }, [active, startDate]);

  // A diet or a tag to leave out that is stored while the sheet is open counts for this visit too. One that the user
  // turned off here was stored before, so it stays off.
  const known = useRef(food);
  useEffect(() => {
    const before = known.current;
    known.current = food;
    const diet = food.includeTags.filter((tag) => !before.includeTags.includes(tag));
    const excludeTags = food.excludeTags.filter((tag) => !before.excludeTags.includes(tag));
    if (diet.length > 0 || excludeTags.length > 0) dispatch({ type: 'stored', diet, excludeTags });
  }, [food]);

  // Target list: the one saved in the settings, else the default shopping list; drop one that no longer exists or is not shopping.
  useEffect(() => {
    if (!listsQuery.data) return;
    const current = state.options.listId;
    if (current && shoppingLists.some((l) => l.id === current)) return;
    const target = resolveTargetListId(defaults.current.settings.listId, shoppingLists);
    if (target !== current) dispatch({ type: 'options', patch: { listId: target } });
  }, [listsQuery.data, shoppingLists, state.options.listId]);

  const key = active && loaded ? planKey(state, data) : null;
  useEffect(() => {
    if (key === null) return;
    const mine = ++request.current;
    dispatch({ type: 'busy' });
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A burst of chip taps plans once: the timer is cleared when the key changes again.
    const delay = debounceDelay(latest.current.state);
    void (async () => {
      if (delay > 0) await new Promise<void>((resolve) => (timer = setTimeout(resolve, delay)));
      else await nextTick();
      if (cancelled || mine !== request.current) return;
      try {
        const { state: s, data: d } = latest.current;
        const plan = planWeek(s, d);
        dispatch({ type: 'planned', plan, notice: lostNotice(s, d, plan) });
      } catch (err) {
        dispatch({ type: 'planFailed', message: err instanceof Error ? err.message : 'Could not plan the week.' });
      }
    })();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [key]);

  const choose = useCallback((slot: SlotKey, recipeId: string) => {
    const { state: s, data: d } = latest.current;
    dispatch(canChoose(s, slot, recipeId, d) ? { type: 'choose', key: slot, recipeId } : { type: 'notice', message: 'That recipe cannot be planned any more.' });
  }, []);

  const [worked, setWorked] = useState(0);
  const now = useMemo(() => keptRows(state, data, rowWords), [state, data, rowWords, worked]);
  // While words are missing the rows before stay, all of them, so that no row grows under a finger.
  const shown = useRef<PlanRow[]>([]);
  if (!now.incomplete) shown.current = now.rows;
  const rows = shown.current;
  // Not while a plan is made: its rows get their words, and those of the old plan keep what they say.
  const wanted = active && !state.busy && now.waiting;
  useEffect(() => {
    if (!wanted) return;
    return runInPieces(rowWordsSteps(state, data, rowWords), {
      done: () => setWorked((n) => n + 1),
      failed: (error) => logError('ideas', error, { op: 'rows' }),
    });
  }, [wanted, state, data, rowWords]);
  const targetList = useMemo(
    () => shoppingLists.find((l) => l.id === state.options.listId) ?? null,
    [shoppingLists, state.options.listId]
  );
  const preview = useMemo(
    () =>
      state.plan && state.options.groceries
        ? shoppingPreview(state, data, targetList, targetList?.items ?? [])
        : emptyPreview(),
    [state, data, targetList]
  );
  const assembled = useMemo(() => assemblePlan(state, data), [state, data]);
  const applyOptions = useMemo(
    () => (assembled ? buildApplyOptions(state, assembled, data) : null),
    [state, assembled, data]
  );

  return {
    state: state as ReviewState,
    dispatch,
    choose,
    rows,
    /** The rows of the newest plan are not drawn yet: `rows` are older than what Apply would write. */
    rowsPending: now.incomplete,
    preview,
    shoppingLists,
    targetList,
    recipes,
    assembled,
    applyOptions,
    loaded,
    data,
    /** The state and the data of this moment, for work that ends later. */
    latest,
  };
}
