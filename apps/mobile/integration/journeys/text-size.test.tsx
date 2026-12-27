/**
 * The text size and spacing settings (#255), from the Settings screen to the screens they change, and over a
 * restart. The clock starts at 09:10 on Wednesday, 9 December, on the wall iPad held upright.
 */
import { expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'

const NOW = '2026-12-09T09:10:00'
const WALL_IPAD = { kind: 'ipad', width: 768, height: 1024, insets: { top: 20, bottom: 0, left: 0, right: 0 }, colorScheme: 'light' } as const
const PHONE = { kind: 'iphone', width: 375, height: 667, insets: { top: 20, bottom: 0, left: 0, right: 0 }, colorScheme: 'light' } as const

const XLARGE = 'Text size: Extra large. Half as large again, to read from across the room'
const LARGE = 'Text size: Large. A quarter larger'
const NORMAL = 'Text size: Normal. For reading up close'
const ROOMY = 'Spacing: Roomy. More space around rows and cards'

const seed: SeedFn = async (ctx) => {
  await seedHousehold(ctx)
  const { repos, driver } = ctx
  const [{ id: household_id }] = await driver.all<{ id: string }>('SELECT id FROM households')
  const [mom, bo] = await repos.members.list(household_id)
  await repos.events.create({ household_id, title: 'Swim lesson', start_time: '2026-12-09T10:00:00', end_time: '2026-12-09T11:00:00', memberIds: [bo.id] })
  for (const [title, day] of [['Ski trip', '20'], ['Winter fair', '23']])
    await repos.events.create({ household_id, title, start_time: `2026-12-${day}T00:00:00`, end_time: `2026-12-${day}T23:59:00`, all_day: true, countdown: true, memberIds: [] })
  await repos.tasks.create({ household_id, title: 'Feed the cat', memberIds: [mom.id] })
  const list = await repos.lists.create({ household_id, name: 'Groceries', list_type: 'shopping' })
  await repos.listItems.create({ list_id: list.id, text: 'Oat milk' })
  await repos.meals.create({ household_id, date: '2026-12-09', meal_type: 'dinner', title: 'Lentil soup' })
}

const style = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>
const size = (app: App, text: RegExp) => style(app.screen.getAllByText(text)[0]).fontSize
/** The nearest element around a text (or itself) whose style names `prop`. */
function around(el: Element, prop: string): Record<string, unknown> {
  for (let e: Element | null = el; e; e = e.parentElement) if (style(e)[prop] !== undefined) return style(e)
  throw new Error(`nothing around it has ${prop}`)
}

async function choose(app: App, ...labels: string[]) {
  await app.navigate('/settings/appearance')
  for (const label of labels) await app.press(label)
}

/** What each of the screens read across a room looks like now: font sizes, fixed boxes, rows. */
async function measure(app: App) {
  await app.navigate('/calendar')
  await app.press('Month view')
  const month = size(app, /^December 2026$/)
  const countdowns = app.screen.getAllByText(/^in \d+ days$/).length

  await app.press('Week view')
  const weekLabel = app.screen.getByText(/^1 PM$|^13:00$/)
  const week = { day: size(app, /^Wed 9$/), hour: around(weekLabel.parentElement!.parentElement!, 'height').height, gutter: around(weekLabel.parentElement!, 'width').width }

  await app.press('Day view')
  const dayLabel = app.screen.getByText(/^1 PM$|^13:00$/)
  const day = { title: size(app, /^Wednesday, December 9$/), hour: around(dayLabel.parentElement!.parentElement!, 'height').height, gutter: around(dayLabel.parentElement!, 'width').width }

  await app.press('Schedule view')
  const listed = app.screen.getByText(/^Swim lesson$/)
  const schedule = { title: style(listed).fontSize, row: around(listed, 'paddingVertical').paddingVertical }
  await app.press('Month view')

  await app.press('Tasks tab')
  await app.press('Wall display')
  // The task list behind the wall display names it too: the wall is drawn last.
  const chore = app.screen.getAllByText(/^Feed the cat$/).at(-1)!
  const row = around(chore, 'minHeight')
  const wall = { title: size(app, /chores$/i), chore: style(chore).fontSize, rowHeight: row.minHeight, rowDirection: row.flexDirection }
  await app.press('Exit wall display')

  await app.press('Lists tab')
  await app.press(/^Groceries, /)
  const item = app.screen.getByText(/^Oat milk$/)
  const list = { item: style(item).fontSize, row: around(item, 'minHeight').minHeight }

  await app.navigate('/meals')
  const meal = size(app, /^Lentil soup$/)

  // A task's title may take a second line with larger text; the floating + stays the size it is.
  await app.press('Tasks tab')
  const card = { lines: app.screen.getByText(/^Feed the cat$/).getAttribute('data-lines'), plus: size(app, /^\+$/) }

  return { month, countdowns, week, day, schedule, wall, list, meal, card }
}

/** `n` grown by `factor`, where `n` is a font size the screen had at the normal setting. */
const times = (n: unknown, factor: number) => (n as number) * factor

it('text size and spacing: chosen in Settings, seen on every wall screen at once, kept after a restart', async () => {
  const app = await renderApp({ seed, now: NOW, device: WALL_IPAD })
  const normal = await measure(app)
  // Nothing chosen: the sizes the app has always had.
  expect(normal.countdowns).toBe(2)
  expect(normal.wall.rowDirection).toBe('row')

  await app.navigate('/settings/appearance')
  const preview = () => app.screen.getByTestId('text-size-preview')
  const previewSize = () => style(Array.from(preview().querySelectorAll('span')).find((s) => s.textContent === 'Feed the cat')!).fontSize as number
  const before = previewSize()
  await app.press(XLARGE)
  // The preview changes with the choice.
  expect(previewSize()).toBe(before * 1.5)
  expect(app.db.all<{ value: string }>(`SELECT value FROM kv WHERE key = 'display.textSize'`).map((r) => JSON.parse(r.value))).toEqual([
    { textSize: 'xlarge', spacing: 'compact' },
  ])
  // A setting of this device: nothing for household sync to send.
  expect(app.db.all(`SELECT * FROM change_log WHERE table_name = 'kv'`)).toEqual([])

  const xlarge = await measure(app)
  expect(xlarge.month).toBe(times(normal.month, 1.5))
  expect(xlarge.week.day).toBe(times(normal.week.day, 1.5))
  expect(xlarge.week.hour).toBe(times(normal.week.hour, 1.5))
  expect(xlarge.week.gutter).toBe(times(normal.week.gutter, 1.5))
  expect(xlarge.day.title).toBe(times(normal.day.title, 1.5))
  expect(xlarge.day.hour).toBe(times(normal.day.hour, 1.5))
  expect(xlarge.day.gutter).toBe(times(normal.day.gutter, 1.5))
  expect(xlarge.schedule.title).toBe(times(normal.schedule.title, 1.5))
  expect(xlarge.wall.title).toBe(times(normal.wall.title, 1.5))
  expect(xlarge.wall.chore).toBe(times(normal.wall.chore, 1.5))
  // A narrow column: the title goes under the checkbox instead of beside it.
  expect(xlarge.wall.rowDirection).toBe('column')
  expect(xlarge.list.item).toBe(times(normal.list.item, 1.5))
  expect(xlarge.meal).toBe(times(normal.meal, 1.5))
  expect([normal.card.lines, xlarge.card.lines]).toEqual(['1', '2'])
  expect(xlarge.card.plus).toBe(normal.card.plus)
  // Fewer countdowns side by side, so each keeps its words.
  expect(xlarge.countdowns).toBe(1)
  // Compact: rows are as they were.
  expect(xlarge.schedule.row).toBe(normal.schedule.row)
  expect(xlarge.list.row).toBe(normal.list.row)
  expect(xlarge.wall.rowHeight).toBe(normal.wall.rowHeight)

  await app.relaunch()
  expect(await measure(app)).toEqual(xlarge)

  await choose(app, LARGE, ROOMY)
  const large = await measure(app)
  expect(large.month).toBe(times(normal.month, 1.25))
  expect(large.wall.chore).toBe(times(normal.wall.chore, 1.25))
  expect(large.list.item).toBe(times(normal.list.item, 1.25))
  // Roomy: more air in rows.
  expect(large.schedule.row).toBeGreaterThan(normal.schedule.row as number)
  expect(large.list.row).toBeGreaterThan(normal.list.row as number)
  expect(large.wall.rowHeight).toBeGreaterThan(normal.wall.rowHeight as number)

  await choose(app, NORMAL, 'Spacing: Compact. More fits on the screen')
  expect(await measure(app)).toEqual(normal)
}, 120_000)

it('on a phone: two-line week headers, a narrower gutter, and meal cells that stay legible', async () => {
  const app = await renderApp({ seed, now: NOW, device: PHONE })
  await app.press('Calendar tab')
  await app.press('Week view')
  expect(app.screen.getByText(/^Wed 9$/).textContent).toBe('Wed 9')
  await app.navigate('/meals')
  const meal = size(app, /^Lentil soup$/)

  await choose(app, XLARGE)
  await app.navigate('/calendar')
  await app.press('Week view')
  const header = app.screen.getByText(/^Wed\s9$/)
  expect(header.textContent).toBe('Wed\n9')
  expect(style(header).fontSize).toBe(18)
  const hour = app.screen.getByText(/^1 PM$|^13:00$/)
  expect(around(hour.parentElement!, 'width').width).toBe(62)

  await app.navigate('/meals')
  // Four columns share the phone: the cells keep their size, the day labels beside them grow.
  expect(size(app, /^Lentil soup$/)).toBe(meal)
  expect(size(app, /^Wed$/)).toBeGreaterThan(14)
})
