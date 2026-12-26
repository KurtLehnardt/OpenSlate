/**
 * What an edited occurrence that cannot go keeps back (docs/specs/household-sync.md 8.1 step 3, #405). Its version in
 * iCloud may still name the old series that a split deleted here, and the deletion of that series would take the
 * occurrence off every other device. So that deletion waits. Every other deletion of an event goes, and every dinner.
 */
import { describe, expect, it } from 'vitest'
import { createRepos } from '../db/repos'
import { deleteEvent, updateEvent } from '../event-series'
import { expandEventRows } from '../recurrence'
import { FakeCloudKit, type FakeCall } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, putRow, sentNames, syncUntilQuiet, type DeviceOptions, type SimDevice } from './testing/device'
import { noteOverrideMasters, readOverrideMasters, readStatus, turnOffSync } from './state'

const zone = ownerZone('owner')
const WEEKLY = 'RRULE:FREQ=WEEKLY'
const ENDED = 'RRULE:FREQ=WEEKLY;UNTIL=20261215T235959Z'
const HUGE = 'x'.repeat(1_050_000)

type Row = Record<string, unknown>
const cloudRows = (ck: FakeCloudKit) => ck.rows(zone) as Record<string, Row>
const events = async (d: SimDevice) => (await d.all('events')).map((e) => `${String(e.id)}<${String(e.recurrence_parent_id ?? '-')}`)
const waiting = async (d: SimDevice) => {
  const s = await readStatus(d.db)
  return { heldBack: s.heldBack, saves: s.savesWaiting ?? 0, deletions: s.deletionsWaiting ?? 0 }
}

/** A weekly series S on Wednesdays from 2 December with an edited occurrence O (member m2 on it), a dentist, and a dinner with its event. */
async function seed(d: SimDevice) {
  await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: WEEKLY })
  await d.insert('events', { id: 'O', household_id: 'h1', title: 'Finals', start_time: '2026-12-23T18:00:00', recurrence_parent_id: 'S', original_start: '2026-12-23T17:00:00' })
  await d.insert('event_members', { id: 'emO', event_id: 'O', member_id: 'm2' })
  await d.insert('events', { id: 'dentist', household_id: 'h1', title: 'Dentist', start_time: '2026-12-04T10:00:00' })
  await dinner(d, 7, 'Tacos')
}

/** A dinner on that day of December, with its event. */
async function dinner(d: SimDevice, day: number, title: string, id = `ml${day}`) {
  const date = `2026-12-${String(day).padStart(2, '0')}`
  await d.insert('meals', { id, household_id: 'h1', date, meal_type: 'dinner', title })
  await d.insert('events', { id: `ev-${id}`, household_id: 'h1', title, start_time: `${date}T18:00:00`, meal_id: id })
}

type Kind = 'ends' | 'deletes'

/** S split for good at 16 December (S ends) or from its first day on (S is deleted), as lib/event-series.ts does; O moves to N. */
async function split(d: SimDevice, kind: Kind, n = 'N', fields: Row = { description: HUGE }) {
  const start = kind === 'ends' ? '2026-12-16' : '2026-12-01'
  await d.insert('events', { id: n, household_id: 'h1', title: 'Soccer (new coach)', start_time: `${start}T17:00:00`, end_time: `${start}T18:00:00`, recurrence_rule: WEEKLY, ...fields })
  await d.update('events', 'O', { recurrence_parent_id: n, original_start: kind === 'ends' ? '2026-12-23T17:00:00' : '2026-12-22T17:00:00' })
  if (kind === 'ends') await d.update('events', 'S', { recurrence_rule: ENDED })
  else await d.remove('events', 'S')
}

/** The iPad, the phone and a tablet on the owner's Apple ID, all with the seed. */
async function trio(ck: FakeCloudKit, engine: DeviceOptions['engine'] = {}, more: (d: SimDevice) => Promise<void> = async () => undefined) {
  const { ipad, phone } = await makePair(ck, {
    ipad: { engine },
    seed: async (d) => {
      await seed(d)
      await more(d)
    },
  })
  const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.700Z' })
  expect((await tablet.engine.join(zone)).kind).toBe('joined')
  ipad.tick(60_000)
  return { ipad, phone, tablet }
}

const syncOk = async (...devices: SimDevice[]) => {
  for (const d of devices) {
    d.tick(60_000)
    expect((await d.sync()).kind, d.name).toBe('ok')
  }
}

/** After every request: an override in iCloud has its master there, so no device loses it to a cascade. */
function watch(ck: FakeCloudKit, then: (c: FakeCall) => Promise<void> = async () => undefined): string[] {
  const bad: string[] = []
  ck.onAfter(async (c) => {
    const rows = cloudRows(ck)
    for (const [name, row] of Object.entries(rows)) {
      if (name.startsWith('events:') && row.recurrence_parent_id && !(`events:${String(row.recurrence_parent_id)}` in rows)) bad.push(`${c.method}: ${name} without ${String(row.recurrence_parent_id)}`)
    }
    await then(c)
  })
  return bad
}

/** Every device has the same events, dinners and people on events as the iPad, and nothing is pending. */
async function expectSame(devices: SimDevice[]) {
  for (const d of devices) {
    for (const table of ['events', 'event_members', 'meals']) expect(await d.all(table), `${d.name} ${table}`).toEqual(await devices[0].all(table))
    expect(await d.changeLog(), d.name).toEqual([])
    expect(await d.quarantine(), d.name).toEqual([])
    expect(await waiting(d), d.name).toEqual({ heldBack: 0, saves: 0, deletions: 0 })
  }
}

