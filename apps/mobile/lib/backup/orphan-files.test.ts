/**
 * The file side of restore, launch and erase, end to end: real SQL (node
 * driver), the real backup import and erase, and an in-memory file system.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeFs as fs } from '../db/testing/fake-fs'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-file-system', async () => (await import('../db/testing/fake-fs')).fakeExpoFileSystem)
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

const { sweepOrphanFiles } = await import('./orphan-files')
const { eraseLocalFiles } = await import('./erase-files')
const { eraseAll, exportJson, importBackup } = await import('../db/backup')
const { KV_KEYS } = await import('../db/kv-keys')
const { runMigrations } = await import('../db/migrations')
const { openNodeDriver } = await import('../db/testing/node-driver')
const { resetMediaSessionForTests, trashStamp, MEDIA_TRASH_DAYS } = await import('../media-files')

const DIR = '/docs/photos'
const TRASH = '/docs/photos-trash'
const DAY = 24 * 60 * 60 * 1000
const T0 = new Date('2026-12-01T10:00:00.000Z')
const files = () => [...fs.files.keys()].sort()
const put = (...uris: string[]) => {
  for (const u of uris) {
    fs.files.set(u, 5)
    let p = u.slice(0, u.lastIndexOf('/'))
    while (p) {
      fs.dirs.add(p)
      p = p.slice(0, p.lastIndexOf('/'))
    }
  }
}

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  fs.reset()
  resetMediaSessionForTests()
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

async function household(d: typeof db, photos: string[], rewardFile?: string) {
  await d.run(`INSERT INTO households (id, name) VALUES ('h1', 'Home')`)
  await d.run(`INSERT INTO members (id, household_id, name, role, color) VALUES ('m1', 'h1', 'Ann', 'admin', '#f00')`)
  for (const [i, n] of photos.entries()) {
    await d.run(`INSERT INTO media (id, household_id, type, file_name) VALUES (?, 'h1', ?, ?)`, [
      `x${i}-${n}`,
      n.endsWith('.mov') ? 'video' : 'photo',
      n,
    ])
  }
  if (rewardFile) {
    await d.run(`INSERT INTO rewards (id, household_id, title, star_cost, image_url) VALUES ('r1', 'h1', 'R', 1, ?)`, [`file:${rewardFile}`])
  }
}

/** A backup of a household with these photos, written by another database. */
async function backupWith(photos: string[]) {
  const src = openNodeDriver()
  try {
    await runMigrations(src)
    await household(src, photos)
    return await exportJson(src)
  } finally {
    src.close()
  }
}

