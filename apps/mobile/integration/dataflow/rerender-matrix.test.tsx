/**
 * D4, re-render: for every table of LOCAL_TABLE_QUERY_KEYS, a screen that shows it changes when a repository
 * writes it from outside the UI, as household sync or another screen would. No mutation hook runs and nothing is
 * invalidated by hand: the write reaches the screen through the change bus, useLocalInvalidation or
 * HouseholdContext, and the query alone. Each query on screen is read once per write, never more.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { matchQuery, type Query } from '@tanstack/react-query'
import { ALL_TABLES, ICS_STATUS_TABLE } from '../../lib/db/bus'
import type { Driver } from '../../lib/db/driver'
import type { Repos } from '../../lib/db/repos/types'
import { invalidationFilter, LOCAL_TABLE_QUERY_KEYS, planInvalidation } from '../../hooks/useLocalInvalidation'
import { renderApp, type App } from '../harness/app'
import { DEVICE_REF, icsFeed, ICS_EVENT_KEY, ICS_FLOATING_KEY, ID, seedEverything, withDeviceCalendar } from './fixture'

interface Row {
  /** The table under test, or what the row adds. */
  table: string
  when?: string
  path: string
  write: (r: Repos, d: Driver) => Promise<unknown>
  /** On screen before the write and not after, and the other way round. */
  before: RegExp
  after: RegExp
}

// Device settings are written by lib functions, which announce on the bus of the module graph they are loaded in.
// Each launch has its own graph, so they are imported when they run.
const setTimeFormat: Row['write'] = async (_r, d) => (await import('../../lib/time-format-store')).saveTimeFormat(d, '24h')
const switchToBo: Row['write'] = async (_r, d) => (await import('../../lib/household/current-member')).setCurrentMemberId(d, ID.bo)
const saveWeather: Row['write'] = async (_r, d) =>
  (await import('../../lib/weather/settings')).saveWeatherSettings(d, { enabled: false, unit: 'f', place: null })

const toChicago: Row['write'] = (r) => r.households.update({ timezone: 'America/Chicago' })

const ICS_EVENT = `/event/external?key=${encodeURIComponent(ICS_EVENT_KEY)}`

