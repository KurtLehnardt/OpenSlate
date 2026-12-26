/**
 * Every method of every repository (createRepos), each with the calls that make it change everything it can
 * change. D1 (emit-completeness.test.ts) runs them against the change bus; D3 (apply-emits.test.ts) runs the
 * synced ones on one device and applies them on another.
 *
 * A call runs on the database of fixture.ts. `changes` names every table whose rows it changes, cascades
 * included, and is checked exactly, so a call that stops exercising its cascade fails instead of passing
 * empty. A new repository method fails D1's guard until it is listed here, as a write or as a read.
 */
import { MEMBER_COLORS } from '../../lib/member-colors'
import { ALL_TABLES, ICS_STATUS_TABLE } from '../../lib/db/bus'
import type { Driver } from '../../lib/db/driver'
import type { Repos, RepoSet } from '../../lib/db/repos/types'
import { ID } from './fixture'

type Run = (r: Repos, d: Driver) => Promise<unknown>

export interface WriteCall {
  /** What this call covers, when the method has several. */
  when?: string
  /** Rows this call needs besides the fixture's. Not recorded. */
  prepare?: Run
  run: Run
  /** Every table whose rows change. */
  changes: readonly string[]
  /**
   * Tables announced although no row of them changes, each with the reason. Checked exactly: every announcement reads
   * queries again, so an emit too many costs work on each write.
   */
  alsoAnnounces?: Readonly<Record<string, string>>
}

type Methods<K extends keyof RepoSet> = `${K}.${Extract<keyof RepoSet[K], string>}`
export type Method = { [K in keyof RepoSet]: Methods<K> }[keyof RepoSet]