describe('an unrelated deletion and dinners while a split series is stuck (#405)', () => {
  for (const path of ['push', 'Replace', 'Replace, all of it done while sync was off'] as const) {
    for (const kind of ['ends', 'deletes'] as const) {
      for (const how of ['too large', 'refused when sent'] as const) {
        for (const batchSize of [200, 1]) {
          for (const later of ['shortened', 'deleted'] as const) {
            it(`${path}, the split ${kind} the old series, the new one ${how}, ${batchSize} per batch, then ${later}: the deletion and the dinners arrive, and the rest once, later`, async () => {
              const ck = new FakeCloudKit()
              const { ipad, phone, tablet } = await trio(ck, { batchSize })
              const bad = watch(ck)
              const refused = how === 'refused when sent'
              if (refused) ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:N', op: 'save', user: 'owner', times: 1_000_000 })
              const plan = async () => {
                await ipad.remove('events', 'dentist')
                for (let day = 8; day <= 13; day++) await dinner(ipad, day, 'Pizza')
                // Another dinner on a day whose dinner is deleted: that deletion has to go first.
                await ipad.remove('meals', 'ml7')
                await dinner(ipad, 7, 'Soup', 'new7')
              }
              if (path !== 'push') await turnOffSync(ipad.db)
              await split(ipad, kind, 'N', refused ? {} : { description: HUGE })
              if (path !== 'push') {
                if (path !== 'Replace') await plan()
                expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
                expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
              }
              if (path === 'push' || path === 'Replace') await plan()
              await syncOk(ipad, phone, tablet)
              for (const d of [phone, tablet]) {
                expect(await events(d), d.name).toEqual(['O<S', 'S<-', ...[10, 11, 12, 13].map((n) => `ev-ml${n}<-`), 'ev-ml8<-', 'ev-ml9<-', 'ev-new7<-'])
                expect((await d.all('meals')).map((m) => m.id), d.name).toEqual(['ml10', 'ml11', 'ml12', 'ml13', 'ml8', 'ml9', 'new7'])
                expect((await d.get('events', 'S'))?.recurrence_rule, d.name).toBe(WEEKLY)
                expect((await d.all('event_members')).map((m) => m.id), d.name).toEqual(['emO'])
              }
              // What waits: O, and the old series' end or its deletion.
              expect(await waiting(ipad)).toEqual({ heldBack: 1, saves: kind === 'ends' ? 2 : 1, deletions: kind === 'ends' ? 0 : 1 })
              // Nothing is sent again while it waits.
              let from = ck.calls.length
              await syncOk(ipad, phone, tablet, ipad)
              expect(sentNames(ck, 'owner', from)).toEqual([])
              ck.clearInjections()
              from = ck.calls.length
              if (later === 'shortened') await ipad.update('events', 'N', { description: 'Bring water' })
              else await ipad.remove('events', 'N')
              await syncUntilQuiet([ipad, phone, tablet])
              const sent = sentNames(ck, 'owner', from).flat()
              expect([...sent].sort()).toEqual([...(later === 'deleted' ? ['event_members:emO'] : []), 'events:N', 'events:O', 'events:S'])
              // The move goes ahead of the old series' deletion. When the person deleted O too, their order does not matter.
              if (kind === 'deletes' && later === 'shortened') expect(sent.indexOf('events:O')).toBeLessThan(sent.indexOf('events:S'))
              if (kind === 'ends' || later === 'shortened') expect(bad).toEqual([])
              await expectSame([ipad, phone, tablet])
              expect((await events(phone)).filter((e) => !e.startsWith('ev-'))).toEqual([...(later === 'shortened' ? ['N<-', 'O<N'] : []), ...(kind === 'ends' ? ['S<-'] : [])])
            })
          }
        }
      }
    }
  }
})

