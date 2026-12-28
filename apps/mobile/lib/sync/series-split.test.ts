/**
 * Series splits across devices (docs/specs/household-sync.md 8.1 step 2 and
 * 8.2 step 5, #286). "This and following" (lib/event-series.ts) moves the
 * overrides after the cut to a new master and, when nothing of the series
 * comes before the cut, deletes the old master. The push sends the moves ahead
 * of the old master's deletion, and a device that receives both in one pull
 * moves the override before the deletion's cascade runs, so the override and
 * its member rows survive on every device.
 */
import { describe, expect, it } from 'vitest'
import { createRepos } from '../db/repos'
import { updateEvent } from '../event-series'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, putRow, sentNames, syncUntilQuiet, type SimDevice } from './testing/device'
import { turnOffSync } from './state'

/** A weekly series S with an override O (member m2 on it), on both devices. */
async function seriesPair(ck: FakeCloudKit, opts: Parameters<typeof makePair>[1] = {}) {
  return makePair(ck, {
    ...opts,
    seed: async (d) => {
      await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      await d.insert('events', {
        id: 'O',
        household_id: 'h1',
        title: 'Soccer at the far field',
        start_time: '2026-12-09T18:00:00',
        end_time: '2026-12-09T19:00:00',
        recurrence_parent_id: 'S',
        original_start: '2026-12-09T17:00:00',
      })
      await d.insert('event_members', { id: 'emO', event_id: 'O', member_id: 'm2' })
    },
  })
}

/** What "this and following" does with nothing of the series before the cut: a new master N, O moved to it, S deleted. */
async function split(d: SimDevice, title = 'Soccer') {
  await d.insert('events', { id: 'N', household_id: 'h1', title, start_time: '2026-12-01T17:00:00', end_time: '2026-12-01T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
  await d.update('events', 'O', { recurrence_parent_id: 'N', original_start: '2026-12-08T17:00:00' })
  await d.remove('events', 'S')
}

const events = async (d: SimDevice) => (await d.all('events')).map((e) => `${e.id}<${e.recurrence_parent_id ?? '-'}`)
const members = async (d: SimDevice) => (await d.all('event_members')).map((m) => `${m.id}@${m.event_id}`)

async function expectSplitEverywhere(ck: FakeCloudKit, zone: Parameters<FakeCloudKit['rowNames']>[0], devices: SimDevice[]) {
  for (const d of devices) {
    expect(await events(d), d.name).toEqual(['N<-', 'O<N'])
    expect(await members(d), d.name).toEqual(['emO@O'])
    expect(await d.quarantine(), d.name).toEqual([])
  }
  expect(ck.rowNames(zone).filter((n) => /^event/.test(n))).toEqual(['event_members:emO', 'events:N', 'events:O'])
}

describe('a series split reaches every device with its override (#286)', () => {
  it('pushed one record per batch, too many moves for one group, the other device syncing after the first batch: the move goes ahead of the old master\'s deletion', async () => {
    const ck = new FakeCloudKit()
    // maxGroup 1: the moves and the deletion cannot go as one group (#288), so they go one by one, in order.
    const { ipad, phone, zone } = await seriesPair(ck, { phone: { engine: { batchSize: 1, maxGroup: 1 } } })
    await split(phone)
    let n = 0
    ck.onAfter(async (call) => {
      if (call.method === 'modifyAtomic' && call.user === 'parent2' && ++n === 1) {
        ck.onAfter(null)
        expect((await ipad.sync()).kind).toBe('ok')
      }
    })
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(sentNames(ck, 'parent2', from)).toEqual([['events:N'], ['events:O'], ['events:S']])
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
  })

  it('the other device syncing between every batch, with deletions of meals and their events sent early too', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck, { phone: { engine: { batchSize: 1 } } })
    await ipad.insert('meals', { id: 'ml1', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Tacos' })
    await ipad.insert('events', { id: 'E1', household_id: 'h1', title: 'Tacos', start_time: '2026-12-07T18:00:00', meal_id: 'ml1' })
    await syncUntilQuiet([ipad, phone])
    // The dinner is deleted (with its event) and another planned on its day, in the same push as the split.
    await phone.remove('meals', 'ml1')
    await phone.insert('meals', { id: 'ml2', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Pizza' })
    await split(phone)
    ck.onBefore(async (call) => {
      if (call.method === 'modifyAtomic' && call.user === 'parent2') await ipad.sync()
    })
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    ck.onBefore(null)
    const flat = sentNames(ck, 'parent2', from).flat()
    expect(flat.indexOf('events:O')).toBeLessThan(flat.indexOf('events:S'))
    expect(flat.indexOf('events:N')).toBeLessThan(flat.indexOf('events:O'))
    expect(flat.indexOf('meals:ml1')).toBeLessThan(flat.indexOf('meals:ml2'))
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
    for (const d of [ipad, phone]) expect((await d.all('meals')).map((m) => m.id), d.name).toEqual(['ml2'])
  })

  it('a batch halved after limitExceeded whose second half fails (too many moves for one group): the move is in the half that was saved, the deletion in the half that failed', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck, { phone: { engine: { maxGroup: 1 } } })
    await split(phone)
    await phone.remove('list_items', 'li1')
    // Four items, two per request: the deletions of S and of the list item form the second half, which fails once.
    ck.itemLimit = 2
    ck.inject({ method: 'modifyAtomic', code: 'zoneBusy', record: 'list_items:li1', op: 'delete', user: 'parent2', retryAfterSeconds: 5 })
    const from = ck.calls.length
    expect(await phone.sync()).toEqual({ kind: 'error', code: 'zoneBusy', retryAfterSeconds: 5 })
    expect(sentNames(ck, 'parent2', from)).toEqual([['events:N', 'events:O', 'events:S', 'list_items:li1']])
    expect(ck.rowNames(zone)).toContain('events:S')
    expect(ck.rows(zone)['events:O']).toMatchObject({ recurrence_parent_id: 'N' })
    // The iPad pulls the saved half before the phone tries again.
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await events(ipad)).toEqual(['N<-', 'O<N', 'S<-'])
    await syncUntilQuiet([phone, ipad])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
  })

  it('in one batch: the receiver moves the override before the old master\'s deletion cascades, so its member row stays', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck)
    await split(phone)
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    // Nothing for the iPad to push back: the cascade did not reach the override or its member.
    expect(await ipad.changeLog()).toEqual([])
    await syncUntilQuiet([phone, ipad])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
  })

  it('made by lib/event-series ("this and following" moved before the series start), pushed one record per batch with the other device syncing in between', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { engine: { batchSize: 1 } } })
    const ipadRepos = createRepos(ipad.db)
    const seriesId = (
      await ipadRepos.events.create({
        household_id: 'h1',
        title: 'Standup',
        start_time: '2027-01-01T09:00:00',
        end_time: '2027-01-01T09:15:00',
        recurrence_rule: 'RRULE:FREQ=DAILY',
        memberIds: ['m1'],
      })
    ).id
    const override = await updateEvent(ipadRepos, { id: `${seriesId}~20270105T090000`, editMode: 'this', fields: { title: 'Late standup' } })
    await syncUntilQuiet([ipad, phone])
    expect((await phone.all('event_members')).map((m) => m.event_id)).toContain(override.id)

    const res = await updateEvent(createRepos(phone.db), {
      id: `${seriesId}~20270102T090000`,
      editMode: 'thisAndFollowing',
      fields: { start_time: '2026-12-31T09:00:00', end_time: '2026-12-31T09:15:00' },
    })
    const newId = res.id.split('~')[0]
    expect(await phone.get('events', seriesId)).toBeNull()
    expect(await phone.get('events', override.id)).toMatchObject({ recurrence_parent_id: newId })
    ck.onBefore(async (call) => {
      if (call.method === 'modifyAtomic' && call.user === 'parent2') await ipad.sync()
    })
    expect((await phone.sync()).kind).toBe('ok')
    ck.onBefore(null)
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect(await d.get('events', override.id), d.name).toMatchObject({ recurrence_parent_id: newId, title: 'Late standup' })
      expect((await d.all('event_members')).filter((m) => m.event_id === override.id).map((m) => m.member_id), d.name).toEqual(['m1'])
      expect(await d.get('events', seriesId), d.name).toBeNull()
      expect(await d.quarantine(), d.name).toEqual([])
    }
    expect(ck.rowNames(zone)).toContain(`events:${override.id}`)
    expect(ck.rowNames(zone)).not.toContain(`events:${seriesId}`)
  })
})

describe('a save of the old master answered unknownItem (#286)', () => {
  it('another device split the series while this one renamed the master: the deletion is pulled with the move, so the override survives', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck)
    await ipad.update('events', 'S', { title: 'Soccer (renamed)' })
    // The phone splits the series and syncs while the iPad's save of S is on its way: S is gone when it lands.
    let raced = false
    ck.onBefore(async (call) => {
      if (raced || call.method !== 'modifyAtomic' || call.user !== 'owner') return
      raced = true
      await split(phone)
      expect((await phone.sync()).kind).toBe('ok')
    })
    expect((await ipad.sync()).kind).toBe('ok')
    ck.onBefore(null)
    expect(ck.stats.unknownItem).toBe(1)
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
  })
})

describe('a save of the old master answered unknownItem, the record created again before the pull (#286)', () => {
  it('the stale deletion is not applied over the new version: every device keeps the list and its item', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    const l1 = (await ipad.get('lists', 'l1'))!
    const li1 = (await ipad.get('list_items', 'li1'))!
    await phone.update('lists', 'l1', { name: 'Groceries (phone)' })
    // While the phone's save is on its way the iPad deletes the list; right after it is
    // refused, a Replace on another of the owner's devices brings the list back with its item.
    ck.onBefore(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'parent2') return
      ck.onBefore(null)
      await ipad.remove('lists', 'l1')
      expect((await ipad.sync()).kind).toBe('ok')
    })
    ck.onAfter(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'parent2') return
      ck.onAfter(null)
      putRow(ck, zone, 'lists', { ...l1, name: 'Groceries (replace)', updated_at: '2026-12-01T11:00:00.000Z' }, '2026-12-01T11:00:00.000Z|dev-mac')
      putRow(ck, zone, 'list_items', { ...li1, updated_at: '2026-12-01T11:00:00.000Z' }, '2026-12-01T11:00:00.000Z|dev-mac')
    })
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.stats.unknownItem).toBe(1)
    await syncUntilQuiet([phone, ipad])
    await syncUntilQuiet([ipad, phone])
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['lists:l1', 'list_items:li1']))
    for (const d of [ipad, phone]) {
      expect((await d.get('lists', 'l1'))?.name, d.name).toBe('Groceries (replace)')
      expect(await d.get('list_items', 'li1'), d.name).not.toBeNull()
    }
  })
})

describe('only an override\'s master moves before a cascade (#286)', () => {
  it('a pulled event that names another meal, its old meal deleted in the same pull: no reference is touched early, the pull is not wedged', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('meals', { id: 'M1', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Tacos' })
        await d.insert('meals', { id: 'M2', household_id: 'h1', date: '2026-12-08', meal_type: 'dinner', title: 'Pizza' })
        await d.insert('events', { id: 'E1', household_id: 'h1', title: 'Tacos', start_time: '2026-12-07T18:00:00', meal_id: 'M1' })
        await d.insert('events', { id: 'E2', household_id: 'h1', title: 'Pizza', start_time: '2026-12-08T18:00:00', meal_id: 'M2' })
      },
    })
    const e1 = (await ipad.get('events', 'E1'))!
    await ipad.remove('meals', 'M1')
    expect((await ipad.sync()).kind).toBe('ok')
    // Another build (or a damaged participant) writes E1 linked to M2, which has an event already.
    putRow(ck, zone, 'events', { ...e1, meal_id: 'M2', updated_at: '2026-12-01T11:00:00.000Z' }, '2026-12-01T11:00:00.000Z|dev-x')
    expect((await phone.sync()).kind).toBe('ok')
    expect((await phone.sync()).kind).toBe('ok')
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect((await d.all('events')).filter((e) => e.meal_id === 'M2'), d.name).toHaveLength(1)
      expect(await d.get('meals', 'M1'), d.name).toBeNull()
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })
})

describe('a receiver that cannot write the moved override yet keeps it (#286)', () => {
  it('the override\'s new version fails its validator: the override and its member stay, under the new master, nothing is pushed; after the update it applies', async () => {
    const ck = new FakeCloudKit()
    const strict = (table: string, row: Readonly<Record<string, unknown>>) => (table === 'events' && row.title === 'Soccer, far field' ? 'stricter' : null)
    const { ipad, phone, zone } = await seriesPair(ck, { ipad: { engine: { extraValidate: strict } } })
    await phone.update('events', 'O', { title: 'Soccer, far field' })
    await split(phone)
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await events(ipad)).toEqual(['N<-', 'O<N'])
    expect(await members(ipad)).toEqual(['emO@O'])
    expect((await ipad.quarantine()).map((q) => q.record_name)).toEqual(['events:O'])
    expect(await ipad.changeLog()).toEqual([])
    // Nothing reached the cloud from the iPad: the phone's versions stand.
    await syncUntilQuiet([phone, ipad])
    expect(ck.rows(zone)['events:O']).toMatchObject({ title: 'Soccer, far field', recurrence_parent_id: 'N' })
    ipad.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([ipad, phone])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
    expect(await ipad.get('events', 'O')).toMatchObject({ title: 'Soccer, far field' })
  })

  it('the new master fails its validator: the override waits for it with no master, keeps its member, and nothing is pushed; after the update it is under the new master', async () => {
    const ck = new FakeCloudKit()
    const strict = (table: string, row: Readonly<Record<string, unknown>>) => (table === 'events' && row.title === 'Soccer!' ? 'stricter' : null)
    const { ipad, phone, zone } = await seriesPair(ck, { ipad: { engine: { extraValidate: strict } } })
    await split(phone, 'Soccer!')
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await events(ipad)).toEqual(['O<-'])
    expect(await members(ipad)).toEqual(['emO@O'])
    expect((await ipad.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([
      ['events:N', 'invalid'],
      ['events:O', 'parent_unknown'],
    ])
    expect(await ipad.changeLog()).toEqual([])
    await syncUntilQuiet([phone, ipad])
    expect(ck.rows(zone)['events:O']).toMatchObject({ recurrence_parent_id: 'N' })
    ipad.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([ipad, phone])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
  })
})

describe("a split's move survives a concurrent edit of the override (#288)", () => {
  it('the receiver edited the override meanwhile and its edit wins on stamps: the override keeps its edit, moves to the new master, keeps its member', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck)
    await split(phone)
    expect((await phone.sync()).kind).toBe('ok')
    // A minute later, without having pulled the split, the iPad renames the override.
    ipad.tick(60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    expect((await ipad.sync()).kind).toBe('ok')
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
    for (const d of [ipad, phone]) expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far field (iPad)')
  })

  it('the splitter receives the concurrent edit, which wins on stamps and names the master it deleted: the merged override keeps the move and is pushed', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck)
    // The iPad renames the override and pushes, a minute ahead of the phone's clock.
    ipad.tick(60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    expect((await ipad.sync()).kind).toBe('ok')
    // The phone splits without having pulled the rename; its pull brings the rename while the split is pending.
    await split(phone)
    expect((await phone.sync()).kind).toBe('ok')
    await syncUntilQuiet([ipad, phone])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
    for (const d of [ipad, phone]) expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far field (iPad)')
  })

  it('the split lands between the receiver\'s pull and push: the push conflict is pulled first, so the move survives the edit', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck)
    ipad.tick(60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    ck.onBefore(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'owner') return
      ck.onBefore(null)
      await split(phone)
      expect((await phone.sync()).kind).toBe('ok')
    })
    expect((await ipad.sync()).kind).toBe('ok')
    expect(ck.stats.serverRecordChanged).toBeGreaterThan(0)
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
    for (const d of [ipad, phone]) expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far field (iPad)')
  })

  it('a split that keeps the old series (it ends before the cut): the concurrent edit that wins on stamps keeps the move, and deleting the old series later leaves the override', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck)
    // The new series starts at the cut, after the old one's start; the old one ends before it.
    await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await phone.update('events', 'O', { recurrence_parent_id: 'N' })
    await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
    expect((await phone.sync()).kind).toBe('ok')
    ipad.tick(60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect(await events(d), d.name).toEqual(['N<-', 'O<N', 'S<-'])
      expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far field (iPad)')
    }
    await phone.remove('events', 'S')
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect(await events(d), d.name).toEqual(['N<-', 'O<N'])
      expect(await members(d), d.name).toEqual(['emO@O'])
    }
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['events:O', 'event_members:emO']))
  })
})

