/** Every row of section 6 of docs/specs/recipe-ideas.md, as facts of the two devices it names. */
import { describe, expect, it } from 'vitest'
import { DEVICE_FACTS, ideaCapabilities, writerOf, type IdeaCapabilities, type IdeaFacts } from './capabilities'

/** iPad 6 on iPadOS 17.7: speech and Vision, no Apple model. */
const IPAD: IdeaFacts = { ...DEVICE_FACTS, speech: true, vision: true, visionGate: true, appleText: 'unsupported', mayUseAi: true, language: true }
/** iPhone 17 on iOS 27 with Apple Intelligence on. */
const IPHONE: IdeaFacts = { ...IPAD, appleText: 'available', recipeSource: 'apple', appleImage: true }
const KEY = { provider: 'anthropic', providerPhoto: true, labs: true, consent: true, recipeSource: 'provider' } as const

const rows: Array<[string, IdeaFacts, Partial<IdeaCapabilities>]> = [
  ['this build: nothing extra anywhere', DEVICE_FACTS, { speak: 'absent', photo: 'absent', newRecipe: 'absent', askAi: 'absent' }],
  ['iPad 6 without a key: no AI button, and no word about it in the settings', IPAD, { speak: 'show', photo: 'show', newRecipe: 'absent', askAi: 'absent', settingsRow: 'absent' }],
  ['a device without Apple Intelligence', { ...IPHONE, appleText: 'not_eligible' }, { newRecipe: 'absent', askAi: 'absent', settingsRow: 'absent' }],
  ['iPhone 17, and no parent turned it on', { ...IPHONE, recipeSource: 'off' }, { newRecipe: 'absent', askAi: 'absent', settingsRow: 'show' }],
  ['iPhone 17: all of it', IPHONE, { speak: 'show', photo: 'show', newRecipe: 'show', askAi: 'show', settingsRow: 'show' }],
  ['no recognition on the device: no Speak', { ...IPAD, speech: false }, { speak: 'absent' }],
  ['iPad, Vision did not pass the gate: no Photo', { ...IPAD, visionGate: false }, { photo: 'absent' }],
  ['iPad without Vision: the gate alone is not enough', { ...IPAD, vision: false }, { photo: 'absent' }],
  ["iPhone, Vision did not pass: Apple's model reads the photo", { ...IPHONE, visionGate: false }, { photo: 'show' }],
  ['iPad with a key: new recipe, Ask AI, and a photo even without the gate', { ...IPAD, ...KEY, visionGate: false }, { photo: 'show', newRecipe: 'show', askAi: 'show', settingsRow: 'show' }],
  ['a key, but nothing that reads a photo with it: no "Photo" button', { ...IPAD, ...KEY, visionGate: false, providerPhoto: false }, { photo: 'absent', newRecipe: 'show' }],
  ['a key without the Labs switch is not offered', { ...IPAD, ...KEY, labs: false, visionGate: false }, { photo: 'absent', newRecipe: 'absent', askAi: 'absent', settingsRow: 'absent' }],
  ['consent is asked at the first request, not before the button', { ...IPAD, ...KEY, consent: false }, { newRecipe: 'show', askAi: 'show' }],
  ['a child on a personal device: nothing that writes or sends', { ...IPHONE, mayUseAi: false }, { speak: 'show', photo: 'show', newRecipe: 'absent', askAi: 'absent', settingsRow: 'absent' }],
  ['a child may not send a photo to a provider', { ...IPAD, ...KEY, visionGate: false, mayUseAi: false }, { photo: 'absent' }],
  ['Apple Intelligence off: the settings say what to do', { ...IPHONE, appleText: 'not_enabled' }, { newRecipe: 'absent', askAi: 'absent', settingsRow: 'explain' }],
  ['the model is still being prepared', { ...IPHONE, appleText: 'not_ready' }, { newRecipe: 'absent', settingsRow: 'explain' }],
  ["a language Apple's model does not support", { ...IPHONE, language: false }, { newRecipe: 'absent', askAi: 'absent', settingsRow: 'absent' }],
  ['the same with a key: the provider writes', { ...IPHONE, ...KEY, language: false }, { newRecipe: 'show', newRecipeBy: 'anthropic', askAi: 'show' }],
  ['iPhone 17 with a key: both can be chosen, and the choice decides', { ...IPHONE, ...KEY, recipeSource: 'apple' }, { newRecipeBy: 'apple', writers: ['apple', 'anthropic'], settingsRow: 'show' }],
  ['the same, and the provider is chosen', { ...IPHONE, ...KEY }, { newRecipeBy: 'anthropic' }],
  ["Automatic: Apple's model comes first", { ...IPHONE, ...KEY, recipeSource: 'auto' }, { newRecipeBy: 'apple' }],
  ['Automatic without Apple Intelligence: the provider', { ...IPAD, ...KEY, recipeSource: 'auto' }, { newRecipe: 'show', newRecipeBy: 'anthropic' }],
  ['Automatic, and nobody is there', { ...IPAD, recipeSource: 'auto' }, { newRecipe: 'absent', newRecipeBy: null }],
  ['a key, but new recipes are off: Ask AI in Plan my week stays', { ...IPAD, ...KEY, recipeSource: 'off' }, { newRecipe: 'absent', askAi: 'show', settingsRow: 'show', writers: ['anthropic'] }],
  ['the provider is chosen, and its key is gone: Apple does not step in', { ...IPHONE, recipeSource: 'provider' }, { newRecipe: 'absent', writers: ['apple'] }],
  ["Apple's model is chosen and not there: the provider does not step in", { ...IPAD, ...KEY, recipeSource: 'apple' }, { newRecipe: 'absent', writers: ['anthropic'] }],
  ['a child with a key on the device', { ...IPHONE, ...KEY, mayUseAi: false }, { newRecipe: 'absent', newRecipeBy: null, askAi: 'absent', writers: [], settingsRow: 'absent' }],
]

describe('ideaCapabilities', () => {
  it.each(rows)('%s', (_name, facts, expected) => {
    expect(ideaCapabilities(facts)).toMatchObject(expected)
  })
})

describe('writerOf', () => {
  it.each([
    ['off', null, null, null],
    ['auto', 'apple', 'provider', 'apple'],
    ['apple', 'apple', null, 'apple'],
    ['provider', null, 'provider', 'provider'],
  ] as const)('%s: with Apple only %s, with a provider only %s, with both %s', (source, apple, provider, both) => {
    expect(writerOf(source, { apple: true, provider: false })).toBe(apple)
    expect(writerOf(source, { apple: false, provider: true })).toBe(provider)
    expect(writerOf(source, { apple: true, provider: true })).toBe(both)
    expect(writerOf(source, { apple: false, provider: false })).toBeNull()
  })
})
