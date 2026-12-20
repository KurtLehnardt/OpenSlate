import { describe, expect, it } from 'vitest'
import {
  addLabel, candidateToValues, duplicateKey, existingKeys, itemsFromCandidates, selectedItems, setAllChecked, toggleItem,
  updateItemValues, whenParts,
} from './review'
import type { ImportCandidate } from './types'

const cand = (over: Partial<ImportCandidate> = {}): ImportCandidate => ({
  title: 'PTA Meeting', date: '2026-03-05', endDate: null, startTime: '18:30', endTime: null, allDay: false,
  location: null, source: 'Mar 5 PTA Meeting 6:30 PM', warnings: [], ...over,
})

describe('candidateToValues', () => {
  it('writes wall-clock strings for a timed event', () => {
    expect(candidateToValues(cand({ endTime: '19:30', location: 'Gym' }))).toEqual({
      title: 'PTA Meeting', start_time: '2026-03-05T18:30:00', end_time: '2026-03-05T19:30:00', all_day: false, location: 'Gym',
    })
  })
  it('leaves the end open when the text gave none', () => {
    expect(candidateToValues(cand()).end_time).toBeNull()
  })
  it('runs an all-day event through the end of its last day, as the event form does', () => {
    expect(candidateToValues(cand({ allDay: true, startTime: null, endDate: '2026-03-13', date: '2026-03-09' }))).toMatchObject({
      start_time: '2026-03-09T00:00:00', end_time: '2026-03-13T23:59:59', all_day: true,
    })
  })
})

describe('itemsFromCandidates', () => {
  const existing = existingKeys([{ title: ' pta  meeting ', start_time: '2026-03-05T18:30:00' }])

  it('ticks everything but what is already on the calendar', () => {
    const items = itemsFromCandidates([cand(), cand({ title: 'Picture Day', allDay: true, startTime: null })], existing)
    expect(items.map((i) => [i.checked, i.duplicate])).toEqual([[false, true], [true, false]])
  })

  it('matches title and start only', () => {
    const items = itemsFromCandidates([cand({ startTime: '18:00' })], existing)
    expect(items[0].duplicate).toBe(false)
    expect(duplicateKey('A  B', 'x')).toBe(duplicateKey('a b', 'x'))
  })

  it('gives each row its own id', () => {
    const items = itemsFromCandidates([cand(), cand({ title: 'B' })], new Set())
    expect(new Set(items.map((i) => i.id)).size).toBe(2)
  })
})

describe('editing the review', () => {
  const none = new Set<string>()
  const items = itemsFromCandidates([cand(), cand({ title: 'Picture Day' })], none)

  it('toggles one row', () => {
    const next = toggleItem(items, items[0].id)
    expect(next.map((i) => i.checked)).toEqual([false, true])
    expect(items[0].checked).toBe(true)
  })

  it('selects all and none', () => {
    expect(selectedItems(setAllChecked(items, false))).toEqual([])
    expect(selectedItems(setAllChecked(items, true))).toHaveLength(2)
  })

  it('checks an edited row against the calendar again', () => {
    const existing = existingKeys([{ title: 'Picture Day', start_time: '2026-03-06T00:00:00' }])
    const edited = updateItemValues(items, items[0].id, { ...items[0].values, title: 'Picture Day', start_time: '2026-03-06T00:00:00' }, existing)
    expect(edited[0]).toMatchObject({ duplicate: true, checked: false })
    const back = updateItemValues(edited, items[0].id, { ...items[0].values, title: 'Other' }, existing)
    expect(back[0]).toMatchObject({ duplicate: false, checked: false })
  })
})

describe('addLabel', () => {
  it('counts', () => {
    expect(addLabel(0)).toBe('Add events')
    expect(addLabel(1)).toBe('Add 1 event')
    expect(addLabel(12)).toBe('Add 12 events')
  })
})

describe('whenParts', () => {
  it('splits dates and times for the screen to format', () => {
    expect(whenParts(candidateToValues(cand({ endTime: '19:30' })))).toEqual({
      date: '2026-03-05', endDate: null, start: '18:30', end: '19:30', allDay: false,
    })
    expect(whenParts(candidateToValues(cand({ allDay: true, startTime: null, endDate: '2026-03-07' })))).toMatchObject({
      endDate: '2026-03-07', allDay: true, start: null,
    })
  })
})
