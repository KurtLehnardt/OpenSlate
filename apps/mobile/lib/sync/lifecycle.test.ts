/**
 * The sync epoch (docs/specs/household-sync.md 8.10), backup, restore and
 * erase with sync on (12), photos staying out of the synced set until phase 5
 * (9), and the errors of 8.9 (zone gone, verification, quota).
 */
import { describe, expect, it, vi } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, putRow, savedNames, sentNames, type SimDevice } from './testing/device'
import { turnOffSync } from './state'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
const { BackupError, RESTORE_WHILE_SYNC_MESSAGE, eraseAll, exportJson, importBackup } = await import('../db/backup')

const syncState = async (d: SimDevice) => ({
  kv: await d.db.all(`SELECT key FROM kv WHERE key LIKE 'sync.%' ORDER BY key`),
  records: (await d.db.get<{ n: number }>('SELECT count(*) AS n FROM sync_records'))!.n,
  quarantine: (await d.db.get<{ n: number }>('SELECT count(*) AS n FROM sync_quarantine'))!.n,
})

describe('the sync epoch', () => {
  it('Erase all data during an in-flight pull: nothing is written after it and no call is made after it', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    await ipad.sync()
    let at = -1
    ck.onBefore(async (c) => {
      if (at < 0 && c.user === 'parent2' && c.method === 'fetchChanges') {
        await eraseAll(phone.db)
        at = ck.calls.length
      }
    })
    expect(await phone.sync()).toEqual({ kind: 'stopped' })
    ck.onBefore(null)
    expect(ck.calls.slice(at).filter((c) => c.user === 'parent2')).toEqual([])
    expect(await phone.all('list_items')).toEqual([])
    expect(await phone.all('households')).toEqual([])
    expect(await syncState(phone)).toEqual({ kv: [], records: 0, quarantine: 0 })
  })

  it('Turn off during an in-flight push: the batch is not acknowledged and no further batch is sent', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck, { phone: { engine: { batchSize: 1 } } })
    for (const id of ['li3', 'li4', 'li5']) await phone.insert('list_items', { id, list_id: 'l1', text: id })
    const from = ck.calls.length
    ck.onBefore(async (c) => {
      if (c.user === 'parent2' && c.method === 'modifyAtomic') await turnOffSync(phone.db)
    })
    expect(await phone.sync()).toEqual({ kind: 'stopped' })
    ck.onBefore(null)
    expect(sentNames(ck, 'parent2', from)).toEqual([['list_items:li3']])
    expect(await syncState(phone)).toEqual({ kv: [], records: 0, quarantine: 0 })
    // change_log keeps recording; the data stays.
    expect((await phone.changeLog()).map((e) => e.row_id)).toEqual(['li3', 'li4', 'li5'])
    expect((await phone.all('list_items')).length).toBe(4)
  })

  it('turning sync off from a cycle checks the epoch inside its own transaction: a newer session is never turned off (F11)', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    const epoch = (await phone.kv('sync.epoch'))!
    // A cycle of an older session (a join or a new turn-on committed meanwhile).
    expect(await turnOffSync(phone.db, { notice: 'zone_gone', epoch: 'an-older-session' })).toBe(false)
    expect(await phone.kv('sync.enabled')).toBe('1')
    expect(await phone.kv('sync.epoch')).toBe(epoch)
    expect(await turnOffSync(phone.db, { notice: 'zone_gone', epoch })).toBe(true)
    expect(await phone.kv('sync.enabled')).toBeNull()
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ notice: 'zone_gone' })
  })

  it('the zone is gone, but a join committed while the cycle ran: the cycle stops and the join stands', async () => {
    const ck = new FakeCloudKit()
    const { phone, zone } = await makePair(ck)
    ck.removeParticipant(zone, 'parent2')
    ck.onAfter(async (call) => {
      if (call.user === 'parent2' && call.method === 'fetchDatabaseChanges') await phone.db.run(`UPDATE kv SET value = 'joined-meanwhile' WHERE key = 'sync.epoch'`)
    })
    expect(await phone.sync()).toEqual({ kind: 'stopped' })
    ck.onAfter(null)
    expect(await phone.kv('sync.enabled')).toBe('1')
    expect(await phone.kv('sync.epoch')).toBe('joined-meanwhile')
  })

  it('a join during an in-flight pull: the pull writes nothing; the join\'s result stands', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await ipad.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    await ipad.sync()
    await phone.insert('list_items', { id: 'li-local', list_id: 'l1', text: 'Only here' })
    let joining = false
    let joined: unknown = null
    ck.onBefore(async (c) => {
      if (joining || joined || c.user !== 'parent2' || c.method !== 'fetchChanges') return
      joining = true
      joined = await phone.engine.join(zone)
      joining = false
    })
    expect(await phone.sync()).toEqual({ kind: 'stopped' })
    ck.onBefore(null)
    expect(joined).toMatchObject({ kind: 'joined' })
    expect((await phone.all('list_items')).map((r) => r.id)).toEqual(['li1', 'li3'])
    expect((await phone.sync()).kind).toBe('ok')
  })
})

