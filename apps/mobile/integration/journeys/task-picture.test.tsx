/**
 * The picture of a task (#247), from the form to every screen that shows it.
 * The task is created and changed through the UI; the test reads the row and
 * its change_log entry from the database file.
 */
import { expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'

const stored = (app: App) => app.db.all('SELECT title, icon FROM tasks ORDER BY title')
/** The pictures on screen (in the topmost sheet when one is up). */
const pictures = (app: App) => app.screen.queryByTestId('task-picture')?.textContent ?? null

it('a new task keeps the picture chosen in the form, and the card, the task page and "Mark done for" show it', async () => {
  const app = await renderApp({ seed: 'household' })
  await app.press('Tasks tab')
  await app.press('Create new task')
  await app.type('Task title', 'Brush teeth')
  await app.press('Add a picture')
  await app.press('Toothbrush')
  await app.press('Save task')

  expect(app.screen.dialogs()).toEqual([])
  expect(stored(app)).toEqual([{ title: 'Brush teeth', icon: '🪥' }])
  expect(app.db.all(`SELECT op FROM change_log WHERE table_name = 'tasks'`)).toEqual([{ op: 'I' }])
  await app.press('Show all tasks')
  expect(pictures(app)).toBe('🪥')

  // After a cold start it comes from the file.
  await app.relaunch()
  const { id } = app.db.get<{ id: string }>('SELECT id FROM tasks')!
  await app.navigate(`/task/${id}`)
  expect(app.route().pathname).toBe(`/task/${id}`)
  expect(pictures(app)).toBe('🪥')

  // The sheet is a Modal, so only its own content is searched here.
  await app.press('Mark done for a family member')
  expect(app.screen.dialogs()).toHaveLength(1)
  expect(app.screen.has('Brush teeth')).toBe(true)
  expect(pictures(app)).toBe('🪥')
  await app.press('Cancel')

  // Taking it away through the form clears the column and both screens.
  await app.press('Edit task')
  await app.press('Remove picture')
  await app.press('Save task')
  expect(stored(app)).toEqual([{ title: 'Brush teeth', icon: null }])
  expect(pictures(app)).toBeNull()
  await app.press('Mark done for a family member')
  expect(app.screen.has('Brush teeth')).toBe(true)
  expect(pictures(app)).toBeNull()
  await app.press('Cancel')
})
