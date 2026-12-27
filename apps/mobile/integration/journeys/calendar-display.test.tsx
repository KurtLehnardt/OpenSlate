/**
 * The calendar display settings (#254), from the Settings screen to the calendar and the meal plan, and over a
 * restart. The clock starts at 09:00 on Tuesday, 1 December.
 */
import { expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'

const HOUR = 3_600_000
const stored = (app: App) => app.db.all<{ value: string }>(`SELECT value FROM kv WHERE key = 'calendar.display'`).map((r) => JSON.parse(r.value))
const style = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>

/** The names over the columns of the month grid. */
function monthHeader(app: App): string[] {
  const row = app.screen.getByText(/^Sun$/).parentElement!.parentElement!
  return Array.from(row.children, (c) => c.textContent!)
}
const monthCell = (app: App, day: string) => app.screen.getByLabel(new RegExp(`^${day},`))
/** The fills of the event dots of a month cell, in time order (this iPad's month shows dots beside the day list). */
const dots = (app: App, day: string) => Array.from(monthCell(app, day).lastElementChild!.children, (c) => style(c).backgroundColor)
const block = (app: App, title: string) => style(app.screen.getByLabel(new RegExp(`^${title},`))).backgroundColor
/** The text colour of an event's title in a schedule list. */
const listed = (app: App, title: string) => style(app.screen.getByText(new RegExp(`^${title}$`))).color
/** The fill of a day heading in a schedule list. */
const heading = (app: App, day: RegExp) => style(app.screen.getByText(day).parentElement!).backgroundColor
const SATURDAY = /^Saturday, Dec(ember)? 5$/
const FRIDAY = /^Friday, Dec(ember)? 4$/
const mealDays = (app: App) => app.screen.getAllByText(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/).map((e) => e.textContent)

async function addEvents(app: App) {
  const [{ id: household_id }] = app.db.all<{ id: string }>('SELECT id FROM households')
  const repos = await app.repos()
  const add = (title: string, start_time: string, end_time: string) =>
    repos.events.create({ household_id, title, start_time, end_time, memberIds: [] })
  await add('Early swim', '2026-12-01T07:00:00', '2026-12-01T08:00:00')
  await add('Choir', '2026-12-01T18:00:00', '2026-12-01T19:00:00')
  await app.waitForIdle()
}

it('week start, dimmed past events and shaded weekends: chosen in Settings, seen on the calendar and the meal plan, kept after a restart', async () => {
  const app = await renderApp({ seed: 'household' })
  await addEvents(app)
  await app.press('Calendar tab')

  // Nothing chosen: the calendar as it has always been.
  expect(monthHeader(app)).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])
  const [swim, choir] = dots(app, 'December 1')
  const full = choir
  expect(full).toBeDefined()
  expect(swim).toBe(full)
  expect(style(monthCell(app, 'December 5')).backgroundColor).toBeUndefined()

  await app.navigate('/settings/appearance')
  await app.press('Week starts on: Saturday')
  await app.press('Dim past events')
  await app.press('Shade weekends')
  expect(stored(app)).toEqual([{ weekStart: 6, dimPast: true, shadeWeekends: true }])
  // A setting of this device: nothing for household sync to send.
  expect(app.db.all(`SELECT * FROM change_log WHERE table_name = 'kv'`)).toEqual([])

  const check = async () => {
    await app.navigate('/calendar')
    await app.press('Month view')
    expect(monthHeader(app)).toEqual(['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'])
    expect(style(monthCell(app, 'December 5')).backgroundColor).toBeDefined()
    expect(style(monthCell(app, 'December 7')).backgroundColor).toBeUndefined()
    const [past, ahead] = dots(app, 'December 1')
    expect(past).not.toBe(full)
    expect(ahead).toBe(full)
    // The day's list beside the month, on this wide screen.
    expect(listed(app, 'Early swim')).not.toBe(listed(app, 'Choir'))
    await app.press(/^December 5,/)
    const weekendFill = heading(app, SATURDAY)
    await app.press(/^December 4,/)
    expect(heading(app, FRIDAY)).not.toBe(weekendFill)
    await app.press('Jump to today')

    await app.press('Week view')
    expect(app.screen.getAllByText(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d+$/).map((e) => e.textContent)).toEqual(
      ['Sat 28', 'Sun 29', 'Mon 30', 'Tue 1', 'Wed 2', 'Thu 3', 'Fri 4']
    )
    expect(block(app, 'Early swim')).not.toBe(full)
    expect(block(app, 'Choir')).toBe(full)
    expect(app.screen.getByTestId('weekend-shade-0')).toBeDefined()
    await app.press('Next week')
    expect(app.screen.getByText(/^Sat 5$/)).toBeTruthy()
    expect(app.screen.queryByText(/^Fri 4$/)).toBeNull()
    await app.press('Previous week')
    expect(app.screen.getByText(/^Sat 28$/)).toBeTruthy()

    await app.press('Meals tab')
    expect(mealDays(app)).toEqual(['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'])
  }
  await check()
  await app.relaunch()
  await check()
  await app.navigate('/calendar')
  expect(stored(app)).toEqual([{ weekStart: 6, dimPast: true, shadeWeekends: true }])

  // The wall stays on: the evening's event fades once it is over.
  await app.advance(10 * HOUR + 1000)
  await app.press('Month view')
  expect(dots(app, 'December 1')[1]).not.toBe(full)
})

