/**
 * Household sync phase 5 (docs/specs/household-sync.md section 9, #281): albums
 * and media in the synced set (sync shape 3), and their files as File records,
 * against FakeCloudKit with two devices that each have their own files. The
 * acceptance scenarios of section 17's phase 5 row, plus the rules they rest on.
 */
import { describe, expect, it } from 'vitest'
import { createAlbumsRepo } from '../db/repos/albums'
import { planAlbumDelete } from '../photo-albums'
import { MEDIA_NAME_TAKEN_DETAIL } from './apply'
import { SYNC_ROW_UPGRADES, SYNC_SHAPE_VERSION, type SyncCodec } from './codec'
import { groupAlbumCovers } from './engine'
import {
  FILE_STATE_LABELS,
  MAX_SYNC_FILE_BYTES,
  fileCounts,
  fileShareState,
  fileShareStates,
  includesFiles,
  parseFileRecordName,
  setIncludeFiles,
} from './files'
import { turnOffSync } from './state'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, putRow, sentNames, setupHousehold, seedHousehold, syncUntilQuiet, type SimDevice } from './testing/device'

const fileCalls = (ck: FakeCloudKit, user: string, method: 'saveFile' | 'downloadFile', from = 0) =>
  ck.calls.slice(from).filter((c) => c.user === user && c.method === method).map((c) => c.file)

/** The phone adds an album with a photo as its cover. */
async function albumWithPhoto(d: SimDevice, album = 'a1', photo = 'x1'): Promise<string> {
  await d.insert('albums', { id: album, household_id: 'h1', title: 'Summer' })
  const name = await d.addPhoto(photo, { album })
  await d.update('albums', album, { cover_media_id: photo })
  return name
}

describe('a photo added on one device appears on the other after its file downloads (section 9)', () => {
  it('rows first, then the File record; a labelled placeholder until the file is here ("Not shared yet", then "Downloading")', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    // Include photos and videos off on the phone at first: rows sync, its files stay on it.
    await setIncludeFiles(phone.db, false)
    const name = await albumWithPhoto(phone)
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['albums:a1', 'media:x1']))
    expect(ck.fileNames(zone)).toEqual([])
    expect(fileCalls(ck, 'parent2', 'saveFile')).toEqual([])

    expect((await ipad.sync()).kind).toBe('ok')
    expect(await ipad.get('media', 'x1')).toMatchObject({ album_id: 'a1', file_name: name })
    expect(await ipad.get('albums', 'a1')).toMatchObject({ cover_media_id: 'x1' })
    expect(ipad.hasFile('photo', name)).toBe(false)
    expect(await fileShareState(ipad.db, 'photo', name)).toBe('not_shared')
    expect(FILE_STATE_LABELS.not_shared).toBe('Not shared yet')

    // Turned on: the phone uploads the file in its next cycle.
    await setIncludeFiles(phone.db, true)
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.fileNames(zone)).toEqual([`file:photo:${name}`])
    expect(ck.assetOf(zone, `file:photo:${name}`)).toEqual({ content: `content of ${name} from phone`, bytes: `content of ${name} from phone`.length })
    expect(ck.record(zone, `file:photo:${name}`)?.fields).toMatchObject({ kind: 'photo', name, bytes: `content of ${name} from phone`.length })
    expect(await phone.fileQueue()).toEqual([{ kind: 'photo', name, state: 'done', known: 1 }])

    // The iPad sees the record in the feed; the download fails once (no answer): "Downloading" meanwhile. The rows
    // went, so the cycle itself is fine (#345 M2).
    ck.inject({ method: 'downloadFile', code: 'responseLost', user: 'owner' })
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await fileShareState(ipad.db, 'photo', name)).toBe('downloading')
    expect(FILE_STATE_LABELS.downloading).toBe('Downloading')
    expect(ipad.hasFile('photo', name)).toBe(false)

    const emitted: string[] = []
    ipad.remake({ emit: (t) => emitted.push(t) })
    expect((await ipad.sync()).kind).toBe('ok')
    expect(ipad.disk.read(ipad.filePath('photo', name))).toEqual({ content: `content of ${name} from phone`, bytes: `content of ${name} from phone`.length })
    expect(await ipad.fileQueue()).toEqual([{ kind: 'photo', name, state: 'done', known: 1 }])
    // The Photos screen and the screensaver refresh on the media table.
    expect(emitted).toContain('media')
    // Nothing more goes either way.
    const from = ck.calls.length
    await syncUntilQuiet([ipad, phone])
    expect(fileCalls(ck, 'owner', 'downloadFile', from)).toEqual([])
    expect(fileCalls(ck, 'owner', 'saveFile', from)).toEqual([])
    expect(fileCalls(ck, 'parent2', 'saveFile', from)).toEqual([])
  })

  it('a reward picture and a recipe picture come with their rows, into their own folders', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    ipad.disk.write(ipad.filePath('reward', 'rw1pic.jpg'), 'reward picture')
    ipad.disk.write(ipad.filePath('recipe', 'r1pic.jpg'), 'recipe picture')
    await ipad.insert('rewards', { id: 'rw1', household_id: 'h1', title: 'Ice cream', star_cost: 5, image_url: 'file:rw1pic.jpg' })
    await ipad.insert('recipes', { id: 'r1', household_id: 'h1', title: 'Chili', image_url: 'file:r1pic.jpg' })
    await syncUntilQuiet([ipad, phone])
    expect(phone.disk.read('/devices/phone/Documents/reward-images/rw1pic.jpg')?.content).toBe('reward picture')
    expect(phone.disk.read('/devices/phone/Documents/recipe-images/r1pic.jpg')?.content).toBe('recipe picture')
    // A picture that is not a file (an icon) names no file.
    await ipad.update('rewards', 'rw1', { image_url: 'icon:star' })
    await syncUntilQuiet([ipad, phone])
    expect(await phone.fileQueue()).toEqual([{ kind: 'recipe', name: 'r1pic.jpg', state: 'done', known: 1 }])
  })

  it('a device that joins later downloads the files already in iCloud (the join notes their records)', async () => {
    const ck = new FakeCloudKit()
    const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
    await seedHousehold(ipad)
    const name = await ipad.addPhoto('x1')
    const zone = await setupHousehold(ck, ipad)
    expect((await ipad.sync()).kind).toBe('ok')
    expect(ck.fileNames(zone)).toEqual([`file:photo:${name}`])
    const phone = await makeDevice(ck, { name: 'phone', user: 'parent2', scope: 'shared' })
    ck.share(zone, 'parent2')
    expect(await phone.engine.join(zone)).toMatchObject({ kind: 'joined' })
    expect(await fileShareState(phone.db, 'photo', name)).toBe('downloading')
    expect((await phone.sync()).kind).toBe('ok')
    expect(phone.hasFile('photo', name)).toBe(true)
  })

  it('two devices with the same photo (one household restored from one backup on both): the second save meets the record and counts as shared', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    const name = await ipad.addPhoto('x1')
    await ipad.sync()
    await phone.sync()
    // The phone had the same file all along (restored), so it is done there without a download.
    phone.disk.write(phone.filePath('photo', name), `content of ${name} from ipad`)
    await phone.db.run(`UPDATE sync_files SET state = 'upload', system_fields = NULL`)
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(fileCalls(ck, 'parent2', 'saveFile', from)).toEqual([`file:photo:${name}`])
    expect(await phone.fileQueue()).toEqual([{ kind: 'photo', name, state: 'done', known: 1 }])
    expect(ck.assetOf(zone, `file:photo:${name}`)?.content).toBe(`content of ${name} from ipad`)
  })
})

