/**
 * The update of a device that already shares (#247): the wall iPad has schema
 * v12 and sync shape 3, sharing is on and some photos are still to be sent.
 * The v13 step must leave everything sync keeps on the device alone, so that the
 * upload goes on where it stopped and nothing is sent a second time.
 */
import { describe, expect, it } from 'vitest'
import { MIGRATIONS, SCHEMA_VERSION, runMigrations } from '../db/migrations'
import { DEFAULT_CODEC, SYNC_ROW_UPGRADES, SYNC_SHAPE_VERSION, type SyncCodec } from './codec'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, ownerZone, savedNames, seedHousehold, type SimDevice } from './testing/device'

const UP_TO_V12 = MIGRATIONS.filter((m) => m.v <= 12)
/** The codec of a build of before v13. */
const SHAPE_3: SyncCodec = { shape: 3, upgrades: { 2: SYNC_ROW_UPGRADES[2], 3: SYNC_ROW_UPGRADES[3] } }

/** Everything sync keeps on a device, with the log it sends from. */
const SYNC_STATE = ['sync_records', 'sync_files', 'sync_quarantine', 'change_log', 'kv']
const syncState = async (d: SimDevice) => Object.fromEntries(await Promise.all(SYNC_STATE.map(async (t) => [t, await d.db.all(`SELECT * FROM ${t}`)])))

const PHOTOS = 6

describe('a sharing device is updated from v12 (shape 3) to v13 (shape 4)', () => {
  it('with photos still to send: the sync state is untouched, the other files arrive, and no row or file is sent again', async () => {
    const ck = new FakeCloudKit()
    const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private', migrations: UP_TO_V12, engine: { codec: SHAPE_3 } })
    await seedHousehold(ipad)
    await ipad.insert('events', { id: 'e1', household_id: 'h1', title: 'Trip', start_time: '2026-12-20T10:00:00' })
    for (let i = 0; i < PHOTOS; i++) await ipad.addPhoto(`ph${i}`)

    // The old build sends every row and two files; then the network goes.
    for (let i = 2; i < PHOTOS; i++) ck.inject({ method: 'saveFile', code: 'networkFailure', record: new RegExp(`ph${i}\\.jpg`), times: Infinity })
    expect((await ipad.engine.turnOn()).kind).toBe('uploading')
    expect((await ipad.upload()).kind).toBe('uploaded')
    await ipad.sync()
    ck.clearInjections()
    const zone = ownerZone('owner')
    const inCloud = Object.keys(ck.rows(zone))
    expect(inCloud).toEqual(expect.arrayContaining(['tasks:t1', 'events:e1', 'lists:l1', 'media:ph0']))
    expect(ck.record(zone, 'tasks:t1')?.fields.shape).toBe(3)
    const sent = (await ipad.fileQueue()).filter((f) => f.state === 'done').map((f) => f.name)
    expect(sent).toEqual(['ph0.jpg', 'ph1.jpg'])
    // One edit that the old build did not send.
    await ipad.update('tasks', 't1', { title: 'Dishes and pans' })

    const before = await syncState(ipad)
    expect(await runMigrations(ipad.db)).toBe(SCHEMA_VERSION)
    expect(await syncState(ipad)).toEqual(before)

    ipad.remake({ build: '2', codec: DEFAULT_CODEC })
    const from = ck.calls.length
    for (let i = 0; i < 6; i++) {
      expect((await ipad.sync()).kind).toBe('ok')
      ipad.tick(20 * 60_000)
    }
    // The waiting edit is the only row sent.
    expect(savedNames(ck, 'owner', from).filter((n) => inCloud.includes(n))).toEqual(['tasks:t1'])
    expect(ck.record(zone, 'tasks:t1')?.fields.shape).toBe(SYNC_SHAPE_VERSION)
    expect(ck.record(zone, 'events:e1')?.fields.shape).toBe(3)
    expect(await ipad.kv('sync.upload')).toBeNull()
    expect(await ipad.changeLog()).toEqual([])
    // Each file that was missing is sent once, and none that had arrived.
    const files = ck.calls.slice(from).filter((c) => c.method === 'saveFile').map((c) => c.file)
    expect(files.map((f) => f?.match(/ph\d\.jpg/)?.[0]).sort()).toEqual(['ph2.jpg', 'ph3.jpg', 'ph4.jpg', 'ph5.jpg'])
    expect((await ipad.fileQueue()).map((f) => f.state)).toEqual(Array.from({ length: PHOTOS }, () => 'done'))
  })
})
