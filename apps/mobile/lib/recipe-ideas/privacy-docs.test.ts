/**
 * The privacy documents are true for a build in which somebody can speak ingredients (issue #518): what the app asks
 * for, that speech stays on the device, and that nothing is stored. The times are read from the code.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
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

  it('the store answers: on the device, not declared, and the label stays Data Not Collected', () => {
    expect(safety).toMatch(/\*\*Microphone and speech recognition \(iOS only\):\*\*[^\n]*requiresOnDeviceRecognition = true/)
    expect(safety).toMatch(/- \*\*Speaking ingredients\.\*\* No network request[^\n]*The answer stays "Data Not Collected"/)
    expect(label).toMatch(/\| Speech, while the user says which ingredients they have[^\n]*Never transmitted/)
    expect(label).toMatch(/\*\*Data Not Collected\*\*/)
    expect(review).toMatch(/Microphone and Speech Recognition \(only after tapping Speak/)
    // App Store Connect takes 4,000 characters.
    expect(review.split('```')[1].length).toBeLessThan(4000)
  })
})
