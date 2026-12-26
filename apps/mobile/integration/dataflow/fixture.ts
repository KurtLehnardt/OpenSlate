/**
 * One household with a row in every table the app reads, written with the real repositories (as
 * harness/seed.ts does), for the data-flow contracts. Fixed ids, so a contract can name its rows.
 *
 * The harness clock starts on Tuesday 2026-12-01 09:00 in America/New_York; everything here sits in
 * that week so the screens show it on launch. The subscription was checked five minutes before, so nothing downloads it.
 */
import { finishOnboarding } from '../../lib/onboarding/setup'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { encodeEventRef } from '../../lib/external-calendar/device/event-ref'
import type { SeedFn } from '../harness/seed'
import type { World } from '../harness/world'

export const ID = {
  household: 'h1',
  mom: 'mom',
  bo: 'bo',
  event: 'ev-soccer',
  series: 'ev-piano',
  override: 'ev-piano-o',
  task: 'task-dishes',
  completion: 'tc-1',
  list: 'list-groceries',
  item: 'li-milk',
  item2: 'li-eggs',
  section: 'sec-dairy',
  recipe: 'rec-pasta',
  meal: 'meal-dinner',
  mealSeries: 'ms-oats',
  pantry: 'pan-rice',
  reward: 'rw-movie',
  redemption: 'rd-1',
  album: 'al-summer',
  media: 'md-beach',
  media2: 'md-lake',
  ics: 'ics-school',
} as const

/**
 * The school's feed, on Thursday 2026-12-03: `title` from 1 to 2 PM in New York, and a bake sale from 10 to 11 AM
 * with no time zone, so in the household's.
 */
export const icsFeed = (title: string) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:fair@example.test', 'DTSTART:20261203T180000Z', 'DTEND:20261203T190000Z', `SUMMARY:${title}`, 'END:VEVENT']
    .concat('BEGIN:VEVENT', 'UID:sale@example.test', 'DTSTART:20261203T100000', 'DTEND:20261203T110000', 'SUMMARY:Bake sale', 'END:VEVENT', 'END:VCALENDAR', '')
    .join('\r\n')
/** The route keys of those events (lib/external-calendar/ics/key.ts). */
export const ICS_EVENT_KEY = 'ics:ics-school:fair@example.test:2026-12-03T18:00:00.000Z'
export const ICS_FLOATING_KEY = 'ics:ics-school:sale@example.test:2026-12-03T15:00:00.000Z'

/** An event of the device's own calendar, on Friday 2026-12-04 from 1 to 2 PM in New York, and the id its route carries. */
export const DEVICE_EVENT = { id: 'ek-dentist', calendarId: 'ek-work', title: 'Dentist', startDate: '2026-12-04T18:00:00.000Z', endDate: '2026-12-04T19:00:00.000Z', allDay: false }
export const DEVICE_REF = encodeEventRef({ eventId: DEVICE_EVENT.id, start: DEVICE_EVENT.startDate })
export function withDeviceCalendar(w: World): void {
  w.calendar.permission = 'granted'
  w.calendar.calendars.push({ id: 'ek-work', title: 'Work', color: '#336699', allowsModifications: true, source: { id: 'ek-src', name: 'iCloud', type: 'caldav' } })
  w.calendar.events.push(DEVICE_EVENT)
}

/** A finished onboarding (household "Home", Mom admin and Bo child, current member Mom), then a row everywhere. */
export const seedEverything: SeedFn = async ({ repos, driver }) => {
  // What the onboarding wizard saves (lib/onboarding/setup.ts), with the fixture's ids.
  await repos.tx(async (r) => {
    await r.households.create({ id: ID.household, name: 'Home', timezone: 'America/New_York' })
    await r.members.create({ id: ID.mom, household_id: ID.household, name: 'Mom', role: 'admin', color: MEMBER_COLORS[0] })
    await r.members.create({ id: ID.bo, household_id: ID.household, name: 'Bo', role: 'child', color: MEMBER_COLORS[2] })
  })
  await finishOnboarding(driver, ID.mom)

  const hid = ID.household
  await repos.events.create({ id: ID.event, household_id: hid, title: 'Soccer', start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', memberIds: [ID.bo] })
  await repos.events.create({
    id: ID.series,
    household_id: hid,
    title: 'Piano',
    start_time: '2026-12-01T15:00:00',
    end_time: '2026-12-01T16:00:00',
    recurrence_rule: 'RRULE:FREQ=WEEKLY;BYDAY=TU',
    memberIds: [ID.bo],
  })
  await repos.events.create({
    id: ID.override,
    household_id: hid,
    title: 'Piano recital',
    start_time: '2026-12-08T16:00:00',
    end_time: '2026-12-08T17:00:00',
    recurrence_parent_id: ID.series,
    original_start: '2026-12-08T15:00:00',
    memberIds: [ID.bo],
  })
  await repos.tasks.create({ id: ID.task, household_id: hid, title: 'Dishes', star_value: 2, memberIds: [ID.bo] })
  await repos.taskCompletions.create({ id: ID.completion, task_id: ID.task, member_id: ID.bo, completed_at: '2026-11-30T20:00:00.000Z' })
  await repos.lists.create({ id: ID.list, household_id: hid, name: 'Groceries', list_type: 'shopping' })
  await repos.listItems.create({ id: ID.item, list_id: ID.list, text: 'Milk' })
  await repos.listItems.create({ id: ID.item2, list_id: ID.list, text: 'Eggs', checked: true })
  await repos.listSections.create({ id: ID.section, list_id: ID.list, name: 'Dairy' })
  await repos.recipes.create({ id: ID.recipe, household_id: hid, title: 'Pasta' })
  await repos.meals.create({ id: ID.meal, household_id: hid, date: '2026-12-02', meal_type: 'dinner', title: 'Pasta', recipe_id: ID.recipe, member_ids: [ID.mom] })
  await repos.mealSeries.create({
    id: ID.mealSeries,
    household_id: hid,
    meal_type: 'breakfast',
    dishes: [{ title: 'Oats' }, { title: 'Berries' }],
    recurrence: 'RRULE:FREQ=DAILY',
    start_date: '2026-12-01',
  })
  await repos.pantry.upsert({ id: ID.pantry, household_id: hid, name: 'Rice', quantity: '1', unit: 'kg' })
  await repos.rewards.create({ id: ID.reward, household_id: hid, title: 'Movie night', star_cost: 1 })
  await driver.run(`INSERT INTO reward_redemptions (id, reward_id, member_id, stars_spent, status) VALUES (?, ?, ?, 1, 'pending')`, [ID.redemption, ID.reward, ID.bo])
  await repos.albums.create({ id: ID.album, household_id: hid, title: 'Summer' })
  await repos.media.create({ id: ID.media, household_id: hid, album_id: ID.album, file_name: 'beach.jpg', width: 4, height: 3, taken_at: '2026-07-01T12:00:00.000Z' })
  await repos.media.create({ id: ID.media2, household_id: hid, album_id: null, file_name: 'lake.jpg', width: 4, height: 3, taken_at: '2026-07-02T12:00:00.000Z' })
  await repos.albums.setCover(ID.album, ID.media)
  await repos.icsSubscriptions.create(
    { id: ID.ics, household_id: hid, url: 'https://example.test/school.ics', name: 'School', color: MEMBER_COLORS[1], memberIds: [ID.bo] },
    { body: icsFeed('Book fair'), etag: '"1"', lastModified: null, at: '2026-12-01T13:55:00.000Z' }
  )
  await repos.notificationPrefs.update({ event_reminder_minutes: 20 })
}