describe('which deletions wait for an edited occurrence that cannot go (#405)', () => {
  it('another series split here, and a third deleted with its edited occurrence and a person on it: all of it goes, children first', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await trio(ck, {}, async (d) => {
      for (const id of ['T', 'U']) {
        await d.insert('events', { id, household_id: 'h1', title: id, start_time: '2026-12-03T09:00:00', recurrence_rule: WEEKLY })
        await d.insert('events', { id: `${id}o`, household_id: 'h1', title: `${id} late`, start_time: '2026-12-10T10:00:00', recurrence_parent_id: id, original_start: '2026-12-10T09:00:00' })
        await d.insert('event_members', { id: `em${id}`, event_id: `${id}o`, member_id: 'm2' })
      }
    })
    const bad = watch(ck)
    await split(ipad, 'deletes')
    await ipad.insert('events', { id: 'T2', household_id: 'h1', title: 'T again', start_time: '2026-12-03T10:00:00', recurrence_rule: WEEKLY })
    await ipad.update('events', 'To', { recurrence_parent_id: 'T2' })
    await ipad.remove('events', 'T')
    await ipad.remove('events', 'U')
    const from = ck.calls.length
    await syncOk(ipad, phone, tablet)
    const sent = sentNames(ck, 'owner', from).flat()
    expect(sent.indexOf('event_members:emU')).toBeLessThan(sent.indexOf('events:U'))
    expect(sent.indexOf('events:Uo')).toBeLessThan(sent.indexOf('events:U'))
    expect(await waiting(ipad)).toEqual({ heldBack: 1, saves: 1, deletions: 1 })
    for (const d of [phone, tablet]) expect((await events(d)).filter((e) => /^[A-Z]/.test(e)), d.name).toEqual(['O<S', 'S<-', 'T2<-', 'To<T2'])
    expect((await phone.all('event_members')).map((m) => m.id)).toEqual(['emO', 'emT'])
    expect(bad).toEqual([])
    await ipad.update('events', 'N', { description: null })
    await syncUntilQuiet([ipad, phone, tablet])
    await expectSame([ipad, phone, tablet])
  })

  for (const between of ['the first split sent', 'neither sent', 'the first split made and sent by the tablet'] as const) {
    it(`a chain of two splits that delete their old series, ${between}, the last new series stuck: the series that O has in iCloud stays there`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, tablet } = await trio(ck)
      const bad = watch(ck)
      await split(between === 'the first split made and sent by the tablet' ? tablet : ipad, 'deletes', 'N1', {})
      if (between !== 'neither sent') await syncUntilQuiet([tablet, ipad, phone])
      ipad.tick(120_000)
      await ipad.insert('events', { id: 'N2', household_id: 'h1', title: 'Soccer (third coach)', description: HUGE, start_time: '2026-11-30T17:00:00', recurrence_rule: WEEKLY })
      await ipad.update('events', 'O', { recurrence_parent_id: 'N2', original_start: '2026-12-21T17:00:00' })
      await ipad.remove('events', 'N1')
      await ipad.remove('events', 'dentist')
      await syncOk(ipad, phone, tablet)
      const kept = between === 'neither sent' ? 'S' : 'N1'
      for (const d of [phone, tablet]) {
        expect((await events(d)).filter((e) => !e.startsWith('ev-')).sort(), d.name).toEqual([`${kept}<-`, `O<${kept}`].sort())
        expect((await d.all('event_members')).map((m) => m.id), d.name).toEqual(['emO'])
      }
      expect(await waiting(ipad)).toEqual({ heldBack: 1, saves: 1, deletions: 1 })
      expect(bad).toEqual([])
      await ipad.update('events', 'N2', { description: null })
      await syncUntilQuiet([ipad, phone, tablet])
      await expectSame([ipad, phone, tablet])
      expect((await events(phone)).filter((e) => !e.startsWith('ev-'))).toEqual(['N2<-', 'O<N2'])
    })
  }

  it('the person splits the series again while the push that sent the first split still runs, the second new series stuck: the rest of that push keeps the series O now has in iCloud', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await trio(ck, { batchSize: 1, maxGroup: 1 })
    await split(ipad, 'deletes', 'N1', {})
    await ipad.insert('rewards', { id: 'rw1', household_id: 'h1', title: 'Ice cream', star_cost: 3 })
    // CloudKit refuses the reward, so the push plans again from the log.
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'rewards:rw1', op: 'save', user: 'owner', times: 1_000_000 })
    let again = false
    const bad = watch(ck, async (c) => {
      if (again || c.user !== 'owner' || !c.saves?.includes('rewards:rw1')) return
      again = true
      await ipad.insert('events', { id: 'N2', household_id: 'h1', title: 'Soccer (third coach)', description: HUGE, start_time: '2026-11-30T17:00:00', recurrence_rule: WEEKLY })
      await ipad.update('events', 'O', { recurrence_parent_id: 'N2', original_start: '2026-12-21T17:00:00' })
      await ipad.remove('events', 'N1')
    })
    await syncOk(ipad)
    expect(again).toBe(true)
    expect(bad).toEqual([])
    await syncOk(phone, tablet)
    for (const d of [phone, tablet]) expect(await d.get('events', 'O'), d.name).toMatchObject({ recurrence_parent_id: 'N1' })
    expect(await waiting(ipad)).toEqual({ heldBack: 2, saves: 1, deletions: 1 })
  })

  it("the phone moved O to its own new series meanwhile: O's version in iCloud names that one, so when it is deleted here with O under the stuck series, that deletion waits", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await trio(ck)
    const bad = watch(ck)
    await split(ipad, 'ends')
    await syncOk(ipad)
    phone.tick(1_000)
    await split(phone, 'ends', 'P', {})
    await syncOk(phone)
    await syncOk(ipad)
    // Whatever master the merge gave O here, the person puts it under a new series again, and deletes the phone's.
    await ipad.update('events', 'O', { recurrence_parent_id: 'N', title: 'Finals (moved)' })
    await ipad.remove('events', 'P')
    await syncOk(ipad)
    expect(cloudRows(ck)['events:O'].recurrence_parent_id).toBe('P')
    expect('events:P' in cloudRows(ck)).toBe(true)
    await syncOk(tablet, phone)
    for (const d of [tablet, phone]) expect(await d.get('events', 'O'), d.name).not.toBeNull()
    expect(bad).toEqual([])
    await ipad.update('events', 'N', { description: null })
    await syncUntilQuiet([ipad, phone, tablet])
    await expectSame([ipad, phone, tablet])
    expect(await phone.get('events', 'O')).toMatchObject({ recurrence_parent_id: 'N', title: 'Finals (moved)' })
    expect(await phone.get('events', 'P')).toBeNull()
  })

  it('another device already deleted the old series, with O: the deletion here no longer waits, and nothing stays pending but the stuck series', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await trio(ck)
    await split(ipad, 'deletes')
    await syncOk(ipad)
    expect(await waiting(ipad)).toEqual({ heldBack: 1, saves: 1, deletions: 1 })
    await phone.remove('events', 'S')
    await syncOk(phone)
    await ipad.remove('events', 'dentist')
    await dinner(ipad, 8, 'Pizza')
    await syncOk(ipad, phone, tablet)
    expect((await waiting(ipad)).deletions).toBe(0)
    for (const d of [phone, tablet]) expect(await events(d), d.name).toEqual(['ev-ml7<-', 'ev-ml8<-'])
    await ipad.update('events', 'N', { description: null })
    await syncUntilQuiet([ipad, phone, tablet])
    await syncUntilQuiet([ipad, phone, tablet])
    await expectSame([ipad, phone, tablet])
  })

  for (const kind of ['ends', 'deletes'] as const) {
    it(`an edited occurrence that the split dropped, the old series ${kind === 'ends' ? 'ending' : 'deleted'}: it stays on the other devices as long as the series does, not as an unedited day`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, tablet } = await trio(ck, {}, async (d) => {
        await d.insert('events', { id: 'Q', household_id: 'h1', title: 'Semi-finals', start_time: '2026-12-16T19:00:00', recurrence_parent_id: 'S', original_start: '2026-12-16T17:00:00' })
      })
      await split(ipad, kind)
      if (kind === 'ends') await ipad.remove('events', 'Q')
      await syncOk(ipad, phone, tablet)
      for (const d of [phone, tablet]) expect(await d.get('events', 'Q'), d.name).toMatchObject({ recurrence_parent_id: 'S' })
      expect((await waiting(ipad)).deletions).toBe(kind === 'ends' ? 1 : 2)
      await ipad.update('events', 'N', { description: null })
      await syncUntilQuiet([ipad, phone, tablet])
      await expectSame([ipad, phone, tablet])
      expect(await phone.get('events', 'Q')).toBeNull()
    })
  }

  it('an occurrence too large itself, its series unchanged: another edited occurrence deleted from that series goes', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await trio(ck, {}, async (d) => {
      await d.insert('events', { id: 'Q', household_id: 'h1', title: 'Semi-finals', start_time: '2026-12-16T19:00:00', recurrence_parent_id: 'S', original_start: '2026-12-16T17:00:00' })
    })
    await ipad.update('events', 'O', { description: HUGE })
    await ipad.remove('events', 'Q')
    await syncOk(ipad, phone, tablet)
    for (const d of [phone, tablet]) expect(await d.get('events', 'Q'), d.name).toBeNull()
    expect(await waiting(ipad)).toEqual({ heldBack: 1, saves: 0, deletions: 0 })
  })

  it('dinners that swap days and a dinner whose calendar event is replaced go too, the old event ahead of the new one', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await trio(ck, {}, (d) => dinner(d, 8, 'Pizza'))
    await split(ipad, 'deletes')
    await ipad.update('meals', 'ml7', { date: '2026-12-20' })
    await ipad.update('meals', 'ml8', { date: '2026-12-07' })
    await ipad.update('meals', 'ml7', { date: '2026-12-08' })
    await ipad.remove('events', 'ev-ml7')
    await ipad.insert('events', { id: 'ev2', household_id: 'h1', title: 'Tacos', start_time: '2026-12-08T18:00:00', meal_id: 'ml7' })
    const from = ck.calls.length
    await syncOk(ipad)
    const sent = sentNames(ck, 'owner', from).flat()
    expect(sent.indexOf('events:ev-ml7')).toBeLessThan(sent.indexOf('events:ev2'))
    await syncOk(phone, tablet)
    for (const d of [phone, tablet]) {
      expect((await d.all('meals')).map((m) => [m.id, m.date]), d.name).toEqual([['ml7', '2026-12-08'], ['ml8', '2026-12-07']])
      expect(await events(d), d.name).toEqual(['O<S', 'S<-', 'dentist<-', 'ev-ml8<-', 'ev2<-'])
    }
    expect(await waiting(ipad)).toEqual({ heldBack: 1, saves: 1, deletions: 1 })
  })

  for (const batchSize of [200, 1]) {
    it(`a Replace, ${batchSize} per batch, while the phone moves O to its own series, which this device lacks, and then CloudKit refuses O: that series is not deleted while O waits`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, tablet } = await trio(ck, { batchSize }, async (d) => {
        await d.insert('events', { id: 'Q', household_id: 'h1', title: 'Semi-finals', start_time: '2026-12-16T19:00:00', recurrence_parent_id: 'S', original_start: '2026-12-16T17:00:00' })
      })
      await turnOffSync(ipad.db)
      // While the iPad is off, the phone makes P and moves Q to it.
      await phone.insert('events', { id: 'P', household_id: 'h1', title: 'Soccer (phone)', start_time: '2026-12-02T17:00:00', recurrence_rule: WEEKLY })
      await phone.update('events', 'Q', { recurrence_parent_id: 'P' })
      await syncOk(phone, tablet)
      ipad.tick(600_000)
      expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
      // Without an edit here since then, the phone's version would stay, and P with it (#436).
      await ipad.update('events', 'O', { title: 'Finals (here)' })
      let moved = 0
      ck.onBefore(async (c) => {
        if (moved > 0 || c.user !== 'owner' || !c.saves?.includes('events:O')) return
        moved = 1
        await phone.update('events', 'O', { recurrence_parent_id: 'P' })
        await phone.sync()
      })
      const bad = watch(ck, async (c) => {
        // The first try met the phone's version; every later one is refused.
        if (moved === 1 && c.user === 'owner' && c.saves?.includes('events:O')) {
          moved = 2
          ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:O', op: 'save', user: 'owner', times: 1_000_000 })
        }
      })
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      ck.onBefore(null)
      expect(moved).toBe(2)
      expect(cloudRows(ck)['events:O']).toMatchObject({ recurrence_parent_id: 'P' })
      expect((await ipad.changeLog()).filter((e) => e.op === 'D').map((e) => e.row_id)).toEqual(['P'])
      expect(bad).toEqual([])
      ck.clearInjections()
      ipad.remake({ build: '2' })
      await syncUntilQuiet([ipad, phone, tablet])
      await syncUntilQuiet([ipad, phone, tablet])
      await expectSame([ipad, phone, tablet])
      expect(await phone.get('events', 'O')).not.toBeNull()
    })
  }
})

