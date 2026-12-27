/**
 * The sections of a list (#250), pure: which item shows where, and what a move
 * changes. The items without a section come first, then each section in its
 * order. An item whose section is not among the list's sections (deleted, on
 * this device or another, or not received yet) has none: it is never hidden.
 */

interface Section {
  id: string
  name: string
}
interface Item {
  id: string
  sort_order: number
  section_id?: string | null
}
export type Direction = 'up' | 'down'

/** A row of the list on the screen. `first` and `last` are within the item's own section. */
export type ListRow<S extends Section, I extends Item> =
  | { kind: 'section'; section: S }
  | { kind: 'item'; item: I; first: boolean; last: boolean }

/** The section an item shows in, or null. */
export function sectionOf<S extends Section>(item: Pick<Item, 'section_id'>, sections: readonly S[]): S | null {
  return (item.section_id && sections.find((s) => s.id === item.section_id)) || null
}

/** The items of each section by its id, in the order given; those without one under null. */
function itemsBySection<I extends Item>(items: readonly I[], sections: readonly Section[]): Map<string | null, I[]> {
  const groups = new Map<string | null, I[]>([[null, []], ...sections.map((s): [string, I[]] => [s.id, []])])
  for (const i of items) (groups.get(i.section_id ?? null) ?? groups.get(null)!).push(i)
  return groups
}

/** The rows to draw: `items` in sort order, as the repository returns them. */
export function listRows<S extends Section, I extends Item>(sections: readonly S[], items: readonly I[]): ListRow<S, I>[] {
  const groups = itemsBySection(items, sections)
  const rows = (id: string | null): ListRow<S, I>[] =>
    groups.get(id)!.map((item, i, all) => ({ kind: 'item', item, first: i === 0, last: i === all.length - 1 }))
  return [...rows(null), ...sections.flatMap((section): ListRow<S, I>[] => [{ kind: 'section', section }, ...rows(section.id)])]
}

/** The items in the order the screen shows them ("Send to Kroger" goes through them in this order). */
export function itemsInOrder<I extends Item>(sections: readonly Section[], items: readonly I[]): I[] {
  return sections.length === 0 ? [...items] : listRows(sections, items).flatMap((r) => (r.kind === 'item' ? [r.item] : []))
}

const swapped = (ids: readonly string[], a: string, b: string) => ids.map((id) => (id === a ? b : id === b ? a : id))

/**
 * The ids of the section's items (or of the items without one) in their order
 * after `id` moved one place, or null when it cannot. Items of other sections
 * are not in it: their places do not matter here and must not be written.
 */
export function movedItem(sections: readonly Section[], items: readonly Item[], id: string, direction: Direction): string[] | null {
  const item = items.find((i) => i.id === id)
  if (!item) return null
  const sorted = [...items].sort((a, b) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : 1))
  const own = itemsBySection(sorted, sections).get(sectionOf(item, sections)?.id ?? null)!
  const other = own[own.indexOf(item) + (direction === 'up' ? -1 : 1)]
  return other ? swapped(own.map((i) => i.id), id, other.id) : null
}

/** The section ids after `id` moved one place, or null when it cannot. */
export function movedSection(sections: readonly Section[], id: string, direction: Direction): string[] | null {
  const at = sections.findIndex((s) => s.id === id)
  const other = at < 0 ? undefined : sections[at + (direction === 'up' ? -1 : 1)]
  return other ? swapped(sections.map((s) => s.id), id, other.id) : null
}

/** "2 of 5 in Dairy", or "2 of 5" for an item without a section. */
export function itemPlace(sections: readonly Section[], items: readonly Item[], id: string): string {
  const item = items.find((i) => i.id === id)
  if (!item) return ''
  const section = sectionOf(item, sections)
  const own = itemsBySection(items, sections).get(section?.id ?? null)!
  return `${own.indexOf(item) + 1} of ${own.length}${section ? ` in ${section.name}` : ''}`
}

/** The question before a section is deleted. It says what happens to its items. */
export function deleteSectionPrompt(section: Section, sections: readonly Section[], items: readonly Item[]): { title: string; message: string } {
  const n = itemsBySection(items, sections).get(section.id)?.length ?? 0
  const kept = n === 0 ? 'It has no items.' : n === 1 ? 'Its item stays on the list, at the top.' : `Its ${n} items stay on the list, at the top.`
  return { title: 'Delete section', message: `Delete "${section.name}"? ${kept}` }
}
