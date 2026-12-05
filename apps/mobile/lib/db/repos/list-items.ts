import type { Driver } from '../driver'
import { emit } from '../bus'
import { decodeRow, decodeRows, encodeRow, type ListItemRecord } from '../rows'
import type { ListItemsRepo } from './types'

const NEXT_SORT = `(SELECT coalesce(max(sort_order), -1) + 1 FROM list_items WHERE list_id = ?)`

/** Columns a patch may never touch. */
const IMMUTABLE = new Set(['id', 'created_at'])

/**
 * List items repository over `d`. A new item lands last (sort_order = highest
 * + 1 within its list) unless a sort_order is given. Toggling only changes
 * `checked`: items carry no completed-at field.
 */
export function createListItemsRepo(d: Driver): ListItemsRepo {
  async function get(id: string): Promise<ListItemRecord | null> {
    const row = await d.get<Record<string, unknown>>('SELECT * FROM list_items WHERE id = ?', [id])
    return row ? decodeRow('list_items', row) : null
  }

  return {
    get,

    async create(input) {
      const id = input.id ?? (await newId())
      await d.run(
        `INSERT INTO list_items (id, list_id, text, checked, sort_order)
         VALUES (?, ?, ?, ?, coalesce(?, ${NEXT_SORT}))`,
        [id, input.list_id, input.text, input.checked ? 1 : 0, input.sort_order ?? null, input.list_id]
      )
      emit('list_items')
      return (await get(id))!
    },

    async update(id, patch) {
      const cols = Object.entries(encodeRow('list_items', patch)).filter(([c]) => !IMMUTABLE.has(c))
      if (cols.length === 0) return get(id)
      const res = await d.run(`UPDATE list_items SET ${cols.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`, [
        ...cols.map(([, v]) => v),
        id,
      ])
      if (res.changes === 0) return null
      emit('list_items')
      return get(id)
    },

    async remove(id) {
      const res = await d.run('DELETE FROM list_items WHERE id = ?', [id])
      if (res.changes === 0) return false
      emit('list_items')
      return true
    },

    async list(listId) {
      const rows = await d.all<Record<string, unknown>>(
        'SELECT * FROM list_items WHERE list_id = ? ORDER BY sort_order, id',
        [listId]
      )
      return decodeRows('list_items', rows)
    },

    async toggle(id, checked) {
      const res = await d.run('UPDATE list_items SET checked = ? WHERE id = ?', [checked ? 1 : 0, id])
      if (res.changes === 0) return null
      emit('list_items')
      return get(id)
    },

    async clearChecked(listId) {
      const res = await d.run('DELETE FROM list_items WHERE list_id = ? AND checked = 1', [listId])
      if (res.changes > 0) emit('list_items')
      return res.changes
    },

    /**
     * Renumber the list's items 0..n-1 in the given order, all or nothing.
     * Every id must be an item of this list and listed once; items not
     * mentioned follow in their current order, so sort_order stays contiguous.
     */
    async reorder(listId, orderedIds) {
      await d.tx(async (t) => {
        const current = (
          await t.all<{ id: string }>('SELECT id FROM list_items WHERE list_id = ? ORDER BY sort_order, id', [listId])
        ).map((r) => r.id)
        const known = new Set(current)
        const seen = new Set<string>()
        for (const id of orderedIds) {
          if (!known.has(id)) throw new Error(`listItems.reorder: ${id} is not an item of list ${listId}`)
          if (seen.has(id)) throw new Error(`listItems.reorder: duplicate id ${id}`)
          seen.add(id)
        }
        const final = [...orderedIds, ...current.filter((id) => !seen.has(id))]
        await t.batch(
          'UPDATE list_items SET sort_order = ? WHERE id = ? AND sort_order <> ?',
          final.map((id, i) => [i, id, i])
        )
      })
      emit('list_items')
    },
  }
}

/**
 * lib/utils pulls in react-native-get-random-values, which plain Node (vitest)
 * cannot parse, so it is loaded only when an id actually has to be generated;
 * importing this repo (e.g. through repos/index.ts) stays Node-safe.
 */
async function newId(): Promise<string> {
  return (await import('../../utils')).generateId()
}
