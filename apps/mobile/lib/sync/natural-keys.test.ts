/**
 * Natural keys and folds (docs/specs/household-sync.md 8.5) and the sticky
 * member removal (8.4), with two simulated devices that both change the same
 * thing while apart.
 */
import { describe, expect, it } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, syncUntilQuiet, type SimDevice } from './testing/device'

const both = async <T,>(ipad: SimDevice, phone: SimDevice, read: (d: SimDevice) => Promise<T>) => {
  const a = await read(ipad)
  expect(await read(phone)).toEqual(a)
  return a
}

describe('collisions resolved before writing', () => {
  it('the same dinner, the same member on an event, the same pantry item and the same chore done on both devices: one row survives everywhere', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('events', { id: 'e1', household_id: 'h1', title: 'Soccer', start_time: '2026-12-01T17:00:00' })
      },
    })
    phone.clock = ipad.clock + 60_000
    // While apart: the iPad first, the phone a minute later.
    await ipad.insert('meals', { id: 'ml-ipad', household_id: 'h1', date: '2026-12-05', meal_type: 'dinner', title: 'Tacos' })
    await ipad.insert('events', { id: 'ev-ipad', household_id: 'h1', title: 'Tacos', start_time: '2026-12-05T18:00:00', meal_id: 'ml-ipad' })
    await ipad.insert('event_members', { id: 'em-b', event_id: 'e1', member_id: 'm1' })
    await ipad.insert('pantry_items', { id: 'p-ipad', household_id: 'h1', name: 'Milk', name_key: 'milk', quantity: '1' })
    await ipad.insert('task_completions', { id: 'c-b', task_id: 't1', member_id: 'm2', completed_at: '2026-12-01T15:00:00.000Z', stars_earned: 2 })
    await phone.insert('meals', { id: 'ml-phone', household_id: 'h1', date: '2026-12-05', meal_type: 'dinner', title: 'Pizza' })
    await phone.insert('events', { id: 'ev-phone', household_id: 'h1', title: 'Pizza', start_time: '2026-12-05T18:00:00', meal_id: 'ml-phone' })
    await phone.insert('event_members', { id: 'em-a', event_id: 'e1', member_id: 'm1' })
    await phone.insert('pantry_items', { id: 'p-phone', household_id: 'h1', name: 'milk', name_key: 'milk', quantity: '2' })
    await phone.insert('task_completions', { id: 'c-a', task_id: 't1', member_id: 'm2', completed_at: '2026-12-01T16:00:00.000Z', stars_earned: 2 })

    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])

    // meals: the newer stamp (the phone's); the losing meal's linked event goes with it.
    expect(await both(ipad, phone, async (d) => (await d.all('meals')).map((r) => [r.id, r.title]))).toEqual([['ml-phone', 'Pizza']])
    expect(await both(ipad, phone, async (d) => (await d.all('events')).map((r) => r.id))).toEqual(['e1', 'ev-phone'])
    // event_members: the smaller id.
    expect(await both(ipad, phone, async (d) => (await d.all('event_members')).map((r) => r.id))).toEqual(['em-a'])
    // pantry: the oldest row survives with the merged amount (1 + 2).
    expect(await both(ipad, phone, async (d) => (await d.all('pantry_items')).map((r) => [r.id, r.quantity]))).toEqual([['p-ipad', '3']])
    // The same chore done for the same member on the same household day: the smaller id; stars paid once.
    expect(await both(ipad, phone, async (d) => (await d.all('task_completions')).map((r) => r.id))).toEqual(['c-a'])
    for (const d of [ipad, phone]) {
      expect(await d.quarantine()).toEqual([])
      expect(await d.changeLog()).toEqual([])
    }
    expect(ck.rowNames(zone).filter((n) => /^(meals|events|event_members|pantry_items|task_completions):/.test(n))).toEqual([
      'event_members:em-a',
      'events:e1',
      'events:ev-phone',
      'meals:ml-phone',
      'pantry_items:p-ipad',
      'task_completions:c-a',
    ])
  })

  it('completions on different household days, or skips, are not folded', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    // America/New_York: 03:00Z on the 2nd is still the 1st there; 15:00Z on the 2nd is the 2nd.
    await ipad.insert('task_completions', { id: 'c1', task_id: 't1', member_id: 'm2', completed_at: '2026-12-02T03:00:00.000Z', stars_earned: 2 })
    await phone.insert('task_completions', { id: 'c2', task_id: 't1', member_id: 'm2', completed_at: '2026-12-02T15:00:00.000Z', stars_earned: 2 })
    await phone.insert('task_completions', { id: 'c3', task_id: 't1', member_id: 'm1', completed_at: '2026-12-02T15:00:00.000Z', stars_earned: 0, status: 'skipped' })
    await ipad.insert('task_completions', { id: 'c4', task_id: 't1', member_id: 'm1', completed_at: '2026-12-02T16:00:00.000Z', stars_earned: 0, status: 'skipped' })
    await syncUntilQuiet([ipad, phone])
    expect(await both(ipad, phone, async (d) => (await d.all('task_completions')).map((r) => r.id))).toEqual(['c1', 'c2', 'c3', 'c4'])
  })

  it('concurrent linked events for the same synced meal: one survives everywhere, the other is deleted with its member rows', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      seed: async (d) => d.insert('meals', { id: 'ml1', household_id: 'h1', date: '2026-12-05', meal_type: 'dinner', title: 'Soup' }),
    })
    phone.clock = ipad.clock + 60_000
    await ipad.insert('events', { id: 'ev-ipad', household_id: 'h1', title: 'Soup', start_time: '2026-12-05T18:00:00', meal_id: 'ml1' })
    await ipad.insert('event_members', { id: 'em-ipad', event_id: 'ev-ipad', member_id: 'm1' })
    await phone.insert('events', { id: 'ev-phone', household_id: 'h1', title: 'Soup', start_time: '2026-12-05T18:30:00', meal_id: 'ml1' })
    await phone.insert('event_members', { id: 'em-phone', event_id: 'ev-phone', member_id: 'm2' })
    await syncUntilQuiet([ipad, phone])
    expect(await both(ipad, phone, async (d) => (await d.all('events')).map((r) => [r.id, r.meal_id]))).toEqual([['ev-phone', 'ml1']])
    expect(await both(ipad, phone, async (d) => (await d.all('event_members')).map((r) => r.id))).toEqual(['em-phone'])
    for (const d of [ipad, phone]) expect(await d.quarantine()).toEqual([])
  })
})