describe('deleting a photo (section 9)', () => {
  it('deletes its File record, on every device, when no other row names the file; the local files are left to the sweeps', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    const name = await albumWithPhoto(phone)
    await syncUntilQuiet([phone, ipad])
    expect(ck.fileNames(zone)).toEqual([`file:photo:${name}`])
    expect(ipad.hasFile('photo', name)).toBe(true)

    await ipad.remove('media', 'x1')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(ck.rowNames(zone)).not.toContain('media:x1')
    expect(ck.fileNames(zone)).toEqual([])
    expect(await ipad.fileQueue()).toEqual([])
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('media', 'x1')).toBeNull()
    expect(await phone.get('albums', 'a1')).toMatchObject({ cover_media_id: null })
    expect(await phone.fileQueue()).toEqual([])
    // The files stay where they are: the launch sweep moves unnamed files to photos-trash.
    expect(phone.hasFile('photo', name)).toBe(true)
    expect(ipad.hasFile('photo', name)).toBe(true)
  })

  it('a photo deleted on a device that never had its file (not shared yet there) removes the row and the File record everywhere', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    const name = await phone.addPhoto('x1')
    ck.inject({ method: 'downloadFile', code: 'responseLost', user: 'owner', times: 99 })
    await phone.sync()
    await ipad.sync().catch(() => undefined)
    expect(ipad.hasFile('photo', name)).toBe(false)
    expect(await fileShareState(ipad.db, 'photo', name)).toBe('downloading')
    ck.clearInjections()
    await ipad.remove('media', 'x1')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(ck.fileNames(zone)).toEqual([])
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('media', 'x1')).toBeNull()
  })

  it('an album deleted with its photos on a device without their files removes them on every device, which its question now says (#345 round 2)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await ipad.insert('albums', { id: 'a1', household_id: 'h1', title: 'Wall', is_screensaver: 1 })
    const name = await ipad.addPhoto('x1', { album: 'a1' })
    await syncUntilQuiet([ipad, phone])
    phone.disk.remove(phone.filePath('photo', name))
    // The question the phone shows for it (components/photos/AlbumPhotosPane.tsx).
    const plan = planAlbumDelete('Wall', 1, { sharingOn: true, notHere: phone.hasFile('photo', name) ? 0 : 1, isPad: false })
    expect(plan.message).toContain('This photo is not on this iPhone yet.')
    expect(plan.message).toContain('removed from every device in the household')
    await createAlbumsRepo(phone.db).remove('a1', { deleteMedia: true })
    await syncUntilQuiet([phone, ipad])
    expect(await ipad.get('media', 'x1')).toBeNull()
    expect(await ipad.get('albums', 'a1')).toBeNull()
    expect(ck.fileNames(zone)).toEqual([])
    // The iPad's file is left to the sweep (photos-trash, 30 days).
    expect(ipad.hasFile('photo', name)).toBe(true)
  })

  it('a picture replaced on a reward deletes the old File record and shares the new one', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    ipad.disk.write(ipad.filePath('reward', 'old.jpg'), 'old')
    await ipad.insert('rewards', { id: 'rw1', household_id: 'h1', title: 'Park', star_cost: 3, image_url: 'file:old.jpg' })
    await syncUntilQuiet([ipad, phone])
    ipad.disk.write(ipad.filePath('reward', 'new.jpg'), 'new')
    await ipad.update('rewards', 'rw1', { image_url: 'file:new.jpg' })
    await syncUntilQuiet([ipad, phone])
    expect(ck.fileNames(zone)).toEqual(['file:reward:new.jpg'])
    expect(phone.disk.read(phone.filePath('reward', 'new.jpg'))?.content).toBe('new')
  })

  it('a File record whose row waits in quarantine here is not deleted by this device', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { engine: { extraValidate: (t, row) => (t === 'media' && row.caption === 'strict' ? 'refused here' : null) } } })
    const name = await ipad.addPhoto('x1')
    await ipad.update('media', 'x1', { caption: 'strict' })
    await ipad.sync()
    expect((await phone.sync()).kind).toBe('ok')
    expect((await phone.quarantine()).map((q) => q.record_name)).toEqual(['media:x1'])
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.fileNames(zone)).toEqual([`file:photo:${name}`])
  })
})

