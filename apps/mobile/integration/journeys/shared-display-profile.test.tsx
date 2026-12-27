/**
 * A shared display with nobody chosen (issue #498). The app then shows the first member as the current one, or the one
 * the onboarding wizard or a restored backup stored; with a parent PIN set that must not be a way to act as them
 * without the PIN. Only a profile a person tapped on this device counts. A device without a PIN and a personal device
 * behave as before.
 */
import { pbkdf2 } from '@noble/hashes/pbkdf2'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'
import { world } from '../harness/world'
import { SECURE_KEYS } from '../../lib/db/kv'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { FakeCloudKit } from '../../lib/sync/testing/fake-cloudkit'
import { makeDevice, seedHousehold as seedSimHousehold, setupHousehold } from '../../lib/sync/testing/device'
import { fakeNativeModule } from '../../lib/sync/testing/fake-native'

const PIN = '2468'
/** The stored record of PIN, as lib/pin.ts reads it (few iterations: it is upgraded on the first good entry). */
const salt = new Uint8Array(16).fill(7)
const PIN_RECORD = `pbkdf2-sha256$1000$${bytesToHex(salt)}$${bytesToHex(pbkdf2(sha256, PIN, salt, { c: 1000, dkLen: 32 }))}`

interface Device {
  mode?: 'shared' | 'personal'
  pin?: boolean
  /** Who a person tapped on this device; nobody by default. */
  chosen?: 'Mom' | 'Bo'
  /** The current member as the wizard or a restore stores it, with nobody tapped. */
  stored?: 'Mom' | 'Bo'
  /** Mom's stored name, as sync could deliver it. */
  momName?: string
  /** An unanswered "PIN was reset" notice. */
  resetNotice?: boolean
}

/** Mom (admin) and Bo (child) with a chore each; the first member, Mom, is what "nobody" falls back to. */
const device =
  ({ mode = 'shared', pin = true, chosen, stored, momName, resetNotice }: Device = {}): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    const { repos, driver } = ctx
    const h = (await repos.households.get())!
    const members = await repos.members.list(h.id)
    await repos.tasks.create({ id: 't-mom', household_id: h.id, title: 'Water the plants', star_value: 1, recurrence: 'DAILY', memberIds: [members[0]!.id] })
    await driver.run(`INSERT OR REPLACE INTO kv (key, value) VALUES ('device.mode', ?)`, [mode])
    const idOf = (name: string) => members.find((m) => m.name === name)!.id
    const current = chosen ?? stored
    if (current) await driver.run(`UPDATE kv SET value = ? WHERE key = 'current_member_id'`, [idOf(current)])
    else await driver.run(`DELETE FROM kv WHERE key = 'current_member_id'`)
    if (chosen) await driver.run(`INSERT INTO kv (key, value) VALUES ('tapped_member_id', ?)`, [idOf(chosen)])
    if (momName !== undefined) await driver.run(`UPDATE members SET name = ? WHERE id = ?`, [momName, idOf('Mom')])
    // After the seed's fresh-install reset of the Keychain, or it would be cleared.
    if (pin) world().keychain.set(SECURE_KEYS.pinHash, PIN_RECORD)
    if (resetNotice) world().keychain.set(SECURE_KEYS.pinResetAt, '2026-11-30T12:00:00.000Z')
  }

/** Launch; with nobody stored the app asks who is using it, and the person closes that. */
async function launch(d: Device = {}): Promise<App> {
  const app = await renderApp({ seed: device(d) })
  if (!d.chosen && !d.stored) await app.press('Done')
  return app
}

const row = (app: App, id: 'Mom' | 'Bo' = 'Mom') =>
  app.db.all<{ name: string; color: string; avatar_url: string | null }>('SELECT name, color, avatar_url FROM members WHERE deleted_at IS NULL ORDER BY sort_order')[id === 'Mom' ? 0 : 1]!
