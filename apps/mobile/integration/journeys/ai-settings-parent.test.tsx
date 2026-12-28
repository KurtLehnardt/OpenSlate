/**
 * Who may do what with AI (docs/specs/recipe-ideas.md, section 7), on the real screens. Every action of the page and
 * of the Labs switch is tried by somebody who may not do it, and nothing may change: not the settings, not the
 * Keychain, and no request may leave. A test that only enters the PIN when it is asked for does not notice when the
 * question is gone, so each of these says what must come up.
 */
import { describe, expect, it } from 'vitest'
import type { App } from '../harness/app'
import { consent, KEY, KEY_NAME, launch, openSettings, pinIfAsked, ROW, type Fake } from './ai-settings-kit'

const OTHER_KEY = 'sk-ant-dummy-not-a-real-key-9999'
const NO_PIN = 'Set a PIN first'
const NOT_A_PARENT = 'Only a parent can do this'
/** Longer than the unlock window of 5 minutes. */
const WINDOW_CLOSED = 6 * 60_000

/** Everything an action could change. */
const everything = ({ app, asked }: Fake) => ({
  settings: app.db.all("SELECT key, value FROM kv WHERE key LIKE 'ai.%' OR key = 'labs.ai' ORDER BY key"),
  key: app.natives.keychain.get(KEY_NAME) ?? null,
  requests: asked.length,
})
const openAlerts = (app: App) => app.natives.alerts.filter((a) => a.open).map((a) => a.title)

const typeKey = (app: App) => app.type('API key', OTHER_KEY)
const agree = async (app: App) => {
  await app.press('Read and agree')
  await app.press('Agree')
}

/** The actions of the page. `outdated`: with a consent to an earlier text, because "Read and agree" is only there then. */
const ACTIONS: Array<{ name: string; outdated?: boolean; before?: (app: App) => Promise<void>; act: (app: App) => Promise<void>; withoutPin: string }> = [
  { name: 'agree', outdated: true, act: agree, withoutPin: NO_PIN },
  { name: 'save a key', before: typeKey, act: (app) => app.press('Save key'), withoutPin: NO_PIN },
  { name: 'test the key', act: (app) => app.press('Test key and show models'), withoutPin: NOT_A_PARENT },
  { name: 'withdraw the consent', act: (app) => app.press('Withdraw consent'), withoutPin: NOT_A_PARENT },
  { name: 'remove the key', act: (app) => app.press('Remove key'), withoutPin: NOT_A_PARENT },
]

describe('a child, on a device whose PIN was removed after the setup', () => {
  it.each(ACTIONS)('cannot $name', async ({ outdated, before, act, withoutPin }) => {
    const fake = await launch({ pin: false, who: 'Bo', kv: consent(outdated ? { version: 0 } : {}), key: KEY })
    const { app } = fake
    await openSettings(app)
    await before?.(app)
    const was = everything(fake)
    await act(app)
    await app.advance(1000)
    expect(openAlerts(app)).toEqual([withoutPin])
    await app.answerAlert(withoutPin === NO_PIN ? 'Cancel' : 'OK')
    await app.advance(1000)
    expect(openAlerts(app)).toEqual([])
    expect(everything(fake)).toEqual(was)
  })

  it('cannot choose a model', async () => {
    const fake = await launch({ pin: false, kv: consent(), key: KEY })
    const { app } = fake
    await openSettings(app)
    // The list of models is there because a parent tested the key. Then the child takes the device.
    await app.press('Test key and show models')
    const { getDb } = await import('../../lib/db/client')
    const { KV_KEYS, kvSet } = await import('../../lib/db/kv')
    await kvSet(await getDb(), KV_KEYS.currentMemberId, app.db.get<{ id: string }>("SELECT id FROM members WHERE name = 'Bo'")!.id)
    await app.advance(1000)
    const was = everything(fake)
    expect(was.requests).toBe(1)
    await app.press('Claude Haiku 5.5')
    await app.advance(1000)
    expect(openAlerts(app)).toEqual([NO_PIN])
    await app.answerAlert('Cancel')
    // The profile counts at the moment of the tap, so the next test is refused too.
    await app.press('Test key and show models')
    await app.advance(1000)
    expect(openAlerts(app)).toEqual([NOT_A_PARENT])
    await app.answerAlert('OK')
    expect(everything(fake)).toEqual(was)
  })

  it.each([
    ['off', { ...consent() }, NOT_A_PARENT, 'OK'],
    ['on', { 'ai.consent': consent()['ai.consent'] }, NO_PIN, 'Cancel'],
  ])('cannot turn the Labs switch %s', async (_, settings, title, close) => {
    const fake = await launch({ pin: false, who: 'Bo', kv: settings, key: KEY })
    const { app } = fake
    await app.navigate('/settings/labs')
    const was = everything(fake)
    await app.press(ROW)
    await app.advance(1000)
    expect(openAlerts(app)).toEqual([title])
    await app.answerAlert(close)
    expect(everything(fake)).toEqual(was)
  })
})

