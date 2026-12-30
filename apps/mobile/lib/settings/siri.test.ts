import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { siriAvailable, SIRI_PHRASES } from './siri'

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
