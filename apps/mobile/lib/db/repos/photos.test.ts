/**
 * Albums and media repositories (schema v5) on real SQL: CRUD, household
 * checks, ordering, covers, the album delete options, and the post-commit
 * release of deleted files (the same queue rewards use).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../migrations'
import { createRepos } from './index'
import { openNodeDriver } from '../testing/node-driver'
import { subscribe } from '../bus'
import { MAX_MEDIA_ITEMS } from '../../media'
import type { MediaCreate, Repos } from './types'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))

let db: ReturnType<typeof openNodeDriver>
let repos: Repos
let released: string[]

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  released = []
  repos = createRepos(db, { releaseMediaFile: (n) => void released.push(n) })
  await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home');`)
})
afterEach(() => db.close())

let seq = 0
const photo = (over: Partial<MediaCreate> = {}) =>
  repos.media.create({ household_id: 'h1', file_name: `p${++seq}.jpg`, width: 4032, height: 3024, ...over })

const changeLog = () => db.all<{ table_name: string; row_id: string; op: string }>('SELECT table_name, row_id, op FROM change_log ORDER BY seq')

describe('albums', () => {
  it('creates albums last in order, renames, marks for the screensaver and reorders', async () => {
    const a = await repos.albums.create({ household_id: 'h1', title: 'Summer' })
    const b = await repos.albums.create({ household_id: 'h1', title: 'Winter', is_screensaver: true })
    expect(a).toMatchObject({ title: 'Summer', is_screensaver: false, sort_order: 0, cover_media_id: null })
    expect(b).toMatchObject({ is_screensaver: true, sort_order: 1 })
    expect(await repos.albums.update(a.id, { title: 'Summer 2026', is_screensaver: true })).toMatchObject({
      title: 'Summer 2026',
      is_screensaver: true,
    })
    expect(await repos.albums.update('nope', { title: 'x' })).toBeNull()
    await repos.albums.reorder('h1', [b.id])
    expect((await repos.albums.list('h1')).map((x) => x.title)).toEqual(['Winter', 'Summer 2026'])
    await expect(repos.albums.reorder('h1', [a.id, a.id])).rejects.toThrow(/duplicate/)
  })

  it('lists counts and covers: the chosen cover, else the first photo in album order, else null', async () => {
    const a = await repos.albums.create({ household_id: 'h1', title: 'A' })
    const empty = await repos.albums.create({ household_id: 'h1', title: 'Empty' })
    const v = await photo({ album_id: a.id, type: 'video', file_name: 'v.mov', duration_seconds: 12 })
    const p1 = await photo({ album_id: a.id })
    const p2 = await photo({ album_id: a.id })
    const listed = await repos.albums.list('h1')
    let first = listed[0]
    const second = listed[1]
    expect(first).toMatchObject({ id: a.id, mediaCount: 3 })
    expect(first.cover?.id).toBe(p1.id) // the first photo, ahead of an earlier video
    expect(second).toMatchObject({ id: empty.id, mediaCount: 0, cover: null })

    expect(await repos.albums.setCover(a.id, p2.id)).toMatchObject({ cover_media_id: p2.id })
    ;[first] = await repos.albums.list('h1')
    expect(first.cover?.id).toBe(p2.id)
    await repos.albums.setCover(a.id, null)
    ;[first] = await repos.albums.list('h1')
    expect(first.cover?.id).toBe(p1.id)
    expect(v.type).toBe('video')
  })

  it('setCover refuses an item from another album or none, and is null for an unknown album', async () => {
    const a = await repos.albums.create({ household_id: 'h1', title: 'A' })
    const b = await repos.albums.create({ household_id: 'h1', title: 'B' })
    const inB = await photo({ album_id: b.id })
    const loose = await photo()
    await expect(repos.albums.setCover(a.id, inB.id)).rejects.toThrow(/not in this album/)
    await expect(repos.albums.setCover(a.id, loose.id)).rejects.toThrow(/not in this album/)
    await expect(repos.albums.setCover(a.id, 'nope')).rejects.toThrow(/not in this album/)
    expect(await repos.albums.setCover('nope', null)).toBeNull()
    expect((await repos.albums.get(a.id))?.cover_media_id).toBeNull()
  })

  it('deleting an album keeps its items, in no album, and releases no file', async () => {
    const a = await repos.albums.create({ household_id: 'h1', title: 'A' })
    const p = await photo({ album_id: a.id })
    await repos.albums.setCover(a.id, p.id)
    expect(await repos.albums.remove(a.id)).toBe(true)
    expect(await repos.media.get(p.id)).toMatchObject({ album_id: null })
    expect(released).toEqual([])
    expect(await repos.albums.remove(a.id)).toBe(false)
  })

  it('deleting an album with deleteMedia deletes its items and releases their files after the commit', async () => {
    const a = await repos.albums.create({ household_id: 'h1', title: 'A' })
    const other = await repos.albums.create({ household_id: 'h1', title: 'B' })
    const p1 = await photo({ album_id: a.id })
    const p2 = await photo({ album_id: a.id })
    const keep = await photo({ album_id: other.id })
    await repos.albums.setCover(a.id, p1.id)
    await db.run('DELETE FROM change_log')
    expect(await repos.albums.remove(a.id, { deleteMedia: true })).toBe(true)
    expect(released.sort()).toEqual([p1.file_name, p2.file_name].sort())
    expect(await repos.media.list('h1')).toEqual([keep])
    const ops = await changeLog()
    expect(ops).toEqual(
      expect.arrayContaining([
        { table_name: 'media', row_id: p1.id, op: 'D' },
        { table_name: 'media', row_id: p2.id, op: 'D' },
        { table_name: 'albums', row_id: a.id, op: 'D' },
      ])
    )
  })

  it('emits albums and media on writes', async () => {
    const seen: string[] = []
    const off = subscribe((t) => void seen.push(t))
    const a = await repos.albums.create({ household_id: 'h1', title: 'A' })
    await photo({ album_id: a.id })
    await new Promise((r) => setTimeout(r, 0))
    off()
    expect(seen.sort()).toEqual(['albums', 'media'])
  })
})

describe('media', () => {
  it('creates a photo with its size, date and caption, and stores the date as ISO UTC', async () => {
    const p = await photo({ taken_at: '2026-07-04T10:00:00-06:00', caption: 'Fireworks' })
    expect(p).toMatchObject({
      household_id: 'h1',
      album_id: null,
      type: 'photo',
      width: 4032,
      height: 3024,
      duration_seconds: null,
      taken_at: '2026-07-04T16:00:00.000Z',
      caption: 'Fireworks',
      sort_order: 0,
    })
    expect(await photo({ taken_at: new Date('2026-01-01T00:00:00.000Z') })).toMatchObject({ taken_at: '2026-01-01T00:00:00.000Z', sort_order: 1 })
    expect(await repos.media.get('nope')).toBeNull()
  })

  it.each([
    ['../x.jpg', 'photo'],
    ['a/b.jpg', 'photo'],
    ['x.exe', 'photo'],
    ['clip.mov', 'photo'],
    ['still.jpg', 'video'],
    ['', 'photo'],
  ] as const)('refuses file name %j for a %s and writes nothing', async (file_name, type) => {
    await expect(repos.media.create({ household_id: 'h1', file_name, type })).rejects.toThrow(/invalid file name/)
    expect(await db.get('SELECT count(*) AS n FROM media')).toEqual({ n: 0 })
  })

  it('refuses an unknown type, a bad date, an unknown album and an album of another household', async () => {
    await expect(repos.media.create({ household_id: 'h1', file_name: 'a.jpg', type: 'audio' as never })).rejects.toThrow(/unknown type/)
    await expect(photo({ taken_at: 'someday' })).rejects.toThrow(/Invalid taken_at/)
    await expect(photo({ album_id: 'nope' })).rejects.toThrow(/unknown album/)
    // Only possible in a damaged database (the app holds one household), but checked anyway.
    await db.exec(`PRAGMA ignore_check_constraints = ON`)
    await db.run(`INSERT INTO households (id, name, singleton) VALUES ('h2', 'Other', 2)`)
    await db.exec(`PRAGMA ignore_check_constraints = OFF`)
    await db.run(`INSERT INTO albums (id, household_id, title) VALUES ('a2', 'h2', 'Theirs')`)
    await expect(photo({ album_id: 'a2' })).rejects.toThrow(/another household/)
    expect(await db.get('SELECT count(*) AS n FROM media')).toEqual({ n: 0 })
  })

  it('accepts a caption of 500 characters and refuses a longer one on create and update', async () => {
    const p = await photo({ caption: 'c'.repeat(500) })
    expect(p.caption).toHaveLength(500)
    await expect(photo({ caption: 'c'.repeat(501) })).rejects.toThrow(/at most 500 characters/)
    await expect(repos.media.update(p.id, { caption: 'd'.repeat(501) })).rejects.toThrow(/at most 500 characters/)
    expect((await repos.media.get(p.id))?.caption).toHaveLength(500)
  })

  it('refuses the same file twice (two rows never share a file)', async () => {
    await photo({ file_name: 'same.jpg' })
    await expect(photo({ file_name: 'same.jpg' })).rejects.toThrow(/UNIQUE/)
  })

  it(`refuses an item past MAX_MEDIA_ITEMS (${MAX_MEDIA_ITEMS}), the most a backup restores`, async () => {
    await db.run(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO media (id, household_id, file_name) SELECT 'bulk' || i, 'h1', 'bulk' || i || '.jpg' FROM n`,
      [MAX_MEDIA_ITEMS]
    )
    await expect(photo()).rejects.toThrow(/most a backup can hold/)
  })

  it('updates caption, date and size only; null for an unknown id', async () => {
    const p = await photo()
    expect(await repos.media.update(p.id, { caption: 'Hi', taken_at: 0, width: 10 })).toMatchObject({
      caption: 'Hi',
      taken_at: '1970-01-01T00:00:00.000Z',
      width: 10,
      file_name: p.file_name,
    })
    expect(await repos.media.update(p.id, { taken_at: null })).toMatchObject({ taken_at: null })
    expect(await repos.media.update('nope', { caption: 'x' })).toBeNull()
  })

  it('lists one album in hand order, items in no album, or everything newest or oldest first', async () => {
    const a = await repos.albums.create({ household_id: 'h1', title: 'A' })
    const old = await photo({ album_id: a.id, taken_at: '2020-01-01T00:00:00.000Z' })
    const recent = await photo({ album_id: a.id, taken_at: '2026-01-01T00:00:00.000Z' })
    const loose = await photo({ taken_at: '2023-01-01T00:00:00.000Z' })
    const ids = (xs: { id: string }[]) => xs.map((x) => x.id)
    expect(ids(await repos.media.list('h1', { albumId: a.id }))).toEqual([old.id, recent.id])
    expect(ids(await repos.media.list('h1', { albumId: null }))).toEqual([loose.id])
    expect(ids(await repos.media.list('h1'))).toEqual([recent.id, loose.id, old.id])
    expect(ids(await repos.media.list('h1', { order: 'oldest' }))).toEqual([old.id, loose.id, recent.id])
    await repos.media.reorder('h1', a.id, [recent.id])
    expect(ids(await repos.media.list('h1', { albumId: a.id }))).toEqual([recent.id, old.id])
    await expect(repos.media.reorder('h1', a.id, [old.id, old.id])).rejects.toThrow(/duplicate/)
  })

  it('an item without a date sorts by when it was added', async () => {
    const dated = await photo({ taken_at: '2026-06-01T00:00:00.000Z' })
    const undated = await photo()
    await db.run(`UPDATE media SET created_at = '2026-07-01T00:00:00.000Z' WHERE id = ?`, [undated.id])
    expect((await repos.media.list('h1')).map((m) => m.id)).toEqual([undated.id, dated.id])
  })

  it('lists screensaver items: only from albums marked for it', async () => {
    const shown = await repos.albums.create({ household_id: 'h1', title: 'Show', is_screensaver: true })
    const hidden = await repos.albums.create({ household_id: 'h1', title: 'Hide' })
    const p = await photo({ album_id: shown.id })
    await photo({ album_id: hidden.id })
    await photo()
    expect((await repos.media.listScreensaver('h1')).map((m) => m.id)).toEqual([p.id])
    expect((await repos.media.listScreensaver('h1', { order: 'album' })).map((m) => m.id)).toEqual([p.id])
  })

  it('moves items to an album appended in order, clears a cover that left, and to no album', async () => {
    const a = await repos.albums.create({ household_id: 'h1', title: 'A' })
    const b = await repos.albums.create({ household_id: 'h1', title: 'B' })
    const p1 = await photo({ album_id: a.id })
    const p2 = await photo({ album_id: a.id })
    const inB = await photo({ album_id: b.id })
    await repos.albums.setCover(a.id, p2.id)
    expect(await repos.media.moveToAlbum([p2.id, p1.id, 'nope', inB.id], b.id)).toBe(2)
    expect((await repos.media.list('h1', { albumId: b.id })).map((m) => m.id)).toEqual([inB.id, p2.id, p1.id])
    expect((await repos.albums.get(a.id))?.cover_media_id).toBeNull()
    expect(await repos.media.moveToAlbum([p1.id], null)).toBe(1)
    expect(await repos.media.get(p1.id)).toMatchObject({ album_id: null })
    expect(await repos.media.moveToAlbum([], b.id)).toBe(0)
  })

  it('a move into an unknown album or across households changes nothing', async () => {
    const p = await photo()
    await expect(repos.media.moveToAlbum([p.id], 'nope')).rejects.toThrow(/unknown album/)
    await db.exec(`PRAGMA ignore_check_constraints = ON`)
    await db.run(`INSERT INTO households (id, name, singleton) VALUES ('h2', 'Other', 2)`)
    await db.exec(`PRAGMA ignore_check_constraints = OFF`)
    await db.run(`INSERT INTO albums (id, household_id, title) VALUES ('a2', 'h2', 'Theirs')`)
    await expect(repos.media.moveToAlbum([p.id], 'a2')).rejects.toThrow(/different households/)
    expect(await repos.media.get(p.id)).toMatchObject({ album_id: null })
  })
})

describe('deleting media releases files after the commit', () => {
  it('remove and removeMany delete rows, null a cover, and release each file once', async () => {
    const a = await repos.albums.create({ household_id: 'h1', title: 'A' })
    const p1 = await photo({ album_id: a.id })
    const p2 = await photo()
    const p3 = await photo()
    await repos.albums.setCover(a.id, p1.id)
    expect(await repos.media.remove(p1.id)).toBe(true)
    expect(released).toEqual([p1.file_name])
    expect((await repos.albums.get(a.id))?.cover_media_id).toBeNull()
    expect(await repos.media.removeMany([p2.id, p3.id, p2.id, 'nope'])).toBe(2)
    expect(released).toEqual([p1.file_name, p2.file_name, p3.file_name])
    expect(await repos.media.remove('nope')).toBe(false)
    expect(released).toHaveLength(3)
  })

  it('inside repos.tx the release waits for the outermost commit', async () => {
    const p = await photo()
    await repos.tx(async (t) => {
      await t.media.remove(p.id)
      expect(released).toEqual([])
    })
    expect(released).toEqual([p.file_name])
  })

  it('an outer rollback restores the rows and releases nothing', async () => {
    const a = await repos.albums.create({ household_id: 'h1', title: 'A' })
    const p = await photo({ album_id: a.id })
    const q = await photo()
    await expect(
      repos.tx(async (t) => {
        await t.media.remove(q.id)
        await t.albums.remove(a.id, { deleteMedia: true })
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    expect(released).toEqual([])
    expect(await repos.media.get(p.id)).toMatchObject({ album_id: a.id })
    expect(await repos.media.get(q.id)).not.toBeNull()
  })

  it('a nested savepoint that rolls back drops only its own releases', async () => {
    const p = await photo()
    const q = await photo()
    await repos.tx(async (t) => {
      await t.media.remove(p.id)
      await expect(
        t.tx(async (n) => {
          await n.media.remove(q.id)
          throw new Error('inner')
        })
      ).rejects.toThrow('inner')
    })
    expect(released).toEqual([p.file_name])
    expect(await repos.media.get(q.id)).not.toBeNull()
  })

  it('reward and photo releases share the queue and each reach their own hook', async () => {
    const rewards: string[] = []
    const both = createRepos(db, { releaseRewardImage: (v) => void rewards.push(v), releaseMediaFile: (n) => void released.push(n) })
    const r = await both.rewards.create({ household_id: 'h1', title: 'R', star_cost: 1, image_url: 'file:r.png' })
    const p = await photo()
    await both.tx(async (t) => {
      await t.rewards.remove(r.id)
      await t.media.remove(p.id)
    })
    expect(rewards).toEqual(['file:r.png'])
    expect(released).toEqual([p.file_name])
  })

  it('a throwing hook never fails the delete', async () => {
    const throwing = createRepos(db, {
      releaseMediaFile: () => {
        throw new Error('disk')
      },
    })
    const p = await photo()
    expect(await throwing.media.remove(p.id)).toBe(true)
    expect(await throwing.media.get(p.id)).toBeNull()
  })
})
