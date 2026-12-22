import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeFs as fs } from './db/testing/fake-fs'

vi.mock('expo-file-system', async () => (await import('./db/testing/fake-fs')).fakeExpoFileSystem)

const {
  deleteRecipeImageFile,
  deleteRecipeImagesFolder,
  deleteUnreferencedRecipeImages,
  recipeImageUri,
  recoverRecipeImagesFromTrash,
  resetRecipeImageSessionForTests,
  storeRecipeImage,
  sweepOrphanRecipeImages,
  trashRecipeImageFile,
  trashRecipeImageValue,
  trashRecipeImageValueIfUnused,
} = await import('./recipe-image-files')
const { trashStamp } = await import('./media-files')
const { runMigrations } = await import('./db/migrations')
const { openNodeDriver } = await import('./db/testing/node-driver')

const DIR = '/docs/recipe-images'
const TRASH = '/docs/photos-trash'
const T0 = new Date('2026-12-01T10:00:00.000Z')
const T1 = new Date('2026-12-03T10:00:00.000Z')
const files = () => [...fs.files.keys()].sort()
const put = (uri: string, size = 5) => {
  fs.files.set(uri, size)
  let p = uri.slice(0, uri.lastIndexOf('/'))
  while (p) {
    fs.dirs.add(p)
    p = p.slice(0, p.lastIndexOf('/'))
  }
}

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  fs.reset()
  resetRecipeImageSessionForTests()
  db = openNodeDriver()
  await runMigrations(db)
  await db.run(`INSERT INTO households (id, name) VALUES ('h1', 'Home')`)
})
afterEach(() => db.close())

const addRecipe = (id: string, imageUrl: string | null) =>
  db.run(`INSERT INTO recipes (id, household_id, title, image_url) VALUES (?, 'h1', ?, ?)`, [id, `Recipe ${id}`, imageUrl])

describe('storeRecipeImage', () => {
  it('copies into recipe-images/ and creates the folder', () => {
    fs.files.set('/cache/shrunk.jpg', 1000)
    expect(storeRecipeImage('/cache/shrunk.jpg', 'abc.jpg')).toBe('abc.jpg')
    expect(fs.files.has(`${DIR}/abc.jpg`)).toBe(true)
    expect(fs.dirs.has(DIR)).toBe(true)
    expect(fs.files.has('/cache/shrunk.jpg')).toBe(true) // the caller removes its own temporary copy
  })

  it('deletes a copy over the stored size cap and says why', () => {
    fs.files.set('/cache/big.jpg', 7 * 1024 * 1024)
    expect(() => storeRecipeImage('/cache/big.jpg', 'big.jpg')).toThrow(/larger than 6 MB/)
    expect(fs.files.has(`${DIR}/big.jpg`)).toBe(false)
  })

  it('refuses unsafe names before touching the file system', () => {
    fs.files.set('/cache/x.jpg', 10)
    expect(() => storeRecipeImage('/cache/x.jpg', '../x.jpg')).toThrow()
    expect(() => storeRecipeImage('/cache/x.jpg', 'x.txt')).toThrow()
    expect(fs.files.size).toBe(1)
  })
})

describe('recipeImageUri', () => {
  it('resolves an existing file and returns null for a missing or unsafe one', () => {
    put(`${DIR}/a.jpg`)
    expect(recipeImageUri('a.jpg')).toBe(`${DIR}/a.jpg`)
    expect(recipeImageUri('gone.jpg')).toBeNull()
    expect(recipeImageUri('../a.jpg')).toBeNull()
  })
})