describe('with a PIN, once the unlock window has closed', () => {
  /** The pad is up. Cancel closes it. */
  async function cancelPad(app: App) {
    await app.advance(1000)
    expect(app.screen.queryByLabel('Unlock')).not.toBeNull()
    await app.press('Cancel')
    await app.advance(1000)
    expect(app.screen.queryByLabel('Unlock')).toBeNull()
  }

  it('the page itself asks, shows nothing before, and Cancel leaves it', async () => {
    const fake = await launch({ kv: consent(), key: KEY })
    const { app } = fake
    const was = everything(fake)
    await app.navigate('/settings/ai')
    expect(document.body.textContent).not.toContain('ends in 0000')
    await cancelPad(app)
    expect(app.route().pathname).not.toBe('/settings/ai')
    expect(document.body.textContent).not.toContain('ends in 0000')
    expect(everything(fake)).toEqual(was)
  })

  it.each(ACTIONS)('Cancel at the PIN pad: nobody can $name', async ({ outdated, before, act }) => {
    const fake = await launch({ kv: consent(outdated ? { version: 0 } : {}), key: KEY })
    const { app } = fake
    await app.navigate('/settings/ai')
    expect(await pinIfAsked(app)).toBe(true)
    await app.advance(WINDOW_CLOSED)
    await before?.(app)
    const was = everything(fake)
    await act(app)
    await cancelPad(app)
    expect(openAlerts(app)).toEqual([])
    expect(everything(fake)).toEqual(was)
    // The pasted key does not wait in the field for the next person.
    expect((app.screen.getByLabel('API key') as HTMLInputElement).value).toBe('')
  })

  it('Cancel at the PIN pad: nobody can choose a model', async () => {
    const fake = await launch({ kv: consent(), key: KEY })
    const { app } = fake
    await openSettings(app)
    await app.press('Test key and show models')
    await app.advance(WINDOW_CLOSED)
    const was = everything(fake)
    await app.press('Claude Haiku 5.5')
    await cancelPad(app)
    expect(everything(fake)).toEqual(was)
  })

  it.each([
    ['off', { ...consent() }],
    ['on', { 'ai.consent': consent()['ai.consent'] }],
  ])('Cancel at the PIN pad: nobody can turn the Labs switch %s', async (_, settings) => {
    const fake = await launch({ kv: settings, key: KEY })
    const { app } = fake
    await app.navigate('/settings/labs')
    expect(await pinIfAsked(app)).toBe(true)
    await app.advance(WINDOW_CLOSED)
    const was = everything(fake)
    await app.press(ROW)
    await cancelPad(app)
    expect(everything(fake)).toEqual(was)
  })
})

describe('a shared display whose PIN was removed after the setup', () => {
  it.each(['Mom', 'Bo'] as const)('sends nothing with the profile of %s, and says that a PIN is needed', async (who) => {
    const fake = await launch({ pin: false, mode: 'shared', who, kv: consent(), key: KEY })
    const { app } = fake
    await openSettings(app)
    const was = everything(fake)
    await app.press('Test key and show models')
    await app.advance(1000)
    expect(openAlerts(app)).toEqual([NO_PIN])
    await app.answerAlert('Open Security PIN')
    expect(app.route().pathname).toBe('/settings/security')
    expect(everything(fake)).toEqual(was)
  })

  it.each(ACTIONS.filter((a) => a.withoutPin === NO_PIN))('cannot $name, whatever profile is chosen', async ({ outdated, before, act }) => {
    const fake = await launch({ pin: false, mode: 'shared', kv: consent(outdated ? { version: 0 } : {}), key: KEY })
    const { app } = fake
    await openSettings(app)
    await before?.(app)
    const was = everything(fake)
    await act(app)
    await app.advance(1000)
    expect(openAlerts(app)).toEqual([NO_PIN])
    await app.answerAlert('Cancel')
    expect(everything(fake)).toEqual(was)
  })
})
