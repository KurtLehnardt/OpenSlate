/**
 * "What is on today", "what is for dinner" and a spoken event beside the real screens (docs/specs/smart-home.md 5.3): what
 * is said is what the Today screen shows, and what is added is what the event form saves.
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import type { Command, CommandResult } from '../../lib/commands/types'
import { saveTodaySettings } from '../../lib/today/store'
import { ID, seedEverything, withDeviceCalendar } from '../dataflow/fixture'
import { renderApp, type App, type RenderAppOptions } from '../harness/app'
import type { SeedContext, SeedFn } from '../harness/seed'
import type { World } from '../harness/world'

let n = 0
/** What the native bridge does, on the database of the running app, at the time of its clock. */
async function run(app: App, command: Command, id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`): Promise<CommandResult & { id: string }> {
  const { runCommand } = await import('../../lib/commands/run')
  const { getDb } = await import('../../lib/db/client')
  const { isPadDevice } = await import('../../hooks/useDeviceMode')
  const envelope = { version: 1, id, command, createdAt: new Date().toISOString(), timeZone: 'America/New_York', source: 'siri', locked: false, voiceOnly: null }
  let result!: CommandResult
  await act(async () => void (result = await runCommand(envelope, { db: getDb, claim: () => true, isPad: isPadDevice() })))
  await app.waitForIdle()
  return { ...result, id }
}
const say = async (app: App, command: Command) => (await run(app, command)).outcome.sentence
/** Asks, and answers "yes". */
async function add(app: App, text: string) {
  const { outcome, id } = await run(app, { kind: 'event.add', text })
  if (outcome.kind !== 'confirm') throw new Error(outcome.sentence)
  const done = await run(app, { kind: 'event.add', text, confirmed: outcome.token }, id)
  return [outcome.sentence, done.outcome.sentence]
}

const own = ({ repos }: SeedContext, title: string, from: string, to: string, all_day = false) =>
  repos.events.create({ household_id: ID.household, title, start_time: `2026-12-03T${from}`, end_time: `2026-12-03T${to}`, all_day, memberIds: [] })
/** Thursday, 3 December, with events from everywhere that the calendar knows. */
const thursday =
  (more?: (ctx: SeedContext) => Promise<unknown>): SeedFn =>
  async (ctx) => {
    await seedEverything(ctx)
    const { patchDeviceSettings } = await import('../../lib/external-calendar/device/settings')
    await patchDeviceSettings(ctx.driver, { selected: ['ek-work'] })
    await saveTodaySettings(ctx.driver, { show: true })
    await more?.(ctx)
  }
const natives = (w: World) => {
  withDeviceCalendar(w)
  w.calendar.events.push({ id: 'ek-vet', calendarId: 'ek-work', title: 'Vet', startDate: '2026-12-03T20:00:00.000Z', endDate: '2026-12-03T21:00:00.000Z', allDay: false })
  w.fetchRoutes.push(({ url }) => (url === 'https://example.test/school.ics' ? new Response(null, { status: 304 }) : undefined))
}
const today = async (options: RenderAppOptions) => {
  const app = await renderApp({ natives, ...options })
  await app.press('Today tab')
  return app
}
/** Which of the titles the screen shows for today: beside the tiles, and before the days that follow. */
const shown = (app: App, titles: string[]) => {
  const all = app.screen.getAllByLabel(/./)
  const tomorrow = Array.from(document.querySelectorAll('*')).find((el) => el.childElementCount === 0 && el.textContent === 'Tomorrow')
  if (!tomorrow) throw new Error('The screen has no heading for tomorrow')
  const labels = all
    .filter((el) => el.compareDocumentPosition(tomorrow) & Node.DOCUMENT_POSITION_FOLLOWING)
    .filter((el) => !el.closest('[role=tablist], [data-testid=today-tiles], [data-important="no-hide-descendants"]'))
    .map((el) => el.getAttribute('aria-label')!)
  return titles.filter((t) => labels.some((l) => l.includes(t)))
}

describe('what is on today', () => {
  const TITLES = ['Oats', 'Bake sale', 'Book fair', 'Vet', 'Holiday', 'Choir', 'Pasta', 'Soccer', 'Piano']

  it('names what the Today screen shows: own events, a repeating meal, a subscription and a calendar of the device', async () => {
    const app = await today({
      seed: thursday(async (ctx) => {
        await own(ctx, 'Holiday', '00:00:00', '23:59:59', true)
        await own(ctx, 'Choir', '19:00:00', '20:00:00')
      }),
      now: '2026-12-03T07:00:00',
    })
    const first = await say(app, { kind: 'agenda.read' })
    expect(first).toBe('Six things today. All day: Holiday. Next is Oats, Berries at 8 AM, then Bake sale at 10 AM, Book fair at 1 PM and Vet at 3 PM. 1 more after that.')
    // The screen has the one that is not named, too.
    expect(shown(app, TITLES)).toEqual(['Oats', 'Bake sale', 'Book fair', 'Vet', 'Holiday', 'Choir'])
  })

  it('leaves out what is over, as the screen does', async () => {
    const app = await today({ seed: thursday((ctx) => own(ctx, 'Choir', '19:00:00', '20:00:00')), now: '2026-12-03T13:30:00' })
    const said = await say(app, { kind: 'agenda.read' })
    expect(said).toBe('Three more things today. On now: Book fair until 2 PM. Next is Vet at 3 PM, then Choir at 7 PM.')
    expect(TITLES.filter((t) => said.includes(t))).toEqual(shown(app, TITLES))
  })

  it('a calendar of the device that iOS does not give any more is said', async () => {
    const app = await today({ seed: thursday(), now: '2026-12-03T14:30:00' })
    expect(await say(app, { kind: 'agenda.read' })).toBe('One more thing today. Next is Vet at 3 PM.')
    app.natives.calendar.permission = 'denied'
    expect(await say(app, { kind: 'agenda.read' })).toBe('I found nothing more for today, but some calendars could not be loaded.')
  })
})

it('what is for dinner is what the tile shows', async () => {
  const app = await today({
    seed: thursday(({ repos }) =>
      repos.meals.upsertSlot({ household_id: ID.household, date: '2026-12-03', meal_type: 'dinner', title: 'Tacos', dishes: [{ title: 'Tacos' }, { title: 'green salad' }], member_ids: [ID.bo] })
    ),
    now: '2026-12-03T14:30:00',
  })
  expect(await say(app, { kind: 'dinner.read' })).toBe('Tacos, with green salad. For Bo.')
  const tiles = document.querySelector('[data-testid=today-tiles]')!
  const labels = Array.from(tiles.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label')!)
  expect(labels).toContain('Dinner, Thursday 3 December: Tacos and green salad. For Bo.')
  // The words on the tile itself.
  expect(tiles.textContent).toContain('with green salad')
})

describe('a spoken event', () => {
  const WORDS = ['Haircut, today, Thursday, December 3, at 3 PM. Shall I add it?', 'Added.']
  /** The same event in the form, as a person types it. */
  async function type(app: App, title: string) {
    await app.press('Calendar tab')
    await app.press('Add to calendar')
    await app.answerAlert('New event')
    await app.type('Event title', title)
    await app.press(/^Start time: /)
    await app.press('Start at 3:00 PM')
    await app.press('Save event')
  }

  it('is on the open Today screen at once, and is stored as the form stores it', async () => {
    const app = await today({ seed: thursday(), now: '2026-12-03T14:30:00' })
    expect(shown(app, ['Haircut'])).toEqual([])
    expect(await add(app, 'Haircut at three')).toEqual(WORDS)
    expect(shown(app, ['Haircut'])).toEqual(['Haircut'])
    await type(app, 'Typed')
    const row = (title: string) => {
      const { id, title: _t, created_at, updated_at, ...rest } = app.db.get<Record<string, unknown>>('SELECT * FROM events WHERE title = ?', title)!
      expect([id, created_at, updated_at]).not.toContain(null)
      return { ...rest, members: app.db.all('SELECT member_id FROM event_members WHERE event_id = ?', id as string) }
    }
    expect(row('Haircut')).toEqual(row('Typed'))
    expect(row('Haircut')).toMatchObject({ start_time: '2026-12-03T15:00:00', end_time: '2026-12-03T16:00:00', reminder_minutes: 20 })
  })

  it('goes into the calendar of iOS that the form writes to, and is on the open screen', async () => {
    const app = await today({
      seed: thursday(async ({ driver }) => {
        const { patchDeviceSettings } = await import('../../lib/external-calendar/device/settings')
        await patchDeviceSettings(driver, { target: 'ek-work' })
      }),
      now: '2026-12-03T14:30:00',
    })
    expect(shown(app, ['Haircut'])).toEqual([])
    const before = app.db.get<{ n: number }>('SELECT count(*) n FROM events')
    expect(await add(app, 'Haircut at three')).toEqual(WORDS)
    expect(shown(app, ['Haircut'])).toEqual(['Haircut'])
    await type(app, 'Typed')
    const [spoken, typed] = ['ek-new-3', 'ek-new-4'].map((id) => app.natives.calendar.events.find((e) => e.id === id)!)
    expect(spoken).toEqual({ ...typed, id: 'ek-new-3', title: 'Haircut' })
    expect(typed).toMatchObject({ title: 'Typed', calendarId: 'ek-work', startDate: '2026-12-03T20:00:00.000Z' })
    expect(app.db.get('SELECT count(*) n FROM events')).toEqual(before)
  })
})
