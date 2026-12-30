/**
 * Issue #562 on the real screens: the switch for a locked device with its PIN, and the event form that "Change it" to Siri
 * and Change on the card open (docs/specs/smart-home.md 5.6).
 */
import { pbkdf2 } from '@noble/hashes/pbkdf2'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { fakeQueue } from '../../lib/commands/testing/native-queue'
import type { Command, CommandResult } from '../../lib/commands/types'
import { SECURE_KEYS } from '../../lib/db/kv'
import type { CommandsModule } from '../../modules/openslate-commands'
import { withDeviceCalendar } from '../dataflow/fixture'
import { renderApp, type App } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'
import { world } from '../harness/world'

const LOCKED = 'Please unlock your device for that.'
const SWITCH = 'Say calendar and meals out loud'
const PIN = '2468'
const salt = new Uint8Array(16).fill(7)
const PIN_RECORD = `pbkdf2-sha256$1000$${bytesToHex(salt)}$${bytesToHex(pbkdf2(sha256, PIN, salt, { c: 1000, dkLen: 32 }))}`
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

let n = 100
/** A question to a device that is locked, on the database of the running app. */
async function askLocked(app: App, kind: 'agenda.read' | 'dinner.read', locked: boolean | null = true): Promise<string> {
  const { runCommand } = await import('../../lib/commands/run')
  const { getDb } = await import('../../lib/db/client')
  const command: Command = { kind }
  const envelope = { version: 1, id: id(++n), command, createdAt: new Date().toISOString(), timeZone: 'America/New_York', source: 'siri', locked, voiceOnly: true }
  let result!: CommandResult
  await act(async () => void (result = await runCommand(envelope, { db: getDb, claim: () => true, isPad: true })))
  await app.waitForIdle()
  return result.outcome.sentence
}
const checked = (app: App) => app.screen.getByLabel(SWITCH).getAttribute('aria-checked')
const stored = (app: App) => app.db.get<{ value: string }>("SELECT value FROM kv WHERE key = 'commands.outLoud'")?.value
async function enterPin(app: App, pin: string) {
  for (const digit of pin) await app.press(digit)
  await app.press('Unlock')
  await app.advance(5_000)
}
const withPin: SeedFn = async (ctx) => {
  await seedHousehold(ctx)
  world().keychain.set(SECURE_KEYS.pinHash, PIN_RECORD)
}

describe('Say calendar and meals out loud', () => {
  it('is off, and turned on without a PIN when none is set: only then a locked device answers', async () => {
    const app = await renderApp({ seed: 'household' })
    expect(await askLocked(app, 'agenda.read')).toBe(LOCKED)
    await app.navigate('/settings/siri')
    expect(checked(app)).toBe('false')
    await app.press(SWITCH)
    expect([checked(app), stored(app)]).toEqual(['true', 'locked'])
    for (const locked of [true, null]) {
      expect(await askLocked(app, 'agenda.read', locked)).not.toBe(LOCKED)
      expect(await askLocked(app, 'dinner.read', locked)).not.toBe(LOCKED)
    }
    await app.press(SWITCH)
    expect(checked(app)).toBe('false')
    expect([await askLocked(app, 'agenda.read'), await askLocked(app, 'dinner.read')]).toEqual([LOCKED, LOCKED])
  })

  it('asks for the PIN: cancelled or wrong, nothing changes', async () => {
    const app = await renderApp({ seed: withPin })
    await app.navigate('/settings/siri')
    await app.press(SWITCH)
    expect(app.screen.has('Unlock')).toBe(true)
    await app.press('Cancel')
    await app.advance(5_000)
    expect([checked(app), stored(app)]).toEqual(['false', undefined])
    await app.press(SWITCH)
    await enterPin(app, '1111')
    expect(stored(app)).toBeUndefined()
    await enterPin(app, PIN)
    expect([checked(app), stored(app)]).toEqual(['true', 'locked'])
  })
})