describe('a split pushed across batches while the receiver edits the override (#288, round 1)', () => {
  type Kind = 'backward' | 'equal-start' | 'forward'
  /** The phone's split: backward (the slot dragged before the series' start, old master deleted), equal start (old master deleted), or forward (old series ended, then deleted). */
  async function splitKind(phone: SimDevice, kind: Kind) {
    if (kind === 'backward') {
      await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-01T17:00:00', end_time: '2026-12-01T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      await phone.update('events', 'O', { recurrence_parent_id: 'N', original_start: '2026-12-08T17:00:00' })
    } else if (kind === 'equal-start') {
      await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer (renamed)', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      await phone.update('events', 'O', { recurrence_parent_id: 'N' })
    } else {
      await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      await phone.update('events', 'O', { recurrence_parent_id: 'N' })
      await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
    }
    await phone.remove('events', 'S')
  }

  for (const kind of ['backward', 'equal-start', 'forward'] as const) {
    for (const winner of ['receiver', 'splitter'] as const) {
      for (const clocks of ['as set up', 'the split well after the series'] as const) {
        for (const first of ['ipad', 'phone'] as const) {
          it(`${kind} split, the ${winner}'s version newer, clocks ${clocks}, the ${first} syncing first: the override stays under the new master with its member`, async () => {
            const ck = new FakeCloudKit()
            const { ipad, phone, zone } = await seriesPair(ck, { phone: { engine: { batchSize: 1 } } })
            if (clocks !== 'as set up') {
              phone.tick(600_000)
              ipad.tick(600_000)
            }
            if (winner === 'splitter') phone.tick(120_000)
            await splitKind(phone, kind)
            if (winner === 'receiver') ipad.tick(60_000)
            await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
            // The iPad syncs after each of the phone's batches.
            ck.onAfter(async (call) => {
              if (call.method === 'modifyAtomic' && call.user === 'parent2') expect((await ipad.sync()).kind).toBe('ok')
            })
            const from = ck.calls.length
            expect((await phone.sync()).kind).toBe('ok')
            ck.onAfter(null)
            // The moves and the old master's deletion go as one atomic group.
            expect(sentNames(ck, 'parent2', from).find((b) => b.includes('events:O'))).toEqual(expect.arrayContaining(['events:N', 'events:O', 'events:S']))
            const devices = first === 'ipad' ? [ipad, phone] : [phone, ipad]
            await syncUntilQuiet(devices)
            await syncUntilQuiet(devices)
            await expectSplitEverywhere(ck, zone, [ipad, phone])
          })
        }
      }
    }
  }

  it('a forward split whose end of the old series CloudKit refuses, the splitter\'s clock far behind: the moved override waits for it, so the receiver\'s edit does not take it back', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck)
    // N's created_at comes out older than S's: only the end of S can tell the move.
    phone.clock -= 30 * 60_000
    await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await phone.update('events', 'O', { recurrence_parent_id: 'N' })
    await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:S', op: 'save', user: 'parent2', times: 1_000_000 })
    expect((await phone.sync()).kind).toBe('ok')
    expect(Object.keys(JSON.parse((await phone.kv('sync.heldBack'))!))).toEqual(['events:S'])
    // The override's move waits with the held-back end of its old series.
    expect((ck.rows(zone)['events:O'] as { recurrence_parent_id: string }).recurrence_parent_id).toBe('S')
    ipad.tick(60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    expect((await ipad.sync()).kind).toBe('ok')
    // CloudKit takes it after an app update: the end, then the move, which survives the edit.
    ck.clearInjections()
    phone.remake({ build: '2' })
    await syncUntilQuiet([phone, ipad])
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect(await events(d), d.name).toEqual(['N<-', 'O<N', 'S<-'])
      expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far field (iPad)')
    }
  })

  it('a backward split whose moves do not fit one group, the receiver\'s edit winning: the master created last keeps the override', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck, { phone: { engine: { batchSize: 1, maxGroup: 1 } } })
    phone.tick(600_000)
    ipad.tick(600_000)
    await splitKind(phone, 'backward')
    ipad.tick(60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    ck.onAfter(async (call) => {
      if (call.method === 'modifyAtomic' && call.user === 'parent2') expect((await ipad.sync()).kind).toBe('ok')
    })
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    ck.onAfter(null)
    // One by one: the move (sent again after the iPad's edit conflicted with it), then the deletion.
    const flat = sentNames(ck, 'parent2', from).flat()
    expect(flat.indexOf('events:N')).toBeLessThan(flat.indexOf('events:O'))
    expect(flat.lastIndexOf('events:O')).toBeLessThan(flat.indexOf('events:S'))
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
    for (const d of [ipad, phone]) expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far field (iPad)')
  })

  it("a forward split that keeps the old series, with another event deleted in the same push, one record per batch, the splitter's clock an hour behind: the old series' end goes in the group with the move (R2-2)", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck, { phone: { engine: { batchSize: 1 } } })
    await phone.insert('events', { id: 'X', household_id: 'h1', title: 'Dentist', start_time: '2026-12-05T09:00:00' })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    // N's created_at comes out older than S's: only the end of S can tell the move.
    phone.clock = Date.parse(String((await ipad.get('events', 'S'))!.created_at)) - 60 * 60_000
    ipad.tick(600_000)
    await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await phone.update('events', 'O', { recurrence_parent_id: 'N' })
    await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
    await phone.remove('events', 'X')
    // The iPad's concurrent edit of the override wins on stamps; it syncs after the phone's first batch.
    ipad.tick(2 * 60 * 60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    let raced = false
    ck.onAfter(async (call) => {
      if (raced || call.method !== 'modifyAtomic' || call.user !== 'parent2') return
      raced = true
      expect((await ipad.sync()).kind).toBe('ok')
    })
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    ck.onAfter(null)
    // The old master, already in the cloud, ahead of the new one (F1).
    expect(sentNames(ck, 'parent2', from)[0]).toEqual(['events:S', 'events:N', 'events:O', 'events:X'])
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect(await events(d), d.name).toEqual(['N<-', 'O<N', 'S<-'])
      expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far field (iPad)')
    }
    expect((ck.rows(zone)['events:O'] as { recurrence_parent_id: string }).recurrence_parent_id).toBe('N')
  })
})

describe('a held-back series master keeps back only the override saves it may concern (#288, R2-1)', () => {
  /** S with its override O (seriesPair), and another weekly series T with its override P, on both devices. */
  async function twoSeries(ck: FakeCloudKit) {
    const pair = await seriesPair(ck)
    await pair.phone.insert('events', { id: 'T', household_id: 'h1', title: 'Piano', start_time: '2026-12-03T17:00:00', end_time: '2026-12-03T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await pair.phone.insert('events', {
      id: 'P',
      household_id: 'h1',
      title: 'Piano moved',
      start_time: '2026-12-10T18:00:00',
      end_time: '2026-12-10T19:00:00',
      recurrence_parent_id: 'T',
      original_start: '2026-12-10T17:00:00',
    })
    expect((await pair.phone.sync()).kind).toBe('ok')
    expect((await pair.ipad.sync()).kind).toBe('ok')
    return pair
  }
  const status = async (d: SimDevice) => JSON.parse((await d.kv('sync.status'))!) as Record<string, unknown>
  const heldBack = async (d: SimDevice) => Object.keys(JSON.parse((await d.kv('sync.heldBack')) ?? '{}'))

  for (const how of ['too large', 'refused by CloudKit'] as const) {
    it(`S held back (${how}): an edit of the override of another series reaches the other device; an edit of S's own override waits with S`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone } = await twoSeries(ck)
      phone.tick(60_000)
      if (how === 'too large') await phone.update('events', 'S', { description: 'x'.repeat(1_050_000) })
      else {
        await phone.update('events', 'S', { title: 'Soccer!' })
        ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:S', op: 'save', user: 'parent2', times: 1_000_000 })
      }
      expect((await phone.sync()).kind).toBe('ok')
      expect(await heldBack(phone)).toEqual(['events:S'])
      phone.tick(60_000)
      await phone.update('events', 'P', { title: 'Piano at the hall (phone)' })
      await phone.update('events', 'O', { title: 'Soccer at the near field (phone)' })
      for (let i = 0; i < 3; i++) {
        phone.tick(60_000)
        expect((await phone.sync()).kind).toBe('ok')
      }
      expect(await status(phone)).toMatchObject({ heldBack: 1, savesWaiting: 1 })
      expect((await phone.changeLog()).map((e) => e.row_id)).toEqual(['S', 'O'])
      expect((await ipad.sync()).kind).toBe('ok')
      expect((await ipad.get('events', 'P'))?.title).toBe('Piano at the hall (phone)')
      expect((await ipad.get('events', 'O'))?.title).toBe('Soccer at the far field')
      // Once S goes (after the update, or shortened), its override follows.
      ck.clearInjections()
      if (how === 'too large') await phone.update('events', 'S', { description: 'Bring water' })
      phone.remake({ build: '2' })
      await syncUntilQuiet([phone, ipad])
      expect((await ipad.get('events', 'O'))?.title).toBe('Soccer at the near field (phone)')
      expect(await phone.changeLog()).toEqual([])
    })
  }

  it("a split of a held-back series, pushed again and again before the update while the receiver edits the override, the splitter's clock far behind: the new master and the move wait with the old series' end, so the edit does not take the override back", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck)
    // N's created_at comes out older than S's: only the end of S can tell the move.
    phone.clock -= 30 * 60_000
    await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await phone.update('events', 'O', { recurrence_parent_id: 'N' })
    await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:S', op: 'save', user: 'parent2', times: 1_000_000 })
    ipad.tick(60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    for (let i = 0; i < 3; i++) {
      expect((await phone.sync()).kind).toBe('ok')
      phone.tick(60_000)
    }
    expect(await heldBack(phone)).toEqual(['events:S'])
    expect(await status(phone)).toMatchObject({ heldBack: 1, savesWaiting: 2 })
    // Nothing of the split is in the cloud: another device keeps the series as it was.
    expect(ck.rowNames(zone)).not.toContain('events:N')
    expect((ck.rows(zone)['events:O'] as { recurrence_parent_id: string }).recurrence_parent_id).toBe('S')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await events(ipad)).toEqual(['O<S', 'S<-'])
    // CloudKit takes S after an app update: the end, the new master and the move go together, and the move survives the edit.
    ck.clearInjections()
    phone.remake({ build: '2' })
    await syncUntilQuiet([phone, ipad])
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect(await events(d), d.name).toEqual(['N<-', 'O<N', 'S<-'])
      expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far field (iPad)')
    }
  })

  for (const shift of [0, 1]) {
    it(`a split while another series is held back waits whole${shift ? ', also one that moves the time (+1 h)' : ''}: the other device keeps the series as it was, not its end without the new series; all of it goes once the held-back series does`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone } = await twoSeries(ck)
      phone.tick(60_000)
      await phone.update('events', 'T', { description: 'x'.repeat(1_050_000) })
      expect((await phone.sync()).kind).toBe('ok')
      expect(await heldBack(phone)).toEqual(['events:T'])
      phone.tick(60_000)
      const at = `2026-12-09T${17 + shift}:00:00`
      await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: at, end_time: `2026-12-09T${18 + shift}:00:00`, recurrence_rule: 'FREQ=WEEKLY' })
      await phone.update('events', 'O', { recurrence_parent_id: 'N', original_start: at })
      await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
      expect((await phone.sync()).kind).toBe('ok')
      expect(await status(phone)).toMatchObject({ heldBack: 1, savesWaiting: 3 })
      expect(ck.rowNames(zone)).not.toContain('events:N')
      expect((ck.rows(zone)['events:S'] as { recurrence_rule: string }).recurrence_rule).toBe('FREQ=WEEKLY')
      expect((await ipad.sync()).kind).toBe('ok')
      expect(await events(ipad)).toEqual(['O<S', 'P<T', 'S<-', 'T<-'])
      phone.tick(60_000)
      await phone.update('events', 'T', { description: 'Bring the music' })
      await syncUntilQuiet([phone, ipad])
      for (const d of [ipad, phone]) expect(await events(d), d.name).toEqual(['N<-', 'O<N', 'P<T', 'S<-', 'T<-'])
      expect(await phone.changeLog()).toEqual([])
    })
  }

  for (const split of [false, true]) {
    it(`an edit of an unrelated series that ends, while another series is held back, ${split ? 'waits while a split waits (the push cannot tell it from the old master a split ends), then goes' : 'goes when no split is pending'} (F2)`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone } = await twoSeries(ck)
      await phone.insert('events', { id: 'C', household_id: 'h1', title: 'Swim course', start_time: '2026-12-04T17:00:00', end_time: '2026-12-04T18:00:00', recurrence_rule: 'FREQ=WEEKLY;COUNT=10' })
      expect((await phone.sync()).kind).toBe('ok')
      expect((await ipad.sync()).kind).toBe('ok')
      phone.tick(60_000)
      await phone.update('events', 'T', { description: 'x'.repeat(1_050_000) })
      expect((await phone.sync()).kind).toBe('ok')
      phone.tick(60_000)
      if (split) {
        await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        await phone.update('events', 'O', { recurrence_parent_id: 'N' })
        await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
      }
      await phone.update('events', 'C', { title: 'Swim course (pool B)' })
      for (let i = 0; i < 2; i++) {
        phone.tick(60_000)
        expect((await phone.sync()).kind).toBe('ok')
      }
      expect((await ipad.sync()).kind).toBe('ok')
      expect((await ipad.get('events', 'C'))?.title).toBe(split ? 'Swim course' : 'Swim course (pool B)')
      expect(await status(phone)).toMatchObject({ heldBack: 1, savesWaiting: split ? 4 : 0 })
      phone.tick(60_000)
      await phone.update('events', 'T', { description: 'Bring the music' })
      await syncUntilQuiet([phone, ipad])
      expect((await ipad.get('events', 'C'))?.title).toBe('Swim course (pool B)')
      expect(await phone.changeLog()).toEqual([])
    })
  }

  // F1: the moves do not go as one group (more than maxGroup, or halved after limitExceeded), and
  // CloudKit refuses the old master's split edit for good, in the same push or the next one.
  for (const how of ['one record per batch, maxGroup 1', 'halved to single records'] as const) {
    for (const when of ['same push', 'next push'] as const) {
      it(`a split whose old master's end CloudKit refuses for good, ${how}, ${when}: the old master goes first, so the new master is still pending and the move waits with it; the receiver's edit does not take the override back`, async () => {
        const ck = new FakeCloudKit()
        const { ipad, phone, zone } = await seriesPair(ck, how === 'halved to single records' ? {} : { phone: { engine: { batchSize: 1, maxGroup: 1 } } })
        await phone.insert('events', { id: 'X', household_id: 'h1', title: 'Dentist', start_time: '2026-12-05T09:00:00' })
        expect((await phone.sync()).kind).toBe('ok')
        expect((await ipad.sync()).kind).toBe('ok')
        // N's created_at comes out older than S's: only the end of S can tell the move.
        phone.clock = Date.parse(String((await ipad.get('events', 'S'))!.created_at)) - 60 * 60_000
        ipad.tick(600_000)
        await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        await phone.update('events', 'O', { recurrence_parent_id: 'N' })
        await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
        await phone.remove('events', 'X')
        ipad.tick(2 * 60 * 60_000)
        await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
        if (how === 'halved to single records') ck.itemLimit = 1
        const refuse = () => ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:S', op: 'save', user: 'parent2', times: 1_000_000 })
        if (when === 'same push') {
          refuse()
          await phone.sync()
        } else {
          // The first request goes; the next fails as a whole and stops the push; the next push has S refused.
          let n = 0
          ck.onAfter(async (c) => {
            if (c.user === 'parent2' && c.method === 'modifyAtomic' && ++n === 1) ck.inject({ method: 'modifyAtomic', code: 'zoneBusy', user: 'parent2' })
          })
          await phone.sync()
          ck.onAfter(null)
          refuse()
          phone.tick(60_000)
          await phone.sync()
        }
        for (let i = 0; i < 2; i++) {
          phone.tick(60_000)
          await phone.sync()
        }
        // The move is never in the cloud without the old series' end (S either landed first, or is held back and the move waits).
        const cloud = ck.rows(zone) as Record<string, { recurrence_parent_id?: string; recurrence_rule?: string }>
        if (cloud['events:O'].recurrence_parent_id === 'N') expect(cloud['events:S'].recurrence_rule).toContain('UNTIL=')
        else expect(await heldBack(phone)).toEqual(['events:S'])
        expect((await ipad.sync()).kind).toBe('ok')
        ck.clearInjections()
        ck.itemLimit = 400
        phone.remake({ build: '2' })
        await syncUntilQuiet([phone, ipad])
        await syncUntilQuiet([ipad, phone])
        for (const d of [ipad, phone]) {
          expect(await events(d), d.name).toEqual(['N<-', 'O<N', 'S<-'])
          expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far field (iPad)')
        }
      })
    }
  }

  // #314: a split that keeps the old series S (no events deletion in the push) while another
  // series T is edited, CloudKit refusing T's save for good. S's end, T, the new master N and
  // the move go as one group, so S's end never lands in a batch or half ahead of T's refusal,
  // which then holds back N and the move (the old series ending at the cut without the new one).
  for (const how of ['one record per batch', 'halved after limitExceeded'] as const) {
    it(`a split that keeps the old series while another series' save is refused for good, ${how}: the old series' end, the other series, the new master and the move go as one group, so no device sees the old series end without the new one (#314)`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone } = await seriesPair(ck, how === 'one record per batch' ? { phone: { engine: { batchSize: 1 } } } : {})
      await phone.insert('events', { id: 'T', household_id: 'h1', title: 'Piano', start_time: '2026-12-03T17:00:00', end_time: '2026-12-03T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      expect((await phone.sync()).kind).toBe('ok')
      expect((await ipad.sync()).kind).toBe('ok')
      phone.tick(60_000)
      await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      await phone.update('events', 'O', { recurrence_parent_id: 'N' })
      await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
      await phone.update('events', 'T', { title: 'Piano (new teacher)' })
      if (how === 'halved after limitExceeded') {
        // Three lists ahead of the events: without the group, the first half (l1, l2, l3, S) carries S's end and saves.
        for (const id of ['l1x', 'l2x', 'l3x']) await phone.insert('lists', { id, household_id: 'h1', name: `List ${id}` })
        ck.itemLimit = 4
      }
      ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:T', op: 'save', user: 'parent2', times: 1_000_000 })
      const from = ck.calls.length
      for (let i = 0; i < 3; i++) {
        phone.tick(60_000)
        await phone.sync()
      }
      const cloud = ck.rows(zone) as Record<string, { recurrence_rule?: string; recurrence_parent_id?: string }>
      expect(cloud['events:S'].recurrence_rule).toBe('FREQ=WEEKLY')
      expect(cloud['events:O'].recurrence_parent_id).toBe('S')
      expect(ck.rowNames(zone)).not.toContain('events:N')
      if (how === 'halved after limitExceeded') expect(ck.rowNames(zone)).toContain('lists:l3x')
      expect(await heldBack(phone)).toEqual(['events:T'])
      expect(await status(phone)).toMatchObject({ heldBack: 1, savesWaiting: 3 })
      ck.itemLimit = 400
      expect((await ipad.sync()).kind).toBe('ok')
      expect(await events(ipad)).toEqual(['O<S', 'S<-', 'T<-'])
      expect((await ipad.get('events', 'S'))?.recurrence_rule).toBe('FREQ=WEEKLY')
      expect(sentNames(ck, 'parent2', from)[0]).toEqual(
        how === 'one record per batch' ? ['events:S', 'events:T', 'events:N', 'events:O'] : ['lists:l1x', 'lists:l2x', 'lists:l3x', 'events:S', 'events:T', 'events:N', 'events:O']
      )
      expect(ck.calls.slice(from).find((c) => c.method === 'modifyAtomic' && c.user === 'parent2')?.groups).toEqual(['moves'])
      // Once T goes (edited again), the split goes whole.
      ck.clearInjections()
      phone.tick(60_000)
      await phone.update('events', 'T', { title: 'Piano (Ms. Lee)' })
      await syncUntilQuiet([phone, ipad])
      await syncUntilQuiet([ipad, phone])
      for (const d of [ipad, phone]) {
        expect(await events(d), d.name).toEqual(['N<-', 'O<N', 'S<-', 'T<-'])
        expect((await d.get('events', 'S'))?.recurrence_rule, d.name).toBe('FREQ=WEEKLY;UNTIL=20261208T235959Z')
        expect((await d.get('events', 'T'))?.title, d.name).toBe('Piano (Ms. Lee)')
      }
      expect(await phone.changeLog()).toEqual([])
    })
  }
})

