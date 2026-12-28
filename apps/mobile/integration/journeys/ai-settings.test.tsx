/**
 * AI with the family's own key, on the real screens (docs/specs/recipe-ideas.md 13, journeys 12 to 14, as far as the
 * settings go). The provider is a fake route: nothing here reaches the network, and the key is not one.
 */
import { pbkdf2 } from '@noble/hashes/pbkdf2'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { AI_SECURE_KEYS, SECURE_KEYS } from '../../lib/db/kv'
import { renderApp, type App } from '../harness/app'
import { seedHousehold } from '../harness/seed'
import { world } from '../harness/world'

/** Not a key. It only has the form of one. */
const KEY = 'sk-ant-dummy-not-a-real-key-0000'
const PIN = '2468'
const salt = new Uint8Array(16).fill(7)
const PIN_RECORD = `pbkdf2-sha256$1000$${bytesToHex(salt)}$${bytesToHex(pbkdf2(sha256, PIN, salt, { c: 1000, dkLen: 32 }))}`
const ROW = 'AI with your own key'
const KEY_NAME = AI_SECURE_KEYS[0]

interface Asked {
  url: string
  method: string
  headers: Record<string, string>
  body?: unknown
}
interface Fake {
  app: App
  asked: Asked[]
  /** Set `hold.on` and the provider does not answer until the test calls `hold.answer`. */
  hold: { on: boolean; answer?: (r: Response) => void }
}

const model = (id: string, name: string) => ({ type: 'model', id, display_name: name, capabilities: { structured_outputs: { supported: true }, image_input: { supported: true } } })
const MODELS = () => new Response(JSON.stringify({ data: [model('claude-opus-5-6', 'Claude Opus 5.6'), model('claude-haiku-5-5', 'Claude Haiku 5.5')], has_more: false }), { status: 200 })

async function launch({ pin = true, mode = 'personal' as 'personal' | 'shared', kv = {} as Record<string, string>, key = null as string | null } = {}): Promise<Fake> {
  const app = await renderApp({
    device: mode === 'shared' ? 'ipad' : 'iphone',
    seed: async (ctx) => {
      await seedHousehold(ctx)
      for (const [k, v] of Object.entries({ 'device.mode': mode, ...kv })) await ctx.driver.run('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', [k, v])
      // After the reset of a fresh install, which clears the Keychain.
      if (pin) world().keychain.set(SECURE_KEYS.pinHash, PIN_RECORD)
      if (key) world().keychain.set(KEY_NAME, key)
    },
  })
  // The calendar behind the settings finishes its own work, which has nothing to do with these journeys.
  await app.advance(30_000)
  const fake: Fake = { app, asked: [], hold: { on: false } }
  app.natives.fetchRoutes.push(({ url, method, headers, body }) => {
    if (!url.startsWith('https://api.anthropic.com/')) return undefined
    fake.asked.push({ url, method, headers, body })
    return fake.hold.on ? new Promise<Response>((resolve) => (fake.hold.answer = resolve)) : MODELS()
  })
  return fake
}

const consent = (over: object = {}) => ({ 'labs.ai': '1', 'ai.consent': JSON.stringify({ provider: 'anthropic', version: 1, at: '2026-12-01T10:00:00.000Z', ...over }) })
const kv = (app: App, key: string) => app.db.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', key)?.value ?? null

/** Enters the PIN when the pad is up, and says whether it was. */
async function pinIfAsked(app: App): Promise<boolean> {
  await app.advance(1000)
  if (!app.screen.queryByLabel('Unlock')) return false
  for (const digit of PIN) await app.press(digit)
  await app.press('Unlock')
  await app.advance(1000)
  return true
}
const openSettings = async (app: App) => {
  await app.navigate('/settings/ai')
  await pinIfAsked(app)
}