describe('backup, restore and erase with sync on', () => {
  it('restore is refused inside importBackup while sync is on; nothing changes', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    const backup = await exportJson(ipad.db)
    await phone.insert('list_items', { id: 'li-x', list_id: 'l1', text: 'Mine' })
    const before = { items: await phone.all('list_items'), log: await phone.changeLog() }
    const err = await importBackup(phone.db, backup).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BackupError)
    expect((err as Error).message).toBe(RESTORE_WHILE_SYNC_MESSAGE)
    expect({ items: await phone.all('list_items'), log: await phone.changeLog() }).toEqual(before)
    // After turning sync off the same backup restores.
    await turnOffSync(phone.db)
    await importBackup(phone.db, backup)
    expect((await phone.all('list_items')).map((r) => r.id)).toEqual(['li1'])
  })

  it('Erase all data while sync is on: nothing is pushed, the sync state is cleared', async () => {
    const ck = new FakeCloudKit()
    const { phone, zone } = await makePair(ck)
    await phone.remove('lists', 'l1')
    const cloudBefore = ck.rowNames(zone)
    await eraseAll(phone.db)
    expect(await syncState(phone)).toEqual({ kv: [], records: 0, quarantine: 0 })
    const from = ck.calls.length
    expect(await phone.sync()).toEqual({ kind: 'off' })
    expect(ck.calls.slice(from)).toEqual([])
    expect(ck.rowNames(zone)).toEqual(cloudBefore)
  })
})

describe('albums and media are in the synced set (phase 5, section 9)', () => {
  it('their rows are pushed and applied; a table outside the synced set (a newer build) is still not applied', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await phone.insert('albums', { id: 'a1', household_id: 'h1', title: 'Summer' })
    await phone.insert('media', { id: 'x1', household_id: 'h1', album_id: 'a1', file_name: 'x1.jpg' })
    const from = ck.calls.length
    await phone.sync()
    expect(savedNames(ck, 'parent2', from)).toEqual(['albums:a1', 'media:x1'])
    expect(await phone.changeLog()).toEqual([])
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await ipad.get('media', 'x1')).toMatchObject({ album_id: 'a1', file_name: 'x1.jpg' })
    // A record of a table this build does not sync (a later build's) is not applied.
    putRow(ck, zone, 'gadgets', { id: 'g9', household_id: 'h1', title: 'Other' }, '2026-12-02T00:00:00.000Z|x')
    await ipad.sync()
    expect((await ipad.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([['gadgets:g9', 'invalid']])
  })
})

describe('errors and recovery', () => {
  it('a participant removed (the share stopped for them): the device turns sync off with a notice and keeps its data', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    ck.removeParticipant(zone, 'parent2')
    const before = await phone.all('lists')
    expect(await phone.sync()).toEqual({ kind: 'turned_off', notice: 'zone_gone' })
    expect(await phone.all('lists')).toEqual(before)
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ notice: 'zone_gone' })
    expect((await syncState(phone)).kv).toEqual([{ key: 'sync.status' }])
    expect((await ipad.sync()).kind).toBe('ok')
  })

  for (const kind of ['deleted', 'purged'] as const) {
    it(`the zone ${kind} (reported by the database change feed): every device turns sync off and keeps its data`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone } = await makePair(ck)
      ck.deleteZoneAsOwner(zone, kind)
      for (const d of [ipad, phone]) {
        expect(await d.sync()).toEqual({ kind: 'turned_off', notice: 'zone_gone' })
        expect((await d.all('lists')).length).toBe(1)
      }
    })
  }

  it('zoneNotFound from the zone feed itself turns sync off the same way', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    ck.inject({ method: 'fetchChanges', code: 'zoneNotFound' })
    expect(await phone.sync()).toEqual({ kind: 'turned_off', notice: 'zone_gone' })
  })

  it('participantMayNeedVerification: pauses and asks for the invitation link again', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    ck.inject({ method: 'fetchDatabaseChanges', code: 'participantMayNeedVerification' })
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'needs_verification' })
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ paused: 'needs_verification' })
    expect(await phone.kv('sync.enabled')).toBe('1')
    expect((await phone.sync()).kind).toBe('ok')
  })

  it('iCloud storage full: pushes pause, pulls continue', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.update('lists', 'l1', { name: 'From the iPad' })
    await ipad.sync()
    await phone.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    ck.inject({ method: 'modifyAtomic', code: 'quotaExceeded', user: 'parent2', times: 2 })
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'quota' })
    expect((await phone.get('lists', 'l1'))?.name).toBe('From the iPad')
    expect((await phone.changeLog()).map((e) => e.row_id)).toEqual(['li3'])
    await ipad.update('lists', 'l1', { name: 'Again' })
    await ipad.sync()
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'quota' })
    expect((await phone.get('lists', 'l1'))?.name).toBe('Again')
    // Storage freed: the push goes through.
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.changeLog()).toEqual([])
  })

  it('no network: edits wait in change_log; the status keeps the last success', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    await phone.sync()
    const last = JSON.parse((await phone.kv('sync.status'))!).lastSuccessAt
    ck.network = false
    await phone.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Eggs' })
    expect(await phone.sync()).toEqual({ kind: 'error', code: 'networkUnavailable' })
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ lastSuccessAt: last, lastError: 'networkUnavailable' })
    ck.network = true
    expect((await phone.sync()).kind).toBe('ok')
  })

  it('rate limited: the error carries retryAfterSeconds', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    ck.inject({ method: 'fetchDatabaseChanges', code: 'requestRateLimited', retryAfterSeconds: 42 })
    expect(await phone.sync()).toEqual({ kind: 'error', code: 'requestRateLimited', retryAfterSeconds: 42 })
    expect(JSON.parse((await phone.kv('sync.status'))!).retryAt).toBe(new Date(phone.clock + 42_000).toISOString())
  })
})