describe('Change it', () => {
  const EVENT = { title: 'Dentist', start: '2026-12-03T15:07:00', end: '2026-12-03T16:07:00', allDay: false }
  const SAID = JSON.stringify({ version: 1, id: id(1), command: { kind: 'event.add', title: 'Dentist', start: '2026-12-03T15:07' }, createdAt: '2026-12-01T14:00:00Z', timeZone: 'America/New_York', source: 'siri', locked: true, voiceOnly: null })
  /** New events go into a calendar of iOS. */
  const IOS: Parameters<typeof renderApp>[0] = {
    seed: async (ctx) => {
      await seedHousehold(ctx)
      const { patchDeviceSettings } = await import('../../lib/external-calendar/device/settings')
      await patchDeviceSettings(ctx.driver, { selected: ['ek-work'], target: 'ek-work' })
    },
    natives: withDeviceCalendar,
  }
  let stop = (): void => undefined
  // Before the harness looks for listeners that were left.
  afterEach(() => stop())
  async function start(options: Parameters<typeof renderApp>[0] = { seed: 'household' }) {
    const queue = fakeQueue()
    queue.put(id(1), SAID, 'ask')
    const app = await renderApp(options)
    const { startCommandRuntime } = await import('../../components/commands/commandRuntime')
    stop = startCommandRuntime(queue as unknown as CommandsModule)
    await app.waitForIdle()
    return { app, queue }
  }
  /** What the native side sends after "Change it". */
  async function fromSiri(app: App) {
    const { eventToChange } = await import('../../components/commands/eventToChange')
    act(() => eventToChange.set({ id: id(1), event: EVENT }))
    await app.waitForIdle()
  }
  const title = (app: App) => (app.screen.getByLabel('Event title') as HTMLInputElement).value
  const events = (app: App) => app.db.all<{ title: string; start_time: string; end_time: string }>("SELECT title, start_time, end_time FROM events WHERE title LIKE 'Dentist%'")

  it('on the card opens the form with exactly that event; closed, the card stays, and saved, it is gone', async () => {
    const { app, queue } = await start()
    await app.press('Change')
    expect(title(app)).toBe('Dentist')
    await app.press('Cancel')
    expect([events(app), queue.files.length]).toEqual([[], 1])
    await app.press('Change')
    await app.type('Event title', 'Dentist for Bo')
    await app.press('Save event')
    expect(events(app)).toEqual([{ title: 'Dentist for Bo', start_time: '2026-12-03T15:07:00', end_time: '2026-12-03T16:07:00' }])
    expect(app.screen.has('Discard')).toBe(false)
    expect(queue.files).toEqual([])
    expect(app.natives.announcements).toContain('Added.')
  })

  const turn = () => new Promise<void>((done) => setImmediate(done))
  const turns = async (count: number) => {
    for (let i = 0; i < count; i++) await turn()
  }
  /** Save, and Save again some turns after the event was written, while the form is still there. */
  async function saveTwice(app: App, written: () => number, delay: number) {
    app.allowConsoleError(/act\(/)
    const { getDb } = await import('../../lib/db/client')
    const db = (await getDb()) as { tx: (fn: never) => Promise<unknown> }
    const real = db.tx.bind(db)
    // As on a device, a transaction takes a moment, so the screen is drawn in between.
    db.tx = async (fn) => {
      await turns(40)
      return real(fn)
    }
    app.screen.getByLabel('Save event').click()
    for (let i = 0; written() === 0 && i < 5000; i++) await turn()
    await turns(delay)
    app.screen.getByLabel('Save event').click()
    await turns(300)
    await app.waitForIdle()
  }

  it.each([5, 30])('two taps on Save add one event (%i turns apart)', async (delay) => {
    const { app, queue } = await start()
    await fromSiri(app)
    await saveTwice(app, () => events(app).length, delay)
    expect([events(app).length, queue.files, app.screen.queryByLabel('Event title')]).toEqual([1, [], null])
  })

  it.each([5, 30])('also in a calendar of iOS (%i turns apart)', async (delay) => {
    const { app } = await start(IOS)
    await fromSiri(app)
    const made = () => app.natives.calendar.events.filter((e) => e.id.startsWith('ek-new')).length
    await saveTwice(app, made, delay)
    expect([made(), app.screen.queryByLabel('Event title')]).toEqual([1, null])
  })

  it('two taps on Change open one form', async () => {
    const { app } = await start()
    const button = app.screen.getByLabel('Change')
    await act(async () => {
      button.click()
      await turn()
      button.click()
    })
    await app.waitForIdle()
    await app.press('Save event')
    expect([app.screen.queryByLabel('Event title'), events(app).length]).toEqual([null, 1])
  })

  it('a command that was done meanwhile is not saved by the form', async () => {
    const { app } = await start()
    await fromSiri(app)
    const { heldCommands } = await import('../../components/commands/commandRuntime')
    await act(async () => void (await heldCommands.formSaved(id(1))))
    await app.press('Save event')
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Could not save event', message: 'That was already done.' })
    await app.answerAlert('OK')
    expect([events(app), title(app)]).toEqual([[], 'Dentist'])
  })

  it('to Siri opens it over any screen, and waits until a sheet that is open is closed', async () => {
    const { app } = await start()
    await app.navigate('/settings/siri')
    await fromSiri(app)
    expect(title(app)).toBe('Dentist')
    await app.press('Cancel')

    await app.navigate('/lists')
    await app.press('Create new list')
    const field = app.screen.fields()[0]!.getAttribute('aria-label')!
    await app.type(field, 'Camping')
    await fromSiri(app)
    expect(app.screen.queryByLabel('Event title')).toBeNull()
    expect((app.screen.getByLabel(field) as HTMLInputElement).value).toBe('Camping')
    await app.press(/^Cancel/)
    // The calendar behind finishes what it does when it is left idle (the month prefetch and its stall watch).
    await app.advance(30_000)
    expect(title(app)).toBe('Dentist')
  })

  it('wakes the iPad on the wall from sleep mode, and then opens', async () => {
    const { app } = await start({ seed: 'household', now: '2026-12-01T21:55:00' })
    await app.navigate('/settings/sleep')
    await app.press('Enable sleep mode')
    await app.advance(60 * 60_000)
    expect(app.screen.queryByLabel(/^Sleep mode\. The screen is dark until/)).not.toBeNull()
    await fromSiri(app)
    await app.advance(5_000)
    expect(app.screen.queryByLabel(/^Sleep mode\. The screen is dark until/)).toBeNull()
    expect(title(app)).toBe('Dentist')
  })

  it('saves into the calendar of iOS that the form writes to, once', async () => {
    const { app, queue } = await start(IOS)
    await fromSiri(app)
    await app.press('Save event')
    expect(app.natives.calendar.events.filter((e) => e.id.startsWith('ek-new'))).toMatchObject([{ title: 'Dentist', calendarId: 'ek-work', startDate: '2026-12-03T20:07:00.000Z' }])
    expect([events(app), queue.files]).toEqual([[], []])
  })
})
