import type { Driver, SqlValue } from '../driver'
import { emit } from '../bus'
import { decodeRow, decodeRows, encodeRow, type MediaRecord } from '../rows'
import { generateId } from '../../utils'
import { MAX_CAPTION_CHARS, MAX_MEDIA_ITEMS, isMediaType, isSafeMediaFileName, toTakenAt } from '../../media'
import type { MediaOrder, MediaRepo, RepoHooks } from './types'

/** Columns update() may change. The file, type, album and household never change there. */
const UPDATABLE = ['width', 'height', 'duration_seconds', 'taken_at', 'caption'] as const

/** SQLite's default limit on bound parameters is 999 on older builds; stay well under it. */
const CHUNK = 500

/** ORDER BY for a MediaOrder, on table alias m. */
export function mediaOrderSql(order: MediaOrder): string {
  switch (order) {
    case 'album':
      return 'm.sort_order ASC, m.created_at ASC, m.id ASC'
    case 'oldest':
      return 'coalesce(m.taken_at, m.created_at) ASC, m.id ASC'
    case 'newest':
      return 'coalesce(m.taken_at, m.created_at) DESC, m.id DESC'
  }
}

const isMediaOrder = (v: unknown): v is MediaOrder => v === 'album' || v === 'newest' || v === 'oldest'

export async function getMedia(d: Driver, id: string): Promise<MediaRecord | null> {
  const row = await d.get<Record<string, unknown>>('SELECT * FROM media WHERE id = ?', [id])
  return row ? decodeRow('media', row) : null
}

/** Media rows for `ids`, in chunks. */
export async function mediaByIds(d: Driver, ids: readonly string[]): Promise<MediaRecord[]> {
  const out: MediaRecord[] = []
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK)
    const rows = await d.all<Record<string, unknown>>(
      `SELECT * FROM media WHERE id IN (${part.map(() => '?').join(', ')})`,
      part
    )
    out.push(...decodeRows('media', rows))
  }
  return out
}

/**
 * Hand a deleted row's file to the app. A failing hook never fails the write
 * (a leftover file is harmless and the launch sweep removes it). Inside
 * repos.tx the hook given here queues the name until the outermost
 * transaction commits (repos/index).
 */
export function mediaFileReleaser(hooks: RepoHooks): (names: readonly string[]) => void {
  return (names) => {
    for (const name of names) {
      try {
        hooks.releaseMediaFile?.(name)
      } catch {
        // best effort
      }
    }
  }
}

function assertCaption(caption: unknown): void {
  if (typeof caption === 'string' && caption.length > MAX_CAPTION_CHARS) {
    throw new Error(`A caption can be at most ${MAX_CAPTION_CHARS} characters.`)
  }
}

/** Order ids by hand inside one album (null: items in no album). The caller emits. */
async function reorderIn(t: Driver, householdId: string, albumId: string | null, orderedIds: readonly string[]) {
  const current = (
    await t.all<{ id: string }>(
      `SELECT id FROM media m WHERE household_id = ? AND album_id IS ? ORDER BY ${mediaOrderSql('album')}`,
      [householdId, albumId]
    )
  ).map((r) => r.id)
  const known = new Set(current)
  const seen = new Set<string>()
  const ordered: string[] = []
  for (const id of orderedIds) {
    if (seen.has(id)) throw new Error(`media.reorder: duplicate id ${id}`)
    seen.add(id)
    if (known.has(id)) ordered.push(id)
  }
  const final = [...ordered, ...current.filter((id) => !seen.has(id))]
  if (final.length === 0) return
  await t.batch(
    'UPDATE media SET sort_order = ? WHERE id = ? AND sort_order <> ?',
    final.map((id, i) => [i, id, i])
  )
}

/**
 * Media repository over `d`. Each row's file lives in <documents>/photos/
 * (lib/media-files); this repository never touches files itself, it releases
 * the names of deleted rows through `hooks.releaseMediaFile` after the
 * delete has committed.
 */
