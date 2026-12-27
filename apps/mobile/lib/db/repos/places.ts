import type { Driver } from '../driver'

interface Placed {
  id: string
  sort_order: number
}

const before = (a: Placed, b: Placed) => a.sort_order < b.sort_order || (a.sort_order === b.sort_order && a.id < b.id)

/**
 * The rows of list_items to write so that `rows` show in the order given, each
 * with its new sort_order. Sync keeps the newer version of a whole row, so each
 * row written here can cost a check mark that another device made offline:
 * nothing is renumbered to close a gap. The rows trade the places they have, so
 * one step writes two rows. Only when the two are tied (two devices added an
 * item at the same time) can that fail; then as few rows as possible get a new
 * place, which another row may have too when their ids are in order.
 *
 * `fewest` is for a whole new order (Organize, #251): trading writes every row
 * between where one row was and where it goes, so the way of the tied rows is
 * tried too, and the one that writes fewer is taken.
 */
export function newPlaces(rows: readonly Placed[], fewest = false): Placed[] {
  const changed = (next: Placed[]) => next.filter((r, i) => r.sort_order !== rows[i].sort_order)
  const places = rows.map((r) => r.sort_order).sort((a, b) => a - b)
  const traded = rows.map((r, i) => ({ id: r.id, sort_order: places[i] }))
  if (!traded.every((r, i) => i === 0 || before(traded[i - 1], r))) return changed(spread(rows))
  const trade = changed(traded)
  if (!fewest || trade.length === 0) return trade
  const kept = changed(spread(rows))
  return kept.length < trade.length ? kept : trade
}

/** Keeps the longest run of rows that leaves room for the others between them. Places may go below zero. */
function spread(rows: readonly Placed[]): Placed[] {
  if (rows.length === 0) return []
  // Rows with the same place show in the order of their ids. So a row needs a higher place than the row before it only
  // where the ids turn back: counted here, up to each row.
  const turns = [0]
  for (let i = 1; i < rows.length; i++) turns[i] = turns[i - 1] + (rows[i - 1].id < rows[i].id ? 0 : 1)
  const fits = (i: number, j: number) => rows[j].sort_order - rows[i].sort_order >= turns[j] - turns[i]
  // For each row: how many are kept when it is the last one kept, and the one kept before it.
  const kept: { n: number; prev: number }[] = []
  for (let j = 0; j < rows.length; j++) {
    kept[j] = { n: 1, prev: -1 }
    for (let i = 0; i < j; i++) if (kept[i].n >= kept[j].n && fits(i, j)) kept[j] = { n: kept[i].n + 1, prev: i }
  }
  const keep: number[] = []
  for (let at = kept.reduce((best, k, i) => (k.n > kept[best].n ? i : best), 0); at >= 0; at = kept[at].prev) keep.unshift(at)
  // Each other row counts up from the one kept before it, and those before the first one kept count down from it.
  return rows.map((r, i) => {
    const from = keep.filter((k) => k <= i).pop() ?? keep[0]
    return { id: r.id, sort_order: rows[from].sort_order + turns[i] - turns[from] }
  })
}

/**
 * Puts the listed rows of a list, its items or its sections, in this order
 * among themselves, all or nothing. Ids must be listed once; an id that is not
 * (or no longer) such a row of this list, e.g. deleted concurrently, is
 * skipped. Rows not mentioned keep their places. `fewest`: see newPlaces.
 */
export async function reorderRows(
  d: Driver,
  listId: string,
  kind: { is_section: 0 | 1 },
  orderedIds: readonly string[],
  fewest = false
): Promise<void> {
  const twice = orderedIds.find((id, i) => orderedIds.indexOf(id) !== i)
  if (twice !== undefined) throw new Error(`reorder: duplicate id ${twice}`)
  await d.tx(async (t) => {
    const rows = await t.all<Placed>('SELECT id, sort_order FROM list_items WHERE list_id = ? AND is_section = ?', [listId, kind.is_section])
    const byId = new Map(rows.map((r) => [r.id, r]))
    await t.batch(
      'UPDATE list_items SET sort_order = ? WHERE id = ?',
      newPlaces(orderedIds.flatMap((id) => byId.get(id) ?? []), fewest).map((r) => [r.sort_order, r.id])
    )
  })
}
