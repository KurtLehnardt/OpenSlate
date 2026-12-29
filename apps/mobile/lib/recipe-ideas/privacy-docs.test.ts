/**
 * The privacy documents are true for a build in which somebody can speak ingredients (issue #518): what the app asks
 * for, that speech stays on the device, and that nothing is stored. The times are read from the code.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { sourceLabel } from './new-recipe-words'
import { FIRST_WORD_MS, LIMIT_MS, SILENCE_MS } from './listening'

const repo = join(import.meta.dirname, '../../../..')
const read = (p: string) => readFileSync(join(repo, p), 'utf8')

describe('privacy documents: speaking ingredients', () => {
  const policy = read('PRIVACY.md')
  const part1 = policy.slice(policy.indexOf('## Part 1'), policy.indexOf('## Part 2: the web app\n'))
  const safety = read('apps/mobile/store/data-safety.md')
  const label = read('apps/mobile/store/app-privacy.md')
  const review = read('apps/mobile/store/review-notes.md')

  it('the build has the feature, so the documents may not deny it', () => {
    expect(existsSync(join(repo, 'apps/mobile/modules/openslate-speech/ios/OpenSlateSpeechModule.swift'))).toBe(true)
    expect(read('apps/mobile/app.config.ts')).toContain('NSSpeechRecognitionUsageDescription')
    for (const text of [policy, safety, label, review]) {
      expect(text).not.toMatch(/microphone is (not|never) used|does not use your [^.]*microphone/i)
    }
  })

  it('PRIVACY.md: both permissions, when they are asked for, and that speech stays on the device', () => {
    expect(part1).toMatch(/\| Microphone \|[^|]*\| Only after you tap "Speak"/)
    expect(part1).toMatch(/\| Speech recognition \|[^|]*on the device only \|/)
    expect(part1).toMatch(/recognition \*\*on this device only\*\*/)
    expect(part1).toMatch(/its question may say that speech data is sent to Apple\.[^.]*fixed sentence of iOS/)
    expect(part1).toMatch(/The sound is never recorded or stored\. The words are held in memory only and are never written to a log\./)
    expect(part1).toMatch(/\*\*Ingredients you speak \(What can I make\?\):\*\* nothing is stored/)
    expect(part1).toMatch(/it changes neither the pantry nor your food settings/)
  })

  it('PRIVACY.md and data-safety.md name the times of the code', () => {
    expect(part1).toContain(`after ${SILENCE_MS / 1000} seconds without a new word (${FIRST_WORD_MS / 1000} seconds if you have said nothing yet), after ${LIMIT_MS / 1000} seconds`)
    expect(safety).toContain(`after ${SILENCE_MS / 1000} seconds of silence, after ${LIMIT_MS / 1000} seconds`)
  })

  it('keeps the docs copy identical to PRIVACY.md', () => {
    expect(read('docs/privacy-policy.md')).toBe(policy)
  })

  it('the store answers: on the device, and nothing to declare', () => {
    expect(safety).toMatch(/\*\*Microphone and speech recognition \(iOS only\):\*\*[^\n]*requiresOnDeviceRecognition = true/)
    expect(safety).toMatch(/- \*\*Speaking ingredients\.\*\* No network request[^\n]*Nothing to declare\./)
    expect(label).toMatch(/\| Speech, while the user says which ingredients they have[^\n]*Never transmitted/)
    expect(label).not.toMatch(/\| \*\*Audio Data\*\* \|/)
    expect(review).toMatch(/Microphone and Speech Recognition \(only after tapping Speak/)
    // App Store Connect takes 4,000 characters.
    expect(review.split('```')[1].length).toBeLessThan(4000)
  })
})

// What the documents say about Apple's model has to fit the build that goes to the store: `off` is the setting of the
// production profile in eas.json. A reviewer must not be sent to a switch that the store build does not have.
interface AppleTexts { notes: string; listing: string; readme: string; safety: string; label: string; policy: string }
const NAMES_MODEL = /Apple Intelligence|Apple's (on-device|language)? ?model/

const appleProblems = (t: AppleTexts, off: boolean): string[] => [
  NAMES_MODEL.test(t.notes) === off && 'review notes',
  off && NAMES_MODEL.test(t.listing) && 'listing',
  /^\|[^|\n]*recipes by Apple's on-device model[^|\n]*\| Not in the store build/m.test(t.readme) !== off && 'README',
  /\*\*Recipes by Apple's on-device model \(iOS only\)\.\*\* Not in the store build/.test(t.safety) !== off && 'data safety',
  /leaves out recipes by Apple's on-device model/.test(t.label) !== off && 'App Privacy',
  /\*\*Recipes written by Apple's model[^\n]*\*\*Not in the App Store version\*\*/.test(t.policy) !== off && 'PRIVACY.md',
].filter((x): x is string => typeof x === 'string')

describe("privacy documents: recipes by Apple's model on the device", () => {
  const policy = read('PRIVACY.md')
  const part1 = policy.slice(policy.indexOf('## Part 1'), policy.indexOf('## Part 2: the web app\n'))
  const store = (file: string) => read(`apps/mobile/store/${file}`)
  // The blocks between ``` are what is pasted into App Store Connect.
  const pasted = (file: string) => store(file).split('```').filter((_, i) => i % 2 === 1).join('\n')
  const off = /"EXPO_PUBLIC_OPENSLATE_AI": "off"/.test(read('apps/mobile/eas.json'))
  const texts: AppleTexts = {
    notes: pasted('review-notes.md'),
    listing: pasted('app-store-listing.md'),
    readme: store('README.md'),
    safety: store('data-safety.md'),
    label: store('app-privacy.md'),
    policy: part1,
  }

  it('fit the store build: no text names a switch that it does not have', () => {
    expect(texts.notes.length).toBeGreaterThan(1000)
    expect(appleProblems(texts, off)).toEqual([])
  })

  it('would be wrong as soon as the setting in eas.json or the review notes change alone', () => {
    expect(appleProblems(texts, !off)).toEqual(expect.arrayContaining(['review notes', 'README', 'data safety', 'App Privacy', 'PRIVACY.md']))
    const named = `Recipe ideas: a parent can turn on "${sourceLabel('apple')}".`
    expect(appleProblems({ ...texts, notes: named }, true)).toContain('review notes')
    expect(appleProblems({ ...texts, listing: named }, true)).toContain('listing')
  })

  it('PRIVACY.md: off by default, on the device only, what the model gets, and when a recipe is stored', () => {
    expect(existsSync(join(repo, 'apps/mobile/modules/openslate-foundation-models/ios/OnDeviceModel.swift'))).toBe(true)
    expect(part1).toMatch(/a parent can let Apple's language model write a new recipe \(off by default\)/)
    expect(part1).toMatch(/It does not use Apple's servers for this/)
    expect(part1).toMatch(/your family's diets and foods to leave out, and your wish/)
    expect(part1).toMatch(/held in memory only and are never written to a log/)
    expect(part1).toMatch(/stored only if you tap Save, and is then marked "Written by AI"/)
    expect(part1).toMatch(/The check can miss something/)
    expect(part1).toMatch(/a shared family display asks for the PIN every time/)
    expect(part1).toMatch(/No name or profile of a child is given to the model/)
  })
})
