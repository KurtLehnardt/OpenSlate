import { describe, expect, it } from 'vitest'
import { markIncomplete } from '../external-calendar/merge'
import type { ExternalEvent, ExternalEventProvider } from '../external-calendar/types'
import { createCalendarMemory } from './calendar-memory'

const RANGE = { start: new Date(0), end: new Date(1) }
const events = (title: string) => [{ title }] as ExternalEvent[]
const from = (list: () => Promise<ExternalEvent[]>) => ({ kind: 'ics', list }) as ExternalEventProvider

describe('the memory of the calendars', () => {
  it('does not keep an answer that was on its way when it had to forget', async () => {
    const memory = createCalendarMemory()
    let answer = (_: ExternalEvent[]) => {}
    const old = memory.remembering(from(() => new Promise((resolve) => (answer = resolve))), 'k').list(RANGE)
    memory.forget()
    answer(events('before the erase'))
    await old
    expect(await memory.remembering(from(async () => events('new')), 'k').list(RANGE)).toEqual(events('new'))
  })

  it('does not keep an answer that lacks a calendar, nor an error', async () => {
    const memory = createCalendarMemory()
    await memory.remembering(from(async () => markIncomplete(events('half'))), 'k').list(RANGE)
    await expect(memory.remembering(from(async () => { throw new Error('no') }), 'k').list(RANGE)).rejects.toThrow('no')
    expect(await memory.remembering(from(async () => events('all')), 'k').list(RANGE)).toEqual(events('all'))
  })

  it('reads anew when the clock was put back', async () => {
    let now = 1000
    const memory = createCalendarMemory(() => now)
    await memory.remembering(from(async () => events('a')), 'k').list(RANGE)
    now = 0
    expect(await memory.remembering(from(async () => events('b')), 'k').list(RANGE)).toEqual(events('b'))
  })
})
