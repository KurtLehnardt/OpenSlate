import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createAnalyzer,
  createCloseMatch,
  createSuggestCache,
  startSuggestMeals,
  type SuggestCache,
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
import { toPlannerRecipe, unreadableEntries } from '../lib/meal-plan/apply';
import { addDaysToKey } from '../lib/meal-week';
import {
  foodCheck,
  ideaRules,
  knownNameSteps,
  leftOutFoods,
  MAX_IDEAS,
  stillValid,
  type KnownNames,
} from '../lib/recipe-ideas/chosen';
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

/** Stands for an ingredient entry that cannot be read: the engine counts it as such a line, so the recipe is never "Ready to cook". */
const UNREADABLE_LINE = '2 cups';

/**
 * The household's recipes that use what somebody chose (docs/specs/recipe-ideas.md 5.2), worked
 * out in small pieces. When anything that counts changes (a recipe, the pantry, the food settings,
 * the history, the day) it is worked out again. Until then the list keeps only ideas whose recipe
 * is unchanged, and nothing at all when the food settings changed.
 */
export function useChosenIdeas(asked: AskedIdeas | null, cache: SuggestCache) {
  const { household } = useHousehold();
  const recipes = useRecipesQuery();
  const pantry = usePantryQuery();
  const today = useHouseholdToday();

  // Rebuilt from its own text, so that a sync that changes none of it starts nothing.
  const rulesKey = JSON.stringify(ideaRules(household?.settings));
  const rules = useMemo(() => JSON.parse(rulesKey) as ReturnType<typeof ideaRules>, [rulesKey]);

  const through = addDaysToKey(today, Math.max(PLANNED_AHEAD, (rules.constraints.noRepeatDays ?? 0) - 1));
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

  const checkCache = useRef(createSuggestCache());
  const closeMatch = useRef(createCloseMatch());
  const [result, setResult] = useState<{ input: NonNullable<typeof input>; value: SuggestResult; leftOutFoods: string[] }>();

  useEffect(() => {
    if (!input) return;
    const planner: VersionedRecipe[] = [];
    let job: SuggestJob | null = null;
    let check: SuggestJob | null = null;
    let listed = false;
    let at = 0;
    return runInPieces(
      () => {
        if (at < input.recipeRows.length) {
          const r = input.recipeRows[at++];
          const read = toPlannerRecipe(r);
          const unread = Array<string>(unreadableEntries(r.ingredients)).fill(UNREADABLE_LINE);
          planner.push({ ...read, ingredients: [...read.ingredients, ...unread], updatedAt: r.updated_at });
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
          cache,
        );
        if (!listed) {
          listed = !job.step();
          return true;
        }
        check ??= startSuggestMeals(foodCheck(input.asked.chosen, input.rules.constraints, input.today), checkCache.current);
        return check.step();
      },
      () => {
        const value = job!.result()!;
        if (value.error !== undefined) logError('recipe-ideas', new Error(value.error));
        setResult({ input, value, leftOutFoods: leftOutFoods(input.asked.chosen, check!.result()!) });
      },
      (error) => {
        logError('recipe-ideas', error);
        setResult({ input, value: { ideas: [], leftOut: [], relaxed: false, empty: 'error', pantryInUse: false, warnings: [] }, leftOutFoods: [] });
      },
    );
  }, [input, cache]);

  // While it is worked out again, only what is still true of the last list.
  const ideas = useMemo(
    () =>
      result
        ? stillValid(
            result.value.ideas,
            { asked: result.input.asked, rulesKey: result.input.rulesKey, recipes: result.input.recipeRows },
            { asked, rulesKey, recipes: recipeRows ?? [] },
          )
        : null,
    [result, asked, rulesKey, recipeRows],
  );
  const usable = ideas === null ? null : result;

  return {
    /** Null until a first result for this tap is there. */
    ideas,
    empty: usable?.value.empty ?? null,
    /** Some recipes are not listed because they are planned in the coming days. */
    hasPlanned: usable?.value.leftOut.some((l) => l.code === 'planned') ?? false,
    warnings: usable?.value.warnings ?? [],
    /** Chosen ingredients that the food settings leave out themselves. */
    leftOutFoods: usable?.leftOutFoods ?? [],
    working: asked !== null && result?.input !== input,
    failed: recipes.isError || pantry.isError,
  };
}

/**
 * The ingredient names that typing suggests, from the pantry and the recipes, read in small pieces.
 * `cache` is the one the ideas use, so that a line is read once.
 */
export function useKnownNames(cache: SuggestCache): KnownNames {
  const { data: recipes } = useRecipesQuery();
  const { data: pantry } = usePantryQuery();
  const [known, setKnown] = useState<KnownNames>(() => new Map());

  useEffect(() => {
    if (!recipes || !pantry) return;
    function* lines() {
      for (const recipe of recipes!) yield* toPlannerRecipe(recipe).ingredients;
    }
    const into: KnownNames = new Map();
    const reader = createAnalyzer([], cache.lines);
    const steps = knownNameSteps(
      pantry.map((p) => p.name),
      lines(),
      into,
      (line) => {
        const read = reader.analyzeLine(line);
        return read && !read.header ? read.parsed.item : null;
      },
    );
    return runInPieces(
      () => !steps.next().done,
      () => setKnown(into),
      (error) => logError('recipe-ideas', error),
    );
  }, [recipes, pantry, cache]);

  return known;
}
