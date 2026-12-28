import { describe, expect, it } from 'vitest'
import type { ListeningState } from './listening'
import * as words from './speak-words'
import { hintsFrom, leftoverText, problemText, resultSpoken, resultText } from './speak-words'
import { splitSpoken } from './spoken'

const PROBLEMS: Array<Extract<ListeningState, { at: 'refused' | 'failed' }>> = [
  { at: 'refused', what: 'microphone', restricted: false },
  { at: 'refused', what: 'speech', restricted: false },
  { at: 'refused', what: 'speech', restricted: true },
  { at: 'refused', what: 'microphone', restricted: true },
  { at: 'failed', why: 'call' },
  { at: 'failed', why: 'dictation' },
  { at: 'failed', why: 'error' },
  { at: 'failed', why: 'covered' },
]

describe('the words of "Speak"', () => {
  it('name no kind of device and nobody', () => {
    const all = [...Object.values(words).flatMap((v) => (typeof v === 'string' ? [v as string] : [])), ...PROBLEMS.map((p) => problemText(p).text)]
    expect(all.length).toBeGreaterThan(8)
    for (const text of all) expect(text).not.toMatch(/iPad|iPhone|tablet|\bphone/i)
  })

  it('a refusal says which permission, and offers Settings only where they can help', () => {
    expect(problemText(PROBLEMS[0]).text).toContain('the microphone')
    expect(problemText(PROBLEMS[1]).text).toContain('speech recognition')
    expect(PROBLEMS.map((p) => problemText(p).settings)).toEqual([true, true, false, false, false, false, false, false])
    expect(new Set(PROBLEMS.map((p) => problemText(p).text)).size).toBe(PROBLEMS.length)
  })

  it('a result asks for a look, or says that there was none', () => {
    const say = (text: string) => resultText(text, splitSpoken(text))
    expect(say('eggs, no milk')).toBe('Is this right? Tap what is wrong.')
    expect(say('no milk')).toBe('Is this right? Tap what is wrong.')
    expect(say('that green stuff')).toBe('Is this right?')
    expect(say('')).toMatch(/^Nothing was heard/)
    expect(say('um well')).toMatch(/^No food name/)
  })

  it('VoiceOver hears all three groups', () => {
    const text = 'eggs, spinach, no milk, leftover rice, that green stuff'
    expect(resultSpoken(text, splitSpoken(text))).toBe(
      "Is this right? Tap what is wrong. Added: eggs, spinach and rice. You said you don't have: milk. Not understood: that green stuff.",
    )
    expect(leftoverText(splitSpoken(text))).toBe('Leftover: rice.')
    expect(leftoverText(splitSpoken('eggs'))).toBeNull()
  })

  it('hints are the most used short names, at most 100', () => {
    const known = new Map([
      ['a', { name: 'spinach', uses: 2 }],
      ['b', { name: 'eggs', uses: 9 }],
      ['c', { name: 'low sodium chicken broth powder', uses: 20 }],
      ['d', { name: 'beef 80/20', uses: 20 }],
    ])
    expect(hintsFrom(known)).toEqual(['eggs', 'spinach'])
    expect(hintsFrom(new Map(Array.from({ length: 300 }, (_, i) => [String(i), { name: `food ${'x'.repeat(i)}`, uses: i }])))).toHaveLength(100)
  })
})