describe('a push conflict pulled first, the pull bringing a newer state of the record (#288, round 1)', () => {
  const titles = async (d: SimDevice) => (await d.all('events')).map((e) => `${e.id}<${e.recurrence_parent_id ?? '-'}:${e.title}`)

  async function conflictThenChange(what: 'edit' | 'delete', strict?: (table: string, row: Readonly<Record<string, unknown>>) => string | null) {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck, strict ? { ipad: { engine: { extraValidate: strict } } } : {})
    ipad.tick(30_000)
    await ipad.update('events', 'O', { title: 'iPad title' })
    let stage = 0
    // Between the iPad's pull and push, the phone splits (keeping the old series).
    ck.onBefore(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'owner' || stage !== 0) return
      stage = 1
      await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      await phone.update('events', 'O', { recurrence_parent_id: 'N', ...(strict ? { title: 'Far field!' } : {}) })
      await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
      expect((await phone.sync()).kind).toBe('ok')
    })
    // Right after the conflict answer, before the iPad's pull: the phone changes the override again.
    ck.onAfter(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'owner' || stage !== 1) return
      stage = 2
      ck.onBefore(null)
      ck.onAfter(null)
      phone.tick(120_000)
      if (what === 'edit') await phone.update('events', 'O', { title: 'Phone title v3' })
      else await phone.remove('events', 'O')
      expect((await phone.sync()).kind).toBe('ok')
    })
    expect((await ipad.sync()).kind).toBe('ok')
    expect(ck.stats.serverRecordChanged).toBeGreaterThan(0)
    return { ck, ipad, phone, zone }
  }

  it('the phone edits it again: the iPad does not go back to the older version the conflict returned', async () => {
    const { ck, ipad, phone, zone } = await conflictThenChange('edit')
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    expect(await titles(ipad)).toEqual(await titles(phone))
    expect((ck.rows(zone)['events:O'] as { title: string }).title).toBe((await ipad.get('events', 'O'))!.title)
  })

  it('the phone deletes it: the iPad does not bring it back', async () => {
    const { ck, ipad, phone, zone } = await conflictThenChange('delete')
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    expect(await titles(ipad)).toEqual(await titles(phone))
    expect(await ipad.get('events', 'O')).toBeNull()
    expect(ck.rowNames(zone)).not.toContain('events:O')
  })

  it('the phone deletes it and the iPad refuses the version the conflict returned: no stale version waits next to the tombstone, so the update brings nothing back', async () => {
    const strict = (table: string, row: Readonly<Record<string, unknown>>) => (table === 'events' && String(row.title).endsWith('!') ? 'stricter' : null)
    const { ck, ipad, phone, zone } = await conflictThenChange('delete', strict)
    await syncUntilQuiet([ipad, phone])
    ipad.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    expect(await titles(ipad)).toEqual(await titles(phone))
    expect(await ipad.get('events', 'O')).toBeNull()
    expect(ck.rowNames(zone)).not.toContain('events:O')
  })
})

describe('an override held here without its master (#289)', () => {
  const strict = (table: string, row: Readonly<Record<string, unknown>>) => (table === 'events' && String(row.title).endsWith('!') ? 'stricter' : null)

  it('edited by the person while its new master waits in quarantine: the push keeps the master its version names, and the row takes it back once it applies', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck, { ipad: { engine: { extraValidate: strict } } })
    await split(phone, 'Soccer!')
    await phone.update('events', 'O', { title: 'Soccer far field!' })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    // Out of the old master's cascade, with no master here (N is quarantined), and the master kept aside.
    expect(await events(ipad)).toEqual(['O<-'])
    expect(JSON.parse((await ipad.kv('sync.detached'))!)).toEqual({ 'events:O': 'N' })
    ipad.tick(60_000)
    await ipad.update('events', 'O', { start_time: '2026-12-09T19:00:00' })
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    expect((ck.rows(zone)['events:O'] as { recurrence_parent_id: string | null }).recurrence_parent_id).toBe('N')
    expect(await events(phone)).toEqual(['N<-', 'O<N'])
    expect(await members(phone)).toEqual(['emO@O'])
    // N is renamed to a title this build takes: it applies, and O is under it again here, nothing pushed for that.
    await phone.update('events', 'N', { title: 'Soccer' })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await events(ipad)).toEqual(['N<-', 'O<N'])
    expect(await ipad.kv('sync.detached')).toBeNull()
    expect(await ipad.changeLog()).toEqual([])
    // After the update, O's own version applies too.
    ipad.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect(await events(d), d.name).toEqual(['N<-', 'O<N'])
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })

  it('split again while it waits (the old master kept, a second new master it refuses too): the entry follows the newer version, so an edit here does not undo the second split', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      ipad: { engine: { extraValidate: strict } },
      seed: async (d) => {
        await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        await d.insert('events', { id: 'O', household_id: 'h1', title: 'Soccer far', start_time: '2026-12-30T18:00:00', end_time: '2026-12-30T19:00:00', recurrence_parent_id: 'S', original_start: '2026-12-30T17:00:00' })
      },
    })
    // Split 1: N1 (refused here), O under N1, S deleted.
    await phone.insert('events', { id: 'N1', household_id: 'h1', title: 'Soccer!', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await phone.update('events', 'O', { recurrence_parent_id: 'N1' })
    await phone.remove('events', 'S')
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(JSON.parse((await ipad.kv('sync.detached'))!)).toEqual({ 'events:O': 'N1' })
    // Split 2: N1 kept (ended before the cut), N2 (refused here too), O under N2.
    await phone.insert('events', { id: 'N2', household_id: 'h1', title: 'Soccer late!', start_time: '2026-12-23T17:00:00', end_time: '2026-12-23T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await phone.update('events', 'O', { recurrence_parent_id: 'N2' })
    await phone.update('events', 'N1', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261222T235959Z' })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(JSON.parse((await ipad.kv('sync.detached'))!)).toEqual({ 'events:O': 'N2' })
    ipad.tick(60_000)
    await ipad.update('events', 'O', { title: 'Soccer far (iPad)' })
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    expect((ck.rows(zone)['events:O'] as { recurrence_parent_id: string | null }).recurrence_parent_id).toBe('N2')
    ipad.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) expect((await d.get('events', 'O'))?.recurrence_parent_id, d.name).toBe('N2')
  })

  // Review of #419, a fuzz seed of its own: the master changed, but the original start stayed the deleted master's.
  for (const edited of ['before', 'after'] as const) {
    it(`split again backward while it waits (the first new master deleted, a second one it refuses too), the iPad editing it ${edited} it pulls that: the push sends the second master with its own slot`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone } = await seriesPair(ck, { ipad: { engine: { extraValidate: strict } } })
      await split(phone, 'Soccer!')
      expect((await phone.sync()).kind).toBe('ok')
      expect((await ipad.sync()).kind).toBe('ok')
      expect(await events(ipad)).toEqual(['O<-'])
      expect(JSON.parse((await ipad.kv('sync.detached'))!)).toEqual({ 'events:O': 'N' })
      // Everything of N a day earlier, before its start: N2 on Mondays, O's slot moved with it, N deleted.
      await phone.insert('events', { id: 'N2', household_id: 'h1', title: 'Soccer again!', start_time: '2026-11-30T17:00:00', end_time: '2026-11-30T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      await phone.update('events', 'O', { recurrence_parent_id: 'N2', original_start: '2026-12-07T17:00:00' })
      await phone.remove('events', 'N')
      expect((await phone.sync()).kind).toBe('ok')
      const edit = async () => {
        ipad.tick(60_000)
        await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
      }
      if (edited === 'before') await edit()
      else {
        // Only the row here follows: nothing is pushed for it.
        const sent: string[] = []
        ck.onBefore(async (call) => {
          if (call.method === 'modifyAtomic') sent.push(...(call.names ?? []))
        })
        expect((await ipad.sync()).kind).toBe('ok')
        ck.onBefore(null)
        expect(sent).toEqual([])
        await edit()
      }
      await syncUntilQuiet([ipad, phone])
      await syncUntilQuiet([phone, ipad])
      expect(ck.rows(zone)['events:O']).toMatchObject({ title: 'Soccer far field (iPad)', recurrence_parent_id: 'N2', original_start: '2026-12-07T17:00:00' })
      ipad.remake({ build: '2', extraValidate: undefined })
      await syncUntilQuiet([ipad, phone])
      for (const d of [ipad, phone]) {
        expect(await events(d), d.name).toEqual(['N2<-', 'O<N2'])
        // Its day in the series is replaced by O, so the day does not show twice.
        expect((await d.get('events', 'O'))?.original_start, d.name).toBe('2026-12-07T17:00:00')
        expect(await members(d), d.name).toEqual(['emO@O'])
      }
    })
  }

  it('its master is deleted elsewhere without it: it goes with it, and its deletion is pushed', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck, { ipad: { engine: { extraValidate: strict } } })
    await split(phone, 'Soccer!')
    await phone.update('events', 'O', { title: 'Soccer far field!' })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await events(ipad)).toEqual(['O<-'])
    // Another device's deletion of N that does not carry O's (its device held O in quarantine).
    ck.remove(zone, 'events:N')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await events(ipad)).toEqual([])
    expect(await members(ipad)).toEqual([])
    expect(await ipad.kv('sync.detached')).toBeNull()
    expect(ck.rowNames(zone).filter((n) => /^event/.test(n))).toEqual([])
  })
})

