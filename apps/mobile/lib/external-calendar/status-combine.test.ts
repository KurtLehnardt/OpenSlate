/** What useCalendarEvents' `status` says about the external calendars (docs/specs/today-screen.md 3.5). */
import { describe, expect, it, vi } from 'vitest'
import type { ExternalEvent } from './types'

vi.mock('expo-calendar', () => ({}))
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }))
vi.mock('expo-router', () => ({ useFocusEffect: () => {} }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({}) }))
vi.mock('../db/client', () => ({ getDb: async () => ({}), getRepos: async () => ({}) }))
vi.mock('../db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))
vi.mock('../logger', () => ({ logError: () => {} }))

const { createExternalCombine, createExternalStatusCombine } = await import('./providers')
type Results = Parameters<ReturnType<typeof createExternalCombine>>[0]

const event = (eventId: string) => ({ key: eventId, sourceKind: 'ics', eventId, title: eventId, start: new Date(0), end: new Date(1), memberIds: [] }) as unknown as ExternalEvent
const waiting = { data: undefined, isPending: true }
const failed = { data: undefined, isPending: false }
const answered = (...events: ExternalEvent[]) => ({ data: events, isPending: false })
const results = (...list: unknown[]) => list as unknown as Results

describe('createExternalStatusCombine', () => {
  const create = () => createExternalStatusCombine(createExternalCombine(() => true))

  it('pending until each provider has answered, with events or with a failure', () => {
    const combine = create()
    const fair = [event('fair')]
    expect(combine(results(waiting, waiting)).pending).toBe(true)
    expect(combine(results(answered(...fair), waiting))).toEqual({ events: fair, pending: true })
    expect(combine(results(answered(...fair), failed))).toEqual({ events: fair, pending: false })
  })

  it('pending again for a new range, while the events of the last one are held', () => {
    const combine = create()
    const list = answered(event('fair'))
    expect(combine(results(list, answered())).pending).toBe(false)
    expect(combine(results(waiting, waiting))).toEqual({ events: list.data, pending: true })
    expect(combine(results(answered(), answered()))).toEqual({ events: [], pending: false })
  })

  it('the same object while nothing changed, so that nothing is drawn again', () => {
    const combine = create()
    const list = answered(event('fair'))
    const first = combine(results(list, answered()))
    expect(combine(results(list, answered()))).toBe(first)
  })
})
