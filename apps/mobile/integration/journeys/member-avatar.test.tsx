/**
 * Emoji avatars (#257): chosen, changed and taken away through the UI, shown wherever a member's circle or colour dot
 * is, and received by a second device. The avatar is read from the database file and from the screen.
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { requestClose } from '../../components/testing/rn-dom-mock'
import { renderApp, type App } from '../harness/app'
import { completeOnboarding } from '../../lib/onboarding/setup'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { FakeCloudKit } from '../../lib/sync/testing/fake-cloudkit'
import { makeDevice, seedHousehold, setupHousehold, type SimDevice } from '../../lib/sync/testing/device'
import { fakeNativeModule } from '../../lib/sync/testing/fake-native'
import type { SeedFn } from '../harness/seed'
import { typeLong } from '../harness/long-text'

const stored = (app: App, name: string) => app.db.get<{ avatar_url: string | null }>('SELECT avatar_url FROM members WHERE name = ?', name)!.avatar_url
/** The text of the element with this label: what is drawn inside it. */
const drawn = (app: App, label: string | RegExp) => app.screen.getByLabel(label).textContent ?? ''
const has = (app: App, emoji: string) => app.screen.text().includes(emoji)

/** The end of the app process for household sync, whose timer and listener outlive every screen. */
const endSync = async () => (await import('../../components/sync/syncRuntime')).householdSyncRuntime()?.stop()

/** Mom and Bo chose a picture, Cy did not; an event for all three and a chore for Bo, today. */
const withPictures =
  (device: { shared?: boolean } = {}): SeedFn =>
  async ({ repos, driver }) => {
    await completeOnboarding(repos, driver, {
      householdName: 'Home',
      timezone: 'America/New_York',
      members: [
        { name: 'Mom', role: 'admin', color: MEMBER_COLORS[0]! },
        { name: 'Bo', role: 'child', color: MEMBER_COLORS[2]! },
        { name: 'Cy', role: 'child', color: MEMBER_COLORS[3]! },
      ],
    })
    const h = (await repos.households.get())!
    const [mom, bo, cy] = await repos.members.list(h.id)
    await repos.members.update(mom!.id, { avatar_url: 'emoji:🦉' })
    await repos.members.update(bo!.id, { avatar_url: 'emoji:🐼' })
    await repos.events.create({ id: 'e1', household_id: h.id, title: 'Swim', start_time: '2026-12-01T10:00:00', end_time: '2026-12-01T11:00:00', memberIds: [bo!.id, cy!.id] })
    await repos.tasks.create({ id: 't1', household_id: h.id, title: 'Brush teeth', star_value: 1, recurrence: 'DAILY', memberIds: [bo!.id] })
    await repos.tasks.create({ id: 't2', household_id: h.id, title: 'Set the table', star_value: 1, recurrence: 'DAILY', memberIds: [mom!.id, bo!.id, cy!.id] })
    await repos.rewards.create({ household_id: h.id, title: 'Ice cream', star_cost: 1 })
    await repos.tasks.complete('t1', bo!.id, { completedAt: '2026-11-30T12:00:00.000Z' })
    await repos.meals.create({ household_id: h.id, date: '2026-12-01', meal_type: 'dinner', title: 'Tacos', member_ids: [bo!.id] })
    if (device.shared) await driver.run(`INSERT OR REPLACE INTO kv (key, value) VALUES ('device.mode', 'shared')`)
  }

