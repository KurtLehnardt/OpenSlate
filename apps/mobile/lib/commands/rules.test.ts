/** Section 6 of docs/specs/smart-home.md, "Who may do what", row by row. A change of the table needs a change here. */
import { describe, expect, it } from 'vitest'
import { placeOf, RULES, ruleFor, type Action, type Place, type Verdict } from './rules'

type Row = [Action, unlocked: Verdict, locked: Verdict, homepod: Verdict, wall: Verdict]
const TABLE: Row[] = [
  ['grocery.add', 'allow', 'allow', 'allow', 'allow'],
  ['event.add', 'confirm', 'confirm', 'confirm', 'confirm'],
  ['grocery.read', 'allow', 'allow', 'allow', 'allow'],
  ['family.read', 'allow', 'setting', 'setting', 'allow'],
  ['chore.done', 'allow', 'allow', 'allow', 'allow'],
  ['event.change', 'readBack', 'unlock', 'phone', 'readBack'],
  ['delete', 'confirm', 'unlock', 'phone', 'confirm'],
  ['delete.pin', 'app', 'unlock', 'phone', 'app'],
  ['everyone', 'never', 'never', 'never', 'never'],
]
const PLACES: Place[] = ['unlocked', 'locked', 'homepod', 'wall']

describe('the rules table', () => {
  it('has the rows of the specification and no other', () => {
    expect(Object.keys(RULES).sort()).toEqual(TABLE.map(([action]) => action).sort())
  })

  it.each(TABLE)('%s: unlocked %s, locked %s, HomePod %s, wall %s', (action, ...verdicts) => {
    expect(PLACES.map((place) => RULES[action][place])).toEqual(verdicts)
  })
})

describe('placeOf', () => {
  const at = (mode: 'shared' | 'personal', locked: boolean | null, voiceOnly: boolean | null) => placeOf({ mode, locked, voiceOnly })

  it('an unlocked device is in use, whatever speaker asked', () => {
    for (const voiceOnly of [true, false, null]) {
      expect(at('personal', false, voiceOnly)).toBe('unlocked')
      expect(at('shared', false, voiceOnly)).toBe('wall')
    }
  })

  it('a locked device is locked, and a lock that is not known counts as one', () => {
    for (const mode of ['personal', 'shared'] as const) {
      for (const locked of [true, null]) {
        expect(at(mode, locked, false)).toBe('locked')
        expect(at(mode, locked, null)).toBe('locked')
        expect(at(mode, locked, true)).toBe('homepod')
      }
    }
  })
})

describe('ruleFor', () => {
  it('reads the table for the place', () => {
    expect(ruleFor('event.change', { mode: 'personal', locked: true, voiceOnly: false })).toBe('unlock')
    expect(ruleFor('grocery.add', { mode: 'personal', locked: null, voiceOnly: null })).toBe('allow')
  })

  it('the calendar and dinner: said by an unlocked device, by the setting on a locked one', () => {
    for (const mode of ['personal', 'shared'] as const) {
      for (const voiceOnly of [true, false, null]) {
        expect(ruleFor('family.read', { mode, locked: false, voiceOnly })).toBe('allow')
        expect(ruleFor('family.read', { mode, locked: true, voiceOnly })).toBe('setting')
        expect(ruleFor('family.read', { mode, locked: null, voiceOnly })).toBe('setting')
      }
    }
  })

  it('a change or a delete is never a plain yes, also at the wall when nobody knows which speaker asked', () => {
    const wall = { mode: 'shared', locked: false, voiceOnly: null } as const
    expect((['event.change', 'delete', 'delete.pin'] as const).map((a) => ruleFor(a, wall))).toEqual(['readBack', 'confirm', 'app'])
    for (const action of ['event.change', 'delete', 'delete.pin'] as const) expect(Object.values(RULES[action])).not.toContain('allow')
  })

  it('the place that counts for an unknown lock is never the milder', () => {
    // From the mildest to the strictest.
    const order: Verdict[] = ['allow', 'readBack', 'confirm', 'app', 'setting', 'unlock', 'phone', 'never']
    for (const row of Object.values(RULES)) {
      expect(order.indexOf(row.homepod)).toBeGreaterThanOrEqual(order.indexOf(row.locked))
      expect(order.indexOf(row.locked)).toBeGreaterThanOrEqual(order.indexOf(row.unlocked))
      expect(order.indexOf(row.locked)).toBeGreaterThanOrEqual(order.indexOf(row.wall))
    }
  })
})