/** What the calendar shows in December of the events with such a title. */
const shown = async (d: SimDevice, title: RegExp) =>
  expandEventRows(await createRepos(d.db).events.listRange('h1', '2026-12-01T00:00:00', '2027-01-01T00:00:00'), '2026-12-01T00:00:00', '2027-01-01T00:00:00')
    .filter((e) => title.test(e.title))
    .map((e) => `${e.start_time.slice(5, 10)} ${e.title}`)
    .sort()

// An occurrence whose series stopped repeating can be given a repeat rule of its own (updateEvent), and still names that
// series. So a master can be under another one, and the deletion of the upper one takes everything below it.
describe('a series under another series (#405, review of #426)', () => {
  for (const path of ['push', 'Replace'] as const) {
    it(`${path}, with what a person can do in the app: the series above the split one is deleted, and the edited occurrence stays`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, tablet } = await trio(ck, {}, (d) => d.insert('events', { id: 'M', household_id: 'h1', title: 'Practice', start_time: '2026-12-02T09:00:00', recurrence_rule: WEEKLY }))
      const here = createRepos(ipad.db)
      const lesson = await updateEvent(here, { id: 'M~20261209T090000', editMode: 'this', fields: { title: 'Lesson' } })
      await updateEvent(createRepos(phone.db), { id: 'M', editMode: 'all', fields: { recurrence_rule: null } })
      await syncUntilQuiet([ipad, phone, tablet])
      await updateEvent(here, { id: lesson.id, fields: { recurrence_rule: WEEKLY } })
      const recital = await updateEvent(here, { id: `${lesson.id}~20261230T090000`, editMode: 'this', fields: { title: 'Recital' } })
      await syncUntilQuiet([ipad, phone, tablet])
      expect(await phone.get('events', lesson.id)).toMatchObject({ recurrence_parent_id: 'M', recurrence_rule: WEEKLY })
      expect(await phone.get('events', recital.id)).toMatchObject({ recurrence_parent_id: lesson.id })
      const bad = watch(ck)
      if (path === 'Replace') await turnOffSync(ipad.db)
      await updateEvent(here, { id: `${lesson.id}~20261223T090000`, editMode: 'thisAndFollowing', fields: { title: 'New lesson', description: HUGE } })
      await deleteEvent(here, { id: 'M' })
      await ipad.remove('events', 'dentist')
      if (path === 'Replace') {
        ipad.tick(600_000)
        expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
        expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      }
      await syncOk(ipad, phone, tablet)
      expect(bad).toEqual([])
      for (const d of [phone, tablet]) {
        expect(await shown(d, /Practice|esson|Recital/), d.name).toEqual(['12-02 Practice', '12-09 Lesson', '12-16 Lesson', '12-23 Lesson', '12-30 Recital'])
        expect(await d.get('events', 'dentist'), d.name).toBeNull()
      }
      expect((await waiting(ipad)).deletions).toBe(2)
      await ipad.db.run(`UPDATE events SET description = NULL WHERE length(description) > 1000`)
      await syncUntilQuiet([ipad, phone, tablet])
      await expectSame([ipad, phone, tablet])
      expect(await shown(phone, /Practice|esson|Recital/)).toEqual(['12-23 New lesson', '12-30 Recital'])
      expect(bad).toEqual([])
    })

    for (const depth of [2, 3]) {
      for (const batchSize of [200, 1]) {
        it(`${path}, ${batchSize} per batch, a chain of ${depth} series, all deleted while the new series of O cannot go: all of them wait, nothing else does`, async () => {
          const ck = new FakeCloudKit()
          const chain = ['S', 'G2', 'G3'].slice(0, depth)
          const { ipad, phone, tablet } = await trio(ck, { batchSize }, async (d) => {
            for (const [i, id] of chain.entries()) {
              if (i === 0) continue
              await d.insert('events', { id, household_id: 'h1', title: `Club ${i}`, start_time: '2026-12-02T17:00:00', recurrence_rule: WEEKLY })
              await d.update('events', chain[i - 1], { recurrence_parent_id: id, original_start: '2026-12-02T17:00:00' })
            }
          })
          await syncUntilQuiet([ipad, phone, tablet])
          expect(await events(phone)).toContain('O<S')
          const bad = watch(ck)
          if (path === 'Replace') await turnOffSync(ipad.db)
          await ipad.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer (new coach)', description: HUGE, start_time: '2026-12-01T17:00:00', recurrence_rule: WEEKLY })
          await ipad.update('events', 'O', { recurrence_parent_id: 'N', original_start: '2026-12-22T17:00:00' })
          await ipad.remove('events', chain[depth - 1])
          await ipad.remove('events', 'dentist')
          expect(await ipad.get('events', 'S')).toBeNull()
          if (path === 'Replace') {
            ipad.tick(600_000)
            expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
            expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
          }
          await syncOk(ipad, phone, tablet)
          expect(bad).toEqual([])
          for (const d of [phone, tablet]) {
            expect(await d.get('events', 'O'), d.name).toMatchObject({ recurrence_parent_id: 'S' })
            for (const id of chain) expect(await d.get('events', id), `${d.name} ${id}`).not.toBeNull()
            expect(await d.get('events', 'dentist'), d.name).toBeNull()
          }
          expect(await waiting(ipad)).toEqual({ heldBack: 1, saves: 1, deletions: depth })
          await ipad.update('events', 'N', { description: null })
          await syncUntilQuiet([ipad, phone, tablet])
          await expectSame([ipad, phone, tablet])
          expect(await events(phone)).toEqual(['N<-', 'O<N', 'ev-ml7<-'])
        })
      }
    }

    it(`${path}, two series in iCloud that name each other: it ends, and both wait`, async () => {
      const ck = new FakeCloudKit()
      const { ipad } = await trio(ck, {}, (d) => d.insert('events', { id: 'G2', household_id: 'h1', title: 'Club', start_time: '2026-12-02T17:00:00', recurrence_rule: WEEKLY }))
      if (path === 'Replace') await turnOffSync(ipad.db)
      await split(ipad, 'deletes')
      await ipad.remove('events', 'G2')
      const row = async (id: string, up: string) =>
        putRow(ck, zone, 'events', await ipad.fullRow('events', { id, household_id: 'h1', title: id, start_time: '2026-12-02T17:00:00', recurrence_rule: WEEKLY, recurrence_parent_id: up }), '2026-12-01T09:00:00.000Z|other')
      await row('S', 'G2')
      await row('G2', 'S')
      if (path === 'Replace') {
        ipad.tick(600_000)
        expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
        expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      } else await ipad.db.run(`UPDATE kv SET value = '{"events:O":"events:S","events:S":"events:G2","events:G2":"events:S"}' WHERE key = 'sync.overrideMasters'`)
      await syncOk(ipad)
      expect('events:S' in cloudRows(ck) && 'events:G2' in cloudRows(ck)).toBe(true)
    })
  }

  it("the version of the series in between cannot be read: the one above it is not known, so every deletion of an event waits", async () => {
    const ck = new FakeCloudKit()
    const { ipad } = await trio(ck)
    await split(ipad, 'deletes')
    await syncOk(ipad)
    ck.put(zone, 'events:S', 'Row', { t: 'events', rid: 'S', shape: 1, stamp: '2026-11-01T00:00:00.000Z|other', data: '[]' })
    await ipad.remove('events', 'dentist')
    await syncOk(ipad)
    expect(await readOverrideMasters(ipad.db)).toEqual({ 'events:O': 'events:S', 'events:S': '' })
    expect('events:dentist' in cloudRows(ck)).toBe(true)
  })
})