describe('a member picture shows wherever the member does', () => {
  it('settings, the profile switcher, the profile screen and the sheets', async () => {
    const app = await renderApp({ seed: withPictures() })

    await app.navigate('/settings/household')
    expect(drawn(app, 'Edit Mom, Admin')).toContain('🦉')
    expect(drawn(app, 'Edit Bo, Child')).toContain('🐼')
    // Cy chose none: the initial, as before.
    expect(drawn(app, 'Edit Cy, Child').startsWith('CCy')).toBe(true)

    await app.navigate('/settings/profile')
    expect(app.screen.getByLabel('Change avatar').getAttribute('data-value')).toBe('Owl')
    expect(has(app, '🦉')).toBe(true)

    await app.navigate('/more')
    await app.press(/^Switch profile/)
    expect(drawn(app, 'Bo, Child')).toContain('🐼')
    await app.press('Done')

    await app.navigate('/task/t2')
    await app.press('Mark done for a family member')
    expect(drawn(app, 'Mark done for Bo')).toContain('🐼')
    await app.press('Cancel')

    await app.navigate('/event/e1')
    await app.press('Edit event')
    expect(drawn(app, 'Assign to Bo')).toBe('🐼')
    expect(drawn(app, 'Assign to Cy')).toBe('C')
  })

  it('the calendar, the chores, the chore wall and the meals', async () => {
    const app = await renderApp({ seed: withPictures() })

    expect(drawn(app, 'Bo')).toContain('🐼')
    await app.press('Schedule view')
    expect(drawn(app, 'Assigned to Bo and Cy')).toBe('🐼C')

    await app.press('Tasks tab')
    expect(drawn(app, /^Mom \(you\), 0 stars/)).toContain('🦉')
    expect(has(app, '🐼')).toBe(true)
    await app.press('Wall display')
    expect(has(app, '🐼')).toBe(true)
    expect(has(app, '🦉')).toBe(true)
    await app.press('Exit wall display')

    await app.press('Meals tab')
    expect(app.screen.getByTestId('meal-cell-avatars').textContent).toBe('🐼')
  })

  it('a shared display: the reward balances and "Who is redeeming?"', async () => {
    const app = await renderApp({ seed: withPictures({ shared: true }) })
    await app.navigate('/tasks?segment=rewards')
    expect(has(app, '🐼')).toBe(true)
    await app.press(/^Redeem/)
    expect(drawn(app, /^Bo, 1 star, redeem/)).toContain('🐼')
    await app.press('Cancel')
  })
})

describe('choosing a picture', () => {
  /** The owner's first device with a chore and an event for Bo, sharing; the app is the same owner's iPad. */
  async function twoDevices() {
    const ck = new FakeCloudKit()
    const first = await makeDevice(ck, { name: 'first', user: 'owner', scope: 'private' })
    await seedHousehold(first)
    await first.insert('tasks', { id: 't2', household_id: 'h1', title: 'Brush teeth', assigned_member_id: 'm2', recurrence: 'DAILY' })
    await first.insert('events', { id: 'e1', household_id: 'h1', member_id: 'm2', title: 'Swim', start_time: '2026-12-01T10:00:00', end_time: '2026-12-01T11:00:00' })
    await setupHousehold(ck, first)
    const app = await renderApp({ seed: 'fresh', natives: (w) => void (w.nativeModules.OpenSlateHouseholdSync = fakeNativeModule(ck, 'owner')) })
    await app.press('Use the household in my iCloud')
    await app.press('Use the household in iCloud')
    await app.press('Choose Mom')
    return { app, first }
  }

  /** The iPad sends, the other device fetches. */
  async function received(app: App, first: SimDevice): Promise<unknown> {
    await app.advance(10_000)
    expect((await first.sync()).kind).toBe('ok')
    return (await first.get('members', 'm2'))?.avatar_url
  }

  async function onWallAndCalendar(app: App): Promise<{ wall: string; calendar: string }> {
    await app.navigate('/tasks')
    await app.press('Wall display')
    const wall = app.screen.text()
    await app.press('Exit wall display')
    await app.press('Calendar tab')
    await app.press('Schedule view')
    return { wall, calendar: drawn(app, 'Assigned to Bo') }
  }

  async function chooseForBo(app: App, picture: string) {
    await app.navigate('/settings/household')
    await app.press('Edit Bo, Child')
    await app.press('Change avatar')
    await app.press(picture)
    await app.press('Save member')
    expect(app.screen.dialogs()).toEqual([])
  }

  it('choose, see it on the chore wall and the calendar, change, remove; the other device receives each', async () => {
    const { app, first } = await twoDevices()

    await chooseForBo(app, 'Fox')
    expect(stored(app, 'Bo')).toBe('emoji:🦊')
    let seen = await onWallAndCalendar(app)
    expect(seen.wall).toContain('🦊')
    expect(seen.calendar).toBe('🦊')
    expect(await received(app, first)).toBe('emoji:🦊')

    await chooseForBo(app, 'Panda')
    seen = await onWallAndCalendar(app)
    expect(seen.wall).toContain('🐼')
    expect(seen.wall).not.toContain('🦊')
    expect(seen.calendar).toBe('🐼')
    expect(await received(app, first)).toBe('emoji:🐼')

    await chooseForBo(app, 'No picture')
    expect(stored(app, 'Bo')).toBeNull()
    seen = await onWallAndCalendar(app)
    expect(seen.wall).not.toContain('🐼')
    expect(seen.calendar).toBe('B')
    expect(await received(app, first)).toBeNull()

    // And the other way: one chosen on the first device reaches this one.
    await first.update('members', 'm2', { avatar_url: 'emoji:🐸' })
    expect((await first.sync()).kind).toBe('ok')
    await app.advance(5 * 60_000)
    expect(stored(app, 'Bo')).toBe('emoji:🐸')
    expect(drawn(app, 'Assigned to Bo')).toBe('🐸')
    await endSync()
  })

  it('on the profile screen: the preview follows the choice, "Save Changes" stores it, "Back" or "Cancel" change nothing', async () => {
    const app = await renderApp({ seed: 'household' })
    await app.navigate('/settings/profile')
    await app.press('Change avatar')
    await app.press('Cancel')
    expect(app.screen.getByLabel('Change avatar').getAttribute('data-value')).toBe('No picture')

    await app.press('Change avatar')
    await app.press('Robot')
    expect(app.screen.getByLabel('Change avatar').getAttribute('data-value')).toBe('Robot')
    expect(stored(app, 'Mom')).toBeNull()
    await app.press('Save profile changes')
    await app.answerAlert('OK')
    expect(stored(app, 'Mom')).toBe('emoji:🤖')

    await app.relaunch()
    await app.navigate('/settings/profile')
    expect(app.screen.getByLabel('Change avatar').getAttribute('data-value')).toBe('Robot')
  })

  it('adding a member with a picture; renaming one keeps a value this build does not know', async () => {
    const app = await renderApp({ seed: 'household' })
    await app.navigate('/settings/household')
    await app.press('Add a member')
    await app.type('Member name', 'Cy')
    await app.press('Change avatar')
    // VoiceOver stays on the pictures: the modal view must be a sibling of the form it covers.
    const panel = app.screen.getByLabel('Pictures').closest('[data-view-modal]')!
    expect(panel.querySelector('[aria-label="Member name"]')).toBeNull()
    expect(panel.parentElement!.querySelector('[aria-label="Member name"]')).not.toBeNull()
    await app.press('Frog')
    await app.press('Add member')
    expect(stored(app, 'Cy')).toBe('emoji:🐸')

    const repos = await app.repos()
    const bo = app.db.get<{ id: string }>(`SELECT id FROM members WHERE name = 'Bo'`)!
    // Stands in for a later build's value arriving by sync.
    await repos.members.update(bo.id, { avatar_url: 'https://example.invalid/a.png' })
    await app.waitForIdle()
    expect(app.screen.text()).not.toContain('example.invalid')
    await app.press('Edit Bo, Child')
    await app.type('Member name', 'Robert')
    await app.press('Save member')
    expect(stored(app, 'Robert')).toBe('https://example.invalid/a.png')
  })
})

