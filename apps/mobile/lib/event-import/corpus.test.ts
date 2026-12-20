/**
 * Runs the parser over the synthetic corpus (corpus.json) and scores it.
 * Precision must be 1.0: an event nobody wrote down must never appear. Recall
 * is held at the level documented in docs/specs/event-import.md.
 */
import { describe, expect, it } from 'vitest'
import corpus from './corpus.json'
import { parseEvents } from './parse'
import type { ImportCandidate } from './types'

interface Expected {
  title: string
  date: string
  endDate?: string | null
  start?: string | null
  end?: string | null
  allDay: boolean
  location?: string
  deferred?: boolean
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

function key(e: { title: string; date: string; endDate?: string | null; start?: string | null; end?: string | null; allDay: boolean }): string {
  return [norm(e.title), e.date, e.endDate ?? '', e.start ?? '', e.end ?? '', e.allDay ? 'allday' : 'timed'].join('|')
}

const fromCandidate = (c: ImportCandidate) =>
  key({ title: c.title, date: c.date, endDate: c.endDate, start: c.startTime, end: c.endTime, allDay: c.allDay })

export const MIN_RECALL = 0.9

describe('event import corpus', () => {
  const docs = corpus as unknown as { id: string; today: string; text: string; expected: Expected[] }[]
  let emitted = 0
  let hits = 0
  let wanted = 0

  for (const d of docs) {
    it(`${d.id}: no invented events, no missed ones`, () => {
      const got = parseEvents(d.text, d.today).candidates
      const want = d.expected.filter((e) => !e.deferred)
      const wantKeys = want.map(key)
      const gotKeys = got.map(fromCandidate)
      expect(gotKeys.filter((k) => !wantKeys.includes(k)), 'invented').toEqual([])
      expect(wantKeys.filter((k) => !gotKeys.includes(k)), 'missed').toEqual([])
      for (const e of want) {
        if (e.location === undefined) continue
        const c = got.find((x) => fromCandidate(x) === key(e))
        expect(c?.location, `location of ${e.title}`).toBe(e.location)
      }
      // A deferred expectation that now works must be moved out of "deferred".
      for (const e of d.expected.filter((x) => x.deferred)) expect(gotKeys).not.toContain(key(e))
    })
  }

  it('scores precision 1.0 and recall at or above the documented figure', () => {
    for (const d of docs) {
      const got = parseEvents(d.text, d.today).candidates.map(fromCandidate)
      const wantKeys = d.expected.map(key)
      emitted += got.length
      hits += got.filter((k) => wantKeys.includes(k)).length
      wanted += d.expected.length
    }
    const precision = hits / emitted
    const recall = hits / wanted
    console.log(`corpus: ${docs.length} documents, ${wanted} expected events, ${emitted} emitted, ${hits} correct, precision ${precision.toFixed(3)}, recall ${recall.toFixed(3)}`)
    expect(precision).toBe(1)
    expect(recall).toBeGreaterThanOrEqual(MIN_RECALL)
  })
})