describe('deleteRecipeImageFile and the trash', () => {
  it('deletes one file by name; missing or unsafe names are not an error', () => {
    put(`${DIR}/a.jpg`)
    expect(deleteRecipeImageFile('a.jpg')).toBe(true)
    expect(deleteRecipeImageFile('a.jpg')).toBe(true)
    expect(deleteRecipeImageFile('../a.jpg')).toBe(false)
    expect(files()).toEqual([])
  })

  it('trashes a replaced or removed picture into photos-trash/<stamp>/recipe-images/', () => {
    put(`${DIR}/a.jpg`)
    put(`${DIR}/b.jpg`)
    expect(trashRecipeImageFile('a.jpg', T0)).toBe(true)
    expect(files()).toEqual([`${DIR}/b.jpg`, `${TRASH}/${trashStamp(T0)}/recipe-images/a.jpg`].sort())
  })

  it('trashRecipeImageValue acts only on a file: value and never throws', () => {
    put(`${DIR}/a.jpg`)
    trashRecipeImageValue(null, T0)
    trashRecipeImageValue('icon:star', T0)
    trashRecipeImageValue('https://x.test/a.jpg', T0)
    trashRecipeImageValue('file:../a.jpg', T0)
    expect(files()).toEqual([`${DIR}/a.jpg`])
    fs.failMove.add('a.jpg')
    expect(() => trashRecipeImageValue('file:a.jpg', T0)).not.toThrow()
    expect(files()).toEqual([`${DIR}/a.jpg`])
    fs.failMove.clear()
    trashRecipeImageValue('file:a.jpg', T0)
    expect(files()).toEqual([`${TRASH}/${trashStamp(T0)}/recipe-images/a.jpg`])
  })

  it('a file that is already gone counts as trashed', () => {
    expect(trashRecipeImageFile('gone.jpg', T0)).toBe(true)
  })
})

describe('deleteRecipeImagesFolder', () => {
  it('deletes the folder, and does nothing when it does not exist', () => {
    deleteRecipeImagesFolder()
    put(`${DIR}/a.jpg`)
    deleteRecipeImagesFolder()
    expect(files()).toEqual([])
    expect(fs.dirs.has(DIR)).toBe(false)
  })

  it('throws when the folder cannot be deleted', () => {
    put(`${DIR}/a.jpg`)
    fs.failDirDelete.add(DIR)
    expect(() => deleteRecipeImagesFolder()).toThrow()
  })
})

describe('sweepOrphanRecipeImages', () => {
  it('moves pictures no recipe names to the trash and keeps the ones a recipe names', async () => {
    await addRecipe('r1', 'file:keep.jpg')
    await addRecipe('r2', 'icon:star')
    await addRecipe('r3', null)
    put(`${DIR}/keep.jpg`)
    put(`${DIR}/orphan.jpg`)
    expect(await sweepOrphanRecipeImages(db, { now: T0 })).toBe(1)
    expect(files()).toEqual([`${TRASH}/${trashStamp(T0)}/recipe-images/orphan.jpg`, `${DIR}/keep.jpg`].sort())
  })

  it('keeps a picture whose recipe value has leading or trailing spaces, as the parse reads it', async () => {
    await addRecipe('r1', ' file:keep.jpg ')
    put(`${DIR}/keep.jpg`)
    expect(await sweepOrphanRecipeImages(db, { now: T0 })).toBe(0)
    expect(files()).toEqual([`${DIR}/keep.jpg`])
  })

  it('compares names without case', async () => {
    await addRecipe('r1', 'file:Keep.JPG')
    put(`${DIR}/keep.jpg`)
    expect(await sweepOrphanRecipeImages(db, { now: T0 })).toBe(0)
  })

  it('keeps a picture this session just stored, before its recipe is saved', async () => {
    fs.files.set('/cache/new.jpg', 100)
    storeRecipeImage('/cache/new.jpg', 'new.jpg')
    expect(await sweepOrphanRecipeImages(db, { now: T0 })).toBe(0)
    expect(fs.files.has(`${DIR}/new.jpg`)).toBe(true)
  })

  it('does nothing without the folder, moves nothing when the recipes cannot be read, and never deletes', async () => {
    expect(await sweepOrphanRecipeImages(db, { now: T0 })).toBe(0)
    put(`${DIR}/a.jpg`)
    const broken = Object.create(db) as typeof db
    broken.all = (async () => {
      throw new Error('locked')
    }) as typeof db.all
    await expect(sweepOrphanRecipeImages(broken, { now: T0 })).rejects.toThrow('locked')
    expect(files()).toEqual([`${DIR}/a.jpg`])
  })

  it('leaves a file it cannot move for the next sweep', async () => {
    put(`${DIR}/a.jpg`)
    fs.failMove.add('a.jpg')
    expect(await sweepOrphanRecipeImages(db, { now: T0 })).toBe(0)
    fs.failMove.clear()
    expect(await sweepOrphanRecipeImages(db, { now: T0 })).toBe(1)
  })
})

