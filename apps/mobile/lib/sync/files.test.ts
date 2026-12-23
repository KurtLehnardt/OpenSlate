/**
 * Household sync phase 5 (docs/specs/household-sync.md section 9, #281): albums
 * and media in the synced set (sync shape 3), and their files as File records,
 * against FakeCloudKit with two devices that each have their own files. The
 * acceptance scenarios of section 17's phase 5 row, plus the rules they rest on.
 */
import { describe, expect, it } from 'vitest'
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

    // The iPad sees the record in the feed; the download fails once (no answer): "Downloading" meanwhile.
    ck.inject({ method: 'downloadFile', code: 'responseLost', user: 'owner' })
    expect(await ipad.sync()).toMatchObject({ kind: 'error', code: 'responseLost' })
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

describe('the new sync shape (8.7)', () => {
  it(`a phase 4 build (sync shape 2) pauses on a shape ${SYNC_SHAPE_VERSION} record: it applies, pushes and downloads nothing until it is updated`, async () => {
    expect(SYNC_SHAPE_VERSION).toBe(3)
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
