import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Platform } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { namedRules, type FoodConstraints } from '@skylite/shared';
import { aiGuard } from '../components/ai/aiRuntime';
import { createAppleWriter } from '../lib/ai/apple';
import type { RequestPreview } from '../lib/ai/consent';
import { AI_ERRORS } from '../lib/ai/errors';
import { recipePreview, recipeRequest } from '../lib/ai/recipe-ai';
import { giveAiConsent, readAiConsent, readAiModel, readAiReceiver } from '../lib/ai/settings';
import { consentState } from '../lib/ai/setup';
import { sameReceiver, type Receiver } from '../lib/ai/types';
import { getDb, getRepos } from '../lib/db/client';
import { logError } from '../lib/logger';
import { thrownAwayText } from '../lib/recipe-ideas/check-text';
import { chosenFoods, rulesForCheck } from '../lib/recipe-ideas/food-check';
import type { NamedWriter } from '../lib/recipe-ideas/capabilities';
import { writeNewRecipe, type NewRecipeRequest } from '../lib/recipe-ideas/new-recipe';
import { leftoversOf, NOTHING_LEFT, OTHER_WRITER, READY_TEXT, REQUEST_PIN_TITLE, RULES_UNREADABLE, writerWords } from '../lib/recipe-ideas/new-recipe-words';
import { loadRecipeSource } from '../lib/recipe-ideas/source';
import { setPendingDraft } from '../lib/recipe-import/draft';
import { getOnDeviceModel } from '../modules/openslate-foundation-models';
import { useAiParent } from './useAiParent';

export type NewRecipeState =
  | { at: 'idle' }
  /** The PIN pad may be open. Nobody has been asked for a recipe. */
  | { at: 'asking' }
  /** The consent sheet, with the text of the request that waits for it. */
  | { at: 'consent'; to: Receiver; preview: RequestPreview }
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
/** Whether a parent has chosen this writer, for itself or as part of "Automatic". */
const isChosenWriter = async (by: NamedWriter) => {
  const source = await loadRecipeSource(await getDb());
  return source === 'auto' || source === (by === 'apple' ? 'apple' : 'provider');
};

export interface NewRecipeWish {
  chosen: readonly string[];
  missing: readonly string[];
  wish: string;
  /** Who writes, as the panel says it. The request goes to nobody else. */
  by: NamedWriter;
}

interface Running {
  controller: AbortController;
  by: NamedWriter;
  /** The writer has the request. */
  sent: boolean;
  /** Answers the consent sheet. */
  agree?: (agreed: boolean) => void;
}

/**
 * One request at a time for a new recipe, from the PIN to the review form: to Apple's model on this device, or to the
 * provider with the family's own key. This is the only way a screen reaches a model that writes recipes
 * (lib/recipe-ideas/not-reachable.test.ts). It stops when the person cancels, goes to another screen or leaves the app,
 * and a recipe that comes after that is thrown away unread.
 */
