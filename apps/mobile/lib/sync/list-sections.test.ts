/**
 * Sync shape 5 (schema v14, #250): the sections of a list between devices of the
 * same and of different builds (docs/specs/household-sync.md 8.7). A section is
 * a row of its own, so two devices that change sections at the same time keep
 * both changes, and an item never disappears with its section.
 */
import { describe, expect, it } from 'vitest'
import { v14Row } from '../db/migrations'
import { createRepos } from '../db/repos'
import { listRows } from '../list-sections'
import { stepItem } from '../list-steps'
import { DEFAULT_CODEC, SYNC_ROW_UPGRADES, type SyncCodec } from './codec'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, putRow, sentNames, syncUntilQuiet, type SimDevice } from './testing/device'

/** A build of before v14. Its database here has the new columns, but it upgrades and writes nothing above shape 4. */
const SHAPE_4: SyncCodec = { shape: 4, upgrades: { 2: SYNC_ROW_UPGRADES[2], 3: SYNC_ROW_UPGRADES[3], 4: SYNC_ROW_UPGRADES[4] } }

const insertSection = (d: SimDevice, id: string, text: string, sort_order = 0) => d.insert('list_items', { id, list_id: 'l1', text, is_section: 1, sort_order })
const insertItem = (d: SimDevice, id: string, text: string, section_id: string | null, sort_order = 1) => d.insert('list_items', { id, list_id: 'l1', text, section_id, sort_order })

/** The list as the screen shows it. */
async function shown(d: SimDevice): Promise<string[]> {
  const repos = createRepos(d.db)
  return listRows(await repos.listSections.list('l1'), await repos.listItems.list('l1')).map((r) =>
    r.kind === 'section' ? `# ${r.section.name}` : `${r.item.text}${r.item.checked ? ' ✓' : ''}`
  )
}

/** The iPad and the phone, both with: Milk (no section), Dairy with Eggs, Produce with Kale. */
async function pair() {
  const ck = new FakeCloudKit()
  const { ipad, phone, zone } = await makePair(ck, {
    seed: async (d) => {
      await insertSection(d, 'dairy', 'Dairy', 0)
      await insertSection(d, 'produce', 'Produce', 1)
      await insertItem(d, 'eggs', 'Eggs', 'dairy', 1)
      await insertItem(d, 'kale', 'Kale', 'produce', 2)
    },
  })
  expect(await shown(phone)).toEqual(['Milk', '# Dairy', 'Eggs', '# Produce', 'Kale'])
  /** Both sync until nothing moves; then they must show the same list. */
  const settle = async () => {
    await syncUntilQuiet([ipad, phone])
    const list = await shown(ipad)
    expect(await shown(phone)).toEqual(list)
    expect(await phone.all('list_items')).toEqual(await ipad.all('list_items'))
    expect([await ipad.quarantine(), await phone.quarantine()]).toEqual([[], []])
    return list
  }
  return { ck, ipad, phone, zone, settle }
}

describe('a step up or down while another device checks items off without a network', () => {
  it.each([
    ['in a list with sections, after an item left a gap', true],
    ['in a list without sections, after an item was deleted', false],
  ])('%s: every check mark stays', async (_name, sections) => {
    const { ipad, phone } = await makePair(new FakeCloudKit(), {
      seed: async (d) => {
        if (sections) await insertSection(d, 'dairy', 'Dairy')
        for (let i = 2; i < 20; i++) await insertItem(d, `i${i + 10}`, `Item ${i}`, null, i - 1)
      },
    })
    const checked = ['i20', 'i21', 'i24', 'i29']
    for (const id of checked) await phone.update('list_items', id, { checked: 1 })
    ipad.tick(60_000)
    if (sections) await ipad.listChange((r) => r.listItems.moveToSection('i13', 'dairy'))
    else await ipad.remove('list_items', 'i13')
    // A minute later than the check marks, so every row it writes would win.
    expect(await ipad.listChange((r) => stepItem(r, 'l1', 'i15', 'up'))).toEqual(['i14', 'i15'])
    phone.tick(180_000)
    await syncUntilQuiet([ipad, phone])
    const rows = await ipad.all('list_items')
    expect(rows.filter((r) => r.checked).map((r) => r.id)).toEqual(checked)
    expect(await phone.all('list_items')).toEqual(rows)
  })
})

describe('a step over two items that two devices added at the same time', () => {
  it('in the middle of a full list: at most two rows are written, and the check marks on the later items stay', async () => {
    const { ipad, phone } = await makePair(new FakeCloudKit(), {
      seed: async (d) => {
        // i20 and i21 share place 9.
        for (let i = 12; i < 32; i++) await insertItem(d, `i${i}`, `Item ${i}`, null, i < 21 ? i - 11 : i - 12)
      },
    })
    const checked = Array.from({ length: 10 }, (_, i) => `i${i + 22}`)
    for (const id of checked) await phone.update('list_items', id, { checked: 1 })
    ipad.tick(60_000)
    expect((await ipad.listChange((r) => stepItem(r, 'l1', 'i21', 'up'))).length).toBeLessThanOrEqual(2)
    phone.tick(180_000)
    await syncUntilQuiet([ipad, phone])
    const rows = await ipad.all('list_items')
    expect(rows.filter((r) => r.checked).map((r) => r.id)).toEqual(checked)
    expect(await phone.all('list_items')).toEqual(rows)
    const order = (await shown(phone)).map((s) => s.split(' ')[1])
    expect(order.indexOf('21')).toBe(order.indexOf('20') - 1)
  })
})