describe("a device that holds a split's new master in quarantine edits the moved override while its old master still holds there (#347)", () => {
  /** The phone's build refuses event titles that end with "!": the split's new master N waits in its quarantine. */
  const strict = (table: string, row: Readonly<Record<string, unknown>>) => (table === 'events' && String(row.title).endsWith('!') ? 'stricter' : null)
  const quarantined = async (d: SimDevice) => (await d.quarantine()).map((q) => [q.record_name, q.reason])
  const cloudO = (ck: FakeCloudKit, zone: Parameters<FakeCloudKit['rows']>[0]) => ck.rows(zone)['events:O'] as Record<string, unknown>

  /**
   * Fuzz seed 320473: the iPad splits S backward (N, O moved to it, S deleted), one record per batch, and
   * turns sync off after N and the move went but before S's deletion did; the join brings S back. The
   * phone pulls the split: N waits in quarantine there (`invalid`), and so does the moved version of O
   * (`parent_unknown`), while its own row of O stays under S, which still holds.
   */
  async function splitWhoseDeletionIsLost(ck: FakeCloudKit) {
    const { ipad, phone, zone } = await seriesPair(ck, { ipad: { engine: { batchSize: 1, maxGroup: 1 } }, phone: { engine: { extraValidate: strict } } })
    // The iPad's clock is behind the time S was created (devices drift): N is created before S on the clocks.
    ipad.clock -= 5 * 60_000
    await split(ipad, 'Soccer!')
    ck.inject({ method: 'modifyAtomic', code: 'zoneBusy', record: 'events:S', op: 'delete', user: 'owner' })
    expect(await ipad.sync()).toMatchObject({ kind: 'error', code: 'zoneBusy' })
    expect(cloudO(ck, zone)).toMatchObject({ recurrence_parent_id: 'N', original_start: '2026-12-08T17:00:00' })
    await turnOffSync(ipad.db)
    expect((await ipad.engine.join(zone)).kind).toBe('joined')
    expect(await events(ipad)).toEqual(['N<-', 'O<N', 'S<-'])
    expect((await phone.sync()).kind).toBe('ok')
    expect(await events(phone)).toEqual(['O<S', 'S<-'])
    expect(await quarantined(phone)).toEqual([
      ['events:N', 'invalid'],
      ['events:O', 'parent_unknown'],
    ])
    return { ipad, phone, zone }
  }

  it("fuzz seed 320473: the phone's stale edit of O wins on stamps; its push keeps the split's master, so O stays under N on every device, with the edit", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await splitWhoseDeletionIsLost(ck)
    phone.tick(60_000)
    await phone.update('events', 'O', { title: 'Soccer far field (phone)' })
    // The pull checks the quarantined version of O again (its master's arrival is awaited): it loses to the
    // edit on stamps, and the phone takes its change tag. The edit took its master and original start too:
    // held here without a master, which the push sent.
    expect((await phone.sync()).kind).toBe('ok')
    expect(cloudO(ck, zone)).toMatchObject({ title: 'Soccer far field (phone)', recurrence_parent_id: 'N', original_start: '2026-12-08T17:00:00' })
    expect(await events(phone)).toEqual(['O<-', 'S<-'])
    expect(await phone.get('events', 'O')).toMatchObject({ original_start: '2026-12-08T17:00:00' })
    expect(JSON.parse((await phone.kv('sync.detached'))!)).toEqual({ 'events:O': 'N' })
    expect(await phone.changeLog()).toEqual([])
    await syncUntilQuiet([ipad, phone])
    expect(await events(ipad)).toEqual(['N<-', 'O<N', 'S<-'])
    // After the update N applies on the phone, and O is under it again there, nothing pushed for that.
    phone.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([phone, ipad])
    expect(await phone.changeLog()).toEqual([])
    for (const d of [ipad, phone]) {
      expect(await events(d), d.name).toEqual(['N<-', 'O<N', 'S<-'])
      expect(await members(d), d.name).toEqual(['emO@O'])
      expect(await d.get('events', 'O'), d.name).toMatchObject({ title: 'Soccer far field (phone)', original_start: '2026-12-08T17:00:00' })
      expect(await d.quarantine(), d.name).toEqual([])
      expect(await d.kv('sync.detached'), d.name).toBeNull()
    }
    expect(cloudO(ck, zone)).toMatchObject({ recurrence_parent_id: 'N' })
  })

  it('the same, the iPad editing O too before it pulls the edit, its clock ahead again: both versions name N, so the master created first on the clocks (S) never comes into it', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await splitWhoseDeletionIsLost(ck)
    phone.tick(60_000)
    await phone.update('events', 'O', { title: 'Soccer far field (phone)' })
    expect((await phone.sync()).kind).toBe('ok')
    ipad.tick(15 * 60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    await syncUntilQuiet([ipad, phone])
    phone.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect(await events(d), d.name).toEqual(['N<-', 'O<N', 'S<-'])
      expect(await members(d), d.name).toEqual(['emO@O'])
      expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far field (iPad)')
      expect(await d.quarantine(), d.name).toEqual([])
    }
    expect(cloudO(ck, zone)).toMatchObject({ recurrence_parent_id: 'N', original_start: '2026-12-08T17:00:00' })
  })

  it('a split that keeps the old series (it ends before the cut), N refused on the phone, the phone editing O: O stays under N, not under the series that ended before its slot', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck, { phone: { engine: { extraValidate: strict } } })
    await ipad.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer!', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await ipad.update('events', 'O', { recurrence_parent_id: 'N' })
    await ipad.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await phone.sync()).kind).toBe('ok')
    expect(await events(phone)).toEqual(['O<S', 'S<-'])
    phone.tick(60_000)
    await phone.update('events', 'O', { title: 'Soccer far field (phone)' })
    expect((await phone.sync()).kind).toBe('ok')
    expect(cloudO(ck, zone)).toMatchObject({ title: 'Soccer far field (phone)', recurrence_parent_id: 'N' })
    await syncUntilQuiet([ipad, phone])
    phone.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect(await events(d), d.name).toEqual(['N<-', 'O<N', 'S<-'])
      expect(await members(d), d.name).toEqual(['emO@O'])
      expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far field (phone)')
    }
  })

  it("the same split landing between the phone's pull and its push of the edit: the conflict is pulled first, and the push keeps N", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck, { phone: { engine: { extraValidate: strict } } })
    phone.tick(60_000)
    await phone.update('events', 'O', { title: 'Soccer far field (phone)' })
    ck.onBefore(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'parent2') return
      ck.onBefore(null)
      await ipad.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer!', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      await ipad.update('events', 'O', { recurrence_parent_id: 'N' })
      await ipad.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
      expect((await ipad.sync()).kind).toBe('ok')
    })
    const conflicts = ck.stats.serverRecordChanged
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.stats.serverRecordChanged).toBeGreaterThan(conflicts)
    expect(cloudO(ck, zone)).toMatchObject({ title: 'Soccer far field (phone)', recurrence_parent_id: 'N' })
    expect(await events(phone)).toEqual(['O<-', 'S<-'])
    await syncUntilQuiet([ipad, phone])
    phone.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect(await events(d), d.name).toEqual(['N<-', 'O<N', 'S<-'])
      expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far field (phone)')
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })

  it('held here without its master (N1) when a second split elsewhere moves it to another master this build refuses (N2), the phone editing it meanwhile: its push keeps N2', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      phone: { engine: { extraValidate: strict } },
      seed: async (d) => {
        await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        await d.insert('events', { id: 'O', household_id: 'h1', title: 'Soccer far', start_time: '2026-12-30T18:00:00', end_time: '2026-12-30T19:00:00', recurrence_parent_id: 'S', original_start: '2026-12-30T17:00:00' })
      },
    })
    // Split 1: N1 (refused on the phone), O under N1, S deleted: the phone holds O without a master.
    await ipad.insert('events', { id: 'N1', household_id: 'h1', title: 'Soccer!', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await ipad.update('events', 'O', { recurrence_parent_id: 'N1' })
    await ipad.remove('events', 'S')
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await phone.sync()).kind).toBe('ok')
    expect(JSON.parse((await phone.kv('sync.detached'))!)).toEqual({ 'events:O': 'N1' })
    // Split 2 on the iPad (N1 kept, ended before the cut; N2 refused on the phone too), and the phone edits O before it pulls it.
    await ipad.insert('events', { id: 'N2', household_id: 'h1', title: 'Soccer late!', start_time: '2026-12-23T17:00:00', end_time: '2026-12-23T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await ipad.update('events', 'O', { recurrence_parent_id: 'N2' })
    await ipad.update('events', 'N1', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261222T235959Z' })
    expect((await ipad.sync()).kind).toBe('ok')
    phone.tick(60_000)
    await phone.update('events', 'O', { title: 'Soccer far (phone)' })
    expect((await phone.sync()).kind).toBe('ok')
    expect(cloudO(ck, zone)).toMatchObject({ title: 'Soccer far (phone)', recurrence_parent_id: 'N2' })
    expect(JSON.parse((await phone.kv('sync.detached'))!)).toEqual({ 'events:O': 'N2' })
    await syncUntilQuiet([ipad, phone])
    phone.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect((await d.get('events', 'O'))?.recurrence_parent_id, d.name).toBe('N2')
      expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far (phone)')
    }
  })

  it('held here without its master (N1) when a second split elsewhere moves it to another master this build takes (N2), the phone editing it meanwhile: the edit takes N2 and its push keeps it', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      phone: { engine: { extraValidate: strict } },
      seed: async (d) => {
        await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        await d.insert('events', { id: 'O', household_id: 'h1', title: 'Soccer far', start_time: '2026-12-30T18:00:00', end_time: '2026-12-30T19:00:00', recurrence_parent_id: 'S', original_start: '2026-12-30T17:00:00' })
      },
    })
    // Split 1: N1 (refused on the phone), O under N1, S deleted: the phone holds O without a master.
    await ipad.insert('events', { id: 'N1', household_id: 'h1', title: 'Soccer!', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await ipad.update('events', 'O', { recurrence_parent_id: 'N1' })
    await ipad.remove('events', 'S')
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await phone.sync()).kind).toBe('ok')
    expect(JSON.parse((await phone.kv('sync.detached'))!)).toEqual({ 'events:O': 'N1' })
    // Split 2 on the iPad (N1 kept, ended before the cut; N2 taken by the phone's build), and the phone edits O before it pulls it.
    await ipad.insert('events', { id: 'N2', household_id: 'h1', title: 'Soccer late', start_time: '2026-12-23T17:00:00', end_time: '2026-12-23T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await ipad.update('events', 'O', { recurrence_parent_id: 'N2' })
    await ipad.update('events', 'N1', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261222T235959Z' })
    expect((await ipad.sync()).kind).toBe('ok')
    phone.tick(60_000)
    await phone.update('events', 'O', { title: 'Soccer far (phone)' })
    expect((await phone.sync()).kind).toBe('ok')
    // The edit won on stamps and took the master of the version it won over, which is here: no longer held without one.
    expect(cloudO(ck, zone)).toMatchObject({ title: 'Soccer far (phone)', recurrence_parent_id: 'N2' })
    expect(await events(phone)).toEqual(['N2<-', 'O<N2'])
    expect(await phone.kv('sync.detached')).toBeNull()
    expect(await phone.changeLog()).toEqual([])
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect((await d.get('events', 'O'))?.recurrence_parent_id, d.name).toBe('N2')
      expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far (phone)')
    }
    phone.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect(await events(d), d.name).toEqual(['N1<-', 'N2<-', 'O<N2'])
      expect((await d.get('events', 'O'))?.title, d.name).toBe('Soccer far (phone)')
      expect(await d.quarantine(), d.name).toEqual([])
    }
    expect(cloudO(ck, zone)).toMatchObject({ recurrence_parent_id: 'N2' })
  })

  it('a split made on the phone too, not in the cloud yet, while the iPad split the same series to a master the phone refuses: the phone keeps its own move, pushed over the other as before', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck, { phone: { engine: { extraValidate: strict } } })
    // The iPad splits S at 9 December (N refused on the phone), keeping S.
    await ipad.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer!', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await ipad.update('events', 'O', { recurrence_parent_id: 'N' })
    await ipad.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
    expect((await ipad.sync()).kind).toBe('ok')
    // The phone, which has not pulled it, splits S at the same occurrence a minute later.
    phone.tick(60_000)
    await phone.insert('events', { id: 'NP', household_id: 'h1', title: 'Soccer (phone)', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await phone.update('events', 'O', { recurrence_parent_id: 'NP' })
    await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
    await syncUntilQuiet([phone, ipad])
    expect(cloudO(ck, zone)).toMatchObject({ recurrence_parent_id: 'NP' })
    phone.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect((await d.get('events', 'O'))?.recurrence_parent_id, d.name).toBe('NP')
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })
})

describe('a save answered unknownItem, the record created again before the pull and held in quarantine here (N1)', () => {
  it('the stale deletion is not applied: the version in quarantine stands, and applies after the update', async () => {
    const ck = new FakeCloudKit()
    const strict = (table: string, row: Readonly<Record<string, unknown>>) => (table === 'lists' && String(row.name).endsWith('(replace)') ? 'stricter' : null)
    const { ipad, phone, zone } = await makePair(ck, { phone: { engine: { extraValidate: strict } } })
    const l1 = (await ipad.get('lists', 'l1'))!
    const li1 = (await ipad.get('list_items', 'li1'))!
    await phone.update('lists', 'l1', { name: 'Groceries (phone)' })
    ck.onBefore(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'parent2') return
      ck.onBefore(null)
      await ipad.remove('lists', 'l1')
      expect((await ipad.sync()).kind).toBe('ok')
    })
    ck.onAfter(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'parent2') return
      ck.onAfter(null)
      putRow(ck, zone, 'lists', { ...l1, name: 'Groceries (replace)', updated_at: '2026-12-01T11:00:00.000Z' }, '2026-12-01T11:00:00.000Z|dev-mac')
      putRow(ck, zone, 'list_items', { ...li1, updated_at: '2026-12-01T11:00:00.000Z' }, '2026-12-01T11:00:00.000Z|dev-mac')
    })
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.stats.unknownItem).toBe(1)
    expect((await phone.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([['lists:l1', 'invalid']])
    // The list is still in the cloud: nothing deleted it there.
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['lists:l1', 'list_items:li1']))
    await syncUntilQuiet([phone, ipad])
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['lists:l1', 'list_items:li1']))
    phone.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([phone, ipad])
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect((await d.get('lists', 'l1'))?.name, d.name).toBe('Groceries (replace)')
      expect(await d.get('list_items', 'li1'), d.name).not.toBeNull()
      expect(await d.quarantine(), d.name).toEqual([])
    }
  })
})

