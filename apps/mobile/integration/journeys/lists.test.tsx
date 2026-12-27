/**
 * J2, a grocery item on the Lists tab, from a household that finished
 * onboarding. The item is added through the UI; the test then reads the row
 * and its change_log entry from the database file and checks the item is
 * still there after a cold start (new module graph, same file).
 *
 * The iPad (the default device) shows the list beside the list of lists
 * (TwoPane); an iPhone pushes the list screen (app/list/[id].tsx). Both are
 * walked, because they reach ListDetail through different routes.
 */
import { describe, expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'

type ItemRow = { id: string; list_id: string; text: string; checked: number; sort_order: number }
type LogRow = { table_name: string; row_id: string; op: string }

/** Lists tab, +, name it, Create: a shopping list (the default type). */
async function createList(app: App, name: string) {
  await app.press('Lists tab')
  expect(app.route().pathname).toBe('/lists')
  expect(app.screen.has('No lists yet')).toBe(true)
  await app.press('Create new list')
  await app.type('List name', name)
  expect(app.screen.getByLabel('List type Shopping').getAttribute('aria-selected')).toBe('true')
  await app.press('Create list')
  // The new-list sheet is gone and the card counts no items.
  expect(app.screen.queryByLabel('List name')).toBeNull()
  expect(app.screen.getByLabel(`${name}, Shopping list, No items`)).toBeTruthy()
}

/** The list and its items as stored, and one change_log insert per row (what household sync pushes). */
function expectStored(app: App, listName: string, texts: string[]): ItemRow[] {
  const lists = app.db.all<{ id: string; name: string; list_type: string }>('SELECT id, name, list_type FROM lists')
  expect(lists).toEqual([{ id: expect.any(String), name: listName, list_type: 'shopping' }])
  const items = app.db.all<ItemRow>('SELECT id, list_id, text, checked, sort_order FROM list_items ORDER BY sort_order')
  expect(items).toEqual(texts.map((text) => ({ id: expect.any(String), list_id: lists[0].id, text, checked: 0, sort_order: expect.any(Number) })))
  const log = app.db.all<LogRow>("SELECT table_name, row_id, op FROM change_log WHERE table_name IN ('lists', 'list_items') ORDER BY seq")
  expect(log).toEqual([
    { table_name: 'lists', row_id: lists[0].id, op: 'I' },
    ...items.map((i) => ({ table_name: 'list_items', row_id: i.id, op: 'I' })),
  ])
  return items
}

describe('J2 lists: add a grocery item', () => {
  it('on the iPad: adds the item in the detail pane, stores it, and shows it after a cold start', async () => {
    const app = await renderApp({ seed: 'household' })
    expect(app.route().pathname).toBe('/calendar')

    await createList(app, 'Groceries')
    // Wide iPad: the list opens beside the list of lists, no navigation.
    expect(app.route().pathname).toBe('/lists')
    expect(app.screen.getByLabel('List name: Groceries. Tap to edit')).toBeTruthy()
    expect(app.screen.has('No items')).toBe(true)

    await app.type('Add item to list', 'Milk')
    await app.press('Add item')

    // The row is on screen, the field is cleared and the card's count followed.
    expect(app.screen.getByLabel('Milk, unchecked')).toBeTruthy()
    expect(app.screen.getByLabel('Add item to list')).toHaveProperty('value', '')
    expect(app.screen.getByLabel('Groceries, Shopping list, 0/1 done')).toBeTruthy()
    const [milk] = expectStored(app, 'Groceries', ['Milk'])

    // A write from outside the screen (household sync, another screen) reaches it through the
    // change bus alone: no mutation invalidates anything here.
    const repos = await app.repos()
    await repos.listItems.create({ list_id: milk.list_id, text: '2 lb apples' })
    await app.waitForIdle()
    expect(app.screen.getByLabel('2 lb apples, unchecked')).toBeTruthy()
    expect(app.screen.getByLabel('Groceries, Shopping list, 0/2 done')).toBeTruthy()

    // Cold start: the app opens on the calendar; the list and its items come back from the file.
    await app.relaunch()
    expect(app.route().pathname).toBe('/calendar')
    expect(app.screen.queryByText('Milk')).toBeNull()
    await app.press('Lists tab')
    expect(app.screen.getByLabel('Groceries, Shopping list, 0/2 done')).toBeTruthy()
    expect(app.screen.getByLabel('Milk, unchecked')).toBeTruthy()
    expect(app.screen.getByLabel('2 lb apples, unchecked')).toBeTruthy()
    expect(expectStored(app, 'Groceries', ['Milk', '2 lb apples'])[0].id).toBe(milk.id)
  })

  it('on an iPhone: opens the list as a pushed screen and adds the item there', async () => {
    const app = await renderApp({ seed: 'household', device: 'iphone' })
    await createList(app, 'Groceries')

    // Narrow window: the card pushes /list/[id] onto the root stack, with a header and a back button.
    await app.press('Groceries, Shopping list, No items')
    const list = app.db.get<{ id: string }>('SELECT id FROM lists')!
    expect(app.route()).toMatchObject({ pathname: `/list/${list.id}`, params: { id: list.id }, stack: ['(tabs)', 'list/[id]'] })
    // ListDetail sets its header through <Stack.Screen options>: back, the name and "More" only (issue #481).
    const bar = app.screen.getByTestId('stack-header')
    expect(Array.from(bar.querySelectorAll('[role="button"]'), (b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      'Back',
      'List name: Groceries. Tap to edit',
      'More',
    ])

    await app.type('Add item to list', 'Milk')
    await app.submit('Add item to list')
    expect(app.screen.getByLabel('Milk, unchecked')).toBeTruthy()
    expectStored(app, 'Groceries', ['Milk'])

    // Back to the tab, which refetched while it was covered.
    await app.press('Back')
    expect(app.route()).toMatchObject({ pathname: '/lists', stack: ['(tabs)'] })
    expect(app.screen.getByLabel('Groceries, Shopping list, 0/1 done')).toBeTruthy()

    await app.relaunch()
    await app.press('Lists tab')
    await app.press('Groceries, Shopping list, 0/1 done')
    expect(app.screen.getByLabel('Milk, unchecked')).toBeTruthy()
  })

  it('on an iPhone: from the grocery list back to all lists, also after a link started the app (issue #481)', async () => {
    const app = await renderApp({ seed: 'household', device: 'iphone' })
    await createList(app, 'Groceries')
    await app.press('Create new list')
    await app.type('List name', 'Hardware')
    await app.press('Create list')
    const bothLists = () => {
      expect(app.route()).toMatchObject({ pathname: '/lists', stack: ['(tabs)'] })
      expect(app.screen.getByLabel('Groceries, Shopping list, No items')).toBeTruthy()
      expect(app.screen.getByLabel('Hardware, Shopping list, No items')).toBeTruthy()
    }

    await app.press('Groceries, Shopping list, No items')
    await app.press('Back')
    bothLists()

    // A link that starts the app opens the list with nothing behind it.
    const { id } = app.db.get<{ id: string }>("SELECT id FROM lists WHERE name = 'Groceries'")!
    await app.relaunch(`/list/${id}`)
    expect(app.route()).toMatchObject({ pathname: `/list/${id}`, stack: ['list/[id]'] })
    await app.press('Back')
    bothLists()

    // Delete is in "More"; from such a start it also ends on all lists.
    await app.relaunch(`/list/${id}`)
    await app.press('More')
    const sheet = app.natives.actionSheets.at(-1)!
    expect(sheet.options.options).toEqual(['List type: Shopping', 'Delete list', 'Cancel'])
    sheet.callback(1)
    await app.waitForIdle()
    await app.answerAlert('Delete')
    expect(app.route()).toMatchObject({ pathname: '/lists', stack: ['(tabs)'] })
    expect(app.screen.queryByText('Groceries')).toBeNull()
    expect(app.db.all('SELECT name FROM lists')).toEqual([{ name: 'Hardware' }])
  })
})