const H = ID.household
const DAY = '2026-12-03'
const FEED = { body: 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-A:1\r\nEND:VCALENDAR\r\n', etag: '"2"', lastModified: null }

/** The dinner's calendar event, for Mom. */
const linkEvent: Run = (r) => r.events.upsertForMeal(ID.meal)
/** The dinner with a second dish, and its calendar event. */
const twoDishes: Run = async (r) => {
  await r.meals.addDish(ID.meal, { title: 'Salad' })
  await r.events.upsertForMeal(ID.meal)
}
const dishIds = async (r: Repos) => {
  const meal = (await r.meals.get(ID.meal))!
  return [meal.first_dish_id ?? meal.id, ...meal.extra_dishes.map((x) => x.id)]
}
// Reasons for alsoAnnounces.
const MEMBER_LINKS = 'the member may be linked from any of them, and which ones the delete reached is not counted'
const EVENT_VIEW = 'an event is shown with its members: the event is what changed for its readers'
const STATUS_ONLY = 'the name the saved copy is announced under when only its update status moved'
const ALBUM_COUNT = 'an album is shown with the number of its photos and its first one'

const approve: Run = (r) => r.redemptions.approve(ID.redemption, ID.mom)

export const WRITES: Partial<Record<Method, WriteCall[]>> = {
  // --- household and members ---
  'households.create': [
    {
      prepare: (_r, d) => d.run('DELETE FROM households'),
      run: (r) => r.households.create({ name: 'New home', timezone: 'America/New_York' }),
      changes: ['households'],
    },
  ],
  'households.update': [{ run: (r) => r.households.update({ name: 'Cabin' }), changes: ['households'] }],
  'households.patchSettings': [{ run: (r) => r.households.patchSettings({ week_start: 1 }), changes: ['households'] }],
  'households.remove': [
    {
      run: (r) => r.households.remove(),
      changes: [
        'albums', 'event_members', 'events', 'households', 'ics_feed_cache', 'ics_subscriptions', 'kv', 'list_items', 'lists', 'meal_series', 'meals',
        'media', 'members', 'pantry_items', 'recipes', 'reward_redemptions', 'rewards', 'task_completions', 'task_members', 'tasks',
      ],
      alsoAnnounces: { [ALL_TABLES]: 'everything is gone' },
    },
  ],
  'members.create': [{ run: (r) => r.members.create({ household_id: H, name: 'Kit', color: MEMBER_COLORS[3] }), changes: ['members'] }],
  'members.update': [{ run: (r) => r.members.update(ID.bo, { name: 'Beau' }), changes: ['members'] }],
  'members.softDelete': [{ run: (r) => r.members.softDelete(ID.bo), changes: ['members'] }],
  'members.reorder': [{ run: (r) => r.members.reorder([ID.bo, ID.mom]), changes: ['members'] }],
  'members.remove': [
    {
      when: 'a member with events, tasks, completions and redemptions',
      run: (r) => r.members.remove(ID.bo),
      changes: ['event_members', 'events', 'members', 'reward_redemptions', 'task_completions', 'task_members', 'tasks'],
    },
    {
      when: 'a member who approved a redemption',
      prepare: approve,
      run: (r) => r.members.remove(ID.mom),
      changes: ['members', 'reward_redemptions'],
      alsoAnnounces: { events: MEMBER_LINKS, event_members: MEMBER_LINKS, tasks: MEMBER_LINKS, task_members: MEMBER_LINKS, task_completions: MEMBER_LINKS },
    },
  ],

  // --- calendar ---
  'events.create': [
    { when: 'for nobody', run: (r) => r.events.create({ household_id: H, title: 'Trash day', start_time: `${DAY}T07:00:00` }), changes: ['events'] },
    {
      when: 'for a member',
      run: (r) => r.events.create({ household_id: H, title: 'Dentist', start_time: `${DAY}T10:00:00`, memberIds: [ID.bo] }),
      changes: ['event_members', 'events'],
    },
  ],
  'events.update': [
    { when: 'its title', run: (r) => r.events.update(ID.event, { title: 'Soccer final' }), changes: ['events'] },
    { when: 'its members', run: (r) => r.events.update(ID.event, { memberIds: [ID.mom, ID.bo] }), changes: ['event_members', 'events'] },
  ],
  'events.setMembers': [
    { when: 'another primary', run: (r) => r.events.setMembers(ID.event, [ID.mom]), changes: ['event_members', 'events'] },
    { when: 'a second member', run: (r) => r.events.setMembers(ID.event, [ID.bo, ID.mom]), changes: ['event_members'], alsoAnnounces: { events: EVENT_VIEW } },
  ],
  'events.remove': [{ when: 'a series with an override', run: (r) => r.events.remove(ID.series), changes: ['event_members', 'events'] }],
  'events.addExdate': [
    { when: 'a plain occurrence', run: (r) => r.events.addExdate(ID.series, '2026-12-15T15:00:00'), changes: ['events'] },
    { when: 'an occurrence with an override', run: (r) => r.events.addExdate(ID.series, '2026-12-08T15:00:00'), changes: ['event_members', 'events'] },
  ],
  'events.removeSeriesOverridesFrom': [
    { run: (r) => r.events.removeSeriesOverridesFrom(ID.series, '2026-12-08T00:00:00'), changes: ['event_members', 'events'] },
  ],
  'events.upsertForMeal': [
    { when: 'a new event', run: linkEvent, changes: ['event_members', 'events'] },
    {
      when: 'a replanned meal',
      prepare: async (r, d) => {
        await linkEvent(r, d)
        await r.meals.update(ID.meal, { title: 'Tacos' })
      },
      run: linkEvent,
      changes: ['events'],
    },
  ],
  'events.retitleForMeal': [
    {
      prepare: async (r, d) => {
        await linkEvent(r, d)
        await r.meals.update(ID.meal, { title: 'Tacos' })
      },
      run: (r) => r.events.retitleForMeal(ID.meal),
      changes: ['events'],
    },
  ],

  // --- tasks ---
  'tasks.create': [
    { when: 'for anyone', run: (r) => r.tasks.create({ household_id: H, title: 'Sweep' }), changes: ['tasks'] },
    { when: 'for a member', run: (r) => r.tasks.create({ household_id: H, title: 'Sweep', memberIds: [ID.bo] }), changes: ['task_members', 'tasks'] },
  ],
  'tasks.update': [
    { when: 'its title', run: (r) => r.tasks.update(ID.task, { title: 'Dry the dishes' }), changes: ['tasks'] },
    { when: 'its members', run: (r) => r.tasks.update(ID.task, { memberIds: [ID.mom] }), changes: ['task_members', 'tasks'] },
  ],
  'tasks.setMembers': [{ run: (r) => r.tasks.setMembers(ID.task, [ID.mom, ID.bo]), changes: ['task_members', 'tasks'] }],
  'tasks.remove': [{ run: (r) => r.tasks.remove(ID.task), changes: ['task_completions', 'task_members', 'tasks'] }],
  'tasks.complete': [{ run: (r) => r.tasks.complete(ID.task, ID.bo), changes: ['task_completions'] }],
  // The pending request holds the star the completion earned: without it, the completion can be undone.
  'tasks.undoCompletion': [
    { prepare: (r) => r.redemptions.reject(ID.redemption, ID.mom), run: (r) => r.tasks.undoCompletion(ID.completion), changes: ['task_completions'] },
  ],
  'tasks.skip': [{ run: (r) => r.tasks.skip(ID.task, ID.bo, { onceSinceIso: '2026-12-01T05:00:00.000Z' }), changes: ['task_completions'] }],
  'tasks.unskip': [
    {
      prepare: (r) => r.tasks.skip(ID.task, ID.bo, { onceSinceIso: '2026-12-01T05:00:00.000Z' }),
      run: (r) => r.tasks.unskip(ID.task, ID.bo, '2026-12-01T05:00:00.000Z'),
      changes: ['task_completions'],
    },
  ],
  'taskCompletions.create': [{ run: (r) => r.taskCompletions.create({ task_id: ID.task, member_id: ID.bo }), changes: ['task_completions'] }],
  'taskCompletions.update': [
    { run: (r) => r.taskCompletions.update(ID.completion, { completed_at: '2026-11-30T21:00:00.000Z' }), changes: ['task_completions'] },
  ],
  'taskCompletions.remove': [{ run: (r) => r.taskCompletions.remove(ID.completion), changes: ['task_completions'] }],

  // --- lists ---
  'lists.create': [{ run: (r) => r.lists.create({ household_id: H, name: 'Hardware' }), changes: ['lists'] }],
  'lists.update': [{ run: (r) => r.lists.update(ID.list, { name: 'Food' }), changes: ['lists'] }],
  'lists.remove': [{ run: (r) => r.lists.remove(ID.list), changes: ['list_items', 'lists'] }],
  'lists.reorder': [
    {
      prepare: (r) => r.lists.create({ id: 'list-2', household_id: H, name: 'Hardware' }),
      run: (r) => r.lists.reorder(['list-2', ID.list]),
      changes: ['lists'],
    },
  ],
  'listItems.create': [{ run: (r) => r.listItems.create({ list_id: ID.list, text: 'Bread' }), changes: ['list_items'] }],
  'listItems.update': [{ run: (r) => r.listItems.update(ID.item, { text: 'Oat milk' }), changes: ['list_items'] }],
  'listItems.toggle': [{ run: (r) => r.listItems.toggle(ID.item, true), changes: ['list_items'] }],
  'listItems.clearChecked': [{ run: (r) => r.listItems.clearChecked(ID.list), changes: ['list_items'] }],
  'listItems.moveToSection': [{ run: (r) => r.listItems.moveToSection(ID.item, ID.section), changes: ['list_items'] }],
  'listItems.reorder': [{ run: (r) => r.listItems.reorder(ID.list, [ID.item2, ID.item]), changes: ['list_items'] }],
  'listItems.remove': [{ run: (r) => r.listItems.remove(ID.item), changes: ['list_items'] }],
  'listSections.create': [{ run: (r) => r.listSections.create({ list_id: ID.list, name: 'Produce' }), changes: ['list_items'] }],
  'listSections.rename': [{ run: (r) => r.listSections.rename(ID.section, 'Cold things'), changes: ['list_items'] }],
  'listSections.reorder': [
    {
      prepare: (r) => r.listSections.create({ list_id: ID.list, name: 'Produce' }),
      run: async (r) => r.listSections.reorder(ID.list, (await r.listSections.list(ID.list)).map((s) => s.id).reverse()),
      changes: ['list_items'],
    },
  ],
  'listSections.remove': [{ run: (r) => r.listSections.remove(ID.section), changes: ['list_items'] }],

  // --- meals and recipes ---
  'recipes.create': [{ run: (r) => r.recipes.create({ household_id: H, title: 'Soup' }), changes: ['recipes'] }],
  'recipes.update': [{ run: (r) => r.recipes.update(ID.recipe, { title: 'Pesto pasta' }), changes: ['recipes'] }],
  'recipes.remove': [
    {
      when: 'the first dish of a meal',
      run: (r) => r.recipes.remove(ID.recipe),
      changes: ['meals', 'recipes'],
      alsoAnnounces: { meal_series: 'a repeating meal may link the recipe too, and which rows the delete reached is not counted' },
    },
    {
      when: 'the first dish of a repeating meal',
      prepare: (r) => r.mealSeries.update(ID.mealSeries, { dishes: [{ title: 'Pasta', recipe_id: ID.recipe }] }),
      run: (r) => r.recipes.remove(ID.recipe),
      changes: ['meal_series', 'meals', 'recipes'],
    },
    {
      when: 'a later dish of a repeating meal',
      prepare: (r) => r.mealSeries.update(ID.mealSeries, { dishes: [{ title: 'Oats' }, { title: 'Pasta', recipe_id: ID.recipe }] }),
      run: (r) => r.recipes.remove(ID.recipe),
      changes: ['meal_series', 'meals', 'recipes'],
    },
  ],
  'meals.create': [{ run: (r) => r.meals.create({ household_id: H, date: DAY, meal_type: 'lunch', title: 'Wraps' }), changes: ['meals'] }],
  'meals.update': [
    { when: 'its title', run: (r) => r.meals.update(ID.meal, { title: 'Tacos' }), changes: ['meals'] },
    { when: 'its date, with a calendar event', prepare: linkEvent, run: (r) => r.meals.update(ID.meal, { date: DAY }), changes: ['events', 'meals'] },
    {
      when: 'its members, with a calendar event',
      prepare: linkEvent,
      run: (r) => r.meals.update(ID.meal, { member_ids: [ID.bo] }),
      changes: ['event_members', 'events', 'meals'],
    },
  ],
  'meals.setMembers': [
    { prepare: linkEvent, run: (r) => r.meals.setMembers(ID.meal, [ID.mom, ID.bo]), changes: ['event_members', 'meals'], alsoAnnounces: { events: EVENT_VIEW } },
  ],
  'meals.remove': [{ when: 'with a calendar event', prepare: linkEvent, run: (r) => r.meals.remove(ID.meal), changes: ['event_members', 'events', 'meals'] }],
  'meals.upsertSlot': [
    { when: 'an empty slot', run: (r) => r.meals.upsertSlot({ household_id: H, date: DAY, meal_type: 'dinner', title: 'Curry' }), changes: ['meals'] },
    {
      when: 'an occupied slot',
      run: (r) => r.meals.upsertSlot({ household_id: H, date: '2026-12-02', meal_type: 'dinner', title: 'Curry' }),
      changes: ['meals'],
    },
  ],
  'meals.addDish': [{ prepare: linkEvent, run: (r) => r.meals.addDish(ID.meal, { title: 'Salad' }), changes: ['events', 'meals'] }],
  'meals.renameDish': [
    { prepare: linkEvent, run: async (r) => r.meals.renameDish(ID.meal, (await dishIds(r))[0], 'Tacos'), changes: ['events', 'meals'] },
  ],
  'meals.reorderDishes': [
    { prepare: twoDishes, run: async (r) => r.meals.reorderDishes(ID.meal, (await dishIds(r)).reverse()), changes: ['events', 'meals'] },
  ],
  'meals.removeDish': [
    { when: 'one of two', prepare: twoDishes, run: async (r) => r.meals.removeDish(ID.meal, (await dishIds(r))[1]), changes: ['events', 'meals'] },
    {
      when: 'the last one, and so the meal',
      prepare: linkEvent,
      run: async (r) => r.meals.removeDish(ID.meal, (await dishIds(r))[0]),
      changes: ['event_members', 'events', 'meals'],
    },
  ],
  'meals.setDishes': [{ prepare: linkEvent, run: (r) => r.meals.setDishes(ID.meal, [{ title: 'Curry' }, { title: 'Rice' }]), changes: ['events', 'meals'] }],
  'mealSeries.create': [
    {
      run: (r) =>
        r.mealSeries.create({ household_id: H, meal_type: 'lunch', dishes: [{ title: 'Wraps' }], recurrence: 'RRULE:FREQ=DAILY', start_date: DAY }),
      changes: ['meal_series'],
    },
  ],
  'mealSeries.update': [{ run: (r) => r.mealSeries.update(ID.mealSeries, { member_ids: [ID.bo] }), changes: ['meal_series'] }],
  'mealSeries.skipDay': [{ run: (r) => r.mealSeries.skipDay(ID.mealSeries, DAY), changes: ['meal_series'] }],
  'mealSeries.editFrom': [{ run: (r) => r.mealSeries.editFrom(ID.mealSeries, DAY, { dishes: [{ title: 'Toast' }] }), changes: ['meal_series'] }],
  'mealSeries.stopFrom': [
    { when: 'a later day', run: (r) => r.mealSeries.stopFrom(ID.mealSeries, DAY), changes: ['meal_series'] },
    { when: 'its first day, and so the series', run: (r) => r.mealSeries.stopFrom(ID.mealSeries, '2026-12-01'), changes: ['meal_series'] },
  ],
  'mealSeries.editDay': [
    {
      when: 'on the calendar, for a member',
      prepare: async (r) => {
        await r.households.patchSettings({ meal_plan: { add_to_calendar: true } })
        await r.mealSeries.update(ID.mealSeries, { member_ids: [ID.bo] })
      },
      run: (r) => r.mealSeries.editDay(ID.mealSeries, DAY, [{ title: 'Pancakes' }]),
      changes: ['event_members', 'events', 'meal_series', 'meals'],
    },
  ],
  'mealSeries.makeRepeat': [
    { run: (r) => r.mealSeries.makeRepeat(ID.meal, 'RRULE:FREQ=WEEKLY;BYDAY=WE'), changes: ['meal_series'] },
  ],
  'pantry.upsert': [
    { when: 'a new item', run: (r) => r.pantry.upsert({ household_id: H, name: 'Flour' }), changes: ['pantry_items'] },
    { when: 'more of an item', run: (r) => r.pantry.upsert({ household_id: H, name: 'Rice', quantity: '1', unit: 'kg' }), changes: ['pantry_items'] },
  ],
  'pantry.update': [{ run: (r) => r.pantry.update(ID.pantry, { quantity: '3' }), changes: ['pantry_items'] }],
  'pantry.remove': [{ run: (r) => r.pantry.remove(ID.pantry), changes: ['pantry_items'] }],

  // --- rewards ---
  'rewards.create': [{ run: (r) => r.rewards.create({ household_id: H, title: 'Ice cream', star_cost: 3 }), changes: ['rewards'] }],
  'rewards.update': [{ run: (r) => r.rewards.update(ID.reward, { star_cost: 5 }), changes: ['rewards'] }],
  'rewards.redeem': [{ run: (r) => r.rewards.redeem(ID.reward, ID.bo), changes: ['reward_redemptions'] }],
  'rewards.remove': [
    { when: 'with a pending request', run: (r) => r.rewards.remove(ID.reward), changes: ['reward_redemptions', 'rewards'] },
    { when: 'with a decided request only', prepare: approve, run: (r) => r.rewards.remove(ID.reward), changes: ['reward_redemptions', 'rewards'] },
  ],
  'redemptions.approve': [{ run: approve, changes: ['reward_redemptions'] }],
  'redemptions.reject': [{ run: (r) => r.redemptions.reject(ID.redemption, ID.mom), changes: ['reward_redemptions'] }],
  'redemptions.remove': [{ run: (r) => r.redemptions.remove(ID.redemption), changes: ['reward_redemptions'] }],

  // --- photos ---
  'albums.create': [{ run: (r) => r.albums.create({ household_id: H, title: 'Winter' }), changes: ['albums'] }],
  'albums.update': [{ run: (r) => r.albums.update(ID.album, { title: 'Summer 2026' }), changes: ['albums'] }],
  'albums.reorder': [
    {
      prepare: (r) => r.albums.create({ id: 'al-2', household_id: H, title: 'Winter' }),
      run: (r) => r.albums.reorder(H, ['al-2', ID.album]),
      changes: ['albums'],
    },
  ],
  'albums.setCover': [{ run: (r) => r.albums.setCover(ID.album, null), changes: ['albums'] }],
  'albums.remove': [
    { when: 'keeping its photos', run: (r) => r.albums.remove(ID.album), changes: ['albums', 'media'] },
    { when: 'with its photos', run: (r) => r.albums.remove(ID.album, { deleteMedia: true }), changes: ['albums', 'media'] },
  ],
  'media.create': [
    { run: (r) => r.media.create({ household_id: H, album_id: ID.album, file_name: 'dunes.jpg' }), changes: ['media'], alsoAnnounces: { albums: ALBUM_COUNT } },
  ],
  'media.update': [{ run: (r) => r.media.update(ID.media, { caption: 'The beach' }), changes: ['media'] }],
  'media.moveToAlbum': [{ when: 'an album cover, out of its album', run: (r) => r.media.moveToAlbum([ID.media], null), changes: ['albums', 'media'] }],
  'media.reorder': [
    {
      prepare: (r) => r.media.create({ id: 'md-3', household_id: H, album_id: ID.album, file_name: 'dunes.jpg' }),
      run: (r) => r.media.reorder(H, ID.album, ['md-3', ID.media]),
      changes: ['media'],
      alsoAnnounces: { albums: ALBUM_COUNT },
    },
  ],
  'media.remove': [{ when: 'an album cover', run: (r) => r.media.remove(ID.media), changes: ['albums', 'media'] }],
  'media.removeMany': [{ run: (r) => r.media.removeMany([ID.media, ID.media2]), changes: ['albums', 'media'] }],

  // --- calendar subscriptions and device settings ---
  'icsSubscriptions.create': [
    {
      run: (r) =>
        r.icsSubscriptions.create({ household_id: H, url: 'https://example.test/club.ics', name: 'Club', color: MEMBER_COLORS[2] }, { ...FEED, at: '2026-12-01T09:00:00.000Z' }),
      changes: ['ics_feed_cache', 'ics_subscriptions'],
    },
  ],
  'icsSubscriptions.update': [{ run: (r) => r.icsSubscriptions.update(ID.ics, { name: 'Middle school' }), changes: ['ics_subscriptions'] }],
  'icsSubscriptions.remove': [{ run: (r) => r.icsSubscriptions.remove(ID.ics), changes: ['ics_feed_cache', 'ics_subscriptions'] }],
  'icsSubscriptions.saveSuccess': [
    {
      when: 'a new copy',
      run: (r) => r.icsSubscriptions.saveSuccess(ID.ics, { feed: FEED, at: '2026-12-01T09:30:00.000Z' }),
      changes: ['ics_feed_cache'],
      alsoAnnounces: { ics_subscriptions: 'the name the saved copy is announced under when its events may have changed' },
    },
    {
      when: 'unchanged (a 304)',
      run: (r) => r.icsSubscriptions.saveSuccess(ID.ics, { feed: null, at: '2026-12-01T09:30:00.000Z' }),
      changes: ['ics_feed_cache'],
      alsoAnnounces: { [ICS_STATUS_TABLE]: STATUS_ONLY },
    },
  ],
  'icsSubscriptions.saveError': [
    { run: (r) => r.icsSubscriptions.saveError(ID.ics, 'No connection'), changes: ['ics_feed_cache'], alsoAnnounces: { [ICS_STATUS_TABLE]: STATUS_ONLY } },
  ],
  'notificationPrefs.update': [{ run: (r) => r.notificationPrefs.update({ event_reminder_minutes: 5 }), changes: ['notification_prefs'] }],
}

const FROM = '2026-12-01'
const TO = '2026-12-07'

/** The methods that only read: D1 checks that they change nothing and announce nothing. */
export const READS: Partial<Record<Method, Run>> = {
  'households.get': (r) => r.households.get(),
  'members.get': (r) => r.members.get(ID.bo),
  'members.list': (r) => r.members.list(H),
  'events.get': (r) => r.events.get(ID.event),
  'events.list': (r) => r.events.list(H),
  'events.listRange': (r) => r.events.listRange(H, `${FROM}T00:00:00`, `${TO}T00:00:00`),
  'events.listCountdowns': (r) => r.events.listCountdowns(H, `${FROM}T00:00:00`),
  'events.listSeriesOverrides': (r) => r.events.listSeriesOverrides(ID.series),
  'events.listForMeals': (r) => r.events.listForMeals([ID.meal]),
  'tasks.get': (r) => r.tasks.get(ID.task),
  'tasks.list': (r) => r.tasks.list(H),
  'tasks.lastDoneBy': (r) => r.tasks.lastDoneBy(ID.task),
  'tasks.listWithCompletions': (r) => r.tasks.listWithCompletions(H),
  'taskCompletions.get': (r) => r.taskCompletions.get(ID.completion),
  'taskCompletions.listForTask': (r) => r.taskCompletions.listForTask(ID.task),
  'taskCompletions.listForMember': (r) => r.taskCompletions.listForMember(ID.bo),
  'taskCompletions.listForHousehold': (r) => r.taskCompletions.listForHousehold(H),
  'balances.forHousehold': (r) => r.balances.forHousehold(H),
  'balances.forMember': (r) => r.balances.forMember(ID.bo),
  'lists.get': (r) => r.lists.get(ID.list),
  'lists.list': (r) => r.lists.list(H),
  'lists.listWithCounts': (r) => r.lists.listWithCounts(H),
  'lists.listWithItems': (r) => r.lists.listWithItems(H),
  'listItems.get': (r) => r.listItems.get(ID.item),
  'listItems.list': (r) => r.listItems.list(ID.list),
  'listSections.list': (r) => r.listSections.list(ID.list),
  'recipes.get': (r) => r.recipes.get(ID.recipe),
  'recipes.list': (r) => r.recipes.list(H),
  'recipes.search': (r) => r.recipes.search(H, 'pasta'),
  'recipes.getMany': (r) => r.recipes.getMany([ID.recipe]),
  'meals.get': (r) => r.meals.get(ID.meal),
  'meals.listRange': (r) => r.meals.listRange(H, FROM, TO),
  'mealSeries.get': (r) => r.mealSeries.get(ID.mealSeries),
  'mealSeries.listRange': (r) => r.mealSeries.listRange(H, FROM, TO),
  'mealSeries.occurrences': (r) => r.mealSeries.occurrences(H, FROM, TO),
  'mealSeries.lineage': (r) => r.mealSeries.lineage(ID.mealSeries),
  'pantry.get': (r) => r.pantry.get(ID.pantry),
  'pantry.list': (r) => r.pantry.list(H),
  'pantry.expiringSoon': (r) => r.pantry.expiringSoon(H, 7, FROM),
  'rewards.get': (r) => r.rewards.get(ID.reward),
  'rewards.list': (r) => r.rewards.list(H),
  'redemptions.get': (r) => r.redemptions.get(ID.redemption),
  'redemptions.listForHousehold': (r) => r.redemptions.listForHousehold(H),
  'redemptions.listForMember': (r) => r.redemptions.listForMember(ID.bo),
  'albums.get': (r) => r.albums.get(ID.album),
  'albums.list': (r) => r.albums.list(H),
  'media.get': (r) => r.media.get(ID.media),
  'media.list': (r) => r.media.list(H),
  'media.listScreensaver': (r) => r.media.listScreensaver(H),
  'icsSubscriptions.get': (r) => r.icsSubscriptions.get(ID.ics),
  'icsSubscriptions.list': (r) => r.icsSubscriptions.list(H),
  'icsSubscriptions.loadCache': (r) => r.icsSubscriptions.loadCache(ID.ics),
  'notificationPrefs.get': (r) => r.notificationPrefs.get(),
}

/** Every write call with its name, for it.each. */
export const WRITE_CALLS: { name: string; method: Method; call: WriteCall }[] = Object.entries(WRITES).flatMap(([method, calls]) =>
  calls.map((call) => ({ name: call.when ? `${method}: ${call.when}` : method, method: method as Method, call }))
)