describe('safe names (8.6, section 9)', () => {
  it('a File record with an unsafe name is never noted or downloaded; a media row with one is quarantined', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    for (const bad of ['../escape.jpg', '.hidden.jpg', 'a/b.jpg', 'x..y.jpg', 'with space.jpg', 'é.jpg', 'x1.exe']) {
      ck.putFile(zone, `file:photo:${bad}`, { kind: 'photo', name: bad, bytes: 4, stamp: '2026-12-02T00:00:00.000Z|x' }, { content: 'evil', bytes: 4 })
      expect(parseFileRecordName(`file:photo:${bad}`), bad).toBeNull()
    }
    ck.putFile(zone, 'file:video:x1.mov', { kind: 'video', name: 'x1.mov', bytes: 4, stamp: '2026-12-02T00:00:00.000Z|x' }, { content: 'evil', bytes: 4 })
    putRow(ck, zone, 'media', await phone.fullRow('media', { id: 'bad1', household_id: 'h1', file_name: 'ok.jpg' }), '2026-12-02T00:00:00.000Z|x')
    const data = JSON.parse(String(ck.record(zone, 'media:bad1')!.fields.data)) as Record<string, unknown>
    putRow(ck, zone, 'media', { ...data, file_name: '../escape.jpg' }, '2026-12-02T00:00:01.000Z|x')
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(fileCalls(ck, 'parent2', 'downloadFile', from)).toEqual([])
    expect(await phone.fileQueue()).toEqual([])
    expect((await phone.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([['media:bad1', 'invalid']])
    expect([...phone.disk.files.keys()]).toEqual([])
    expect((await ipad.sync()).kind).toBe('ok')
  })

  it('a download is only ever written to <documents>/<folder>/<name> (the fake refuses any other path, as the native module does)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    const name = await ipad.addPhoto('x1')
    await syncUntilQuiet([ipad, phone])
    expect([...phone.disk.files.keys()]).toEqual([`/devices/phone/Documents/photos/${name}`])
    expect(phone.disk.inside('/devices/phone/Documents/../x.jpg')).toBe(false)
  })

  it('two media rows with the same file name, different case: the incoming row is quarantined and reported; neither row is deleted', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await ipad.addPhoto('x1', { fileName: 'Beach.jpg' })
    await ipad.sync()
    await phone.sync()
    putRow(ck, zone, 'media', { ...(await ipad.get('media', 'x1')), id: 'x9', file_name: 'BEACH.JPG' }, '2026-12-03T00:00:00.000Z|other')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await ipad.quarantine()).toEqual([{ record_name: 'media:x9', reason: 'invalid', detail: MEDIA_NAME_TAKEN_DETAIL }])
    expect(MEDIA_NAME_TAKEN_DETAIL).toBe('A photo could not be added: its file name is already used')
    expect(await ipad.get('media', 'x1')).toMatchObject({ file_name: 'Beach.jpg' })
    expect(await ipad.get('media', 'x9')).toBeNull()
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['media:x1', 'media:x9']))
    expect(JSON.parse((await ipad.kv('sync.status'))!)).toMatchObject({ quarantined: 1 })
  })
})

describe('the size cap (section 9)', () => {
  it('a file over the cap stays on its device: a File record without an asset, and "Too large to share" on the others', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    const big = await phone.addPhoto('v1', { type: 'video', fileName: 'v1.mov', bytes: MAX_SYNC_FILE_BYTES + 1 })
    const ok = await phone.addPhoto('v2', { type: 'video', fileName: 'v2.mov', bytes: MAX_SYNC_FILE_BYTES })
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.fileNames(zone)).toEqual([`file:photo:${big}`, `file:photo:${ok}`])
    expect(ck.assetOf(zone, `file:photo:${big}`)).toBeNull()
    expect(ck.record(zone, `file:photo:${big}`)?.fields.bytes).toBe(MAX_SYNC_FILE_BYTES + 1)
    expect(ck.assetOf(zone, `file:photo:${ok}`)?.bytes).toBe(MAX_SYNC_FILE_BYTES)
    expect(phone.hasFile('photo', big)).toBe(true)
    expect(await phone.fileQueue()).toEqual([
      { kind: 'photo', name: big, state: 'too_large', known: 1 },
      { kind: 'photo', name: ok, state: 'done', known: 1 },
    ])
    const from = ck.calls.length
    expect((await ipad.sync()).kind).toBe('ok')
    expect(fileCalls(ck, 'owner', 'downloadFile', from)).toEqual([`file:photo:${ok}`])
    expect(ipad.hasFile('photo', big)).toBe(false)
    expect(await fileShareState(ipad.db, 'photo', big)).toBe('too_large')
    expect((await fileShareStates(ipad.db, 'photo')).get(big)).toBe('too_large')
    expect(FILE_STATE_LABELS.too_large).toBe('Too large to share')
    expect(await fileCounts(ipad.db)).toEqual({ uploading: 0, downloading: 0, tooLarge: 1 })
    // Nothing is tried again.
    const again = ck.calls.length
    await syncUntilQuiet([ipad, phone])
    expect(fileCalls(ck, 'owner', 'downloadFile', again)).toEqual([])
    expect(fileCalls(ck, 'parent2', 'saveFile', again)).toEqual([])
  })
})

