import { describe, expect, it } from 'vitest'
import {
  addLabel, applyExisting, candidateToValues, canAdd, dayLabel, daysWithEdited, duplicateKey, existingKeys, itemsFromCandidates, selectedItems, setAllChecked, toggleItem,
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
  it('ends a timed event with no end an hour after it starts, as the event form does, so the form can save it', () => {
    expect(candidateToValues(cand()).end_time).toBe('2026-03-05T19:30:00')
    expect(candidateToValues(cand({ startTime: '23:30' })).end_time).toBe('2026-03-06T00:30:00')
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
    // The row was never ticked by hand, so it follows the check again once it stops being a duplicate.
    const back = updateItemValues(edited, items[0].id, { ...items[0].values, title: 'Other' }, existing)
    expect(back[0]).toMatchObject({ duplicate: false, checked: true })
  })

  it('does not flip a row the person ticked while they type in its title', () => {
    const existing = existingKeys([{ title: 'Picture Day', start_time: '2026-03-05T18:30:00' }])
    const ticked = toggleItem(toggleItem(items, items[1].id), items[1].id)
    expect(ticked[1]).toMatchObject({ checked: true, userChecked: true })
    const typed = updateItemValues(ticked, items[1].id, { ...items[1].values, title: 'Picture Day' }, existing)
    expect(typed[1]).toMatchObject({ duplicate: true, checked: true })
    const unticked = toggleItem(items, items[0].id)
    expect(updateItemValues(unticked, items[0].id, { ...items[0].values, title: 'Other' }, new Set())[0].checked).toBe(false)
  })

  it('unticks a row whose title is cleared and will not tick it again', () => {
    const cleared = updateItemValues(items, items[0].id, { ...items[0].values, title: '  ' }, new Set())
    expect(cleared[0].checked).toBe(false)
    expect(toggleItem(cleared, items[0].id)[0].checked).toBe(false)
    expect(selectedItems(setAllChecked(cleared, true)).map((i) => i.id)).toEqual([items[1].id])
  })

  it('follows a new duplicate check when the calendar to add to changes', () => {
    const onDevice = existingKeys([{ title: 'PTA Meeting', start_time: '2026-03-05T18:30:00' }])
    const checked = applyExisting(items, onDevice)
    expect(checked.map((i) => [i.duplicate, i.checked])).toEqual([[true, false], [false, true]])
    expect(applyExisting(checked, new Set()).map((i) => [i.duplicate, i.checked])).toEqual([[false, true], [false, true]])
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

describe('dayLabel', () => {
  it('shows the year when the day is not within the next 12 months', () => {
    expect(dayLabel('2026-12-22', '2026-12-20')).not.toContain('2026')
    // January 2027 is in the next 12 months, so no year, and a day that passed shows its year.
    expect(dayLabel('2027-01-05', '2026-12-20')).not.toContain('2027')
    expect(dayLabel('2026-12-18', '2026-12-20')).toContain('2026')
    expect(dayLabel('2028-01-05', '2026-12-20')).toContain('2028')
    expect(dayLabel('2027-12-20', '2026-12-20')).toContain('2027')
    expect(dayLabel('2027-12-19', '2026-12-20')).not.toContain('2027')
  })
  it('shows the year for a day in the last year when today is early in the next', () => {
    expect(dayLabel('2026-12-28', '2027-01-02')).toContain('2026')
  })
})

describe('daysWithEdited', () => {
  it('adds the day an edited event moved to, once, in order', () => {
    expect(daysWithEdited(['2027-01-05', '2027-01-20'], { start_time: '2027-01-12T09:00:00' })).toEqual(['2027-01-05', '2027-01-12', '2027-01-20'])
    expect(daysWithEdited(['2027-01-05'], { start_time: '2027-01-05T09:00:00' })).toEqual(['2027-01-05'])
    expect(daysWithEdited(['2027-01-05'], { start_time: '' })).toEqual(['2027-01-05'])
  })
  it('lets the check mark a moved event as a duplicate once the new day is read', () => {
    const items = itemsFromCandidates([cand({ date: '2026-03-05' })], new Set())
    const moved = updateItemValues(items, items[0].id, { ...items[0].values, start_time: '2026-03-09T18:30:00' }, new Set())
    const days = daysWithEdited(['2026-03-05'], moved[0].values)
    expect(days).toContain('2026-03-09')
    const found = new Set([duplicateKey(moved[0].values.title, moved[0].values.start_time)])
    expect(applyExisting(moved, found)[0]).toMatchObject({ duplicate: true, checked: false })
  })
})

describe('canAdd', () => {
  const ready = { selected: 2, busy: false, checking: false, reminderPending: false }
  it('is on only when something is ticked and nothing is still loading', () => {
    expect(canAdd(ready)).toBe(true)
    expect(canAdd({ ...ready, selected: 0 })).toBe(false)
    expect(canAdd({ ...ready, busy: true })).toBe(false)
    expect(canAdd({ ...ready, checking: true })).toBe(false)
    expect(canAdd({ ...ready, reminderPending: true })).toBe(false)
  })
})