const untouched = { name: 'Mom', color: MEMBER_COLORS[0], avatar_url: null }
const changed = { name: 'Mother', color: MEMBER_COLORS[5], avatar_url: 'emoji:🤖' }
/** Long enough for the PIN pad to close and for the calendar behind to finish what it does when it is left idle (the month prefetch and its 10 s stall watch). */
const SETTLE = 30_000
const nobodyChosen = (app: App) => expect(app.db.get(`SELECT value FROM kv WHERE key = 'current_member_id'`)).toBeUndefined()
const asksForPin = (app: App) => app.screen.queryByLabel('Unlock') !== null

/** Name, colour and picture on the profile screen, then Save. */
async function changeProfile(app: App) {
  await app.navigate('/settings/profile')
  await app.type('Your name', 'Mother')
  await app.press(`Color ${MEMBER_COLORS[5]}`)
  await app.press('Change avatar')
  await app.press('Robot')
  await app.press('Save profile changes')
}

async function enterPin(app: App, pin: string) {
  for (const digit of pin) await app.press(digit)
  await app.press('Unlock')
}

describe('the profile screen on a shared display with a PIN and nobody chosen', () => {
  it('Save asks for the PIN; cancelled, nothing is changed and the edits stay', async () => {
    const app = await launch()
    await changeProfile(app)
    expect(asksForPin(app)).toBe(true)
    expect(row(app)).toEqual(untouched)
    await app.press('Cancel')
    await app.advance(SETTLE)
    expect(row(app)).toEqual(untouched)
    expect(app.natives.alerts.filter((a) => a.open)).toEqual([])
    expect((app.screen.getByLabel('Your name') as HTMLInputElement).value).toBe('Mother')
    nobodyChosen(app)
  })

  it('a wrong PIN changes nothing; the right one saves', async () => {
    const app = await launch()
    await changeProfile(app)
    await enterPin(app, '1111')
    await app.advance(SETTLE)
    expect(asksForPin(app)).toBe(true)
    expect(row(app)).toEqual(untouched)
    await enterPin(app, PIN)
    await app.advance(SETTLE)
    await app.answerAlert('OK')
    expect(row(app)).toEqual(changed)
    expect(row(app, 'Bo').name).toBe('Bo')
  })

  it.each([
    ['the name', async (app: App) => app.type('Your name', 'Mother')],
    ['the colour', async (app: App) => app.press(`Color ${MEMBER_COLORS[5]}`)],
    ['the picture', async (app: App) => (await app.press('Change avatar'), app.press('Robot'))],
  ])('%s alone asks too', async (_what, change) => {
    const app = await launch()
    await app.navigate('/settings/profile')
    await change(app)
    await app.press('Save profile changes')
    expect(asksForPin(app)).toBe(true)
    await app.press('Cancel')
    await app.advance(SETTLE)
    expect(row(app)).toEqual(untouched)
  })

  it('choosing who you are in Switch profile, also the first member, needs no PIN (#96)', async () => {
    const app = await launch()
    await app.navigate('/more')
    await app.press(/^Switch profile/)
    await app.press('Mom, Admin')
    await app.advance(SETTLE)
    expect(app.db.get(`SELECT value FROM kv WHERE key = 'current_member_id'`)).toBeTruthy()
    await changeProfile(app)
    expect(asksForPin(app)).toBe(false)
    await app.answerAlert('OK')
    expect(row(app)).toEqual(changed)
    await app.advance(SETTLE)
  })
})

describe('devices that behave as before', () => {
  it.each<[string, Device]>([
    ['a shared display without a PIN, nobody chosen', { pin: false }],
    ['a personal device with a PIN, nobody chosen', { mode: 'personal' }],
    ['a shared display with a PIN and a chosen member', { chosen: 'Mom' }],
  ])('%s: the profile saves with no prompt', async (_what, d) => {
    const app = await launch(d)
    await changeProfile(app)
    expect(asksForPin(app)).toBe(false)
    await app.answerAlert('OK')
    expect(row(app)).toEqual(changed)
    await app.advance(SETTLE)
  })
})