describe('an edited occurrence that is deleted while the change of its series waits (#405, review of #426)', () => {
  const piano = async (d: SimDevice) => {
    await d.insert('events', { id: 'T', household_id: 'h1', title: 'Piano', start_time: '2026-12-03T09:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY;UNTIL=20261211T000000' })
    await d.insert('events', { id: 'To', household_id: 'h1', title: 'Piano recital', start_time: '2026-12-10T12:00:00', recurrence_parent_id: 'T', original_start: '2026-12-10T09:00:00' })
  }
  for (const held of ['an edited occurrence of another series', 'no edited occurrence', 'the series itself'] as const) {
    it(`what cannot go is ${held === 'the series itself' ? held : `a new series, with ${held} held back`}: the day does not come back unedited on the other devices`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, tablet } = await trio(ck, {}, piano)
      if (held === 'an edited occurrence of another series') await split(ipad, 'ends')
      else if (held === 'no edited occurrence') await ipad.insert('events', { id: 'N', household_id: 'h1', title: 'Big', start_time: '2026-12-20T17:00:00', recurrence_rule: WEEKLY, description: HUGE })
      else await ipad.update('events', 'T', { description: HUGE })
      await deleteEvent(createRepos(ipad.db), { id: 'To', editMode: 'this' })
      expect(await shown(ipad, /Piano/)).toEqual(['12-03 Piano'])
      await syncOk(ipad, phone, tablet)
      for (const d of [phone, tablet]) expect(await shown(d, /Piano/), d.name).toEqual(['12-03 Piano', '12-10 Piano recital'])
      expect((await waiting(ipad)).deletions).toBe(1)
      await ipad.db.run(`UPDATE events SET description = NULL WHERE length(description) > 1000`)
      await syncUntilQuiet([ipad, phone, tablet])
      await expectSame([ipad, phone, tablet])
      expect(await shown(phone, /Piano/)).toEqual(['12-03 Piano'])
    })
  }

  it('the deleted occurrence repeated itself, and had an edited occurrence of its own: both wait, and go together', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await trio(ck, {}, async (d) => {
      await piano(d)
      await d.update('events', 'To', { recurrence_rule: 'RRULE:FREQ=WEEKLY;UNTIL=20261225T000000' })
      await d.insert('events', { id: 'Too', household_id: 'h1', title: 'Piano concert', start_time: '2026-12-17T15:00:00', recurrence_parent_id: 'To', original_start: '2026-12-17T12:00:00' })
    })
    const before = await shown(phone, /Piano/)
    await ipad.update('events', 'T', { description: HUGE })
    await ipad.remove('events', 'To')
    await syncOk(ipad, phone, tablet)
    for (const d of [phone, tablet]) expect(await shown(d, /Piano/), d.name).toEqual(before)
    expect((await waiting(ipad)).deletions).toBe(2)
    await ipad.update('events', 'T', { description: null })
    await syncUntilQuiet([ipad, phone, tablet])
    await expectSame([ipad, phone, tablet])
  })
})

