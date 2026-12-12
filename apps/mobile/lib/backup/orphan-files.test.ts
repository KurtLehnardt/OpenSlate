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

const { sweepOrphanFiles, ERASE_FILE_ATTEMPTS } = await import('./orphan-files')
const { eraseLocalFiles } = await import('./erase-files')
const { eraseAll, exportJson, importBackup } = await import('../db/backup')
const { KV_KEYS } = await import('../db/kv-keys')
const { runMigrations } = await import('../db/migrations')
const { openNodeDriver } = await import('../db/testing/node-driver')
const { resetMediaSessionForTests, trashStamp, MEDIA_TRASH_DAYS } = await import('../media-files')
const { resetRecipeImageSessionForTests } = await import('../recipe-image-files')
const { tryStartBackupJob, endBackupJob } = await import('./busy')
const { PROCESS_STARTED_AT } = await import('./cache-files')
const { tryAcquireImportLock, releaseImportLock } = await import('../photo-import-lock')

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
  resetRecipeImageSessionForTests()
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

async function recipePictures(d: typeof db, ...files: string[]) {
  for (const [i, f] of files.entries()) {
    await d.run(`INSERT INTO recipes (id, household_id, title, image_url) VALUES (?, 'h1', ?, ?)`, [`rc${i}`, `Recipe ${i}`, `file:${f}`])
  }
}

