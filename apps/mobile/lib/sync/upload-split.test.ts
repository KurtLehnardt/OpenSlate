/**
 * A series split ("this and following") that the first upload or a Replace sends
 * while its new master is held back or waits (docs/specs/household-sync.md 8.1
 * step 6 and 11.2 step 3, #346): the old series, which the split ended, waits for
 * the new one, as in the ordinary push (8.1 step 3, #317, #342), so no other
 * device loses the occurrences after the cut.
 */
import { describe, expect, it } from 'vitest'
import { createRepos } from '../db/repos'
import { updateEvent } from '../event-series'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, seedHousehold, sentNames, syncUntilQuiet, type DeviceOptions, type SimDevice } from './testing/device'
import { turnOffSync } from './state'

const zone = ownerZone('owner')
const WEEKLY = 'RRULE:FREQ=WEEKLY'
const ENDED = 'RRULE:FREQ=WEEKLY;UNTIL=20261215T235959Z'
const HUGE = 'x'.repeat(1_050_000)

type Mode = 'first upload' | 'Replace'
type Row = Record<string, unknown>

const heldBack = async (d: SimDevice) => Object.keys(JSON.parse((await d.kv('sync.heldBack')) ?? '{}') as Row)
const seriesWaits = async (d: SimDevice) => JSON.parse((await d.kv('sync.seriesWaits')) ?? 'null') as Record<string, string[]> | null
const cloudRows = (ck: FakeCloudKit) => ck.rows(zone) as Record<string, Row>
const refuse = (ck: FakeCloudKit, record: string) =>
  ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record, op: 'save', user: 'owner', times: 1_000_000 })

/** A weekly series S on Wednesdays from 2 December, with an edited occurrence before the cut (O) and one after it (P, member m2 on it). */
async function seedSeries(d: SimDevice) {
  await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: WEEKLY })
  await d.insert('events', { id: 'O', household_id: 'h1', title: 'Far field', start_time: '2026-12-09T18:00:00', recurrence_parent_id: 'S', original_start: '2026-12-09T17:00:00' })
  await d.insert('events', { id: 'P', household_id: 'h1', title: 'Finals', start_time: '2026-12-23T18:00:00', recurrence_parent_id: 'S', original_start: '2026-12-23T17:00:00' })
  await d.insert('event_members', { id: 'emP', event_id: 'P', member_id: 'm2' })
}

/** What lib/event-series.ts makes of S split at 16 December, with ids the test picks (they decide what an upload by id would send first). */
async function splitS(d: SimDevice, n: string, fields: Row = {}) {
  await d.insert('events', { id: n, household_id: 'h1', title: 'Soccer (new coach)', start_time: '2026-12-16T17:00:00', end_time: '2026-12-16T18:00:00', recurrence_rule: WEEKLY, ...fields })
  await d.update('events', 'P', { recurrence_parent_id: n })
  await d.update('events', 'S', { recurrence_rule: ENDED })
}

/**
 * The owner's iPad with S, sync off: for a Replace, its household is in iCloud, on a phone too. `start` turns sync
 * on through the first upload or the Replace; `other` is the phone, which joins after a first upload.
 */
async function setup(ck: FakeCloudKit, mode: Mode, engine: DeviceOptions['engine'] = {}, seedMore: (d: SimDevice) => Promise<void> = async () => undefined) {
  if (mode === 'Replace') {
    const { ipad, phone } = await makePair(ck, {
      ipad: { engine },
      seed: async (d) => {
        await seedSeries(d)
        await seedMore(d)
      },
    })
    await turnOffSync(ipad.db)
    ipad.tick(60_000)
    const start = async () => expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    return { ipad, phone, start, other: async () => void expect((await phone.sync()).kind).toBe('ok') }
  }
  const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private', engine })
  const phone = await makeDevice(ck, { name: 'phone', user: 'parent2', scope: 'shared', start: '2026-12-01T10:00:00.500Z' })
  await seedHousehold(ipad)
  await seedSeries(ipad)
  await seedMore(ipad)
  ipad.tick(60_000)
  const start = async () => expect(await ipad.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'first' })
  let joined = false
  const other = async () => {
    if (joined) return void expect((await phone.sync()).kind).toBe('ok')
    joined = true
    ck.share(zone, 'parent2')
    expect(await phone.engine.join(zone)).toEqual({ kind: 'joined', quarantined: 0 })
  }
  return { ipad, phone, start, other }
}