describe('journey 12: the first use', () => {
  it('from the Labs switch over the consent and the key to the test; nothing is sent before the test', async () => {
    const { app, asked } = await launch()
    await app.navigate('/settings/menu/tasks-meals')
    expect(document.body.textContent).not.toContain(ROW)
    await app.navigate('/settings/labs')
    await pinIfAsked(app)
    await app.press(ROW)
    await pinIfAsked(app)
    expect(kv(app, 'labs.ai')).toBe('1')

    await openSettings(app)
    expect(app.screen.has('Nothing is sent until you have read what is sent and agreed.')).toBe(true)
    expect(app.screen.getByLabel('Test key and show models').getAttribute('aria-disabled')).toBe('true')

    // Not now changes nothing.
    await app.press('Read and agree')
    expect(app.screen.has('Send recipe data to Anthropic?')).toBe(true)
    await app.press('See exactly what is sent')
    expect(app.screen.has(/"ingredientsOnHand":4/)).toBe(true)
    await app.press('Not now')
    await app.advance(1000)
    expect(kv(app, 'ai.consent')).toBeNull()

    await app.press('Read and agree')
    await app.press('Agree')
    await pinIfAsked(app)
    expect(JSON.parse(kv(app, 'ai.consent')!)).toMatchObject({ provider: 'anthropic', version: 1 })

    await app.type('API key', 'hello')
    await app.press('Save key')
    await pinIfAsked(app)
    expect(app.screen.has(/does not look like an API key/)).toBe(true)
    expect((app.screen.getByLabel('API key') as HTMLInputElement).value).toBe('')
    expect(app.natives.keychain.has(KEY_NAME)).toBe(false)

    await app.type('API key', `  ${KEY}\n`)
    await app.press('Save key')
    await pinIfAsked(app)
    expect((app.screen.getByLabel('API key') as HTMLInputElement).value).toBe('')
    expect(app.screen.has('A key that ends in 0000 is saved on this device.')).toBe(true)
    expect(app.natives.keychain.get(KEY_NAME)).toBe(KEY)
    expect(asked).toEqual([])

    await app.press('Test key and show models')
    await pinIfAsked(app)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ method: 'GET', body: undefined })
    expect(app.screen.has(/it can use Claude Opus 5.6/)).toBe(true)

    await app.press('Claude Haiku 5.5')
    await pinIfAsked(app)
    expect(JSON.parse(kv(app, 'ai.model')!)).toMatchObject({ provider: 'anthropic', id: 'claude-haiku-5-5' })
    // The test is free, so it is not in the count.
    expect(app.screen.has('No request this month.')).toBe(true)
  })

  it('asks again when the text has changed since', async () => {
    const { app } = await launch({ kv: consent({ version: 0 }), key: KEY })
    await openSettings(app)
    expect(app.screen.has(/What is sent has changed since you agreed/)).toBe(true)
    expect(app.screen.getByLabel('Test key and show models').getAttribute('aria-disabled')).toBe('true')
  })

  it('needs a PIN on the device first', async () => {
    const { app } = await launch({ pin: false })
    await app.navigate('/settings/labs')
    await app.press(ROW)
    await app.answerAlert('Open Security PIN')
    expect(kv(app, 'labs.ai')).toBeNull()
    expect(app.route().pathname).toBe('/settings/security')
  })
})