describe('iCloud storage full (8.9)', () => {
  it('a file upload answered quotaExceeded pauses pushes; pulls and downloads go on; the upload goes once there is room', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    const mine = await phone.addPhoto('x1')
    ck.inject({ method: 'saveFile', code: 'quotaExceeded', user: 'parent2', times: 2 })
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'quota' })
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ paused: 'quota', lastError: 'quotaExceeded' })
    // The row went; its file did not.
    expect(ck.rowNames(zone)).toContain('media:x1')
    expect(ck.fileNames(zone)).toEqual([])
    // Meanwhile the iPad shares a photo and a list name: the phone still pulls both, and downloads the file.
    const theirs = await ipad.addPhoto('y1')
    await ipad.update('lists', 'l1', { name: 'From the iPad' })
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'quota' })
    expect((await phone.get('lists', 'l1'))?.name).toBe('From the iPad')
    expect(phone.hasFile('photo', theirs)).toBe(true)
    expect(await fileShareState(ipad.db, 'photo', mine)).toBe('not_shared')
    // Storage freed: the upload goes, and the iPad gets the file.
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.fileNames(zone)).toEqual([`file:photo:${mine}`, `file:photo:${theirs}`])
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ paused: null })
    expect((await ipad.sync()).kind).toBe('ok')
    expect(ipad.hasFile('photo', mine)).toBe(true)
  })

  it('a row push stopped by quotaExceeded still downloads; it deletes and uploads no file until the push goes', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    const theirs = await ipad.addPhoto('y1')
    await ipad.sync()
    await phone.addPhoto('x1')
    ck.inject({ method: 'modifyAtomic', code: 'quotaExceeded', user: 'parent2' })
    const from = ck.calls.length
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'quota' })
    expect(phone.hasFile('photo', theirs)).toBe(true)
    expect(fileCalls(ck, 'parent2', 'saveFile', from)).toEqual([])
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.fileNames(zone)).toHaveLength(2)
  })
})

/** A device that synced under a phase 4 build: albums and media were never part of its sync (no baseline yet). */
const asPhase4 = async (...devices: SimDevice[]) => {
  for (const d of devices) await d.db.run(`DELETE FROM kv WHERE key = 'sync.mediaBaseline'`)
}

/** Copy a row from one device into another as a restore of its backup would (same id, same columns), logging an I there. */
async function copyRow(from: SimDevice, to: SimDevice, table: string, id: string, patch: Record<string, unknown> = {}): Promise<void> {
  const row = { ...(await from.get(table, id))!, ...patch }
  const cols = Object.keys(row)
  await to.db.run(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => row[c] as string | number | null))
}

