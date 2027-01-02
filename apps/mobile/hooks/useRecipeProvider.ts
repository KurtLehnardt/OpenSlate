import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { aiKeys } from '../components/ai/aiRuntime';
import { mayHaveAiKey } from '../lib/ai/keys';
import { isAiLabsOn, readAiConsent, readAiModel, readAiReceiver } from '../lib/ai/settings';
import { aiSupported, consentState, needsKey } from '../lib/ai/setup';
import { providerOf } from '../lib/ai/types';
import { ALL_TABLES, subscribe } from '../lib/db/bus';
import { getDb } from '../lib/db/client';
import { KV_TABLE } from '../lib/db/kv';
import { logError } from '../lib/logger';
import type { IdeaFacts } from '../lib/recipe-ideas/capabilities';

export type ProviderFacts = Pick<IdeaFacts, 'provider' | 'providerPhoto' | 'labs' | 'consent'> & {
  /** False until the settings were read for the first time: there can still be a provider then. */
  known: boolean;
};

const NONE: ProviderFacts = Object.freeze({ provider: null, providerPhoto: false, labs: false, consent: false, known: true });
const UNKNOWN: ProviderFacts = Object.freeze({ ...NONE, known: false });

async function readFacts(): Promise<ProviderFacts> {
  const d = await getDb();
  if (!(await isAiLabsOn(d))) return NONE;
  const to = await readAiReceiver(d);
  if (!to) return { ...NONE, labs: true };
  const consent = consentState(await readAiConsent(d), to) === 'given';
  const model = await readAiModel(d, to);
  // Most lists of an own address do not say what a model reads. Then the photo is offered, and the service answers.
  const ready = { known: true, labs: true, consent, provider: to, providerPhoto: model !== null && model.images !== 'no' };
  // An own address may have no key. It is ready when a model is chosen.
  if (!needsKey(to)) return model ? ready : { ...NONE, labs: true, consent };
  // The note first: without it the Keychain is not touched. A key that did not come along to a new phone leaves only the note.
  if (!(await mayHaveAiKey(d, providerOf(to)))) return { ...NONE, labs: true, consent };
  const key = await aiKeys.lastFour(to);
  return key.ok && key.value !== null ? ready : { ...NONE, labs: true, consent };
}

/**
 * The provider that this device could ask, for `ideaCapabilities`. It is only for what is shown: the guard decides
 * again at every request. It is read again whenever the settings change and when the app comes back, and says "none" while
 * it cannot be read: the Keychain can fail once, and that must not hide the button for good.
 */
export function useRecipeProvider(): ProviderFacts {
  const [facts, setFacts] = useState<ProviderFacts>(aiSupported(Platform.OS) ? UNKNOWN : NONE);
  useEffect(() => {
    // The key is in the iOS Keychain, so there is no provider elsewhere.
    if (!aiSupported(Platform.OS)) return;
    let current = true;
    let newest = 0;
    const read = () => {
      const mine = ++newest;
      readFacts().then(
        (found) => void (current && mine === newest && setFacts(found)),
        (error) => {
          if (current && mine === newest) setFacts(NONE);
          logError('recipe-ideas', error, { op: 'provider' });
        },
      );
    };
    read();
    const unsubscribe = subscribe((table) => void ((table === KV_TABLE || table === ALL_TABLES) && read()));
    const app = AppState.addEventListener('change', (next) => void (next === 'active' && read()));
    return () => {
      current = false;
      app.remove();
      unsubscribe();
    };
  }, []);
  return facts;
}
