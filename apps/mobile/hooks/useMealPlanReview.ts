import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import { householdTodayKey } from '../lib/dates';
import { createParseCache } from '@skylite/shared';
import { useHousehold } from '../contexts/HouseholdContext';
import { useMealsQuery } from './queries/useMealsQuery';
import { useRecipesQuery } from './queries/useRecipesQuery';
import { usePantryQuery } from './queries/usePantryQuery';
import { useListsQuery } from './queries/useListsQuery';
import { toPlannerRecipe } from '../lib/meal-plan/apply';
import { groceriesTarget, shoppingListsOnly } from '../lib/list-types';
import {
  assemblePlan,
  buildApplyOptions,
  buildRows,
  debounceDelay,
  emptyPreview,
  initialOptions,
  initialState,
  planKey,
  planWeek,
  reviewReducer,
  shoppingPreview,
  slotKey,
  swapSlot,
  weekEnd,
  type ExistingMeal,
  type ReviewData,
  type ReviewState,
  type SlotKey,
} from '../lib/meal-plan/review';

/** Lets the sheet paint its busy state before the planner blocks the JS thread. */
const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * State and data of the Plan my week sheet (issue #80).
 *
 * Loads recipes, pantry, the week's meals and the lists, keeps the pure
 * ReviewState (lib/meal-plan/review.ts) in a reducer, and re-plans when
 * `planKey` changes. Planning runs off the render path: the reducer is put in
 * its busy state first, the planner runs one timer tick later, and a result
 * that is no longer the latest request is dropped. One parse cache lives as
 * long as the sheet is mounted, so Shuffle and Swap skip ingredient parsing.
 *
 * `active` false (sheet closed) keeps the hook idle and loads nothing new.
 */
export function useMealPlanReview(startDate: string, active: boolean) {
  const { members, timezone } = useHousehold();
  const recipesQuery = useRecipesQuery();
  const pantryQuery = usePantryQuery();
  const listsQuery = useListsQuery();

  const [state, dispatch] = useReducer(reviewReducer, startDate, (start) => initialState(initialOptions(start)));
  const weekStart = state.options.startDate;
  const mealsQuery = useMealsQuery(weekStart, weekEnd(weekStart));

  // One cache for the life of the sheet.
  const parseCache = useRef(createParseCache());

  const shoppingLists = useMemo(() => shoppingListsOnly(listsQuery.data ?? []), [listsQuery.data]);

  const recipes = useMemo(() => (recipesQuery.data ?? []).map(toPlannerRecipe), [recipesQuery.data]);
  const pantry = pantryQuery.data;
  const pantryItems = useMemo(
    () => (pantry ?? []).map((p) => ({ name: p.name, expiresOn: p.expires_on })),
    [pantry]
  );
  const staples = useMemo(() => (pantry ?? []).filter((p) => p.is_staple).map((p) => p.name), [pantry]);
  const existing = useMemo(() => {
    const map = new Map<SlotKey, ExistingMeal>();
    for (const m of mealsQuery.data ?? []) {
      map.set(slotKey(m.date, m.meal_type), { id: m.id, recipeId: m.recipe_id, title: m.title });
    }
    return map;
  }, [mealsQuery.data]);
  const householdSize = Math.max(1, members.length);
  const today = householdTodayKey(timezone);

  const data: ReviewData = useMemo(
    () => ({ recipes, pantry: pantryItems, staples, existing, householdSize, today, parseCache: parseCache.current }),
    [recipes, pantryItems, staples, existing, householdSize, today]
  );
  const loaded =
    recipesQuery.data !== undefined && pantry !== undefined && mealsQuery.data !== undefined && listsQuery.data !== undefined;

  // The latest values, for work that finishes after a tick.
  const latest = useRef({ state, data });
  latest.current = { state, data };
  const request = useRef(0);

  // Every time the sheet opens, start clean on the week the tab shows. A Replace or a lock from a visit
  // that was cancelled must never come back (the 'open' action drops all of it).
  useEffect(() => {
    if (active) dispatch({ type: 'open', startDate });
  }, [active, startDate]);

  // Default target list: the default shopping list; drop one that no longer exists or is not shopping.
  useEffect(() => {
    if (!listsQuery.data) return;
    const current = state.options.listId;
    if (current && shoppingLists.some((l) => l.id === current)) return;
    const target = groceriesTarget(shoppingLists);
    if ((target?.id ?? null) !== current) dispatch({ type: 'options', patch: { listId: target?.id ?? null } });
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
        dispatch({ type: 'planned', plan: planWeek(s, d) });
      } catch (err) {
        dispatch({ type: 'planFailed', message: err instanceof Error ? err.message : 'Could not plan the week.' });
      }
    })();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [key]);

  const swap = useCallback(async (slot: SlotKey) => {
    const mine = ++request.current;
    dispatch({ type: 'busy' });
    await nextTick();
    if (mine !== request.current) return;
    try {
      const { state: s, data: d } = latest.current;
      const result = swapSlot(s, slot, d);
      dispatch({ type: 'swapped', key: slot, plan: result.plan, notice: result.notice, avoided: result.avoided });
    } catch (err) {
      dispatch({ type: 'planFailed', message: err instanceof Error ? err.message : 'Could not swap the meal.' });
    }
  }, []);

  const rows = useMemo(() => buildRows(state, data), [state, data]);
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
    swap,
    rows,
    preview,
    shoppingLists,
    targetList,
    recipes,
    assembled,
    applyOptions,
    loaded,
    data,
  };
}