const MATRIX: Row[] = [
  // Calendar
  { table: 'events', path: '/calendar', write: (r) => r.events.update(ID.series, { title: 'Violin' }), before: /Piano/, after: /Violin/ },
  { table: 'event_members', path: `/event/${ID.event}`, write: (r) => r.events.setMembers(ID.event, [ID.mom]), before: /Assigned To Bo/i, after: /Assigned To Mom/i },
  { table: 'meal_series', path: '/calendar', write: (r) => r.mealSeries.update(ID.mealSeries, { dishes: [{ title: 'Porridge' }] }), before: /Oats/, after: /Porridge/ },
  {
    table: 'households',
    path: '/calendar',
    write: (r) => r.households.patchSettings({ meal_plan: { meal_times: { breakfast: '07:00' } } }),
    before: /8:00 AM - 8:45 AM Oats/,
    after: /7:00 AM - 7:45 AM Oats/,
  },
  { table: 'kv', path: '/calendar', write: setTimeFormat, before: /3:00 PM - 4:00 PM Piano/, after: /15:00 - 16:00 Piano/ },
  // Tasks
  { table: 'tasks', path: '/tasks', write: (r) => r.tasks.update(ID.task, { title: 'Laundry' }), before: /Dishes/, after: /Laundry/ },
  { table: 'task_members', path: `/task/${ID.task}`, write: (r) => r.tasks.setMembers(ID.task, [ID.mom]), before: /Assigned To Bo/i, after: /Assigned To Mom/i },
  { table: 'task_completions', path: '/tasks', write: (r) => r.tasks.complete(ID.task, ID.bo), before: /0 of 1 done/, after: /1 of 1 done/ },
  { table: 'members', path: '/tasks', write: (r) => r.members.update(ID.bo, { name: 'Kit' }), before: /\bBo\b/, after: /\bKit\b/ },
  // Lists
  { table: 'lists', path: '/lists', write: (r) => r.lists.update(ID.list, { name: 'Food' }), before: /Groceries/, after: /Food/ },
  { table: 'list_items', path: '/lists', write: (r) => r.listItems.update(ID.item, { text: 'Bread' }), before: /Milk/, after: /Bread/ },
  { table: 'list_items', when: 'the open list', path: `/list/${ID.list}`, write: (r) => r.listItems.update(ID.item, { text: 'Bread' }), before: /Milk/, after: /Bread/ },
  // Meals
  { table: 'meals', path: '/meals', write: (r) => r.meals.update(ID.meal, { title: 'Tacos' }), before: /Pasta/, after: /Tacos/ },
  { table: 'meal_series', when: 'the meal planner', path: '/meals', write: (r) => r.mealSeries.update(ID.mealSeries, { dishes: [{ title: 'Porridge' }] }), before: /Oats/, after: /Porridge/ },
  { table: 'recipes', path: '/recipe', write: (r) => r.recipes.update(ID.recipe, { title: 'Lasagne' }), before: /Pasta/, after: /Lasagne/ },
  { table: 'recipes', when: 'the open recipe', path: `/recipe/${ID.recipe}`, write: (r) => r.recipes.update(ID.recipe, { title: 'Lasagne' }), before: /Pasta/, after: /Lasagne/ },
  { table: 'pantry_items', path: '/pantry', write: (r) => r.pantry.update(ID.pantry, { name: 'Barley' }), before: /Rice/, after: /Barley/ },
  // Rewards
  { table: 'rewards', path: '/rewards', write: (r) => r.rewards.update(ID.reward, { title: 'Cinema' }), before: /Movie night/, after: /Cinema/ },
  { table: 'reward_redemptions', path: '/rewards', write: (r) => r.redemptions.remove(ID.redemption), before: /Pending Approval/, after: /Available Rewards(?!.*Pending Approval)/ },
  // Photos
  { table: 'albums', path: '/photos', write: (r) => r.albums.update(ID.album, { title: 'Winter' }), before: /Summer/, after: /Winter/ },
  { table: 'media', path: '/photos', write: (r) => r.media.moveToAlbum([ID.media2], ID.album), before: /Summer 1 photo\b/, after: /Summer 2 photos/ },
  { table: 'media', when: 'an open album', path: `/photos/${ID.album}`, write: (r) => r.media.moveToAlbum([ID.media2], ID.album), before: /1 photo\b/, after: /2 photos/ },
  // Calendar subscriptions and settings
  { table: 'ics_subscriptions', path: '/settings/calendar-subscriptions', write: (r) => r.icsSubscriptions.update(ID.ics, { name: 'Academy' }), before: /School example/, after: /Academy example/ },
  { table: ICS_STATUS_TABLE, path: '/settings/calendar-subscriptions', write: (r) => r.icsSubscriptions.saveError(ID.ics, 'the server is down'), before: /^(?!.*the server is down)/, after: /the server is down/ },
  {
    table: 'ics_subscriptions',
    when: 'an open event of a subscribed calendar',
    path: ICS_EVENT,
    write: (r) => r.icsSubscriptions.saveSuccess(ID.ics, { feed: { body: icsFeed('Science fair'), etag: '"2"', lastModified: null }, at: '2026-12-01T09:00:00.000Z' }),
    before: /Book fair/,
    after: /Science fair/,
  },
  { table: 'members', when: 'an open event of a subscribed calendar', path: ICS_EVENT, write: (r) => r.members.update(ID.bo, { name: 'Kit' }), before: /For Bo\b/i, after: /For Kit\b/i },
  {
    table: 'households',
    when: 'an open event of a subscribed calendar',
    path: ICS_EVENT,
    write: toChicago,
    before: /1:00 PM - 2:00 PM/,
    after: /12:00 PM - 1:00 PM/,
  },
  {
    table: 'households',
    when: 'an open event of the device',
    path: `/event/${encodeURIComponent(DEVICE_REF)}`,
    write: toChicago,
    before: /Dentist.* 1:00 PM - 2:00 PM/,
    after: /Dentist.* 12:00 PM - 1:00 PM/,
  },
  // HouseholdContext
  { table: 'kv', when: 'who uses the device', path: '/more', write: switchToBo, before: /Using OpenSlate as Mom/, after: /Using OpenSlate as Bo/ },
]

const cache = (app: App) => app.natives.queryClients[0].getQueryCache()
const onMatch = (keys: readonly string[], query: Query) => keys.some((key) => matchQuery(invalidationFilter(key), query))