it('a change of the week start moves an open week view at once, around the same days', async () => {
  const app = await renderApp({ seed: 'household' })
  await app.press('Calendar tab')
  await app.press('Week view')
  expect(app.screen.getByText(/^Sun 29$/)).toBeTruthy()
  await app.navigate('/settings/appearance')
  await app.press('Week starts on: Monday')
  await app.navigate('/calendar')
  await app.press('Week view')
  expect(app.screen.getAllByText(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d+$/).map((e) => e.textContent)).toEqual(
    ['Mon 30', 'Tue 1', 'Wed 2', 'Thu 3', 'Fri 4', 'Sat 5', 'Sun 6']
  )
})

it('on an iPhone the month grid, the day and the schedule take the settings too', async () => {
  const app = await renderApp({ seed: 'household', device: 'iphone' })
  await addEvents(app)
  await app.navigate('/settings/appearance')
  await app.press('Week starts on: Monday')
  await app.press('Dim past events')
  await app.press('Shade weekends')
  await app.navigate('/calendar')

  expect(monthHeader(app)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
  expect(style(monthCell(app, 'December 5')).backgroundColor).toBeDefined()
  const [past, ahead] = dots(app, 'December 1')
  expect(past).not.toBe(ahead)

  await app.press('Day view')
  expect(block(app, 'Early swim')).not.toBe(block(app, 'Choir'))
  expect(app.screen.queryByTestId('weekend-shade')).toBeNull()
  for (let i = 0; i < 4; i++) await app.press('Next day')
  expect(app.screen.getByTestId('weekend-shade')).toBeDefined()

  await app.press('Jump to today')
  await app.press('Schedule view')
  const title = (name: string) => style(app.screen.getByText(new RegExp(`^${name}$`)))
  expect(title('Early swim').color).not.toBe(title('Choir').color)
})

it('the Today button brings back the week of today', async () => {
  const app = await renderApp({ seed: 'household' })
  await app.press('Calendar tab')
  await app.press('Week view')
  await app.press('Next week')
  await app.press('Next week')
  expect(app.screen.queryByText(/^Tue 1$/)).toBeNull()
  await app.press('Jump to today')
  expect(app.screen.getByText(/^Tue 1$/)).toBeDefined()
})

it('a week chosen with the arrows keeps its days when the week start changes', async () => {
  const app = await renderApp({ seed: 'household' })
  await app.press('Calendar tab')
  await app.press('Week view')
  await app.press('Next week')
  expect(app.screen.getByText(/^Sun 6$/)).toBeDefined()
  // Settings over the calendar and back again: the calendar stays on the week that was chosen.
  await app.navigate('/settings/appearance')
  await app.press('Week starts on: Monday')
  await app.press('Back')
  expect(app.screen.getByText(/^Mon 7$/)).toBeDefined()
  expect(app.screen.queryByText(/^Mon 30$/)).toBeNull()
})

it.each(['ipad', 'iphone'] as const)('%s: "over" is judged by the household clock, not the device clock', async (device) => {
  const app = await renderApp({ seed: 'household', device })
  await addEvents(app)
  const repos = await app.repos()
  const [{ id }] = app.db.all<{ id: string }>('SELECT id FROM households')
  // 09:00 on this device is 06:00 at home: the 07:00 swim has not begun.
  await repos.households.update({ id, timezone: 'America/Los_Angeles' })
  await app.waitForIdle()
  await app.navigate('/settings/appearance')
  await app.press('Dim past events')
  await app.navigate('/calendar')

  const views = async () => {
    const seen: boolean[] = []
    await app.press('Month view')
    const [swim, choir] = dots(app, 'December 1')
    seen.push(swim !== choir)
    // The wide screen lists the day beside the month.
    if (device === 'ipad') seen.push(listed(app, 'Early swim') !== listed(app, 'Choir'))
    await app.press('Week view')
    seen.push(block(app, 'Early swim') !== block(app, 'Choir'))
    await app.press('Day view')
    seen.push(block(app, 'Early swim') !== block(app, 'Choir'))
    await app.press('Schedule view')
    seen.push(listed(app, 'Early swim') !== listed(app, 'Choir'))
    return seen
  }
  const count = device === 'ipad' ? 5 : 4
  expect(await views()).toEqual(Array(count).fill(false))
  await app.advance(3 * HOUR)
  expect(await views()).toEqual(Array(count).fill(true))
})

it('on an iPhone the schedule shades its weekend days', async () => {
  const app = await renderApp({ seed: 'household', device: 'iphone' })
  await app.navigate('/settings/appearance')
  await app.press('Shade weekends')
  await app.navigate('/calendar')
  await app.press('Schedule view')
  expect(heading(app, SATURDAY)).not.toBe(heading(app, FRIDAY))
})