describe('skips and the PIN reset notice with nobody chosen', () => {
  const skips = (app: App) => app.db.all(`SELECT status FROM task_completions WHERE status = 'skipped'`)
  const SKIP = 'Skip for today. Earns no stars and keeps the streak'
  /** A tap that leaves the skip waiting for the PIN: the app is not idle until the pad is answered, so press() cannot wait. */
  const tap = (el: HTMLElement) =>
    act(async () => {
      el.click()
      await vi.advanceTimersByTimeAsync(50)
    })

  it('a shared display: skipping and undoing a skip for the first member ask for the PIN', async () => {
    const app = await launch()
    await app.navigate('/task/t-mom')
    await tap(app.screen.getByLabel(SKIP))
    expect(asksForPin(app)).toBe(true)
    await app.press('Cancel')
    await app.advance(SETTLE)
    expect(skips(app)).toEqual([])

    await tap(app.screen.getByLabel(SKIP))
    for (const digit of PIN) await tap(app.screen.getByLabel(digit))
    await app.press('Unlock')
    await app.advance(SETTLE)
    expect(skips(app)).toHaveLength(1)

    // Past the unlock window.
    await app.advance(10 * 60_000)
    await tap(app.screen.getByLabel(/^Undo skip.* for today$/))
    expect(asksForPin(app)).toBe(true)
    await app.press('Cancel')
    await app.advance(SETTLE)
    expect(skips(app)).toHaveLength(1)
  })

  it.each<[string, Device]>([
    ['a shared display without a PIN', { pin: false }],
    ['a personal device with a PIN', { mode: 'personal' }],
    ['a shared display where Mom is chosen', { chosen: 'Mom' }],
  ])('%s: skip and undo are free, as before', async (_what, d) => {
    const app = await launch(d)
    await app.navigate('/task/t-mom')
    await app.press(SKIP)
    expect(asksForPin(app)).toBe(false)
    expect(skips(app)).toHaveLength(1)
    await app.press(/^Undo skip.* for today$/)
    expect(asksForPin(app)).toBe(false)
    expect(skips(app)).toEqual([])
    await app.advance(SETTLE)
  })

})

/** Name, colour and Save on the profile screen; says whether the PIN was asked, and leaves the screen idle. */
async function saveAsks(app: App): Promise<boolean> {
  await app.navigate('/settings/profile')
  await app.press(`Color ${MEMBER_COLORS[7]}`)
  await app.press('Save profile changes')
  const asked = asksForPin(app)
  if (asked) await app.press('Cancel')
  else await app.answerAlert('OK')
  await app.advance(SETTLE)
  return asked
}

const switchProfileTo = async (app: App, label: string) => {
  await app.navigate('/more')
  await app.press(/^Switch profile/)
  await app.press(label)
  await app.advance(SETTLE)
}
const kv = (app: App, key: string) => app.db.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', key)?.value ?? null
const tapped = (app: App) => kv(app, 'tapped_member_id')
/** An install from before the shared display setting, not migrated at the moment of the action. No bus event. */
const forgetMode = async () => (await (await import('../../lib/db/client')).getDb()).run(`DELETE FROM kv WHERE key LIKE 'device.%'`)
const memberId = (app: App, name: string) => app.db.get<{ id: string }>('SELECT id FROM members WHERE name = ?', name)!.id
const tap = (el: HTMLElement) =>
  act(async () => {
    el.click()
    await vi.advanceTimersByTimeAsync(50)
  })

