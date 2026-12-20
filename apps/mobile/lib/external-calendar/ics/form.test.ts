import { describe, expect, it } from 'vitest'
import { EVENT_COLOR_OPTIONS } from '../../event-colors'
import {
  FEED_HELP,
  MAX_NAME_CHARS,
  MAX_SUBSCRIPTIONS,
  SECRET_ADDRESS_WARNING,
  deleteFlowReducer,
  memberSummary,
  nextFreeColor,
  resolveName,
  rowAccessibilityLabel,
  validateSubscribe,
} from './form'

describe('R1.1 to R1.3 / R1.7 / R1.8 validating the subscribe form', () => {
  const base = { url: 'webcal://example.com/c.ics', existingUrls: [] as string[] }

  it('accepts a good address and returns the stored form of it', () => {
    expect(validateSubscribe(base)).toEqual({ ok: true, url: 'https://example.com/c.ics', host: 'example.com' })
  })

  it('returns the address problem', () => {
    expect(validateSubscribe({ ...base, url: 'http://example.com/c.ics' })).toMatchObject({ ok: false, field: 'url', message: expect.stringContaining('Plain http://') })
    expect(validateSubscribe({ ...base, url: '' })).toMatchObject({ ok: false, field: 'url' })
  })

  it('refuses a calendar that is already followed', () => {
    expect(validateSubscribe({ ...base, existingUrls: ['https://example.com/c.ics'] })).toEqual({
      ok: false,
      field: 'url',
      message: 'You already follow this calendar.',
    })
  })

  it('refuses the 21st subscription', () => {
    const existing = Array.from({ length: MAX_SUBSCRIPTIONS }, (_, i) => `https://example.com/${i}.ics`)
    expect(MAX_SUBSCRIPTIONS).toBe(20)
    expect(validateSubscribe({ ...base, existingUrls: existing })).toMatchObject({ ok: false, field: 'url', message: expect.stringContaining('20') })
    expect(validateSubscribe({ ...base, existingUrls: existing.slice(1) })).toMatchObject({ ok: true })
  })
})

describe('R1.5 the name', () => {
  it('a typed name wins, trimmed and limited', () => {
    expect(resolveName({ typed: '  School  ', feedName: 'Other', host: 'example.com' })).toBe('School')
    expect(resolveName({ typed: 'x'.repeat(150), feedName: null, host: 'h' })).toHaveLength(MAX_NAME_CHARS)
  })

  it('falls back to the feed name, then the host, then a fixed name', () => {
    expect(resolveName({ typed: '  ', feedName: ' Team Feed ', host: 'example.com' })).toBe('Team Feed')
    expect(resolveName({ typed: '', feedName: null, host: 'example.com' })).toBe('example.com')
    expect(resolveName({ typed: '', feedName: '', host: '' })).toBe('Calendar')
  })
})

describe('R1 default colour', () => {
  it('is the first palette colour no subscription uses, then cycles', () => {
    const palette = EVENT_COLOR_OPTIONS.map((o) => o.value)
    expect(nextFreeColor([])).toBe(palette[0])
    expect(nextFreeColor([palette[0], palette[1]])).toBe(palette[2])
    expect(nextFreeColor([palette[0].toLowerCase()])).toBe(palette[1])
    expect(nextFreeColor([...palette, ...palette])).toBe(palette[0])
  })
})

describe('R1.6 members', () => {
  const members = [
    { id: 'a', name: 'Ann' },
    { id: 'b', name: 'Bo' },
  ]
  it('none means Family', () => {
    expect(memberSummary([], members)).toBe('Family')
    expect(memberSummary(['removed'], members)).toBe('Family')
  })
  it('lists the names of active members', () => {
    expect(memberSummary(['a'], members)).toBe('Ann')
    expect(memberSummary(['a', 'b', 'gone'], members)).toBe('Ann and Bo')
  })
})

describe('R1.9 / R8 the help text', () => {
  it('names both sources and warns that the address is a secret', () => {
    expect(FEED_HELP.google).toMatch(/Secret address in iCal format/)
    expect(FEED_HELP.icloud).toMatch(/Public Calendar/)
    expect(SECRET_ADDRESS_WARNING).toBe('Anyone who has this address can read the calendar. Do not share it.')
  })
})

describe('R7.5 the delete confirmation', () => {
  it('needs two steps and can be cancelled', () => {
    expect(deleteFlowReducer('idle', 'ask')).toEqual({ state: 'confirming', remove: false })
    expect(deleteFlowReducer('confirming', 'keep')).toEqual({ state: 'idle', remove: false })
    expect(deleteFlowReducer('confirming', 'confirm')).toEqual({ state: 'idle', remove: true })
  })

  it('confirm without asking first removes nothing', () => {
    expect(deleteFlowReducer('idle', 'confirm')).toEqual({ state: 'idle', remove: false })
  })
})

describe('R9.2 accessibility label of a row', () => {
  it('has name, host, on/off, people and the update state, and never an address', () => {
    const label = rowAccessibilityLabel({ name: 'School', host: 'example.com', enabled: true, stateText: 'Updated 5 minutes ago', members: 'Family' })
    expect(label).toBe('School, example.com, shown on the calendar, Family, Updated 5 minutes ago')
    expect(rowAccessibilityLabel({ name: 'School', host: 'example.com', enabled: false, stateText: "Couldn't update: not found", members: 'Ann' })).toBe(
      "School, example.com, hidden from the calendar, Ann, Couldn't update: not found"
    )
  })
})
