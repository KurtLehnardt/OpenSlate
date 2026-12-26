/**
 * The colour of a list (#249): chosen in the New List dialog, changed and
 * removed in the Edit list dialog. The test reads the row and its change_log
 * entries from the database file, and finds the colour on the card and the
 * header, on the iPad (two panes) and on an iPhone (pushed screen).
 */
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
