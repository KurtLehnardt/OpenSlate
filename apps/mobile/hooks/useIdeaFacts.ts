import { useEffect, useMemo, useState } from 'react';
import { useHousehold } from '../contexts/HouseholdContext';
import { aiInThisBuild } from '../lib/ai/build';
import { logError } from '../lib/logger';
import { showsAiButtons } from '../lib/recipe-ideas/ai-access';
import { DEVICE_FACTS, type AppleTextModel, type IdeaFacts } from '../lib/recipe-ideas/capabilities';
import { getOnDeviceModel, type ModelState } from '../modules/openslate-foundation-models';
import { getSpeech } from '../modules/openslate-speech';
import { useAppActive } from './useAppActive';
import { useDeviceMode } from './useDeviceMode';
import { useRecipeProvider } from './useRecipeProvider';
import { useRecipeSource } from './useRecipeSource';

const APPLE_TEXT: Readonly<Record<ModelState, AppleTextModel>> = {
  available: 'available',
  unsupported: 'unsupported',
  notEligible: 'not_eligible',
  notEnabled: 'not_enabled',
  notReady: 'not_ready',
};

/**
 * What this device can do for recipe ideas, for `ideaCapabilities`. Speech counts only once the device has said that it
 * recognises speech without a server, and Apple's model only once the device has said that it is there. Both are asked
 * again when the app comes back: iOS may have loaded the language or the model. A build without AI does not ask for the
 * model at all, so it stays unsupported and no screen speaks of it. The provider is read from the settings.
 */
export function useIdeaFacts(): IdeaFacts {
  const active = useAppActive();
  const { currentMember } = useHousehold();
  const { mode } = useDeviceMode();
  const { source } = useRecipeSource();
  const provider = useRecipeProvider();
  const [speech, setSpeech] = useState(false);
  const [apple, setApple] = useState<Pick<IdeaFacts, 'appleText' | 'language'>>(DEVICE_FACTS);
  const [appleAnswered, setAppleAnswered] = useState(false);

  useEffect(() => {
    const native = getSpeech();
    if (!native || !active) return;
    let current = true;
    native.isSupportedAsync().then(
      (supported) => current && setSpeech(supported === true),
      (error) => logError('recipe-ideas', error, { op: 'speech-supported' }),
    );
    return () => {
      current = false;
    };
  }, [active]);

  useEffect(() => {
    const model = aiInThisBuild() ? getOnDeviceModel() : null;
    // No such module is an answer too: this device cannot have the model.
    if (!model) return setAppleAnswered(true);
    if (!active) return;
    let current = true;
    model.statusAsync().then(
      ({ state, language }) => {
        if (!current) return;
        setApple({ appleText: APPLE_TEXT[state] ?? 'unsupported', language: language === true });
        setAppleAnswered(true);
      },
      // No answer. The model can be there all the same, so nobody steps in for it.
      (error) => logError('recipe-ideas', error, { op: 'model-status' }),
    );
    return () => {
      current = false;
    };
  }, [active]);

  // "Automatic" is the provider only when Apple's model is not there. Until the device has said so, it is nobody.
  const recipeSource = source === 'auto' && !appleAnswered ? 'off' : source;
  const mayUseAi = showsAiButtons(currentMember, mode);
  return useMemo(
    () => ({ ...DEVICE_FACTS, ...provider, speech, appleText: apple.appleText, language: apple.language, recipeSource, mayUseAi }),
    [speech, apple, provider, recipeSource, mayUseAi],
  );
}
