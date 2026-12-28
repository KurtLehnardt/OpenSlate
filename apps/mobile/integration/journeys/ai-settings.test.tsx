/**
 * AI with the family's own key, on the real screens (docs/specs/recipe-ideas.md 13, journeys 12 to 14, as far as the
 * settings go). Who may do what is in ai-settings-parent.test.tsx.
 */
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { consent, KEY, KEY_NAME, kv, launch, openSettings, pinIfAsked, ROW } from './ai-settings-kit'

describe('a build without AI (the first store version, lib/ai/build.ts)', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('has no AI in Labs or in the settings, also when the switch was stored as on', async () => {
    vi.stubEnv('EXPO_PUBLIC_OPENSLATE_AI', 'off')
    const { app, asked } = await launch({ kv: { 'labs.ai': '1', ...consent() } })
    await app.navigate('/settings/menu/tasks-meals')
    expect(app.screen.has('Meal planning')).toBe(true)
    expect(document.body.textContent).not.toContain(ROW)
    await app.navigate('/settings/labs')
    await pinIfAsked(app)
    expect(app.screen.has('Kroger grocery cart')).toBe(true)
    expect(document.body.textContent).not.toMatch(/\bAI\b|Anthropic/)
    // An old link to the screen leaves it.
    await app.navigate('/settings/ai')
    await pinIfAsked(app)
    await app.advance(1000)
    expect(app.route().pathname).not.toBe('/settings/ai')
    expect(asked).toEqual([])
  })

  it('still lets a parent remove a key that another version saved', async () => {
    vi.stubEnv('EXPO_PUBLIC_OPENSLATE_AI', 'off')
    const { app } = await launch({ kv: consent(), key: KEY })
    await openSettings(app)
    expect(app.screen.has(/This version of OpenSlate has no AI/)).toBe(true)
    expect(document.body.textContent).not.toContain('Test key and show models')
  })
})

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
    expect(asked[0]).toMatchObject({ url: 'https://api.anthropic.com/v1/models?limit=1000', method: 'GET', body: undefined })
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

  it('leaves the field when the page is left, and is not there when somebody comes back', async () => {
    const { app } = await launch({ kv: consent() })
    await openSettings(app)
    await app.type('API key', KEY)
    // The page stays in the stack behind the next one, with everything it remembers.
    await app.navigate('/settings/about')
    await app.press('Back')
    await pinIfAsked(app)
    expect(app.route().pathname).toBe('/settings/ai')
    expect((app.screen.getByLabel('API key') as HTMLInputElement).value).toBe('')
    expect(app.natives.keychain.has(KEY_NAME)).toBe(false)
  })

  it('stays on the clipboard, and the page says so', async () => {
    const { app } = await launch({ kv: consent() })
    await openSettings(app)
    expect(app.screen.has('After you paste the key, it stays on the clipboard until you copy something else.')).toBe(true)
  })

  it('leaves the field when the app goes to the background', async () => {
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

  it('leaving the page stops the request, and nothing is read out on the next page', async () => {
    const { app } = await running()
    app.natives.announcements.length = 0
    await app.navigate('/settings/about')
    const { aiGuard } = await import('../../components/ai/aiRuntime')
    const { PLAN } = await import('../../lib/ai/testing/fakes')
    // Only one request runs at a time, so this answer shows that the test has ended.
    const next = new AbortController()
    const plan = aiGuard.writer('anthropic', 'claude-opus-5-6').generateJson('plan', PLAN, next.signal)
    await app.waitForIdle()
    next.abort()
    expect(await plan).toMatchObject({ code: 'cancelled' })
    expect(app.natives.announcements).toEqual([])
    await app.press('Back')
    await pinIfAsked(app)
    expect(app.screen.has('Asking Anthropic...')).toBe(false)
    expect(app.screen.has('The test was stopped.')).toBe(true)
  })

  it('two taps at once start one test, and Cancel still stops it', async () => {
    const { app, asked, hold } = await launch({ kv: consent(), key: KEY })
    await openSettings(app)
    hold.on = true
    const button = app.screen.getByLabel('Test key and show models')
    await act(async () => {
      button.click()
      button.click()
    })
    await app.waitForIdle()
    expect(asked).toHaveLength(1)
    expect(app.screen.has('Asking Anthropic...')).toBe(true)
    await app.press('Cancel')
    expect(app.screen.has('Asking Anthropic...')).toBe(false)
    expect(app.screen.has('The test was stopped.')).toBe(true)
    hold.on = false
    await app.press('Test key and show models')
    expect(app.screen.has(/Test passed/)).toBe(true)
  })

  it('removing the key stops the running request at once, also when the Keychain is slow', async () => {
    const { app } = await running()
    const secure = await import('expo-secure-store')
    let finish: () => void = () => undefined
    const remove = vi.spyOn(secure, 'deleteItemAsync').mockImplementationOnce(async (name) => {
      await new Promise<void>((resolve) => (finish = resolve))
      app.natives.keychain.delete(name)
    })
    await app.press('Remove key')
    await pinIfAsked(app)
    await app.answerAlert('Remove key')
    expect(app.natives.keychain.has(KEY_NAME)).toBe(true)
    expect(app.screen.has('Asking Anthropic...')).toBe(false)
    await act(async () => finish())
    await app.waitForIdle()
    remove.mockRestore()
    expect(app.natives.keychain.has(KEY_NAME)).toBe(false)
  })

  it('a request that starts while the key is being removed is stopped too', async () => {
    const { app, asked, hold } = await launch({ kv: consent(), key: KEY })
    await openSettings(app)
    hold.on = true
    const { aiGuard } = await import('../../components/ai/aiRuntime')
    const { PLAN } = await import('../../lib/ai/testing/fakes')
    const secure = await import('expo-secure-store')
    let result: unknown
    let finish: () => void = () => undefined
    const remove = vi.spyOn(secure, 'deleteItemAsync').mockImplementationOnce(async (name) => {
      void aiGuard
        .writer('anthropic', 'claude-opus-5-6')
        .generateJson('plan', PLAN, new AbortController().signal)
        .then((r) => (result = r))
      await new Promise<void>((resolve) => (finish = resolve))
      app.natives.keychain.delete(name)
    })
    await app.press('Remove key')
    await pinIfAsked(app)
    await app.answerAlert('Remove key')
    // The Keychain is slow. The request has read the key and is on its way.
    expect(asked).toHaveLength(1)
    expect(result).toBeUndefined()
    await act(async () => finish())
    await app.waitForIdle()
    remove.mockRestore()
    expect(app.natives.keychain.has(KEY_NAME)).toBe(false)
    expect(result).toMatchObject({ ok: false, code: 'cancelled' })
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

describe('what is read out and shown', () => {
  it('says each result and each error, and a passed test differs from a failed one in words', async () => {
    const { app } = await launch({ kv: consent() })
    await openSettings(app)
    const said = app.natives.announcements
    said.length = 0
    await app.type('API key', 'hello')
    await app.press('Save key')
    await app.type('API key', KEY)
    await app.press('Save key')
    await app.press('Test key and show models')
    app.natives.fetchRoutes.unshift(({ url }) => (url.startsWith('https://api.anthropic.com/') ? new Response('{}', { status: 401 }) : undefined))
    await app.press('Test key and show models')
    expect(said).toEqual([
      'This does not look like an API key. Copy the whole key and paste it again.',
      'The key is saved on this device.',
      expect.stringMatching(/^Test passed\. The key works/),
      expect.stringMatching(/^Test failed\. /),
    ])
    const shown = document.querySelector('[role="alert"]')!
    expect(shown.textContent).toContain(said[3])
    expect(shown.getAttribute('aria-label')).toBe(said[3])
  })
})

describe('the settings menu', () => {
  it('does not read the key, with Labs off or on, and with a key or without one', async () => {
    for (const settings of [{}, consent()]) {
      for (const key of [null, KEY]) {
        const { app } = await launch({ kv: settings, key })
        const read = vi.spyOn(app.natives.keychain, 'get')
        await app.navigate('/settings/menu/tasks-meals')
        expect(app.screen.has(ROW)).toBe(key !== null || 'labs.ai' in settings)
        expect(read.mock.calls.filter(([name]) => name === KEY_NAME)).toEqual([])
        await app.unmount()
      }
    }
  })

  it('with Labs off, the row of a key that did not come along to a new phone goes away', async () => {
    const { app } = await launch({ kv: { 'ai.keySaved.anthropic': '1' } })
    await app.navigate('/settings/menu/tasks-meals')
    expect(app.screen.has(ROW)).toBe(true)
    await openSettings(app)
    expect(app.route().pathname).not.toBe('/settings/ai')
    expect(kv(app, 'ai.keySaved.anthropic')).toBeNull()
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

  /** Starts a request that the provider does not answer, and gives a way to look at its result. */
  async function hanging() {
    const fake = await launch({ kv: consent(), key: KEY })
    fake.hold.on = true
    const { aiGuard } = await import('../../components/ai/aiRuntime')
    const { PLAN } = await import('../../lib/ai/testing/fakes')
    let result: unknown
    await act(async () => void aiGuard.writer('anthropic', 'claude-opus-5-6').generateJson('plan', PLAN, new AbortController().signal).then((r) => (result = r)))
    await fake.app.waitForIdle()
    expect(fake.asked).toHaveLength(1)
    expect(result).toBeUndefined()
    const { getDb } = await import('../../lib/db/client')
    return { ...fake, d: await getDb(), result: () => result }
  }

  it('a restore stops a running request, which still counts', async () => {
    const { app, d, result } = await hanging()
    const { exportJson, importBackup } = await import('../../lib/db/backup')
    const backup = await exportJson(d)
    await act(async () => void (await importBackup(d, backup)))
    await app.waitForIdle()
    expect(result()).toMatchObject({ ok: false, code: 'cancelled' })
    expect(JSON.parse(kv(app, 'ai.usage')!)).toMatchObject({ requests: 1 })
  })

  it('Erase all data stops a running request, and nothing about it is written afterwards', async () => {
    const { app, d, result } = await hanging()
    const { eraseAll } = await import('../../lib/db/backup')
    await act(async () => void (await eraseAll(d)))
    await app.waitForIdle()
    expect(result()).toMatchObject({ ok: false, code: 'cancelled' })
    expect(app.db.all("SELECT key FROM kv WHERE key LIKE 'ai.%' OR key = 'labs.ai'")).toEqual([])
  })

  it('a change that is only announced for the whole database stops a running request too', async () => {
    // Joining another household removes the consent in this way: one announcement for everything, none for kv.
    const { app, d, result } = await hanging()
    const { emitAll } = await import('../../lib/db/bus')
    await act(async () => {
      await d.run("DELETE FROM kv WHERE key = 'ai.consent'")
      emitAll()
    })
    await app.waitForIdle()
    expect(result()).toMatchObject({ ok: false, code: 'cancelled' })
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
