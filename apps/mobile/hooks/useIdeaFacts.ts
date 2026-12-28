import { useEffect, useMemo, useState } from 'react';
import { DEVICE_FACTS, type IdeaFacts } from '../lib/recipe-ideas/capabilities';
import { logError } from '../lib/logger';
import { getSpeech } from '../modules/openslate-speech';
import { useAppActive } from './useAppActive';

/**
 * What this device can do for recipe ideas, for `ideaCapabilities`. Speech counts only once the device has said that it
 * recognises speech without a server. It is asked again when the app comes back: iOS may have loaded the language.
 */
export function useIdeaFacts(): IdeaFacts {
  const active = useAppActive();
  const [speech, setSpeech] = useState(false);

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

  return useMemo(() => ({ ...DEVICE_FACTS, speech }), [speech]);
}