describe('restore and photo files', () => {
  it('restoring an older backup keeps the newer photos in the trash; restoring the newer one brings every file back', async () => {
    const older = await backupWith(['a.jpg'])
    const newer = await backupWith(['a.jpg', 'b.jpg', 'c.mov'])
    await importBackup(db, newer)
    put(`${DIR}/a.jpg`, `${DIR}/b.jpg`, `${DIR}/c.mov`)

    await importBackup(db, older)
    expect(await sweepOrphanFiles(db, { now: T0 })).toMatchObject({ photosRemoved: 2, photosRecovered: 0 })
    const stamp = trashStamp(T0)
    expect(files()).toEqual([`${DIR}/a.jpg`, `${TRASH}/${stamp}/b.jpg`, `${TRASH}/${stamp}/c.mov`].sort())

    // Ten days later the newer backup is restored after all.
    await importBackup(db, newer)
    expect(await sweepOrphanFiles(db, { now: new Date(T0.getTime() + 10 * DAY) })).toMatchObject({ photosRecovered: 2, photosRemoved: 0 })
    expect(files()).toEqual([`${DIR}/a.jpg`, `${DIR}/b.jpg`, `${DIR}/c.mov`])
  })

  it('a restored row whose file is nowhere on the device is tolerated', async () => {
    await importBackup(db, await backupWith(['gone.jpg']))
    await expect(sweepOrphanFiles(db, { now: T0 })).resolves.toMatchObject({ photosRecovered: 0, photosRemoved: 0 })
    expect(await db.get('SELECT count(*) AS n FROM media')).toEqual({ n: 1 })
  })

  it(`the trash is purged at a launch ${MEDIA_TRASH_DAYS} days later, and not before`, async () => {
    await household(db, [])
    put(`${DIR}/old.jpg`)
    await sweepOrphanFiles(db, { now: T0 })
    const stamp = trashStamp(T0)
    expect(await sweepOrphanFiles(db, { now: new Date(T0.getTime() + (MEDIA_TRASH_DAYS - 1) * DAY) })).toMatchObject({ trashPurged: 0 })
    expect(files()).toEqual([`${TRASH}/${stamp}/old.jpg`])
    expect(await sweepOrphanFiles(db, { now: new Date(T0.getTime() + MEDIA_TRASH_DAYS * DAY) })).toMatchObject({ trashPurged: 1 })
    expect(files()).toEqual([])
  })

  it('reward pictures no reward names are still deleted outright', async () => {
    await household(db, ['a.jpg'], 'keep.png')
    put(`${DIR}/a.jpg`, '/docs/reward-images/keep.png', '/docs/reward-images/orphan.png')
    expect(await sweepOrphanFiles(db, { now: T0 })).toMatchObject({ rewardImages: 1, photosRemoved: 0 })
    expect(files()).toEqual([`${DIR}/a.jpg`, '/docs/reward-images/keep.png'])
  })

  it('runs the photo steps when the reward sweep fails, then reports the failure', async () => {
    await household(db, [])
    put(`${DIR}/old.jpg`, '/docs/reward-images/x.png')
    const broken = Object.create(db) as typeof db
    broken.all = (async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM rewards')) throw new Error('rewards locked')
      return db.all(sql, params as never)
    }) as typeof db.all
    await expect(sweepOrphanFiles(broken, { now: T0 })).rejects.toThrow('rewards locked')
    expect(files()).toEqual(['/docs/reward-images/x.png', `${TRASH}/${trashStamp(T0)}/old.jpg`].sort())
  })
})

describe('erase all data and photo files', () => {
  it('deletes photos/ and photos-trash/ and clears the pending flag', async () => {
    await household(db, ['a.jpg'])
    put(`${DIR}/a.jpg`, `${TRASH}/${trashStamp(T0)}/b.jpg`)
    const result = await eraseAll(db, { sweepCaches: eraseLocalFiles })
    expect(result.cachesSwept).toBe(true)
    expect(files()).toEqual([])
    expect(fs.dirs.has(DIR) || fs.dirs.has(TRASH)).toBe(false)
    expect(await db.get(`SELECT value FROM kv WHERE key = ?`, [KV_KEYS.fileErasePending])).toBeNull()
  })

  it('when the files cannot be deleted, the next launch deletes them (not trash) and clears the flag', async () => {
    await household(db, ['a.jpg'])
    put(`${DIR}/a.jpg`, `${TRASH}/${trashStamp(T0)}/b.jpg`, '/cache/openslate-backup-2026-12-01.json')
    fs.failDirDelete.add(DIR)
    const result = await eraseAll(db, { sweepCaches: eraseLocalFiles })
    expect(result.cachesSwept).toBe(false)
    expect(await db.get(`SELECT value FROM kv WHERE key = ?`, [KV_KEYS.fileErasePending])).toEqual({ value: '1' })
    expect(files()).toEqual([`${DIR}/a.jpg`])

    // Next launch: a new household was set up and already has a photo.
    resetMediaSessionForTests()
    fs.failDirDelete.clear()
    await household(db, ['new.jpg'])
    put(`${DIR}/new.jpg`, '/cache/openslate-backup-2026-12-02.json')
    expect(await sweepOrphanFiles(db, { now: T0 })).toMatchObject({ photosRemoved: 1 })
    expect(files()).toEqual([`${DIR}/new.jpg`])
    expect(fs.dirs.has(TRASH)).toBe(false)
    expect(await db.get(`SELECT value FROM kv WHERE key = ?`, [KV_KEYS.fileErasePending])).toBeNull()
  })
})
