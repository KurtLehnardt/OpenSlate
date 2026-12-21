import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExternalEvent, ExternalEventProvider } from './types'
import { PROVIDER_TIMEOUT_MS, collectEvents, createMergeMemo, listFromProvider, mergeExternalEvents } from './merge'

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

describe('one provider cannot block the others (finding 8)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const device: ExternalEventProvider = {
    kind: 'device',
    list: async () => [ev({ key: 'dev', start: new Date('2026-12-02T00:00:00Z') })],
  }

  it('gives up on a provider that never answers and still returns the others', async () => {
    const hanging: ExternalEventProvider = { kind: 'ics', list: () => new Promise(() => {}) }
    const onError = vi.fn()
    const done = collectEvents([hanging, device], range, onError)
    await vi.advanceTimersByTimeAsync(PROVIDER_TIMEOUT_MS)
    expect((await done).map((e) => e.key)).toEqual(['dev'])
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0]).toBe('ics')
    expect(String(onError.mock.calls[0][1])).toMatch(/did not answer/)
  })

  it('waits for no provider before the timeout', async () => {
    const slow: ExternalEventProvider = {
      kind: 'ics',
      list: () => new Promise((resolve) => setTimeout(() => resolve([ev({ key: 'slow', start: new Date('2026-12-03T00:00:00Z') })]), 9_000)),
    }
    const done = collectEvents([slow, device], range)
    await vi.advanceTimersByTimeAsync(9_000)
    expect((await done).map((e) => e.key)).toEqual(['dev', 'slow'])
  })

  it('isolates a provider whose list throws synchronously', async () => {
    const throwing = {
      kind: 'ics',
      list: () => {
        throw new Error('sync boom')
      },
    } as unknown as ExternalEventProvider
    const onError = vi.fn()
    expect((await collectEvents([throwing, device], range, onError)).map((e) => e.key)).toEqual(['dev'])
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('rejects one provider that throws synchronously instead of throwing at the caller', async () => {
    const throwing = {
      kind: 'ics',
      list: () => {
        throw new Error('sync boom')
      },
    } as unknown as ExternalEventProvider
    await expect(listFromProvider(throwing, range)).rejects.toThrow('sync boom')
  })

  it('clears its timer when the provider answers', async () => {
    await listFromProvider(device, range)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('createMergeMemo (month change: no merge pass over unchanged lists)', () => {
  const a = [ev({ key: 'a', start: new Date('2026-12-02T10:00:00Z') })]
  const b = [ev({ key: 'b', start: new Date('2026-12-01T10:00:00Z') })]

  it('hands back the same array while every provider list is the same object (the placeholder lists of a month change)', () => {
    const merge = createMergeMemo()
    const first = merge([a, b])
    expect(first.map((e) => e.key)).toEqual(['b', 'a'])
    expect(merge([a, b])).toBe(first)
  })

  it('merges again when any provider list changes', () => {
    const merge = createMergeMemo()
    const first = merge([a, b])
    const nextA = [ev({ key: 'c', start: new Date('2027-01-02T10:00:00Z') })]
    const second = merge([nextA, b])
    expect(second).not.toBe(first)
    expect(second.map((e) => e.key)).toEqual(['b', 'c'])
  })

  it('treats a provider without data as empty, and no events at all as one shared empty array', () => {
    const merge = createMergeMemo()
    expect(merge([a, undefined]).map((e) => e.key)).toEqual(['a'])
    const empty = merge([undefined, undefined])
    expect(empty).toEqual([])
    expect(createMergeMemo()([[], undefined])).toBe(empty)
  })

  it('keeps one memo per instance', () => {
    const one = createMergeMemo()
    const two = createMergeMemo()
    expect(one([a, b])).not.toBe(two([a, b]))
  })
})