describe('two devices change the sections of one list at the same time', () => {
  it('each adds a section and puts an item in it: both sections and both items stay', async () => {
    const { ipad, phone, settle } = await pair()
    await insertSection(ipad, 'a-bakery', 'Bakery', 2)
    await insertItem(ipad, 'bread', 'Bread', 'a-bakery', 3)
    await insertSection(phone, 'b-frozen', 'Frozen', 2)
    await insertItem(phone, 'peas', 'Peas', 'b-frozen', 3)
    expect(await settle()).toEqual(['Milk', '# Dairy', 'Eggs', '# Produce', 'Kale', '# Bakery', 'Bread', '# Frozen', 'Peas'])
  })

  it('one renames a section while the other renames another and gives the list a colour: nothing is lost', async () => {
    const { ipad, phone, settle } = await pair()
    await ipad.update('list_items', 'dairy', { text: 'Cold things' })
    await phone.update('list_items', 'produce', { text: 'Fruit' })
    await phone.update('lists', 'l1', { color: '#336699' })
    expect(await settle()).toEqual(['Milk', '# Cold things', 'Eggs', '# Fruit', 'Kale'])
    expect((await ipad.get('lists', 'l1'))?.color).toBe('#336699')
  })

  it('one deletes a section while the other moves an item into it and adds another: the section stays deleted, every item is at the top', async () => {
    const { ipad, phone, settle } = await pair()
    await ipad.remove('list_items', 'dairy')
    await phone.update('list_items', 'li1', { section_id: 'dairy', sort_order: 3 })
    await insertItem(phone, 'butter', 'Butter', 'dairy', 4)
    expect(await settle()).toEqual(['Eggs', 'Milk', 'Butter', '# Produce', 'Kale'])
  })

  it('one deletes a section while the other checks off an item in it: the item is still checked', async () => {
    const { ipad, phone, settle } = await pair()
    await phone.update('list_items', 'eggs', { checked: 1 })
    await phone.sync()
    ipad.tick(60_000)
    await ipad.remove('list_items', 'dairy')
    expect(await settle()).toEqual(['Milk', 'Eggs ✓', '# Produce', 'Kale'])
  })

  it('one renames a section the other deletes: it stays deleted and its item stays', async () => {
    const { ipad, phone, settle } = await pair()
    await ipad.remove('list_items', 'dairy')
    phone.tick(60_000)
    await phone.update('list_items', 'dairy', { text: 'Cold' })
    expect(await settle()).toEqual(['Milk', 'Eggs', '# Produce', 'Kale'])
  })

  it('both move one item to different sections: it is in one of them, once, on both', async () => {
    const { ipad, phone, settle } = await pair()
    await ipad.update('list_items', 'li1', { section_id: 'dairy' })
    phone.tick(60_000)
    await phone.update('list_items', 'li1', { section_id: 'produce' })
    expect(await settle()).toEqual(['# Dairy', 'Eggs', '# Produce', 'Milk', 'Kale'])
  })
})

describe('sync shape 5 between builds', () => {
  it('an item that arrives before its section shows at the top until the section is there', async () => {
    const { ck, phone, zone } = await pair()
    const eggs = (await phone.get('list_items', 'eggs'))!
    const at = '2026-12-01T11:00:00.000Z'
    putRow(ck, zone, 'list_items', { ...eggs, id: 'rolls', text: 'Rolls', section_id: 'bakery', sort_order: 9, updated_at: at }, `${at}|dev-x`)
    expect((await phone.sync()).kind).toBe('ok')
    expect(await shown(phone)).toEqual(['Milk', 'Rolls', '# Dairy', 'Eggs', '# Produce', 'Kale'])
    putRow(ck, zone, 'list_items', { ...eggs, id: 'bakery', text: 'Bakery', is_section: 1, section_id: null, sort_order: 2, updated_at: at }, `${at}|dev-x`)
    expect((await phone.sync()).kind).toBe('ok')
    expect(await shown(phone)).toEqual(['Milk', '# Dairy', 'Eggs', '# Produce', 'Kale', '# Bakery', 'Rolls'])
  })

  it('an item of shape 4 is applied as the migration would have left it, and not pushed back', async () => {
    const { ck, phone, zone } = await pair()
    const at = '2026-12-01T11:00:00.000Z'
    const { is_section: _i, section_id: _s, ...li1 } = (await phone.get('list_items', 'li1'))!
    const old = { ...li1, id: 'li9', text: 'Old build', updated_at: at }
    putRow(ck, zone, 'list_items', old, `${at}|dev-old`, 4)
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('list_items', 'li9')).toEqual(v14Row('list_items', old))
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect(await phone.changeLog()).toEqual([])
    expect(await phone.quarantine()).toEqual([])
  })

  it('a device not updated yet pauses at the first section: it shows no heading as an item and sends nothing; updated, both have everything', async () => {
    const { ck, ipad, phone, settle } = await pair()
    phone.remake({ codec: SHAPE_4 })
    await insertSection(ipad, 'bakery', 'Bakery', 2)
    expect((await ipad.sync()).kind).toBe('ok')
    await insertItem(phone, 'ham', 'Ham', null, 5)
    const before = await phone.all('list_items')
    const from = ck.calls.length
    expect(await phone.sync()).toEqual({ kind: 'paused', reason: 'newer_shape' })
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    expect(await phone.all('list_items')).toEqual(before)

    phone.remake({ build: '2', codec: DEFAULT_CODEC })
    expect(await settle()).toEqual(['Milk', 'Ham', '# Dairy', 'Eggs', '# Produce', 'Kale', '# Bakery'])
  })
})
