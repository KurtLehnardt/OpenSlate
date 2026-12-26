import type { Driver } from '../driver'
import { emit } from '../bus'
import { generateId } from '../../utils'
import { decodeRow, decodeRows, encodeRow, type ListItemRecord } from '../rows'
import type { ListItemsRepo } from './types'

// Sections (v14) are rows of the same table with a numbering of their own: every query over a list leaves them out.
const NEXT_SORT = `(SELECT coalesce(max(sort_order), -1) + 1 FROM list_items WHERE list_id = ? AND is_section = 0)`

/** Columns a patch may never touch. */
const IMMUTABLE = new Set(['id', 'created_at'])

/**
 * List items repository over `d`. A new item lands last (sort_order = highest
 * + 1 within its list) unless a sort_order is given. Toggling only changes
 * `checked`: items carry no completed-at field. The sections of a list are
 * rows of the same table and have their own repository (./list-sections.ts);
 * no method here returns, renumbers or clears one.
 */
export function createListItemsRepo(d: Driver): ListItemsRepo {
  async function get(id: string): Promise<ListItemRecord | null> {
    const row = await d.get<Record<string, unknown>>('SELECT * FROM list_items WHERE id = ?', [id])
    return row ? decodeRow('list_items', row) : null
  }

  return {
    get,

    async create(input) {
      const id = input.id ?? generateId()
      await d.run(
        `INSERT INTO list_items (id, list_id, text, checked, section_id, sort_order)
         VALUES (?, ?, ?, ?, ?, coalesce(?, ${NEXT_SORT}))`,
        [id, input.list_id, input.text, input.checked ? 1 : 0, input.section_id ?? null, input.sort_order ?? null, input.list_id]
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
        'SELECT * FROM list_items WHERE list_id = ? AND is_section = 0 ORDER BY sort_order, id',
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

    /** To the end of a section, or of the items without one (null). One row changes; nothing does when it is there already. */
    async moveToSection(id, sectionId) {
      const res = await d.run(
        `UPDATE list_items
            SET section_id = ?,
                sort_order = (SELECT max(o.sort_order) + 1 FROM list_items o WHERE o.list_id = list_items.list_id AND o.is_section = 0)
          WHERE id = ? AND is_section = 0 AND section_id IS NOT ?`,
        [sectionId, id, sectionId]
      )
      if (res.changes > 0) emit('list_items')
    },

    async clearChecked(listId) {
      const res = await d.run('DELETE FROM list_items WHERE list_id = ? AND checked = 1 AND is_section = 0', [listId])
      if (res.changes > 0) emit('list_items')
      return res.changes
    },

    /**
     * Renumber the list's items 0..n-1 in the given order, all or nothing.
     * Ids must be listed once; an id that is not (or no longer) an item of
     * this list, e.g. deleted concurrently, is skipped rather than failing the
     * whole reorder. Items not mentioned follow in their current order, so
     * sort_order stays contiguous.
     */
    async reorder(listId, orderedIds) {
      await d.tx(async (t) => {
        const current = (
          await t.all<{ id: string }>('SELECT id FROM list_items WHERE list_id = ? AND is_section = 0 ORDER BY sort_order, id', [
            listId,
          ])
        ).map((r) => r.id)
        const known = new Set(current)
        const seen = new Set<string>()
        const ordered: string[] = []
        for (const id of orderedIds) {
          if (seen.has(id)) throw new Error(`listItems.reorder: duplicate id ${id}`)
          seen.add(id)
          if (known.has(id)) ordered.push(id)
        }
        const final = [...ordered, ...current.filter((id) => !seen.has(id))]
        await t.batch(
          'UPDATE list_items SET sort_order = ? WHERE id = ? AND sort_order <> ?',
          final.map((id, i) => [i, id, i])
        )
      })
      emit('list_items')
    },
  }
}