/** Neither the cloud nor the phone has S's end, or the new series: S is as it was (Replace), or not there yet (first upload). */
async function expectSplitWaits(ck: FakeCloudKit, mode: Mode, phone: SimDevice, n: string, when: string) {
  const cloud = cloudRows(ck)
  expect(cloud['events:S']?.recurrence_rule, `${when}: S in the cloud`).toBe(mode === 'Replace' ? WEEKLY : undefined)
  expect(`events:${n}` in cloud, `${when}: the new series in the cloud`).toBe(false)
  expect((await phone.get('events', 'S'))?.recurrence_rule, `${when}: S on the phone`).toBe(mode === 'Replace' ? WEEKLY : undefined)
  expect(await phone.quarantine(), when).toEqual([])
}

/** The whole split everywhere, nothing pending or remembered. */
async function expectSplitEverywhere(ck: FakeCloudKit, devices: SimDevice[], n: string, newSeries: Row = {}) {
  for (const d of devices) {
    expect((await d.get('events', 'S'))?.recurrence_rule, d.name).toBe(ENDED)
    expect(await d.get('events', n), d.name).toMatchObject({ title: 'Soccer (new coach)', recurrence_rule: WEEKLY, ...newSeries })
    expect((await d.get('events', 'O'))?.recurrence_parent_id, d.name).toBe('S')
    expect((await d.get('events', 'P'))?.recurrence_parent_id, d.name).toBe(n)
    expect((await d.all('event_members')).map((m) => m.id), d.name).toEqual(['emP'])
    expect(await d.changeLog(), d.name).toEqual([])
  }
  expect(cloudRows(ck)['events:S'].recurrence_rule).toBe(ENDED)
  expect(await seriesWaits(devices[0])).toBeNull()
  expect(await heldBack(devices[0])).toEqual([])
}