describe('entries logged before phase 5 are never replayed (#345 round 1, B1)', () => {
  it('a phone that deleted a copy of the iPad\'s photo in phase 4 does not delete the iPad\'s photo when it updates', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await asPhase4(ipad, phone)
    // Phase 4 on the phone: a restored copy of the iPad's photo row (same id, no file), deleted as a broken tile.
    await phone.db.run(`INSERT INTO media (id, household_id, file_name) VALUES ('x1', 'h1', 'x1.jpg')`)
    await phone.db.run(`DELETE FROM media WHERE id = 'x1'`)
    expect((await phone.changeLog()).map((e) => `${e.table_name}:${e.row_id}:${e.op}`)).toEqual(['media:x1:I', 'media:x1:D'])
    const name = await ipad.addPhoto('x1')
    // The iPad updates to phase 5 first and shares the photo.
    expect((await ipad.sync()).kind).toBe('ok')
    expect(ck.fileNames(zone)).toEqual([`file:photo:${name}`])
    // The phone updates later: its old deletion is dropped, not pushed.
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(sentNames(ck, 'parent2', from).flat()).not.toContain('media:x1')
    expect(await phone.kv('sync.mediaBaseline')).not.toBeNull()
    await syncUntilQuiet([ipad, phone])
    expect(await ipad.get('media', 'x1')).toMatchObject({ file_name: name })
    expect(ck.rowNames(zone)).toContain('media:x1')
    expect(ck.fileNames(zone)).toEqual([`file:photo:${name}`])
    expect(ipad.hasFile('photo', name)).toBe(true)
    expect(phone.hasFile('photo', name)).toBe(true)
  })

  it('the same with the screensaver album: the iPad keeps the album, the photo and its file', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await asPhase4(ipad, phone)
    await phone.db.run(`INSERT INTO albums (id, household_id, title, is_screensaver) VALUES ('a1', 'h1', 'Wall', 1)`)
    await phone.db.run(`INSERT INTO media (id, household_id, album_id, file_name) VALUES ('x1', 'h1', 'a1', 'x1.jpg')`)
    await phone.db.run(`DELETE FROM media WHERE id = 'x1'`)
    await phone.db.run(`DELETE FROM albums WHERE id = 'a1'`)
    await ipad.insert('albums', { id: 'a1', household_id: 'h1', title: 'Wall', is_screensaver: 1 })
    await ipad.addPhoto('x1', { album: 'a1' })
    expect((await ipad.sync()).kind).toBe('ok')
    await phone.sync()
    await ipad.sync()
    await syncUntilQuiet([ipad, phone])
    expect(await ipad.all('albums')).toEqual([expect.objectContaining({ id: 'a1', title: 'Wall', is_screensaver: 1 })])
    expect((await ipad.all('media')).map((m) => m.id)).toEqual(['x1'])
    expect(ck.fileNames(zone)).toEqual(['file:photo:x1.jpg'])
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['albums:a1', 'media:x1']))
    expect(ipad.hasFile('photo', 'x1.jpg')).toBe(true)
    expect(await phone.all('albums')).toEqual(await ipad.all('albums'))
  })

  it('a phone with same-id copies and phase 4 edits and deletions, the iPad updated first: the iPad keeps every album, photo and file, and the phone takes them', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await asPhase4(ipad, phone)
    // The iPad's albums and photos, with their files.
    await ipad.insert('albums', { id: 'a1', household_id: 'h1', title: 'Wall', is_screensaver: 1 })
    await ipad.insert('albums', { id: 'a2', household_id: 'h1', title: 'Trip' })
    for (const id of ['x1', 'x2', 'x3']) await ipad.addPhoto(id, { album: 'a1' })
    await ipad.addPhoto('x4', { album: 'a2' })
    await ipad.update('albums', 'a1', { cover_media_id: 'x1' })
    // The phone was set up from the iPad's backup (the rows, no files), and in phase 4 a parent there renamed an
    // album, took it off the screensaver, deleted an album and two "broken" photos and edited a caption.
    for (const id of ['a1', 'a2']) await copyRow(ipad, phone, 'albums', id, { cover_media_id: null })
    for (const id of ['x1', 'x2', 'x3', 'x4']) await copyRow(ipad, phone, 'media', id)
    await phone.db.run(`UPDATE albums SET cover_media_id = 'x1', updated_at = ? WHERE id = 'a1'`, [(await ipad.get('albums', 'a1'))!.updated_at as string])
    await phone.update('albums', 'a1', { title: 'Phone title', is_screensaver: 0 })
    await phone.update('media', 'x3', { caption: 'From the phone' })
    await phone.remove('media', 'x2')
    await phone.remove('media', 'x4')
    await phone.remove('albums', 'a2')
    const before = { albums: await ipad.all('albums'), media: await ipad.all('media') }

    expect((await ipad.sync()).kind).toBe('ok')
    await syncUntilQuiet([ipad])
    expect(ck.fileNames(zone)).toEqual(['file:photo:x1.jpg', 'file:photo:x2.jpg', 'file:photo:x3.jpg', 'file:photo:x4.jpg'])
    // The phone updates: nothing of its phase 4 entries reaches iCloud.
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(sentNames(ck, 'parent2', from).flat().filter((n) => /^(albums|media):/.test(n))).toEqual([])
    await syncUntilQuiet([ipad, phone])

    expect({ albums: await ipad.all('albums'), media: await ipad.all('media') }).toEqual(before)
    for (const id of ['x1', 'x2', 'x3', 'x4']) {
      expect(ipad.hasFile('photo', `${id}.jpg`), id).toBe(true)
      expect(phone.hasFile('photo', `${id}.jpg`), id).toBe(true)
    }
    expect(ck.fileNames(zone)).toHaveLength(4)
    expect(await phone.all('albums')).toEqual(before.albums)
    expect(await phone.all('media')).toEqual(before.media)
    expect(await ipad.quarantine()).toEqual([])
    expect(await phone.quarantine()).toEqual([])
  })

  it('the phone updated first instead: its copies do not delete anything, and its own photos are added', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await asPhase4(ipad, phone)
    await ipad.addPhoto('x1')
    await ipad.addPhoto('x2')
    for (const id of ['x1', 'x2']) await copyRow(ipad, phone, 'media', id)
    await phone.remove('media', 'x2')
    const mine = await phone.addPhoto('p1')
    expect((await phone.sync()).kind).toBe('ok')
    await syncUntilQuiet([phone, ipad])
    expect((await ipad.all('media')).map((m) => m.id)).toEqual(['p1', 'x1', 'x2'])
    expect((await phone.all('media')).map((m) => m.id)).toEqual(['p1', 'x1', 'x2'])
    expect(ck.fileNames(zone)).toEqual([`file:photo:${mine}`, 'file:photo:x1.jpg', 'file:photo:x2.jpg'])
    expect(ipad.hasFile('photo', mine)).toBe(true)
    expect(phone.hasFile('photo', 'x2.jpg')).toBe(true)
  })

  it('a Replace chosen on a build before phase 5 and resumed on this one deletes no album or photo from the zone, and drops its old entries at once (#345 round 2)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await phone.insert('albums', { id: 'a5', household_id: 'h1', title: 'From the phone' })
    await phone.addPhoto('p1', { album: 'a5' })
    expect((await phone.sync()).kind).toBe('ok')
    await turnOffSync(ipad.db)
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    // As the phase 4 build left it: no shape in the marker, no baseline, an old album entry waiting.
    const marker = JSON.parse((await ipad.kv('sync.upload'))!) as Record<string, unknown>
    delete marker.shape
    await ipad.db.run(`UPDATE kv SET value = ? WHERE key = 'sync.upload'`, [JSON.stringify(marker)])
    await asPhase4(ipad)
    await ipad.db.run(`INSERT INTO change_log (table_name, row_id, op) VALUES ('albums', 'gone', 'D')`)
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(await ipad.kv('sync.mediaBaseline')).not.toBeNull()
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['albums:a5', 'media:p1']))
    await syncUntilQuiet([ipad, phone])
    expect(await phone.get('media', 'p1')).not.toBeNull()
    expect(await ipad.get('media', 'p1')).not.toBeNull()
    expect(ck.fileNames(zone)).toEqual(['file:photo:p1.jpg'])
  })

  it('the baseline runs once, before the first pull of a device that synced before phase 5; the first upload and a join set it', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    expect(await ipad.kv('sync.mediaBaseline')).not.toBeNull()
    expect(await phone.kv('sync.mediaBaseline')).not.toBeNull()
    // A deletion made under phase 5 is a person's own and goes as any deletion.
    await phone.addPhoto('x1')
    await syncUntilQuiet([phone, ipad])
    await phone.remove('media', 'x1')
    await syncUntilQuiet([phone, ipad])
    expect(await ipad.get('media', 'x1')).toBeNull()
    // A phase 4 device's baseline drops only albums and media entries.
    await asPhase4(phone)
    await phone.insert('albums', { id: 'old', household_id: 'h1', title: 'Old' })
    await phone.insert('list_items', { id: 'li9', list_id: 'l1', text: 'Kept' })
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.changeLog()).toEqual([])
    await syncUntilQuiet([phone, ipad])
    // The album never reached iCloud, so it is sent once as a new row; the list item went as usual.
    expect(await ipad.get('albums', 'old')).toMatchObject({ title: 'Old' })
    expect(await ipad.get('list_items', 'li9')).toMatchObject({ text: 'Kept' })
    const marker = await phone.kv('sync.mediaBaseline')
    await phone.insert('albums', { id: 'new', household_id: 'h1', title: 'New' })
    await phone.remove('albums', 'new')
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.kv('sync.mediaBaseline')).toBe(marker)
  })
})

