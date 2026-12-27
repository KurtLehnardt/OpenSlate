/**
 * The sections of a list (#250) through the real screens: added in the Edit list
 * dialog, filled, renamed, reordered and deleted. The test reads the rows and
 * their change_log entries back from the database file.
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'

/** The list on the screen, headings with a '#', in order. */
const shown = (app: App) => {
  const pane = app.screen.getByTestId('list-items')
  return Array.from(pane.querySelectorAll('[role="checkbox"], [role="header"]')).map((el) =>
    el.getAttribute('role') === 'header' ? `# ${el.textContent}` : el.getAttribute('aria-label')!
  )
}
/** What is stored: items with the name of their section, and the sections in order. */
const stored = (app: App) => ({
  sections: app.db.all<{ text: string }>('SELECT text FROM list_items WHERE is_section = 1 ORDER BY sort_order, id').map((r) => r.text),
  items: app.db.all<{ text: string; section: string | null }>(
    `SELECT i.text, s.text AS section FROM list_items i LEFT JOIN list_items s ON s.id = i.section_id WHERE i.is_section = 0 ORDER BY i.sort_order, i.id`
  ).map((r) => (r.section ? `${r.section}: ${r.text}` : r.text)),
})
const ops = (app: App) => app.db.all<{ op: string; text: string | null }>(`SELECT c.op, i.text FROM change_log c LEFT JOIN list_items i ON i.id = c.row_id WHERE c.table_name = 'list_items' ORDER BY c.seq`).map((r) => `${r.op} ${r.text}`)

/** A list with these items, made outside the screen, then opened. */
async function open(texts: string[], sections: Record<string, string[]> = {}, device?: 'iphone'): Promise<App> {
  const app = await renderApp({ seed: 'household', ...(device ? { device } : {}) })
  const { id: household_id } = app.db.get<{ id: string }>('SELECT id FROM households')!
  const repos = await app.repos()
  const list = await repos.lists.create({ household_id, name: 'Groceries' })
  for (const text of texts) await repos.listItems.create({ list_id: list.id, text })
  for (const [name, items] of Object.entries(sections)) {
    const s = await repos.listSections.create({ list_id: list.id, name })
    for (const text of items) await repos.listItems.create({ list_id: list.id, text, section_id: s.id })
  }
  await app.waitForIdle()
  await app.press('Lists tab')
  if (device) await app.press(/^Groceries, /)
  return app
}