describe('a split group CloudKit cannot take in one request (#314)', () => {
  /** seriesPair's S and O, plus another weekly series T with an override X (member m1 on it), on both devices. */
  async function withT(ck: FakeCloudKit) {
    return makePair(ck, {
      seed: async (d) => {
        await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        await d.insert('events', {
          id: 'O',
          household_id: 'h1',
          title: 'Soccer at the far field',
          start_time: '2026-12-09T18:00:00',
          end_time: '2026-12-09T19:00:00',
          recurrence_parent_id: 'S',
          original_start: '2026-12-09T17:00:00',
        })
        await d.insert('event_members', { id: 'emO', event_id: 'O', member_id: 'm2' })
        await d.insert('events', { id: 'T', household_id: 'h1', title: 'Piano', start_time: '2026-12-03T17:00:00', end_time: '2026-12-03T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        await d.insert('events', { id: 'X', household_id: 'h1', title: 'Piano moved', start_time: '2026-12-10T18:00:00', recurrence_parent_id: 'T', original_start: '2026-12-10T17:00:00' })
        await d.insert('event_members', { id: 'emX', event_id: 'X', member_id: 'm1' })
      },
    })
  }
  /** A split that keeps S: new master N, O moved to it, S ended before the cut. */
  async function keepSplit(phone: SimDevice) {
    await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await phone.update('events', 'O', { recurrence_parent_id: 'N' })
    await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
  }
  const lastError = async (d: SimDevice) => (JSON.parse((await d.kv('sync.status')) ?? '{}') as { lastError?: unknown }).lastError ?? null

  for (const limit of [3, 2]) {
    for (const refused of ['a new series U', "an override X of another series"] as const) {
      it(`halved to ${limit} records per request, below the group's size, with ${refused} refused for good: the group is dropped without counting as a failure, so the split goes in the same push (F1)`, async () => {
        const ck = new FakeCloudKit()
        const { ipad, phone, zone } = await withT(ck)
        phone.tick(60_000)
        await keepSplit(phone)
        const name = refused === 'a new series U' ? 'events:U' : 'events:X'
        if (refused === 'a new series U') await phone.insert('events', { id: 'U', household_id: 'h1', title: 'Swim', start_time: '2026-12-04T17:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        else await phone.update('events', 'X', { title: 'Piano moved (room 2)' })
        ck.itemLimit = limit
        ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: name, op: 'save', user: 'parent2', times: 1_000_000 })
        const from = ck.calls.length
        phone.tick(60_000)
        expect((await phone.sync()).kind).toBe('ok')
        expect(ck.calls.slice(from).find((c) => c.method === 'modifyAtomic' && c.user === 'parent2')?.groups).toEqual(['moves'])
        const cloud = ck.rows(zone) as Record<string, { recurrence_rule?: string; recurrence_parent_id?: string }>
        expect(cloud['events:O'].recurrence_parent_id).toBe('N')
        expect(cloud['events:S'].recurrence_rule).toBe('FREQ=WEEKLY;UNTIL=20261208T235959Z')
        expect(await lastError(phone)).toBeNull()
        expect(Object.keys(JSON.parse((await phone.kv('sync.heldBack')) ?? '{}'))).toEqual([name])
        ck.itemLimit = 400
        expect((await ipad.sync()).kind).toBe('ok')
        expect((await ipad.get('events', 'O'))?.recurrence_parent_id).toBe('N')
        ck.clearInjections()
        phone.remake({ build: '2' })
        await syncUntilQuiet([phone, ipad])
        await syncUntilQuiet([ipad, phone])
        expect(await events(ipad)).toEqual(await events(phone))
        expect(await phone.changeLog()).toEqual([])
      })
    }
  }

  // The residual (8.1 step 2): a request CloudKit halves below the group's size sends the split
  // one record at a time, so with another series in the cloud refused for good the old series' end
  // can land ahead of it while the new master and the move wait. The move never lands without the
  // end, and every device converges once the other series goes.
  for (const limit of [3, 2]) {
    it(`halved to ${limit} records per request, another series T in the cloud refused for good: the residual (the end may land first), the move never without the end, and everything converges once T goes`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone } = await withT(ck)
      // Two more series in the cloud, A and B, edited with the split: they sort ahead of S, so once the
      // group is dropped the halves put S's end in one without T.
      for (const id of ['A', 'B']) await phone.insert('events', { id, household_id: 'h1', title: `Series ${id}`, start_time: '2026-12-05T09:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      expect((await phone.sync()).kind).toBe('ok')
      expect((await ipad.sync()).kind).toBe('ok')
      phone.tick(60_000)
      await keepSplit(phone)
      await phone.update('events', 'T', { title: 'Piano (new teacher)' })
      for (const id of ['A', 'B']) await phone.update('events', id, { title: `Series ${id} (edited)` })
      ck.itemLimit = limit
      ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:T', op: 'save', user: 'parent2', times: 1_000_000 })
      const from = ck.calls.length
      for (let i = 0; i < 3; i++) {
        phone.tick(60_000)
        await phone.sync()
      }
      // Sent as a group first, then without it.
      expect(ck.calls.slice(from).find((c) => c.method === 'modifyAtomic' && c.user === 'parent2')?.groups).toEqual(['moves'])
      const cloud = ck.rows(zone) as Record<string, { recurrence_rule?: string; recurrence_parent_id?: string }>
      // What holds whatever the halves: the new master and the move never in the cloud without S's end, and both wait
      // for T. S's end alone in the cloud is the residual, allowed here and not required.
      const sEnded = String(cloud['events:S'].recurrence_rule).includes('UNTIL=')
      expect(!('events:N' in cloud) || sEnded, 'the new master without the end').toBe(true)
      expect(cloud['events:O'].recurrence_parent_id !== 'N' || sEnded, 'the move without the end').toBe(true)
      expect(ck.rowNames(zone)).not.toContain('events:N')
      expect(cloud['events:O'].recurrence_parent_id).toBe('S')
      expect(Object.keys(JSON.parse((await phone.kv('sync.heldBack')) ?? '{}'))).toEqual(['events:T'])
      ck.itemLimit = 400
      expect((await ipad.sync()).kind).toBe('ok')
      expect(await events(ipad)).toEqual(['A<-', 'B<-', 'O<S', 'S<-', 'T<-', 'X<T'])
      ck.clearInjections()
      phone.tick(60_000)
      await phone.update('events', 'T', { title: 'Piano (Ms. Lee)' })
      await syncUntilQuiet([phone, ipad])
      await syncUntilQuiet([ipad, phone])
      for (const d of [ipad, phone]) {
        expect(await events(d), d.name).toEqual(['A<-', 'B<-', 'N<-', 'O<N', 'S<-', 'T<-', 'X<T'])
        expect((await d.get('events', 'S'))?.recurrence_rule, d.name).toBe('FREQ=WEEKLY;UNTIL=20261208T235959Z')
      }
      expect(await phone.changeLog()).toEqual([])
    })
  }
})

// #317 (F2): the split's own new master N is held back, refused for good by CloudKit or too large
// to send. The old series S keeps its end (or its deletion) back with N, whatever the batches, so
// no device sees S end at the cut without N; every device converges once N goes.
describe('a split whose own new master is held back (#317)', () => {
  const heldBack = async (d: SimDevice) => Object.keys(JSON.parse((await d.kv('sync.heldBack')) ?? '{}'))
  /** Whether a version of S ends the series: it is gone, or its rule has an UNTIL. */
  const ended = (s: { recurrence_rule?: unknown } | null | undefined) => !s || String(s.recurrence_rule).includes('UNTIL=')

  for (const kind of ['keeps', 'keeps, moving nothing,', 'deletes'] as const) {
    for (const how of ['refused for good', 'too large'] as const) {
      for (const batches of ['one batch', 'one record per batch', 'halved to 3', 'halved to 2'] as const) {
        // A split that moves nothing is not sent as one group (the push cannot tell it): S's end in a batch
        // ahead of N, which CloudKit then refuses, is the residual of 8.1 step 2, not checked here.
        if (kind === 'keeps, moving nothing,' && how === 'refused for good' && batches === 'one record per batch') continue
        it(`a split that ${kind} the old series, its new master ${how}, ${batches}: no device sees the old series end without the new one, and all of it goes once the new master does`, async () => {
          const ck = new FakeCloudKit()
          const { ipad, phone, zone } = await seriesPair(ck, batches === 'one record per batch' ? { phone: { engine: { batchSize: 1 } } } : {})
          phone.tick(60_000)
          const description = how === 'too large' ? 'x'.repeat(1_050_000) : null
          if (kind === 'keeps') {
            await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', description, start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
            await phone.update('events', 'O', { recurrence_parent_id: 'N' })
            await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
          } else if (kind === 'keeps, moving nothing,') {
            // Cut after O: the push cannot tell this split from an unrelated new series.
            await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', description, start_time: '2026-12-16T17:00:00', end_time: '2026-12-16T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
            await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261215T235959Z' })
          } else {
            await split(phone)
            if (description) await phone.update('events', 'N', { description })
          }
          if (batches === 'halved to 3') ck.itemLimit = 3
          if (batches === 'halved to 2') ck.itemLimit = 2
          if (how === 'refused for good') ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:N', op: 'save', user: 'parent2', times: 1_000_000 })
          for (let i = 0; i < 2; i++) {
            phone.tick(60_000)
            await phone.sync()
          }
          expect(await heldBack(phone)).toEqual(['events:N'])
          // The cloud ends S only with N there, so a device that pulls never does either.
          const cloud = ck.rows(zone) as Record<string, { recurrence_rule?: string; recurrence_parent_id?: string }>
          expect(!ended(cloud['events:S']) || 'events:N' in cloud, 'the cloud ends the old series without the new one').toBe(true)
          ck.itemLimit = 400
          expect((await ipad.sync()).kind).toBe('ok')
          expect(!ended(await ipad.get('events', 'S')) || !!(await ipad.get('events', 'N')), 'the iPad ends the old series without the new one').toBe(true)
          expect(await members(ipad)).toEqual(['emO@O'])
          // N goes: after the update, or shortened.
          ck.clearInjections()
          if (how === 'too large') await phone.update('events', 'N', { description: 'Bring water' })
          phone.remake({ build: '2' })
          await syncUntilQuiet([phone, ipad])
          await syncUntilQuiet([ipad, phone])
          for (const d of [ipad, phone]) {
            expect(await events(d), d.name).toEqual(kind === 'keeps' ? ['N<-', 'O<N', 'S<-'] : kind === 'deletes' ? ['N<-', 'O<N'] : ['N<-', 'O<S', 'S<-'])
            expect(await members(d), d.name).toEqual(['emO@O'])
            if (kind !== 'deletes') expect((await d.get('events', 'S'))?.recurrence_rule, d.name).toContain('UNTIL=')
          }
          expect(ck.rows(zone)['events:O']).toEqual(await phone.get('events', 'O'))
          expect(await phone.changeLog()).toEqual([])
        })
      }
    }
  }

  // The new master waits rather than being held back itself: it names a new member whose save CloudKit refuses
  // for good (review of #336, P2). A waiting new master keeps the end back as a held-back one does.
  it('a split that moves nothing, its new master waiting for a new member CloudKit refuses: the old series end waits with it', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck)
    phone.tick(60_000)
    await phone.insert('members', { id: 'm3', household_id: 'h1', name: 'Gran', role: 'admin', color: '#123456' })
    await phone.insert('events', { id: 'N', household_id: 'h1', member_id: 'm3', title: 'Soccer', start_time: '2026-12-16T17:00:00', end_time: '2026-12-16T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261215T235959Z' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'members:m3', op: 'save', user: 'parent2', times: 1_000_000 })
    for (let i = 0; i < 3; i++) {
      phone.tick(60_000)
      await phone.sync()
    }
    expect(Object.keys(JSON.parse((await phone.kv('sync.heldBack')) ?? '{}'))).toEqual(['members:m3'])
    const cloud = ck.rows(zone) as Record<string, { recurrence_rule?: string }>
    expect(cloud['events:S'].recurrence_rule, 'the end waits with N').toBe('FREQ=WEEKLY')
    expect('events:N' in cloud).toBe(false)
    ck.clearInjections()
    phone.remake({ build: '2' })
    await syncUntilQuiet([phone, ipad])
    expect(await events(ipad)).toEqual(['N<-', 'O<S', 'S<-'])
    expect((await ipad.get('events', 'S'))?.recurrence_rule).toBe('FREQ=WEEKLY;UNTIL=20261215T235959Z')
  })

  // What one unrelated held-back new series master X still keeps back (review of #336, P1 and P3). Only a
  // series that ends before X starts waits: its end could be a split's at X's cut. A series that ends later,
  // a single event's deletion, dinner moves and new dinners go.
  it('an unrelated new series held back keeps back only the saves of series that end before it starts', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('events', { id: 'E', household_id: 'h1', title: 'Swim', start_time: '2026-12-03T17:00:00', recurrence_rule: 'FREQ=WEEKLY;COUNT=10' })
        await d.insert('events', { id: 'F', household_id: 'h1', title: 'Choir', start_time: '2026-12-04T17:00:00', recurrence_rule: 'FREQ=WEEKLY;UNTIL=20270630T235959Z' })
        await d.insert('events', { id: 'Z', household_id: 'h1', title: 'Dentist', start_time: '2026-12-04T09:00:00' })
        await d.insert('meals', { id: 'D1', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Tacos' })
        await d.insert('events', { id: 'EM', household_id: 'h1', title: 'Tacos', start_time: '2026-12-07T18:00:00', meal_id: 'D1' })
      },
    })
    phone.tick(60_000)
    await phone.insert('events', { id: 'X', household_id: 'h1', title: 'Huge', description: 'x'.repeat(1_050_000), start_time: '2027-03-01T09:00:00', recurrence_rule: 'FREQ=MONTHLY' })
    await phone.update('events', 'EM', { start_time: '2026-12-08T18:00:00' })
    await phone.update('events', 'E', { title: 'Swim (pool B)' })
    await phone.update('events', 'F', { title: 'Choir (hall)' })
    await phone.remove('events', 'Z')
    await phone.update('meals', 'D1', { date: '2026-12-08' })
    await phone.insert('meals', { id: 'D2', household_id: 'h1', date: '2026-12-09', meal_type: 'dinner', title: 'Soup' })
    // New series that end: Y after X starts (with an edited occurrence), Y4 before.
    await phone.insert('events', { id: 'Y', household_id: 'h1', title: 'Piano', start_time: '2026-12-05T10:00:00', recurrence_rule: 'FREQ=WEEKLY;COUNT=30' })
    await phone.insert('events', { id: 'Yo', household_id: 'h1', title: 'Piano (recital)', start_time: '2026-12-12T15:00:00', recurrence_parent_id: 'Y', original_start: '2026-12-12T10:00:00' })
    await phone.insert('events', { id: 'Y4', household_id: 'h1', title: 'Course', start_time: '2026-12-05T12:00:00', recurrence_rule: 'FREQ=WEEKLY;COUNT=4' })
    for (let i = 0; i < 3; i++) {
      phone.tick(3_600_000)
      expect((await phone.sync()).kind).toBe('ok')
    }
    const cloud = ck.rows(zone) as Record<string, { title?: string; date?: string; start_time?: string }>
    expect('events:Z' in cloud, 'the deletion of a single event goes').toBe(false)
    expect(cloud['meals:D1'].date, 'a dinner move goes').toBe('2026-12-08')
    expect(cloud['events:EM'].start_time, "and its meal's event").toBe('2026-12-08T18:00:00')
    expect('meals:D2' in cloud, 'a new dinner goes').toBe(true)
    expect(cloud['events:F'].title, 'a series that ends after X starts goes').toBe('Choir (hall)')
    expect(['events:Y', 'events:Yo'].every((n) => n in cloud), 'a new series that ends after X starts goes').toBe(true)
    // The cost that remains: series that end before X starts wait for X.
    expect(cloud['events:E'].title).toBe('Swim')
    expect('events:Y4' in cloud).toBe(false)
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ heldBack: 1, savesWaiting: 2, deletionsWaiting: 0 })
    // X shortened: everything goes.
    await phone.update('events', 'X', { description: 'Monthly meeting' })
    await syncUntilQuiet([phone, ipad])
    expect((await ipad.get('events', 'E'))?.title).toBe('Swim (pool B)')
    expect((await ipad.all('events')).map((e) => e.id)).toEqual(['E', 'EM', 'F', 'X', 'Y', 'Y4', 'Yo'])
    expect(await phone.changeLog()).toEqual([])
  })

  // The rest of that cost (8.1 step 3). A series in the cloud that waits for X counts as a held-back master:
  // an edit of one of its overrides waits with it. Through events.member_id (ON DELETE SET NULL), member deletions
  // wait too. The deletion of another event and the dinner moves go (#405).
  it('an edit of an occurrence of a series that waits for an unrelated held-back new series waits too, and keeps back member deletions, but no other event deletion and no dinner', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('members', { id: 'm9', household_id: 'h1', name: 'Gran', role: 'child', color: '#123456' })
        await d.insert('events', { id: 'E', household_id: 'h1', title: 'Swim', start_time: '2026-12-03T17:00:00', recurrence_rule: 'FREQ=WEEKLY;COUNT=10' })
        await d.insert('events', { id: 'Eo', household_id: 'h1', title: 'Swim (gala)', start_time: '2026-12-10T18:00:00', recurrence_parent_id: 'E', original_start: '2026-12-10T17:00:00' })
        await d.insert('events', { id: 'Z', household_id: 'h1', title: 'Dentist', start_time: '2026-12-04T09:00:00' })
        await d.insert('meals', { id: 'D1', household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Tacos' })
      },
    })
    phone.tick(60_000)
    await phone.insert('events', { id: 'X', household_id: 'h1', title: 'Huge', description: 'x'.repeat(1_050_000), start_time: '2027-03-01T09:00:00', recurrence_rule: 'FREQ=MONTHLY' })
    await phone.update('events', 'E', { title: 'Swim (pool B)' })
    await phone.update('events', 'Eo', { title: 'Swim (gala, pool B)' })
    await phone.remove('events', 'Z')
    await phone.update('meals', 'D1', { date: '2026-12-08' })
    await phone.remove('members', 'm9')
    for (let i = 0; i < 3; i++) {
      phone.tick(3_600_000)
      expect((await phone.sync()).kind).toBe('ok')
    }
    const cloud = ck.rows(zone) as Record<string, { title?: string; date?: string }>
    expect(cloud['events:E'].title).toBe('Swim')
    expect(cloud['events:Eo'].title).toBe('Swim (gala)')
    expect('events:Z' in cloud).toBe(false)
    expect(cloud['meals:D1'].date).toBe('2026-12-08')
    expect('members:m9' in cloud).toBe(true)
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ heldBack: 1, savesWaiting: 2, deletionsWaiting: 1 })
    // X shortened: everything goes.
    await phone.update('events', 'X', { description: 'Monthly meeting' })
    await syncUntilQuiet([phone, ipad])
    expect((await ipad.get('events', 'Eo'))?.title).toBe('Swim (gala, pool B)')
    expect((await ipad.get('meals', 'D1'))?.date).toBe('2026-12-08')
    expect((await ipad.all('events')).map((e) => e.id)).toEqual(['E', 'Eo', 'X'])
    expect(await ipad.get('members', 'm9')).toBeNull()
    expect(await phone.changeLog()).toEqual([])
  })

  // The fuzz's seed 45 shape: a split that deletes S moves O to a new master N1, and a second split
  // keeps N1, ending it at a later cut, with a new master N2 that is held back. N1 is not in the cloud,
  // but it ends where N2 begins: it waits with N2, and so do O's move and S's deletion.
  it('a chain of two splits, the second new master refused for good: neither the first split nor the end of its new master goes without it', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await seriesPair(ck)
    phone.tick(60_000)
    await phone.insert('events', { id: 'N1', household_id: 'h1', title: 'Soccer', start_time: '2026-12-01T17:00:00', end_time: '2026-12-01T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await phone.update('events', 'O', { recurrence_parent_id: 'N1', original_start: '2026-12-08T17:00:00' })
    await phone.remove('events', 'S')
    await phone.insert('events', { id: 'N2', household_id: 'h1', title: 'Soccer', start_time: '2026-12-15T17:00:00', end_time: '2026-12-15T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await phone.update('events', 'N1', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261214T235959Z' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:N2', op: 'save', user: 'parent2', times: 1_000_000 })
    for (let i = 0; i < 2; i++) {
      phone.tick(60_000)
      await phone.sync()
    }
    expect(Object.keys(JSON.parse((await phone.kv('sync.heldBack')) ?? '{}'))).toEqual(['events:N2'])
    // The cloud still has the series as it was: S with O under it.
    expect(ck.rowNames(zone).filter((n) => /^events/.test(n))).toEqual(['events:O', 'events:S'])
    expect((ck.rows(zone)['events:O'] as { recurrence_parent_id: string }).recurrence_parent_id).toBe('S')
    ck.clearInjections()
    phone.remake({ build: '2' })
    await syncUntilQuiet([phone, ipad])
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect(await events(d), d.name).toEqual(['N1<-', 'N2<-', 'O<N1'])
      expect(await members(d), d.name).toEqual(['emO@O'])
    }
    expect(await phone.changeLog()).toEqual([])
  })
})

