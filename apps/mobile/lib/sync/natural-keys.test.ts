/**
 * Natural keys and folds (docs/specs/household-sync.md 8.5) and the sticky
 * member removal (8.4), with two simulated devices that both change the same
 * thing while apart.
 */
import { describe, expect, it } from 'vitest'
import { KEY_TAKEN_DETAIL } from './apply'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, putRow, syncUntilQuiet, type SimDevice } from './testing/device'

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

  it('completions on different household days are not folded; a done and a skip, or two skips, on one day are', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    // America/New_York: 03:00Z on the 2nd is still the 1st there; 15:00Z on the 2nd is the 2nd.
    await ipad.insert('task_completions', { id: 'c1', task_id: 't1', member_id: 'm2', completed_at: '2026-12-02T03:00:00.000Z', stars_earned: 2 })
    await phone.insert('task_completions', { id: 'c2', task_id: 't1', member_id: 'm2', completed_at: '2026-12-02T15:00:00.000Z', stars_earned: 2 })
    // Two skips on one day: the smaller id.
    await phone.insert('task_completions', { id: 'c3', task_id: 't1', member_id: 'm1', completed_at: '2026-12-02T15:00:00.000Z', stars_earned: 0, status: 'skipped' })
    await ipad.insert('task_completions', { id: 'c4', task_id: 't1', member_id: 'm1', completed_at: '2026-12-02T16:00:00.000Z', stars_earned: 0, status: 'skipped' })
    // A skip and a done on one day: the done row, though its id is larger.
    await phone.insert('task_completions', { id: 'c6', task_id: 't1', member_id: 'm1', completed_at: '2026-12-03T15:00:00.000Z', stars_earned: 0, status: 'skipped' })
    await ipad.insert('task_completions', { id: 'c7', task_id: 't1', member_id: 'm1', completed_at: '2026-12-03T16:00:00.000Z', stars_earned: 2 })
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    expect(await both(ipad, phone, async (d) => (await d.all('task_completions')).map((r) => r.id))).toEqual(['c1', 'c2', 'c3', 'c7'])
    for (const d of [ipad, phone]) {
      expect(await d.quarantine()).toEqual([])
      expect(await d.changeLog()).toEqual([])
    }
  })

  it('a pantry fold whose oldest row also has the latest edit: both devices write the same row, updated_at not bumped (F8)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    phone.clock = ipad.clock + 1_000
    await ipad.insert('pantry_items', { id: 'p-old', household_id: 'h1', name: 'Rice', name_key: 'rice', quantity: '1' })
    await phone.insert('pantry_items', { id: 'p-new', household_id: 'h1', name: 'rice', name_key: 'rice', quantity: '2' })
    ipad.clock = phone.clock + 60_000
    await ipad.update('pantry_items', 'p-old', { quantity: '4' })
    const edited = ipad.iso()
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    const rows = await both(ipad, phone, (d) => d.all('pantry_items'))
    expect(rows.map((r) => r.id)).toEqual(['p-old'])
    expect(rows[0].updated_at).toBe(edited)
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

describe('natural keys that move within one pull (8.5)', () => {
  const meals = async (d: SimDevice) => (await d.all('meals')).map((r) => [r.id, r.date, r.title])

  for (const [label, movedId, newId] of [['the new row\'s id sorts first', 'ml-z', 'ml-a'], ['it sorts last', 'ml-a', 'ml-z']] as const) {
    it(`a dinner moves to Tuesday and a new Monday dinner is planned, and ${label}: both arrive, nothing is quarantined`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone } = await makePair(ck, {
        seed: (d) => d.insert('meals', { id: movedId, household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Soup' }),
      })
      await phone.update('meals', movedId, { date: '2026-12-08' })
      await phone.insert('meals', { id: newId, household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Tacos' })
      await syncUntilQuiet([phone, ipad])
      expect(await both(ipad, phone, meals)).toEqual(
        [[movedId, '2026-12-08', 'Soup'], [newId, '2026-12-07', 'Tacos']].sort((a, b) => a[0].localeCompare(b[0]))
      )
      for (const d of [ipad, phone]) {
        expect(await d.quarantine()).toEqual([])
        expect(await d.changeLog()).toEqual([])
      }
    })
  }

  it('a pantry item is renamed and a new item takes its old name: both arrive', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      seed: (d) => d.insert('pantry_items', { id: 'p-z', household_id: 'h1', name: 'Milk', name_key: 'milk' }),
    })
    await phone.update('pantry_items', 'p-z', { name: 'Oat milk', name_key: 'oat milk' })
    await phone.insert('pantry_items', { id: 'p-a', household_id: 'h1', name: 'Milk', name_key: 'milk' })
    await syncUntilQuiet([phone, ipad])
    expect(await both(ipad, phone, async (d) => (await d.all('pantry_items')).map((r) => [r.id, r.name]))).toEqual([
      ['p-a', 'Milk'],
      ['p-z', 'Oat milk'],
    ])
    expect(await ipad.quarantine()).toEqual([])
  })

  it('two dinners swap days in one pull: both are parked off their keys and written', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('meals', { id: 'ml-a', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Soup' })
        await d.insert('meals', { id: 'ml-b', household_id: 'h1', date: '2026-12-08', meal_type: 'dinner', title: 'Tacos' })
        await d.insert('events', { id: 'ev-a', household_id: 'h1', title: 'Soup', start_time: '2026-12-07T18:00:00', meal_id: 'ml-a' })
      },
    })
    // Through a free day, as the app has to.
    await phone.update('meals', 'ml-a', { date: '2026-12-09' })
    await phone.update('meals', 'ml-b', { date: '2026-12-07' })
    await phone.update('meals', 'ml-a', { date: '2026-12-08' })
    await syncUntilQuiet([phone, ipad])
    expect(await both(ipad, phone, meals)).toEqual([
      ['ml-a', '2026-12-08', 'Soup'],
      ['ml-b', '2026-12-07', 'Tacos'],
    ])
    // The linked event was never cascaded away.
    expect(await both(ipad, phone, async (d) => (await d.all('events')).map((r) => [r.id, r.meal_id]))).toEqual([['ev-a', 'ml-a']])
    for (const d of [ipad, phone]) {
      expect(await d.quarantine()).toEqual([])
      expect(await d.changeLog()).toEqual([])
    }
  })

  it('a chain of moves in one pull (every dinner one day later, each into the day the next one leaves): all are written, nothing parked or held', async () => {
    const N = 120
    const day = (i: number) => new Date(Date.UTC(2027, 0, 1) + i * 86_400_000).toISOString().slice(0, 10)
    const id = (i: number) => `ml-${String(i).padStart(4, '0')}`
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      seed: async (d) => {
        for (let i = 0; i < N; i++) await d.insert('meals', { id: id(i), household_id: 'h1', date: day(i), meal_type: 'dinner', title: `M${i}` })
      },
    })
    // Written in id order on the iPad, each row first finds its new day taken by the next one.
    for (let i = N - 1; i >= 0; i--) await phone.update('meals', id(i), { date: day(i + 1) })
    await syncUntilQuiet([phone, ipad])
    expect(await ipad.all('meals')).toEqual(await phone.all('meals'))
    expect((await ipad.all('meals')).map((m) => m.date)).toEqual(Array.from({ length: N }, (_, i) => day(i + 1)))
    expect(await ipad.quarantine()).toEqual([])
    expect(await ipad.changeLog()).toEqual([])
  })

  it('a swap whose other side this device refuses: nothing is deleted or parked for good, the move waits (checked every pull), and both apply after the update', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      ipad: { engine: { extraValidate: (t, row) => (t === 'meals' && row.title === 'Tacos!' ? 'refused by this build' : null) } },
      seed: async (d) => {
        await d.insert('meals', { id: 'ml-a', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Soup' })
        await d.insert('meals', { id: 'ml-b', household_id: 'h1', date: '2026-12-08', meal_type: 'dinner', title: 'Tacos' })
      },
    })
    await phone.update('meals', 'ml-a', { date: '2026-12-09' })
    await phone.update('meals', 'ml-b', { date: '2026-12-07', title: 'Tacos!' })
    await phone.update('meals', 'ml-a', { date: '2026-12-08' })
    await syncUntilQuiet([phone, ipad])
    // The iPad keeps both dinners where they were; ml-a waits for ml-b to leave Tuesday.
    expect(await meals(ipad)).toEqual([
      ['ml-a', '2026-12-07', 'Soup'],
      ['ml-b', '2026-12-08', 'Tacos'],
    ])
    expect(await ipad.quarantine()).toEqual([
      { record_name: 'meals:ml-a', reason: 'parent_unknown', detail: KEY_TAKEN_DETAIL },
      { record_name: 'meals:ml-b', reason: 'invalid', detail: 'refused by this build' },
    ])
    // Checked again on every pull, and still waiting.
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await ipad.quarantine()).map((q) => q.record_name)).toEqual(['meals:ml-a', 'meals:ml-b'])
    // The update: both versions apply in one batch.
    ipad.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([ipad, phone])
    expect(await both(ipad, phone, meals)).toEqual([
      ['ml-a', '2026-12-08', 'Soup'],
      ['ml-b', '2026-12-07', 'Tacos!'],
    ])
    expect(await ipad.quarantine()).toEqual([])
    expect(await ipad.changeLog()).toEqual([])
  })
})

