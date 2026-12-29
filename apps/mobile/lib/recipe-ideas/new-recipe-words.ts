/** The words of "New recipe" on "What can I make?" (docs/specs/recipe-ideas.md 5.5 and 5.7), and what a request is made of. Pure. */
import type { NamedRules } from '@skylite/shared'
import { AI_ERRORS } from '../ai/errors'
import { PROVIDERS } from '../ai/providers'
import type { ProviderId, WriterId } from '../ai/types'
import type { AppleTextModel, RecipeSource } from './capabilities'

export const NEW_RECIPE = 'New recipe from these'
export const WISH_LABEL = 'Anything else?'
export const WISH_EXAMPLE = 'For example: something warm, in one pan'
/** The most that lib/ai/payload.ts takes of a wish. */
export const MAX_WISH = 300
export const SEE_REQUEST = 'See exactly what is sent'
export const NO_REQUEST = `There is no request to show. ${AI_ERRORS.not_prepared}`
export const READY_TEXT = 'The recipe is ready. Read it before you cook.'
export const LEFT_APP_TEXT = 'OpenSlate was not open, so the recipe was not finished.'
const MAY_BE_BILLED = 'The request may still be billed.'
export const RULES_UNREADABLE = 'The family’s food settings cannot be read, so no recipe can be written.'
export const REQUEST_PIN_TITLE = 'PIN to write a recipe with AI'
/** The settings were changed after the panel was drawn, so what it says about the writer is not true any more. */
export const OTHER_WRITER = 'What writes new recipes has changed in the settings, so nothing was written.'

/** The words that depend on who writes. `sent` in the texts for an end: the request had left the device. */
export interface WriterWords {
  writtenBy: string
  writing: string
  /** What stands above the preview, or null when nothing is sent. */
  preview: string | null
  /** After Cancel. Null: there is nothing to say. */
  cancelled(sent: boolean): string | null
  leftApp(sent: boolean): string
  /** The writer ended the request, and nobody tapped Cancel. Null: there is nothing to say. */
  stopped: string | null
}

export function writerWords(by: WriterId): WriterWords {
  if (by === 'apple') {
    return {
      writtenBy: 'Written by Apple Intelligence on this device. Nothing is sent.',
      writing: 'Writing a recipe. This can take up to a minute.',
      preview: null,
      cancelled: () => null,
      leftApp: () => LEFT_APP_TEXT,
      stopped: null,
    }
  }
  const { product, company } = PROVIDERS[by as ProviderId]
  return {
    writtenBy: `Written by ${product}. The ingredients, your food settings and your wish are sent to ${company}, which bills your account.`,
    writing: `Asking ${product} for a recipe. This can take up to a minute.`,
    preview: `This is the whole text of the request to ${company}. The key, the name of the model and the form the answer must have are sent with it.`,
    cancelled: (sent) => (sent ? AI_ERRORS.cancelled : null),
    leftApp: (sent) => (sent ? `${LEFT_APP_TEXT} ${MAY_BE_BILLED}` : 'OpenSlate was not open, so nothing was sent.'),
    stopped: `AI is no longer set up on this device, so the request was stopped. ${MAY_BE_BILLED}`,
  }
}

/** What will be used and left out, one line each. */
export function usesLines(chosen: readonly string[], missing: readonly string[], { leaveOut, diets }: NamedRules): string[] {
  const line = (label: string, names: readonly string[]) => (names.length > 0 ? [`${label}: ${names.join(', ')}`] : [])
  return [...line('Uses', chosen), ...line('Without', missing), ...line('Leaves out', leaveOut), ...line('Has to be', diets)]
}

/** The chosen names that somebody wrote down as a leftover. */
export const leftoversOf = (chosen: readonly string[]): string[] => chosen.filter((name) => /\bleft-?\s?overs?\b/i.test(name))

const CHECKED = 'It can make mistakes, so OpenSlate checks each recipe against your food settings, and you read it before you save it.'
const nameOf = (by: WriterId) => (by === 'apple' ? 'Apple Intelligence' : PROVIDERS[by as ProviderId].product)

/** The switch, on a device where only one can write. */
export const sourceLabel = (by: WriterId): string => `Write new recipes with ${nameOf(by)}`
export const sourceHint = (by: WriterId): string =>
  by === 'apple'
    ? `It writes a recipe from what you choose in What can I make? It works on this device, and nothing is sent. ${CHECKED}`
    : `It writes a recipe from what you choose in What can I make? What you choose, your food settings and your wish are sent to ${PROVIDERS[by as ProviderId].company} with your own key, only when you ask for a recipe. ${CHECKED}`

export const SOURCE_TITLE = 'Write new recipes with'
export interface SourceChoice {
  source: RecipeSource
  label: string
  hint: string
}
/** The choice, on a device where Apple's model and a provider can write. */
export function sourceChoices(writers: readonly WriterId[]): SourceChoice[] {
  const provider = writers.find((w) => w !== 'apple')
  if (!provider) return []
  const { company, product } = PROVIDERS[provider as ProviderId]
  return [
    { source: 'auto', label: 'Automatic', hint: `Apple Intelligence while it is available, otherwise ${product}. The panel says which one before you ask.` },
    { source: 'apple', label: 'Apple Intelligence', hint: 'It works on this device, and nothing is sent.' },
    { source: 'provider', label: product, hint: `What you choose, your food settings and your wish are sent to ${company} with your own key, only when you ask for a recipe.` },
    { source: 'off', label: 'Off', hint: 'No new recipes.' },
  ]
}
export const SOURCE_CHECKED = 'AI can make mistakes, so OpenSlate checks each recipe against your food settings, and you read it before you save it.'
export const SOURCE_PIN_ON = 'PIN to turn on new recipes with AI'
export const SOURCE_PIN_OFF = 'PIN to turn off new recipes with AI'

/** Why the switch is not there, on a device that can have the model. */
export function sourceExplained(model: AppleTextModel): string | null {
  if (model === 'not_enabled') return 'Turn on Apple Intelligence in the Settings app to write new recipes here.'
  if (model === 'not_ready') return 'Apple Intelligence is still being prepared on this device. After that it can write new recipes here.'
  return null
}
