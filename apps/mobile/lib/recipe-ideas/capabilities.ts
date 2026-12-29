/**
 * What this device can offer for recipe ideas (docs/specs/recipe-ideas.md, section 6). The one
 * place that decides it: screens do not look at the platform or the OS version, and a control
 * that cannot work is not shown. Pure.
 *
 * Internet is not a fact: the app has no reliable way to know. A provider's button is shown
 * without it, and its failure is a message that changes nothing.
 */

/** Apple's model on the device (`SystemLanguageModel.availability`); `unsupported` where the framework is missing. */
export type AppleTextModel = 'available' | 'unsupported' | 'not_eligible' | 'not_enabled' | 'not_ready'

export interface IdeaFacts {
  /** Speech recognition that stays on the device is there (PR 8). */
  speech: boolean
  /** Vision can label a photo (PR 9). */
  vision: boolean
  /** The labels passed the quality gate of 6.1. They did not (docs/research/fridge-photo), so nothing sets it. */
  visionGate: boolean
  appleText: AppleTextModel
  /** A parent turned it on: Settings, Recipe ideas (`ai.source`). */
  appleOn: boolean
  /** Apple's model can read a photo (iOS 27, PR 11). */
  appleImage: boolean
  /** A provider of the family's own has a key on this device (PR 12 and 13). */
  provider: boolean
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
  askAi: Shown
  /**
   * What writes new recipes: a row to choose, or a sentence that says what to do first. 'absent' for a device that
   * cannot have Apple's model, and for a child: nobody is told about something that will never be there.
   */
  settingsRow: 'show' | 'explain' | 'absent'
}

export function ideaCapabilities(facts: IdeaFacts): IdeaCapabilities {
  const shown = (yes: boolean): Shown => (yes ? 'show' : 'absent')
  const canWrite = facts.appleText === 'available' && facts.language
  const apple = canWrite && facts.appleOn
  const provider = facts.provider && facts.labs
  // Text that a model writes, and anything sent out, needs a parent (section 7).
  const writes = facts.mayUseAi && (apple || provider)
  const comes = facts.appleText === 'not_enabled' || facts.appleText === 'not_ready'
  return {
    speak: shown(facts.speech),
    photo: shown(facts.appleImage || (facts.vision && facts.visionGate) || (provider && facts.mayUseAi)),
    newRecipe: shown(writes),
    askAi: shown(writes),
    settingsRow: !facts.mayUseAi ? 'absent' : canWrite || facts.labs ? 'show' : comes ? 'explain' : 'absent',
  }
}

/**
 * What holds before anybody asked the device, and for what this build does not have yet: something that can read a photo,
 * and a provider (PR 13). hooks/useIdeaFacts.ts adds the speech recognition and the model that the device reports.
 */
export const DEVICE_FACTS: Readonly<IdeaFacts> = Object.freeze({
  speech: false,
  vision: false,
  visionGate: false,
  appleText: 'unsupported',
  appleOn: false,
  appleImage: false,
  provider: false,
  consent: false,
  labs: false,
  mayUseAi: false,
  language: false,
})
