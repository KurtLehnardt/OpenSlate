import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createCloseMatch,
  createSuggestCache,
  startSuggestMeals,
  type SuggestJob,
  type SuggestResult,
  type VersionedRecipe,
} from '@skylite/shared';
import { useHousehold } from '../contexts/HouseholdContext';
import { useMealHistoryQuery } from './queries/useMealHistoryQuery';
import { usePantryQuery } from './queries/usePantryQuery';
import { useRecipesQuery } from './queries/useRecipesQuery';
import { useHouseholdToday } from './useHouseholdToday';
import { logError } from '../lib/logger';
import { toPlannerRecipe } from '../lib/meal-plan/apply';
import { resolveMealPlanSettings } from '../lib/meal-plan/settings';
import { getMealPreferences } from '../lib/meal-prefs';
import { addDaysToKey } from '../lib/meal-week';
import { ideaConstraints, knownNameSteps, MAX_IDEAS, type KnownNames } from '../lib/recipe-ideas/chosen';
import { buildMealHistory, type MealHistory } from '../lib/recipe-ideas/history';
import { runInPieces } from '../lib/recipe-ideas/in-pieces';
import { ideaStock } from '../lib/recipe-ideas/stock';

/** One tap on "Show ideas". */
export interface AskedIdeas {
  chosen: readonly string[];
  /** Minutes since midnight in the household's timezone. */
  minute: number;
}

/** The recipes a plan made this long ahead of today is not shown for (suggest.ts, `PLANNED_DAYS`). */
const PLANNED_AHEAD = 7;

/**
 * The household's recipes that use what somebody chose (docs/specs/recipe-ideas.md 5.2), worked
 * out in small pieces. When anything that counts changes (a recipe, the pantry, the food settings,
 * the history, the day) it is worked out again. Until then the list keeps only ideas whose recipe
 * is unchanged, and nothing at all when the food settings changed.
 */
export function useChosenIdeas(asked: AskedIdeas | null) {
  const { household } = useHousehold();
  const recipes = useRecipesQuery();
  const pantry = usePantryQuery();
  const today = useHouseholdToday();

  const settings = useMemo(() => resolveMealPlanSettings(household?.settings), [household?.settings]);
  const prefs = useMemo(() => getMealPreferences(household?.settings), [household?.settings]);
  // Rebuilt from its own text, so that a sync that changes none of it starts nothing.
  const rulesKey = JSON.stringify({ constraints: ideaConstraints(settings, prefs), cuisines: prefs.cuisines, staples: settings.staples });
  const rules = useMemo(
    () => JSON.parse(rulesKey) as { constraints: ReturnType<typeof ideaConstraints>; cuisines: string[]; staples: string[] },
    [rulesKey],
  );

  const through = addDaysToKey(today, Math.max(PLANNED_AHEAD, settings.noRepeatDays - 1));
  const historyRows = useMealHistoryQuery(today, through, true);
  const [built, setBuilt] = useState<{ today: string; through: string; history: MealHistory }>();
  const rows = historyRows.data;
  const recipeRows = recipes.data;
  useEffect(() => {
    if (!rows || !recipeRows) return;
    const timer = setTimeout(() => {
      setBuilt({ today, through, history: buildMealHistory({ ...rows, today, through, recipes: recipeRows }) });
    }, 0);
    return () => clearTimeout(timer);
  }, [rows, recipeRows, today, through]);
  // A history that cannot be read does not hold the ideas back: they then know no past.
  const history = useMemo(
    () => (historyRows.isError ? (new Map() as MealHistory) : built?.today === today && built.through === through ? built.history : undefined),
    [historyRows.isError, built, today, through],
  );

  const pantryRows = pantry.data;
  const input = useMemo(
    () => (asked && recipeRows && pantryRows && history ? { asked, recipeRows, pantryRows, history, today, rules, rulesKey } : null),
    [asked, recipeRows, pantryRows, history, today, rules, rulesKey],
  );

  const cache = useRef(createSuggestCache());
  const closeMatch = useRef(createCloseMatch());
  const [result, setResult] = useState<{ input: NonNullable<typeof input>; value: SuggestResult }>();

  useEffect(() => {
    if (!input) return;
    const planner: VersionedRecipe[] = [];
    let job: SuggestJob | null = null;
    let at = 0;
    return runInPieces(
      () => {
        if (at < input.recipeRows.length) {
          const r = input.recipeRows[at++];
          planner.push({ ...toPlannerRecipe(r), updatedAt: r.updated_at });
          return true;
        }
        job ??= startSuggestMeals(
          {
            recipes: planner,
            ...ideaStock(input.pantryRows, input.rules.staples),
            today: input.today,
            minuteOfDay: input.asked.minute,
            history: input.history,
            constraints: input.rules.constraints,
            preferredCuisines: input.rules.cuisines,
            chosen: input.asked.chosen,
            closeMatch: closeMatch.current,
            anyMeal: true,
            limit: MAX_IDEAS,
          },
          cache.current,
        );
        return job.step();
      },
      () => {
        const value = job!.result()!;
        if (value.error !== undefined) logError('recipe-ideas', new Error(value.error));
        setResult({ input, value });
      },
      (error) => {
        logError('recipe-ideas', error);
        setResult({ input, value: { ideas: [], leftOut: [], relaxed: false, empty: 'error', pantryInUse: false, warnings: [] } });
      },
    );
  }, [input]);

  // Only a list made for this tap and these food settings, and only recipes that are as they were.
  const usable = result && result.input.asked === asked && result.input.rulesKey === rulesKey ? result : null;
  const ideas = useMemo(() => {
    if (!usable) return null;
    const now = new Map((recipeRows ?? []).map((r) => [r.id, r]));
    const then = new Map(usable.input.recipeRows.map((r) => [r.id, r]));
    return usable.value.ideas.filter((i) => now.get(i.recipeId) === then.get(i.recipeId));
  }, [usable, recipeRows]);

  return {
    /** Null until a first result for this tap is there. */
    ideas,
    empty: usable?.value.empty ?? null,
    /** Some recipes are not listed because they are planned in the coming days. */
    hasPlanned: usable?.value.leftOut.some((l) => l.code === 'planned') ?? false,
    warnings: usable?.value.warnings ?? [],
    working: asked !== null && result?.input !== input,
    failed: recipes.isError || pantry.isError,
  };
}

/** The ingredient names that typing suggests, from the pantry and the recipes, read in small pieces. */
export function useKnownNames(): KnownNames {
  const { data: recipes } = useRecipesQuery();
  const { data: pantry } = usePantryQuery();
  const [known, setKnown] = useState<KnownNames>(() => new Map());

  useEffect(() => {
    if (!recipes || !pantry) return;
    function* lines() {
      for (const recipe of recipes!) yield* toPlannerRecipe(recipe).ingredients;
    }
    const into: KnownNames = new Map();
    const steps = knownNameSteps(
      pantry.map((p) => p.name),
      lines(),
      into,
    );
    return runInPieces(
      () => !steps.next().done,
      () => setKnown(into),
      (error) => logError('recipe-ideas', error),
    );
  }, [recipes, pantry]);

  return known;
}