describe('a member removed on one device and renamed on the other', () => {
  for (const newer of ['removal', 'rename'] as const) {
    for (const first of ['ipad', 'phone'] as const) {
      it(`the ${newer} has the newer stamp, the ${first} syncs first: removed on every device and in the cloud, with the winning name`, async () => {
        const ck = new FakeCloudKit()
        const { ipad, phone, zone } = await makePair(ck)
        // The iPad removes Bo; the phone renames Bo. `newer` happened later.
        const [early, late] = newer === 'removal' ? [phone, ipad] : [ipad, phone]
        late.clock = early.clock + 60_000
        await ipad.update('members', 'm2', { deleted_at: ipad.iso() })
        await phone.update('members', 'm2', { name: 'Bobby' })
        const order = first === 'ipad' ? [ipad, phone] : [phone, ipad]
        await syncUntilQuiet(order)
        const name = newer === 'removal' ? 'Bo' : 'Bobby'
        for (const d of [ipad, phone]) {
          const m = await d.get('members', 'm2')
          expect(m?.name, d.name).toBe(name)
          expect(m?.deleted_at, d.name).not.toBeNull()
        }
        expect(ck.rows(zone)['members:m2']).toMatchObject({ name })
        expect((ck.rows(zone)['members:m2'] as { deleted_at: string | null }).deleted_at).not.toBeNull()
        expect(await both(ipad, phone, (d) => d.get('members', 'm2'))).toBeTruthy()
      })
    }
  }

  it('a sequential edit that clears deleted_at is not a conflict and applies', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.update('members', 'm2', { deleted_at: ipad.iso() })
    await syncUntilQuiet([ipad, phone])
    await phone.update('members', 'm2', { deleted_at: null })
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) expect((await d.get('members', 'm2'))?.deleted_at).toBeNull()
  })
})
