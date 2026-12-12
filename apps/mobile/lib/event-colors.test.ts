import { describe, expect, it } from 'vitest'
import {
  EVENT_COLOR_OPTIONS,
  eventColorName,
  eventColorOption,
  isEventColor,
  resolveEventColor,
} from './event-colors'
import { MEMBER_COLORS } from './member-colors'

describe('event color palette', () => {
  it('has one distinct spoken name for every member color', () => {
    expect(EVENT_COLOR_OPTIONS).toHaveLength(MEMBER_COLORS.length)
    expect(EVENT_COLOR_OPTIONS.map((o) => o.value)).toEqual([...MEMBER_COLORS])
    const names = EVENT_COLOR_OPTIONS.map((o) => o.name)
    expect(new Set(names).size).toBe(names.length)
    expect(names.every((n) => n.length > 0 && !n.startsWith('Color '))).toBe(true)
  })

  it('looks a color up case-insensitively and names unknown colors', () => {
    const first = EVENT_COLOR_OPTIONS[0]
    expect(eventColorOption(first.value.toLowerCase())).toBe(first)
    expect(eventColorName(first.value)).toBe(first.name)
    expect(eventColorName('#123456')).toBe('Custom color')
    expect(eventColorName(null)).toBe('Custom color')
  })

  it('accepts six-digit hex colors only', () => {
    expect(isEventColor('#AABBCC')).toBe(true)
    expect(isEventColor('#aabbcc')).toBe(true)
    expect(isEventColor(' #aabbcc ')).toBe(true)
    // Short and alpha forms are not read correctly by readableOnLoose (#ff0 got white text on yellow).
    expect(isEventColor('#abc')).toBe(false)
    expect(isEventColor('#ff0')).toBe(false)
    expect(isEventColor('#AABBCCDD')).toBe(false)
    expect(isEventColor('red')).toBe(false)
    expect(isEventColor('')).toBe(false)
    expect(isEventColor(null)).toBe(false)
    expect(isEventColor(undefined)).toBe(false)
  })
})

describe('resolveEventColor', () => {
  const own = EVENT_COLOR_OPTIONS[3].value
  const member = EVENT_COLOR_OPTIONS[5].value

  it('prefers the event color, then the member color, then the fallback', () => {
    expect(resolveEventColor({ color_override: own, members: { color: member } }, 'FB')).toBe(own)
    expect(resolveEventColor({ color_override: null, members: { color: member } }, 'FB')).toBe(member)
    expect(resolveEventColor({ color_override: undefined, members: { color: member } }, 'FB')).toBe(member)
    expect(resolveEventColor({ color_override: null, members: null }, 'FB')).toBe('FB')
    expect(resolveEventColor({}, 'FB')).toBe('FB')
    expect(resolveEventColor({ members: { color: null } }, 'FB')).toBe('FB')
  })

  it('falls back when the stored color is blank or not a color', () => {
    expect(resolveEventColor({ color_override: '', members: { color: member } }, 'FB')).toBe(member)
    expect(resolveEventColor({ color_override: 'nonsense', members: { color: member } }, 'FB')).toBe(member)
    expect(resolveEventColor({ color_override: ' ', members: null }, 'FB')).toBe('FB')
    expect(resolveEventColor({ color_override: '#ff0', members: { color: member } }, 'FB')).toBe(member)
  })
})
