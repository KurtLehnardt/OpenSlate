/**
 * A shared display with nobody chosen (issue #498). The app then shows the first member as the current one; with a
 * parent PIN set that fallback must not be a way to act as them without the PIN. A device without a PIN and a
 * personal device behave as before.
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

const PIN = '2468'
/** The stored record of PIN, as lib/pin.ts reads it (few iterations: it is upgraded on the first good entry). */
const salt = new Uint8Array(16).fill(7)
const PIN_RECORD = `pbkdf2-sha256$1000$${bytesToHex(salt)}$${bytesToHex(pbkdf2(sha256, PIN, salt, { c: 1000, dkLen: 32 }))}`

interface Device {
  mode?: 'shared' | 'personal'
  pin?: boolean
  /** Who is chosen on the device; nobody by default. */
  chosen?: 'Mom' | 'Bo'
  /** An unanswered "PIN was reset" notice. */
  resetNotice?: boolean
}

/** Mom (admin) and Bo (child) with a chore each; the first member, Mom, is what "nobody" falls back to. */
const device =
  ({ mode = 'shared', pin = true, chosen, resetNotice }: Device = {}): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    const { repos, driver } = ctx
    const h = (await repos.households.get())!
    const members = await repos.members.list(h.id)
    await repos.tasks.create({ id: 't-mom', household_id: h.id, title: 'Water the plants', star_value: 1, recurrence: 'DAILY', memberIds: [members[0]!.id] })
    await driver.run(`INSERT OR REPLACE INTO kv (key, value) VALUES ('device.mode', ?)`, [mode])
    if (chosen) await driver.run(`UPDATE kv SET value = ? WHERE key = 'current_member_id'`, [members.find((m) => m.name === chosen)!.id])
    else await driver.run(`DELETE FROM kv WHERE key = 'current_member_id'`)
    // After the seed's fresh-install reset of the Keychain, or it would be cleared.
    if (pin) world().keychain.set(SECURE_KEYS.pinHash, PIN_RECORD)
    if (resetNotice) world().keychain.set(SECURE_KEYS.pinResetAt, '2026-11-30T12:00:00.000Z')
  }

/** Launch; with nobody chosen the app asks who is using it, and the person closes that. */
async function launch(d: Device = {}): Promise<App> {
  const app = await renderApp({ seed: device(d) })
  if (!d.chosen) await app.press('Done')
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

  const resetNotice: Device[] = [{}, { mode: 'personal' }, { chosen: 'Mom' }]
  it.each(resetNotice)('the PIN reset notice can be answered only by a chosen admin on a shared display (%o)', async (d) => {
    const app = await launch({ ...d, resetNotice: true })
    await app.navigate('/more')
    expect(app.screen.queryByLabel('Acknowledge the PIN reset') !== null).toBe(!!d.chosen || d.mode === 'personal')
    await app.advance(SETTLE)
  })
})