export function createMediaRepo(d: Driver, hooks: RepoHooks = {}): MediaRepo {
  const release = mediaFileReleaser(hooks)

  /** Deletes rows by id in one transaction and releases their files after it commits. */
  async function removeIds(ids: readonly string[]): Promise<number> {
    const unique = [...new Set(ids)]
    if (unique.length === 0) return 0
    const names: string[] = []
    const n = await d.tx(async (t) => {
      let deleted = 0
      for (let i = 0; i < unique.length; i += CHUNK) {
        const part = unique.slice(i, i + CHUNK)
        const ph = part.map(() => '?').join(', ')
        const rows = await t.all<{ id: string; file_name: string }>(`SELECT id, file_name FROM media WHERE id IN (${ph})`, part)
        if (rows.length === 0) continue
        // albums.cover_media_id is ON DELETE SET NULL: a deleted cover falls back to the first item.
        const { changes } = await t.run(`DELETE FROM media WHERE id IN (${ph})`, part)
        deleted += changes
        // In the order the caller gave the ids.
        const byId = new Map(rows.map((r) => [r.id, r.file_name]))
        for (const id of part) if (byId.has(id)) names.push(byId.get(id)!)
      }
      return deleted
    })
    if (n > 0) {
      emit('media')
      // Album counts and covers change with their items.
      emit('albums')
    }
    // Only after the commit: a rolled-back delete must keep its files.
    release(names)
    return n
  }

  return {
    get: (id) => getMedia(d, id),

    async list(householdId, opts = {}) {
      const albumId = opts.albumId
      const order = opts.order ?? (typeof albumId === 'string' ? 'album' : 'newest')
      if (!isMediaOrder(order)) throw new Error(`media.list: unknown order ${String(order)}`)
      const where = albumId === undefined ? '' : ' AND m.album_id IS ?'
      const params: SqlValue[] = albumId === undefined ? [householdId] : [householdId, albumId]
      const rows = await d.all<Record<string, unknown>>(
        `SELECT m.* FROM media m WHERE m.household_id = ?${where} ORDER BY ${mediaOrderSql(order)}`,
        params
      )
      return decodeRows('media', rows)
    },

    async listScreensaver(householdId, opts = {}) {
      const order = opts.order ?? 'newest'
      if (!isMediaOrder(order)) throw new Error(`media.listScreensaver: unknown order ${String(order)}`)
      // 'album' here means album order first, then each album's hand order.
      const orderBy = order === 'album' ? `a.sort_order ASC, a.id ASC, ${mediaOrderSql('album')}` : mediaOrderSql(order)
      const rows = await d.all<Record<string, unknown>>(
        `SELECT m.* FROM media m JOIN albums a ON a.id = m.album_id
          WHERE m.household_id = ? AND a.household_id = m.household_id AND a.is_screensaver = 1
          ORDER BY ${orderBy}`,
        [householdId]
      )
      return decodeRows('media', rows)
    },

    async create(input) {
      const type = input.type ?? 'photo'
      if (!isMediaType(type)) throw new Error(`media.create: unknown type ${String(type)}`)
      if (!isSafeMediaFileName(input.file_name, type)) {
        throw new Error(`media.create: invalid file name for a ${type}: ${String(input.file_name)}`)
      }
      assertCaption(input.caption)
      const id = input.id ?? generateId()
      const { taken_at, ...rest } = input
      const cols = encodeRow('media', { ...rest, type, id, ...(taken_at === undefined ? {} : { taken_at: toTakenAt(taken_at) }) })
      await d.tx(async (t) => {
        const albumId = input.album_id ?? null
        if (albumId !== null) {
          const album = await t.get<{ household_id: string }>('SELECT household_id FROM albums WHERE id = ?', [albumId])
          if (!album) throw new Error(`media.create: unknown album ${albumId}`)
          if (album.household_id !== input.household_id) throw new Error('media.create: the album belongs to another household')
        }
        const count = await t.get<{ n: number }>('SELECT count(*) AS n FROM media WHERE household_id = ?', [input.household_id])
        if ((count?.n ?? 0) >= MAX_MEDIA_ITEMS) {
          throw new Error(`This household already has ${MAX_MEDIA_ITEMS} photos and videos, the most a backup can hold.`)
        }
        if (cols.sort_order === undefined) {
          const next = await t.get<{ n: number }>(
            'SELECT coalesce(max(sort_order), -1) + 1 AS n FROM media WHERE household_id = ? AND album_id IS ?',
            [input.household_id, albumId]
          )
          cols.sort_order = next?.n ?? 0
        }
        const names = Object.keys(cols)
        await t.run(
          `INSERT INTO media (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
          names.map((n) => cols[n])
        )
      })
      emit('media')
      if (input.album_id) emit('albums')
      return (await getMedia(d, id))!
    },

    async update(id, patch) {
      assertCaption(patch.caption)
      const { taken_at, ...rest } = patch
      const cols = encodeRow('media', { ...rest, ...(taken_at === undefined ? {} : { taken_at: toTakenAt(taken_at) }) })
      const names = UPDATABLE.filter((n) => n in cols)
      if (names.length === 0) return getMedia(d, id)
      const { changes } = await d.run(
        `UPDATE media SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`,
        [...names.map((n) => cols[n] as SqlValue), id]
      )
      if (changes === 0) return null
      emit('media')
      return getMedia(d, id)
    },

    async moveToAlbum(ids, albumId) {
      const unique = [...new Set(ids)]
      if (unique.length === 0) return 0
      const moved = await d.tx(async (t) => {
        let householdId: string | null = null
        if (albumId !== null) {
          const album = await t.get<{ household_id: string }>('SELECT household_id FROM albums WHERE id = ?', [albumId])
          if (!album) throw new Error(`media.moveToAlbum: unknown album ${albumId}`)
          householdId = album.household_id
        }
        const items = await mediaByIds(t, unique)
        const byId = new Map(items.map((m) => [m.id, m]))
        const toMove = unique.map((id) => byId.get(id)).filter((m): m is MediaRecord => !!m && m.album_id !== albumId)
        if (toMove.length === 0) return 0
        householdId ??= toMove[0].household_id
        if (toMove.some((m) => m.household_id !== householdId)) {
          throw new Error('media.moveToAlbum: the items and the album belong to different households')
        }
        const next = await t.get<{ n: number }>(
          'SELECT coalesce(max(sort_order), -1) + 1 AS n FROM media WHERE household_id = ? AND album_id IS ?',
          [householdId, albumId]
        )
        const base = next?.n ?? 0
        await t.batch(
          'UPDATE media SET album_id = ?, sort_order = ? WHERE id = ?',
          toMove.map((m, i) => [albumId, base + i, m.id])
        )
        // A cover that left its album no longer is that album's cover.
        for (let i = 0; i < toMove.length; i += CHUNK) {
          const part = toMove.slice(i, i + CHUNK).map((m) => m.id)
          await t.run(
            `UPDATE albums SET cover_media_id = NULL
              WHERE cover_media_id IN (${part.map(() => '?').join(', ')}) AND id IS NOT ?`,
            [...part, albumId]
          )
        }
        return toMove.length
      })
      if (moved > 0) {
        emit('media')
        emit('albums')
      }
      return moved
    },

    async reorder(householdId, albumId, orderedIds) {
      await d.tx((t) => reorderIn(t, householdId, albumId, orderedIds))
      emit('media')
      if (albumId !== null) emit('albums')
    },

    remove: async (id) => (await removeIds([id])) > 0,

    removeMany: (ids) => removeIds(ids),
  }
}
