import { useEffect, useMemo, useRef, useState } from 'react';
import { createAnalyzer, createCloseMatch, createSuggestCache, type SuggestCache } from '@skylite/shared';
import { useHousehold } from '../contexts/HouseholdContext';
import { useMealHistoryQuery } from './queries/useMealHistoryQuery';
import { usePantryQuery } from './queries/usePantryQuery';
import { useRecipesQuery } from './queries/useRecipesQuery';
import { useFoodSettings } from './useFoodSettings';
import { useHouseholdToday } from './useHouseholdToday';
import { useIdeaSettingsQuery } from './useIdeaSettings';
import { calTrace } from '../lib/calendar-trace';
import { logError } from '../lib/logger';
import { toPlannerRecipe } from '../lib/meal-plan/apply';
import { knownNameSteps, stillValid, type KnownNames } from '../lib/recipe-ideas/chosen';
import { chosenSteps, type ChosenResult, type ChosenSources } from '../lib/recipe-ideas/chosen-steps';
import { withoutLeftovers } from '../lib/recipe-ideas/leftovers';
import type { MealHistoryRows } from '../lib/recipe-ideas/history';
import { runInPieces } from '../lib/recipe-ideas/pieces';
import { dismissedOn } from '../lib/recipe-ideas/store';
import { historyThrough } from '../lib/recipe-ideas/suggestions';

/** One tap on "Show ideas". */
export interface AskedIdeas {
  chosen: readonly string[];
  /** What somebody said they don't have. */
  missing?: readonly string[];
  /** Minutes since midnight in the household's timezone. */
  minute: number;
}

const NO_ROWS: MealHistoryRows = { meals: [], series: [] };
const NONE: readonly string[] = [];

/**
 * The household's recipes that use what somebody chose (docs/specs/recipe-ideas.md 5.2), worked
 * out in small pieces. When anything that counts changes (a recipe, the pantry, the food settings,
 * what was put aside, the history, the day) it is worked out again. Until then the list keeps only
 * ideas whose recipe is unchanged and not put aside, and nothing at all when the food settings
 * changed. "Suggest meals" turned off changes nothing here: a person opens this screen on purpose.
 */
export function useChosenIdeas(asked: AskedIdeas | null, cache: SuggestCache) {
  const { household } = useHousehold();
  const recipes = useRecipesQuery();
  const pantry = usePantryQuery();
  const settings = useIdeaSettingsQuery();
  const today = useHouseholdToday();
  const food = useFoodSettings(household?.settings);
  const historyRows = useMealHistoryQuery('chosen', today, historyThrough(today, food.constraints.noRepeatDays), true);
  // A history that cannot be read does not hold the ideas back: they then know no past.
  const history = historyRows.isError ? NO_ROWS : historyRows.data;

  const recipeRows = recipes.data;
  const pantryRows = pantry.data;
  const never = settings.data?.never;
  const putAside = settings.data?.dismissed;
  const dismissed = useMemo(() => (putAside ? dismissedOn(putAside, today) : undefined), [putAside, today]);
  const sources = useMemo(
    (): ChosenSources | null =>
      asked && recipeRows && pantryRows && history && never && dismissed
        ? { chosen: asked.chosen, missing: asked.missing, minute: asked.minute, today, recipes: recipeRows, pantry: pantryRows, history, food, never, dismissed }
        : null,
    [asked, recipeRows, pantryRows, history, never, dismissed, today, food],
  );

  const checkCache = useRef(createSuggestCache());
  const closeMatch = useRef(createCloseMatch());
  const [result, setResult] = useState<ChosenResult & { asked: AskedIdeas; sources: ChosenSources }>();

  useEffect(() => {
    if (!sources || !asked) return;
    return runInPieces(chosenSteps(sources, { ideas: cache, check: checkCache.current, closeMatch: closeMatch.current }), {
      done: (made, { work, longest, pieces, total }) => {
        calTrace('ideas', {
          chosen: sources.chosen.length,
          recipes: sources.recipes.length,
          pantry: sources.pantry.length,
          work: Math.round(work),
          longest: Math.round(longest),
          pieces,
          ms: Math.round(total),
        });
        if (made.value.error !== undefined) logError('recipe-ideas', new Error(made.value.error));
        setResult({ ...made, asked, sources });
      },
      failed: (error) => {
        logError('recipe-ideas', error);
        const value = { ideas: [], leftOut: [], relaxed: false, empty: 'error' as const, pantryInUse: false, warnings: [] };
        setResult({ value, leftOutFoods: [], asked, sources });
      },
    });
  }, [sources, asked, cache]);

  // While it is worked out again, only what is still true of the last list.
  const ideas = useMemo(
    () =>
      result
        ? stillValid(
            result.value.ideas,
            { asked: result.asked, rulesKey: result.sources.food.rulesKey, recipes: result.sources.recipes },
            { asked, rulesKey: food.rulesKey, recipes: recipeRows ?? [], away: [...(never ?? NONE), ...(dismissed ?? NONE)] },
          )
        : null,
    [result, asked, food.rulesKey, recipeRows, never, dismissed],
  );
  const usable = ideas === null ? null : result;
  const leftOut = (...codes: string[]) => usable?.value.leftOut.some((l) => codes.includes(l.code)) ?? false;

  return {
    /** Null until a first result for this tap is there. */
    ideas,
    empty: usable?.value.empty ?? null,
    /** Some recipes are not listed because they are planned in the coming days. */
    hasPlanned: leftOut('planned'),
    /** Some recipes are not listed because somebody put them aside: "Never suggest" or "Not tonight". */
    hasPutAside: leftOut('excluded_id', 'dismissed'),
    warnings: usable?.value.warnings ?? [],
    /** Chosen ingredients that the food settings leave out themselves. */
    leftOutFoods: usable?.leftOutFoods ?? [],
    working: asked !== null && (sources === null || result?.sources !== sources),
    failed: recipes.isError || pantry.isError || settings.isError,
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
      // Leftovers are no ingredient, so typing does not suggest them.
      withoutLeftovers(pantry).map((p) => p.name),
      lines(),
      into,
      (line) => {
        const read = reader.analyzeLine(line);
        return read && !read.header ? read.parsed.item : null;
      },
    );
    return runInPieces(steps, {
      done: () => setKnown(into),
      failed: (error) => logError('recipe-ideas', error),
    });
  }, [recipes, pantry, cache]);

  return known;
}