// Review of #431: a deletion that only followed from the one of its parent (sync.followedDeletions) is dropped when the
// parent comes back. Sent ahead of a parent's deletion that waits, it would take the person off for good (8.4, #425).
describe('the people on an event whose deletion waits (#405, #425)', () => {
  const inCloud = (ck: FakeCloudKit, ...names: string[]) => names.filter((n) => ck.rowNames(zone).includes(n))
  const elsewhere = (ck: FakeCloudKit, at: SimDevice, table: string, id: string, patch: Row) => {
    at.tick(60_000)
    putRow(ck, zone, table, { ...cloudRows(ck)[`${table}:${id}`], ...patch, updated_at: at.iso() }, `${at.iso()}|elsewhere`)
  }
  /** On the phone, dinner ml7 (its event, and m2 on it) loses its day to a dinner added there later. */
  const loseDinner = async (ck: FakeCloudKit, phone: SimDevice) => {
    phone.tick(3_600_000)
    await dinner(phone, 20, 'Pizza')
    elsewhere(ck, phone, 'meals', 'ml7', { date: '2026-12-20' })
  }
  const personOnDinner = (d: SimDevice) => d.insert('event_members', { id: 'emD', event_id: 'ev-ml7', member_id: 'm2' })
  const DINNER = ['meals:ml7', 'events:ev-ml7', 'event_members:emD']

  it('a dinner lost its day while every deletion of an event waits: the person on its event waits too, and all of it comes back', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await trio(ck, {}, personOnDinner)
    await syncOk(phone)
    // The version of O in iCloud names a master this device does not know.
    await phone.db.run(`UPDATE kv SET value = '{"events:O":""}' WHERE key = 'sync.overrideMasters'`)
    await phone.update('events', 'O', { description: HUGE })
    await loseDinner(ck, phone)
    await syncOk(phone)
    expect(await phone.get('meals', 'ml7')).toBeNull()
    expect(inCloud(ck, ...DINNER)).toEqual(DINNER)
    // The new dinner and its event wait for the deletion of the event.
    expect(await waiting(phone)).toEqual({ heldBack: 1, saves: 2, deletions: 3 })
    elsewhere(ck, phone, 'meals', 'ml7', { date: '2026-12-21' })
    await syncUntilQuiet([phone, ipad, tablet])
    for (const d of [phone, ipad, tablet]) {
      expect(await d.get('meals', 'ml7'), d.name).toMatchObject({ date: '2026-12-21' })
      expect((await d.all('event_members')).map((m) => m.id), d.name).toEqual(['emD', 'emO'])
    }
    await phone.update('events', 'O', { description: null })
    await syncUntilQuiet([phone, ipad, tablet])
    await expectSame([ipad, phone, tablet])
  })

  /** S, with m2 on it, is under G, and O (moved here to a new series that cannot go) is under S. Then G is deleted elsewhere. */
  const under = async (ck: FakeCloudKit, more: (d: SimDevice) => Promise<void> = async () => undefined) => {
    const devices = await trio(ck, {}, async (d) => {
      await d.insert('events', { id: 'G', household_id: 'h1', title: 'Club', start_time: '2026-12-02T17:00:00', recurrence_rule: WEEKLY })
      await d.update('events', 'S', { recurrence_parent_id: 'G', original_start: '2026-12-02T17:00:00' })
      await d.insert('event_members', { id: 'emS', event_id: 'S', member_id: 'm2' })
      await more(d)
    })
    await syncUntilQuiet([devices.ipad, devices.phone, devices.tablet])
    const { phone } = devices
    phone.tick(60_000)
    await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer (new coach)', description: HUGE, start_time: '2026-12-16T17:00:00', recurrence_rule: WEEKLY })
    await phone.update('events', 'O', { recurrence_parent_id: 'N' })
    await syncOk(phone)
    return devices
  }

  it('a series went with the one above it, and waits for an edited occurrence that cannot go: the person on it waits too, and comes back with it', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await under(ck)
    ck.remove(zone, 'events:G')
    await syncOk(phone)
    expect(await phone.get('events', 'S')).toBeNull()
    expect(inCloud(ck, 'events:S', 'event_members:emS')).toEqual(['events:S', 'event_members:emS'])
    expect(await waiting(phone)).toEqual({ heldBack: 1, saves: 1, deletions: 2 })
    // Someone makes it a series of its own before a device takes it away.
    elsewhere(ck, phone, 'events', 'S', { recurrence_parent_id: null, original_start: null })
    await syncUntilQuiet([phone, ipad, tablet])
    for (const d of [phone, ipad, tablet]) expect((await d.all('event_members')).map((m) => m.id), d.name).toEqual(['emO', 'emS'])
    await phone.update('events', 'N', { description: null })
    await syncUntilQuiet([phone, ipad, tablet])
    await expectSame([ipad, phone, tablet])
  })

  it('the same, and nobody touches the series: it goes with the person on it once the occurrence has gone', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await under(ck)
    ck.remove(zone, 'events:G')
    await syncOk(phone)
    await phone.update('events', 'N', { description: null })
    const from = ck.calls.length
    await syncOk(phone)
    const sent = sentNames(ck, 'parent2', from).flat()
    expect(sent.indexOf('event_members:emS')).toBeGreaterThan(-1)
    expect(sent.indexOf('event_members:emS')).toBeLessThan(sent.indexOf('events:S'))
    await syncUntilQuiet([phone, ipad, tablet])
    await expectSame([ipad, phone, tablet])
    expect(await events(ipad)).toEqual(['N<-', 'O<N', 'dentist<-', 'ev-ml7<-'])
    expect((await ipad.all('event_members')).map((m) => m.id)).toEqual(['emO'])
  })

  it('the series above was deleted here and elsewhere: the person on the waiting series waits too', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await under(ck)
    await phone.remove('events', 'G')
    ck.remove(zone, 'events:G')
    await syncOk(phone)
    expect(inCloud(ck, 'events:S', 'event_members:emS')).toEqual(['events:S', 'event_members:emS'])
    expect(await waiting(phone)).toEqual({ heldBack: 1, saves: 1, deletions: 2 })
    await phone.update('events', 'N', { description: null })
    await syncUntilQuiet([phone, ipad, tablet])
    await expectSame([ipad, phone, tablet])
    expect((await ipad.all('event_members')).map((m) => m.id)).toEqual(['emO'])
  })

  it('someone here took the person off the series before that: this goes at once', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await under(ck)
    await phone.remove('event_members', 'emS')
    ck.remove(zone, 'events:G')
    await syncOk(phone)
    expect(inCloud(ck, 'events:S', 'event_members:emS')).toEqual(['events:S'])
    expect((await waiting(phone)).deletions).toBe(1)
  })

  /**
   * The iPad split S and deleted it, and the new series cannot go, so the other devices still have S. The tablet edits
   * another day of S meanwhile and puts a person on it. On the iPad both arrive after S was deleted there: neither is
   * written, and the deletion of the occurrence is logged before the one of the person on it.
   */
  const editedMeanwhile = async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await trio(ck)
    await split(ipad, 'deletes')
    await syncOk(ipad)
    await tablet.insert('events', { id: 'Q', household_id: 'h1', title: 'Semi-finals', start_time: '2026-12-16T19:00:00', recurrence_parent_id: 'S', original_start: '2026-12-16T17:00:00' })
    await tablet.insert('event_members', { id: 'emQ', event_id: 'Q', member_id: 'm2' })
    await syncOk(tablet)
    const from = ck.calls.length
    await syncOk(ipad)
    expect(sentNames(ck, 'owner', from).flat()).toEqual([])
    expect((await ipad.changeLog()).filter((e) => e.op === 'D').map((e) => e.row_id)).toEqual(['S', 'Q', 'emQ'])
    expect((await waiting(ipad)).deletions).toBe(3)
    await syncOk(tablet, phone)
    for (const d of [tablet, phone]) expect(await d.get('event_members', 'emQ'), d.name).not.toBeNull()
    return { ck, ipad, phone, tablet }
  }

  it('an occurrence edited elsewhere arrives after its series was deleted here: the person on it stays with it while its deletion waits', async () => {
    const { ck, ipad, phone, tablet } = await editedMeanwhile()
    await ipad.update('events', 'N', { description: null })
    await syncUntilQuiet([ipad, phone, tablet])
    expect(['events:S', 'events:Q', 'event_members:emQ'].filter((n) => n in cloudRows(ck))).toEqual([])
    await expectSame([ipad, phone, tablet])
  })

  it('the same, and the other device moves that occurrence to a series of its own: it keeps the person on it', async () => {
    const { ipad, phone, tablet } = await editedMeanwhile()
    await tablet.insert('events', { id: 'T', household_id: 'h1', title: 'Soccer (indoors)', start_time: '2026-12-02T18:00:00', recurrence_rule: WEEKLY })
    await tablet.update('events', 'Q', { recurrence_parent_id: 'T' })
    await syncOk(tablet, ipad)
    await ipad.update('events', 'N', { description: null })
    await syncUntilQuiet([ipad, phone, tablet])
    expect(await events(ipad)).toContain('Q<T')
    expect(await ipad.get('event_members', 'emQ')).not.toBeNull()
    await expectSame([ipad, phone, tablet])
  })

  it('the same, and after that a dinner loses its day with its event: that goes, and the person on the occurrence still waits', async () => {
    const { ck, ipad, tablet } = await editedMeanwhile()
    // Planned on both devices for one day. The tablet's was added later, so the iPad's loses, and its event goes with it.
    await dinner(ipad, 9, 'Soup', 'lost')
    await ipad.insert('event_members', { id: 'emLost', event_id: 'ev-lost', member_id: 'm2' })
    tablet.tick(600_000)
    let met = false
    ck.onBefore(async (c) => {
      if (met || c.method !== 'modifyAtomic') return
      met = true
      await dinner(tablet, 9, 'Pasta', 'won')
      expect((await tablet.sync()).kind).toBe('ok')
    })
    await syncOk(ipad)
    await syncOk(ipad)
    ck.onBefore(null)
    expect((await ipad.all('meals')).map((m) => m.id)).toEqual(['ml7', 'won'])
    expect(['meals:lost', 'events:ev-lost', 'event_members:emLost'].filter((n) => n in cloudRows(ck))).toEqual([])
    expect('event_members:emQ' in cloudRows(ck)).toBe(true)
    expect((await waiting(ipad)).deletions).toBe(3)
  })

  it('what does not go with a waiting event goes, whatever is logged after it: a dinner that lost its day, and a person put twice on another event', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await under(ck, async (d) => {
      await personOnDinner(d)
      await d.insert('event_members', { id: 'zz', event_id: 'dentist', member_id: 'm2' })
    })
    // The deletions of both are logged, and cannot be sent, before those of S and the person on it.
    putRow(ck, zone, 'event_members', { ...cloudRows(ck)['event_members:zz'], id: 'aa' }, `${phone.iso()}|elsewhere`)
    await loseDinner(ck, phone)
    ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'parent2', times: 1 })
    expect((await phone.sync()).kind).toBe('error')
    expect((await phone.changeLog()).filter((e) => e.op === 'D').map((e) => e.row_id)).toEqual(expect.arrayContaining(['zz', 'emD', 'ev-ml7', 'ml7']))
    ck.remove(zone, 'events:G')
    phone.tick(3_600_000)
    await syncOk(phone)
    expect(inCloud(ck, ...DINNER, 'event_members:zz', 'events:S', 'event_members:emS')).toEqual(['events:S', 'event_members:emS'])
    expect((await waiting(phone)).deletions).toBe(2)
    await phone.update('events', 'N', { description: null })
    await syncUntilQuiet([phone, ipad, tablet])
    await expectSame([ipad, phone, tablet])
    expect((await ipad.all('event_members')).map((m) => m.id)).toEqual(['aa', 'emO'])
  })
})

