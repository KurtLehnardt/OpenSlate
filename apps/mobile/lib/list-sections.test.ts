import { describe, expect, it } from 'vitest'
import { deleteSectionPrompt, itemPlace, itemsInOrder, listRows, movedItem, movedSection, sectionOf } from './list-sections'

const DAIRY = { id: 'd', name: 'Dairy' }
const PRODUCE = { id: 'p', name: 'Produce' }
const item = (id: string, sort_order: number, section_id: string | null = null) => ({ id, sort_order, section_id })
/** Sorted as the repository returns them, the sections mixed. */
const ITEMS = [item('bags', 0), item('milk', 1, 'd'), item('kale', 2, 'p'), item('foil', 3), item('eggs', 4, 'd')]
const show = (rows: ReturnType<typeof listRows<typeof DAIRY, (typeof ITEMS)[number]>>) =>
  rows.map((r) => (r.kind === 'section' ? `# ${r.section.name}` : `${r.item.id}${r.first ? ' first' : ''}${r.last ? ' last' : ''}`))

describe('listRows', () => {
  it('shows the items without a section first, then each section in its order, each with its items', () => {
    expect(show(listRows([PRODUCE, DAIRY], ITEMS))).toEqual(['bags first', 'foil last', '# Produce', 'kale first last', '# Dairy', 'milk first', 'eggs last'])
  })

  it('a list without sections is its items in their order', () => {
    const plain = [item('a', 0), item('b', 1), item('c', 2)]
    expect(show(listRows([], plain))).toEqual(['a first', 'b', 'c last'])
    expect(itemsInOrder([], plain)).toEqual(plain)
  })

  it('an item whose section is not there is shown at the top, never dropped', () => {
    const items = [...ITEMS, item('lost', 5, 'gone'), item('odd', 6, '')]
    expect(show(listRows([DAIRY], items))).toEqual(['bags first', 'kale', 'foil', 'lost', 'odd last', '# Dairy', 'milk first', 'eggs last'])
    expect(sectionOf(item('x', 0, 'gone'), [DAIRY])).toBeNull()
    expect(listRows([], items).filter((r) => r.kind === 'item')).toHaveLength(items.length)
  })

  it('shows an empty section', () => {
    expect(show(listRows([DAIRY], []))).toEqual(['# Dairy'])
  })

  it('itemsInOrder is the screen order without the headings', () => {
    expect(itemsInOrder([PRODUCE, DAIRY], ITEMS).map((i) => i.id)).toEqual(['bags', 'foil', 'kale', 'milk', 'eggs'])
  })
})

describe('movedItem', () => {
  it('trades places with the neighbour in the same section, whatever lies between them', () => {
    expect(movedItem([DAIRY, PRODUCE], ITEMS, 'eggs', 'up')).toEqual(['bags', 'eggs', 'kale', 'foil', 'milk'])
    expect(movedItem([DAIRY, PRODUCE], ITEMS, 'bags', 'down')).toEqual(['foil', 'milk', 'kale', 'bags', 'eggs'])
  })

  it('works from the sort order when it is given the items in screen order', () => {
    const shown = itemsInOrder([DAIRY, PRODUCE], ITEMS)
    expect(movedItem([DAIRY, PRODUCE], shown, 'eggs', 'up')).toEqual(['bags', 'eggs', 'kale', 'foil', 'milk'])
  })

  it('is null at the end of the section and for an item that is gone', () => {
    expect(movedItem([DAIRY, PRODUCE], ITEMS, 'milk', 'up')).toBeNull()
    expect(movedItem([DAIRY, PRODUCE], ITEMS, 'foil', 'down')).toBeNull()
    expect(movedItem([DAIRY, PRODUCE], ITEMS, 'nope', 'up')).toBeNull()
  })

  it('orders items with the same sort order by id, as the database does', () => {
    expect(movedItem([], [item('b', 0), item('a', 0), item('c', 0)], 'c', 'up')).toEqual(['a', 'c', 'b'])
  })
})

describe('movedSection', () => {
  it('moves one place, and is null at the ends and for a section that is gone', () => {
    expect(movedSection([DAIRY, PRODUCE], 'p', 'up')).toEqual(['p', 'd'])
    expect(movedSection([DAIRY, PRODUCE], 'd', 'down')).toEqual(['p', 'd'])
    expect(movedSection([DAIRY, PRODUCE], 'd', 'up')).toBeNull()
    expect(movedSection([DAIRY, PRODUCE], 'p', 'down')).toBeNull()
    expect(movedSection([DAIRY], 'gone', 'down')).toBeNull()
  })
})

describe('the words', () => {
  it('itemPlace counts within the section', () => {
    expect(itemPlace([DAIRY], ITEMS, 'eggs')).toBe('2 of 2 in Dairy')
    expect(itemPlace([DAIRY], ITEMS, 'foil')).toBe('3 of 3')
    expect(itemPlace([DAIRY], ITEMS, 'nope')).toBe('')
  })

  it('the question before a section is deleted says that its items stay', () => {
    const ask = (items: typeof ITEMS) => deleteSectionPrompt(DAIRY, [DAIRY, PRODUCE], items).message
    expect(ask(ITEMS)).toBe('Delete "Dairy"? Its 2 items stay on the list, at the top.')
    expect(ask(ITEMS.slice(0, 3))).toBe('Delete "Dairy"? Its item stays on the list, at the top.')
    expect(ask([])).toBe('Delete "Dairy"? It has no items.')
  })
})
