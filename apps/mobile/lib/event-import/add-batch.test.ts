import { describe, expect, it, vi } from 'vitest'
import { addBatch, finalValues, undoBatch, type AddDeps } from './add-batch'
import { itemsFromCandidates, setAllChecked, toggleItem } from './review'
import type { ReviewValues } from './review'
import type { ImportCandidate } from './types'

const cand = (title: string): ImportCandidate => ({
  title, date: '2026-03-05', endDate: null, startTime: '18:30', endTime: null, allDay: false, location: null, source: title, warnings: [],
})

function deps(over: Partial<AddDeps> = {}): AddDeps & { calls: string[] } {
  const calls: string[] = []
  let n = 0
  return {
    calls,
    createLocalBatch: vi.fn(async (list: ReviewValues[]) => {
      return list.map((v) => {
        calls.push(`local:${v.title}`)
        return `id${++n}`
      })
    }),
    createDevice: vi.fn(async (cal, v) => {
      calls.push(`device:${cal}:${v.title}`)
      return `ek${++n}`
    }),
    deleteLocal: vi.fn(async (id) => void calls.push(`del-local:${id}`)),
    deleteDevice: vi.fn(async (cal, id, start, allDay, recurring) => void calls.push(`del-device:${cal}:${id}:${start}:${allDay}:${recurring}`)),
    ...over,
  }
}

const OPTS = { calendarId: 'local', localTarget: 'local', memberIds: ['m1'] }

describe('addBatch', () => {
  const items = itemsFromCandidates([cand('A'), cand('B'), cand('C')], new Set())

  it('writes nothing until it is called', () => {
    const d = deps()
    itemsFromCandidates([cand('A')], new Set())
    expect(d.calls).toEqual([])
  })

  it('adds only the ticked items, in order, to OpenSlate', async () => {
    const d = deps()
    const r = await addBatch(toggleItem(items, items[1].id), OPTS, d)
    expect(d.calls).toEqual(['local:A', 'local:C'])
    expect(r.created).toEqual([{ kind: 'local', id: 'id1' }, { kind: 'local', id: 'id2' }])
    expect(r.failed).toEqual([])
  })

  it('adds nothing when nothing is ticked', async () => {
    const d = deps()
    const r = await addBatch(setAllChecked(items, false), OPTS, d)
    expect(d.calls).toEqual([])
    expect(r.created).toEqual([])
  })

  it('sends a device calendar choice through the device writer', async () => {
    const d = deps()
    const r = await addBatch(items.slice(0, 1), { ...OPTS, calendarId: 'cal-9' }, d)
    expect(d.calls).toEqual(['device:cal-9:A'])
    expect(r.created).toEqual([{ kind: 'device', calendarId: 'cal-9', id: 'ek1', startTime: '2026-03-05T18:30:00', allDay: false, recurring: false }])
  })

  it('saves a batch for OpenSlate in one call, so it is all or nothing', async () => {
    const d = deps()
    await addBatch(items, OPTS, d)
    expect(d.createLocalBatch).toHaveBeenCalledTimes(1)
    expect(vi.mocked(d.createLocalBatch).mock.calls[0][0].map((v) => v.title)).toEqual(['A', 'B', 'C'])
  })

  it('adds nothing and reports every event when the OpenSlate batch fails', async () => {
    const d = deps({ createLocalBatch: vi.fn(async () => { throw new Error('disk full') }) })
    const r = await addBatch(items, OPTS, d)
    expect(r.created).toEqual([])
    expect(r.failed.map((f) => f.title)).toEqual(['A', 'B', 'C'])
    expect(r.failed[0].message).toBe('disk full')
  })

  it('keeps going on a device calendar when one fails, and says which', async () => {
    const d = deps({
      createDevice: vi.fn(async (_cal, v) => {
        if (v.title === 'B') throw new Error('calendar is read only')
        return `ek-${v.title}`
      }),
    })
    const r = await addBatch(items, { ...OPTS, calendarId: 'cal-9' }, d)
    expect(r.created.map((c) => (c.kind === 'device' ? c.id : ''))).toEqual(['ek-A', 'ek-C'])
    expect(r.failed).toEqual([{ title: 'B', message: 'calendar is read only' }])
  })

  it('notes that a device event repeats, so Undo can remove every repeat', async () => {
    const d = deps()
    const repeating = [{ ...items[0], values: { ...items[0].values, recurrence_rule: 'FREQ=WEEKLY' } }]
    const r = await addBatch(repeating, { ...OPTS, calendarId: 'cal-9' }, d)
    expect(r.created[0]).toMatchObject({ kind: 'device', recurring: true })
  })

  it('gives the batch members to events without their own, and keeps the ones set in the form', () => {
    const plain = items[0]
    expect(finalValues(plain, ['m1', 'm2'])).toMatchObject({ memberIds: ['m1', 'm2'], member_id: 'm1' })
    const own = { ...items[1], values: { ...items[1].values, memberIds: ['m3'] } }
    expect(finalValues(own, ['m1'])).toMatchObject({ memberIds: ['m3'], member_id: 'm3' })
    expect(finalValues(plain, [])).toMatchObject({ memberIds: [], member_id: null })
  })

  it('applies the Settings reminder unless the form set one, and keeps "None"', () => {
    const plain = items[0]
    expect(finalValues(plain, [], 30).reminder_minutes).toBe(30)
    expect(finalValues(plain, [], null).reminder_minutes).toBeNull()
    expect(finalValues({ ...plain, values: { ...plain.values, reminder_minutes: 10 } }, [], 30).reminder_minutes).toBe(10)
    expect(finalValues({ ...plain, values: { ...plain.values, reminder_minutes: 0 } }, [], 30).reminder_minutes).toBeNull()
  })

  it('puts the Settings reminder on what it saves', async () => {
    const d = deps()
    await addBatch(items.slice(0, 1), { ...OPTS, defaultReminderMinutes: 15 }, d)
    expect(vi.mocked(d.createLocalBatch).mock.calls[0][0][0].reminder_minutes).toBe(15)
  })

  it('never saves an event with no title', async () => {
    const d = deps()
    const blank = toggleItem(itemsFromCandidates([cand('')], new Set()), 'import-0')
    expect(blank[0].checked).toBe(false)
    await addBatch(blank, OPTS, d)
    expect(d.calls).toEqual([])
  })
})

describe('undoBatch', () => {
  it('deletes exactly what was created, from either place', async () => {
    const d = deps()
    const r = await undoBatch(
      [{ kind: 'local', id: 'a' }, { kind: 'device', calendarId: 'c', id: 'e', startTime: '2026-03-05T18:30:00', allDay: false, recurring: false }],
      d
    )
    expect(d.calls).toEqual(['del-local:a', 'del-device:c:e:2026-03-05T18:30:00:false:false'])
    expect(r).toEqual({ removed: 2, failed: 0 })
  })

  it('removes a repeating device event from its first start, as a repeat', async () => {
    const d = deps()
    await undoBatch([{ kind: 'device', calendarId: 'c', id: 'e', startTime: '2026-03-05T18:30:00', allDay: false, recurring: true }], d)
    expect(d.deleteDevice).toHaveBeenCalledWith('c', 'e', '2026-03-05T18:30:00', false, true)
  })

  it('counts a failed delete and keeps going', async () => {
    const d = deps({
      deleteLocal: vi.fn(async (id) => {
        if (id === 'a') throw new Error('gone')
      }),
    })
    const r = await undoBatch([{ kind: 'local', id: 'a' }, { kind: 'local', id: 'b' }], d)
    expect(r).toEqual({ removed: 1, failed: 1 })
  })
})
