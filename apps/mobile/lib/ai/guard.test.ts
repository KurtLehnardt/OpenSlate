import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({}))
const { CLOSED_GATE, CONSENT_VERSION, DOCUMENT_CONSENT_VERSION, createAiGuard } = await import('./guard')
const { FLYER, HOME, OWN, PHOTO, PLAN, PLAN_ANSWER, RECIPE, SERVICES, addressOf, fakeFetch, http, openAiError, openGate } = await import('./testing/fakes')
import type { AiGate, AiGuard, AiGuardDeps } from './guard'
import { providerOf } from './types'
import type { AiResponse, Receiver, Result } from './types'

const live = () => new AbortController().signal

// Every rule of the guard holds for every kind of receiver.
describe.each(SERVICES)('$name', (service) => {
  const { to, model: MODEL, key: KEY } = service
  const OPEN = openGate(to)


  function setup(over: Partial<AiGuardDeps> = {}, answer: AiResponse | (() => Promise<AiResponse>) = service.answer(PLAN_ANSWER)) {
    const f = fakeFetch(answer)
    const guard = createAiGuard({ fetchImpl: f.fetchImpl, keys: { read: async () => KEY }, readGate: async () => OPEN, ...over })
    return { guard, sent: f.sent }
  }

  /** Every way to cause a request. A new method of the guard or the writer must be added here. */
  const REQUESTS: Record<string, (g: AiGuard, s?: AbortSignal) => Promise<Result<unknown>>> = {
    'writer.generateJson plan': (g, s = live()) => g.writer(to, MODEL).generateJson('plan', PLAN, s),
    'writer.generateJson recipe': (g, s = live()) => g.writer(to, MODEL).generateJson('recipe', RECIPE, s),
    'writer.generateJson document': (g, s = live()) => g.writer(to, MODEL).generateJson('document', FLYER, s),
    'writer.readDocument': (g, s = live()) => g.writer(to, MODEL).readDocument!(PHOTO, s),
    'writer.readPhoto': (g, s = live()) => g.writer(to, MODEL).readPhoto!(PHOTO, s),
    'writer.readRecipe': (g, s = live()) => g.writer(to, MODEL).readRecipe!([PHOTO, PHOTO], s),
    listModels: (g, s = live()) => g.listModels(to, s),
  }
  const requests = Object.entries(REQUESTS)

  const consent = OPEN.consent!
  /** The consent of another version of both texts. */
  const versions = (by: number) => ({ ...consent, version: CONSENT_VERSION + by, documents: { version: DOCUMENT_CONSENT_VERSION + by, at: consent.at } })
  const CLOSED: Array<[string, Partial<AiGuardDeps>]> = [
    ['nobody says anything about the switch and the consent', { readGate: undefined }],
    ['the gate is the closed one', { readGate: async () => CLOSED_GATE }],
    ['the Labs switch is off', { readGate: async () => ({ ...OPEN, labsOn: false }) }],
    ['the Labs switch is only truthy', { readGate: async () => ({ ...OPEN, labsOn: '1' }) as unknown as AiGate }],
    ['there is no consent', { readGate: async () => ({ ...OPEN, consent: null }) }],
    ['the consent is for another provider', { readGate: async () => ({ ...OPEN, consent: { ...consent, provider: providerOf(to) === 'openai' ? 'anthropic' : 'openai' } }) as unknown as AiGate }],
    ['the consent is for an older text', { readGate: async () => ({ ...OPEN, consent: versions(-1) }) }],
    ['the consent is for a newer text than this app has', { readGate: async () => ({ ...OPEN, consent: versions(1) }) }],
    ['the consent is for an address', { readGate: async () => ({ ...OPEN, consent: { ...consent, origin: 'https://other.example' } }) }],
    ...(KEY === null || typeof to !== 'string'
      ? []
      : ([
          ['there is no key', { keys: { read: async () => null } }],
          ['the key is empty', { keys: { read: async () => '' } }],
        ] as Array<[string, Partial<AiGuardDeps>]>)),
  ]

  describe('the guard', () => {
    it('has no request that is not in this test', () => {
      const { guard } = setup()
      expect(Object.keys(guard).sort()).toEqual(['closedReason', 'listModels', 'stop', 'writer'])
      expect(Object.keys(guard.writer(to, MODEL)).sort()).toEqual(['generateJson', 'id', 'readDocument', 'readPhoto', 'readRecipe'])
    })

    describe.each(requests)('%s', (_name, request) => {
      it('is sent once when the switch, the consent and the key are there', async () => {
        const { guard, sent } = setup()
        await request(guard)
        expect(sent).toHaveLength(1)
        expect(sent[0].init.headers.Authorization).toBe(KEY === null ? undefined : `Bearer ${KEY}`)
      })

      it.each(CLOSED)('sends nothing when %s', async (_why, deps) => {
        const { guard, sent } = setup(deps)
        expect(await request(guard)).toMatchObject({ ok: false, code: 'not_allowed' })
        expect(sent).toHaveLength(0)
      })

      it.each<[string, Partial<AiGuardDeps>]>([
        ['the Keychain', { keys: { read: () => Promise.reject(new Error('locked')) } }],
        ['the settings', { readGate: () => Promise.reject(new Error('no database')) }],
      ])('sends nothing when %s cannot be read', async (_what, deps) => {
        const { guard, sent } = setup(deps)
        expect(await request(guard)).toMatchObject({ code: 'storage_not_ready' })
        expect(sent).toHaveLength(0)
      })

      it('sends nothing after Cancel, even when it comes while the key is read', async () => {
        const c = new AbortController()
        const { guard, sent } = setup({ keys: { read: async () => (c.abort(), KEY) } })
        expect(await request(guard, c.signal)).toMatchObject({ code: 'cancelled' })
        expect(sent).toHaveLength(0)
      })
    })

    it('wants the consent for documents for documents, and the one for recipes for everything else', async () => {
      const { documents, ...recipesOnly } = consent
      for (const [name, request] of requests) {
        const ofDocuments = name.toLowerCase().includes('document')
        const withRecipes = setup({ readGate: async () => ({ ...OPEN, consent: recipesOnly }) })
        const withDocuments = setup({ readGate: async () => ({ ...OPEN, consent: { ...consent, version: 0, documents } }) })
        await request(withRecipes.guard)
        await request(withDocuments.guard)
        expect([name, withRecipes.sent.length, withDocuments.sent.length]).toEqual([name, ofDocuments ? 0 : 1, ofDocuments ? 1 : 0])
      }
      const { guard } = setup({ readGate: async () => ({ ...OPEN, consent: recipesOnly }) })
      expect([await guard.closedReason(to), await guard.closedReason(to, 'documents')]).toEqual([null, 'no_consent'])
    })

    it('reads the switch, the consent and the key again for every request', async () => {
      let gate = OPEN
      const { guard, sent } = setup({ readGate: async () => gate })
      const writer = guard.writer(to, MODEL)
      expect(await writer.generateJson('plan', PLAN, live())).toMatchObject({ ok: true })
      gate = { ...OPEN, consent: null }
      expect(await writer.generateJson('plan', PLAN, live())).toMatchObject({ code: 'not_allowed' })
      expect(sent).toHaveLength(1)
    })

    it('stays closed when the consent is withdrawn while the key is read', async () => {
      let gate = OPEN
      const { guard, sent } = setup({ readGate: async () => gate, keys: { read: async () => ((gate = CLOSED_GATE), KEY) } })
      expect(await REQUESTS.listModels(guard)).toMatchObject({ code: 'not_allowed' })
      expect(sent).toHaveLength(0)
    })

    it('tells the screens why it is closed', async () => {
      const why = (deps: Partial<AiGuardDeps>) => setup(deps).guard.closedReason(to)
      expect(await why({})).toBeNull()
      expect(await why({ readGate: undefined })).toBe('labs_off')
      expect(await why({ readGate: async () => ({ ...OPEN, consent: null }) })).toBe('no_consent')
      expect(await why({ keys: { read: async () => null } })).toBe(typeof to === 'string' ? 'no_key' : null)
      expect(await why({ keys: { read: () => Promise.reject(new Error('locked')) } })).toBe('storage_not_ready')
    })

    it('does not put a strange model name into a request', async () => {
      const { guard, sent } = setup()
      expect(await guard.writer(to, 'x"\n').generateJson('plan', PLAN, live())).toMatchObject({ code: 'rejected' })
      expect(sent).toHaveLength(0)
    })
  })

  describe('Cancel and the 60 seconds cover the reads of the guard', () => {
    afterEach(() => void vi.useRealTimers())
    const never = () => new Promise<never>(() => undefined)
    const HANGING: Array<[string, Partial<AiGuardDeps>]> = [
      ['the Keychain', { keys: { read: never } }],
      ['the settings', { readGate: never }],
    ]

    it.each(HANGING)('Cancel ends a request that waits for %s, and the next one is free', async (_what, deps) => {
      const c = new AbortController()
      const { guard, sent } = setup(deps)
      const waiting = REQUESTS.listModels(guard, c.signal)
      c.abort()
      expect(await waiting).toMatchObject({ code: 'cancelled' })
      expect(sent).toHaveLength(0)
      expect(await REQUESTS['writer.generateJson plan'](setup().guard)).toMatchObject({ ok: true })
    })

    it.each(HANGING)('a request that waits for %s ends after 60 seconds, and the next one is free', async (_what, deps) => {
      vi.useFakeTimers()
      const { guard, sent } = setup(deps)
      const waiting = REQUESTS.listModels(guard)
      const why = guard.closedReason(to)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(await waiting).toMatchObject({ code: 'storage_not_ready' })
      expect(await why).toBe('storage_not_ready')
      expect(sent).toHaveLength(0)
      expect(vi.getTimerCount()).toBe(0)
      expect(await REQUESTS['writer.generateJson plan'](setup().guard)).toMatchObject({ ok: true })
    })

    it('a request that is already cancelled does not even read the key', async () => {
      const read = vi.fn(async (): Promise<string | null> => KEY)
      expect(await REQUESTS.listModels(setup({ keys: { read } }).guard, AbortSignal.abort())).toMatchObject({ code: 'cancelled' })
      expect(read).not.toHaveBeenCalled()
    })

    it('a read that finishes after Cancel sends nothing', async () => {
      let finish: (key: string | null) => void = () => undefined
      const c = new AbortController()
      const { guard, sent } = setup({ keys: { read: () => new Promise((resolve) => (finish = resolve)) } })
      const waiting = REQUESTS['writer.generateJson plan'](guard, c.signal)
      c.abort()
      await waiting
      finish(KEY)
      await new Promise((resolve) => setTimeout(resolve, 5))
      expect(sent).toHaveLength(0)
    })

    it('a slow read uses up the time of the request', async () => {
      vi.useFakeTimers()
      const { guard, sent } = setup({ readGate: () => new Promise((resolve) => setTimeout(() => resolve(OPEN), 40_000)) }, never)
      const waiting = REQUESTS['writer.generateJson plan'](guard)
      await vi.advanceTimersByTimeAsync(40_000)
      expect(sent).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(await waiting).toMatchObject({ code: 'timeout' })
    })

    it('leaves no timer behind after an answer', async () => {
      vi.useFakeTimers()
      expect(await REQUESTS['writer.generateJson plan'](setup().guard)).toMatchObject({ ok: true })
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  describe('a change of the settings while a request runs', () => {
    const never = () => new Promise<never>(() => undefined)
    /** A guard whose settings can change, with a provider that does not answer by itself. */
    function watched(answer: AiResponse | (() => Promise<AiResponse>) = never) {
      const listeners = new Set<() => void>()
      const state: { gate: AiGate; broken: boolean } = { gate: OPEN, broken: false }
      const s = setup(
        {
          readGate: async () => {
            if (state.broken) throw new Error('no database')
            return state.gate
          },
          watchGate: (changed) => (listeners.add(changed), () => void listeners.delete(changed)),
        },
        answer
      )
      return { ...s, listeners, state, change: () => listeners.forEach((l) => l()) }
    }
    const settled = () => new Promise((resolve) => setTimeout(resolve, 5))

    describe.each(requests)('%s', (_name, request) => {
      it.each<[string, (s: { gate: AiGate; broken: boolean }) => void]>([
        ['the Labs switch goes off', (s) => (s.gate = { ...OPEN, labsOn: false })],
        ['the consent is withdrawn', (s) => (s.gate = { ...OPEN, consent: null })],
        ['the provider changes', (s) => (s.gate = { ...OPEN, consent: { ...consent, provider: providerOf(to) === 'openai' ? 'anthropic' : 'openai' } } as unknown as AiGate)],
        ['the settings cannot be read any more', (s) => (s.broken = true)],
      ])('stops when %s', async (_what, close) => {
        const { guard, sent, state, change, listeners } = watched()
        const running = request(guard)
        await vi.waitFor(() => expect(sent).toHaveLength(1))
        expect(sent[0].init.signal.aborted).toBe(false)
        close(state)
        change()
        expect(await running).toMatchObject({ ok: false, code: 'cancelled' })
        expect(sent[0].init.signal.aborted).toBe(true)
        expect(listeners.size).toBe(0)
        expect(await request(setup().guard)).not.toMatchObject({ code: 'busy' })
      })
    })

    it('goes on when something else changed', async () => {
      let answer: (r: AiResponse) => void = () => undefined
      const { guard, sent, change, listeners } = watched(() => new Promise((resolve) => (answer = resolve)))
      const running = REQUESTS['writer.generateJson plan'](guard)
      await vi.waitFor(() => expect(sent).toHaveLength(1))
      change()
      await settled()
      expect(sent[0].init.signal.aborted).toBe(false)
      answer(service.answer(PLAN_ANSWER))
      expect(await running).toMatchObject({ ok: true })
      expect(listeners.size).toBe(0)
    })

    it('listens before it reads anything, so no change is missed', async () => {
      const order: string[] = []
      const { guard } = setup({
        watchGate: () => (order.push('watch'), () => void order.push('unwatch')),
        keys: { read: async () => (order.push('key'), KEY) },
        readGate: async () => (order.push('gate'), OPEN),
      })
      await REQUESTS.listModels(guard)
      expect(order).toEqual(['watch', 'key', 'gate', 'unwatch'])
    })

    it('stop() ends the running request of any guard, and does nothing when there is none', async () => {
      const { guard, sent } = watched()
      guard.stop()
      const running = REQUESTS['writer.generateJson plan'](guard)
      await vi.waitFor(() => expect(sent).toHaveLength(1))
      setup().guard.stop()
      expect(await running).toMatchObject({ code: 'cancelled' })
      expect(await REQUESTS.listModels(setup().guard)).not.toMatchObject({ code: 'cancelled' })
    })
  })

  describe('what was used', () => {
    const plan = REQUESTS['writer.generateJson plan']

    it('is told once with the tokens of the provider', async () => {
      const onUsed = vi.fn(async () => undefined)
      await plan(setup({ onUsed }).guard)
      expect(onUsed.mock.calls).toEqual([[{ inputTokens: 3500, outputTokens: 1500 }]])
    })

    it('counts a request that failed, but not one that was never sent or is free', async () => {
      const onUsed = vi.fn(async () => undefined)
      await plan(setup({ onUsed }, service.error(500)).guard)
      expect(onUsed.mock.calls).toEqual([[null]])
      await plan(setup({ onUsed, readGate: async () => CLOSED_GATE }).guard)
      await REQUESTS.listModels(setup({ onUsed }).guard)
      expect(onUsed).toHaveBeenCalledTimes(1)
    })

    it('does not hold up or lose an answer when it cannot be written down', async () => {
      expect(await plan(setup({ onUsed: () => Promise.reject(new Error('disk full')) }).guard)).toMatchObject({ ok: true })
      expect(await plan(setup({ onUsed: () => new Promise(() => undefined) }).guard)).toMatchObject({ ok: true })
    })
  })

  describe('one request at a time', () => {
    it('refuses the second of two that start in the same moment', async () => {
      const one = setup()
      const two = setup()
      const start = REQUESTS['writer.generateJson plan']
      const [first, second] = await Promise.all([start(one.guard), start(two.guard)])
      expect(first).toMatchObject({ ok: true })
      expect(second).toMatchObject({ code: 'busy' })
      expect(two.sent).toHaveLength(0)
    })

    it('refuses a second one from any guard, does not queue it, and is free again afterwards', async () => {
      let answer: (r: AiResponse) => void = () => undefined
      const first = setup({}, () => new Promise((resolve) => (answer = resolve)))
      const second = setup()
      const running = REQUESTS['writer.generateJson plan'](first.guard)
      await vi.waitFor(() => expect(first.sent).toHaveLength(1))
      for (const [, request] of requests) expect(await request(second.guard)).toMatchObject({ code: 'busy' })
      answer(service.answer(PLAN_ANSWER))
      expect(await running).toMatchObject({ ok: true })
      expect(second.sent).toHaveLength(0)
      expect(await REQUESTS['writer.generateJson plan'](second.guard)).toMatchObject({ ok: true })
    })

    it.each<[string, AiResponse | (() => Promise<AiResponse>)]>([
      ['an error', service.error(500)],
      ['a lost connection', () => Promise.reject(new Error('offline'))],
      [
        'a fetch that throws at once',
        () => {
          throw new Error('no native module')
        },
      ],
    ])('is free again after %s, and does not try a second time', async (_name, answer) => {
      const { guard, sent } = setup({}, answer)
      expect(await REQUESTS.listModels(guard)).toMatchObject({ ok: false })
      expect(sent).toHaveLength(1)
      expect(await REQUESTS['writer.generateJson plan'](setup().guard)).toMatchObject({ ok: true })
    })

    it('is free again after Cancel', async () => {
      const c = new AbortController()
      const { guard, sent } = setup({}, () => new Promise<never>(() => undefined))
      const running = REQUESTS['writer.generateJson plan'](guard, c.signal)
      await vi.waitFor(() => expect(sent).toHaveLength(1))
      c.abort()
      expect(await running).toMatchObject({ code: 'cancelled' })
      expect(await REQUESTS['writer.generateJson plan'](setup().guard)).toMatchObject({ ok: true })
    })
  })

  describe('the key and the household never come back out', () => {
    it('not in a result and not on the console, whatever the provider or the platform says', async () => {
      const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined))
      const echo = `${KEY ?? ''} Tomato soup`
      const answers: Array<AiResponse | (() => Promise<AiResponse>)> = [
        ...[302, 400, 401, 402, 403, 404, 413, 429, 500, 529].map((s) => service.error(s, echo)),
        http(200, echo),
        service.answer(echo),
        service.refused(echo),
        service.cutOff(echo),
        () => Promise.reject(new Error(`failed for Bearer ${echo}`)),
      ]
      for (const answer of answers) {
        for (const [, request] of requests) {
          const text = JSON.stringify(await request(setup({}, answer).guard))
          expect(text).toContain('"ok":false')
          if (KEY !== null) expect(text).not.toContain(KEY)
          expect(text).not.toContain('Tomato')
        }
      }
      for (const s of spies) {
        expect(s).not.toHaveBeenCalled()
        s.mockRestore()
      }
    })
  })
})

describe('an address of the family’s own', () => {
  const plan = (deps: Partial<AiGuardDeps>, to: Receiver = OWN, answer: AiResponse = SERVICES[2].answer(PLAN_ANSWER)) => {
    const f = fakeFetch(answer)
    const guard = createAiGuard({ fetchImpl: f.fetchImpl, keys: { read: async () => null }, readGate: async () => openGate(OWN), ...deps })
    return { sent: f.sent, result: guard.writer(to, 'a-model').generateJson('plan', PLAN, live()) }
  }

  it.each<[string, () => AiGate]>([
    ['the settings have no address', () => ({ ...openGate(OWN), own: undefined })],
    ['the settings have another address', () => ({ ...openGate(OWN), own: openGate(HOME).own })],
    ['the settings have another path on the same host', () => ({ ...openGate(OWN), own: openGate(addressOf('https://ai.example.org/other')).own })],
    ['the consent is for another host', () => ({ ...openGate(OWN), consent: openGate(HOME).consent })],
    ['the consent is for another port', () => ({ ...openGate(OWN), consent: { ...openGate(OWN).consent!, origin: 'https://ai.example.org:8443' } })],
    ['the consent is for the same host without encryption', () => ({ ...openGate(OWN), consent: { ...openGate(OWN).consent!, origin: 'http://ai.example.org' } })],
    ['the consent names no host', () => ({ ...openGate(OWN), consent: { ...openGate(OWN).consent!, origin: undefined } })],
    ['the consent is the one for Anthropic', () => ({ ...openGate(OWN), consent: openGate('anthropic').consent })],
    ['the consent is the one for OpenAI', () => ({ ...openGate(OWN), consent: openGate('openai').consent })],
  ])('gets nothing when %s', async (_why, gate) => {
    const { sent, result } = plan({ readGate: async () => gate() })
    expect(await result).toMatchObject({ code: 'not_allowed' })
    expect(sent).toHaveLength(0)
  })

  it('a caller cannot pair the address of the settings with the key of another host', async () => {
    const read = vi.fn(async () => 'a-key')
    const gate = { ...openGate(OWN), consent: { ...openGate(OWN).consent!, origin: HOME.origin } }
    const { sent, result } = plan({ keys: { read }, readGate: async () => gate }, { ...OWN, origin: HOME.origin })
    expect(await result).toMatchObject({ code: 'not_allowed' })
    expect(sent).toHaveLength(0)
  })

  it('a consent for it opens no company', async () => {
    const { sent, result } = plan({ keys: { read: async () => 'a-key-of-the-company' } }, 'openai')
    expect(await result).toMatchObject({ code: 'not_allowed' })
    expect(sent).toHaveLength(0)
  })

  it('stops a running request when the address changes', async () => {
    let gate = openGate(OWN)
    let changed: () => void = () => undefined
    const f = fakeFetch(() => new Promise<never>(() => undefined))
    const guard = createAiGuard({ fetchImpl: f.fetchImpl, keys: { read: async () => null }, readGate: async () => gate, watchGate: (c) => ((changed = c), () => undefined) })
    const running = guard.writer(OWN, 'a-model').generateJson('plan', PLAN, live())
    await vi.waitFor(() => expect(f.sent).toHaveLength(1))
    gate = { ...gate, own: openGate(HOME).own }
    changed()
    expect(await running).toMatchObject({ code: 'cancelled' })
  })

  it('is asked in the form that the settings remember for this model, and in the strictest one for every other', async () => {
    const formFor = async (simpler: NonNullable<AiGate['own']>['simpler']) => {
      const { sent, result } = plan({ readGate: async () => ({ ...openGate(OWN), own: { address: OWN, simpler } }) })
      expect(await result).toMatchObject({ ok: true })
      return (JSON.parse(sent[0].init.body!) as { response_format?: { type: string } }).response_format?.type
    }
    expect(await formFor(null)).toBe('json_schema')
    expect(await formFor({ model: 'another', form: 'text' })).toBe('json_schema')
    expect(await formFor({ model: 'a-model', form: 'json' })).toBe('json_object')
    expect(await formFor({ model: 'a-model', form: 'text' })).toBeUndefined()
  })

  it('tells about a form that is not known, once, and sends nothing again by itself', async () => {
    const onFormRefused = vi.fn(async () => undefined)
    const { sent, result } = plan({ onFormRefused }, OWN, openAiError(400, "'response_format' is not supported"))
    expect(await result).toMatchObject({ code: 'form_refused' })
    expect(sent).toHaveLength(1)
    expect(onFormRefused.mock.calls).toEqual([[OWN, 'a-model']])
    await plan({ onFormRefused }, OWN, openAiError(400)).result
    await plan({ onFormRefused: () => Promise.reject(new Error('disk full')) }, OWN, openAiError(400, 'json_schema')).result
    expect(onFormRefused).toHaveBeenCalledTimes(1)
  })
})