describe('what this device knows of the masters in iCloud (sync.overrideMasters, #405)', () => {
  it('it follows what is saved, pulled, deleted, joined and replaced', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await trio(ck)
    const all = async () => Promise.all([ipad, phone, tablet].map((d) => readOverrideMasters(d.db)))
    expect(await readOverrideMasters(tablet.db), 'right after joining').toEqual({ 'events:O': 'events:S' })
    await syncUntilQuiet([ipad, phone, tablet])
    expect(await all()).toEqual(Array(3).fill({ 'events:O': 'events:S' }))
    await split(ipad, 'deletes', 'N', {})
    expect(await readOverrideMasters(ipad.db), 'not before it is sent').toEqual({ 'events:O': 'events:S' })
    await syncUntilQuiet([ipad, phone, tablet])
    expect(await all()).toEqual(Array(3).fill({ 'events:O': 'events:N' }))
    await turnOffSync(ipad.db)
    expect(await readOverrideMasters(ipad.db)).toBeNull()
    await ipad.insert('events', { id: 'R', household_id: 'h1', title: 'R', start_time: '2026-12-08T19:00:00', recurrence_parent_id: 'N', original_start: '2026-12-08T17:00:00' })
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(await readOverrideMasters(ipad.db)).toEqual({ 'events:O': 'events:N', 'events:R': 'events:N' })
    await phone.remove('events', 'O')
    await syncUntilQuiet([phone, ipad, tablet])
    expect(await all()).toEqual(Array(3).fill({ 'events:R': 'events:N' }))
  })

  for (const stored of [null, '["not", "a map"]']) {
    it(`a device that ${stored ? 'cannot read the stored masters' : 'synced on an older build'}, its split already stuck: the next sync reads the whole zone once, and the deletion and the dinners go`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, tablet } = await trio(ck)
      const bad = watch(ck)
      await split(ipad, 'deletes')
      await syncOk(ipad)
      if (stored) await ipad.db.run(`UPDATE kv SET value = ? WHERE key = 'sync.overrideMasters'`, [stored])
      else await ipad.db.run(`DELETE FROM kv WHERE key = 'sync.overrideMasters'`)
      await ipad.remove('events', 'dentist')
      await dinner(ipad, 8, 'Pizza')
      await syncOk(ipad, phone, tablet)
      for (const d of [phone, tablet]) expect(await events(d), d.name).toEqual(['O<S', 'S<-', 'ev-ml7<-', 'ev-ml8<-'])
      expect(await waiting(ipad)).toEqual({ heldBack: 1, saves: 1, deletions: 1 })
      expect(await readOverrideMasters(ipad.db)).toEqual({ 'events:O': 'events:S' })
      expect(bad).toEqual([])
    })
  }

  it('a device without the stored masters does not start them from a part of the zone: only a read of the whole zone does', async () => {
    const { ipad } = await trio(new FakeCloudKit())
    await ipad.db.run(`DELETE FROM kv WHERE key = 'sync.overrideMasters'`)
    await noteOverrideMasters(ipad.db, new Map([['events:X', 'events:Y']]))
    expect(await readOverrideMasters(ipad.db)).toBeNull()
    await syncOk(ipad)
    expect(await readOverrideMasters(ipad.db)).toEqual({ 'events:O': 'events:S' })
  })

  it('without the stored masters and paused, because a record is from a newer version of the app: the whole zone is read once, not in every cycle', async () => {
    const ck = new FakeCloudKit()
    const { ipad } = await trio(ck, { pageSize: 5 }, async (d) => {
      for (let i = 0; i < 40; i++) await d.insert('events', { id: `x${i}`, household_id: 'h1', title: 'x', start_time: '2026-12-02T17:00:00' })
    })
    await syncOk(ipad)
    await ipad.db.run(`DELETE FROM kv WHERE key = 'sync.overrideMasters'`)
    putRow(ck, zone, 'events', await ipad.fullRow('events', { id: 'new', household_id: 'h1', title: 'new', start_time: '2026-12-02T17:00:00' }), '2026-12-01T12:00:00.000Z|other', 99)
    const pages: number[] = []
    for (let i = 0; i < 4; i++) {
      const from = ck.calls.length
      ipad.tick(60_000)
      expect((await ipad.sync()).kind).toBe('paused')
      pages.push(ck.calls.slice(from).filter((c) => c.method === 'fetchChanges').length)
    }
    expect(pages[0]).toBeGreaterThan(5)
    expect(pages.slice(1)).toEqual([1, 1, 1])
    expect(await readOverrideMasters(ipad.db)).toEqual({ 'events:O': 'events:S' })
  })

  it('no master is stored for O, although an edited occurrence has one: every deletion of an event waits until O goes', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, tablet } = await trio(ck)
    await syncOk(ipad)
    await ipad.db.run(`UPDATE kv SET value = '{}' WHERE key = 'sync.overrideMasters'`)
    await split(ipad, 'deletes')
    await syncOk(ipad, phone)
    expect(await phone.get('events', 'O')).toMatchObject({ recurrence_parent_id: 'S' })
    await ipad.update('events', 'N', { description: null })
    await syncUntilQuiet([ipad, phone, tablet])
    await expectSame([ipad, phone, tablet])
    expect(await readOverrideMasters(ipad.db)).toEqual({ 'events:O': 'events:N' })
  })

  it('another device moved O to the same series between the pull and the push, and the network is gone after that: it is noted without a pull', async () => {
    const ck = new FakeCloudKit()
    const { ipad } = await trio(ck, {}, (d) => d.insert('events', { id: 'P', household_id: 'h1', title: 'Soccer (indoors)', start_time: '2026-12-02T17:00:00', recurrence_rule: WEEKLY }))
    await ipad.update('events', 'O', { recurrence_parent_id: 'P' })
    let met = false
    ck.onBefore((c) => {
      if (met || c.user !== 'owner' || c.method !== 'modifyAtomic') return
      met = true
      putRow(ck, zone, 'events', { ...cloudRows(ck)['events:O'], recurrence_parent_id: 'P', updated_at: ipad.iso() }, `${ipad.iso()}|other`)
    })
    ck.onAfter(() => {
      if (met) ck.network = false
    })
    await ipad.sync()
    expect(met).toBe(true)
    expect(await readOverrideMasters(ipad.db)).toEqual({ 'events:O': 'events:P' })
  })

  it("O's version in iCloud cannot be read: every deletion of an event waits, as before, until it can", async () => {
    const ck = new FakeCloudKit()
    const { ipad } = await trio(ck)
    await split(ipad, 'deletes')
    await syncOk(ipad)
    ck.put(zone, 'events:O', 'Row', { t: 'events', rid: 'O', shape: 1, stamp: '2026-11-01T00:00:00.000Z|other', data: '[]' })
    await syncOk(ipad)
    expect(await readOverrideMasters(ipad.db)).toEqual({ 'events:O': '' })
    await ipad.remove('events', 'dentist')
    await syncOk(ipad)
    expect('events:S' in cloudRows(ck)).toBe(true)
    expect('events:dentist' in cloudRows(ck)).toBe(true)
    expect(await waiting(ipad)).toEqual({ heldBack: 1, saves: 1, deletions: 2 })
  })

  it("a Replace that meets a version of O it cannot read, and holds O back: the old series stays, so the phone keeps O", async () => {
    const ck = new FakeCloudKit()
    // Q names the old series in iCloud too, readably, so its deletion is left to the end of the Replace. Q itself goes.
    const { ipad, phone } = await trio(ck, {}, async (d) => {
      await d.insert('events', { id: 'Q', household_id: 'h1', title: 'Semi-finals', start_time: '2026-12-16T19:00:00', recurrence_parent_id: 'S', original_start: '2026-12-16T17:00:00' })
    })
    await turnOffSync(ipad.db)
    await ipad.insert('events', { id: 'R', household_id: 'h1', title: 'Soccer (indoors)', start_time: '2026-12-02T17:00:00', recurrence_rule: WEEKLY })
    await ipad.update('events', 'Q', { recurrence_parent_id: 'R' })
    await split(ipad, 'deletes')
    ck.put(zone, 'events:O', 'Row', { t: 'events', rid: 'O', shape: 1, stamp: '2026-11-01T00:00:00.000Z|other', data: '[]' })
    ipad.tick(600_000)
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(cloudRows(ck)['events:Q']).toMatchObject({ recurrence_parent_id: 'R' })
    expect('events:S' in cloudRows(ck)).toBe(true)
    await phone.sync()
    expect(await phone.get('events', 'O')).not.toBeNull()
  })
})

