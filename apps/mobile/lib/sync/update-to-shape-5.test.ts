/**
 * The update of a device that already shares (#250): the wall iPad has schema
 * v13 and sync shape 4, sharing is on and some photos are still to be sent. The
 * v14 step must leave everything sync keeps on the device alone, so that the
 * upload goes on where it stopped and nothing is sent a second time.
 */
import { describe, expect, it } from 'vitest'
import { MIGRATIONS, SCHEMA_VERSION, runMigrations } from '../db/migrations'
import { DEFAULT_CODEC, SYNC_ROW_UPGRADES, SYNC_SHAPE_VERSION, type SyncCodec } from './codec'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, ownerZone, savedNames, seedHousehold, type SimDevice } from './testing/device'

const UP_TO_V13 = MIGRATIONS.filter((m) => m.v <= 13)
/** The codec of a build of before v14. */
const SHAPE_4: SyncCodec = { shape: 4, upgrades: { 2: SYNC_ROW_UPGRADES[2], 3: SYNC_ROW_UPGRADES[3], 4: SYNC_ROW_UPGRADES[4] } }

/** Everything sync keeps on a device, with the log it sends from. */
const SYNC_STATE = ['sync_records', 'sync_files', 'sync_quarantine', 'change_log', 'kv']
const syncState = async (d: SimDevice) => Object.fromEntries(await Promise.all(SYNC_STATE.map(async (t) => [t, await d.db.all(`SELECT * FROM ${t}`)])))

const PHOTOS = 4

describe('a sharing device is updated from v13 (shape 4) to v14 (shape 5)', () => {
  it('with photos still to send: the sync state is untouched, the other files arrive, and only the rows edited here are sent', async () => {
    const ck = new FakeCloudKit()
    const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private', migrations: UP_TO_V13, engine: { codec: SHAPE_4 } })
    await seedHousehold(ipad)
    for (let i = 2; i < 30; i++) await ipad.insert('list_items', { id: `li${i}`, list_id: 'l1', text: `Item ${i}`, sort_order: i })
    for (let i = 0; i < PHOTOS; i++) await ipad.addPhoto(`ph${i}`)

    // The old build sends every row and two files; then the network goes.
    for (let i = 2; i < PHOTOS; i++) ck.inject({ method: 'saveFile', code: 'networkFailure', record: new RegExp(`ph${i}\\.jpg`), times: Infinity })
    expect((await ipad.engine.turnOn()).kind).toBe('uploading')
    expect((await ipad.upload()).kind).toBe('uploaded')
    await ipad.sync()
    ck.clearInjections()
    const zone = ownerZone('owner')
    const inCloud = Object.keys(ck.rows(zone))
    expect(inCloud).toEqual(expect.arrayContaining(['lists:l1', 'list_items:li1', 'list_items:li29', 'media:ph0']))
    expect(ck.record(zone, 'list_items:li1')?.fields.shape).toBe(4)
    // One edit that the old build did not send.
    await ipad.update('list_items', 'li1', { text: 'Oat milk' })

    const before = await syncState(ipad)
    expect(await runMigrations(ipad.db)).toBe(SCHEMA_VERSION)
    expect(await syncState(ipad)).toEqual(before)

    ipad.remake({ build: '2', codec: DEFAULT_CODEC })
    const from = ck.calls.length
    // The first section of the household, and one item moved into it.
    await ipad.insert('list_items', { id: 's1', list_id: 'l1', text: 'Dairy', is_section: 1 })
    await ipad.update('list_items', 'li2', { section_id: 's1' })
    for (let i = 0; i < 6; i++) {
      expect((await ipad.sync()).kind).toBe('ok')
      ipad.tick(20 * 60_000)
    }
    const rows = savedNames(ck, 'owner', from).filter((n) => inCloud.includes(n) || n.startsWith('list_items:'))
    expect(rows.sort()).toEqual(['list_items:li1', 'list_items:li2', 'list_items:s1'])
    expect(ck.record(zone, 'list_items:li1')?.fields.shape).toBe(SYNC_SHAPE_VERSION)
    expect(ck.record(zone, 'list_items:li3')?.fields.shape).toBe(4)
    expect(await ipad.kv('sync.upload')).toBeNull()
    expect(await ipad.changeLog()).toEqual([])
    // Each file that was missing is sent once, and none that had arrived.
    const files = ck.calls.slice(from).filter((c) => c.method === 'saveFile').map((c) => c.file)
    expect(files.map((f) => f?.match(/ph\d\.jpg/)?.[0]).sort()).toEqual(['ph2.jpg', 'ph3.jpg'])
    expect((await ipad.fileQueue()).map((f) => f.state)).toEqual(Array.from({ length: PHOTOS }, () => 'done'))
  })
})
