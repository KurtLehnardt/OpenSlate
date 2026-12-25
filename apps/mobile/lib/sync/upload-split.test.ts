/**
 * A series split ("this and following") that the first upload or a Replace sends
 * while its new master is held back or waits (docs/specs/household-sync.md 8.1
 * step 6 and 11.2 step 3, #346). In a Replace the old series, which the split
 * ended, waits for the new one, as in the ordinary push (8.1 step 3, #317, #342),
 * so no other device loses the occurrences after the cut. In a first upload no
 * other device has the household yet: the old series goes, and a device that
 * joins gets everything but the new series.
 */
import { describe, expect, it } from 'vitest'
import { createRepos } from '../db/repos'
import { deleteEvent, updateEvent } from '../event-series'
import { expandEventRows } from '../recurrence'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, seedHousehold, sentNames, setupHousehold, syncUntilQuiet, type DeviceOptions, type SimDevice } from './testing/device'
import { readStatus, turnOffSync } from './state'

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

/**
 * While the new series cannot go. Replace: neither the cloud nor the phone has S's end; S is as it was. First upload:
 * S is there with its end and its edited occurrence; only the new series is missing, with the occurrence that moved to it.
 */
async function expectOnlyNewMissing(ck: FakeCloudKit, mode: Mode, phone: SimDevice, n: string, when: string) {
  const cloud = cloudRows(ck)
  const rule = mode === 'Replace' ? WEEKLY : ENDED
  expect(cloud['events:S']?.recurrence_rule, `${when}: S in the cloud`).toBe(rule)
  expect(`events:${n}` in cloud, `${when}: the new series in the cloud`).toBe(false)
  expect((await phone.get('events', 'S'))?.recurrence_rule, `${when}: S on the phone`).toBe(rule)
  expect(await phone.get('events', n), `${when}: the new series on the phone`).toBeNull()
  expect((await phone.get('events', 'O'))?.recurrence_parent_id, `${when}: O on the phone`).toBe('S')
  expect((await phone.get('events', 'P'))?.recurrence_parent_id, `${when}: P on the phone`).toBe(mode === 'Replace' ? 'S' : undefined)
  expect(await phone.quarantine(), when).toEqual([])
}