describe('downloads never overwrite, and one file never stalls the rest (#345 round 1, M1, M2, M4)', () => {
  it('a file of that name already here is kept as it is: no download, and the entry is done', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    const name = await ipad.addPhoto('x1')
    await ipad.sync()
    phone.disk.write(phone.filePath('photo', name), 'the phone\'s own copy')
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(fileCalls(ck, 'parent2', 'downloadFile', from)).toEqual([])
    expect(phone.disk.read(phone.filePath('photo', name))?.content).toBe('the phone\'s own copy')
    expect(await phone.fileQueue()).toEqual([{ kind: 'photo', name, state: 'done', known: 1 }])
  })

  it('a file whose only row here waits in quarantine is never downloaded', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, { phone: { engine: { extraValidate: (t, row) => (t === 'media' && row.caption === 'strict' ? 'refused here' : null) } } })
    const name = await ipad.addPhoto('x1')
    await ipad.update('media', 'x1', { caption: 'strict' })
    await ipad.sync()
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect((await phone.quarantine()).map((q) => q.record_name)).toEqual(['media:x1'])
    expect(fileCalls(ck, 'parent2', 'downloadFile', from)).toEqual([])
    expect(phone.hasFile('photo', name)).toBe(false)
    // Updated to a build that accepts it: the row applies and the file comes.
    phone.remake({ build: '2', extraValidate: undefined })
    await syncUntilQuiet([phone, ipad])
    expect(phone.hasFile('photo', name)).toBe(true)
  })

  it('out of space (diskFull): the cycle is fine, nothing is counted, no more downloads this cycle; they come once there is room', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    const a = await ipad.addPhoto('x1')
    const b = await ipad.addPhoto('x2')
    await ipad.sync()
    ck.inject({ method: 'downloadFile', code: 'diskFull', record: `file:photo:${a}`, user: 'parent2' })
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(fileCalls(ck, 'parent2', 'downloadFile', from)).toEqual([`file:photo:${a}`])
    expect(await phone.db.all('SELECT name, attempts, last_error FROM sync_files ORDER BY name')).toEqual([
      { name: a, attempts: 0, last_error: 'diskFull' },
      { name: b, attempts: 0, last_error: null },
    ])
    expect((await phone.sync()).kind).toBe('ok')
    expect(phone.hasFile('photo', a)).toBe(true)
    expect(phone.hasFile('photo', b)).toBe(true)
  })

  it('a file that keeps failing goes last, so the others still come; a new build tries it again', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, { phone: { engine: { filesPerCycle: 1 } } })
    const bad = await ipad.addPhoto('a0')
    const good = await ipad.addPhoto('x1')
    await ipad.sync()
    ck.inject({ method: 'downloadFile', code: 'fileSystemError', record: `file:photo:${bad}`, user: 'parent2', times: 99 })
    // One download per cycle: the failing file first, then the other one, which it no longer holds back.
    expect((await phone.sync()).kind).toBe('ok')
    expect(phone.hasFile('photo', good)).toBe(false)
    expect((await phone.sync()).kind).toBe('ok')
    expect(phone.hasFile('photo', good)).toBe(true)
    for (let i = 0; i < 6; i++) await phone.sync()
    expect(await phone.db.get('SELECT attempts, last_error FROM sync_files WHERE name = ?', [bad])).toEqual({ attempts: 5, last_error: 'fileSystemError' })
    // Given up on until an app update, which tries it again.
    const from = ck.calls.length
    await phone.sync()
    expect(fileCalls(ck, 'parent2', 'downloadFile', from)).toEqual([])
    ck.clearInjections()
    phone.remake({ build: '2' })
    expect((await phone.sync()).kind).toBe('ok')
    expect(phone.hasFile('photo', bad)).toBe(true)
  })

  it('a file step that meets a removed participant or a lost permission is handled like any call (#345 round 2): turned off, or paused', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.addPhoto('x1')
    await ipad.sync()
    ck.inject({ method: 'downloadFile', code: 'permissionFailure', user: 'parent2' })
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'permission' })
    ck.inject({ method: 'downloadFile', code: 'zoneNotFound', user: 'parent2' })
    expect(await phone.sync()).toEqual({ kind: 'turned_off', notice: 'zone_gone' })
  })

  it('an answer that only says "not now" (serverRejectedRequest) is not counted', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    const name = await ipad.addPhoto('x1')
    await ipad.sync()
    ck.inject({ method: 'downloadFile', code: 'serverRejectedRequest', record: `file:photo:${name}`, user: 'parent2', times: 7 })
    for (let i = 0; i < 7; i++) expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.db.get('SELECT attempts FROM sync_files WHERE name = ?', [name])).toEqual({ attempts: 0 })
    expect((await phone.sync()).kind).toBe('ok')
    expect(phone.hasFile('photo', name)).toBe(true)
  })
})