describe('a wall iPad straight from the wizard, nobody ever tapped', () => {
  /** Mom and Bo, PIN, "On the wall (shared)": every step through the UI, then a cold start. */
  async function wizard(): Promise<App> {
    const app = await renderApp({ seed: 'fresh', natives: (w) => void (w.notifications.answer = 'denied') })
    await app.type('Household name', 'Home')
    await app.press('Next')
    await app.type('Member name', 'Mom')
    await app.press('Add member')
    await app.type('Member name', 'Bo')
    await app.press('Add member')
    await app.press('Next')
    await app.type('PIN', PIN)
    await app.type('Enter the PIN again', PIN)
    await app.press('Set PIN')
    await app.press('Next')
    await app.press('Turn on notifications')
    await app.press('Finish setup')
    await app.relaunch()
    return app
  }

  it('no picker at start, the first admin is shown, and the profile and their chores take the PIN', async () => {
    const app = await wizard()
    expect(app.screen.queryByLabel('Mom, Admin')).toBeNull()
    expect(kv(app, 'current_member_id')).toBe(memberId(app, 'Mom'))
    expect(tapped(app)).toBeNull()

    expect(await saveAsks(app)).toBe(true)
    expect(row(app)).toEqual(untouched)

    const repos = await app.repos()
    const h = (await repos.households.get())!
    await repos.tasks.create({ id: 't-mom', household_id: h.id, title: 'Water', star_value: 1, recurrence: 'DAILY', memberIds: [memberId(app, 'Mom')] })
    await app.navigate('/task/t-mom')
    await tap(app.screen.getByLabel('Skip for today. Earns no stars and keeps the streak'))
    expect(asksForPin(app)).toBe(true)
    await app.press('Cancel')
    await app.advance(SETTLE)
    expect(app.db.all('SELECT 1 FROM task_completions')).toEqual([])
  })

  it('tapping the member who is already shown makes them yourself, and that outlives a restart', async () => {
    const app = await wizard()
    await switchProfileTo(app, 'Mom, Admin')
    expect(tapped(app)).toBe(memberId(app, 'Mom'))
    await app.relaunch()
    expect(await saveAsks(app)).toBe(false)
    expect(row(app).color).toBe(MEMBER_COLORS[7])
  })
})

describe('what counts as a tap, and when it stops counting', () => {
  it('a stored member that nobody tapped takes the PIN', async () => {
    const app = await launch({ stored: 'Mom' })
    expect(await saveAsks(app)).toBe(true)
  })

  it('the start-up picker: tapping the first member counts', async () => {
    const app = await renderApp({ seed: device() })
    await app.press('Mom, Admin')
    await app.advance(SETTLE)
    expect(tapped(app)).toBe(memberId(app, 'Mom'))
    expect(await saveAsks(app)).toBe(false)
  })

  it('the tapped member is removed elsewhere: the one shown instead takes the PIN', async () => {
    const app = await launch({ chosen: 'Bo' })
    await (await app.repos()).members.softDelete(memberId(app, 'Bo'))
    await app.waitForIdle()
    expect(await saveAsks(app)).toBe(true)
  })

  it('switching the device to shared display forgets who was tapped', async () => {
    const app = await launch({ mode: 'personal', chosen: 'Mom' })
    await app.navigate('/settings/shared-display')
    await enterPin(app, PIN)
    await app.advance(SETTLE)
    await app.press(/^On the wall \(shared\)/)
    await app.advance(SETTLE)
    expect(kv(app, 'device.mode')).toBe('shared')
    expect(tapped(app)).toBeNull()
    // Past the unlock window of the PIN that opened the setting.
    await app.advance(10 * 60_000)
    expect(await saveAsks(app)).toBe(true)
  })

  it('"Who are you?" after joining the household in iCloud is a tap', async () => {
    const ck = new FakeCloudKit()
    const first = await makeDevice(ck, { name: 'first', user: 'owner', scope: 'private' })
    await seedSimHousehold(first)
    await setupHousehold(ck, first)
    const app = await renderApp({ seed: 'fresh', natives: (w) => void (w.nativeModules.OpenSlateHouseholdSync = fakeNativeModule(ck, 'owner')) })
    await app.press('Use the household in my iCloud')
    await app.press('Use the household in iCloud')
    await app.press('Choose Mom')
    await app.advance(SETTLE)
    expect(tapped(app)).toBe('m1')
    await (await import('../../components/sync/syncRuntime')).householdSyncRuntime()?.stop()
  })
})

