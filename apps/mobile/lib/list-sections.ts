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

const itemsIn = <I extends Item>(items: readonly I[], sections: readonly Section[], section: Section | null): I[] =>
  items.filter((i) => sectionOf(i, sections) === section)

/** The rows to draw: `items` in sort order, as the repository returns them. */
export function listRows<S extends Section, I extends Item>(sections: readonly S[], items: readonly I[]): ListRow<S, I>[] {
  const rows = (section: S | null): ListRow<S, I>[] =>
    itemsIn(items, sections, section).map((item, i, all) => ({ kind: 'item', item, first: i === 0, last: i === all.length - 1 }))
  return [...rows(null), ...sections.flatMap((section): ListRow<S, I>[] => [{ kind: 'section', section }, ...rows(section)])]
}

/** The items in the order the screen shows them ("Send to Kroger" goes through them in this order). */
export function itemsInOrder<I extends Item>(sections: readonly Section[], items: readonly I[]): I[] {
  return sections.length === 0 ? [...items] : listRows(sections, items).flatMap((r) => (r.kind === 'item' ? [r.item] : []))
}

const swapped = (ids: readonly string[], a: string, b: string) => ids.map((id) => (id === a ? b : id === b ? a : id))

/**
 * The list's item ids in their new sort order after `id` moved one place within
 * its section, or null when it cannot. It trades places with its neighbour in
 * the section and every other item keeps its place, so that few rows change.
 */
export function movedItem(sections: readonly Section[], items: readonly Item[], id: string, direction: Direction): string[] | null {
  const item = items.find((i) => i.id === id)
  if (!item) return null
  const sorted = [...items].sort((a, b) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : 1))
  const own = itemsIn(sorted, sections, sectionOf(item, sections))
  const other = own[own.indexOf(item) + (direction === 'up' ? -1 : 1)]
  return other ? swapped(sorted.map((i) => i.id), id, other.id) : null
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
  const own = itemsIn(items, sections, section)
  return `${own.indexOf(item) + 1} of ${own.length}${section ? ` in ${section.name}` : ''}`
}

/** The question before a section is deleted. It says what happens to its items. */
export function deleteSectionPrompt(section: Section, sections: readonly Section[], items: readonly Item[]): { title: string; message: string } {
  const n = items.filter((i) => sectionOf(i, sections)?.id === section.id).length
  const kept = n === 0 ? 'It has no items.' : n === 1 ? 'Its item stays on the list, at the top.' : `Its ${n} items stay on the list, at the top.`
  return { title: 'Delete section', message: `Delete "${section.name}"? ${kept}` }
}
