/**
 * "Organize" (#251) on one device while another checks items off without a
 * network. Sync keeps the newer version of a whole row, so a check mark older
 * than the Organize is lost on each row Organize wrote, and on no other. These
 * tests count them.
 */
import { describe, expect, it } from 'vitest'
import { createRepos } from '../db/repos'
import { organizeList, organizePrompt, previewOrganize } from '../list-organize'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, syncUntilQuiet, type SimDevice } from './testing/device'

/** As typed, in the order of the list. li1 ("Milk") is in the seeded household. */
const TYPED = ['kale', 'apples', 'eggs', 'chicken', 'bread', 'rice', 'soda', 'candles', 'onions', 'milk', 'napkins']

const SORTED = ['kale', 'apples', 'onions', 'Milk', 'eggs', 'chicken', 'bread', 'rice', 'soda', 'candles', 'napkins']

async function organize(d: SimDevice): Promise<string[]> {
  const asked = organizePrompt(await previewOrganize(createRepos(d.db), 'l1')).message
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
    // "Milk" and "milk" become one. Of the eleven that stay, nine change their place in the list, two are written.
    const written = await organize(ipad)
    phone.tick(180_000)
    const after = await settle()

    expect(after.texts).toEqual(SORTED)
    expect(written).toEqual(['i18', 'li1'])
    // i19 is "milk": it stays removed, and its check mark goes with it.
    expect(ids.filter((id) => !after.checked.includes(id))).toEqual(['i18', 'i19', 'li1'])
    expect(after.checked).toHaveLength(9)
  })

  it('a check mark made after it stays; that row keeps the place the other device knew, and the next Organize fixes it', async () => {
    const { ipad, phone, settle } = await pair()
    expect(await organize(ipad)).toEqual(['i18', 'li1'])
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
    const left = ids.filter((id) => id !== 'i19')
    for (const id of left) await phone.update('list_items', id, { checked: 1 })
    ipad.tick(600_000)
    expect(await organize(ipad)).toEqual([])
    phone.tick(1_200_000)
    expect((await settle()).checked).toEqual(left)
  })

  // "Milk" and "2 milk" become "3 Milk" in the row of "2 milk", which had the most.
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