describe('the new sync shape (8.7)', () => {
  it(`a phase 4 build (sync shape 2) pauses on a shape ${SYNC_SHAPE_VERSION} record: it applies, pushes and downloads nothing until it is updated`, async () => {
    expect(SYNC_SHAPE_VERSION).toBeGreaterThanOrEqual(3)
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    const PHASE_4: SyncCodec = { shape: 2, upgrades: { 2: SYNC_ROW_UPGRADES[2] } }
    phone.remake({ codec: PHASE_4 })
    const name = await albumWithPhoto(ipad)
    expect((await ipad.sync()).kind).toBe('ok')
    await phone.insert('list_items', { id: 'li4', list_id: 'l1', text: 'Ham' })
    const before = { media: await phone.all('media'), albums: await phone.all('albums'), log: await phone.changeLog() }
    const from = ck.calls.length
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect(fileCalls(ck, 'parent2', 'downloadFile', from)).toEqual([])
    expect({ media: await phone.all('media'), albums: await phone.all('albums'), log: await phone.changeLog() }).toEqual(before)
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ paused: 'newer_shape' })
    // Updated to a phase 5 build: the album, the photo and its file arrive.
    phone.remake({ build: '2', codec: { shape: SYNC_SHAPE_VERSION, upgrades: SYNC_ROW_UPGRADES } })
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('albums', 'a1')).toMatchObject({ cover_media_id: 'x1' })
    expect(phone.hasFile('photo', name)).toBe(true)
  })

  it('the one-time upload: albums and media made while sync ran on a phase 4 build reach iCloud in the first cycle of a phase 5 build', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    // Made before phase 5: their log entries waited (one of them went missing, a compaction or an old build).
    await phone.insert('albums', { id: 'a1', household_id: 'h1', title: 'Old album' })
    await phone.insert('albums', { id: 'a2', household_id: 'h1', title: 'Lost entry' })
    const name = await phone.addPhoto('x1', { album: 'a1' })
    await phone.db.run(`DELETE FROM change_log WHERE table_name = 'albums' AND row_id = 'a2'`)
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['albums:a1', 'albums:a2', 'media:x1']))
    expect(await phone.changeLog()).toEqual([])
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await ipad.all('albums')).map((a) => a.id)).toEqual(['a1', 'a2'])
    expect(ipad.hasFile('photo', name)).toBe(true)
    // Rows in iCloud, or pulled from it, are never sent again by it.
    const from = ck.calls.length
    await syncUntilQuiet([ipad, phone])
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect(sentNames(ck, 'owner', from)).toEqual([])
  })
})

describe('an album and its cover photo (8.1 step 2)', () => {
  it('go in one atomic group, the cover right after its album, across batches of one', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, { phone: { engine: { batchSize: 1 } } })
    await phone.insert('albums', { id: 'a0', household_id: 'h1', title: 'First' })
    await albumWithPhoto(phone, 'a1', 'x1')
    await phone.addPhoto('x2', { album: 'a1' })
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(sentNames(ck, 'parent2', from)).toEqual([['albums:a0'], ['albums:a1', 'media:x1'], ['media:x2']])
    expect(ck.calls.slice(from).find((c) => c.names?.includes('albums:a1'))?.groups).toEqual(['cover:a1'])
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['albums:a1', 'media:x1', 'media:x2']))
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await ipad.quarantine()).toEqual([])
    expect(await ipad.get('albums', 'a1')).toMatchObject({ cover_media_id: 'x1' })
  })

  it('received in two pulls (another build sent them apart), both wait in quarantine and apply together', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    const album = await phone.fullRow('albums', { id: 'a1', household_id: 'h1', title: 'Summer', cover_media_id: null })
    const media = await phone.fullRow('media', { id: 'x1', household_id: 'h1', album_id: null, file_name: 'x1.jpg' })
    // (A first pull after the upload is a full fetch, where a missing parent counts as deleted, #291.)
    expect((await ipad.sync()).kind).toBe('ok')
    putRow(ck, zone, 'albums', { ...album, cover_media_id: 'x1' }, '2026-12-03T00:00:00.000Z|other')
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await ipad.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([['albums:a1', 'parent_unknown']])
    putRow(ck, zone, 'media', { ...media, album_id: 'a1' }, '2026-12-03T00:00:01.000Z|other')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await ipad.quarantine()).toEqual([])
    expect(await ipad.get('albums', 'a1')).toMatchObject({ cover_media_id: 'x1' })
    expect(await ipad.get('media', 'x1')).toMatchObject({ album_id: 'a1' })
  })

  it('groupAlbumCovers puts each pair after the other album saves and before the photos; a cover of a later pair\'s album stays unpaired', () => {
    const save = (table: string, id: string, row: Record<string, unknown>, group?: string) => ({
      name: `${table}:${id}`,
      table,
      id,
      op: { kind: 'save' as const, name: `${table}:${id}`, fields: { t: table, rid: id, shape: 3, stamp: 's', data: JSON.stringify({ id, ...row }) }, systemFields: null, ...(group ? { group } : {}) },
      ...(group ? { group } : {}),
    })
    // The cover belongs to another album (a2), saved later: the pair goes after a2.
    const items = [save('albums', 'a1', { cover_media_id: 'x1' }), save('albums', 'a2', {}), save('media', 'x1', { album_id: 'a2' }), save('media', 'x2', {})]
    expect(groupAlbumCovers(items).map((i) => [i.name, i.group])).toEqual([
      ['albums:a2', undefined],
      ['albums:a1', 'cover:a1'],
      ['media:x1', 'cover:a1'],
      ['media:x2', undefined],
    ])
    const own = [save('households', 'h1', {}), save('albums', 'a1', { cover_media_id: 'x1' }), save('albums', 'a2', {}), save('media', 'x2', {}), save('media', 'x1', { album_id: 'a1' })]
    expect(groupAlbumCovers(own).map((i) => [i.name, i.group])).toEqual([
      ['households:h1', undefined],
      ['albums:a2', undefined],
      ['albums:a1', 'cover:a1'],
      ['media:x1', 'cover:a1'],
      ['media:x2', undefined],
    ])
    // a1's cover belongs to a2, whose own cover pair comes later: a1 stays unpaired, a2 and its cover pair.
    const chain = [save('albums', 'a1', { cover_media_id: 'x1' }), save('albums', 'a2', { cover_media_id: 'x2' }), save('media', 'x1', { album_id: 'a2' }), save('media', 'x2', { album_id: 'a2' })]
    expect(groupAlbumCovers(chain).map((i) => [i.name, i.group])).toEqual([
      ['albums:a1', undefined],
      ['albums:a2', 'cover:a2'],
      ['media:x2', 'cover:a2'],
      ['media:x1', undefined],
    ])
    // A pair CloudKit refused as one request in this push goes ungrouped.
    expect(groupAlbumCovers(own, new Set(['cover:a1'])).map((i) => i.group)).toEqual([undefined, undefined, undefined, undefined, undefined])
    // Nothing to pair: the items as they were.
    expect(groupAlbumCovers([save('albums', 'a3', {}), save('media', 'x3', {})]).map((i) => i.name)).toEqual(['albums:a3', 'media:x3'])
  })
})