describe('an iPad with no stored device mode yet', () => {
  it('is a shared display for skip and undo skip', async () => {
    const app = await launch({ stored: 'Mom' })
    await app.navigate('/task/t-mom')
    await forgetMode()
    await tap(app.screen.getByLabel('Skip for today. Earns no stars and keeps the streak'))
    expect(asksForPin(app)).toBe(true)
    for (const digit of PIN) await tap(app.screen.getByLabel(digit))
    await app.press('Unlock')
    await app.advance(SETTLE)
    expect(app.db.all('SELECT status FROM task_completions')).toEqual([{ status: 'skipped' }])

    await app.advance(10 * 60_000)
    await forgetMode()
    await tap(app.screen.getByLabel(/^Undo skip.* for today$/))
    expect(asksForPin(app)).toBe(true)
    await app.press('Cancel')
    await app.advance(SETTLE)
    expect(app.db.all('SELECT status FROM task_completions')).toHaveLength(1)
  })
})

describe('joining, and the picker', () => {
  it('"Add me" stores the new person as current and tapped, and no picker follows', async () => {
    const ck = new FakeCloudKit()
    const first = await makeDevice(ck, { name: 'first', user: 'owner', scope: 'private' })
    await seedSimHousehold(first)
    await setupHousehold(ck, first)
    const app = await renderApp({ seed: 'fresh', natives: (w) => void (w.nativeModules.OpenSlateHouseholdSync = fakeNativeModule(ck, 'owner')) })
    await app.press('Use the household in my iCloud')
    await app.press('Use the household in iCloud')
    await app.type('Your name', 'Dad')
    await app.press('Add me')
    await app.advance(SETTLE)
    const got = { current: kv(app, 'current_member_id'), tapped: tapped(app), sheets: app.screen.dialogs().length, picker: app.screen.has('Switch profile') }
    await (await import('../../components/sync/syncRuntime')).householdSyncRuntime()?.stop()
    expect(got).toEqual({ current: memberId(app, 'Dad'), tapped: memberId(app, 'Dad'), sheets: 0, picker: false })
  })

  it('a tap on the profile already in use does not drop a household change being read', async () => {
    const app = await launch({ chosen: 'Mom', pin: false })
    const repos = await app.repos()
    await app.navigate('/more')
    await app.press(/^Switch profile/)
    const mom = app.screen.getByLabel('Mom, Admin')
    const list = repos.members.list.bind(repos.members)
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    let held = 0
    const slow = vi.spyOn(repos.members, 'list').mockImplementation(async (...args: Parameters<typeof list>) => {
      const read = await list(...args)
      held++
      await gate
      return read
    })
    // Stands in for sync: the change is still being read while the tap goes through.
    await act(async () => {
      await repos.members.update(memberId(app, 'Bo'), { name: 'Bobby' })
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(held).toBeGreaterThan(0)
    await tap(mom)
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)))
    slow.mockRestore()
    await act(async () => {
      release()
      await vi.advanceTimersByTimeAsync(1)
    })
    await app.advance(SETTLE)
    await app.press(/^Switch profile/)
    expect(app.screen.queryByLabel('Bobby, Child')).not.toBeNull()
    await app.press('Done')
    await app.advance(SETTLE)
  })
})