describe('a split whose new master is held back while the first upload or a Replace runs (#346)', () => {
  for (const mode of ['first upload', 'Replace'] as const) {
    for (const how of ['too large', 'refused for good', 'waiting for a new member CloudKit refuses'] as const) {
      for (const batches of ['one batch', 'one record per batch', 'halved to 2'] as const) {
        // The new master's id before and after the old one's: an upload by id would send either first.
        for (const n of ['A', 'Z']) {
          it(`${mode}, the new master (${n}) ${how}, ${batches}: the old series waits for it, the rest of the upload goes, and all of it goes once the new master does`, async () => {
            const ck = new FakeCloudKit()
            const { ipad, phone, start, other } = await setup(ck, mode, batches === 'one record per batch' ? { batchSize: 1 } : {})
            const member = how === 'waiting for a new member CloudKit refuses'
            if (member) await ipad.insert('members', { id: 'm3', household_id: 'h1', name: 'Gran', role: 'child', color: '#123456' })
            await splitS(ipad, n, { ...(how === 'too large' ? { description: HUGE } : {}), ...(member ? { member_id: 'm3' } : {}) })
            await ipad.insert('events', { id: 'other', household_id: 'h1', title: 'Dentist', start_time: '2026-12-03T09:00:00' })
            if (how !== 'too large') refuse(ck, member ? 'members:m3' : `events:${n}`)
            await start()
            if (batches === 'halved to 2') ck.itemLimit = 2
            // After every request, the cloud has S's end only with the new series there, so no device that pulls then loses the rest.
            const alone: string[] = []
            ck.onAfter(() => {
              const cloud = cloudRows(ck)
              if (cloud['events:S']?.recurrence_rule === ENDED && !(`events:${n}` in cloud)) alone.push('the old series ended in the cloud without the new one')
            })
            expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
            expect(alone).toEqual([])
            expect(ck.meta(zone)?.ready).toBe(1)
            expect(cloudRows(ck)['events:other']).toMatchObject({ title: 'Dentist' })
            expect(await heldBack(ipad)).toEqual([member ? 'members:m3' : `events:${n}`])
            expect(await seriesWaits(ipad)).toEqual({ 'events:S': [`events:${n}`] })
            await other()
            await expectSplitWaits(ck, mode, phone, n, 'after the upload')
            // The ordinary pushes keep it so.
            for (let i = 0; i < 2; i++) {
              ipad.tick(60_000)
              expect((await ipad.sync()).kind).toBe('ok')
            }
            await other()
            await expectSplitWaits(ck, mode, phone, n, 'after two pushes')
            expect(alone).toEqual([])
            // The new master goes: shortened, or after the update.
            ck.itemLimit = 400
            ck.clearInjections()
            if (how === 'too large') await ipad.update('events', n, { description: 'Bring water' })
            ipad.remake({ build: '2' })
            await syncUntilQuiet([ipad, phone])
            await expectSplitEverywhere(ck, [ipad, phone], n)
          })
        }
      }
    }

    it(`${mode} that stops right after CloudKit refused the new master, and runs again in a new process: the old series still waits`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, start, other } = await setup(ck, mode, { batchSize: 1 })
      await splitS(ipad, 'Z')
      refuse(ck, 'events:Z')
      await start()
      // Killed at the heartbeat before the batch after the new master's, so before the old series' turn.
      let refused = false
      ck.onAfter((c) => {
        if (c.method !== 'modifyAtomic' || !c.saves?.includes('events:Z')) return
        refused = true
        ipad.tick(61_000)
      })
      ck.onBefore((c) => {
        if (refused && c.method === 'saveMeta') throw new Error('killed')
      })
      await expect(ipad.engine.run()).rejects.toThrow('killed')
      expect(await heldBack(ipad)).toEqual(['events:Z'])
      expect(await seriesWaits(ipad), "the old series' turn has not come").toBeNull()
      ck.onAfter(null)
      ck.onBefore(null)
      ipad.remake()
      const from = ck.calls.length
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      expect(sentNames(ck, 'owner', from).flat()).not.toContain('events:Z')
      expect(await seriesWaits(ipad)).toEqual({ 'events:S': ['events:Z'] })
      await other()
      await expectSplitWaits(ck, mode, phone, 'Z', 'after the resumed upload')
      ck.clearInjections()
      ipad.remake({ build: '2' })
      await syncUntilQuiet([ipad, phone])
      await expectSplitEverywhere(ck, [ipad, phone], 'Z')
    })

    it(`${mode} that stops the same way, the new master (too large) shortened before it runs again: the old series waits for the push, which sends both`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, start, other } = await setup(ck, mode, { batchSize: 1 })
      await splitS(ipad, 'Z', { description: HUGE })
      await ipad.insert('events', { id: 'zz', household_id: 'h1', title: 'Dentist', start_time: '2026-12-03T09:00:00' })
      await start()
      ck.onAfter((c) => {
        if (c.method === 'modifyAtomic' && c.saves?.includes('events:zz')) throw new Error('killed')
      })
      await expect(ipad.engine.run()).rejects.toThrow('killed')
      ck.onAfter(null)
      expect(await heldBack(ipad)).toEqual(['events:Z'])
      await ipad.update('events', 'Z', { description: 'Bring water' })
      ipad.remake()
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      await other()
      await expectSplitWaits(ck, mode, phone, 'Z', 'after the resumed upload')
      await syncUntilQuiet([ipad, phone])
      await expectSplitEverywhere(ck, [ipad, phone], 'Z')
    })

    it(`${mode} with the new master held back, then the whole new series moved a day earlier before the first push: the old series still waits`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, start, other } = await setup(ck, mode)
      await splitS(ipad, 'Z', { description: HUGE })
      await start()
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      // From Wednesdays to Tuesdays: it now starts before the old series' UNTIL (#342).
      await updateEvent(createRepos(ipad.db), { id: 'Z~20261216T170000', editMode: 'all', fields: { start_time: '2026-12-15T17:00:00', end_time: '2026-12-15T18:00:00' } })
      ipad.tick(60_000)
      await ipad.sync()
      await other()
      await expectSplitWaits(ck, mode, phone, 'Z', 'after the push')
      await ipad.update('events', 'Z', { description: 'Bring water' })
      await syncUntilQuiet([ipad, phone])
      await expectSplitEverywhere(ck, [ipad, phone], 'Z', { start_time: '2026-12-15T17:00:00' })
    })

    it(`${mode} with the split made while it runs, after the old series went, and the new master refused: the old series is not sent again with its end; it waits for the push`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, start, other } = await setup(ck, mode, { batchSize: 1 })
      refuse(ck, 'events:Z')
      await start()
      let split = false
      ck.onAfter(async (c) => {
        if (split || c.method !== 'modifyAtomic' || !c.saves?.includes('events:S')) return
        split = true
        ipad.tick(60_000)
        await splitS(ipad, 'Z')
      })
      const from = ck.calls.length
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      ck.onAfter(null)
      expect(split).toBe(true)
      expect(sentNames(ck, 'owner', from).filter((b) => b.includes('events:S'))).toHaveLength(1)
      expect(await heldBack(ipad)).toEqual(['events:Z'])
      ipad.tick(60_000)
      await ipad.sync()
      await other()
      expect(cloudRows(ck)['events:S'].recurrence_rule).toBe(WEEKLY)
      expect((await phone.get('events', 'S'))?.recurrence_rule).toBe(WEEKLY)
      ck.clearInjections()
      ipad.remake({ build: '2' })
      await syncUntilQuiet([ipad, phone])
      await expectSplitEverywhere(ck, [ipad, phone], 'Z')
    })

    it(`${mode} while a series that ends, not sent yet, is moved to start later, so its place in the order is behind the upload: the push sends it, with its edited occurrence`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, start, other } = await setup(ck, mode, { batchSize: 1 }, async (d) => {
        await d.insert('events', { id: 'E', household_id: 'h1', title: 'Chess', start_time: '2026-12-05T10:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY;COUNT=3' })
        await d.insert('events', { id: 'F', household_id: 'h1', title: 'Choir', start_time: '2026-12-04T10:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY;COUNT=3' })
        await d.insert('events', { id: 'G', household_id: 'h1', title: 'Concert', start_time: '2026-12-11T12:00:00', recurrence_parent_id: 'F', original_start: '2026-12-11T10:00:00' })
      })
      await start()
      let moved = false
      ck.onAfter(async (c) => {
        if (moved || c.method !== 'modifyAtomic' || !c.saves?.includes('events:E')) return
        moved = true
        await updateEvent(createRepos(ipad.db), { id: 'F~20261204T100000', editMode: 'all', fields: { start_time: '2026-12-06T10:00:00' } })
        await ipad.update('events', 'F', {})
      })
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      ck.onAfter(null)
      expect(moved).toBe(true)
      await other()
      await syncUntilQuiet([ipad, phone])
      for (const d of [ipad, phone]) {
        expect(await d.get('events', 'F'), d.name).toMatchObject({ title: 'Choir', start_time: '2026-12-06T10:00:00' })
        expect(await d.get('events', 'G'), d.name).toMatchObject({ recurrence_parent_id: 'F', original_start: '2026-12-13T10:00:00' })
        expect(await d.changeLog(), d.name).toEqual([])
      }
      expect(cloudRows(ck)['events:F'].start_time).toBe('2026-12-06T10:00:00')
    })

    it(`${mode} resumed from the marker of an older build, which walked the events masters by id, then the exceptions: some rows go again, none is left out`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, start, other } = await setup(ck, mode, { batchSize: 1 })
      await splitS(ipad, 'Z')
      await start()
      // Stopped with the masters and O sent, P not: an older build's marker says '1O' there.
      ck.onBefore((c) => {
        if (c.method === 'modifyAtomic' && c.saves?.includes('events:P')) throw new Error('killed')
      })
      await expect(ipad.engine.run()).rejects.toThrow('killed')
      ck.onBefore(null)
      const marker = JSON.parse((await ipad.kv('sync.upload'))!) as Row
      expect(marker).toMatchObject({ table: 'events', afterId: '2O' })
      await ipad.db.run(`UPDATE kv SET value = ? WHERE key = 'sync.upload'`, [JSON.stringify({ ...marker, afterId: '1O' })])
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      await other()
      await expectSplitEverywhere(ck, [ipad, phone], 'Z')
    })

    it(`${mode} of a chain of splits that nothing holds back, one record per batch: each new series goes ahead of the one it continues, all in the upload`, async () => {
      for (const [n1, n2] of [['A', 'B'], ['B', 'A'], ['Y', 'Z'], ['Z', 'Y']]) {
        const ck = new FakeCloudKit()
        const { ipad, phone, start, other } = await setup(ck, mode, { batchSize: 1 })
        await splitS(ipad, n1, { recurrence_rule: 'RRULE:FREQ=WEEKLY;UNTIL=20270105T235959Z' })
        await ipad.insert('events', { id: n2, household_id: 'h1', title: 'Soccer (spring)', start_time: '2027-01-06T17:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY;COUNT=5' })
        await start()
        const from = ck.calls.length
        expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
        const sent = sentNames(ck, 'owner', from).flat()
        expect(sent.filter((x) => ['events:S', `events:${n1}`, `events:${n2}`].includes(x))).toEqual([`events:${n2}`, `events:${n1}`, 'events:S'])
        expect(await ipad.changeLog()).toEqual([])
        expect(await seriesWaits(ipad)).toBeNull()
        await other()
        expect((await phone.all('events')).map((e) => e.id).sort()).toEqual([n1, n2, 'O', 'P', 'S'].sort())
      }
    })
  }

  // The second new master is held back: the first, which ends before it, waits too, and with it the old series.
  it('Replace of a chain of two splits whose second new master is refused: the whole chain waits', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, start, other } = await setup(ck, 'Replace')
    await splitS(ipad, 'A', { recurrence_rule: 'RRULE:FREQ=WEEKLY;UNTIL=20270105T235959Z' })
    await ipad.insert('events', { id: 'Z', household_id: 'h1', title: 'Soccer (spring)', start_time: '2027-01-06T17:00:00', recurrence_rule: WEEKLY })
    refuse(ck, 'events:Z')
    await start()
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    await other()
    await expectSplitWaits(ck, 'Replace', phone, 'A', 'after the Replace')
    expect(await seriesWaits(ipad)).toEqual({ 'events:A': ['events:Z'], 'events:S': ['events:A', 'events:Z'] })
    ck.clearInjections()
    ipad.remake({ build: '2' })
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) expect((await d.all('events')).map((e) => e.id), d.name).toEqual(['A', 'O', 'P', 'S', 'Z'])
    expect(await ipad.changeLog()).toEqual([])
  })

  // The Replace has the old series as the zone has it, so it knows that its end is new whatever the two series' times
  // are now. The push does not (8.1 step 3, the residual of #342).
  for (const when of ['while sync is off', 'while sync is on, its wait remembered, then sync turned off'] as const) {
    it(`Replace after the split's new series was moved a day earlier ${when}: the old series still waits for it`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone } = await makePair(ck, { seed: seedSeries })
      ipad.tick(60_000)
      if (when === 'while sync is off') await turnOffSync(ipad.db)
      await splitS(ipad, 'Z', { description: HUGE })
      if (when !== 'while sync is off') {
        await ipad.sync()
        expect(await seriesWaits(ipad)).toEqual({ 'events:S': ['events:Z'] })
      }
      await updateEvent(createRepos(ipad.db), { id: 'Z~20261216T170000', editMode: 'all', fields: { start_time: '2026-12-15T17:00:00', end_time: '2026-12-15T18:00:00' } })
      if (when !== 'while sync is off') await turnOffSync(ipad.db)
      expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      ipad.tick(60_000)
      await ipad.sync()
      await phone.sync()
      await expectSplitWaits(ck, 'Replace', phone, 'Z', 'after the Replace and a push')
      await ipad.update('events', 'Z', { description: 'Bring water' })
      await syncUntilQuiet([ipad, phone])
      await expectSplitEverywhere(ck, [ipad, phone], 'Z', { start_time: '2026-12-15T17:00:00' })
    })
  }

  it('Replace with an unrelated new series held back: only a series whose end is new to iCloud waits; one that ended there already goes with its edit, and so do a dinner, its event and a series that does not end', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      seed: async (d) => {
        await seedSeries(d)
        await d.insert('events', { id: 'past', household_id: 'h1', title: 'Swimming', start_time: '2026-09-01T17:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY;COUNT=4' })
        await d.insert('events', { id: 'open', household_id: 'h1', title: 'Piano', start_time: '2026-09-02T17:00:00', recurrence_rule: WEEKLY })
        await d.insert('meals', { id: 'ml1', household_id: 'h1', date: '2026-12-01', meal_type: 'dinner', title: 'Tacos' })
        await d.insert('events', { id: 'ev-ml1', household_id: 'h1', title: 'Tacos', start_time: '2026-12-01T18:00:00', meal_id: 'ml1' })
      },
    })
    await turnOffSync(ipad.db)
    ipad.tick(60_000)
    await ipad.insert('events', { id: 'X', household_id: 'h1', title: 'Camp', description: HUGE, start_time: '2027-07-01T09:00:00', recurrence_rule: 'RRULE:FREQ=DAILY;COUNT=5' })
    await ipad.update('events', 'S', { recurrence_rule: ENDED })
    for (const id of ['past', 'open', 'ev-ml1']) await ipad.update('events', id, { title: `${id} (edited)` })
    await ipad.update('meals', 'ml1', { title: 'Tacos (edited)' })
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    const cloud = cloudRows(ck)
    for (const id of ['past', 'open', 'ev-ml1']) expect(cloud[`events:${id}`].title).toBe(`${id} (edited)`)
    expect(cloud['meals:ml1'].title).toBe('Tacos (edited)')
    expect(cloud['events:S'].recurrence_rule).toBe(WEEKLY)
    expect(await seriesWaits(ipad)).toEqual({ 'events:S': ['events:X'] })
    expect([...new Set((await ipad.changeLog()).map((e) => e.row_id))].sort()).toEqual(['S', 'X'])
    await ipad.update('events', 'X', { description: null })
    await syncUntilQuiet([ipad, phone])
    expect((await phone.get('events', 'S'))?.recurrence_rule).toBe(ENDED)
    expect(await ipad.changeLog()).toEqual([])
  })

  it('first upload with an unrelated new series held back: the series that end before it starts wait with what belongs to them (the cost of the rule); the others go', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, start, other } = await setup(ck, 'first upload')
    await ipad.insert('events', { id: 'past', household_id: 'h1', title: 'Swimming', start_time: '2026-09-01T17:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY;COUNT=4' })
    await ipad.insert('events', { id: 'later', household_id: 'h1', title: 'Garden', start_time: '2026-09-02T17:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY;UNTIL=20271231T235959Z' })
    await ipad.insert('events', { id: 'X', household_id: 'h1', title: 'Camp', description: HUGE, start_time: '2027-07-01T09:00:00', recurrence_rule: 'RRULE:FREQ=DAILY;COUNT=5' })
    await start()
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    await other()
    expect((await phone.all('events')).map((e) => e.id)).toEqual(['O', 'P', 'S', 'later'])
    expect(await seriesWaits(ipad)).toEqual({ 'events:past': ['events:X'] })
    await ipad.update('events', 'X', { description: null })
    await syncUntilQuiet([ipad, phone])
    expect((await phone.all('events')).map((e) => e.id)).toEqual(['O', 'P', 'S', 'X', 'later', 'past'])
    expect(await ipad.changeLog()).toEqual([])
  })

  // Residual, accepted (8.1 step 3): an old series that is not in iCloud is compared by its end as it is now.
  it('residual: a first upload after the new series was moved a day earlier: the old series goes with its end, and every device converges once the new one goes', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, start, other } = await setup(ck, 'first upload')
    await splitS(ipad, 'Z', { description: HUGE })
    await updateEvent(createRepos(ipad.db), { id: 'Z~20261216T170000', editMode: 'all', fields: { start_time: '2026-12-15T17:00:00', end_time: '2026-12-15T18:00:00' } })
    await start()
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    await other()
    expect((await phone.get('events', 'S'))?.recurrence_rule).toBe(ENDED)
    expect(await phone.get('events', 'Z')).toBeNull()
    await ipad.update('events', 'Z', { description: 'Bring water' })
    await syncUntilQuiet([ipad, phone])
    await expectSplitEverywhere(ck, [ipad, phone], 'Z', { start_time: '2026-12-15T17:00:00' })
  })
})