describe('list sections', () => {
  for (const device of [undefined, 'iphone'] as const) {
    it(`on the ${device ?? 'iPad'}: a plain list gets sections, items go into them, and everything is there after a restart`, async () => {
      const app = await open(['Milk', 'Kale'], {}, device)
      // Without sections: the two arrows, no headings, no trace of the feature.
      expect(shown(app)).toEqual(['Milk, unchecked', 'Kale, unchecked'])
      expect(app.screen.queryByLabel('Edit sections')).toBeNull()
      expect(app.screen.queryByLabel('Move Milk')).toBeNull()
      expect(app.screen.getAllByLabel('Move up')).toHaveLength(1)

      await app.press(/^List name: Groceries/)
      await app.press('Add sections')
      expect(app.screen.dialogs()).toHaveLength(1)
      await app.type('New section name', 'Dairy')
      await app.press('Add section')
      await app.type('New section name', '  Produce ')
      await app.submit('New section name')
      await app.press('Done')
      expect(stored(app)).toEqual({ sections: ['Dairy', 'Produce'], items: ['Milk', 'Kale'] })
      expect(shown(app)).toEqual(['Milk, unchecked', 'Kale, unchecked', '# Dairy', '# Produce'])

      await app.press('Move Milk')
      expect(app.screen.getByLabel('No section').getAttribute('aria-checked')).toBe('true')
      await app.press('Dairy')
      expect(app.screen.dialogs()).toEqual([])
      expect(app.natives.announcements).toContain('Moved to Dairy')
      // The section it is in already: the sheet closes, and nothing is said to have moved.
      const said = app.natives.announcements.length
      await app.press('Move Milk')
      await app.press('Dairy')
      expect(app.screen.dialogs()).toEqual([])
      expect(app.natives.announcements).toHaveLength(said)
      // Straight into a section, several in a row, until it is left again.
      await app.press('Add item to Produce')
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Add item to Produce')
      await app.type(/^Add item to Produce$/, 'Pears')
      await app.submit(/^Add item to Produce$/)
      await app.type(/^Add item to Produce$/, 'Limes')
      await app.press('Add item')
      await app.press('Adding to Produce')
      await app.type('Add item to list', 'Foil')
      await app.press('Add item')

      const all = ['Kale, unchecked', 'Foil, unchecked', '# Dairy', 'Milk, unchecked', '# Produce', 'Pears, unchecked', 'Limes, unchecked']
      expect(shown(app)).toEqual(all)
      // One button per row, also for an item that is not the first of its section.
      expect(app.screen.queryByLabel('Move up')).toBeNull()
      expect(stored(app)).toEqual({ sections: ['Dairy', 'Produce'], items: ['Kale', 'Dairy: Milk', 'Produce: Pears', 'Produce: Limes', 'Foil'] })

      await app.relaunch()
      await app.press('Lists tab')
      if (device) await app.press(/^Groceries, /)
      expect(shown(app)).toEqual(all)
    })
  }

  it('the card counts items, not sections', async () => {
    const app = await open([], { Dairy: ['Milk'], Produce: [] })
    expect(app.screen.getByLabel('Groceries, Shopping list, 0/1 done')).toBeTruthy()
  })

  it('renames in place and reorders: one row for a rename, two for a move', async () => {
    const app = await open([], { Dairy: ['Milk'], Produce: ['Kale'], Bakery: [] })
    const before = ops(app).length
    await app.press('Edit sections')
    await app.type('Name of section Dairy', 'Cold things')
    // Done saves a name that is still being typed.
    await app.press('Done')
    expect(ops(app).slice(before)).toEqual(['U Cold things'])
    await app.press('Edit sections')
    await app.press('Move section Bakery up')
    expect(ops(app).slice(before + 1)).toHaveLength(2)
    await app.press('Move section Bakery up')
    await app.press('Done')
    expect(shown(app)).toEqual(['# Bakery', '# Cold things', 'Milk, unchecked', '# Produce', 'Kale, unchecked'])
    expect(stored(app).sections).toEqual(['Bakery', 'Cold things', 'Produce'])
  })

  it('a blank name is not saved, and Done adds a new section that is still being typed', async () => {
    const app = await open([], { Dairy: [] })
    await app.press('Edit sections')
    await app.type('Name of section Dairy', '  ')
    await app.type('New section name', 'Frozen')
    await app.press('Done')
    expect(stored(app).sections).toEqual(['Dairy', 'Frozen'])
  })

  it('deleting a section says that its items stay, and keeps them, at the top', async () => {
    const app = await open(['Foil'], { Dairy: ['Milk', 'Eggs'], Produce: ['Kale'] })
    await app.press('Edit sections')
    await app.press('Delete section Dairy')
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Delete section', message: 'Delete "Dairy"? Its 2 items stay on the list, at the top.' })
    await app.answerAlert('Cancel')
    expect(stored(app).sections).toEqual(['Dairy', 'Produce'])
    await app.press('Delete section Dairy')
    await app.answerAlert('Delete')
    await app.press('Done')
    expect(shown(app)).toEqual(['Foil, unchecked', 'Milk, unchecked', 'Eggs, unchecked', '# Produce', 'Kale, unchecked'])
    expect(stored(app)).toEqual({ sections: ['Produce'], items: ['Foil', 'Milk', 'Eggs', 'Produce: Kale'] })
    // The last one gone, the list is a plain one again.
    await app.press('Edit sections')
    await app.press('Delete section Produce')
    await app.answerAlert('Delete')
    await app.press('Done')
    expect(app.screen.queryByLabel('Edit sections')).toBeNull()
    expect(app.screen.queryByLabel('Move Kale')).toBeNull()
    expect(shown(app)).toEqual(['Foil, unchecked', 'Milk, unchecked', 'Eggs, unchecked', 'Kale, unchecked'])
  })

  it('moves an item within its section, two quick taps two places, and says where it is', async () => {
    const app = await open(['Foil'], { Dairy: ['Milk', 'Eggs', 'Brie'], Produce: ['Kale'] })
    await app.press('Move Brie')
    expect(app.screen.has('3 of 3 in Dairy')).toBe(true)
    const up = app.screen.getByLabel('Move up')
    await act(async () => {
      up.click()
      up.click()
    })
    await app.waitForIdle()
    expect(app.screen.has('1 of 3 in Dairy')).toBe(true)
    expect(app.screen.getByLabel('Move up').getAttribute('aria-disabled')).toBe('true')
    await app.press('Done')
    expect(shown(app)).toEqual(['Foil, unchecked', '# Dairy', 'Brie, unchecked', 'Milk, unchecked', 'Eggs, unchecked', '# Produce', 'Kale, unchecked'])
  })

  it('checking off and Clear checked work in every section and leave the headings', async () => {
    const app = await open(['Foil'], { Dairy: ['Milk', 'Eggs'], Produce: ['Kale'] })
    await app.press('Milk, unchecked')
    await app.press('Kale, unchecked')
    expect(shown(app)).toEqual(['Foil, unchecked', '# Dairy', 'Milk, checked', 'Eggs, unchecked', '# Produce', 'Kale, checked'])
    await app.press(/^Clear checked/)
    await app.answerAlert('Remove')
    expect(shown(app)).toEqual(['Foil, unchecked', '# Dairy', 'Eggs, unchecked', '# Produce'])
    expect(stored(app)).toEqual({ sections: ['Dairy', 'Produce'], items: ['Foil', 'Dairy: Eggs'] })
  })

  it('a double tap on Add makes one section', async () => {
    const app = await open([], { Dairy: [] })
    await app.press('Edit sections')
    await app.type('New section name', 'Twice')
    const add = app.screen.getByLabel('Add section')
    const done = app.screen.getByLabel('Done')
    await act(async () => {
      add.click()
      add.click()
      done.click()
    })
    await app.waitForIdle()
    expect(stored(app).sections).toEqual(['Dairy', 'Twice'])
  })

  it('a section or an item deleted on another device while it is in use: the item is added at the top, the sheet closes', async () => {
    const app = await open([], { Dairy: ['Milk'], Produce: [] })
    const repos = await app.repos()
    const id = (text: string) => app.db.get<{ id: string }>('SELECT id FROM list_items WHERE text = ?', text)!.id
    await app.press('Add item to Dairy')
    await repos.listSections.remove(id('Dairy'))
    await app.waitForIdle()
    expect(app.screen.queryByLabel('Adding to Dairy')).toBeNull()
    await app.type('Add item to list', 'Eggs')
    await app.press('Add item')
    expect(shown(app)).toEqual(['Milk, unchecked', 'Eggs, unchecked', '# Produce'])

    await app.press('Move Milk')
    await repos.listItems.remove(id('Milk'))
    await app.waitForIdle()
    expect(app.screen.dialogs()).toEqual([])
  })

  it('a section deleted on another device while its name is typed: Done says so; one deleted here does not', async () => {
    const app = await open([], { Dairy: [], Produce: [] })
    const repos = await app.repos()
    await app.press('Edit sections')
    await app.type('Name of section Dairy', 'Cold things')
    await repos.listSections.remove(app.db.get<{ id: string }>("SELECT id FROM list_items WHERE text = 'Dairy'")!.id)
    await app.waitForIdle()
    await app.press('Done')
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Could not rename the section', message: 'The section no longer exists.' })
    await app.answerAlert('OK')

    const alerts = app.natives.alerts.length
    await app.press('Edit sections')
    await app.type('Name of section Produce', 'Fruit')
    await app.press('Delete section Produce')
    await app.answerAlert('Delete')
    await app.press('Done')
    expect(app.natives.alerts).toHaveLength(alerts + 1)
    expect(stored(app).sections).toEqual([])
  })

  it('the arrows of a list without sections write two rows after a deletion', async () => {
    const app = await open(['Milk', 'Eggs', 'Brie', 'Kale', 'Foil'])
    await (await app.repos()).listItems.remove(app.db.get<{ id: string }>("SELECT id FROM list_items WHERE text = 'Eggs'")!.id)
    await app.waitForIdle()
    const before = ops(app).length
    await app.press(app.screen.getAllByLabel('Move up')[0])
    expect(ops(app).slice(before).sort()).toEqual(['U Brie', 'U Milk'])
    expect(shown(app).map((s) => s.split(',')[0])).toEqual(['Brie', 'Milk', 'Kale', 'Foil'])
  })

  it('the Down arrow of a list without sections, and what a failed move says', async () => {
    const app = await open(['Milk', 'Eggs', 'Brie'])
    await app.press(app.screen.getAllByLabel('Move down')[0])
    expect(stored(app).items).toEqual(['Eggs', 'Milk', 'Brie'])
    expect(app.natives.alerts).toEqual([])

    const db = await (await import('../../lib/db/client')).getDb()
    await db.exec(`CREATE TEMP TRIGGER no_moves BEFORE UPDATE ON list_items BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
    await app.press(app.screen.getAllByLabel('Move down')[0])
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Could not move the item', message: expect.stringContaining('disk full') })
    await app.answerAlert('OK')
    expect(stored(app).items).toEqual(['Eggs', 'Milk', 'Brie'])
  })

  it('a name whose editing ends together with Done or Delete is reported once when the section is gone, and never when it was deleted here', async () => {
    const app = await open([], { Dairy: [], Produce: [] })
    const repos = await app.repos()
    const id = (text: string) => app.db.get<{ id: string }>('SELECT id FROM list_items WHERE text = ?', text)!.id
    await app.press('Edit sections')
    await app.type('Name of section Dairy', 'Cold things')
    const [dairy, done] = [app.screen.getByLabel('Name of section Dairy'), app.screen.getByLabel('Done')]
    const gone = id('Dairy')
    await act(async () => {
      await repos.listSections.remove(gone)
      done.click()
      dairy.blur()
    })
    await app.waitForIdle()
    expect(app.natives.alerts.map((a) => a.message)).toEqual(['The section no longer exists.'])
    await app.answerAlert('OK')

    await app.press('Edit sections')
    await app.type('Name of section Produce', 'Fruit')
    const produce = app.screen.getByLabel('Name of section Produce')
    await app.press('Delete section Produce')
    const question = app.natives.alerts.at(-1)!
    question.open = false
    await act(async () => {
      question.buttons.find((b) => b.text === 'Delete')!.onPress!()
      produce.blur()
    })
    await app.waitForIdle()
    await app.press('Done')
    expect(app.natives.alerts.at(-1)).toBe(question)
    expect(stored(app).sections).toEqual([])
  })

  it('the name typed in the Edit list dialog is saved on the way to the sections', async () => {
    const app = await open(['Milk'])
    await app.press(/^List name: Groceries/)
    await app.type('List name', ' ')
    expect(app.screen.getByLabel('Add sections').getAttribute('aria-disabled')).toBe('true')
    await app.type('List name', 'Food')
    await app.press('Add sections')
    await app.type('New section name', 'Dairy')
    await app.press('Done')
    expect(app.db.all('SELECT name FROM lists')).toEqual([{ name: 'Food' }])
    expect(stored(app).sections).toEqual(['Dairy'])
  })
})
