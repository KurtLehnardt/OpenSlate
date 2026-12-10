import type { Driver, SqlValue } from '../driver'
import { emit } from '../bus'
import { decodeRow, encodeRow, type AlbumRecord } from '../rows'
import { generateId } from '../../utils'
import { mediaByIds, mediaFileReleaser } from './media'
import type { AlbumSummary, AlbumsRepo, RepoHooks } from './types'

/** Columns update() may change. Order has reorder(), the cover setCover(). */
const UPDATABLE = ['title', 'is_screensaver'] as const

async function getAlbum(d: Driver, id: string): Promise<AlbumRecord | null> {
  const row = await d.get<Record<string, unknown>>('SELECT * FROM albums WHERE id = ?', [id])
  return row ? decodeRow('albums', row) : null
}

type SummaryRow = Record<string, unknown> & { media_count: number; resolved_cover: string | null }

/**
 * Albums repository over `d`. Album deletes keep their items by default
 * (media.album_id ON DELETE SET NULL); with `deleteMedia` the items are
 * deleted in the same transaction and their file names are released through
 * `hooks.releaseMediaFile` after the commit.
 */
export function createAlbumsRepo(d: Driver, hooks: RepoHooks = {}): AlbumsRepo {
  const release = mediaFileReleaser(hooks)

  return {
    get: (id) => getAlbum(d, id),

    async list(householdId) {
      // The cover: the chosen one when it is still in this album, else the
      // first photo (then the first item) in album order.
      const rows = await d.all<SummaryRow>(
        `SELECT a.*,
            (SELECT count(*) FROM media m WHERE m.album_id = a.id) AS media_count,
            coalesce(
              (SELECT m.id FROM media m WHERE m.id = a.cover_media_id AND m.album_id = a.id),
              (SELECT m.id FROM media m WHERE m.album_id = a.id
                ORDER BY (m.type <> 'photo'), m.sort_order, m.created_at, m.id LIMIT 1)
            ) AS resolved_cover
           FROM albums a WHERE a.household_id = ?
          ORDER BY a.sort_order ASC, a.created_at ASC, a.id ASC`,
        [householdId]
      )
      const coverIds = rows.map((r) => r.resolved_cover).filter((id): id is string => typeof id === 'string')
      const covers = new Map((await mediaByIds(d, coverIds)).map((m) => [m.id, m]))
      return rows.map((r): AlbumSummary => ({
        ...decodeRow('albums', r),
        mediaCount: r.media_count,
        cover: (r.resolved_cover && covers.get(r.resolved_cover)) || null,
      }))
    },

    async create(input) {
      const id = input.id ?? generateId()
      const cols = encodeRow('albums', { ...input, id })
      delete cols.cover_media_id
      const names = Object.keys(cols)
      const values = names.map((n) => cols[n])
      if (cols.sort_order === undefined) {
        names.push('sort_order')
        await d.run(
          `INSERT INTO albums (${names.join(', ')}) VALUES (${values.map(() => '?').join(', ')},
             (SELECT coalesce(max(sort_order), -1) + 1 FROM albums WHERE household_id = ?))`,
          [...values, input.household_id]
        )
      } else {
        await d.run(`INSERT INTO albums (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, values)
      }
      emit('albums')
      return (await getAlbum(d, id))!
    },

    async update(id, patch) {
      const cols = encodeRow('albums', patch)
      const names = UPDATABLE.filter((n) => n in cols)
      if (names.length === 0) return getAlbum(d, id)
      const { changes } = await d.run(
        `UPDATE albums SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`,
        [...names.map((n) => cols[n] as SqlValue), id]
      )
      if (changes === 0) return null
      emit('albums')
      return getAlbum(d, id)
    },

    async reorder(householdId, orderedIds) {
      await d.tx(async (t) => {
        const current = (
          await t.all<{ id: string }>(
            'SELECT id FROM albums WHERE household_id = ? ORDER BY sort_order, created_at, id',
            [householdId]
          )
        ).map((r) => r.id)
        const known = new Set(current)
        const seen = new Set<string>()
        const ordered: string[] = []
        for (const id of orderedIds) {
          if (seen.has(id)) throw new Error(`albums.reorder: duplicate id ${id}`)
          seen.add(id)
          if (known.has(id)) ordered.push(id)
        }
        const final = [...ordered, ...current.filter((id) => !seen.has(id))]
        if (final.length === 0) return
        await t.batch(
          'UPDATE albums SET sort_order = ? WHERE id = ? AND sort_order <> ?',
          final.map((id, i) => [i, id, i])
        )
      })
      emit('albums')
    },

    async setCover(albumId, mediaId) {
      const changed = await d.tx(async (t) => {
        const album = await getAlbum(t, albumId)
        if (!album) return null
        if (mediaId !== null) {
          const item = await t.get<{ album_id: string | null }>('SELECT album_id FROM media WHERE id = ?', [mediaId])
          if (!item || item.album_id !== albumId) throw new Error('albums.setCover: that item is not in this album')
        }
        await t.run('UPDATE albums SET cover_media_id = ? WHERE id = ?', [mediaId, albumId])
        return album
      })
      if (!changed) return null
      emit('albums')
      return getAlbum(d, albumId)
    },

    async remove(id, opts = {}) {
      const names: string[] = []
      const removed = await d.tx(async (t) => {
        if (opts.deleteMedia) {
          const rows = await t.all<{ file_name: string }>('SELECT file_name FROM media WHERE album_id = ?', [id])
          await t.run('DELETE FROM media WHERE album_id = ?', [id])
          names.push(...rows.map((r) => r.file_name))
        }
        // Without deleteMedia the items stay, in no album (ON DELETE SET NULL).
        const { changes } = await t.run('DELETE FROM albums WHERE id = ?', [id])
        // An unknown album has no items either, so nothing was deleted.
        return changes > 0
      })
      if (!removed) return false
      emit('albums')
      emit('media')
      // Only after the commit: a rolled-back delete must keep its files.
      release(names)
      return true
    },
  }
}
