import { useHousehold } from '../contexts/HouseholdContext';
import type { Receiver } from '../lib/ai/types';
import { showsAiButtons } from '../lib/recipe-ideas/ai-access';
import { photoProviderOf } from '../lib/recipe-ideas/capabilities';
import { useDeviceMode } from './useDeviceMode';
import { useRecipeProvider } from './useRecipeProvider';

/** The service that can be asked to read a photo on this device, or null. It is only for what is shown: hooks/useSendPhotos.ts checks again. */
export function usePhotoProvider(): Receiver | null {
  const { currentMember } = useHousehold();
  const { mode } = useDeviceMode();
  return photoProviderOf({ ...useRecipeProvider(), mayUseAi: showsAiButtons(currentMember, mode) });
}
