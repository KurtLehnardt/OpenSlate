import { describe, expect, it } from 'vitest'
import { loadExternalEvents } from './collect'
import type { ExternalEvent, ExternalEventProvider, ExternalSourceKind } from './types'

const RANGE = { start: new Date('2026-12-01T00:00:00Z'), end: new Date('2026-12-08T00:00:00Z') }
const ev = (kind: ExternalSourceKind, id: string, start: string): ExternalEvent => ({
  key: `${kind}:s:${id}:${start}`,
  sourceKind: kind,
  sourceId: 's',
  sourceName: 'S',
  eventId: id,
  title: id,
  start: new Date(start),
  end: new Date(start),
  allDay: false,
  location: null,
  notes: null,
  color: null,
  memberIds: [],
  readOnly: true,
})
const provider = (kind: ExternalSourceKind, events: ExternalEvent[] | Error): ExternalEventProvider => ({
  kind,
  list: async () => {
    if (events instanceof Error) throw events
    return events
  },
})

describe('R5 merging providers', () => {
  it('merges every provider and sorts by start, then key', async () => {
    const out = await loadExternalEvents(
      [provider('device', [ev('device', 'b', '2026-12-03T10:00:00Z')]), provider('ics', [ev('ics', 'a', '2026-12-02T10:00:00Z'), ev('ics', 'c', '2026-12-03T10:00:00Z')])],
      RANGE
    )
    expect(out.events.map((e) => e.eventId)).toEqual(['a', 'b', 'c'])
    expect(out.failed).toEqual([])
  })

  it('a failing provider does not take the others down, and is reported', async () => {
    const out = await loadExternalEvents([provider('device', new Error('permission denied')), provider('ics', [ev('ics', 'a', '2026-12-02T10:00:00Z')])], RANGE)
    expect(out.events.map((e) => e.eventId)).toEqual(['a'])
    expect(out.failed).toEqual(['device'])
  })

  it('passes the window to every provider and drops anything outside it', async () => {
    const seen: unknown[] = []
    const p: ExternalEventProvider = {
      kind: 'ics',
      list: async (r) => {
        seen.push(r)
        return [ev('ics', 'in', '2026-12-02T10:00:00Z'), ev('ics', 'out', '2027-01-02T10:00:00Z')]
      },
    }
    const out = await loadExternalEvents([p], RANGE)
    expect(seen).toEqual([RANGE])
    expect(out.events.map((e) => e.eventId)).toEqual(['in'])
  })

  it('no providers means no events', async () => {
    expect(await loadExternalEvents([], RANGE)).toEqual({ events: [], failed: [] })
  })
})