describe('turning off and the setting (11.1, 14.4)', () => {
  it('Include photos and videos is on by default; turning sync off clears the file queue and the setting', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    expect(await includesFiles(phone.db)).toBe(true)
    await setIncludeFiles(phone.db, false)
    expect(await includesFiles(phone.db)).toBe(false)
    await phone.addPhoto('x1')
    await phone.sync()
    expect(await phone.fileQueue()).toEqual([{ kind: 'photo', name: 'x1.jpg', state: 'upload', known: 0 }])
    await turnOffSync(phone.db)
    expect(await phone.fileQueue()).toEqual([])
    expect(await phone.kv('sync.includeFiles')).toBeNull()
    expect(await includesFiles(phone.db)).toBe(true)
  })

  it('joining the same household again replaces the albums and photos here with iCloud\'s: one added while sharing was off is removed (the question warns, #345 M3), its file left to the sweep', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    const shared = await phone.addPhoto('x1')
    await syncUntilQuiet([phone, ipad])
    await turnOffSync(phone.db)
    const local = await phone.addPhoto('p1')
    await phone.insert('albums', { id: 'a9', household_id: 'h1', title: 'Made while off' })
    expect(await phone.engine.join(zone)).toMatchObject({ kind: 'joined' })
    expect((await phone.all('media')).map((m) => m.id)).toEqual(['x1'])
    expect(await phone.get('albums', 'a9')).toBeNull()
    // Files are never deleted by sync: the launch sweep moves the unnamed one to photos-trash (kept 30 days).
    expect(phone.hasFile('photo', local)).toBe(true)
    expect(phone.hasFile('photo', shared)).toBe(true)
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.fileQueue()).toEqual([{ kind: 'photo', name: shared, state: 'done', known: 1 }])
    expect(ck.rowNames(zone)).not.toContain('media:p1')
  })

  it('a Replace notes the File records in the zone: a photo it has but has not downloaded yet comes after, and the files of photos it does not have are deleted (found by the fuzz, seed 330338)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    const kept = await phone.addPhoto('x2')
    expect((await phone.sync()).kind).toBe('ok')
    ck.inject({ method: 'downloadFile', code: 'responseLost', user: 'owner' })
    expect((await ipad.sync()).kind).toBe('ok')
    expect(ipad.hasFile('photo', kept)).toBe(false)
    // A photo the iPad never gets before its Replace.
    const dropped = await phone.addPhoto('p1')
    expect((await phone.sync()).kind).toBe('ok')
    await turnOffSync(ipad.db)
    expect(await ipad.engine.replace(zone)).toEqual({ kind: 'uploading', mode: 'replace' })
    expect(await ipad.upload()).toEqual({ kind: 'uploaded' })
    expect(ck.rowNames(zone)).not.toContain('media:p1')
    await syncUntilQuiet([ipad, phone])
    expect(ipad.hasFile('photo', kept)).toBe(true)
    expect(ck.fileNames(zone)).toEqual([`file:photo:${kept}`])
    expect(await phone.get('media', 'p1')).toBeNull()
    // The phone's own file stays on it (the sweep's job), as for any deleted photo.
    expect(phone.hasFile('photo', dropped)).toBe(true)
  })

  it('with sync off, the file step never runs (no transport call)', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    await turnOffSync(phone.db)
    await phone.addPhoto('x1')
    const from = ck.calls.length
    expect(await phone.sync()).toEqual({ kind: 'off' })
    expect(ck.calls.slice(from)).toEqual([])
    expect(await phone.fileQueue()).toEqual([])
  })

  it('the zone owner of a shared household sees every file in its private database', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    const name = await phone.addPhoto('x1')
    await syncUntilQuiet([phone, ipad])
    expect(ck.fileNames(ownerZone('owner'))).toEqual([`file:photo:${name}`])
    expect(ipad.hasFile('photo', name)).toBe(true)
  })
})