/** What the ordinary push does while the new series cannot go: it sends nothing, so it takes back nothing the upload sent. */
async function expectPushesSendNothing(ck: FakeCloudKit, ipad: SimDevice, times = 2) {
  const from = ck.calls.length
  for (let i = 0; i < times; i++) {
    ipad.tick(60_000)
    expect((await ipad.sync()).kind).toBe('ok')
  }
  expect(sentNames(ck, 'owner', from)).toEqual([])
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
    const outcome = mode === 'Replace' ? 'the old series waits for it, the rest of the upload goes' : 'all the rest of the household goes, the old series with its end'
    for (const how of ['too large', 'refused for good', 'waiting for a new member CloudKit refuses'] as const) {
      for (const batches of ['one batch', 'one record per batch', 'halved to 2'] as const) {
        // The new master's id before and after the old one's: an upload by id would send either first.
        for (const n of ['A', 'Z']) {
          it(`${mode}, the new master (${n}) ${how}, ${batches}: ${outcome}, and all of it goes once the new master does`, async () => {
            const ck = new FakeCloudKit()
            const { ipad, phone, start, other } = await setup(ck, mode, batches === 'one record per batch' ? { batchSize: 1 } : {})
            const member = how === 'waiting for a new member CloudKit refuses'
            if (member) await ipad.insert('members', { id: 'm3', household_id: 'h1', name: 'Gran', role: 'child', color: '#123456' })
            await splitS(ipad, n, { ...(how === 'too large' ? { description: HUGE } : {}), ...(member ? { member_id: 'm3' } : {}) })
            await ipad.insert('events', { id: 'other', household_id: 'h1', title: 'Dentist', start_time: '2026-12-03T09:00:00' })
            if (how !== 'too large') refuse(ck, member ? 'members:m3' : `events:${n}`)
            await start()
            if (batches === 'halved to 2') ck.itemLimit = 2
            // Replace: after every request, the cloud has S's end only with the new series there, so no device that pulls then loses the rest.
            const alone: string[] = []
            ck.onAfter(() => {
              const cloud = cloudRows(ck)
              if (mode === 'Replace' && cloud['events:S']?.recurrence_rule === ENDED && !(`events:${n}` in cloud)) alone.push('the old series ended in the cloud without the new one')
            })
            expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
            expect(ck.meta(zone)?.ready).toBe(1)
            expect(cloudRows(ck)['events:other']).toMatchObject({ title: 'Dentist' })
            expect(await heldBack(ipad)).toEqual([member ? 'members:m3' : `events:${n}`])
            expect(await seriesWaits(ipad)).toEqual(mode === 'Replace' ? { 'events:S': [`events:${n}`] } : null)
            // What waits for the push: the new series with the occurrence moved to it, and in a Replace the old series.
            const left = [...(member ? ['m3'] : []), n, 'P', mode === 'Replace' ? 'S' : 'emP']
            expect([...new Set((await ipad.changeLog()).map((e) => e.row_id))].sort()).toEqual(left.sort())
            await other()
            await expectOnlyNewMissing(ck, mode, phone, n, 'after the upload')
            await expectPushesSendNothing(ck, ipad)
            await other()
            await expectOnlyNewMissing(ck, mode, phone, n, 'after two pushes')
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

    it(`${mode} that stops right after CloudKit refused the new master, and runs again in a new process: the same`, async () => {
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
      expect(await seriesWaits(ipad)).toEqual(mode === 'Replace' ? { 'events:S': ['events:Z'] } : null)
      await other()
      await expectOnlyNewMissing(ck, mode, phone, 'Z', 'after the resumed upload')
      ck.clearInjections()
      ipad.remake({ build: '2' })
      await syncUntilQuiet([ipad, phone])
      await expectSplitEverywhere(ck, [ipad, phone], 'Z')
    })

    it(`${mode} that stops the same way, the new master (too large) shortened before it runs again: the push sends it, in a Replace with the old series`, async () => {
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
      await expectOnlyNewMissing(ck, mode, phone, 'Z', 'after the resumed upload')
      await syncUntilQuiet([ipad, phone])
      await expectSplitEverywhere(ck, [ipad, phone], 'Z')
    })

    it(`${mode} with the new master held back, then the whole new series moved a day earlier before the first push: ${mode === 'Replace' ? 'the old series still waits' : 'nothing is taken back'}`, async () => {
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
      await expectOnlyNewMissing(ck, mode, phone, 'Z', 'after the push')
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

    it(`${mode} with the old series given its end while it runs, after it went, and nothing held back: the upload does not send it a second time, the push sends that edit`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, start, other } = await setup(ck, mode, { batchSize: 1 })
      await start()
      let ended = false
      ck.onAfter(async (c) => {
        if (ended || c.method !== 'modifyAtomic' || !c.saves?.includes('events:S')) return
        ended = true
        await ipad.update('events', 'S', { recurrence_rule: ENDED })
      })
      const from = ck.calls.length
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      ck.onAfter(null)
      expect(ended).toBe(true)
      expect(sentNames(ck, 'owner', from).filter((b) => b.includes('events:S'))).toHaveLength(1)
      expect(cloudRows(ck)['events:S'].recurrence_rule).toBe(WEEKLY)
      await other()
      await syncUntilQuiet([ipad, phone])
      expect((await phone.get('events', 'S'))?.recurrence_rule).toBe(ENDED)
      expect(await ipad.changeLog()).toEqual([])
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

    it(`${mode} of a chain of splits that nothing holds back, one record per batch or all in one: each new series goes ahead of the one it continues, all in the upload`, async () => {
      for (const [n1, n2, batchSize] of [['A', 'B', 1], ['B', 'A', 1], ['Y', 'Z', 1], ['Z', 'Y', 1], ['A', 'B', 200], ['Z', 'Y', 200]] as const) {
        const ck = new FakeCloudKit()
        const { ipad, phone, start, other } = await setup(ck, mode, { batchSize })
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
  for (const batchSize of [200, 1]) it(`Replace of a chain of two splits whose second new master is refused, ${batchSize} records per batch: the whole chain waits, each wait remembered`, async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, start, other } = await setup(ck, 'Replace', { batchSize })
    await splitS(ipad, 'A', { recurrence_rule: 'RRULE:FREQ=WEEKLY;UNTIL=20270105T235959Z' })
    await ipad.insert('events', { id: 'Z', household_id: 'h1', title: 'Soccer (spring)', start_time: '2027-01-06T17:00:00', recurrence_rule: WEEKLY })
    refuse(ck, 'events:Z')
    await start()
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    await other()
    await expectOnlyNewMissing(ck, 'Replace', phone, 'A', 'after the Replace')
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
      await expectOnlyNewMissing(ck, 'Replace', phone, 'Z', 'after the Replace and a push')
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

  // Review of #402, B1: nobody is protected by a wait before anyone else has the household, and one new series that
  // can never go would keep every series that ends before it starts out of iCloud.
  for (const how of ['a first upload', 'a first upload turned off before any event went, then turned on again (which runs as a Replace)'] as const) {
    for (const why of ['too large', 'its record name not valid'] as const) {
      it(`${how} of 100 series that end, each with an edited occurrence and a member on it, and a later series that cannot go (${why}): a phone that joins gets everything but that one, and the pushes take nothing back`, async () => {
        const ck = new FakeCloudKit()
        const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
        const phone = await makeDevice(ck, { name: 'phone', user: 'parent2', scope: 'shared', start: '2026-12-01T10:00:00.500Z' })
        await seedHousehold(ipad)
        for (let i = 100; i < 200; i++) {
          await ipad.insert('events', { id: `s${i}`, household_id: 'h1', title: `Series ${i}`, start_time: '2026-09-01T17:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY;COUNT=4' })
          await ipad.insert('events', { id: `s${i}-o`, household_id: 'h1', title: 'Moved', start_time: '2026-09-08T18:00:00', recurrence_parent_id: `s${i}`, original_start: '2026-09-08T17:00:00' })
          await ipad.insert('event_members', { id: `s${i}-m`, event_id: `s${i}-o`, member_id: 'm2' })
        }
        const x = why === 'too large' ? 'X' : 'Zelt\u00e4ger'
        await ipad.insert('events', { id: x, household_id: 'h1', title: 'Camp', description: why === 'too large' ? HUGE : null, start_time: '2027-07-01T09:00:00', recurrence_rule: 'RRULE:FREQ=DAILY;COUNT=5' })
        expect(await ipad.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'first' })
        if (how !== 'a first upload') {
          ck.onAfter((c) => {
            if (c.method === 'saveMeta') throw new Error('killed')
          })
          await expect(ipad.engine.run()).rejects.toThrow('killed')
          ck.onAfter(null)
          await turnOffSync(ipad.db)
          expect(await ipad.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'replace' })
        }
        expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
        await expectPushesSendNothing(ck, ipad, 5)
        const status = await readStatus(ipad.db)
        expect([status.heldBack, status.savesWaiting ?? 0, status.deletionsWaiting ?? 0]).toEqual([1, 0, 0])
        expect(await seriesWaits(ipad)).toBeNull()
        ck.share(zone, 'parent2')
        expect(await phone.engine.join(zone)).toEqual({ kind: 'joined', quarantined: 0 })
        const everything = (await ipad.all('events')).map((e) => e.id)
        expect(everything).toHaveLength(201)
        expect((await phone.all('events')).map((e) => e.id)).toEqual(everything.filter((id) => id !== x))
        expect(await phone.all('event_members')).toHaveLength(100)
        // An edit of one of them while the later series is stuck waits, as in any push (8.1 step 3); iCloud keeps the series.
        await ipad.update('events', 's100', { title: 'Renamed' })
        await expectPushesSendNothing(ck, ipad)
        expect(cloudRows(ck)['events:s100']).toMatchObject({ title: 'Series 100', recurrence_rule: 'RRULE:FREQ=WEEKLY;COUNT=4' })
        // The later series deleted: the edit goes.
        await ipad.remove('events', x)
        await syncUntilQuiet([ipad, phone])
        expect((await phone.get('events', 's100'))?.title).toBe('Renamed')
        expect(await ipad.changeLog()).toEqual([])
      })
    }
  }

  // Review of #402 round 2, N1: a series in the partial zone that got a new end meanwhile is no reason to keep back the
  // series that start before that end.
  for (const what of ['split', 'ended'] as const) {
    it(`a first upload turned off after an open-ended series went and before 100 series that end did, that series then ${what}, and turned on again with a later series stuck: a phone that joins gets everything but that one`, async () => {
      const ck = new FakeCloudKit()
      const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
      const phone = await makeDevice(ck, { name: 'phone', user: 'parent2', scope: 'shared', start: '2026-12-01T10:00:00.500Z' })
      await seedHousehold(ipad)
      await ipad.insert('events', { id: 'piano', household_id: 'h1', title: 'Piano', start_time: '2025-09-02T17:00:00', recurrence_rule: WEEKLY })
      // Single events that fill the batches ahead of the series that end.
      for (let i = 100; i < 493; i++) await ipad.insert('events', { id: `d${i}`, household_id: 'h1', title: 'Single', start_time: '2026-09-01T17:00:00' })
      for (let i = 100; i < 200; i++) {
        await ipad.insert('events', { id: `s${i}`, household_id: 'h1', title: `Series ${i}`, start_time: '2026-09-01T17:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY;COUNT=4' })
        await ipad.insert('events', { id: `s${i}-o`, household_id: 'h1', title: 'Moved', start_time: '2026-09-08T18:00:00', recurrence_parent_id: `s${i}`, original_start: '2026-09-08T17:00:00' })
        await ipad.insert('event_members', { id: `s${i}-m`, event_id: `s${i}-o`, member_id: 'm2' })
      }
      await ipad.insert('events', { id: 'X', household_id: 'h1', title: 'Camp', description: HUGE, start_time: '2027-07-01T09:00:00', recurrence_rule: 'RRULE:FREQ=DAILY;COUNT=5' })
      expect(await ipad.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'first' })
      ck.onAfter((c) => {
        if (c.method === 'modifyAtomic' && c.saves?.includes('events:piano')) throw new Error('killed')
      })
      await expect(ipad.engine.run()).rejects.toThrow('killed')
      ck.onAfter(null)
      expect(ck.rowNames(zone).filter((x) => /^events:s\d+$/.test(x))).toEqual([])
      await turnOffSync(ipad.db)
      ipad.tick(60_000)
      const repos = createRepos(ipad.db)
      if (what === 'split') await updateEvent(repos, { id: 'piano~20261208T170000', editMode: 'thisAndFollowing', fields: { start_time: '2026-12-08T18:00:00' } })
      else await deleteEvent(repos, { id: 'piano~20261208T170000', editMode: 'thisAndFollowing' })
      expect(await ipad.engine.turnOn()).toEqual({ kind: 'uploading', mode: 'replace' })
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      await expectPushesSendNothing(ck, ipad, 3)
      // Only the piano's end waits: it is in the zone, and its end is new there.
      expect(await seriesWaits(ipad)).toEqual({ 'events:piano': ['events:X'] })
      ck.share(zone, 'parent2')
      expect(await phone.engine.join(zone)).toEqual({ kind: 'joined', quarantined: 0 })
      const everything = (await ipad.all('events')).map((e) => e.id)
      expect(everything).toHaveLength(what === 'split' ? 596 : 595)
      expect((await phone.all('events')).map((e) => e.id)).toEqual(everything.filter((id) => id !== 'X'))
      expect(await phone.all('event_members')).toHaveLength(100)
    })
  }

  // Residual, accepted (8.1 step 6): a split's new series starts after the old one, so one moved to start no later is not taken for it.
  it('residual: a Replace after the new series was moved to start before the old one does: the old series goes with its end, and every device converges once the new one goes', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, start, other } = await setup(ck, 'Replace')
    await splitS(ipad, 'Z', { description: HUGE })
    await ipad.update('events', 'Z', { start_time: '2026-12-01T17:00:00', end_time: '2026-12-01T18:00:00' })
    await start()
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    await other()
    expect((await phone.get('events', 'S'))?.recurrence_rule).toBe(ENDED)
    expect(await phone.get('events', 'Z')).toBeNull()
    await ipad.update('events', 'Z', { description: 'Bring water' })
    await syncUntilQuiet([ipad, phone])
    await expectSplitEverywhere(ck, [ipad, phone], 'Z', { start_time: '2026-12-01T17:00:00' })
  })
})

// Review of #402, N2: an edited occurrence is for a slot of its series as it is here. Sent for a slot the series in iCloud
// does not have, while the series itself is left to the push, it makes other devices show its day twice.
describe('a Replace that leaves a series to the push leaves the edited occurrences it moved with it (#346)', () => {
  /** What the phone shows on 9 December: the times and titles. */
  const on9December = async (d: SimDevice) =>
    expandEventRows(await createRepos(d.db).events.listRange('h1', '2026-12-09T00:00:00', '2026-12-10T00:00:00'), '2026-12-09T00:00:00', '2026-12-10T00:00:00').map((e) => `${e.start_time.slice(11, 16)} ${e.title}`)

  for (const why of ['it waits for the new series of a split', 'it is too large itself'] as const) {
    for (const how of ['one batch', 'one record per batch', 'stopped before the occurrence and run again'] as const) {
      it(`the whole series moved an hour earlier while off, and ${why}, ${how}: the phone shows 9 December once, as it was, and then once as it is`, async () => {
        const ck = new FakeCloudKit()
        const { ipad, phone, start, other } = await setup(ck, 'Replace', how === 'one batch' ? {} : { batchSize: 1 }, (d) =>
          // Its turn comes after S's and before the edited occurrences'.
          d.insert('events', { id: 'E', household_id: 'h1', title: 'Chess', start_time: '2026-11-04T10:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY;COUNT=2' })
        )
        const repos = createRepos(ipad.db)
        await updateEvent(repos, { id: 'S~20261202T170000', editMode: 'all', fields: { start_time: '2026-12-02T16:00:00', end_time: '2026-12-02T17:00:00' } })
        expect((await ipad.get('events', 'O'))?.original_start).toBe('2026-12-09T16:00:00')
        const moved = await on9December(ipad)
        expect(moved).toHaveLength(1)
        const split = why === 'it waits for the new series of a split'
        const stuck = split ? (await updateEvent(repos, { id: 'S~20261216T160000', editMode: 'thisAndFollowing', fields: { title: 'Soccer (new coach)', description: HUGE } })).id.split('~')[0] : 'S'
        if (!split) await ipad.update('events', 'S', { description: HUGE })
        await start()
        if (how === 'stopped before the occurrence and run again') {
          ck.onBefore((c) => {
            if (c.method === 'modifyAtomic' && c.saves?.includes('events:E')) throw new Error('killed')
          })
          await expect(ipad.engine.run()).rejects.toThrow('killed')
          ck.onBefore(null)
          expect((await ipad.changeLog()).filter((e) => e.row_id === 'S').length, "S's turn has come").toBeGreaterThan(1)
          ipad.remake()
        }
        expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
        expect(await heldBack(ipad)).toEqual([`events:${stuck}`])
        await other()
        expect(await on9December(phone)).toEqual(['18:00 Far field'])
        await expectPushesSendNothing(ck, ipad)
        await other()
        expect(await on9December(phone)).toEqual(['18:00 Far field'])
        await ipad.update('events', stuck, { description: 'Bring water' })
        await syncUntilQuiet([ipad, phone])
        expect(await on9December(phone)).toEqual(moved)
        expect((await phone.get('events', 'O'))?.original_start).toBe('2026-12-09T16:00:00')
        expect(await ipad.changeLog()).toEqual([])
      })
    }
  }
})

// Review of #402 round 2, B1: an edited occurrence whose slot is not new goes, though its series waits. Left to the push it
// kept back every events deletion, and with them every dinner, before #405.
describe('what still syncs after a Replace that keeps a split\'s old series back (#346)', () => {
  const shown = async (d: SimDevice, title: RegExp) =>
    expandEventRows(await createRepos(d.db).events.listRange('h1', '2026-12-01T00:00:00', '2027-01-01T00:00:00'), '2026-12-01T00:00:00', '2027-01-01T00:00:00')
      .filter((e) => title.test(e.title))
      .map((e) => `${e.start_time.slice(5, 13)} ${e.title}`)
  /** A weekly Chess series with an edited occurrence on 10 December. */
  const seedChess = async (d: SimDevice) => {
    await d.insert('events', { id: 'C', household_id: 'h1', title: 'Chess', start_time: '2026-12-03T10:00:00', recurrence_rule: WEEKLY })
    await d.insert('events', { id: 'CO', household_id: 'h1', title: 'Chess late', start_time: '2026-12-10T11:00:00', recurrence_parent_id: 'C', original_start: '2026-12-10T10:00:00' })
  }

  it('an unrelated event deleted and six dinners planned afterwards, while the new series is stuck: the event is gone from the phone, which has all six dinners', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      seed: async (d) => {
        await seedChess(d)
        await d.insert('events', { id: 'dentist', household_id: 'h1', title: 'Dentist', start_time: '2026-12-04T10:00:00' })
      },
    })
    await turnOffSync(ipad.db)
    ipad.tick(60_000)
    const repos = createRepos(ipad.db)
    const n = (await updateEvent(repos, { id: 'C~20261224T100000', editMode: 'thisAndFollowing', fields: { title: 'Chess club', description: HUGE } })).id.split('~')[0]
    // The edited occurrence renamed too: its save goes, as its slot did not change.
    await ipad.update('events', 'CO', { title: 'Chess very late' })
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect((await ipad.changeLog()).map((e) => e.row_id).sort()).toEqual(['C', n].sort())
    await ipad.remove('events', 'dentist')
    for (let i = 1; i <= 6; i++) {
      await ipad.insert('meals', { id: `ml${i}`, household_id: 'h1', date: `2026-12-0${i}`, meal_type: 'dinner', title: 'Pizza' })
      await ipad.insert('events', { id: `ev${i}`, household_id: 'h1', title: 'Pizza', start_time: `2026-12-0${i}T18:00:00`, meal_id: `ml${i}` })
    }
    ipad.tick(60_000)
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('events', 'dentist')).toBeNull()
    expect(await phone.all('meals')).toHaveLength(6)
    expect(await shown(phone, /Pizza/)).toHaveLength(6)
    expect(await shown(phone, /Chess/)).toEqual(['12-03T10 Chess', '12-10T11 Chess very late', '12-17T10 Chess', '12-24T10 Chess', '12-31T10 Chess'])
    const status = await readStatus(ipad.db)
    expect([status.heldBack, status.savesWaiting, status.deletionsWaiting]).toEqual([1, 1, 0])
    await ipad.update('events', n, { description: null })
    await syncUntilQuiet([ipad, phone])
    expect(await shown(phone, /Chess/)).toEqual(['12-03T10 Chess', '12-10T11 Chess very late', '12-17T10 Chess', '12-24T10 Chess club', '12-31T10 Chess club'])
    expect(await ipad.changeLog()).toEqual([])
  })

  it("a series deleted by its own split, while another series with an edited occurrence waits for an unrelated stuck one: the Replace deletes it, so the phone shows its days once", async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      seed: async (d) => {
        await seedChess(d)
        await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', recurrence_rule: WEEKLY })
        await d.insert('events', { id: 'O', household_id: 'h1', title: 'Soccer first', start_time: '2026-12-02T18:00:00', recurrence_parent_id: 'S', original_start: '2026-12-02T17:00:00' })
      },
    })
    await turnOffSync(ipad.db)
    ipad.tick(60_000)
    const repos = createRepos(ipad.db)
    // "This and following" on the first occurrence: nothing of S comes before it, so S is deleted.
    await updateEvent(repos, { id: 'O', editMode: 'thisAndFollowing', fields: { title: 'Soccer (new coach)' } })
    expect(await ipad.get('events', 'S')).toBeNull()
    await deleteEvent(repos, { id: 'C~20261224T100000', editMode: 'thisAndFollowing' })
    await ipad.insert('events', { id: 'X', household_id: 'h1', title: 'Camp', description: HUGE, start_time: '2027-07-01T09:00:00', recurrence_rule: 'RRULE:FREQ=DAILY;COUNT=5' })
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect((await ipad.changeLog()).map((e) => `${e.op}:${e.row_id}`).sort()).toEqual(['U:C', 'U:X'])
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('events', 'S')).toBeNull()
    const soccer = await shown(ipad, /Soccer/)
    expect(soccer).toHaveLength(5)
    expect(await shown(phone, /Soccer/)).toEqual(soccer)
    await ipad.remove('events', 'X')
    await syncUntilQuiet([ipad, phone])
    expect(await shown(phone, /./)).toEqual(await shown(ipad, /./))
    expect(await ipad.changeLog()).toEqual([])
  })
})

