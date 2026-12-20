import { describe, expect, it } from 'vitest'
import { TOO_COMPLEX_MESSAGE } from './provider'
import { describeUpdateState, describeUpdated } from './relative-time'

const NOW = new Date('2026-12-10T12:00:00.000Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()
const MIN = 60_000

describe('R6.5 relative time wording', () => {
  it.each([
    [null, 'Not updated yet'],
    [ago(0), 'Updated just now'],
    [ago(44_000), 'Updated just now'],
    [ago(MIN), 'Updated 1 minute ago'],
    [ago(5 * MIN), 'Updated 5 minutes ago'],
    [ago(59 * MIN), 'Updated 59 minutes ago'],
    [ago(60 * MIN), 'Updated 1 hour ago'],
    [ago(5 * 60 * MIN), 'Updated 5 hours ago'],
    [ago(24 * 60 * MIN), 'Updated 1 day ago'],
    [ago(3 * 24 * 60 * MIN), 'Updated 3 days ago'],
  ])('%s', (iso, text) => {
    expect(describeUpdated(iso, NOW)).toBe(text)
  })

  it('a time in the future (clock changed) reads as just now', () => {
    expect(describeUpdated(new Date(NOW.getTime() + 10 * MIN).toISOString(), NOW)).toBe('Updated just now')
  })

  it('an unreadable value reads as not updated', () => {
    expect(describeUpdated('garbage', NOW)).toBe('Not updated yet')
  })
})

describe('R6 the state line of a subscription', () => {
  it('shows the error first, then when it last worked', () => {
    expect(describeUpdateState({ last_success_at: ago(5 * MIN), last_error: 'you appear to be offline' }, NOW)).toEqual({
      kind: 'error',
      text: "Couldn't update: you appear to be offline",
      detail: 'Updated 5 minutes ago',
    })
  })

  it('shows the update time when there is no error', () => {
    expect(describeUpdateState({ last_success_at: ago(5 * MIN), last_error: null }, NOW)).toEqual({ kind: 'ok', text: 'Updated 5 minutes ago', detail: null })
  })

  it('shows not updated yet for a new or restored subscription', () => {
    expect(describeUpdateState({ last_success_at: null, last_error: null }, NOW)).toEqual({ kind: 'never', text: 'Not updated yet', detail: null })
  })

  it('an error with no success has no detail', () => {
    expect(describeUpdateState({ last_success_at: null, last_error: 'not found' }, NOW)).toMatchObject({ kind: 'error', detail: null })
  })
})

describe('F3 a feed that is too complex', () => {
  it('says so in plain words and not as a failed update', () => {
    const state = describeUpdateState({ last_success_at: '2026-12-10T12:00:00.000Z', last_error: TOO_COMPLEX_MESSAGE }, new Date('2026-12-10T12:05:00.000Z'))
    expect(state.kind).toBe('error')
    expect(state.text).toMatch(/too complex/i)
    expect(state.text).not.toMatch(/couldn't update/i)
  })
})
