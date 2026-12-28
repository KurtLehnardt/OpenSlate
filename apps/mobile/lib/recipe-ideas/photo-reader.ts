/**
 * Who reads a photo of the fridge on this device, or null. Apple Vision was measured and is not good enough
 * (docs/specs/recipe-ideas.md 6.1), so there is nobody yet: PR 11 returns Apple's model here and PR 15 a provider,
 * and each also sets its fact for `ideaCapabilities`, which decides whether "Photo" is shown.
 */
import type { PhotoReader } from './photo'

export const getPhotoReader = (): PhotoReader | null => null
