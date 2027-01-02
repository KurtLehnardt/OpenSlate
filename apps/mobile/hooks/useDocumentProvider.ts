import { useHousehold } from '../contexts/HouseholdContext';
import type { Receiver } from '../lib/ai/types';
import { showsAiButtons } from '../lib/recipe-ideas/ai-access';
import { photoProviderOf } from '../lib/recipe-ideas/capabilities';
import { useDeviceMode } from './useDeviceMode';
import { useRecipeProvider } from './useRecipeProvider';

/**
 * The service that can be asked to read the text of a document, and a photo of one, or null. A build without AI has none.
 * It is only for what is shown: hooks/useSendDocument.ts checks again. `known`: the settings were read.
 */
export function useDocumentProvider(): { text: Receiver | null; photo: Receiver | null; known: boolean } {
  const { currentMember } = useHousehold();
  const { mode } = useDeviceMode();
  const facts = useRecipeProvider();
  const mayUseAi = showsAiButtons(currentMember, mode);
  return { text: facts.labs && mayUseAi ? facts.provider : null, photo: photoProviderOf({ ...facts, mayUseAi }), known: facts.known };
}