// Which series a Replace keeps back while a new series X is held back: one whose end is new to iCloud (review of #402, N1).
describe('whether the end of a series is new to iCloud, in a Replace (#346)', () => {
  const S = { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', recurrence_rule: WEEKLY }
  /** No occurrence count over 5000 is expanded: the end cannot be read. */
  const UNREADABLE = 'RRULE:FREQ=DAILY;COUNT=6000'
  const LATER = '2027-07-01T09:00:00'

  /** A Replace of S in iCloud as `there` (null: a record that cannot be read), here as `here`, with X held back; returns what it sent and the waits. */
  async function replaceWith(there: Row | null, here: Row, x = LATER, more: (d: SimDevice) => Promise<void> = async () => undefined) {
    const ck = new FakeCloudKit()
    const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
    await seedHousehold(ipad)
    await ipad.insert('events', { ...S, ...there })
    await setupHousehold(ck, ipad)
    if (there === null) {
      const rec = ck.record(zone, 'events:S')!
      ck.put(zone, 'events:S', 'Row', { ...rec.fields, data: 'not json' })
    }
    await turnOffSync(ipad.db)
    ipad.tick(60_000)
    await ipad.update('events', 'S', here)
    await more(ipad)
    await ipad.insert('events', { id: 'X', household_id: 'h1', title: 'Camp', description: HUGE, start_time: x, recurrence_rule: WEEKLY })
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    const from = ck.calls.length
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    return { sent: sentNames(ck, 'owner', from).flat().filter((n) => n.startsWith('events:')), waits: await seriesWaits(ipad) }
  }

  const count = (n: number) => `RRULE:FREQ=WEEKLY;COUNT=${n}`
  const cases: { name: string; there: Row | null; here: Row; x?: string; waits: boolean }[] = [
    { name: 'it does not end there', there: {}, here: { recurrence_rule: ENDED }, waits: true },
    { name: 'it ends one occurrence later there', there: { recurrence_rule: count(3) }, here: { recurrence_rule: count(2) }, waits: true },
    { name: 'it ends one occurrence earlier there', there: { recurrence_rule: count(3) }, here: { recurrence_rule: count(4) }, waits: false },
    { name: 'it ends at the same time there, by another rule', there: { recurrence_rule: count(3) }, here: { recurrence_rule: 'RRULE:FREQ=WEEKLY;UNTIL=20261216T170000Z' }, waits: false },
    { name: 'the same rule, moved a week earlier here', there: { recurrence_rule: count(3) }, here: { recurrence_rule: count(3), start_time: '2026-11-25T17:00:00' }, waits: true },
    { name: 'its record there cannot be read', there: null, here: { recurrence_rule: ENDED }, waits: true },
    { name: 'its end here cannot be read', there: { recurrence_rule: count(3) }, here: { recurrence_rule: UNREADABLE }, waits: true },
    { name: 'its end there cannot be read', there: { recurrence_rule: UNREADABLE }, here: { recurrence_rule: ENDED }, waits: true },
    { name: 'neither end can be read, but nothing changed in them', there: { recurrence_rule: UNREADABLE }, here: { recurrence_rule: UNREADABLE, title: 'Renamed' }, waits: false },
    { name: 'it is a single event there', there: { recurrence_rule: null }, here: { recurrence_rule: ENDED }, waits: false },
    { name: 'its end is new, but the held-back series starts when it does', there: {}, here: { recurrence_rule: ENDED }, x: S.start_time, waits: false },
    { name: 'its end is new, and the held-back series starts a minute after it does', there: {}, here: { recurrence_rule: ENDED }, x: '2026-12-02T17:01:00', waits: true },
  ]
  for (const c of cases) {
    it(`${c.name}: it ${c.waits ? 'waits' : 'goes'}`, async () => {
      const { sent, waits } = await replaceWith(c.there, c.here, c.x)
      expect(sent).toEqual(c.waits ? [] : ['events:S'])
      expect(waits).toEqual(c.waits ? { 'events:S': ['events:X'] } : null)
    })
  }

  it('its end is new, but the held-back series is in iCloud already (an edit made it too large): it goes', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, start, other } = await setup(ck, 'Replace', {}, (d) => d.insert('events', { id: 'X', household_id: 'h1', title: 'Camp', start_time: LATER, recurrence_rule: WEEKLY }))
    await ipad.update('events', 'X', { description: HUGE })
    await ipad.update('events', 'S', { recurrence_rule: ENDED })
    await start()
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(await heldBack(ipad)).toEqual(['events:X'])
    expect(await seriesWaits(ipad)).toBeNull()
    await other()
    expect((await phone.get('events', 'S'))?.recurrence_rule).toBe(ENDED)
    expect((await ipad.changeLog()).map((e) => e.row_id)).toEqual(['X'])
  })

  // A series that is not in iCloud is on no other device. It waits only as a link of a chain of splits: the new series of
  // a split of S, itself split again (its own new series is X).
  const links: { name: string; link: Row; there?: Row; s?: Row; x?: string; waits: boolean; sGoes?: boolean }[] = [
    { name: 'ends before X starts, after S, whose end is new', link: { recurrence_rule: count(3) }, waits: true },
    { name: 'its end cannot be read', link: { recurrence_rule: UNREADABLE }, waits: true },
    { name: 'its last occurrence is when X starts', link: { recurrence_rule: count(3) }, x: '2026-12-30T17:00:00', waits: false },
    { name: 'its last occurrence is a minute before X starts', link: { recurrence_rule: count(3) }, x: '2026-12-30T17:01:00', waits: true },
    { name: 'S did not change', link: { recurrence_rule: count(3) }, s: {}, waits: false, sGoes: true },
    { name: 'its end cannot be read, and S did not change', link: { recurrence_rule: UNREADABLE }, s: {}, waits: false, sGoes: true },
    { name: 'S ended in iCloud already, before it starts', link: { recurrence_rule: count(3) }, there: { recurrence_rule: ENDED }, s: { title: 'Renamed' }, waits: false, sGoes: true },
    { name: 'the new end of S is after it starts', link: { recurrence_rule: count(3) }, s: { recurrence_rule: 'RRULE:FREQ=WEEKLY;UNTIL=20261231T235959Z' }, waits: false },
    { name: 'the new last occurrence of S is when it starts', link: { recurrence_rule: count(3) }, s: { recurrence_rule: count(3) }, waits: false },
    { name: 'the new last occurrence of S is a minute before it starts', link: { recurrence_rule: count(3), start_time: '2026-12-16T17:01:00' }, s: { recurrence_rule: count(3) }, waits: true },
    { name: 'the new end of S cannot be read', link: { recurrence_rule: count(3) }, s: { recurrence_rule: UNREADABLE }, waits: true },
    { name: 'it starts when S does', link: { recurrence_rule: count(3), start_time: S.start_time }, waits: false },
  ]
  for (const c of links) {
    it(`a series not in iCloud, ${c.name}: it ${c.waits ? 'waits' : 'goes'}`, async () => {
      const s = c.s ?? { recurrence_rule: ENDED }
      const { sent, waits } = await replaceWith(c.there ?? {}, s, c.x, (d) => d.insert('events', { id: 'L', household_id: 'h1', title: 'Soccer (winter)', start_time: '2026-12-16T17:00:00', ...c.link }))
      expect(sent.includes('events:L')).toBe(!c.waits)
      expect(waits?.['events:L']).toEqual(c.waits ? ['events:X'] : undefined)
      // S waits for X itself, whatever becomes of the link.
      expect(sent.includes('events:S')).toBe(!!c.sGoes)
    })
  }

  // An edited occurrence of a series that waits, which is in iCloud as O of S on 9 December at 17:00.
  const slots: { name: string; change: (d: SimDevice) => Promise<void>; row?: string; waits: boolean }[] = [
    { name: 'renamed and moved to another time that day', change: (d) => d.update('events', 'O', { title: 'Near field', start_time: '2026-12-09T20:00:00' }), waits: false },
    { name: 'for another slot of its series', change: (d) => d.update('events', 'O', { original_start: '2026-12-09T16:00:00' }), waits: true },
    { name: 'moved to another series that waits too', change: (d) => d.update('events', 'O', { recurrence_parent_id: 'M' }), waits: true },
    { name: 'made since, so not in iCloud', change: (d) => d.insert('events', { id: 'Q', household_id: 'h1', title: 'Rain', start_time: '2026-12-02T19:00:00', recurrence_parent_id: 'S', original_start: '2026-12-02T17:00:00' }), row: 'Q', waits: true },
  ]
  for (const c of slots) {
    it(`an edited occurrence of a series that waits, ${c.name}: it ${c.waits ? 'waits with it' : 'goes'}`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, start } = await setup(ck, 'Replace', {}, (d) => d.insert('events', { ...S, id: 'M', title: 'Swimming' }))
      for (const id of ['S', 'M']) await ipad.update('events', id, { recurrence_rule: ENDED })
      await c.change(ipad)
      await ipad.insert('events', { id: 'X', household_id: 'h1', title: 'Camp', description: HUGE, start_time: LATER, recurrence_rule: WEEKLY })
      await start()
      const from = ck.calls.length
      expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
      const row = c.row ?? 'O'
      expect(sentNames(ck, 'owner', from).flat().includes(`events:${row}`)).toBe(!c.waits)
      expect((await ipad.changeLog()).map((e) => e.row_id).sort()).toEqual([...(c.waits ? [row] : []), 'M', 'S', 'X'].sort())
      await ipad.update('events', 'X', { description: null })
      await syncUntilQuiet([ipad, phone])
      expect(await phone.get('events', row)).toEqual(await ipad.get('events', row))
      expect(await ipad.changeLog()).toEqual([])
    })
  }

  it('the old series held back itself (too large) in the Replace: its wait is remembered, so it still waits once it is shortened, after the new series was moved a day earlier before the first push', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, start, other } = await setup(ck, 'Replace')
    await splitS(ipad, 'Z', { description: HUGE })
    await ipad.update('events', 'S', { description: HUGE })
    await start()
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect((await heldBack(ipad)).sort()).toEqual(['events:S', 'events:Z'])
    expect(await seriesWaits(ipad)).toEqual({ 'events:S': ['events:Z'] })
    await updateEvent(createRepos(ipad.db), { id: 'Z~20261216T170000', editMode: 'all', fields: { start_time: '2026-12-15T17:00:00', end_time: '2026-12-15T18:00:00' } })
    await ipad.update('events', 'S', { description: 'Bring water' })
    await expectPushesSendNothing(ck, ipad)
    await other()
    await expectOnlyNewMissing(ck, 'Replace', phone, 'Z', 'after two pushes')
    await ipad.update('events', 'Z', { description: 'Bring boots' })
    await syncUntilQuiet([ipad, phone])
    await expectSplitEverywhere(ck, [ipad, phone], 'Z', { start_time: '2026-12-15T17:00:00' })
  })
})
