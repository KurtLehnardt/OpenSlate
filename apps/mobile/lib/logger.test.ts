import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { logError, logInfo, logWarn, redact } from './logger'

/** None of these is a key. They only have the form of one. */
const SECRETS = ['sk-ant-dummy-not-a-real-key-0000', 'sk-dummy-not-a-real-key-1111', 'xai-dummy-not-a-real-key-2222', 'gsk_dummynotarealkey5555', 'nvapi-dummy-not-a-real-key-6666', 'dummy.token/3333+aaaa==', 'dummyplainvalue4444']
const [ANTHROPIC, OPENAI, XAI, TOKEN, PLAIN] = SECRETS

const spies = { error: vi.spyOn(console, 'error'), warn: vi.spyOn(console, 'warn'), log: vi.spyOn(console, 'log') }
const written = () => JSON.stringify(Object.values(spies).flatMap((s) => s.mock.calls))

beforeEach(() => {
  vi.stubGlobal('__DEV__', true)
  for (const s of Object.values(spies)) s.mockReset()
})
afterEach(() => void vi.unstubAllGlobals())

const TEXTS = [
  `invalid key ${ANTHROPIC}, try again`,
  `invalid key ${OPENAI}`,
  `invalid key (${XAI})`,
  `Authorization: Bearer ${TOKEN}`,
  `authorization=Basic ${TOKEN}`,
  `sent Bearer ${TOKEN} to the server`,
  `{"x-api-key":"${PLAIN}","accept":"json"}`,
  JSON.stringify(JSON.stringify({ 'x-api-key': PLAIN })),
  `x-api-key: ${PLAIN}`,
  `api_key=${PLAIN}`,
  `openslate_${ANTHROPIC}`,
  `Bearer%20${ANTHROPIC}`,
  JSON.stringify({ pasted: `\n${ANTHROPIC}` }),
  JSON.stringify({ name: 'x-api-key', value: PLAIN }),
]
const CONTEXTS: Array<Record<string, unknown>> = [
  { headers: { Authorization: `Bearer ${TOKEN}`, 'x-api-key': PLAIN } },
  { request: { init: { headers: [['x-api-key', PLAIN]] } } },
  { headers: new Map([['authorization', PLAIN]]) },
  { apiKey: PLAIN, ANTHROPIC_API_KEY: PLAIN },
  { cause: new Error(`failed with ${ANTHROPIC}`) },
  { headers: [{ name: 'x-api-key', value: PLAIN }] },
  { list: [`key ${XAI}`], [OPENAI]: 1 },
  { seen: new Set([ANTHROPIC]) },
  { a: { b: { c: { d: { e: { key: PLAIN } } } } } },
]

describe('no key reaches the log', () => {
  it.each(TEXTS)('in a message, an error or its stack: %s', (text) => {
    logError('test', new Error(text))
    logError('test', { message: text, code: text })
    logError('test', text)
    logWarn('test', text)
    logInfo('test', text)
    expect(written()).toContain('[removed]')
    for (const s of SECRETS) expect(written()).not.toContain(s)
  })

  it.each(CONTEXTS.map((c, i) => [i, c] as const))('in a context object (%i)', (_i, context) => {
    logError('test', new Error('x'), context)
    logWarn('test', 'x', context)
    logInfo('test', 'x', context)
    for (const s of SECRETS) expect(written()).not.toContain(s)
  })
})

describe('everything else is logged as before', () => {
  it('keeps messages, stacks and context', () => {
    const error = new Error('The database is locked')
    logError('db', error, { op: 'save', rows: 3, at: null, ids: ['a', 'b'], nested: { ok: true } })
    expect(spies.error).toHaveBeenCalledWith('[skylite:db] The database is locked', {
      message: 'The database is locked',
      name: 'Error',
      stack: error.stack,
      op: 'save',
      rows: 3,
      at: null,
      ids: ['a', 'b'],
      nested: { ok: true },
    })
    logWarn('kv', 'secure reset skipped', { keys: ['openslate.ai_key_anthropic'] })
    expect(spies.warn).toHaveBeenCalledWith('[skylite:kv] secure reset skipped', { keys: ['openslate.ai_key_anthropic'] })
  })

  it('keeps the state of a permission', () => {
    for (const authorization of ['denied', 'notDetermined', 'authorizedWhenInUse', 'full-access', 2, true, null]) expect(redact({ authorization })).toEqual({ authorization })
    for (const t of ['Calendar authorization: denied, ask again', '{"authorization":"notDetermined","n":1}']) expect(redact(t)).toBe(t)
    expect(redact(`authorization: denied-${PLAIN}`)).toBe('authorization: [removed]')
  })

  it('looks at a limited number of values, however much the objects refer to each other', () => {
    const nodes: Array<Record<string, unknown>> = Array.from({ length: 60 }, () => ({}))
    for (const a of nodes) nodes.forEach((b, i) => (a[`k${i}`] = b))
    const text = JSON.stringify(redact(nodes[0]))
    expect(text).toContain('[too much]')
    expect(text.split('"k').length).toBeLessThan(2100)
    expect((redact(Array.from({ length: 5000 }, () => 'a')) as string[]).length).toBeLessThan(2100)
  })

  it('does not take ordinary words for a key', () => {
    for (const t of ['desk-organizer-and-more', 'task-1234567890', 'risk-free-recipe-list']) expect(redact(t)).toBe(t)
    const date = new Date(0)
    expect(redact({ date })).toEqual({ date })
  })

  it('never throws, not even for a circle, a broken getter or an error without a message', () => {
    const circle: Record<string, unknown> = {}
    circle.self = circle
    const broken = Object.defineProperty({}, 'x', { enumerable: true, get: () => { throw new Error('no') } })
    expect(() => logError('t', Object.assign(new Error('x'), { message: undefined }), { circle, broken })).not.toThrow()
    expect(redact(broken)).toBe('[unreadable]')
    expect(redact({ bytes: new Uint8Array(3) })).toEqual({ bytes: '[bytes]' })
  })
})