describe('the forms and lists that show a picture', () => {
  it('the form for a new event and the form for an imported one', async () => {
    const app = await renderApp({ seed: withPictures() })
    await app.press('Add to calendar')
    await app.answerAlert('New event')
    expect(drawn(app, 'Assign to Bo')).toBe('🐼')
    expect(drawn(app, 'Assign to Cy')).toBe('C')
    await app.press('Cancel')

    await app.navigate('/event/import')
    await typeLong(app, 'Text to read for events', 'Soccer practice December 5 at 4pm')
    await app.press('Find events in the text')
    await app.press('Edit details of Soccer practice')
    expect(drawn(app, 'Assign to Bo')).toBe('🐼')
  })

  it('the progress cards', async () => {
    const app = await renderApp({ seed: withPictures() })
    await app.press('Tasks tab')
    const card = (name: string) => app.screen.getByLabel(new RegExp(`^${name}: \\d+ of \\d+ chores? done`)).parentElement!.textContent
    expect(card('Bo')).toContain('🐼')
    expect(card('Cy')).not.toContain('🐼')
  })

  it('the rows of the members step when onboarding was left unfinished', async () => {
    const app = await renderApp({
      seed: async (ctx) => {
        await withPictures()(ctx)
        await ctx.driver.run(`DELETE FROM kv WHERE key = 'onboarding_complete'`)
      },
    })
    expect(app.route().pathname).toBe('/onboarding')
    expect(app.screen.text()).toContain('🐼 Bo')
    expect(app.screen.text()).toContain('C Cy')
  })

  it('a member without a name still has an empty circle in the event form', async () => {
    const app = await renderApp({ seed: withPictures() })
    const repos = await app.repos()
    const cy = app.db.get<{ id: string }>(`SELECT id FROM members WHERE name = 'Cy'`)!
    await repos.members.update(cy.id, { name: '' })
    await app.waitForIdle()
    await app.press('Add to calendar')
    await app.answerAlert('New event')
    expect(drawn(app, /^Assign to ?$/)).toBe('')
  })
})

