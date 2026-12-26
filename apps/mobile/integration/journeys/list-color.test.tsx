/**
 * The colour of a list (#249): chosen in the New List dialog, changed and
 * removed in the Edit list dialog. The test reads the row and its change_log
 * entries from the database file, and finds the colour on the card and the
 * header, on the iPad (two panes) and on an iPhone (pushed screen).
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { EVENT_COLOR_OPTIONS } from '../../lib/event-colors'
import { renderApp, type App } from '../harness/app'

const TEAL = EVENT_COLOR_OPTIONS[9].value
const RED = EVENT_COLOR_OPTIONS[3].value

const stored = (app: App) => app.db.all('SELECT name, color FROM lists ORDER BY name')
const ops = (app: App) => app.db.all<{ op: string }>(`SELECT op FROM change_log WHERE table_name = 'lists' ORDER BY seq`).map((r) => r.op)
const fill = (app: App, testId: string) => {
  const el = app.screen.queryByTestId(testId)
  return el ? (JSON.parse(el.getAttribute('data-style')!) as { backgroundColor: string }).backgroundColor : null
}
const selected = (app: App, label: string) => app.screen.getByLabel(label).getAttribute('aria-selected')

describe('list colour', () => {
  it('on the iPad: chosen when the list is created, then changed and removed', async () => {
    const app = await renderApp({ seed: 'household' })
    await app.press('Lists tab')
    await app.press('Create new list')
    expect(selected(app, 'No color')).toBe('true')
    await app.type('List name', 'Groceries')
    await app.press('Color Teal')
    expect(selected(app, 'Color Teal')).toBe('true')
    await app.press('Create list')

    expect(app.screen.dialogs()).toEqual([])
    expect(stored(app)).toEqual([{ name: 'Groceries', color: TEAL }])
    expect(app.screen.getByLabel('Groceries, Shopping list, No items, Teal color')).toBeTruthy()
    expect(fill(app, 'list-color-tile')).toBe(TEAL)
    expect(fill(app, 'list-color-pill')).toBe(TEAL)

    // The next new list starts without a colour.
    await app.press('Create new list')
    expect(selected(app, 'No color')).toBe('true')
    await app.press('Cancel')

    // It comes back from the file, and is changed in the Edit list dialog.
    await app.relaunch()
    await app.press('Lists tab')
    await app.press('List name: Groceries, Teal color. Tap to edit')
    expect(selected(app, 'Color Teal')).toBe('true')
    await app.press('Color Red')
    await app.press('Save list')
    expect(app.screen.dialogs()).toEqual([])
    expect(stored(app)).toEqual([{ name: 'Groceries', color: RED }])
    expect(ops(app)).toEqual(['I', 'U'])
    expect(app.screen.getByLabel('Groceries, Shopping list, No items, Red color')).toBeTruthy()
    expect(fill(app, 'list-color-tile')).toBe(RED)
    expect(fill(app, 'list-color-pill')).toBe(RED)

    await app.press('List name: Groceries, Red color. Tap to edit')
    await app.press('No color')
    await app.press('Save list')
    expect(stored(app)).toEqual([{ name: 'Groceries', color: null }])
    expect(app.screen.getByLabel('Groceries, Shopping list, No items')).toBeTruthy()
    expect(fill(app, 'list-color-tile')).toBeNull()
    expect(fill(app, 'list-color-pill')).toBeNull()
  })

  it('on an iPhone: a list without a colour gets one while it is renamed', async () => {
    const app = await renderApp({ seed: 'household', device: 'iphone' })
    await app.press('Lists tab')
    await app.press('Create new list')
    await app.type('List name', 'Chores')
    await app.press('Create list')
    expect(stored(app)).toEqual([{ name: 'Chores', color: null }])

    await app.press('Chores, Shopping list, No items')
    await app.press('List name: Chores. Tap to edit')
    await app.type('List name', 'Jobs')
    await app.press('Color Red')
    await app.press('Save list')

    expect(stored(app)).toEqual([{ name: 'Jobs', color: RED }])
    expect(app.screen.getByLabel('List name: Jobs, Red color. Tap to edit')).toBeTruthy()
    expect(fill(app, 'list-color-pill')).toBe(RED)
    await app.press('Back')
    expect(app.screen.getByLabel('Jobs, Shopping list, No items, Red color')).toBeTruthy()
    expect(fill(app, 'list-color-tile')).toBe(RED)
  })
})

/** A list written outside the screen, as household sync would. */
const synced = async (app: App, name: string, color: string | null = null) => {
  const { id } = app.db.get<{ id: string }>('SELECT id FROM households')!
  const list = await (await app.repos()).lists.create({ household_id: id, name, color })
  await app.waitForIdle()
  return list.id
}
const title = (app: App) => app.screen.getByLabel(/^List name: /)

