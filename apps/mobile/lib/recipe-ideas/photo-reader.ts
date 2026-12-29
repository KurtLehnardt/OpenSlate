/**
 * Who reads a photo of the fridge on this device, or null. Apple Vision was measured and is not good enough
 * (docs/specs/recipe-ideas.md 6.1), and neither is Apple's language model, so there is nobody yet: PR 15 returns a
 * provider here and also sets its fact for `ideaCapabilities`, which decides whether "Photo" is shown.
 */
import type { PhotoReader } from './photo'

export const getPhotoReader = (): PhotoReader | null => null