describe('the natural-key winner does not depend on which versions a device has (F2)', () => {
  it('two dinners for one slot, one edited on the iPad while the phone has not pushed its decision: the same dinner survives everywhere', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await ipad.insert('meals', { id: 'ml-ipad', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Tacos' })
    expect((await ipad.sync()).kind).toBe('ok')
    // A third device put its own Monday dinner in the cloud, created a little later.
    const later = new Date(ipad.clock + 5_000).toISOString()
    const other = await phone.fullRow('meals', { id: 'ml-other', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Pizza', created_at: later, updated_at: later })
    putRow(ck, zone, 'meals', other, `${later}|dev-third`)
    // The phone pulls both and decides; its push then fails.
    ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'parent2' })
    await phone.sync()
    // Meanwhile the iPad edits its dinner (a newer version) and decides with that.
    ipad.tick(20_000)
    await ipad.update('meals', 'ml-ipad', { title: 'Tacos!' })
    await ipad.sync()
    await syncUntilQuiet([phone, ipad])
    await syncUntilQuiet([ipad, phone])
    // The dinner created last, on every device and in the cloud.
    expect(await both(ipad, phone, async (d) => (await d.all('meals')).map((r) => [r.id, r.title]))).toEqual([['ml-other', 'Pizza']])
    expect(ck.rowNames(zone).filter((n) => n.startsWith('meals:'))).toEqual(['meals:ml-other'])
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

  it('the rename wins but this device refuses it: the removal is kept and pushed, never undone by the recheck (F5)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      phone: { engine: { extraValidate: (t, row) => (t === 'members' && row.name === 'Bobby!' ? 'refused by this build' : null) } },
    })
    await phone.update('members', 'm2', { deleted_at: phone.iso() })
    ipad.clock = phone.clock + 60_000
    await ipad.update('members', 'm2', { name: 'Bobby!' })
    expect((await ipad.sync()).kind).toBe('ok')
    // The phone pulls the newer rename, cannot apply it, and pushes its removal over it.
    expect((await phone.sync()).kind).toBe('ok')
    await syncUntilQuiet([ipad, phone])
    // After the phone's update the recheck finds nothing newer to apply.
    phone.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect((await d.get('members', 'm2'))?.deleted_at, d.name).not.toBeNull()
      expect(await d.quarantine()).toEqual([])
    }
    expect((ck.rows(zone)['members:m2'] as { deleted_at: string | null }).deleted_at).not.toBeNull()
  })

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
