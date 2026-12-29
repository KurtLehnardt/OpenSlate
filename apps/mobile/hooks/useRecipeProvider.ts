import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { aiKeys } from '../components/ai/aiRuntime';
import { mayHaveAiKey } from '../lib/ai/keys';
import { isAiLabsOn, readAiConsent, readAiProvider } from '../lib/ai/settings';
import { aiSupported, consentState } from '../lib/ai/setup';
import { ALL_TABLES, subscribe } from '../lib/db/bus';
import { getDb } from '../lib/db/client';
import { KV_TABLE } from '../lib/db/kv';
import { logError } from '../lib/logger';
import type { IdeaFacts } from '../lib/recipe-ideas/capabilities';

export type ProviderFacts = Pick<IdeaFacts, 'provider' | 'labs' | 'consent'>;

const NONE: ProviderFacts = Object.freeze({ provider: null, labs: false, consent: false });

async function readFacts(): Promise<ProviderFacts> {
  const d = await getDb();
  if (!(await isAiLabsOn(d))) return NONE;
  const provider = await readAiProvider(d);
  const consent = consentState(await readAiConsent(d), provider) === 'given';
  // The note first: without it the Keychain is not touched. A key that did not come along to a new phone leaves only the note.
  if (!(await mayHaveAiKey(d, provider))) return { ...NONE, labs: true, consent };
  const key = await aiKeys.lastFour(provider);
  return { labs: true, consent, provider: key.ok && key.value !== null ? provider : null };
}

/**
 * The provider that this device could ask, for `ideaCapabilities`. It is only for what is shown: the guard decides
 * again at every request. It is read again whenever the settings change and when the app comes back, and says "none" while
 * it cannot be read: the Keychain can fail once, and that must not hide the button for good.
 */
export function useRecipeProvider(): ProviderFacts {
  const [facts, setFacts] = useState<ProviderFacts>(NONE);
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
