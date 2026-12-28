import { useEffect, useState } from 'react';
import { startSuggestMeals, type SuggestCache, type SuggestInput, type SuggestResult } from '@skylite/shared';
import { runInPieces } from '../lib/recipe-ideas/pieces';
import { logError } from '../lib/logger';

/** The steps of one job of the engine, for runInPieces. */
function* steps(input: SuggestInput, cache: SuggestCache): Generator<undefined, SuggestResult> {
  const job = startSuggestMeals(input, cache);
  while (job.step()) yield;
  return job.result()!;
}

/**
 * `suggestMeals` in small pieces, so that the screen is drawn first and a touch does not wait
 * (docs/specs/recipe-ideas.md 4.7). Null until the result for exactly this input is there: a
 * job keeps the settings it was started with, so a changed input drops it and its result.
 * Keep `input` and `cache` the same objects while nothing changes.
 */
export function useIdeasInPieces(input: SuggestInput | null, cache: SuggestCache): SuggestResult | null {
  const [made, setMade] = useState<{ input: SuggestInput; result: SuggestResult } | null>(null);
  useEffect(() => {
    if (!input) return;
    const finish = (result: SuggestResult) => {
      if (result.error) logError('ideas', new Error(result.error), { op: 'swap' });
      setMade({ input, result });
    };
    return runInPieces(steps(input, cache), {
      done: finish,
      failed: (error) =>
        finish({ ideas: [], leftOut: [], relaxed: false, empty: 'error', pantryInUse: false, warnings: [], error: String(error) }),
    });
  }, [input, cache]);
  return made && made.input === input ? made.result : null;
}