describe('the pasted key', () => {
  it('is in the Keychain and nowhere else', async () => {
    const spies = (['log', 'info', 'warn', 'debug'] as const).map((m) => vi.spyOn(console, m))
    const { app } = await launch({ kv: consent() })
    await openSettings(app)
    await app.type('API key', KEY)
    await app.press('Save key')
    await pinIfAsked(app)
    await app.press('Test key and show models')
    await pinIfAsked(app)
    expect(app.natives.keychain.get(KEY_NAME)).toBe(KEY)

    const secret = KEY.slice(7, 24)
    const clients = app.natives.queryClients
    expect(clients.length).toBeGreaterThan(0)
    for (const c of clients) {
      const cached = [c.getQueryCache().getAll().map((q) => [q.queryKey, q.state]), c.getMutationCache().getAll().map((m) => [m.options.mutationKey, m.state])]
      expect(JSON.stringify(cached)).not.toContain(secret)
    }
    for (const { name } of app.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")) {
      expect(JSON.stringify(app.db.all(`SELECT * FROM "${name}"`)), name).not.toContain(secret)
    }
    expect(JSON.stringify(app.route())).not.toContain(secret)
    expect(document.body.innerHTML).not.toContain(secret)
    expect(JSON.stringify(app.natives.alerts.map((a) => [a.title, a.message]))).not.toContain(secret)
    const { exportJson } = await import('../../lib/db/backup')
    const { getDb } = await import('../../lib/db/client')
    const backup = JSON.stringify(await exportJson(await getDb()))
    expect(backup).not.toContain(secret)
    expect(backup).not.toMatch(/ai\.consent|labs\.ai/)
    for (const s of spies) {
      expect(JSON.stringify(s.mock.calls)).not.toContain(secret)
      s.mockRestore()
    }
  })

  it('leaves the field when the app goes to the background and when the screen is left', async () => {
    const { app } = await launch({ kv: consent() })
    await openSettings(app)
    const field = () => (app.screen.getByLabel('API key') as HTMLInputElement).value
    await app.type('API key', KEY)
    await act(async () => {
      app.natives.appState.current = 'background'
      for (const listener of [...app.natives.appState.listeners]) listener('background')
    })
    await act(async () => {
      app.natives.appState.current = 'active'
      for (const listener of [...app.natives.appState.listeners]) listener('active')
    })
    await pinIfAsked(app)
    if (!app.screen.queryByLabel('API key')) await openSettings(app)
    expect(field()).toBe('')
    expect(app.natives.keychain.has(KEY_NAME)).toBe(false)
  })
})

describe('journey 13: a shared display', () => {
  it('asks for the PIN for every request, also right after the PIN was entered', async () => {
    const { app, asked } = await launch({ mode: 'shared', kv: consent(), key: KEY })
    await openSettings(app)
    for (let n = 1; n <= 2; n++) {
      await app.press('Test key and show models')
      expect(asked).toHaveLength(n - 1)
      expect(await pinIfAsked(app)).toBe(true)
      expect(asked).toHaveLength(n)
    }
    await app.press('Test key and show models')
    await app.advance(1000)
    await app.press('Cancel')
    await app.advance(1000)
    expect(asked).toHaveLength(2)
  })
})

describe('journey 12: taking it back', () => {
  /** Starts a test that the provider does not answer. */
  async function running(over: Parameters<typeof launch>[0] = {}) {
    const fake = await launch({ kv: consent(), key: KEY, ...over })
    await openSettings(fake.app)
    fake.hold.on = true
    await fake.app.press('Test key and show models')
    await pinIfAsked(fake.app)
    expect(fake.asked).toHaveLength(1)
    expect(fake.app.screen.has('Asking Anthropic...')).toBe(true)
    return fake
  }

  it('withdrawing the consent stops the running request and closes the guard', async () => {
    const { app, asked } = await running()
    await app.press('Withdraw consent')
    await pinIfAsked(app)
    await app.answerAlert('Withdraw, keep the key')
    expect(app.screen.has('Asking Anthropic...')).toBe(false)
    expect(app.screen.has('Your consent is withdrawn. Nothing is sent any more.')).toBe(true)
    expect(kv(app, 'ai.consent')).toBeNull()
    expect(app.natives.keychain.get(KEY_NAME)).toBe(KEY)
    const { aiGuard } = await import('../../components/ai/aiRuntime')
    expect(await aiGuard.closedReason('anthropic')).toBe('no_consent')
    expect(asked).toHaveLength(1)
  })

  it('removing the key stops the running request', async () => {
    const { app } = await running()
    await app.press('Remove key')
    await pinIfAsked(app)
    await app.answerAlert('Remove key')
    expect(app.screen.has('Asking Anthropic...')).toBe(false)
    expect(app.natives.keychain.has(KEY_NAME)).toBe(false)
    expect(app.screen.has('No key is saved on this device.')).toBe(true)
  })

  it('Cancel stops the request and says so', async () => {
    const { app } = await running()
    await app.press('Cancel')
    expect(app.screen.has('Asking Anthropic...')).toBe(false)
    expect(app.screen.has('The test was stopped.')).toBe(true)
  })

  it('switching Labs off offers to remove the key; a kept key can be removed later, and then the row is gone', async () => {
    const { app } = await launch({ kv: consent(), key: KEY })
    await app.navigate('/settings/labs')
    await pinIfAsked(app)
    await app.press(ROW)
    await pinIfAsked(app)
    expect(kv(app, 'labs.ai')).toBeNull()
    await app.answerAlert('Keep the key')

    await app.navigate('/settings/menu/tasks-meals')
    expect(document.body.textContent).toContain(ROW)
    await openSettings(app)
    expect(app.screen.has(/AI with your own key is turned off in Labs/)).toBe(true)
    expect(app.screen.queryByLabel('Save key')).toBeNull()
    expect(app.screen.queryByLabel('Test key and show models')).toBeNull()
    await app.press('Remove key')
    await pinIfAsked(app)
    await app.answerAlert('Remove key')
    await app.advance(1000)
    expect(app.natives.keychain.has(KEY_NAME)).toBe(false)
    expect(app.route().pathname).not.toBe('/settings/ai')
  })
})