/** A backup of a household with these recipe pictures, written by another database. */
async function backupWithRecipePictures(...files: string[]) {
  const src = openNodeDriver()
  try {
    await runMigrations(src)
    await household(src, [])
    await recipePictures(src, ...files)
    return await exportJson(src)
  } finally {
    src.close()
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
  const flag = async () => (await db.get<{ value: string }>(`SELECT value FROM kv WHERE key = ?`, [KV_KEYS.fileErasePending]))?.value ?? null
  const ERASE = new Date('2026-12-05T08:00:00.000Z')
  const LATER = new Date(ERASE.getTime() + DAY)

  /** Photos on the device from before the erase. */
  function oldPhotos(...names: string[]) {
    for (const n of names) {
      put(`${DIR}/${n}`)
      fs.mtimes.set(`${DIR}/${n}`, ERASE.getTime() - DAY)
    }
  }

  it('deletes photos/ and photos-trash/ and clears the pending flag', async () => {
    await household(db, ['a.jpg'])
    put(`${DIR}/a.jpg`, `${TRASH}/${trashStamp(T0)}/b.jpg`)
    const result = await eraseAll(db, { sweepCaches: eraseLocalFiles, now: ERASE })
    expect(result.cachesSwept).toBe(true)
    expect(files()).toEqual([])
    expect(fs.dirs.has(DIR) || fs.dirs.has(TRASH)).toBe(false)
    expect(await flag()).toBeNull()
  })

  it('when the files cannot be deleted, the next launch deletes the ones from before the erase and clears the flag', async () => {
    await household(db, ['a.jpg'])
    oldPhotos('a.jpg')
    put(`${TRASH}/${trashStamp(T0)}/b.jpg`, '/cache/openslate-backup-2026-12-01.json')
    fs.failDirDelete.add(DIR)
    const result = await eraseAll(db, { sweepCaches: eraseLocalFiles, now: ERASE })
    expect(result.cachesSwept).toBe(false)
    expect(JSON.parse((await flag())!)).toEqual({ at: ERASE.toISOString(), attempts: 0 })
    expect(files()).toEqual([`${DIR}/a.jpg`])

    // Next launch: a new household was set up and already has a photo.
    resetMediaSessionForTests()
    fs.failDirDelete.clear()
    await household(db, ['new.jpg'])
    put(`${DIR}/new.jpg`)
    fs.mtimes.set(`${DIR}/new.jpg`, LATER.getTime())
    expect(await sweepOrphanFiles(db, { now: LATER, mode: 'launch' })).toMatchObject({ photosErased: 1, photosRemoved: 0 })
    expect(files()).toEqual([`${DIR}/new.jpg`])
    expect(await flag()).toBeNull()
  })

  it('a restore never finishes an erase: with the flag stuck, photos the restored backup does not name go to the trash', async () => {
    // The critic's probe: an erase whose file deletion keeps failing...
    oldPhotos('stuck.jpg')
    fs.failDelete.add('stuck.jpg')
    await eraseAll(db, { sweepCaches: eraseLocalFiles, now: ERASE })
    expect(await flag()).not.toBeNull()
    // ...then the family sets up again and adds photos...
    resetMediaSessionForTests()
    await household(db, ['n1.jpg', 'n2.jpg'])
    for (const n of ['n1.jpg', 'n2.jpg']) {
      put(`${DIR}/${n}`)
      fs.mtimes.set(`${DIR}/${n}`, LATER.getTime())
    }
    // ...then restores an older backup that names only n1.
    await importBackup(db, await backupWith(['n1.jpg']))
    const at = new Date(LATER.getTime() + DAY)
    const result = await sweepOrphanFiles(db, { now: at, mode: 'restore' })
    expect(result).toMatchObject({ photosErased: 0, photosRemoved: 2 })
    expect(files()).toEqual([`${DIR}/n1.jpg`, `${TRASH}/${trashStamp(at)}/n2.jpg`, `${TRASH}/${trashStamp(at)}/stuck.jpg`].sort())
    expect(JSON.parse((await flag())!)).toMatchObject({ attempts: 0 }) // left for the launch

    // The next launch deletes only what predates the erase; n2 stays in the trash.
    fs.failDelete.clear()
    resetMediaSessionForTests()
    const launch = await sweepOrphanFiles(db, { now: new Date(at.getTime() + 1000), mode: 'launch' })
    expect(launch.photosErased).toBe(0) // stuck.jpg sits in a trash folder made after the erase
    expect(files()).toEqual([`${DIR}/n1.jpg`, `${TRASH}/${trashStamp(at)}/n2.jpg`, `${TRASH}/${trashStamp(at)}/stuck.jpg`].sort())
    expect(await flag()).toBeNull()
  })

  it(`a file that cannot be deleted: each launch counts an attempt, leaves it in place, and gives up (logged) after 3`, async () => {
    oldPhotos('stuck.jpg', 'ok.jpg')
    fs.failDelete.add('stuck.jpg')
    await eraseAll(db, { sweepCaches: eraseLocalFiles, now: ERASE })
    const log = vi.fn()
    for (const attempts of [1, 2]) {
      await expect(sweepOrphanFiles(db, { now: LATER, mode: 'launch', log })).rejects.toThrow(/could not be deleted/)
      expect(JSON.parse((await flag())!)).toEqual({ at: ERASE.toISOString(), attempts })
      // Not moved to a newer trash folder, where the erase could no longer reach it.
      expect(files()).toEqual([`${DIR}/stuck.jpg`])
    }
    expect(log).not.toHaveBeenCalled()
    await expect(sweepOrphanFiles(db, { now: LATER, mode: 'launch', log })).rejects.toThrow(/could not be deleted/)
    expect(await flag()).toBeNull()
    expect(log).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ attempts: 3, gaveUp: true }))
    // From now on it is an ordinary unreferenced file: trashed, then purged after 30 days.
    fs.failDelete.clear()
    expect(await sweepOrphanFiles(db, { now: LATER, mode: 'launch', log })).toMatchObject({ photosRemoved: 1 })
  })

  it('an unreadable flag is dropped and logged, and nothing is deleted', async () => {
    oldPhotos('a.jpg')
    await db.run(`INSERT INTO kv (key, value) VALUES (?, '1')`, [KV_KEYS.fileErasePending])
    const log = vi.fn()
    expect(await sweepOrphanFiles(db, { now: LATER, mode: 'launch', log })).toMatchObject({ photosErased: 0, photosRemoved: 1 })
    expect(files()).toEqual([`${TRASH}/${trashStamp(LATER)}/a.jpg`])
    expect(await flag()).toBeNull()
    expect(log).toHaveBeenCalledOnce()
  })

  it('without a mode the sweep is a restore sweep and ignores the flag', async () => {
    oldPhotos('a.jpg')
    await eraseAll(db, { now: ERASE }) // no file sweeper: the flag stays
    expect(await sweepOrphanFiles(db, { now: LATER })).toMatchObject({ photosErased: 0, photosRemoved: 1 })
    expect(await flag()).not.toBeNull()
  })

  it('every launch removes a restore staging folder a killed restore left; a restore sweep never does', async () => {
    put('/cache/openslate-restore-staging/photos/a.jpg')
    await sweepOrphanFiles(db, { now: LATER })
    expect(files()).toEqual(['/cache/openslate-restore-staging/photos/a.jpg'])
    await sweepOrphanFiles(db, { now: LATER, mode: 'launch' })
    expect(files()).toEqual([])
    expect(fs.dirs.has('/cache/openslate-restore-staging')).toBe(false)
  })
})