describe('the "PIN was reset" notice', () => {
  const ACK = 'Acknowledge the PIN reset'
  const NOTICE = 'Security PIN reset on'
  const acknowledged = (app: App) => app.natives.keychain.get(SECURE_KEYS.pinResetAt)!.endsWith(';acknowledged')

  it('shows with nobody chosen, in More and in Household settings, and "It was me" takes the PIN', async () => {
    const app = await launch({ resetNotice: true })
    await app.navigate('/more')
    expect(app.screen.has(NOTICE)).toBe(true)
    await app.press(ACK)
    expect(asksForPin(app)).toBe(true)
    await app.press('Cancel')
    await app.advance(SETTLE)
    expect(acknowledged(app)).toBe(false)
    expect(app.screen.has(NOTICE)).toBe(true)

    await app.navigate('/settings/household')
    await enterPin(app, PIN)
    await app.advance(SETTLE)
    expect(app.screen.has(NOTICE)).toBe(true)
    expect(acknowledged(app)).toBe(false)
  })

  it.each<[string, Device]>([
    ['nobody chosen', {}],
    ['a chosen admin', { chosen: 'Mom' }],
    ['a personal device', { mode: 'personal' }],
  ])('%s: whoever knows the PIN can answer it, and the date stays on the Security screen and the PIN pad', async (_what, d) => {
    const app = await launch({ ...d, resetNotice: true })
    await app.navigate('/more')
    await app.press(ACK)
    await enterPin(app, PIN)
    await app.advance(SETTLE)
    expect(acknowledged(app)).toBe(true)
    expect(app.screen.has(NOTICE)).toBe(false)

    // Past the unlock window.
    await app.advance(10 * 60_000)
    await app.navigate('/settings/security')
    await enterPin(app, '1111')
    expect(app.screen.has('PIN last reset on')).toBe(true)
    await enterPin(app, PIN)
    await app.advance(SETTLE)
    expect(app.screen.has('PIN last reset on')).toBe(true)
  })

  it('a device without a PIN answers it with no prompt', async () => {
    const app = await launch({ pin: false, chosen: 'Mom', resetNotice: true })
    await app.navigate('/more')
    await app.press(ACK)
    expect(asksForPin(app)).toBe(false)
    await app.advance(SETTLE)
    expect(acknowledged(app)).toBe(true)
  })
})

describe('the name on the profile screen', () => {
  const LONG = 'a'.repeat(50)

  it.each([
    ['a long stored name with a trailing space', `${LONG} `],
    ['a short one', 'Mom '],
  ])('%s does not block a colour-only save, and is not rewritten', async (_what, momName) => {
    const app = await launch({ chosen: 'Mom', pin: false, momName })
    await app.navigate('/settings/profile')
    await app.press(`Color ${MEMBER_COLORS[5]}`)
    await app.press('Save profile changes')
    await app.answerAlert('OK')
    expect(row(app)).toMatchObject({ name: momName, color: MEMBER_COLORS[5] })
    // Nothing is left to save.
    expect(app.screen.getByLabel('Save profile changes').getAttribute('aria-disabled')).toBe('true')
    await app.advance(SETTLE)
  })

  it('spaces typed around the same name are not a change', async () => {
    const app = await launch({ chosen: 'Mom', pin: false })
    await app.navigate('/settings/profile')
    await app.type('Your name', 'Mom  ')
    await app.press('Save profile changes')
    expect(app.natives.alerts.filter((a) => a.open)).toEqual([])
    expect((app.screen.getByLabel('Your name') as HTMLInputElement).value).toBe('Mom')
    await app.advance(SETTLE)
  })

  it('a name that cannot be saved is said before the PIN is asked', async () => {
    const app = await launch()
    await app.navigate('/settings/profile')
    await app.type('Your name', LONG)
    await app.press('Save profile changes')
    expect(asksForPin(app)).toBe(false)
    expect(app.natives.alerts.filter((a) => a.open).map((a) => a.message)).toEqual(['The name can be at most 40 characters.'])
    await app.answerAlert('OK')
    await app.advance(SETTLE)
    expect(row(app)).toEqual(untouched)
  })

  it('the member sheet: a long stored name with a trailing space does not block a colour-only save', async () => {
    const app = await launch({ chosen: 'Mom', pin: false, momName: `${LONG} ` })
    await app.navigate('/settings/household')
    await app.press(/^Edit a+ ?, Admin/)
    await app.press('Color Red')
    await app.press('Save member')
    expect(app.screen.dialogs()).toEqual([])
    expect(row(app)).toMatchObject({ name: `${LONG} `, color: MEMBER_COLORS[3] })
    await app.advance(SETTLE)
  })
})