describe('the cost in a large household (#405)', () => {
  it('3,000 events, a third of them edited occurrences, and 1,000 deletions while a split is stuck: the plan runs no more statements for a deletion than before', async () => {
    const ck = new FakeCloudKit()
    const { ipad } = await makePair(ck, {
      seed: async (d) => {
        await seed(d)
        await d.db.tx(async (t) => {
          for (let i = 0; i < 1000; i++) {
            await t.run(`INSERT INTO events (id, household_id, title, start_time, recurrence_rule) VALUES (?, 'h1', 'Series', '2026-12-02T09:00:00', ?)`, [`s${i}`, WEEKLY])
            await t.run(
              `INSERT INTO events (id, household_id, title, start_time, recurrence_parent_id, original_start) VALUES (?, 'h1', 'Edited', '2026-12-09T10:00:00', ?, '2026-12-09T09:00:00')`,
              [`o${i}`, `s${i}`]
            )
            await t.run(`INSERT INTO events (id, household_id, title, start_time) VALUES (?, 'h1', 'Single', '2026-12-03T09:00:00')`, [`x${i}`])
          }
        })
      },
    })
    await split(ipad, 'deletes')
    await syncOk(ipad)
    await ipad.db.run(`DELETE FROM events WHERE id LIKE 'x%'`)
    const engine = ipad.engine as unknown as { plan(ctx: unknown, high: number): Promise<unknown[]> }
    const epoch = await ipad.kv('sync.epoch')
    const high = (await ipad.db.get<{ n: number }>('SELECT max(seq) AS n FROM change_log'))!.n
    let statements = 0
    const counted = ['get', 'all'] as const
    const real = counted.map((m) => ipad.db[m])
    counted.forEach((m, i) => Object.assign(ipad.db, { [m]: (...args: unknown[]) => (statements++, (real[i] as (...a: unknown[]) => unknown).apply(ipad.db, args)) }))
    expect(await engine.plan({ epoch, zone }, high)).toHaveLength(1000)
    // One read of its sync_records entry for each pending row, as before, and a fixed number of others.
    expect(statements).toBeGreaterThanOrEqual(1000)
    expect(statements).toBeLessThan(1050)
  }, 60_000)
})
