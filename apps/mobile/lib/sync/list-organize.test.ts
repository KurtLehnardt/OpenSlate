/**
 * "Organize" (#251) on one device while another checks items off without a
 * network. Sync keeps the newer version of a whole row, so a check mark older
 * than the Organize is lost on each row Organize wrote, and on no other. These
 * tests count them.
 */
import { describe, expect, it } from 'vitest'
import { createRepos } from '../db/repos'
import { organizeList, previewOrganize } from '../list-organize'
import { stepItem } from '../list-steps'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, syncUntilQuiet, type SimDevice } from './testing/device'

/** As typed, in the order of the list. li1 ("Milk") is in the seeded household. */
const TYPED = ['kale', 'apples', 'eggs', 'chicken', 'bread', 'rice', 'soda', 'candles', 'onions', 'milk', 'napkins']

const SORTED = ['kale', 'apples', 'onions', 'Milk', 'eggs', 'chicken', 'bread', 'rice', 'soda', 'candles', 'napkins']

async function organize(d: SimDevice): Promise<string[]> {
  const asked = await previewOrganize(createRepos(d.db), 'l1')
  return d.listChange(async (r) => expect((await organizeList(r, 'l1', asked)).done).toBe(true))
}

async function pair(texts = TYPED) {
  const { ipad, phone } = await makePair(new FakeCloudKit(), {
    seed: async (d) => {
      for (const [i, text] of texts.entries()) await d.insert('list_items', { id: `i${i + 10}`, list_id: 'l1', text, sort_order: i + 1 })
    },
  })
  const ids = (await ipad.all('list_items')).map((r) => String(r.id))
  const settle = async () => {
    await syncUntilQuiet([ipad, phone])
    const rows = await ipad.all('list_items')
    expect(await phone.all('list_items')).toEqual(rows)
    const list = await createRepos(phone.db).listItems.list('l1')
    return { texts: list.map((i) => i.text), checked: rows.filter((r) => r.checked).map((r) => String(r.id)) }
  }
  return { ipad, phone, ids, settle }
}

describe('Organize while another device is offline', () => {
  it('a check mark made before it is lost on the rows it wrote, and on no other', async () => {
    const { ipad, phone, ids, settle } = await pair()
    for (const id of ids) await phone.update('list_items', id, { checked: 1 })
    ipad.tick(60_000)
    // "Milk" and "milk" become one, in the row with the lower id. Of the eleven that stay, ten change their place in the list, two are written.
    const written = await organize(ipad)
    phone.tick(180_000)
    const after = await settle()

    expect(after.texts).toEqual(SORTED)
    expect(written).toEqual(['i18', 'i19'])
    // li1 is "Milk": it stays removed, and its check mark goes with it.
    expect(ids.filter((id) => !after.checked.includes(id))).toEqual(['i18', 'i19', 'li1'])
    expect(after.checked).toHaveLength(9)
  })

  it('a check mark made after it stays; that row keeps the place the other device knew, and the next Organize fixes it', async () => {
    const { ipad, phone, settle } = await pair()
    expect(await organize(ipad)).toEqual(['i18', 'i19'])
    phone.tick(180_000)
    await phone.update('list_items', 'i18', { checked: 1 }) // onions, which Organize moved
    await phone.update('list_items', 'i14', { checked: 1 }) // bread, which it did not
    const after = await settle()
    expect(after.checked).toEqual(['i14', 'i18'])
    // The phone's "onions" is the newer row, so it is where it was. Nothing is lost or doubled.
    expect(after.texts.indexOf('onions')).toBeGreaterThan(after.texts.indexOf('candles'))
    expect([...after.texts].sort()).toEqual([...SORTED].sort())
    ipad.tick(600_000)
    await organize(ipad)
    expect((await settle()).texts).toEqual(SORTED)
  })

  it('a tidy list: a second Organize writes nothing, and every check mark stays', async () => {
    const { ipad, phone, ids, settle } = await pair()
    await organize(ipad)
    await settle()
    const left = ids.filter((id) => id !== 'li1')
    for (const id of left) await phone.update('list_items', id, { checked: 1 })
    ipad.tick(600_000)
    expect(await organize(ipad)).toEqual([])
    phone.tick(1_200_000)
    expect((await settle()).checked).toEqual(left)
  })

  // "Milk" and "2 milk" become "3 Milk" in the row of "2 milk", which has the lower id.
  it('a check mark made after it on the line that took the sum: the older words of that line stay, the line that went stays gone', async () => {
    const { ipad, phone, settle } = await pair(['2 milk'])
    await organize(ipad)
    phone.tick(180_000)
    await phone.update('list_items', 'i10', { checked: 1 })
    expect(await settle()).toEqual({ texts: ['2 milk'], checked: ['i10'] })
  })

  it('a check mark made after it on a line that went into another: that line stays gone, and the sum is still to buy', async () => {
    const { ipad, phone, settle } = await pair(['2 milk'])
    await organize(ipad)
    phone.tick(180_000)
    await phone.update('list_items', 'li1', { checked: 1 })
    expect(await settle()).toEqual({ texts: ['3 Milk'], checked: [] })
  })

  it('both organize the same list: one sum, one of each, on both', async () => {
    const { ipad, phone, settle } = await pair(['bread', '2 milk', 'kale'])
    await organize(ipad)
    phone.tick(30_000)
    await organize(phone)
    expect((await settle()).texts).toEqual(['kale', '3 Milk', 'bread'])
  })
})

