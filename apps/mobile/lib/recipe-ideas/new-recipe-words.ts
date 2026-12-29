/** The words of "New recipe" on "What can I make?" (docs/specs/recipe-ideas.md 5.5 and 5.7), and what a request is made of. Pure. */
import type { NamedRules } from '@skylite/shared'
import type { AppleTextModel } from './capabilities'

export const NEW_RECIPE = 'New recipe from these'
export const WISH_LABEL = 'Anything else?'
export const WISH_EXAMPLE = 'For example: something warm, in one pan'
/** The most that lib/ai/payload.ts takes of a wish. */
export const MAX_WISH = 300
export const WRITTEN_BY = 'Written by Apple Intelligence on this device. Nothing is sent.'
export const WRITING_TEXT = 'Writing a recipe. This can take up to a minute.'
export const READY_TEXT = 'The recipe is ready. Read it before you cook.'
export const LEFT_APP_TEXT = 'OpenSlate was not open, so the recipe was not finished.'
export const RULES_UNREADABLE = 'The family’s food settings cannot be read, so no recipe can be written.'
export const REQUEST_PIN_TITLE = 'PIN to write a recipe with AI'

/** What will be used and left out, one line each. */
export function usesLines(chosen: readonly string[], missing: readonly string[], { leaveOut, diets }: NamedRules): string[] {
  const line = (label: string, names: readonly string[]) => (names.length > 0 ? [`${label}: ${names.join(', ')}`] : [])
  return [...line('Uses', chosen), ...line('Without', missing), ...line('Leaves out', leaveOut), ...line('Has to be', diets)]
}

/** The chosen names that somebody wrote down as a leftover. */
export const leftoversOf = (chosen: readonly string[]): string[] => chosen.filter((name) => /\bleft-?\s?overs?\b/i.test(name))

export const SOURCE_LABEL = 'Write new recipes with Apple Intelligence'
export const SOURCE_HINT =
  'It writes a recipe from what you choose in What can I make? It works on this device, and nothing is sent. It can make mistakes, so OpenSlate checks each recipe against your food settings, and you read it before you save it.'
export const SOURCE_PIN_ON = 'PIN to turn on new recipes with AI'
export const SOURCE_PIN_OFF = 'PIN to turn off new recipes with AI'

/** Why the switch is not there, on a device that can have the model. */
export function sourceExplained(model: AppleTextModel): string | null {
  if (model === 'not_enabled') return 'Turn on Apple Intelligence in the Settings app to write new recipes here.'
  if (model === 'not_ready') return 'Apple Intelligence is still being prepared on this device. After that it can write new recipes here.'
  return null
}
