import { describe, expect, it, vi } from 'vitest'
import { addBatch, finalValues, undoBatch, type AddDeps } from './add-batch'
import { itemsFromCandidates, setAllChecked, toggleItem } from './review'
import type { ImportCandidate } from './types'

const cand = (title: string): ImportCandidate => ({
  title, date: '2026-03-05', endDate: null, startTime: '18:30', endTime: null, allDay: false, location: null, source: title, warnings: [],
})

function deps(over: Partial<AddDeps> = {}): AddDeps & { calls: string[] } {
  const calls: string[] = []
  let n = 0
  return {
    calls,
    createLocal: vi.fn(async (v) => {
      calls.push(`local:${v.title}`)
      return `id${++n}`
    }),
    createDevice: vi.fn(async (cal, v) => {
      calls.push(`device:${cal}:${v.title}`)
      return `ek${++n}`
    }),
    deleteLocal: vi.fn(async (id) => void calls.push(`del-local:${id}`)),
    deleteDevice: vi.fn(async (cal, id) => void calls.push(`del-device:${cal}:${id}`)),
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
    expect(r.created).toEqual([{ kind: 'device', calendarId: 'cal-9', id: 'ek1', startTime: '2026-03-05T18:30:00', allDay: false }])
  })

  it('keeps going when one fails, and says which', async () => {
    const d = deps({
      createLocal: vi.fn(async (v) => {
        if (v.title === 'B') throw new Error('disk full')
        return `id-${v.title}`
      }),
    })
    const r = await addBatch(items, OPTS, d)
    expect(r.created.map((c) => (c.kind === 'local' ? c.id : ''))).toEqual(['id-A', 'id-C'])
    expect(r.failed).toEqual([{ title: 'B', message: 'disk full' }])
  })

  it('gives the batch members to events without their own, and keeps the ones set in the form', () => {
    const plain = items[0]
    expect(finalValues(plain, ['m1', 'm2'])).toMatchObject({ memberIds: ['m1', 'm2'], member_id: 'm1' })
    const own = { ...items[1], values: { ...items[1].values, memberIds: ['m3'] } }
    expect(finalValues(own, ['m1'])).toMatchObject({ memberIds: ['m3'], member_id: 'm3' })
    expect(finalValues(plain, [])).toMatchObject({ memberIds: [], member_id: null })
  })
})

describe('undoBatch', () => {
  it('deletes exactly what was created, from either place', async () => {
    const d = deps()
    const r = await undoBatch(
      [{ kind: 'local', id: 'a' }, { kind: 'device', calendarId: 'c', id: 'e', startTime: '2026-03-05T18:30:00', allDay: false }],
      d
    )
    expect(d.calls).toEqual(['del-local:a', 'del-device:c:e'])
    expect(r).toEqual({ removed: 2, failed: 0 })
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