describe('trashRecipeImageValueIfUnused', () => {
  it('trashes the old picture once no recipe names it', async () => {
    await addRecipe('r1', 'file:new.jpg')
    put(`${DIR}/old.jpg`)
    await trashRecipeImageValueIfUnused(db, 'file:old.jpg', T0)
    expect(files()).toEqual([`${TRASH}/${trashStamp(T0)}/recipe-images/old.jpg`])
  })

  it('keeps it while another recipe still names it, whatever the case or spacing', async () => {
    await addRecipe('r1', ' file:Shared.JPG')
    put(`${DIR}/shared.jpg`)
    await trashRecipeImageValueIfUnused(db, 'file:shared.jpg', T0)
    expect(files()).toEqual([`${DIR}/shared.jpg`])
  })

  it('does nothing for a value that is not a file, and keeps the file when the recipes cannot be read', async () => {
    put(`${DIR}/a.jpg`)
    await trashRecipeImageValueIfUnused(db, null, T0)
    await trashRecipeImageValueIfUnused(db, 'https://x.test/a.jpg', T0)
    const broken = Object.create(db) as typeof db
    broken.all = (async () => {
      throw new Error('locked')
    }) as typeof db.all
    await expect(trashRecipeImageValueIfUnused(broken, 'file:a.jpg', T0)).resolves.toBeUndefined()
    expect(files()).toEqual([`${DIR}/a.jpg`])
  })
})

describe('recoverRecipeImagesFromTrash', () => {
  it('moves back a trashed picture a recipe names, the newest copy first, and leaves the rest', async () => {
    await addRecipe('r1', 'file:a.jpg')
    put(`${TRASH}/${trashStamp(T0)}/recipe-images/a.jpg`, 1)
    put(`${TRASH}/${trashStamp(T1)}/recipe-images/a.jpg`, 2)
    put(`${TRASH}/${trashStamp(T0)}/recipe-images/other.jpg`)
    expect(await recoverRecipeImagesFromTrash(db)).toBe(1)
    expect(fs.files.get(`${DIR}/a.jpg`)).toBe(2)
    expect(fs.files.has(`${TRASH}/${trashStamp(T0)}/recipe-images/other.jpg`)).toBe(true)
  })

  it('does nothing for a picture already in place, without a trash, or for photos in the trash', async () => {
    await addRecipe('r1', 'file:a.jpg')
    expect(await recoverRecipeImagesFromTrash(db)).toBe(0)
    put(`${DIR}/a.jpg`)
    put(`${TRASH}/${trashStamp(T0)}/recipe-images/a.jpg`)
    expect(await recoverRecipeImagesFromTrash(db)).toBe(0)
    put(`${TRASH}/${trashStamp(T0)}/a.jpg`) // a photo-trash file of the same name is not a recipe picture
    fs.files.delete(`${DIR}/a.jpg`)
    expect(await recoverRecipeImagesFromTrash(db)).toBe(1)
    expect(fs.files.has(`${TRASH}/${trashStamp(T0)}/a.jpg`)).toBe(true)
  })
})

describe('deleteUnreferencedRecipeImages', () => {
  const ERASE = T0.getTime()

  it('deletes only unreferenced pictures older than the erase', async () => {
    await addRecipe('r1', 'file:keep.jpg')
    for (const n of ['keep.jpg', 'old.jpg', 'new.jpg']) put(`${DIR}/${n}`)
    fs.mtimes.set(`${DIR}/keep.jpg`, ERASE - 1000)
    fs.mtimes.set(`${DIR}/old.jpg`, ERASE - 1000)
    fs.mtimes.set(`${DIR}/new.jpg`, ERASE + 1000)
    expect(await deleteUnreferencedRecipeImages(db, ERASE)).toBe(1)
    expect(files()).toEqual([`${DIR}/keep.jpg`, `${DIR}/new.jpg`])
  })

  it('reports a file it could not delete', async () => {
    put(`${DIR}/old.jpg`)
    fs.failDelete.add('old.jpg')
    await expect(deleteUnreferencedRecipeImages(db, ERASE)).rejects.toThrow(/could not be deleted/)
  })
})
