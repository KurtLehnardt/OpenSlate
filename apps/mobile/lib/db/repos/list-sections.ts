import type { Driver } from '../driver'
import { emit } from '../bus'
import { generateId } from '../../utils'
import type { ListSection, ListSectionsRepo } from './types'

const SELECT = 'SELECT id, list_id, text AS name, sort_order FROM list_items'

/**
 * The sections of a list (schema v14, #250): rows of list_items with
 * is_section = 1, numbered apart from the items (why: V14 in ../migrations.ts).
 * Items name their section by id; removing a section leaves them as they are,
 * and they show without one (lib/list-sections.ts).
 */
export function createListSectionsRepo(d: Driver): ListSectionsRepo {
  return {
    async list(listId) {
      return d.all<ListSection>(`${SELECT} WHERE list_id = ? AND is_section = 1 ORDER BY sort_order, id`, [listId])
    },

    async create({ id = generateId(), list_id, name }) {
      await d.run(
        `INSERT INTO list_items (id, list_id, text, is_section, sort_order)
         VALUES (?, ?, ?, 1, (SELECT coalesce(max(sort_order), -1) + 1 FROM list_items WHERE list_id = ? AND is_section = 1))`,
        [id, list_id, name, list_id]
      )
      emit('list_items')
      return (await d.get<ListSection>(`${SELECT} WHERE id = ?`, [id]))!
    },

    async rename(id, name) {
      const res = await d.run('UPDATE list_items SET text = ? WHERE id = ? AND is_section = 1', [name, id])
      if (res.changes > 0) emit('list_items')
      return res.changes > 0
    },

    async remove(id) {
      const res = await d.run('DELETE FROM list_items WHERE id = ? AND is_section = 1', [id])
      if (res.changes > 0) emit('list_items')
      return res.changes > 0
    },

    async reorder(listId, orderedIds) {
      await d.tx(async (t) => {
        const current = (
          await t.all<{ id: string }>('SELECT id FROM list_items WHERE list_id = ? AND is_section = 1 ORDER BY sort_order, id', [listId])
        ).map((r) => r.id)
        const wanted = new Set(orderedIds)
        const final = [...[...wanted].filter((id) => current.includes(id)), ...current.filter((id) => !wanted.has(id))]
        await t.batch(
          'UPDATE list_items SET sort_order = ? WHERE id = ? AND sort_order <> ?',
          final.map((id, i) => [i, id, i])
        )
      })
      emit('list_items')
    },
  }
}