describe('recipe pictures and restore', () => {
  const RDIR = '/docs/recipe-images'

  it('restoring an older backup moves unnamed recipe pictures to the trash; restoring the newer one brings them back', async () => {
    const older = await backupWithRecipePictures('a.jpg')
    const newer = await backupWithRecipePictures('a.jpg', 'b.jpg')
    await importBackup(db, newer)
    put(`${RDIR}/a.jpg`, `${RDIR}/b.jpg`)

    await importBackup(db, older)
    expect(await sweepOrphanFiles(db, { now: T0 })).toMatchObject({ recipeImagesRemoved: 1, recipeImagesRecovered: 0 })
    const stamp = trashStamp(T0)
    expect(files()).toEqual([`${RDIR}/a.jpg`, `${TRASH}/${stamp}/recipe-images/b.jpg`].sort())

    await importBackup(db, newer)
    expect(await sweepOrphanFiles(db, { now: new Date(T0.getTime() + 10 * DAY) })).toMatchObject({
      recipeImagesRecovered: 1,
      recipeImagesRemoved: 0,
    })
    expect(files()).toEqual([`${RDIR}/a.jpg`, `${RDIR}/b.jpg`])
  })

  it('the trash purge deletes a trashed recipe picture with its folder only after the trash period', async () => {
    await household(db, [])
    put(`${RDIR}/old.jpg`)
    await sweepOrphanFiles(db, { now: T0 })
    expect(files()).toEqual([`${TRASH}/${trashStamp(T0)}/recipe-images/old.jpg`])
    await sweepOrphanFiles(db, { now: new Date(T0.getTime() + (MEDIA_TRASH_DAYS - 1) * DAY) })
    expect(files()).toHaveLength(1)
    expect(await sweepOrphanFiles(db, { now: new Date(T0.getTime() + MEDIA_TRASH_DAYS * DAY) })).toMatchObject({ trashPurged: 1 })
    expect(files()).toEqual([])
  })

  it('a recipe picture and a photo trashed in the same sweep do not disturb each other', async () => {
    await household(db, [])
    put(`${DIR}/p.jpg`, `${RDIR}/r.jpg`)
    expect(await sweepOrphanFiles(db, { now: T0 })).toMatchObject({ photosRemoved: 1, recipeImagesRemoved: 1 })
    const stamp = trashStamp(T0)
    expect(files()).toEqual([`${TRASH}/${stamp}/p.jpg`, `${TRASH}/${stamp}/recipe-images/r.jpg`])
    // Photo recovery does not pick up the recipe picture's folder.
    expect(await sweepOrphanFiles(db, { now: T0 })).toMatchObject({ photosRecovered: 0, recipeImagesRecovered: 0 })
  })

  it('a failing recipe sweep does not stop the photo steps, and is then reported', async () => {
    await household(db, [])
    put(`${DIR}/old.jpg`, `${RDIR}/x.jpg`)
    const broken = Object.create(db) as typeof db
    broken.all = (async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM recipes')) throw new Error('recipes locked')
      return db.all(sql, params as never)
    }) as typeof db.all
    await expect(sweepOrphanFiles(broken, { now: T0 })).rejects.toThrow('recipes locked')
    expect(files()).toEqual([`${RDIR}/x.jpg`, `${TRASH}/${trashStamp(T0)}/old.jpg`].sort())
  })

  it('Erase all data deletes the recipe-images folder and the trashed recipe pictures', async () => {
    await household(db, [])
    await recipePictures(db, 'a.jpg')
    put(`${RDIR}/a.jpg`, `${TRASH}/${trashStamp(T0)}/recipe-images/b.jpg`)
    await eraseAll(db, { sweepCaches: eraseLocalFiles, now: T0 })
    expect(files()).toEqual([])
    expect(fs.dirs.has(RDIR) || fs.dirs.has(TRASH)).toBe(false)
  })

  it('an erase whose files could not be deleted: the next launch deletes the old recipe pictures, keeps the new one', async () => {
    const ERASE = new Date('2026-12-05T08:00:00.000Z')
    put(`${RDIR}/old.jpg`)
    fs.mtimes.set(`${RDIR}/old.jpg`, ERASE.getTime() - DAY)
    fs.failDirDelete.add(RDIR)
    await eraseAll(db, { sweepCaches: eraseLocalFiles, now: ERASE })
    expect(files()).toEqual([`${RDIR}/old.jpg`])

    fs.failDirDelete.clear()
    resetMediaSessionForTests()
    resetRecipeImageSessionForTests()
    await household(db, [])
    await recipePictures(db, 'new.jpg')
    put(`${RDIR}/new.jpg`)
    fs.mtimes.set(`${RDIR}/new.jpg`, ERASE.getTime() + DAY)
    const result = await sweepOrphanFiles(db, { now: new Date(ERASE.getTime() + DAY), mode: 'launch' })
    expect(result.photosErased).toBe(1)
    expect(files()).toEqual([`${RDIR}/new.jpg`])
  })
})