// Two devices with one difference they have not synced each organize. They must keep the same row: a row chosen by
// what differs would be another one on each, and each would delete the other's.
const DIFFERENCES: [string, string[], (phone: SimDevice) => Promise<unknown>, { iPad: string; phone: string }, checked?: number][] = [
  // [what the phone did, the two lines, it, the line both end with, by which device organized last, whether it is checked]
  // The tick stays, and the bare twin went on the iPad: two lines without a number are one entry.
  ['ticked one', ['bread', 'bread'], (p) => p.update('list_items', 'i10', { checked: 1 }), { iPad: 'bread', phone: 'bread' }, 1],
  ['gave one a number', ['bread', '2 bread'], (p) => p.update('list_items', 'i10', { text: '3 bread' }), { iPad: '3 bread', phone: '5 bread' }],
  ['moved one up with the arrows', ['bread', 'bread'], (p) => p.listChange((r) => stepItem(r, 'l1', 'i11', 'up')), { iPad: 'bread', phone: 'bread' }],
  ['made one plural', ['apple', 'apple'], (p) => p.update('list_items', 'i11', { text: 'apples' }), { iPad: 'apples', phone: 'apples' }],
  [
    'moved one into a section',
    ['bread', 'bread'],
    async (p) => {
      await p.insert('list_items', { id: 's1', list_id: 'l1', text: 'Bakery', is_section: 1, sort_order: 0 })
      await p.update('list_items', 'i11', { section_id: 's1' })
    },
    { iPad: 'bread', phone: 'bread' },
  ],
]

describe.each(['iPad', 'phone'] as const)('two devices that differ both organize, the %s last', (last) => {
  it.each(DIFFERENCES)('when the phone %s', async (_what, texts, change, expected, checked = 0) => {
    const { ipad, phone, settle } = await pair(texts)
    await syncUntilQuiet([ipad, phone])
    await change(phone)
    const [first, second] = last === 'phone' ? [ipad, phone] : [phone, ipad]
    await organize(first)
    second.tick(60_000)
    await organize(second)
    const after = await settle()
    const name = expected.iPad.split(' ').pop()!.replace(/s$/, '')
    expect(after.texts.filter((t) => t.includes(name))).toEqual([expected[last]])
    const rows = (await ipad.all('list_items')).filter((r) => String(r.text).includes(name))
    expect(rows.map((r) => [r.id, r.checked])).toEqual([['i10', checked]])
  })
})

// A known limit: the row that stays is deleted or renamed by hand on a device that has not heard of the Organize.
describe.each<[string, (phone: SimDevice) => Promise<unknown>, string[]]>([
  ['deletes it', (p) => p.remove('list_items', 'i10'), []],
  ['turns it into another item', (p) => p.update('list_items', 'i10', { text: 'cheese' }), ['cheese']],
])('the other device had not heard of the Organize and %s', (_what, change, left) => {
  it('the line that went into it stays gone', async () => {
    const { ipad, phone, settle } = await pair(['bread', 'bread'])
    await organize(ipad)
    phone.tick(180_000)
    await change(phone)
    expect((await settle()).texts.filter((t) => t !== 'Milk')).toEqual(left)
  })
})

// An old checked "milk" has the lower id, and "milk" is added again on the iPad. Had Organize let the old row stand
// for the new one, a phone that had not heard of it would clear it, or move it and show it as bought.
const CHECKED_MILK: [string, (phone: SimDevice) => Promise<unknown>][] = [
  ['clears the checked items', (p) => p.listChange((r) => r.listItems.clearChecked('l1'))],
  ['moves the checked milk with the arrows', (p) => p.listChange((r) => stepItem(r, 'l1', 'i10', 'down'))],
  ['moves another item past the checked milk', (p) => p.listChange((r) => stepItem(r, 'l1', 'i11', 'up'))],
  ['organizes', organize],
]

describe.each(['iPad', 'phone'] as const)('milk to buy beside an old checked milk, the %s last', (last) => {
  it.each(CHECKED_MILK)('is still to buy when the phone %s', async (_what, change) => {
    const { ipad, phone, settle } = await pair(['milk', 'bread', 'kale'])
    await ipad.remove('list_items', 'li1')
    await ipad.update('list_items', 'i10', { checked: 1 })
    await syncUntilQuiet([ipad, phone])
    await ipad.insert('list_items', { id: 'i50', list_id: 'l1', text: 'milk', sort_order: 50 })
    if (last === 'phone') phone.tick(120_000)
    else ipad.tick(120_000)
    await organize(ipad)
    await change(phone)
    await settle()
    const milk = (await ipad.all('list_items')).filter((r) => r.text === 'milk' && !r.checked)
    expect(milk.map((r) => r.id)).toEqual(['i50'])
  })
})