describe('an override that arrives under a master this device deletes, its deletion waiting behind a refused one, then moved by a split elsewhere (#321)', () => {
  type Validate = (table: string, row: Readonly<Record<string, unknown>>) => string | null
  /**
   * The phone has a series S that the iPad's Replace deletes (S is in the zone, not on the iPad).
   * CloudKit refuses every event deletion from the owner for good, so that deletion waits in the
   * iPad's log (#290). The phone, which has not heard of it, then edits an occurrence of S (O, with
   * a member on it). The iPad receives O under a master it deletes: the orphan rule (8.4). `strict`:
   * a stricter build on the iPad from the Replace on. Returns what the iPad holds then, for the
   * tests to check after the outcome.
   */
  async function orphaned(ck: FakeCloudKit, strict?: Validate) {
    const { ipad, phone, zone } = await makePair(ck)
    await turnOffSync(ipad.db)
    await phone.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    expect((await phone.sync()).kind).toBe('ok')
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: /^(events|event_members):/, op: 'delete', user: 'owner', times: 1_000_000 })
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    if (strict) ipad.engine.setExtraValidate(strict)
    expect(ck.rowNames(zone)).toContain('events:S')
    expect(await ipad.changeLog()).toEqual([{ table_name: 'events', row_id: 'S', op: 'D' }])
    await phone.insert('events', {
      id: 'O',
      household_id: 'h1',
      title: 'Soccer at the far field',
      start_time: '2026-12-09T18:00:00',
      end_time: '2026-12-09T19:00:00',
      recurrence_parent_id: 'S',
      original_start: '2026-12-09T17:00:00',
    })
    await phone.insert('event_members', { id: 'emO', event_id: 'O', member_id: 'm2' })
    expect((await phone.sync()).kind).toBe('ok')
    // The iPad does not write O or its member, and logs their deletions ahead of S's; CloudKit refuses them too.
    for (let i = 0; i < 2; i++) {
      ipad.tick(120_000)
      expect((await ipad.sync()).kind).toBe('error')
    }
    expect(await events(ipad)).toEqual([])
    expect(await members(ipad)).toEqual([])
    expect((await ipad.changeLog()).map((e) => `${e.op}:${e.table_name}:${e.row_id}`)).toEqual(['D:events:S', 'D:events:O', 'D:event_members:emO'])
    expect(ck.rowNames(zone).filter((n) => /^event/.test(n))).toEqual(['event_members:emO', 'events:O', 'events:S'])
    const held = {
      quarantine: (await ipad.quarantine()).map((q) => [q.record_name, q.reason]),
      quarantined: (JSON.parse((await ipad.kv('sync.status'))!) as { quarantined: number }).quarantined,
    }
    return { ipad, phone, zone, held }
  }
  /** Their versions waited in quarantine until those deletions were sent (8.4), not counted as quarantined (8.6). */
  const HELD = { quarantine: [['event_members:emO', 'parent_unknown'], ['events:O', 'parent_unknown']], quarantined: 0 }

  it('the split deletes S: once CloudKit takes deletions again, the iPad keeps the moved override and its member, and deletes neither', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone, held } = await orphaned(ck)
    await split(phone)
    expect((await phone.sync()).kind).toBe('ok')
    ck.clearInjections()
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
    expect(await ipad.changeLog()).toEqual([])
    expect(held).toEqual(HELD)
  })

  it('the split keeps S (ended before the cut): the moved override and its member stay, and the Replace still deletes S', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone, held } = await orphaned(ck)
    await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await phone.update('events', 'O', { recurrence_parent_id: 'N' })
    await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
    expect((await phone.sync()).kind).toBe('ok')
    ck.clearInjections()
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
    expect(await ipad.changeLog()).toEqual([])
    expect(held).toEqual(HELD)
  })

  // #324: the split lands in the cloud after the iPad's pull, while its push sends an earlier batch.
  // The push fetches the zone again right before the batch with the deletions it derived, so the move
  // is applied and those deletions are dropped (8.2 steps 4.1 and 6).
  for (const kind of ['deletes', 'keeps'] as const) {
    it(`the split (it ${kind} S) lands after the iPad's pull, while its push sends an earlier batch: the push fetches again before it sends the derived deletions, so the moved override and its member survive (#324)`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone, held } = await orphaned(ck)
      ck.clearInjections()
      // An edit here goes in a batch of its own ahead of the deletions.
      ipad.remake({ batchSize: 1 })
      await ipad.update('list_items', 'li1', { text: 'Oat milk' })
      let landed = false
      ck.onAfter(async (call) => {
        if (landed || call.method !== 'modifyAtomic' || call.user !== 'owner') return
        landed = true
        expect(call.saves).toEqual(['list_items:li1'])
        // The iPad's first batch is in; the split goes before its next one.
        if (kind === 'deletes') await split(phone)
        else {
          await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
          await phone.update('events', 'O', { recurrence_parent_id: 'N' })
          await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
        }
        expect((await phone.sync()).kind).toBe('ok')
      })
      ipad.tick(120_000)
      expect((await ipad.sync()).kind).toBe('ok')
      ck.onAfter(null)
      expect(landed).toBe(true)
      expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['event_members:emO', 'events:N', 'events:O']))
      await syncUntilQuiet([ipad, phone])
      await syncUntilQuiet([phone, ipad])
      await expectSplitEverywhere(ck, zone, [ipad, phone])
      expect(await ipad.changeLog()).toEqual([])
      expect(held).toEqual(HELD)
    })
  }

  it('the new master is refused here (a stricter build) when the moved override arrives: the override waits for it, and neither its deletion nor its member\'s is sent', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone, held } = await orphaned(ck)
    ipad.engine.setExtraValidate((table, row) => (table === 'events' && row.id === 'N' ? 'stricter' : null))
    await split(phone)
    expect((await phone.sync()).kind).toBe('ok')
    ck.clearInjections()
    ipad.tick(120_000)
    expect((await ipad.sync()).kind).toBe('ok')
    // O waits for N, its member for O; their deletions are dropped, settled together (step 6).
    expect(await ipad.changeLog()).toEqual([])
    expect(ck.rowNames(zone).filter((n) => /^event/.test(n))).toEqual(['event_members:emO', 'events:N', 'events:O'])
    ipad.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
    expect(held).toEqual(HELD)
  })

  it('the member row is refused here (a stricter build), its deletion logged by the quarantine cascade (#291): once the split moves the override, the member keeps its record and applies after the update', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone, held } = await orphaned(ck, (table, row) => (table === 'event_members' && row.id === 'emO' ? 'stricter' : null))
    await split(phone)
    expect((await phone.sync()).kind).toBe('ok')
    ck.clearInjections()
    ipad.tick(120_000)
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await events(ipad)).toEqual(['N<-', 'O<N'])
    expect(await ipad.changeLog()).toEqual([])
    expect(ck.rowNames(zone).filter((n) => /^event/.test(n))).toEqual(['event_members:emO', 'events:N', 'events:O'])
    ipad.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
    expect(held).toEqual({ quarantine: [['event_members:emO', 'invalid'], ['events:O', 'parent_unknown']], quarantined: 1 })
  })

  // Found by the fuzz (#317/#319 harness, seed 52): the member row waits here for an override this build
  // refuses. A person here deletes the master, so both deletions are derived (#291); a pull then sees the
  // override as deleted. The member row is held like the override, its deletion derived too, so the
  // split's move elsewhere keeps both.
  for (const kind of ['deletes', 'keeps'] as const) {
    it(`a member row waiting here for an override this build refuses, the master deleted here, then a split elsewhere (it ${kind} S) moves the override: the member row's deletion goes or stays with the override's, so both survive`, async () => {
      const ck = new FakeCloudKit()
      const strict: Validate = (table, row) => (table === 'events' && String(row.title).endsWith('!') ? 'stricter' : null)
      const { ipad, phone, zone } = await makePair(ck, {
        ipad: { engine: { extraValidate: strict } },
        seed: async (d) => {
          await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        },
      })
      await phone.insert('events', {
        id: 'O',
        household_id: 'h1',
        title: 'Soccer at the far field!',
        start_time: '2026-12-09T18:00:00',
        end_time: '2026-12-09T19:00:00',
        recurrence_parent_id: 'S',
        original_start: '2026-12-09T17:00:00',
      })
      await phone.insert('event_members', { id: 'emO', event_id: 'O', member_id: 'm2' })
      expect((await phone.sync()).kind).toBe('ok')
      expect((await ipad.sync()).kind).toBe('ok')
      expect((await ipad.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([
        ['event_members:emO', 'parent_unknown'],
        ['events:O', 'invalid'],
      ])
      // A person on the iPad deletes S; CloudKit refuses event deletions for now, so they wait, and the
      // iPad pulls in between.
      ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: /^(events|event_members):/, op: 'delete', user: 'owner', times: 1_000_000 })
      await ipad.remove('events', 'S')
      for (let i = 0; i < 2; i++) {
        ipad.tick(120_000)
        expect((await ipad.sync()).kind).toBe('error')
      }
      expect((await ipad.changeLog()).map((e) => `${e.op}:${e.table_name}:${e.row_id}`)).toEqual(
        expect.arrayContaining(['D:events:O', 'D:event_members:emO', 'D:events:S'])
      )
      // The phone splits before it hears of the deletion.
      phone.tick(60_000)
      if (kind === 'deletes') await split(phone)
      else {
        await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        await phone.update('events', 'O', { recurrence_parent_id: 'N' })
        await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
      }
      expect((await phone.sync()).kind).toBe('ok')
      ck.clearInjections()
      await syncUntilQuiet([ipad, phone])
      await syncUntilQuiet([phone, ipad])
      expect(ck.rowNames(zone).filter((n) => /^event/.test(n))).toEqual(['event_members:emO', 'events:N', 'events:O'])
      ipad.remake({ build: '2', extraValidate: undefined })
      await syncUntilQuiet([ipad, phone])
      await syncUntilQuiet([phone, ipad])
      await expectSplitEverywhere(ck, zone, [ipad, phone])
      expect(await ipad.changeLog()).toEqual([])
    })
  }

  it("S's deletion already in the cloud when the override arrives, the override's deletion refused: the split that moves it before that deletion goes keeps it", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      },
    })
    await phone.insert('events', {
      id: 'O',
      household_id: 'h1',
      title: 'Soccer at the far field',
      start_time: '2026-12-09T18:00:00',
      end_time: '2026-12-09T19:00:00',
      recurrence_parent_id: 'S',
      original_start: '2026-12-09T17:00:00',
    })
    await phone.insert('event_members', { id: 'emO', event_id: 'O', member_id: 'm2' })
    // While the phone's push is in flight, the iPad deletes S and sends that.
    ck.onBefore(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'parent2') return
      ck.onBefore(null)
      await ipad.remove('events', 'S')
      expect((await ipad.sync()).kind).toBe('ok')
    })
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.rowNames(zone).filter((n) => /^event/.test(n))).toEqual(['event_members:emO', 'events:O'])
    // The iPad receives O under a master it has a tombstone for; CloudKit refuses O's deletion for now.
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: /^(events|event_members):/, op: 'delete', user: 'owner', times: 1_000_000 })
    expect((await ipad.sync()).kind).toBe('error')
    expect(await events(ipad)).toEqual([])
    const held = (await ipad.quarantine()).map((q) => q.record_name)
    // The phone splits the series before it hears of the deletion.
    await split(phone)
    expect((await phone.sync()).kind).toBe('ok')
    ck.clearInjections()
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
    expect(await ipad.changeLog()).toEqual([])
    expect(held).toEqual(['event_members:emO', 'events:O'])
  })
})

