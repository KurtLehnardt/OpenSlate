/**
 * The change log is compacted when the app starts (lib/db/migrations.ts compactChangeLog). What sync reads from the
 * entries before a row's last one has to survive that (docs/specs/household-sync.md 8.1, 8.2 step 4.1, #432).
 */
import { expect, it, vi } from 'vitest'
import { compactChangeLog } from '../db/migrations'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, ownerZone, syncUntilQuiet, type SimDevice } from './testing/device'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

const zone = ownerZone('owner')
const dinner = (id: string, date: string) => ({ id, household_id: 'h1', date, meal_type: 'dinner', title: id })
const shown = async (d: SimDevice) => (await d.all('meals')).map((m) => `${String(m.id)} ${String(m.date)}`)

it.each([false, true])('a dinner moved here and never sent, which lost its new day, stays deleted when the whole zone is read (compacted before: %s)', async (compacted) => {
  const ck = new FakeCloudKit()
  const { ipad, phone } = await makePair(ck, { seed: (d) => d.insert('meals', dinner('M', '2026-12-01')) })
  await phone.update('meals', 'M', { date: '2026-12-05' })
  ipad.clock = phone.clock + 60_000
  await ipad.insert('meals', dinner('N', '2026-12-05'))
  expect((await ipad.sync()).kind).toBe('ok')
  // M loses the 5th to N, which was added later. The phone cannot send M's deletion, and the app starts again.
  ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: phone.user, times: 1 })
  expect((await phone.sync()).kind).toBe('error')
  expect(await shown(phone)).toEqual(['N 2026-12-05'])
  if (compacted) await compactChangeLog(phone.db, { threshold: 0 })
  // iCloud still has M on the 1st, the day from before the move.
  ck.expireTokens(zone)
  await syncUntilQuiet([phone, ipad])
  for (const d of [phone, ipad]) expect(await shown(d), d.name).toEqual(['N 2026-12-05'])
  expect(ck.rowNames(zone).filter((n) => n.startsWith('meals:'))).toEqual(['meals:N'])
})
