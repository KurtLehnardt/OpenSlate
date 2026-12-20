import { describe, expect, it, vi } from 'vitest'
import type { ExternalEvent, ExternalEventProvider } from './types'
import { collectEvents, mergeExternalEvents } from './merge'

function ev(over: Partial<ExternalEvent> & { key: string; start: Date }): ExternalEvent {
  return {
    sourceKind: 'device',
    sourceId: 'cal',
    sourceName: 'Cal',
    eventId: over.key,
    title: over.key,
    end: new Date(over.start.getTime() + 3600_000),
    allDay: false,
    location: null,
    notes: null,
    color: null,
    memberIds: [],
    readOnly: false,
    ...over,
  }
}

const range = { start: new Date('2026-12-01T00:00:00Z'), end: new Date('2026-12-31T00:00:00Z') }

describe('mergeExternalEvents (R4.1, R4.3)', () => {
  it('sorts by start, then by key', () => {
    const a = ev({ key: 'b', start: new Date('2026-12-02T10:00:00Z') })
    const b = ev({ key: 'a', start: new Date('2026-12-02T10:00:00Z') })
    const c = ev({ key: 'c', start: new Date('2026-12-01T10:00:00Z') })
    expect(mergeExternalEvents([[a], [b, c]]).map((e) => e.key)).toEqual(['c', 'a', 'b'])
  })

  it('drops a repeated key and keeps the first', () => {
    const a = ev({ key: 'same', start: new Date('2026-12-02T10:00:00Z'), title: 'first' })
    const b = ev({ key: 'same', start: new Date('2026-12-02T10:00:00Z'), title: 'second' })
    const out = mergeExternalEvents([[a], [b]])
    expect(out).toHaveLength(1)
    expect(out[0].title).toBe('first')
  })

  it('returns an empty list for no providers', () => {
    expect(mergeExternalEvents([])).toEqual([])
  })
})

describe('collectEvents (R4.9)', () => {
  it('merges the events of every provider', async () => {
    const p1: ExternalEventProvider = { kind: 'device', list: async () => [ev({ key: 'x', start: new Date('2026-12-03T00:00:00Z') })] }
    const p2: ExternalEventProvider = { kind: 'ics', list: async () => [ev({ key: 'y', start: new Date('2026-12-02T00:00:00Z'), sourceKind: 'ics' })] }
    expect((await collectEvents([p1, p2], range)).map((e) => e.key)).toEqual(['y', 'x'])
  })

  it('still returns the other providers events when one provider throws, and reports it', async () => {
    const good: ExternalEventProvider = { kind: 'ics', list: async () => [ev({ key: 'ok', start: new Date('2026-12-02T00:00:00Z') })] }
    const bad: ExternalEventProvider = { kind: 'device', list: async () => { throw new Error('EventKit down') } }
    const onError = vi.fn()
    expect((await collectEvents([bad, good], range, onError)).map((e) => e.key)).toEqual(['ok'])
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0]).toBe('device')
  })

  it('passes the range to each provider', async () => {
    const list = vi.fn(async () => [])
    await collectEvents([{ kind: 'device', list }], range)
    expect(list).toHaveBeenCalledWith(range)
  })
})