// Fuzz seed 600058 (#408). A split that deletes the old series S sends the move of O to N first and the deletion of S
// later, when they do not fit one group. The iPad edited O meanwhile, and its clock made S look like the series created
// last, so the merge put O back under S. S's deletion then took O and its member off the iPad, which deleted them in
// iCloud: an occurrence someone had edited was gone everywhere.
describe('a merge that put an override back under the old series, whose deletion comes later (#408)', () => {
  /** The phone splits S backward to N with its clock an hour behind, one record per request; S's deletion stays behind. */
  async function moveWithoutDeletion(ck: FakeCloudKit) {
    const pair = await seriesPair(ck, { phone: { engine: { batchSize: 1, maxGroup: 1 } } })
    const { ipad, phone } = pair
    // N's created_at comes out older than S's, and nothing but S's deletion can tell the move.
    phone.clock = Date.parse(String((await ipad.get('events', 'S'))!.created_at)) - 60 * 60_000
    await split(phone)
    ck.inject({ method: 'modifyAtomic', code: 'serviceUnavailable', record: 'events:S', op: 'delete', user: 'parent2' })
    expect((await phone.sync()).kind).toBe('error')
    return pair
  }
  const otherMasters = async (d: SimDevice) => JSON.parse((await d.kv('sync.otherMasters')) ?? 'null') as unknown

  it("fuzz seed 600058: the iPad's edit of O is refused for good, then S's deletion arrives: O goes to N with its member, on every device", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await moveWithoutDeletion(ck)
    ipad.tick(60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:O', op: 'save', user: 'owner', times: 1_000_000 })
    expect((await ipad.sync()).kind).toBe('ok')
    // The clocks chose S; the iPad remembers N and its slot.
    expect(await events(ipad)).toEqual(['N<-', 'O<S', 'S<-'])
    expect(await otherMasters(ipad)).toEqual({ 'events:O': { master: 'S', other: 'N', start: '2026-12-08T17:00:00' } })

    expect((await phone.sync()).kind).toBe('ok')
    await syncUntilQuiet([ipad, phone])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
    expect(await otherMasters(ipad)).toBeNull()
    // The edit is still here and goes once CloudKit takes it.
    expect((await ipad.get('events', 'O'))?.title).toBe('Soccer far field (iPad)')
    ck.clearInjections()
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad, again)' })
    await syncUntilQuiet([ipad, phone])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
    for (const d of [ipad, phone]) {
      expect(await d.get('events', 'O'), d.name).toMatchObject({ title: 'Soccer far field (iPad, again)', original_start: '2026-12-08T17:00:00' })
    }
  })

  for (const newer of ['iPad', 'phone'] as const) {
    it(`the iPad's merged O (the ${newer}'s version newer) goes to iCloud under S just before the phone deletes S: O goes to N with its member, on every device`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone } = await moveWithoutDeletion(ck)
      if (newer === 'iPad') ipad.tick(60_000)
      else ipad.clock = phone.clock - 60 * 60_000
      await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
      // Between the phone's pull and its deletion of S, so the iPad sees that deletion before any answer to its push.
      ck.onBefore(async (call) => {
        if (call.method !== 'modifyAtomic' || call.user !== 'parent2') return
        ck.onBefore(null)
        expect((await ipad.sync()).kind).toBe('ok')
        expect(JSON.parse(String(ck.record(zone, 'events:O')?.fields.data))).toMatchObject({ recurrence_parent_id: 'S' })
        expect(await ipad.changeLog()).toEqual([])
      })
      expect((await phone.sync()).kind).toBe('ok')
      expect(ck.record(zone, 'events:S')).toBeNull()
      // The iPad sends the move itself: the phone may not sync again for days.
      expect((await ipad.sync()).kind).toBe('ok')
      expect(await events(ipad)).toEqual(['N<-', 'O<N'])
      expect(JSON.parse(String(ck.record(zone, 'events:O')?.fields.data))).toMatchObject({ recurrence_parent_id: 'N' })
      await syncUntilQuiet([ipad, phone])
      await syncUntilQuiet([phone, ipad])
      await expectSplitEverywhere(ck, zone, [ipad, phone])
      for (const d of [ipad, phone]) {
        expect(await d.get('events', 'O'), d.name).toMatchObject({ title: newer === 'iPad' ? 'Soccer far field (iPad)' : 'Soccer at the far field', original_start: '2026-12-08T17:00:00' })
      }
    })
  }

  it("S's deletion arrives with a version of O that another device saved under S meanwhile: O keeps N, with that version's edit", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await moveWithoutDeletion(ck)
    ipad.tick(60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await events(ipad)).toEqual(['N<-', 'O<S', 'S<-'])
    const o = JSON.parse(String(ck.record(zone, 'events:O')?.fields.data)) as Record<string, unknown>
    ck.onAfter(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'parent2' || ck.record(zone, 'events:S')) return
      ck.onAfter(null)
      putRow(ck, zone, 'events', { ...o, title: 'Soccer far field (tablet)' }, '2026-12-01T12:00:00.000Z|dev-tablet')
    })
    // The phone's own answer to that version is left out: only what the iPad does with it is looked at.
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await events(ipad)).toEqual(['N<-', 'O<N'])
    expect(await members(ipad)).toEqual(['emO@O'])
    expect((await ipad.get('events', 'O'))?.title).toBe('Soccer far field (tablet)')
    await syncUntilQuiet([ipad, phone])
    await expectSplitEverywhere(ck, zone, [ipad, phone])
  })

  it('the person deleted N on the iPad before S\'s deletion arrives: neither series is left, so O goes with S', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await moveWithoutDeletion(ck)
    ipad.tick(60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    // The iPad's merged O goes to iCloud under S between the phone's pull and its deletion of S, as above.
    ck.onBefore(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'parent2') return
      ck.onBefore(null)
      expect((await ipad.sync()).kind).toBe('ok')
      await ipad.remove('events', 'N')
    })
    expect((await phone.sync()).kind).toBe('ok')
    expect(await events(ipad)).toEqual(['O<S', 'S<-'])
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await events(ipad)).toEqual([])
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) expect(await events(d), d.name).toEqual([])
    expect(ck.rowNames(zone).filter((n) => /^event/.test(n))).toEqual([])
  })

  it("the person on the iPad splits S again, to M, before S's deletion arrives: O stays under M and does not go to N", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await moveWithoutDeletion(ck)
    ipad.tick(60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    ck.onBefore(async (call) => {
      if (call.method !== 'modifyAtomic' || call.user !== 'parent2') return
      ck.onBefore(null)
      expect((await ipad.sync()).kind).toBe('ok')
    })
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.record(zone, 'events:S')).toBeNull()
    expect(JSON.parse(String(ck.record(zone, 'events:O')?.fields.data))).toMatchObject({ recurrence_parent_id: 'S' })
    expect(await otherMasters(ipad)).toMatchObject({ 'events:O': { master: 'S', other: 'N' } })
    // A split that keeps S: only its deletion, still to come, could move O now.
    await ipad.insert('events', { id: 'M', household_id: 'h1', title: 'Soccer (new coach)', start_time: '2026-12-09T17:00:00', end_time: '2026-12-09T18:00:00', recurrence_rule: 'FREQ=WEEKLY' })
    await ipad.update('events', 'O', { recurrence_parent_id: 'M' })
    await ipad.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await events(ipad)).toEqual(['M<-', 'N<-', 'O<M'])
    expect(await otherMasters(ipad)).toBeNull()
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect(await events(d), d.name).toEqual(['M<-', 'N<-', 'O<M'])
      expect(await d.get('events', 'O'), d.name).toMatchObject({ title: 'Soccer far field (iPad)', original_start: '2026-12-09T17:00:00' })
      expect(await members(d), d.name).toEqual(['emO@O'])
    }
  })

  it('a stored sync.otherMasters that is not of its shape is dropped, and the pull goes on', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await seriesPair(ck)
    for (const raw of ['[1]', '5', '"x"', '{"events:O":null}', '{"events:O":{"master":"S"}}', '{"nonsense":{"master":"S","other":"N","start":"x"}}']) {
      await ipad.db.run(`INSERT OR REPLACE INTO kv (key, value) VALUES ('sync.otherMasters', ?)`, [raw])
      phone.tick(60_000)
      await phone.update('events', 'O', { title: `Soccer ${raw.length}` })
      expect((await phone.sync()).kind).toBe('ok')
      expect((await ipad.sync()).kind, raw).toBe('ok')
      expect((await ipad.get('events', 'O'))?.title, raw).toBe(`Soccer ${raw.length}`)
      expect(await ipad.kv('sync.otherMasters'), raw).toBeNull()
    }
  })

  it('the person deletes S on the iPad, which shows O under it: O goes with it, as they see it, and N stays', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await moveWithoutDeletion(ck)
    ipad.tick(60_000)
    await ipad.update('events', 'O', { title: 'Soccer far field (iPad)' })
    expect((await ipad.sync()).kind).toBe('ok')
    await ipad.remove('events', 'S')
    await syncUntilQuiet([ipad, phone])
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) expect(await events(d), d.name).toEqual(['N<-'])
    expect(ck.rowNames(zone).filter((n) => /^event/.test(n))).toEqual(['events:N'])
    expect(await otherMasters(ipad)).toBeNull()
  })
})

