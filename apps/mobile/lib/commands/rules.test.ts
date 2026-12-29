/** Section 6 of docs/specs/smart-home.md, "Who may do what", row by row. A change of the table needs a change here. */
import { describe, expect, it } from 'vitest'
import { placeOf, RULES, ruleFor, type Action, type Place, type Verdict } from './rules'

type Row = [Action, unlocked: Verdict, locked: Verdict, homepod: Verdict, wall: Verdict]
const TABLE: Row[] = [
  ['grocery.add', 'allow', 'allow', 'allow', 'allow'],
  ['event.add', 'confirm', 'confirm', 'confirm', 'confirm'],
  ['grocery.read', 'allow', 'allow', 'allow', 'allow'],
  ['family.read', 'allow', 'setting', 'setting', 'allow'],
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

  it('tells the four places apart', () => {
    expect(at('personal', false, false)).toBe('unlocked')
    expect(at('personal', true, false)).toBe('locked')
    expect(at('personal', false, true)).toBe('homepod')
    expect(at('shared', false, false)).toBe('wall')
  })

  it('takes a HomePod for a HomePod, whatever device runs the request', () => {
    expect(at('personal', true, true)).toBe('homepod')
    expect(at('shared', false, true)).toBe('homepod')
  })

  it('takes a lock that is not known for a locked device', () => {
    expect(at('personal', null, false)).toBe('locked')
    expect(at('shared', null, false)).toBe('locked')
  })

  it('a wall display that is locked shows nothing, so it counts as locked', () => {
    expect(at('shared', true, false)).toBe('locked')
  })

  it('without a sign of a HomePod, a personal device gets the stricter rule and a wall display its own', () => {
    expect(at('personal', false, null)).toBe('homepod')
    expect(at('personal', true, null)).toBe('homepod')
    expect(at('shared', false, null)).toBe('wall')
  })
})

describe('ruleFor', () => {
  it('reads the table for the place', () => {
    expect(ruleFor('event.change', { mode: 'personal', locked: true, voiceOnly: false })).toBe('unlock')
    expect(ruleFor('grocery.add', { mode: 'personal', locked: null, voiceOnly: null })).toBe('allow')
  })

  it('the place that counts for an unknown one is never the milder', () => {
    // From the mildest to the strictest.
    const order: Verdict[] = ['allow', 'readBack', 'confirm', 'app', 'setting', 'unlock', 'phone', 'never']
    for (const row of Object.values(RULES)) {
      expect(order.indexOf(row.homepod)).toBeGreaterThanOrEqual(order.indexOf(row.locked))
      expect(order.indexOf(row.locked)).toBeGreaterThanOrEqual(order.indexOf(row.unlocked))
      expect(order.indexOf(row.locked)).toBeGreaterThanOrEqual(order.indexOf(row.wall))
    }
  })
})
