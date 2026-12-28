import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Platform } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { namedRules } from '@skylite/shared';
import { createAppleWriter } from '../lib/ai/apple';
import { getDb, getRepos } from '../lib/db/client';
import { logError } from '../lib/logger';
import { thrownAwayText } from '../lib/recipe-ideas/check-text';
import { rulesForCheck } from '../lib/recipe-ideas/food-check';
import { writeNewRecipe } from '../lib/recipe-ideas/new-recipe';
import { leftoversOf, LEFT_APP_TEXT, READY_TEXT, REQUEST_PIN_TITLE, RULES_UNREADABLE } from '../lib/recipe-ideas/new-recipe-words';
import { loadRecipeSource } from '../lib/recipe-ideas/source';
import { setPendingDraft } from '../lib/recipe-import/draft';
import { getOnDeviceModel } from '../modules/openslate-foundation-models';
import { useAiParent } from './useAiParent';

export type NewRecipeState =
  | { at: 'idle' }
  /** The PIN pad may be open. The model has not been asked. */
  | { at: 'asking' }
  | { at: 'writing' }
  /** There is no recipe, and this sentence says why. No word of a recipe that was thrown away is in it. */
  | { at: 'over'; text: string };

const IDLE: NewRecipeState = { at: 'idle' };
const say = (text: string) => {
  if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
};
/** The family's food settings as they are stored now. Throws when they cannot be read. */
const storedRules = async () => {
  const household = await (await getRepos()).households.get();
  if (!household) throw new Error('No household');
  return rulesForCheck(household.settings);
};

export interface NewRecipeWish {
  chosen: readonly string[];
  missing: readonly string[];
  wish: string;
}

/**
 * One request at a time to Apple's model on this device, from the PIN to the review form. This is the only way a screen
 * reaches a model that writes recipes (lib/recipe-ideas/not-reachable.test.ts). It stops when the person cancels, goes to another screen or
 * leaves the app, and a recipe that comes after that is thrown away unread.
 */
export function useNewRecipe() {
  const router = useRouter();
  const parent = useAiParent();
  const [state, setState] = useState<NewRecipeState>(IDLE);
  // Taken before the first await, so that a second tap starts nothing.
  const running = useRef<AbortController | null>(null);

  const stop = useCallback((next: NewRecipeState) => {
    if (!running.current) return;
    running.current.abort();
    running.current = null;
    setState(next);
  }, []);
  const cancel = useCallback(() => stop(IDLE), [stop]);

  useEffect(() => {
    // Not on 'inactive': Face ID for the PIN and the notification centre are only that.
    const app = AppState.addEventListener('change', (next) => {
      if (next === 'background') stop({ at: 'over', text: LEFT_APP_TEXT });
    });
    return () => app.remove();
  }, [stop]);
  // Another screen on top, or this panel gone: the focus effect cleans up on both.
  useFocusEffect(useCallback(() => cancel, [cancel]));

  const write = useCallback(
    async ({ chosen, missing, wish }: NewRecipeWish) => {
      const model = getOnDeviceModel();
      if (running.current || !model || chosen.length === 0) return;
      const request = new AbortController();
      running.current = request;
      setState({ at: 'asking' });
      const over = (text: string) => {
        setState({ at: 'over', text });
        say(text);
      };
      try {
        const { leaveOut, diets } = await storedRules().then(namedRules);
        const result = await writeNewRecipe({
          writer: createAppleWriter(model, { notThere: missing, leftovers: leftoversOf(chosen) }),
          payload: { use: chosen, leaveOut, diets, wish },
          access: async () => {
            if ((await loadRecipeSource(await getDb())) !== 'apple' || !(await parent.request(REQUEST_PIN_TITLE))) return 'denied';
            if (!request.signal.aborted) setState({ at: 'writing' });
            return 'allowed';
          },
          rules: storedRules,
          signal: request.signal,
        });
        if (request.signal.aborted) return;
        if (result.kind === 'review') {
          running.current = null;
          setState(IDLE);
          setPendingDraft(result.draft);
          say(READY_TEXT);
          router.push('/recipe/new?import=1');
        } else if (result.kind === 'rejected') over(thrownAwayText(result.problem));
        else if (result.kind === 'failed') over(result.message);
        // No parent agreed. useAiParent has said why when there was no PIN pad.
        else setState(IDLE);
      } catch (error) {
        logError('recipe-ideas', error, { op: 'new-recipe' });
        if (!request.signal.aborted) over(RULES_UNREADABLE);
      } finally {
        if (running.current === request) running.current = null;
      }
    },
    [parent, router],
  );

  return { state, write, cancel };
}