describe('the member sheet on a shared display', () => {
  it.each<[string, Device, boolean]>([
    ['a stored member nobody tapped', { stored: 'Mom' }, false],
    ['the tapped member', { chosen: 'Mom' }, true],
    ['no PIN, a stored member nobody tapped, as before', { stored: 'Mom', pin: false }, true],
    ['the first-member fallback on a personal device', { mode: 'personal' }, false],
  ])('%s: after the unlock window ran out, saving that member', async (_what, d, saves) => {
    const app = await launch(d)
    await app.navigate('/settings/household')
    if (d.pin !== false) await enterPin(app, PIN)
    await app.advance(SETTLE)
    await app.press(/^Edit Mom, Admin/)
    await app.press('Color Red')
    await app.advance(10 * 60_000)
    await app.press('Save member')
    expect(app.natives.alerts.filter((a) => a.open).map((a) => a.title)).toEqual(saves ? [] : ['Admin access needed'])
    if (!saves) await app.answerAlert('OK')
    expect(row(app).color).toBe(saves ? MEMBER_COLORS[3] : MEMBER_COLORS[0])
    await app.advance(SETTLE)
  })

  it('an iPad with no stored device mode is a shared display here too', async () => {
    const app = await launch({ stored: 'Mom' })
    await app.navigate('/settings/household')
    await enterPin(app, PIN)
    await app.advance(SETTLE)
    await app.press(/^Edit Mom, Admin/)
    await app.press('Color Red')
    await app.advance(10 * 60_000)
    await forgetMode()
    await app.press('Save member')
    expect(app.natives.alerts.filter((a) => a.open).map((a) => a.title)).toEqual(['Admin access needed'])
    await app.answerAlert('OK')
    expect(row(app).color).toBe(MEMBER_COLORS[0])
    await app.advance(SETTLE)
  })
})

describe('the approver of a reward', () => {
  const approvedBy = (app: App) => app.db.get<{ approved_by: string | null; status: string }>('SELECT approved_by, status FROM reward_redemptions')!

  it.each<[string, Device, 'Approve' | 'Reject', 'Mom' | null, boolean?]>([
    ['a shared display with nobody tapped records nobody', { stored: 'Mom' }, 'Approve', null],
    ['and nobody on a rejection', { stored: 'Mom' }, 'Reject', null],
    ['an iPad with no stored device mode records nobody', { stored: 'Mom' }, 'Approve', null, true],
    ['a shared display records the tapped member', { chosen: 'Mom' }, 'Approve', 'Mom'],
    ['a personal device records the current member, as before', { mode: 'personal' }, 'Approve', 'Mom'],
  ])('%s', async (_what, d, action, approver, unstoredMode) => {
    const app = await launch(d)
    const repos = await app.repos()
    const h = (await repos.households.get())!
    const bo = memberId(app, 'Bo')
    await repos.tasks.create({ id: 't-bo', household_id: h.id, title: 'Teeth', star_value: 1, recurrence: 'DAILY', memberIds: [bo] })
    await repos.tasks.complete('t-bo', bo)
    const reward = await repos.rewards.create({ household_id: h.id, title: 'Ice cream', star_cost: 1 })
    expect(await repos.rewards.redeem(reward.id, bo)).toMatchObject({ ok: true })
    await app.navigate('/tasks?segment=rewards')
    await app.press(`${action} Ice cream for Bo`)
    if (unstoredMode) await forgetMode()
    await enterPin(app, PIN)
    await app.advance(SETTLE)
    expect(approvedBy(app)).toEqual({ status: action === 'Approve' ? 'approved' : 'rejected', approved_by: approver ? memberId(app, approver) : null })
  })
})
