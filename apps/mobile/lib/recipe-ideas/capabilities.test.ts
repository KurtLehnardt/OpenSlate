/** Every row of section 6 of docs/specs/recipe-ideas.md, as facts of the two devices it names. */
import { describe, expect, it } from 'vitest'
import { DEVICE_FACTS, ideaCapabilities, type IdeaCapabilities, type IdeaFacts } from './capabilities'

/** iPad 6 on iPadOS 17.7: speech and Vision, no Apple model. */
const IPAD: IdeaFacts = { ...DEVICE_FACTS, speech: true, vision: true, visionGate: true, appleText: 'unsupported', mayUseAi: true, language: true }
/** iPhone 17 on iOS 27 with Apple Intelligence on. */
const IPHONE: IdeaFacts = { ...IPAD, appleText: 'available', appleOn: true, appleImage: true }
const KEY = { provider: true, labs: true, consent: true }

const rows: Array<[string, IdeaFacts, Partial<IdeaCapabilities>]> = [
  ['this build: nothing extra anywhere', DEVICE_FACTS, { speak: 'absent', photo: 'absent', newRecipe: 'absent', askAi: 'absent' }],
  ['iPad 6 without a key: no AI button, and no word about it in the settings', IPAD, { speak: 'show', photo: 'show', newRecipe: 'absent', askAi: 'absent', settingsRow: 'absent' }],
  ['a device without Apple Intelligence', { ...IPHONE, appleText: 'not_eligible' }, { newRecipe: 'absent', askAi: 'absent', settingsRow: 'absent' }],
  ['iPhone 17, and no parent turned it on', { ...IPHONE, appleOn: false }, { newRecipe: 'absent', askAi: 'absent', settingsRow: 'show' }],
  ['iPhone 17: all of it', IPHONE, { speak: 'show', photo: 'show', newRecipe: 'show', askAi: 'show', settingsRow: 'show' }],
  ['no recognition on the device: no Speak', { ...IPAD, speech: false }, { speak: 'absent' }],
  ['iPad, Vision did not pass the gate: no Photo', { ...IPAD, visionGate: false }, { photo: 'absent' }],
  ['iPad without Vision: the gate alone is not enough', { ...IPAD, vision: false }, { photo: 'absent' }],
  ["iPhone, Vision did not pass: Apple's model reads the photo", { ...IPHONE, visionGate: false }, { photo: 'show' }],
  ['iPad with a key: new recipe, Ask AI, and a photo even without the gate', { ...IPAD, ...KEY, visionGate: false }, { photo: 'show', newRecipe: 'show', askAi: 'show', settingsRow: 'show' }],
  ['a key without the Labs switch is not offered', { ...IPAD, ...KEY, labs: false, visionGate: false }, { photo: 'absent', newRecipe: 'absent', askAi: 'absent', settingsRow: 'absent' }],
  ['consent is asked at the first request, not before the button', { ...IPAD, ...KEY, consent: false }, { newRecipe: 'show', askAi: 'show' }],
  ['a child on a personal device: nothing that writes or sends', { ...IPHONE, mayUseAi: false }, { speak: 'show', photo: 'show', newRecipe: 'absent', askAi: 'absent', settingsRow: 'absent' }],
  ['a child may not send a photo to a provider', { ...IPAD, ...KEY, visionGate: false, mayUseAi: false }, { photo: 'absent' }],
  ['Apple Intelligence off: the settings say what to do', { ...IPHONE, appleText: 'not_enabled' }, { newRecipe: 'absent', askAi: 'absent', settingsRow: 'explain' }],
  ['the model is still being prepared', { ...IPHONE, appleText: 'not_ready' }, { newRecipe: 'absent', settingsRow: 'explain' }],
  ["a language Apple's model does not support", { ...IPHONE, language: false }, { newRecipe: 'absent', askAi: 'absent', settingsRow: 'absent' }],
  ['the same with a key: the provider writes', { ...IPHONE, ...KEY, language: false }, { newRecipe: 'show', askAi: 'show' }],
]

describe('ideaCapabilities', () => {
  it.each(rows)('%s', (_name, facts, expected) => {
    expect(ideaCapabilities(facts)).toMatchObject(expected)
  })
})