describe('launch after a killed restore of a backup with photos', () => {
  const STAGE = '/cache/openslate-restore-staging'
  const MARK = `${STAGE}/.complete`
  const LATER = new Date('2026-12-06T08:00:00.000Z')

  it('killed after the commit, before placement: the next launch places the files the rows name, then clears staging', async () => {
    // The database was committed (rows name a.jpg, B.png and the reward r.png); the files are still staged.
    await household(db, ['a.jpg', 'B.png'], 'r.png')
    put(`${STAGE}/photos/a.jpg`, `${STAGE}/photos/b.png`, `${STAGE}/photos/stray.jpg`, `${STAGE}/reward-images/r.png`, MARK)
    const result = await sweepOrphanFiles(db, { now: LATER, mode: 'launch' })
    expect(result).toMatchObject({ stagedPlaced: 3, photosRemoved: 0 })
    expect(files()).toEqual([`${DIR}/B.png`, `${DIR}/a.jpg`, '/docs/reward-images/r.png'])
    expect(fs.dirs.has(STAGE)).toBe(false)
  })

  it('places a staged recipe picture a recipe names, under the name the row holds, and not a stray one', async () => {
    await household(db, [])
    await recipePictures(db, 'Dish.jpg')
    put(`${STAGE}/recipe-images/dish.jpg`, `${STAGE}/recipe-images/stray.jpg`, `${STAGE}/photos/dish.jpg`, MARK)
    const result = await sweepOrphanFiles(db, { now: LATER, mode: 'launch' })
    expect(result).toMatchObject({ stagedPlaced: 1, recipeImagesRemoved: 0 })
    expect(files()).toEqual(['/docs/recipe-images/Dish.jpg'])
  })

  it('an extraction that never finished (no marker) places nothing; the staging folder is removed', async () => {
    await household(db, ['a.jpg'])
    put(`${STAGE}/photos/a.jpg`)
    expect(await sweepOrphanFiles(db, { now: LATER, mode: 'launch' })).toMatchObject({ stagedPlaced: 0 })
    expect(files()).toEqual([])
    expect(fs.dirs.has(STAGE)).toBe(false)
  })

  it('a file already in place is kept, and a staged file that cannot be moved keeps the staging folder for the next launch', async () => {
    await household(db, ['a.jpg', 'b.jpg'])
    put(`${DIR}/a.jpg`, `${STAGE}/photos/a.jpg`, `${STAGE}/photos/b.jpg`, MARK)
    fs.failMove.add('b.jpg')
    await expect(sweepOrphanFiles(db, { now: LATER, mode: 'launch' })).rejects.toThrow(/could not be moved/)
    expect(fs.files.has(`${STAGE}/photos/b.jpg`)).toBe(true)
    fs.failMove.clear()
    expect(await sweepOrphanFiles(db, { now: LATER, mode: 'launch' })).toMatchObject({ stagedPlaced: 1 })
    expect(files()).toEqual([`${DIR}/a.jpg`, `${DIR}/b.jpg`])
  })

  it('a staged file that never moves is deleted with the staging folder after ERASE_FILE_ATTEMPTS launches, and logged', async () => {
    await household(db, ['b.jpg'])
    put(`${STAGE}/photos/b.jpg`, MARK)
    fs.failMove.add('b.jpg')
    const log = vi.fn()
    for (let i = 1; i < ERASE_FILE_ATTEMPTS; i++) {
      await expect(sweepOrphanFiles(db, { now: LATER, mode: 'launch', log })).rejects.toThrow(/could not be moved/)
      expect(fs.files.has(`${STAGE}/photos/b.jpg`)).toBe(true)
    }
    await expect(sweepOrphanFiles(db, { now: LATER, mode: 'launch', log })).rejects.toThrow(/could not be moved/)
    expect(fs.dirs.has(STAGE)).toBe(false)
    expect(files()).toEqual([])
    expect(log).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ step: 'restore-staging', gaveUp: true }))
    expect(await db.get('SELECT value FROM kv WHERE key = ?', [KV_KEYS.restoreStagingAttempts])).toBeNull()
  })

  it('deletes share, picker and Inbox copies from earlier launches, never newer ones, and nothing while a flow or import runs', async () => {
    const old = ['/cache/openslate-backup-2026-12-01-with-photos.tar', '/cache/DocumentPicker/x.tar']
    const fresh = '/cache/DocumentPicker/in-use.json'
    put(...old, fresh)
    fs.mtimes.set(fresh, PROCESS_STARTED_AT + 1)
    put(`${STAGE}/photos/a.jpg`)

    for (const [take, drop] of [
      [() => tryStartBackupJob('restore'), () => endBackupJob('restore')],
      [tryAcquireImportLock, releaseImportLock],
    ] as const) {
      expect(take()).toBe(true)
      try {
        expect(await sweepOrphanFiles(db, { now: LATER, mode: 'launch' })).toMatchObject({ cacheFilesSwept: 0 })
        expect(files()).toEqual([...old, fresh, `${STAGE}/photos/a.jpg`].sort())
      } finally {
        drop()
      }
    }

    expect(await sweepOrphanFiles(db, { now: LATER, mode: 'launch' })).toMatchObject({ cacheFilesSwept: 2 })
    expect(files()).toEqual([fresh])
  })
})
