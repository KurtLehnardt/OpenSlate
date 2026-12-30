/**
 * J1, onboarding on a fresh install (docs: the test strategy, 3b). The wizard
 * is walked through the UI only: household, members, PIN, where the device
 * lives (shared family display or personal, issue #366), notifications.
 * Then the rows, the Keychain and the change log are checked, the app lands
 * on the home tab, and a cold start goes straight there.
 */
import { describe, expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { KV_KEYS } from '../../lib/db/kv-keys'
import { SECURE_KEYS } from '../../lib/db/kv'

/** No Modal is up (the profile picker, a PIN prompt, a join sheet) and no Alert is open. */
function expectNothingPresented(app: App) {
  expect(app.screen.dialogs()).toEqual([])
  expect(app.screen.queryByText('Switch profile')).toBeNull()
  expect(app.natives.alerts.filter((a) => a.open)).toEqual([])
}

describe('J1 onboarding (fresh install)', () => {
  it('creates the household through the wizard and lands on the home tab', async () => {
    const app = await renderApp({
      seed: 'fresh',
      // The person answers "Don't Allow" to the notification prompt.
      natives: (w) => void (w.notifications.answer = 'denied'),
    })
    // No database yet: the first-run gate sends a fresh install to the wizard.
    expect(app.route().pathname).toBe('/onboarding')
    expect(app.screen.has('Welcome to OpenSlate')).toBe(true)
    expect(app.screen.has('Step 1 of 5')).toBe(true)

    // Step 1: the household, in the device's zone (selected already).
    await app.type('Household name', 'Home')
    expect(app.screen.getByLabel('Selected timezone America/New York (Eastern Time)')).toBeTruthy()
    await app.press('Next')
    expect(app.screen.has('Who lives here?')).toBe(true)

    // Step 2: the first member is an admin by default, the next a child.
    await app.type('Member name', 'Mom')
    await app.press('Add member')
    await app.type('Member name', 'Bo')
    expect(app.screen.getByLabel('Child. Earns stars for chores and redeems rewards').getAttribute('aria-checked')).toBe('true')
    await app.press('Add member')
    expect(app.screen.has('Mom Admin')).toBe(true)
    expect(app.screen.has('Bo Child')).toBe(true)
    await app.press('Next')

    // Step 3: a PIN, typed twice. It goes to the Keychain at once.
    expect(app.screen.has('Security PIN (optional)')).toBe(true)
    await app.type('PIN', '1234')
    await app.type('Enter the PIN again', '1234')
    await app.press('Set PIN')

    // Step 4: where the device lives (issue #366). This is an iPad, so "On the wall (shared)" is preselected.
    expect(app.screen.has('Where will this device live?')).toBe(true)
    expect(app.screen.getByLabel(/^On the wall \(shared\)\./).getAttribute('aria-checked')).toBe('true')
    await app.press('Next')

    // Step 5: ask for notifications; the system prompt is answered with no.
    expect(app.screen.has('Reminders')).toBe(true)
    await app.press('Turn on notifications')
    expect(app.natives.notifications.requests).toBe(1)
    expect(app.screen.has('Notifications are off. You can turn them on in the Settings app.')).toBe(true)

    // Nothing is stored before Finish.
    expect(app.db.all('SELECT id FROM households')).toEqual([])
    await app.press('Finish setup')

    // Home: a shared display opens on Today, with the rail's Today item selected, and nothing
    // over it: the wizard chose the current profile, so the "Switch profile" picker stays down.
    // A new install has no older start screen, so no notice explains this one.
    expect(app.route()).toMatchObject({ pathname: '/today', segments: ['(tabs)', 'today'], stack: ['(tabs)'] })
    expectNothingPresented(app)
    expect(app.screen.getByLabel('Today tab').getAttribute('aria-selected')).toBe('true')
    expect(app.screen.queryByText('Welcome to OpenSlate')).toBeNull()
    expect(app.screen.queryByLabel('Keep Today')).toBeNull()
    // The calendar shows the new members (its member filter).
    await app.press('Calendar tab')
    expect(app.screen.getByText('Mom')).toBeTruthy()
    expect(app.screen.getByText('Bo')).toBeTruthy()

    // The rows the wizard wrote, in one household.
    const households = app.db.all<{ id: string; name: string; timezone: string }>('SELECT id, name, timezone FROM households')
    expect(households).toEqual([{ id: expect.any(String), name: 'Home', timezone: 'America/New_York' }])
    const members = app.db.all<{ id: string; name: string; role: string; household_id: string }>(
      'SELECT id, name, role, household_id FROM members ORDER BY sort_order'
    )
    expect(members.map((m) => [m.name, m.role])).toEqual([
      ['Mom', 'admin'],
      ['Bo', 'child'],
    ])
    expect(new Set(members.map((m) => m.household_id))).toEqual(new Set([households[0].id]))
    const kv = Object.fromEntries(app.db.all<{ key: string; value: string }>('SELECT key, value FROM kv').map((r) => [r.key, r.value]))
    expect(kv[KV_KEYS.onboardingComplete]).toBe('1')
    expect(kv[KV_KEYS.currentMemberId]).toBe(members[0].id)
    // The wizard's answer, on this device only (kv never reaches the change log below), with no notice owed.
    expect(kv[KV_KEYS.deviceMode]).toBe('shared')
    expect(kv[KV_KEYS.deviceModeNotice]).toBeUndefined()

    // The change log (what household sync would push) is exactly one insert for the household and
    // one per member, parent first: no duplicates, no stray updates.
    const log = app.db.all<{ table_name: string; row_id: string; op: string }>('SELECT table_name, row_id, op FROM change_log ORDER BY seq')
    expect(log).toEqual([
      { table_name: 'households', row_id: households[0].id, op: 'I' },
      { table_name: 'members', row_id: members[0].id, op: 'I' },
      { table_name: 'members', row_id: members[1].id, op: 'I' },
    ])

    // The PIN is in the Keychain as a PBKDF2 record, never as the digits.
    const pin = app.natives.keychain.get(SECURE_KEYS.pinHash)
    expect(pin).toMatch(/^pbkdf2-sha256\$\d+\$[0-9a-f]+\$[0-9a-f]+$/)
    expect([...app.natives.keychain.values()].some((v) => v.includes('1234'))).toBe(false)
    // Notifications stay off: nothing was scheduled.
    expect(app.natives.notifications.permission).toBe('denied')
    expect(app.natives.notifications.scheduled.size).toBe(0)

    // A cold start on the same database and Keychain: straight to Today, no profile picker.
    await app.relaunch()
    expect(app.route()).toMatchObject({ pathname: '/today', stack: ['(tabs)'] })
    expectNothingPresented(app)
    expect(app.screen.queryByText('Welcome to OpenSlate')).toBeNull()
    expect(app.screen.getByLabel('Today tab').getAttribute('aria-selected')).toBe('true')
    expect(app.natives.keychain.get(SECURE_KEYS.pinHash)).toBe(pin)
  })
})