describe('the list dialogs while something else happens', () => {
  it('a list deleted on another device takes its dialog along, so Save cannot rename the next list', async () => {
    const app = await renderApp({ seed: 'household' })
    const id = await synced(app, 'Food', TEAL)
    await synced(app, 'Other')
    await app.press('Lists tab')
    await app.press(title(app))
    await app.type('List name', 'Typed')

    await (await app.repos()).lists.remove(id)
    await app.waitForIdle()

    expect(app.screen.dialogs()).toEqual([])
    expect(title(app).getAttribute('aria-label')).toBe('List name: Other. Tap to edit')
    expect(stored(app)).toEqual([{ name: 'Other', color: null }])
  })

  it('a rename from another device while the dialog is open survives a colour change', async () => {
    const app = await renderApp({ seed: 'household' })
    const id = await synced(app, 'Food', TEAL)
    await app.press('Lists tab')
    await app.press(title(app))

    await (await app.repos()).lists.update(id, { name: 'Shop' })
    await app.waitForIdle()
    await app.press('Color Red')
    await app.press('Save list')

    expect(stored(app)).toEqual([{ name: 'Shop', color: RED }])
  })

  it('return on a blank name keeps the Edit list dialog open and writes nothing', async () => {
    const app = await renderApp({ seed: 'household' })
    await synced(app, 'Food')
    await app.press('Lists tab')
    await app.press(title(app))
    await app.type('List name', '   ')
    await app.submit('List name')

    expect(app.screen.dialogs()).toHaveLength(1)
    expect(stored(app)).toEqual([{ name: 'Food', color: null }])
    expect(ops(app)).toEqual(['I'])
  })

  for (const [what, change] of [['a changed', true], ['an untouched', false]] as const) {
    it(`Save on ${what} list that was deleted meanwhile says that it no longer exists`, async () => {
      const app = await renderApp({ seed: 'household', device: 'iphone' })
      const id = await synced(app, 'Food', TEAL)
      await app.press('Lists tab')
      await app.press(/^Food, /)
      await app.press(title(app))
      if (change) await app.type('List name', 'Typed')

      await (await app.repos()).lists.remove(id)
      await app.waitForIdle()
      await app.press('Save list')

      expect(app.natives.alerts.map((a) => a.title)).toEqual(['The list no longer exists'])
      await app.answerAlert('OK')
      expect(app.screen.dialogs()).toEqual([])
      expect(stored(app)).toEqual([])
    })
  }

  it('a double tap on Create makes one list', async () => {
    const app = await renderApp({ seed: 'household' })
    await app.press('Lists tab')
    await app.press('Create new list')
    await app.type('List name', 'Twice')
    const create = app.screen.getByLabel('Create list')
    await act(async () => {
      create.click()
      create.click()
    })
    await app.waitForIdle()

    expect(stored(app)).toEqual([{ name: 'Twice', color: null }])
  })

  it('a list that cannot be created is reported, and the dialog keeps what was entered', async () => {
    const app = await renderApp({ seed: 'household' })
    const db = await (await import('../../lib/db/client')).getDb()
    await db.exec(`CREATE TEMP TRIGGER no_new_lists BEFORE INSERT ON lists BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
    await app.press('Lists tab')
    await app.press('Create new list')
    await app.type('List name', 'Food')
    await app.press('Color Teal')
    await app.press('Create list')

    expect(app.natives.alerts.map((a) => a.title)).toEqual(['Could not create the list'])
    await app.answerAlert('OK')
    expect(app.screen.getByLabel('List name')).toHaveProperty('value', 'Food')
    expect(selected(app, 'Color Teal')).toBe('true')
    expect(stored(app)).toEqual([])

    // It can be tried again.
    await db.exec('DROP TRIGGER no_new_lists')
    await app.press('Create list')
    expect(stored(app)).toEqual([{ name: 'Food', color: TEAL }])
  })

  it('the default list choices in Meal planning show each list colour', async () => {
    const app = await renderApp({ seed: 'household' })
    await synced(app, 'Food', TEAL)
    await synced(app, 'Hardware')
    await app.navigate('/settings/meal-planning')

    const coloured = app.screen.getByLabel('Shopping list Food, Teal color')
    const dot = coloured.querySelector<HTMLElement>('[data-testid="list-color-dot"]')!
    expect((JSON.parse(dot.getAttribute('data-style')!) as { backgroundColor: string }).backgroundColor).toBe(TEAL)
    for (const plain of ['Shopping list Hardware', 'Use the default shopping list']) {
      expect(app.screen.getByLabel(plain).querySelector('[data-testid="list-color-dot"]')).toBeNull()
    }
    const chip = JSON.parse(coloured.getAttribute('data-style')!) as Record<string, unknown>
    expect(chip.maxWidth).toBe('100%')
    const name = coloured.querySelector('span span[data-style], span[data-style]')!
    expect((JSON.parse(name.getAttribute('data-style')!) as Record<string, unknown>).flexShrink).toBe(1)
  })
})
