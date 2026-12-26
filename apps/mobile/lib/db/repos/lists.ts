import type { Driver, SqlValue } from '../driver'
import { emit } from '../bus'
import { generateId } from '../../utils'
import { decodeRow, decodeRows, encodeRow, type ListItemRecord, type ListRecord } from '../rows'
import { DEFAULT_LIST_TYPE } from '../../list-types'
import type { ListsRepo, ListWithItems } from './types'

const NEXT_SORT = `(SELECT coalesce(max(sort_order), -1) + 1 FROM lists WHERE household_id = ?)`

/** Columns a patch may never touch. */
const IMMUTABLE = new Set(['id', 'created_at'])

type CountedRow = Record<string, unknown> & { item_count: number; unchecked_count: number }

/**
 * Lists repository over `d`. A new list lands last (sort_order = highest + 1
 * within the household) unless a sort_order is given, and is a shopping list
 * unless a list_type is given (the CHECK rejects anything but shopping, todo,
 * other). Deleting a list
 * cascades to its items in SQLite (ON DELETE CASCADE), so both tables are
 * announced on the bus.
 */
export function createListsRepo(d: Driver): ListsRepo {
  async function get(id: string): Promise<ListRecord | null> {
    const row = await d.get<Record<string, unknown>>('SELECT * FROM lists WHERE id = ?', [id])
    return row ? decodeRow('lists', row) : null
  }

  return {
    get,

    async create(input) {
      const id = input.id ?? generateId()
      await d.run(
        `INSERT INTO lists (id, household_id, name, is_default, list_type, color, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, coalesce(?, ${NEXT_SORT}))`,
        [
          id,
          input.household_id,
          input.name,
          input.is_default ? 1 : 0,
          input.list_type ?? DEFAULT_LIST_TYPE,
          input.color ?? null,
          input.sort_order ?? null,
          input.household_id,
        ]
      )
      emit('lists')
      return (await get(id))!
    },

    async update(id, patch) {
      const cols = Object.entries(encodeRow('lists', patch)).filter(([c]) => !IMMUTABLE.has(c))
      if (cols.length === 0) return get(id)
      const res = await d.run(`UPDATE lists SET ${cols.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`, [
        ...cols.map(([, v]) => v),
        id,
      ])
      if (res.changes === 0) return null
      emit('lists')
      return get(id)
    },

    async remove(id) {
      const res = await d.run('DELETE FROM lists WHERE id = ?', [id])
      if (res.changes === 0) return false
      emit('lists')
      emit('list_items') // cascade
      return true
    },

    async list(householdId) {
      const rows = await d.all<Record<string, unknown>>(
        'SELECT * FROM lists WHERE household_id = ? ORDER BY sort_order, id',
        [householdId]
      )
      return decodeRows('lists', rows)
    },

    async listWithCounts(householdId) {
      const rows = await d.all<CountedRow>(
        `SELECT l.*,
                count(i.id) AS item_count,
                coalesce(sum(i.checked = 0), 0) AS unchecked_count
           FROM lists l
           LEFT JOIN list_items i ON i.list_id = l.id AND i.is_section = 0
          WHERE l.household_id = ?
          GROUP BY l.id
          ORDER BY l.sort_order, l.id`,
        [householdId]
      )
      return rows.map((r) => ({
        ...decodeRow('lists', r),
        item_count: Number(r.item_count),
        unchecked_count: Number(r.unchecked_count),
      }))
    },

    async listWithItems(householdId) {
      const lists = decodeRows(
        'lists',
        await d.all<Record<string, unknown>>('SELECT * FROM lists WHERE household_id = ? ORDER BY sort_order, id', [
          householdId,
        ])
      )
      const items = decodeRows(
        'list_items',
        await d.all<Record<string, unknown>>(
          `SELECT i.* FROM list_items i
             JOIN lists l ON l.id = i.list_id
            WHERE l.household_id = ? AND i.is_section = 0
            ORDER BY i.sort_order, i.id`,
          [householdId]
        )
      )
      const byList = new Map<string, ListItemRecord[]>()
      for (const item of items) {
        const bucket = byList.get(item.list_id)
        if (bucket) bucket.push(item)
        else byList.set(item.list_id, [item])
      }
      return lists.map((l): ListWithItems => ({ ...l, items: byList.get(l.id) ?? [] }))
    },

    /**
     * Renumber the lists 0..n-1 in the given order, all or nothing. Every id
     * must exist, be listed once, and belong to the same household; lists of
     * that household that are not mentioned follow in their current order, so
     * sort_order stays contiguous.
     */
    async reorder(orderedIds) {
      if (orderedIds.length === 0) return
      await d.tx(async (t) => {
        const placeholders = orderedIds.map(() => '?').join(', ')
        const households = await t.all<{ household_id: string }>(
          `SELECT DISTINCT household_id FROM lists WHERE id IN (${placeholders})`,
          orderedIds as readonly SqlValue[]
        )
        if (households.length !== 1) {
          throw new Error('lists.reorder: ids must be existing lists of one household')
        }
        const current = await t.all<{ id: string }>(
          'SELECT id FROM lists WHERE household_id = ? ORDER BY sort_order, id',
          [households[0].household_id]
        )
        const final = completeOrder(
          current.map((r) => r.id),
          orderedIds,
          'lists.reorder'
        )
        await t.batch(
          'UPDATE lists SET sort_order = ? WHERE id = ? AND sort_order <> ?',
          final.map((id, i) => [i, id, i])
        )
      })
      emit('lists')
    },
  }
}

/**
 * `ordered` followed by the members of `current` it does not mention (in
 * their current order). Throws for an id that is not in `current` or that
 * appears twice.
 */
function completeOrder(current: readonly string[], ordered: readonly string[], who: string): string[] {
  const known = new Set(current)
  const seen = new Set<string>()
  for (const id of ordered) {
    if (!known.has(id)) throw new Error(`${who}: unknown id ${id}`)
    if (seen.has(id)) throw new Error(`${who}: duplicate id ${id}`)
    seen.add(id)
  }
  return [...ordered, ...current.filter((id) => !seen.has(id))]
}