export function useNewRecipe() {
  const router = useRouter();
  const parent = useAiParent();
  const [state, setState] = useState<NewRecipeState>(IDLE);
  // Taken before the first await, so that a second tap starts nothing.
  const running = useRef<Running | null>(null);

  const stop = useCallback((why: 'cancel' | 'left' | 'background') => {
    const now = running.current;
    if (!now) return;
    running.current = null;
    now.controller.abort();
    now.agree?.(false);
    const words = writerWords(now.by);
    const text = why === 'background' ? words.leftApp(now.sent) : why === 'cancel' ? words.cancelled(now.sent) : null;
    setState(text === null ? IDLE : { at: 'over', text });
    if (text !== null && why === 'cancel') say(text);
  }, []);
  const cancel = useCallback(() => stop('cancel'), [stop]);

  useEffect(() => {
    // Not on 'inactive': Face ID for the PIN and the notification centre are only that.
    const app = AppState.addEventListener('change', (next) => {
      if (next === 'background') stop('background');
    });
    return () => app.remove();
  }, [stop]);
  // Another screen on top, or this panel gone: the focus effect cleans up on both.
  useFocusEffect(useCallback(() => () => stop('left'), [stop]));

  /** The answer of the consent sheet. It comes when the sheet is gone, so the PIN pad can appear. */
  const answerConsent = useCallback((agreed: boolean) => running.current?.agree?.(agreed), []);
  const hideConsent = useCallback(() => setState((now) => (now.at === 'consent' ? { at: 'asking' } : now)), []);

  const write = useCallback(
    async ({ chosen, missing, wish, by }: NewRecipeWish) => {
      const model = by === 'apple' ? getOnDeviceModel() : null;
      if (running.current || (by === 'apple' && !model) || chosen.length === 0) return;
      const request: Running = { controller: new AbortController(), by, sent: false };
      running.current = request;
      const { signal } = request.controller;
      setState({ at: 'asking' });
      const over = (text: string) => {
        setState({ at: 'over', text });
        say(text);
      };
      /** The last step before the writer gets the request. */
      const allowed = () => {
        if (!signal.aborted) {
          request.sent = true;
          setState({ at: 'writing' });
        }
        return 'allowed' as const;
      };

      const forApple = (use: readonly string[], rules: FoodConstraints): Pick<NewRecipeRequest, 'writer' | 'payload' | 'access'> => ({
        writer: createAppleWriter(model!, { notThere: missing, leftovers: leftoversOf(use) }),
        // Nothing leaves the device here, so the tags to skip are in it too.
        payload: { ...namedRules(rules), use, wish },
        access: async () => ((await parent.request(REQUEST_PIN_TITLE)) ? allowed() : 'denied'),
      });

      /** Null when the request cannot be put together. */
      const forProvider = async (receiver: Receiver, rules: FoodConstraints): Promise<Pick<NewRecipeRequest, 'writer' | 'payload' | 'access'> | null> => {
        const payload = recipeRequest({ chosen, missing, rules, wish });
        const preview = recipePreview(payload, receiver);
        const model = await readAiModel(await getDb(), receiver);
        if (!preview || !model) return null;
        return {
          writer: aiGuard.writer(receiver, model.id),
          payload,
          access: async () => {
            const given = consentState(await readAiConsent(await getDb()), receiver) === 'given';
            if (signal.aborted) return 'denied';
            if (!given) {
              const agreed = new Promise<boolean>((resolve) => (request.agree = resolve));
              setState({ at: 'consent', to: receiver, preview });
              if (!(await agreed)) return 'denied';
            }
            // One PIN for both. Only after it is the consent stored, and only for the text that was on the sheet.
            if (!(await parent.request(REQUEST_PIN_TITLE, { consents: !given })) || signal.aborted) return 'denied';
            if (!given) await giveAiConsent(await getDb(), receiver, new Date());
            return allowed();
          },
        };
      };

      try {
        if (!(await isChosenWriter(by)) || (by !== 'apple' && !sameReceiver(await readAiReceiver(await getDb()), by))) {
          if (!signal.aborted) over(OTHER_WRITER);
          return;
        }
        const rules = await storedRules();
        const { use } = chosenFoods(chosen, rules);
        // Read again here: the settings can have changed after the panel was drawn. Nobody is asked and nothing is sent.
        if (use.length === 0) return void (signal.aborted || over(NOTHING_LEFT));
        const to = by === 'apple' ? forApple(use, rules) : await forProvider(by, rules);
        if (signal.aborted) return;
        if (!to) return over(AI_ERRORS.not_prepared);
        const result = await writeNewRecipe({ ...to, missing, rules: storedRules, signal });
        if (signal.aborted) return;
        if (result.kind === 'review') {
          running.current = null;
          setState(IDLE);
          setPendingDraft(result.draft);
          say(READY_TEXT);
          router.push('/recipe/new?import=1');
          return;
        }
        const { stopped } = writerWords(by);
        if (result.kind === 'rejected') over(thrownAwayText(result.problem));
        else if (result.kind === 'failed') over(result.message);
        else if (result.kind === 'cancelled' && stopped) over(stopped);
        // No parent agreed. useAiParent has said why when there was no PIN pad.
        else setState(IDLE);
      } catch (error) {
        logError('recipe-ideas', error, { op: 'new-recipe' });
        if (!signal.aborted) over(RULES_UNREADABLE);
      } finally {
        if (running.current === request) running.current = null;
      }
    },
    [parent, router],
  );

  return { state, write, cancel, answerConsent, hideConsent };
}