// A split's old series ends before the new series starts at split time only (#317 compares the two). An edit
// made afterwards, while the new master N is held back, can move N earlier or the old series' end later; the
// old series must keep waiting for N all the same (review of #336, #342). The push remembers each such wait
// (kv sync.seriesWaits) while N is held back or waits.
describe("a split's old series keeps waiting for its held-back new master after either series moves (#342)", () => {
  const heldBack = async (d: SimDevice) => Object.keys(JSON.parse((await d.kv('sync.heldBack')) ?? '{}'))
  const seriesWaits = async (d: SimDevice) => JSON.parse((await d.kv('sync.seriesWaits')) ?? 'null') as Record<string, string[]> | null

  /** A weekly series S on Wednesdays from 2 December, on both devices. */
  async function weekly(ck: FakeCloudKit, rule: string) {
    return makePair(ck, {
      seed: async (d) => {
        await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: rule })
      },
    })
  }

  for (const how of ['refused for good', 'too large'] as const) {
    it(`split at 16 December, the new master ${how}, then the whole new series moved a day earlier: the old series' end still waits for it, and all of it goes once it does`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone } = await weekly(ck, 'RRULE:FREQ=WEEKLY')
      phone.tick(60_000)
      const repos = createRepos(phone.db)
      const description = how === 'too large' ? 'x'.repeat(1_050_000) : undefined
      const res = await updateEvent(repos, { id: 'S~20261216T170000', editMode: 'thisAndFollowing', fields: { title: 'Soccer (new coach)', ...(description ? { description } : {}) } })
      const n = res.id.split('~')[0]
      expect((await phone.get('events', 'S'))?.recurrence_rule).toBe('RRULE:FREQ=WEEKLY;UNTIL=20261215T235959Z')
      if (how === 'refused for good') ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: `events:${n}`, op: 'save', user: 'parent2', times: 1_000_000 })
      phone.tick(60_000)
      await phone.sync()
      expect(await heldBack(phone)).toEqual([`events:${n}`])
      expect(await seriesWaits(phone)).toEqual({ 'events:S': [`events:${n}`] })
      const cloud = () => ck.rows(zone) as Record<string, { recurrence_rule?: string }>
      expect(cloud()['events:S'].recurrence_rule).toBe('RRULE:FREQ=WEEKLY')
      // Edit all of the new series: from Wednesdays to Tuesdays. It now starts before the old series' UNTIL.
      await updateEvent(repos, { id: res.id, editMode: 'all', fields: { start_time: '2026-12-15T17:00:00', end_time: '2026-12-15T18:00:00' } })
      for (let i = 0; i < 2; i++) {
        phone.tick(60_000)
        await phone.sync()
      }
      expect(await heldBack(phone)).toEqual([`events:${n}`])
      expect(cloud()['events:S'].recurrence_rule, 'the old series ended in the cloud without the new one').toBe('RRULE:FREQ=WEEKLY')
      expect(`events:${n}` in cloud()).toBe(false)
      expect((await ipad.sync()).kind).toBe('ok')
      expect((await ipad.get('events', 'S'))?.recurrence_rule).toBe('RRULE:FREQ=WEEKLY')
      // N goes: shortened, or after the update.
      ck.clearInjections()
      if (how === 'too large') await phone.update('events', n, { description: 'Bring water' })
      phone.remake({ build: '2' })
      await syncUntilQuiet([phone, ipad])
      for (const d of [ipad, phone]) {
        expect((await d.get('events', 'S'))?.recurrence_rule, d.name).toBe('RRULE:FREQ=WEEKLY;UNTIL=20261215T235959Z')
        expect(await d.get('events', n), d.name).toMatchObject({ title: 'Soccer (new coach)', start_time: '2026-12-15T17:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY' })
      }
      expect(await seriesWaits(phone)).toBeNull()
      expect(await phone.changeLog()).toEqual([])
    })
  }

  it("a COUNT series split, its new master refused for good, then the whole old series moved later so that it ends after the new one starts: the old series' end still waits", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await weekly(ck, 'FREQ=WEEKLY;COUNT=10')
    phone.tick(60_000)
    const repos = createRepos(phone.db)
    const res = await updateEvent(repos, { id: 'S~20261216T170000', editMode: 'thisAndFollowing', fields: { title: 'Soccer (new coach)' } })
    const n = res.id.split('~')[0]
    expect((await phone.get('events', 'S'))?.recurrence_rule).toBe('FREQ=WEEKLY;COUNT=2')
    expect((await phone.get('events', n))?.recurrence_rule).toBe('FREQ=WEEKLY;COUNT=8')
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: `events:${n}`, op: 'save', user: 'parent2', times: 1_000_000 })
    phone.tick(60_000)
    await phone.sync()
    expect(await seriesWaits(phone)).toEqual({ 'events:S': [`events:${n}`] })
    // Edit all of the old series, 8 days later: 10 and 17 December, the second after N starts (16 December).
    await updateEvent(repos, { id: 'S~20261202T170000', editMode: 'all', fields: { start_time: '2026-12-10T17:00:00', end_time: '2026-12-10T18:00:00' } })
    expect(await phone.get('events', 'S')).toMatchObject({ start_time: '2026-12-10T17:00:00', recurrence_rule: 'FREQ=WEEKLY;COUNT=2' })
    for (let i = 0; i < 2; i++) {
      phone.tick(60_000)
      await phone.sync()
    }
    const cloud = ck.rows(zone) as Record<string, { recurrence_rule?: string; start_time?: string }>
    expect(cloud['events:S'], 'the old series ended in the cloud without the new one').toMatchObject({ recurrence_rule: 'FREQ=WEEKLY;COUNT=10', start_time: '2026-12-02T17:00:00' })
    expect(`events:${n}` in cloud).toBe(false)
    ck.clearInjections()
    phone.remake({ build: '2' })
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect(await d.get('events', 'S'), d.name).toMatchObject({ start_time: '2026-12-10T17:00:00', recurrence_rule: 'FREQ=WEEKLY;COUNT=2' })
      expect(await d.get('events', n), d.name).toMatchObject({ start_time: '2026-12-16T17:00:00', recurrence_rule: 'FREQ=WEEKLY;COUNT=8' })
    }
    expect(await seriesWaits(phone)).toBeNull()
    expect(await phone.changeLog()).toEqual([])
  })

  // The old series is held back itself, or waits for another reason, when the split's new master is first held
  // back: the plan never compares it, but remembers its wait all the same (review of #343, B1).
  for (const why of ['held back itself (too large)', 'waiting for a new member CloudKit refuses'] as const) {
    it(`the old series ${why} when the split's new master (too large) is held back, then the whole new series moved a day earlier: once the old series could go, it still waits`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone } = await weekly(ck, 'RRULE:FREQ=WEEKLY')
      phone.tick(60_000)
      const repos = createRepos(phone.db)
      if (why === 'held back itself (too large)') await phone.update('events', 'S', { description: 'x'.repeat(1_050_000) })
      else {
        await phone.insert('members', { id: 'm9', household_id: 'h1', name: 'Gran', role: 'child', color: '#123456' })
        await phone.update('events', 'S', { member_id: 'm9' })
        ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'members:m9', op: 'save', user: 'parent2', times: 1_000_000 })
        phone.tick(60_000)
        await phone.sync()
        expect(await heldBack(phone)).toEqual(['members:m9'])
      }
      const res = await updateEvent(repos, { id: 'S~20261216T170000', editMode: 'thisAndFollowing', fields: { title: 'Soccer (new coach)', description: 'x'.repeat(1_050_000) } })
      const n = res.id.split('~')[0]
      phone.tick(60_000)
      await phone.sync()
      expect(await heldBack(phone)).toContain(`events:${n}`)
      expect(await seriesWaits(phone)).toEqual({ 'events:S': [`events:${n}`] })
      await updateEvent(repos, { id: res.id, editMode: 'all', fields: { start_time: '2026-12-15T17:00:00', end_time: '2026-12-15T18:00:00' } })
      phone.tick(60_000)
      await phone.sync()
      // What kept the old series back goes: S shortened, or the member accepted.
      if (why === 'held back itself (too large)') await phone.update('events', 'S', { description: 'Bring water' })
      else {
        ck.clearInjections()
        await phone.update('members', 'm9', { color: '#654321' })
      }
      for (let i = 0; i < 2; i++) {
        phone.tick(60_000)
        await phone.sync()
      }
      const cloud = ck.rows(zone) as Record<string, { recurrence_rule?: string }>
      expect(cloud['events:S'].recurrence_rule, 'the old series ended in the cloud without the new one').toBe('RRULE:FREQ=WEEKLY')
      expect(`events:${n}` in cloud).toBe(false)
      if (why === 'waiting for a new member CloudKit refuses') expect('members:m9' in cloud).toBe(true)
      // N shortened: all of it goes.
      await phone.update('events', n, { description: 'Bring boots' })
      await syncUntilQuiet([phone, ipad])
      for (const d of [ipad, phone]) {
        expect((await d.get('events', 'S'))?.recurrence_rule, d.name).toBe('RRULE:FREQ=WEEKLY;UNTIL=20261215T235959Z')
        expect(await d.get('events', n), d.name).toMatchObject({ start_time: '2026-12-15T17:00:00' })
      }
      expect(await seriesWaits(phone)).toBeNull()
      expect(await phone.changeLog()).toEqual([])
    })
  }

  it('a stored sync.seriesWaits that cannot be read is dropped and written again, and the push goes on (review of #343, N4)', async () => {
    for (const raw of ['not json', '[1,2,3]', '"abc"', '{"events:S":"x"}', '{"events:S":[1,null]}', 'null', '5']) {
      const ck = new FakeCloudKit()
      const { phone, zone } = await weekly(ck, 'RRULE:FREQ=WEEKLY')
      phone.tick(60_000)
      await phone.db.run(`INSERT OR REPLACE INTO kv (key, value) VALUES ('sync.seriesWaits', ?)`, [raw])
      await phone.update('events', 'S', { title: 'Soccer (renamed)' })
      expect((await phone.sync()).kind, raw).toBe('ok')
      expect((ck.rows(zone) as Record<string, { title?: string }>)['events:S'].title, raw).toBe('Soccer (renamed)')
      expect(await phone.kv('sync.seriesWaits'), raw).toBeNull()
      expect(await phone.changeLog(), raw).toEqual([])
    }
  })

  // Residual, accepted (8.1 step 3): a wait is remembered from the first push that finds the new master held
  // back. A new series moved earlier before that push is compared as it is then, so its old series' end goes.
  it("residual: the new series moved earlier before the push that first finds its master held back: the old series' end lands without it, and every device converges once it goes", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await weekly(ck, 'RRULE:FREQ=WEEKLY')
    phone.tick(60_000)
    const repos = createRepos(phone.db)
    const res = await updateEvent(repos, { id: 'S~20261216T170000', editMode: 'thisAndFollowing', fields: { title: 'Soccer (new coach)' } })
    const n = res.id.split('~')[0]
    await updateEvent(repos, { id: res.id, editMode: 'all', fields: { start_time: '2026-12-15T17:00:00', end_time: '2026-12-15T18:00:00' } })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: `events:${n}`, op: 'save', user: 'parent2', times: 1_000_000 })
    phone.tick(60_000)
    await phone.sync()
    expect(await heldBack(phone)).toEqual([`events:${n}`])
    expect(await seriesWaits(phone)).toBeNull()
    const cloud = ck.rows(zone) as Record<string, { recurrence_rule?: string }>
    expect(cloud['events:S'].recurrence_rule).toBe('RRULE:FREQ=WEEKLY;UNTIL=20261215T235959Z')
    expect(`events:${n}` in cloud).toBe(false)
    ck.clearInjections()
    phone.remake({ build: '2' })
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect((await d.get('events', 'S'))?.recurrence_rule, d.name).toBe('RRULE:FREQ=WEEKLY;UNTIL=20261215T235959Z')
      expect(await d.get('events', n), d.name).toMatchObject({ start_time: '2026-12-15T17:00:00' })
    }
  })
})

// Seven failures of the fuzz (#408) in which the engine was right and the test's account of the split was not. Each
// replays what happened, so that what the test excuses is what the engine is meant to do.
describe('the end of an old series that no longer waits for the held-back new one (#408)', () => {
  const WEEKLY = 'RRULE:FREQ=WEEKLY'
  const ENDED = 'RRULE:FREQ=WEEKLY;UNTIL=20261215T235959Z'
  const heldBack = async (d: SimDevice) => Object.keys(JSON.parse((await d.kv('sync.heldBack')) ?? '{}')).sort()
  const seriesWaits = async (d: SimDevice) => JSON.parse((await d.kv('sync.seriesWaits')) ?? 'null') as Record<string, string[]> | null
  const rule = async (d: SimDevice) => (await d.get('events', 'S'))?.recurrence_rule
  const refuseFor = (ck: FakeCloudKit, user: string, name: string) =>
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: `events:${name}`, op: 'save', user, times: 1_000_000 })

  /** What lib/event-series.ts makes of S split at 16 December, with an id the test picks. */
  async function splitAt16(d: SimDevice, n: string) {
    await d.insert('events', { id: n, household_id: 'h1', title: `Soccer (${n})`, start_time: '2026-12-16T17:00:00', end_time: '2026-12-16T18:00:00', recurrence_rule: WEEKLY })
    await d.update('events', 'S', { recurrence_rule: ENDED })
  }
  const toTuesday = (d: SimDevice, n: string) => d.update('events', n, { start_time: '2026-12-15T17:00:00', end_time: '2026-12-15T18:00:00' })

  /** S on both devices, split on the phone to N1, which CloudKit refuses: the phone remembers that S waits for it. */
  async function splitHeld(ck: FakeCloudKit) {
    const pair = await makePair(ck, {
      seed: async (d) => {
        await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: WEEKLY })
      },
    })
    const { phone } = pair
    phone.tick(60_000)
    refuseFor(ck, 'parent2', 'N1')
    await splitAt16(phone, 'N1')
    expect((await phone.sync()).kind).toBe('ok')
    expect(await seriesWaits(phone)).toEqual({ 'events:S': ['events:N1'] })
    return pair
  }
  /** The iPad replaces the household with what it has. */
  async function replace(ipad: SimDevice, zone: Parameters<SimDevice['engine']['replace']>[0]) {
    await turnOffSync(ipad.db)
    ipad.tick(600_000)
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect((await ipad.upload()).kind).toBe('uploaded')
  }

  for (const moved of [true, false]) {
    it(`fuzz seeds 440012, 450078 and 700093: a Replace brings S back whole, the person makes it whole too and splits it again on the same day, N1 ${moved ? 'moved a day earlier meanwhile: the second end goes with its own new series' : 'still starting after that end: S waits for N1 as before'}`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone } = await splitHeld(ck)
      if (moved) await toTuesday(phone, 'N1')
      await replace(ipad, zone)
      phone.tick(60_000)
      expect((await phone.sync()).kind).toBe('ok')
      // The Replace does not take the end off (8.11 rule 1). The person does.
      expect(await rule(phone)).toBe(ENDED)
      expect(await seriesWaits(phone)).toEqual({ 'events:S': ['events:N1'] })
      await phone.update('events', 'S', { recurrence_rule: WEEKLY })
      for (let i = 0; i < 2; i++) expect((await phone.sync()).kind).toBe('ok')
      // The first end is gone with the phone's save of S, and so is the wait.
      expect(await rule(phone)).toBe(WEEKLY)
      expect(await seriesWaits(phone)).toBeNull()
      await splitAt16(phone, 'N2')
      phone.tick(60_000)
      expect((await phone.sync()).kind).toBe('ok')
      expect((await ipad.sync()).kind).toBe('ok')
      expect(await rule(ipad)).toBe(moved ? ENDED : WEEKLY)
      // Whenever S ends on the iPad, the series that goes on after it is there.
      if (moved) expect(await ipad.get('events', 'N2')).toMatchObject({ start_time: '2026-12-16T17:00:00' })
      expect(await seriesWaits(phone)).toEqual(moved ? null : { 'events:S': ['events:N1'] })
      expect(await heldBack(phone)).toEqual(['events:N1'])
      ck.clearInjections()
      phone.remake({ build: '2' })
      await syncUntilQuiet([phone, ipad])
      for (const d of [ipad, phone]) {
        expect(await rule(d), d.name).toBe(ENDED)
        expect((await d.all('events')).map((e) => e.id).sort(), d.name).toEqual(['N1', 'N2', 'S'])
        expect(await d.changeLog(), d.name).toEqual([])
      }
    })
  }

  it("fuzz seed 910360: the iPad split S on the same day and its version replaced the phone's; moving S's end later on the phone does not wait for N1, and takes nothing off the iPad", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await splitHeld(ck)
    ipad.tick(600_000)
    await splitAt16(ipad, 'N2')
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await phone.sync()).kind).toBe('ok')
    expect(await seriesWaits(phone)).toBeNull()
    phone.tick(1_200_000)
    const later = 'RRULE:FREQ=WEEKLY;UNTIL=20261229T235959Z'
    await phone.update('events', 'S', { recurrence_rule: later })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    // S had ended on the iPad already, on 15 December, with the iPad's own new series after it.
    expect(await rule(ipad)).toBe(later)
    expect(await ipad.get('events', 'N2')).not.toBeNull()
    expect(await heldBack(phone)).toEqual(['events:N1'])
  })

  for (const when of ['pulls', 'pushes'] as const) {
    it(`fuzz seeds 500093 and 910145: after a Replace that held back both series, the person moves the new one a day earlier while the next sync ${when}: ${when === 'pulls' ? 'the push compares it as it is then and finds no wait (the residual)' : 'the push found the wait before that and remembers it'}`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone } = await makePair(ck)
      await turnOffSync(ipad.db)
      ipad.tick(60_000)
      // S is not in iCloud, so the Replace has nothing to keep whole there and remembers no wait (8.1 step 6).
      await ipad.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: WEEKLY })
      await splitAt16(ipad, 'N1')
      await ipad.insert('events', { id: 'other', household_id: 'h1', title: 'Dentist', start_time: '2026-12-03T09:00:00' })
      refuseFor(ck, 'owner', 'S')
      refuseFor(ck, 'owner', 'N1')
      expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
      expect((await ipad.upload()).kind).toBe('uploaded')
      expect(await heldBack(ipad)).toEqual(['events:N1', 'events:S'])
      expect(await seriesWaits(ipad)).toBeNull()
      ipad.tick(60_000)
      await ipad.update('events', 'other', { title: 'Dentist (moved)' })
      ck.onBefore(async (call) => {
        if (call.user !== 'owner' || call.method !== (when === 'pulls' ? 'fetchChanges' : 'modifyAtomic')) return
        ck.onBefore(null)
        await toTuesday(ipad, 'N1')
      })
      expect((await ipad.sync()).kind).toBe('ok')
      expect((await ipad.get('events', 'N1'))?.start_time).toBe('2026-12-15T17:00:00')
      expect(await seriesWaits(ipad)).toEqual(when === 'pulls' ? null : { 'events:S': ['events:N1'] })
      ck.clearInjections()
      ipad.remake({ build: '2' })
      await syncUntilQuiet([ipad, phone])
      for (const d of [ipad, phone]) {
        expect(await rule(d), d.name).toBe(ENDED)
        expect((await d.get('events', 'N1'))?.start_time, d.name).toBe('2026-12-15T17:00:00')
        expect(await d.changeLog(), d.name).toEqual([])
      }
    })
  }

  it('fuzz seed 910122: the new series is in iCloud, a later save of it is held back, and another device deletes it during the push: no wait is remembered, and the next pull brings the deletion', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    phone.tick(60_000)
    await phone.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: WEEKLY })
    refuseFor(ck, 'parent2', 'S')
    await splitAt16(phone, 'N1')
    await syncUntilQuiet([phone, ipad])
    expect(await ipad.get('events', 'N1')).not.toBeNull()
    refuseFor(ck, 'parent2', 'N1')
    await phone.update('events', 'N1', { title: 'Soccer (edited)' })
    expect((await phone.sync()).kind).toBe('ok')
    expect(await heldBack(phone)).toEqual(['events:N1', 'events:S'])
    await phone.insert('events', { id: 'other', household_id: 'h1', title: 'Dentist', start_time: '2026-12-03T09:00:00' })
    ck.onBefore(async (call) => {
      if (call.user !== 'parent2' || call.method !== 'modifyAtomic') return
      ck.onBefore(null)
      await ipad.remove('events', 'N1')
      expect((await ipad.sync()).kind).toBe('ok')
    })
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('events', 'N1')).not.toBeNull()
    expect(await seriesWaits(phone)).toBeNull()
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('events', 'N1')).toBeNull()
    ck.clearInjections()
    phone.remake({ build: '2' })
    await syncUntilQuiet([phone, ipad])
    for (const d of [ipad, phone]) {
      expect((await d.all('events')).map((e) => e.id).sort(), d.name).toEqual(['S', 'other'])
      expect(await rule(d), d.name).toBe(ENDED)
    }
  })
})