describe('the member sheet', () => {
  const value = (app: App) => app.screen.getByLabel('Change avatar').getAttribute('data-value')
  const nameField = (app: App) => (app.screen.getByLabel('Member name') as HTMLInputElement).value
  const swipeDown = async (app: App) => {
    const sheet = app.screen.getByLabel('Member name').closest<HTMLElement>('[data-modal]')!
    await act(async () => requestClose(sheet))
    await app.waitForIdle()
  }

  it('a swipe down over the pictures closes only the pictures; the next one closes the form', async () => {
    const app = await renderApp({ seed: 'household' })
    await app.navigate('/settings/household')
    await app.press('Add a member')
    await app.type('Member name', 'Cy')
    await app.press('Change avatar')
    await swipeDown(app)
    expect(app.screen.queryByLabel('Pictures')).toBeNull()
    expect(nameField(app)).toBe('Cy')
    await swipeDown(app)
    expect(app.screen.queryByLabel('Member name')).toBeNull()
  })

  it('a pick that was cancelled reaches neither the next member nor a new one', async () => {
    const app = await renderApp({ seed: 'household' })
    await app.navigate('/settings/household')
    await app.press('Edit Bo, Child')
    await app.press('Change avatar')
    await app.press('Fox')
    await app.press('Cancel')

    await app.press(/^Edit Mom/)
    expect(value(app)).toBe('No picture')
    await app.press('Save member')
    expect(stored(app, 'Mom')).toBeNull()
    expect(stored(app, 'Bo')).toBeNull()

    await app.press('Add a member')
    expect(value(app)).toBe('No picture')
  })
})

describe('the profile screen belongs to one member', () => {
  const value = (app: App) => app.screen.getByLabel('Change avatar').getAttribute('data-value')
  const members = (app: App) => app.db.all<{ name: string; color: string; avatar_url: string | null }>('SELECT name, color, avatar_url FROM members WHERE deleted_at IS NULL ORDER BY sort_order')
  const nameField = (app: App) => (app.screen.getByLabel('Your name') as HTMLInputElement).value
  const switchToBo = async (app: App) => {
    await app.press(/^Switch profile/)
    await app.press('Bo, Child')
  }
  const save = async (app: App) => {
    await app.press('Save profile changes')
    await app.answerAlert('OK')
  }
  const nothingToSave = (app: App) => expect(app.screen.getByLabel('Save profile changes').getAttribute('aria-disabled')).toBe('true')

  it('"No picture" takes the stored one away', async () => {
    const app = await renderApp({ seed: withPictures() })
    await app.navigate('/settings/profile')
    await app.press('Change avatar')
    await app.press('No picture')
    expect(value(app)).toBe('No picture')
    await save(app)
    expect(stored(app, 'Mom')).toBeNull()
    expect(stored(app, 'Bo')).toBe('emoji:🐼')
  })

  it('what was not saved does not move to the next profile', async () => {
    const app = await renderApp({ seed: 'household' })
    const before = members(app)
    await app.navigate('/more')
    await app.press('Change avatar')
    await app.press('Robot')
    await app.press(`Color ${MEMBER_COLORS[5]}`)
    await app.type('Your name', 'Mother')
    await switchToBo(app)
    expect(value(app)).toBe('No picture')
    expect(nameField(app)).toBe('Bo')
    nothingToSave(app)
    expect(members(app)).toEqual(before)
  })

  it('nor when the member is removed elsewhere while their pictures are open', async () => {
    const app = await renderApp({ seed: 'household' })
    const repos = await app.repos()
    await app.navigate('/more')
    await switchToBo(app)
    await app.press('Change avatar')
    await app.press('Fox')
    await app.press('Change avatar')
    const bo = app.db.get<{ id: string }>(`SELECT id FROM members WHERE name = 'Bo'`)!
    await repos.members.softDelete(bo.id)
    await app.waitForIdle()
    // The sheet of the removed member is gone with their form.
    expect(app.screen.queryByLabel('Pictures')).toBeNull()
    expect(value(app)).toBe('No picture')
    const before = members(app)
    nothingToSave(app)
    expect(members(app)).toEqual(before)
  })

  it('a change from elsewhere to the same member keeps what is being edited', async () => {
    const app = await renderApp({ seed: 'household' })
    const repos = await app.repos()
    await app.navigate('/settings/profile')
    await app.press('Change avatar')
    await app.press('Robot')
    await app.type('Your name', 'Mother')
    const mom = app.db.get<{ id: string }>(`SELECT id FROM members WHERE name = 'Mom'`)!
    await repos.members.update(mom.id, { color: MEMBER_COLORS[5]! })
    await app.waitForIdle()
    expect(value(app)).toBe('Robot')
    expect(nameField(app)).toBe('Mother')
    await save(app)
    expect(members(app)[0]).toEqual({ name: 'Mother', color: MEMBER_COLORS[5], avatar_url: 'emoji:🤖' })
  })
})