describe('the switch and the consent in the database are what the guard asks', () => {
  it('opens and closes the real guard, and stops what is running', async () => {
    const { app, asked, hold } = await launch({ key: KEY })
    const { aiGuard } = await import('../../components/ai/aiRuntime')
    const { getDb } = await import('../../lib/db/client')
    const { giveAiConsent, setAiLabs, withdrawAiConsent, readAiUsage } = await import('../../lib/ai/settings')
    const { PLAN } = await import('../../lib/ai/testing/fakes')
    const d = await getDb()
    const why = () => aiGuard.closedReason('anthropic')
    const plan = () => aiGuard.writer('anthropic', 'claude-opus-5-6').generateJson('plan', PLAN, new AbortController().signal)

    expect(await why()).toBe('labs_off')
    expect(await plan()).toMatchObject({ code: 'not_allowed' })
    await setAiLabs(d, true)
    expect(await why()).toBe('no_consent')
    expect(await plan()).toMatchObject({ code: 'not_allowed' })
    await giveAiConsent(d, 'anthropic', new Date())
    expect(await why()).toBeNull()
    expect(asked).toEqual([])

    hold.on = true
    const closings: Array<() => Promise<void>> = [() => withdrawAiConsent(d), () => setAiLabs(d, false)]
    for (const [i, close] of closings.entries()) {
      let result: unknown
      await act(async () => void plan().then((r) => (result = r)))
      await app.waitForIdle()
      expect(asked).toHaveLength(i + 1)
      expect(result).toBeUndefined()
      await act(async () => close())
      await app.waitForIdle()
      expect(result).toMatchObject({ ok: false, code: 'cancelled' })
      expect(await plan()).toMatchObject({ code: 'not_allowed' })
      await act(async () => {
        await setAiLabs(d, true)
        await giveAiConsent(d, 'anthropic', new Date())
      })
      expect(await why()).toBeNull()
    }
    expect(await readAiUsage(d, new Date())).toMatchObject({ requests: 2 })
    await app.waitForIdle()
  })

  it('journey 14: a restore and Erase all data close it too, and remove the key', async () => {
    const { app } = await launch({ kv: consent(), key: KEY })
    const { aiGuard } = await import('../../components/ai/aiRuntime')
    const { getDb } = await import('../../lib/db/client')
    const { exportJson, importBackup, eraseAll } = await import('../../lib/db/backup')
    const d = await getDb()
    expect(await aiGuard.closedReason('anthropic')).toBeNull()
    const backup = await exportJson(d)
    await act(async () => void (await importBackup(d, backup)))
    await app.waitForIdle()
    expect(await aiGuard.closedReason('anthropic')).toBe('no_consent')
    expect(app.natives.keychain.has(KEY_NAME)).toBe(false)
    await act(async () => void (await eraseAll(d)))
    await app.waitForIdle()
    expect(await aiGuard.closedReason('anthropic')).toBe('labs_off')
  })
})
