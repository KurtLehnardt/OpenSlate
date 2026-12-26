/**
 * A row that lost its place, or went with its parent, and comes back before its deletion was sent brings back what
 * goes with it (docs/specs/household-sync.md 8.2 step 6, 8.4, #425): the change feed has the row, because someone
 * changed it, but not its children, whose deletions this device still holds. Every scenario ends with the same rows on
 * every device and in iCloud, and with nothing waiting.
 */
import { describe, expect, it, vi } from 'vitest'
import { KV_KEYS } from '../db/kv-keys'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, syncUntilQuiet, type SimDevice } from './testing/device'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

const zone = ownerZone('owner')
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`
const meal = (id: string, n: number) => ({ id, household_id: 'h1', date: day(n), meal_type: 'dinner', title: id })

/** Dinner A on the 1st with its calendar event E and a person on it, and dinner B, added later, on the 3rd. */
const seedDinners = async (d: SimDevice) => {
  await d.insert('meals', meal('A', 1))
  await d.insert('events', { id: 'E', household_id: 'h1', title: 'Dinner', start_time: '2026-12-01T18:00:00', meal_id: 'A' })
  await d.insert('event_members', { id: 'EM', event_id: 'E', member_id: 'm2' })
  await d.insert('meals', meal('B', 3))
}
const household = (phoneBatch?: number) =>
  makePair(new FakeCloudKit(), { phone: { engine: phoneBatch ? { batchSize: phoneBatch } : {} }, seed: seedDinners })

const shown = async (d: SimDevice) => ({
  meals: (await d.all('meals')).map((m) => `${String(m.id)} ${String(m.date)}`),
  events: (await d.all('events')).map((e) => String(e.id)),
  people: (await d.all('event_members')).map((e) => String(e.id)),
})

async function expectEverywhere(ck: FakeCloudKit, devices: readonly SimDevice[], want: { meals: string[]; events: string[]; people: string[] }) {
  await syncUntilQuiet(devices)
  for (const d of devices) {
    expect(await shown(d), d.name).toEqual(want)
    expect(await d.changeLog(), d.name).toEqual([])
    expect(await d.kv(KV_KEYS.syncFollowedDeletions), d.name).toBeNull()
  }
  const names = ck.rowNames(zone)
  const of = (table: string) => names.filter((n) => n.startsWith(`${table}:`)).map((n) => n.slice(table.length + 1))
  expect({ meals: of('meals'), events: of('events'), people: of('event_members') }, 'iCloud').toEqual({
    ...want,
    meals: want.meals.map((m) => m.split(' ')[0]),
  })
}

/** How many fetches that `user` made read the whole zone, since call `from`. */
const wholeFetches = (ck: FakeCloudKit, user: string, from: number) =>
  ck.calls.slice(from).filter((c) => c.user === user && c.method === 'fetchChanges' && (c as { token?: string | null }).token === null).length

/** Dinner A has lost the 5th on the phone to its own dinner N, and the phone could not send that. */
async function lostOnThePhone(phoneBatch?: number) {
  const { ipad, phone } = await household(phoneBatch)
  const ck = phone.ck
  phone.clock = ipad.clock + 60_000
  await phone.insert('meals', meal('N', 5))
  await ipad.update('meals', 'A', { date: day(5) })
  expect((await ipad.sync()).kind).toBe('ok')
  ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'parent2' })
  expect((await phone.sync()).kind).toBe('error')
  expect(await shown(phone)).toEqual({ meals: [`B ${day(3)}`, `N ${day(5)}`], events: [], people: [] })
  return { ck, ipad, phone }
}

describe('a dinner that lost its day for a moment keeps its calendar event and the person on it (#425)', () => {
  it("the phone has an unsent edit of A; the iPad swaps A and B between the phone's pull and its push (fuzz seed 4100000)", async () => {
    const { ipad, phone } = await household()
    const ck = phone.ck
    await phone.update('meals', 'A', { title: 'A, edited' })
    ipad.clock = phone.clock + 60_000
    let done = false
    ck.onBefore(async (call) => {
      if (done || call.user !== 'parent2' || call.method !== 'modifyAtomic') return
      done = true
      await ipad.update('meals', 'B', { date: day(2) })
      await ipad.update('meals', 'A', { date: day(3) })
      await ipad.update('meals', 'B', { date: day(1) })
      expect((await ipad.sync()).kind).toBe('ok')
    })
    await phone.sync()
    ck.onBefore(null)
    await expectEverywhere(ck, [ipad, phone], { meals: [`A ${day(3)}`, `B ${day(1)}`], events: ['E'], people: ['EM'] })
  })

  it("A loses its day to the phone's own new dinner, the push fails, and the iPad moves A on before the next one", async () => {
    const { ck, ipad, phone } = await lostOnThePhone()
    await ipad.update('meals', 'A', { date: day(6) })
    expect((await ipad.sync()).kind).toBe('ok')
    await expectEverywhere(ck, [phone, ipad], { meals: [`A ${day(6)}`, `B ${day(3)}`, `N ${day(5)}`], events: ['E'], people: ['EM'] })
  })
})
