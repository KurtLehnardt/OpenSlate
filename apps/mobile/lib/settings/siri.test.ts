import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OWN_SHORTCUT_STEPS, siriAvailable, SIRI_PHRASES, siriPhrasesUncertain } from './siri'

const SWIFT = readFileSync(join(import.meta.dirname, '../../modules/openslate-commands/app-target/OpenSlateShortcuts.swift'), 'utf8')
/** The provider as a build without the test intent gets it, without comment lines: a commented-out phrase is not there. */
const RELEASED = SWIFT.replace(/^[ \t]*\/\/ test-intent:begin\n[\s\S]*?\/\/ test-intent:end\n/gm, '').replace(/^[ \t]*\/\/.*$/gm, '')
/** The phrases of each App Shortcut, as they are heard. */
const inSwift = [...RELEASED.matchAll(/phrases: \[([\s\S]*?)\]/g)].map((list) =>
  [...list[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1])
)

describe('the phrases for Siri', () => {
  it('on the settings page are those of the Swift file, in the same order', () => {
    expect(inSwift.map((phrases) => phrases.map((p) => p.replace('\\(.applicationName)', 'OpenSlate')))).toEqual(
      SIRI_PHRASES.map((group) => [...group.phrases])
    )
  })

  it('each name the app, several for each action, and there are at most ten actions', () => {
    for (const phrases of inSwift) {
      expect(phrases.length).toBeGreaterThanOrEqual(3)
      for (const phrase of phrases) expect(phrase).toContain('\\(.applicationName)')
    }
    expect(inSwift.length).toBeGreaterThan(0)
    expect(inSwift.length).toBeLessThanOrEqual(10)
  })
})

describe('the own shortcut for iOS 27', () => {
  const GROCERIES = readFileSync(join(import.meta.dirname, '../../modules/openslate-commands/app-target/GroceryIntents.swift'), 'utf8')
  const SUPPORT = readFileSync(join(import.meta.dirname, '../../../../docs/support.md'), 'utf8').replace(/\s+/g, ' ')

  it('names the action and its value as the Swift file does', () => {
    const add = /struct AddGroceriesIntent[\s\S]*?struct ReadGroceriesIntent/.exec(GROCERIES)![0]
    const title = /static let title: LocalizedStringResource = "([^"]+)"/.exec(add)![1]
    const value = /@Parameter\(title: "([^"]+)"/.exec(add)![1]
    expect(OWN_SHORTCUT_STEPS.join(' ')).toContain(`“${title}”`)
    expect(OWN_SHORTCUT_STEPS.join(' ')).toContain(`“${value}”`)
  })

  it('has the same steps on the support page', () => {
    for (const [index, step] of OWN_SHORTCUT_STEPS.entries()) expect(SUPPORT).toContain(`${index + 1}. ${step.replace(/[“”]/g, '"')}`)
  })

  it.each([
    ['27.0', true],
    ['27.3.1', true],
    ['28.1', true],
    ['26.4', false],
    ['17.0', false],
  ])('is shown on iOS %s: %s', (version, shown) => {
    expect(siriPhrasesUncertain(version)).toBe(shown)
  })
})

describe('where Siri is offered', () => {
  it.each([
    ['ios', '17.0', true],
    ['ios', '17.7.2', true],
    ['ios', '27.0', true],
    ['ios', '16.7', false],
    ['ios', '15.1', false],
    ['android', 35, false],
    ['web', '', false],
  ])('%s %s: %s', (os, version, offered) => {
    expect(siriAvailable(os, version)).toBe(offered)
  })
})
