/**
 * What this device can offer for recipe ideas (docs/specs/recipe-ideas.md, section 6). The one
 * place that decides it: screens do not look at the platform or the OS version, and a control
 * that cannot work is not shown. Pure.
 *
 * Internet is not a fact: the app has no reliable way to know. A provider's button is shown
 * without it, and its failure is a message that changes nothing.
 */

import type { Receiver } from '../ai/types'

/** Apple's model on the device (`SystemLanguageModel.availability`); `unsupported` where the framework is missing. */
export type AppleTextModel = 'available' | 'unsupported' | 'not_eligible' | 'not_enabled' | 'not_ready'

/** What a parent chose to write new recipes with: Settings, Recipe ideas (kv `ai.source`). */
export type RecipeSource = 'off' | 'auto' | 'apple' | 'provider'
/** Who writes a recipe: Apple's model on this device, or the provider with the family's own key. */
export type RecipeBy = 'apple' | 'provider'
/** The same with the provider itself, or with the family's own address. */
export type NamedWriter = 'apple' | Receiver

/**
 * Who writes, or null when nobody does. "Automatic" is Apple's model while it is available and the provider otherwise.
 * It says nothing about a request that failed: what stayed on the device must not go out without a tap (5.7).
 */
export function writerOf(source: RecipeSource, can: Readonly<Record<RecipeBy, boolean>>): RecipeBy | null {
  if (source === 'auto') return can.apple ? 'apple' : can.provider ? 'provider' : null
  return source !== 'off' && can[source] ? source : null
}

export interface IdeaFacts {
  /** Speech recognition that stays on the device is there (PR 8). */
  speech: boolean
  /** Vision can label a photo (PR 9). */
  vision: boolean
  /** The labels passed the quality gate of 6.1. They did not (docs/research/fridge-photo), so nothing sets it. */
  visionGate: boolean
  appleText: AppleTextModel
  recipeSource: RecipeSource
  /** Apple's model can read a photo (iOS 27, PR 11). */
  appleImage: boolean
  /** The provider whose key is on this device, or the own address with a model, or null (PR 12, 13 and 16). */
  provider: Receiver | null
  /** The chosen model of that provider reads photos, or its list of models does not say that it does not. */
  providerPhoto: boolean
  /** The family agreed to send data to that provider. It hides nothing: the consent sheet comes before the first request. */
  consent: boolean
  /** "AI with your own key" is on in Labs. */
  labs: boolean
  /** False for a child profile on a personal device. A shared display shows the buttons and asks for the PIN. */
  mayUseAi: boolean
  /** Apple's model supports the device's language. */
  language: boolean
}

export type Shown = 'show' | 'absent'

export interface IdeaCapabilities {
  speak: Shown
  photo: Shown
  newRecipe: Shown
  /** Who writes a new recipe. The panel says it before a request, and the request goes to nobody else. */
  newRecipeBy: NamedWriter | null
  askAi: Shown
  /** What a parent can choose to write new recipes with. */
  writers: readonly NamedWriter[]
  /**
   * What writes new recipes: a row to choose, or a sentence that says what to do first. 'absent' for a device that
   * can have neither Apple's model nor a provider, and for a child: nobody is told about something that is not there.
   */
  settingsRow: 'show' | 'explain' | 'absent'
}

/** Who may be asked to read a photo here: the family's own service, when its model can and this person may use AI. */
export const photoProviderOf = (facts: Pick<IdeaFacts, 'provider' | 'providerPhoto' | 'labs' | 'mayUseAi'>): IdeaFacts['provider'] =>
  facts.labs && facts.providerPhoto && facts.mayUseAi ? facts.provider : null

export function ideaCapabilities(facts: IdeaFacts): IdeaCapabilities {
  const shown = (yes: boolean): Shown => (yes ? 'show' : 'absent')
  const can = { apple: facts.appleText === 'available' && facts.language, provider: facts.provider !== null && facts.labs }
  // Text that a model writes, and anything sent out, needs a parent (section 7).
  const by = facts.mayUseAi ? writerOf(facts.recipeSource, can) : null
  const named = (w: RecipeBy) => (w === 'apple' ? w : facts.provider)
  const comes = facts.appleText === 'not_enabled' || facts.appleText === 'not_ready'
  return {
    speak: shown(facts.speech),
    photo: shown(facts.appleImage || (facts.vision && facts.visionGate) || photoProviderOf(facts) !== null),
    newRecipe: shown(by !== null),
    newRecipeBy: by && named(by),
    // The source is about new recipes only: Plan my week asks the provider whatever it is (5.6).
    askAi: shown(facts.mayUseAi && (can.provider || by !== null)),
    writers: facts.mayUseAi ? (['apple', 'provider'] as const).flatMap((w) => (can[w] ? (named(w) ?? []) : [])) : [],
    settingsRow: !facts.mayUseAi ? 'absent' : can.apple || can.provider ? 'show' : comes ? 'explain' : 'absent',
  }
}

/**
 * What holds before anybody asked the device, and for what this build does not have: something on the device that reads a photo.
 * hooks/useIdeaFacts.ts adds the speech recognition, the model that the device reports, and the provider.
 */
export const DEVICE_FACTS: Readonly<IdeaFacts> = Object.freeze({
  speech: false,
  vision: false,
  visionGate: false,
  appleText: 'unsupported',
  recipeSource: 'off',
  appleImage: false,
  provider: null,
  providerPhoto: false,
  consent: false,
  labs: false,
  mayUseAi: false,
  language: false,
})