/** Run a write outside the UI and return how often each query was read for it, and the tables announced. */
async function write(app: App, run: Row['write']): Promise<{ reads: Map<string, number>; announced: string[] }> {
  // The running app's own bus and database (each launch has its own modules).
  const { subscribe } = await import('../../lib/db/bus')
  const { getDb } = await import('../../lib/db/client')
  const announced = new Set<string>()
  const reads = new Map<string, number>()
  const stops = [
    subscribe((t) => announced.add(t)),
    cache(app).subscribe((e) => {
      if (e.type === 'updated' && e.action.type === 'fetch') reads.set(e.query.queryHash, (reads.get(e.query.queryHash) ?? 0) + 1)
    }),
  ]
  await run(await app.repos(), await getDb())
  await app.waitForIdle()
  stops.forEach((stop) => stop())
  return { reads, announced: [...announced] }
}

describe('D4: a write outside the UI reaches the screen', () => {
  let app: App
  afterEach(() => app.unmount())

  it.each(MATRIX.map((row) => ({ ...row, name: row.when ? `${row.table}: ${row.when}` : `${row.table}: ${row.path}` })))('$name', async (row) => {
    app = await renderApp({ seed: seedEverything, natives: withDeviceCalendar })
    await app.navigate(row.path)
    expect(app.screen.text()).toMatch(row.before)
    expect(app.screen.text()).not.toMatch(row.after)

    const watched = cache(app).getAll().map((query) => ({ hash: query.queryHash, query, active: query.isActive() }))
    const { reads, announced } = await write(app, row.write)

    expect(app.screen.text()).toMatch(row.after)
    expect(app.screen.text()).not.toMatch(row.before)
    expect(announced).toContain(row.table)
    // Every query on screen that the announced tables refresh was read once, and no other.
    const { keys } = planInvalidation(announced)
    const wanted = watched.filter((w) => w.active && onMatch(keys, w.query)).map((w) => [w.hash, 1])
    expect(Object.fromEntries(watched.filter((w) => reads.has(w.hash)).map((w) => [w.hash, reads.get(w.hash)]))).toEqual(Object.fromEntries(wanted))
  })

  it('notification_prefs: /settings/notifications', async () => {
    // A choice, not a text: the reminder button that is selected.
    app = await renderApp({ seed: seedEverything })
    await app.navigate('/settings/notifications')
    const selected = (minutes: number) => app.screen.getByLabel(`${minutes} minutes before`).getAttribute('aria-selected')
    await write(app, (r) => r.notificationPrefs.update({ event_reminders: true, event_reminder_minutes: 5 }))
    expect([selected(5), selected(30)]).toEqual(['true', 'false'])
    await write(app, (r) => r.notificationPrefs.update({ event_reminder_minutes: 30 }))
    expect([selected(5), selected(30)]).toEqual(['false', 'true'])
  })

  it('covers every table of LOCAL_TABLE_QUERY_KEYS', async () => {
    app = await renderApp()
    const covered = new Set([...MATRIX.map((r) => r.table), 'notification_prefs'])
    expect(Object.keys(LOCAL_TABLE_QUERY_KEYS).filter((t) => t !== ALL_TABLES && !covered.has(t))).toEqual([])
  })

  it('households: an open subscribed event with no time zone stays at its time and is not lost', async () => {
    // 10 AM is 10 AM wherever the household is. Its instant moves with the zone, and the key in the route keeps the old one.
    app = await renderApp({ seed: seedEverything })
    await app.navigate(`/event/external?key=${encodeURIComponent(ICS_FLOATING_KEY)}`)
    expect(app.screen.text()).toMatch(/Bake sale.* 10:00 AM - 11:00 AM/)
    await write(app, toChicago)
    expect(app.screen.text()).toMatch(/Bake sale.* 10:00 AM - 11:00 AM/)
  })

  it('a weather save reads every calendar provider again: wrong, and #354 will fix it', async () => {
    // kv is one table on the bus, so any device setting does this. With the fix, expect none of these reads.
    app = await renderApp({ seed: seedEverything })
    await app.navigate('/calendar')
    const { reads, announced } = await write(app, saveWeather)
    expect(announced).toEqual(['kv'])
    const external = [...reads].map(([hash, n]) => [JSON.parse(hash) as unknown[], n] as const).filter(([key]) => key[0] === 'external-events')
    expect(external.map(([key, n]) => [key[key.length - 1], n])).toEqual([['active', 1], ['device', 1], ['ics', 1], ['meal_series', 1]])
  })
})
