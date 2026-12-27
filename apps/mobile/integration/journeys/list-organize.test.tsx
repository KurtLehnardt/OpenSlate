/**
 * "Organize" on a shopping list (#251) through the real screens: the question,
 * what it leaves and writes. The test reads the rows and their change_log
 * entries back from the database file.
 */
import { describe, expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'

/** The list on the screen, headings with a '#', in order. */
const shown = (app: App) =>
  Array.from(app.screen.getByTestId('list-items').querySelectorAll('[role="checkbox"], [role="header"]')).map((el) =>
    el.getAttribute('role') === 'header' ? `# ${el.textContent}` : el.getAttribute('aria-label')!
  )
const stored = (app: App) =>
  app.db.all<{ text: string; checked: number; section: string | null }>(
    `SELECT i.text, i.checked, s.text AS section FROM list_items i LEFT JOIN list_items s ON s.id = i.section_id WHERE i.is_section = 0 ORDER BY i.sort_order, i.id`
  ).map((r) => `${r.section ? `${r.section}: ` : ''}${r.checked ? '✓ ' : ''}${r.text}`)
const writes = (app: App) => app.db.get<{ n: number }>("SELECT count(*) AS n FROM change_log WHERE table_name = 'list_items'")!.n

const TYPED = ['paper towels', 'bread', '2 milk', 'whatsit', 'Milk', 'ice cream', '1 lb apples', 'eggs', '2 lb apples', 'peanut butter', 'kale']
const ORGANIZED = ['3 lb apples', '✓ kale', '3 milk', 'eggs', 'bread', 'ice cream', 'peanut butter', 'paper towels', 'whatsit']

/** A list with these items, made outside the screen, then opened. */
async function open(texts: string[], opts: { sections?: Record<string, string[]>; device?: 'iphone'; type?: 'todo' } = {}): Promise<App> {
  const app = await renderApp({ seed: 'household', ...(opts.device ? { device: opts.device } : {}) })
  const { id: household_id } = app.db.get<{ id: string }>('SELECT id FROM households')!
  const repos = await app.repos()
  const list = await repos.lists.create({ household_id, name: 'Weekend', ...(opts.type && { list_type: opts.type }) })
  for (const text of texts) await repos.listItems.create({ list_id: list.id, text, checked: text === 'kale' })
  for (const [name, items] of Object.entries(opts.sections ?? {})) {
    const s = await repos.listSections.create({ list_id: list.id, name })
    for (const text of items) await repos.listItems.create({ list_id: list.id, text, section_id: s.id })
  }
  await app.waitForIdle()
  await app.press('Lists tab')
  if (opts.device) await app.press(/^Weekend, /)
  return app
}

describe('Organize', () => {
  for (const device of [undefined, 'iphone'] as const) {
    it(`on the ${device ?? 'iPad'}: asks, merges and sorts, and there is nothing to do the second time`, async () => {
      const app = await open(TYPED, { device })
      const before = writes(app)

      await app.press('Organize')
      expect(app.natives.alerts.at(-1)).toMatchObject({
        title: 'Organize list',
        message: 'Merge 2 duplicates and sort 9 items by category?\n\n“2 milk” and “Milk” become “3 milk”\n“1 lb apples” and “2 lb apples” become “3 lb apples”',
      })
      await app.answerAlert('Cancel')
      expect(writes(app)).toBe(before)

      await app.press('Organize')
      await app.answerAlert('Organize')
      expect(stored(app)).toEqual(ORGANIZED)
      expect(shown(app)).toEqual(ORGANIZED.map((t) => (t.startsWith('✓ ') ? `${t.slice(2)}, checked` : `${t}, unchecked`)))
      expect(app.screen.has('Merged 2 duplicates and sorted the list')).toBe(true)
      expect(app.natives.announcements).toContain('Merged 2 duplicates and sorted the list')

      const after = writes(app)
      await app.press('Organize')
      expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Nothing to organize' })
      await app.answerAlert('OK')
      expect(writes(app)).toBe(after)

      await app.relaunch()
      await app.press('Lists tab')
      if (device) await app.press(/^Weekend, /)
      expect(stored(app)).toEqual(ORGANIZED)
    })
  }

  it('sorts within each section, and no item leaves its section', async () => {
    const app = await open(['soap', 'bananas'], { sections: { Party: ['soda', 'cake', 'bananas'], Home: ['rice', 'rice'] } })
    await app.press('Organize')
    expect(app.natives.alerts.at(-1)?.message).toBe(
      'Merge 2 duplicates and sort 3 items by category, each within its section?\n\n“bananas” and “bananas” become “bananas”\n“rice” and “rice” become “rice”'
    )
    await app.answerAlert('Organize')
    // "bananas" without a section merges into the one in Party.
    expect(stored(app)).toEqual(['soap', 'Party: bananas', 'Party: cake', 'Party: soda', 'Home: rice'])
  })

  it('asks again when an item arrives while the question is up, as from another device', async () => {
    const app = await open(['bread', 'kale'])
    await app.press('Organize')
    const repos = await app.repos()
    const { id } = app.db.get<{ id: string }>("SELECT id FROM lists WHERE name = 'Weekend'")!
    await repos.listItems.create({ list_id: id, text: 'kale' })
    await app.answerAlert('Organize')
    expect(app.natives.alerts.at(-1)?.message).toBe('Merge 1 duplicate and sort 2 items by category?\n\n“kale” (checked) and “kale” become “kale”')
    expect(stored(app)).toEqual(['bread', '✓ kale', 'kale'])
    await app.answerAlert('Organize')
    // The unchecked one stays.
    expect(stored(app)).toEqual(['kale', 'bread'])
  })

  it('is not there on a to-do list', async () => {
    const app = await open(['bread', 'bread'], { type: 'todo' })
    expect(app.screen.queryByLabel('Organize')).toBeNull()
  })
})
