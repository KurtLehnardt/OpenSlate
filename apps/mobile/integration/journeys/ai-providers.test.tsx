/**
 * OpenAI and an address of the family's own, on the real screens (docs/specs/recipe-ideas.md 5.7, 10.4 and 13). The
 * services are fake routes, none of the addresses exists, and the keys are not keys. What all providers have in common
 * is in the other journeys of AI, which run with Anthropic, and in lib/ai/contract.test.ts, which runs with each.
 */
import { DatabaseSync } from 'node:sqlite'
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { AI_ERRORS } from '../../lib/ai/errors'
import { SECURE_KEYS } from '../../lib/db/kv'
import { consent, KEY, KEY_NAME, kv, launch, openSettings, pinIfAsked, ROW, type Asked, type Dish, type Fake } from './ai-settings-kit'

const BASE = 'https://ai.example.org/openai/v1'
const ORIGIN = 'https://ai.example.org'
const HOME = 'http://192.168.1.20:11434/v1'
const OWN_KEY = 'gsk_dummynotarealkey2222'
const MODEL = 'openai/gpt-oss-120b'
const PEANUT = { meal_plan: { exclude_ingredients: ['peanut'] } }
const TEST = 'Test connection and show models'

interface ChatBody {
  model: string
  messages: Array<{ role: string; content: string }>
  response_format?: { type: string }
}
const chat = (value: unknown, over: object = {}) =>
  new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: typeof value === 'string' ? value : JSON.stringify(value) }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 }, ...over }), { status: 200 })
const refusal = (status: number, message: string) => new Response(JSON.stringify({ error: { message } }), { status })
const bodyOf = (a: Asked) => JSON.parse(String(a.body)) as ChatBody
const dataOf = (b: ChatBody) => JSON.parse(/<data>\n(.*)\n<\/data>/.exec(b.messages[1].content)![1]) as { recipes: Array<{ alias: string; title: string }>; fill: Array<{ weekday: string; meal: string }> }

/** A service in the OpenAI format at any address, before the fake of Anthropic. */
function serve(fake: Fake, answer: (body: ChatBody) => Response = () => chat({ choices: [] }), models: () => Response = () => new Response(JSON.stringify({ data: [{ id: MODEL }, { id: 'another-model' }] }), { status: 200 })) {
  const asked: Asked[] = []
  const service = { asked, answer, models, posts: () => asked.filter((a) => a.method === 'POST') }
  fake.app.natives.fetchRoutes.unshift(({ url, method, headers, body }) => {
    const { hostname, pathname } = new URL(url)
    if (hostname === 'api.anthropic.com' || !/\/(?:chat\/completions|models)$/.test(pathname)) return undefined
    asked.push({ url, method, headers, body })
    return method === 'GET' ? service.models() : service.answer(JSON.parse(String(body)) as ChatBody)
  })
  return service
}

const ownKv = (base = BASE, more: Record<string, string> = {}) => ({
  ...consent({ provider: 'compatible', origin: new URL(base).origin }),
  'ai.provider': 'compatible',
  'ai.address': base,
  'ai.model': JSON.stringify({ provider: 'compatible', id: MODEL, name: MODEL, images: false }),
  ...more,
})
const openAiKv = (more: Record<string, string> = {}) => ({ ...consent({ provider: 'openai' }), 'ai.provider': 'openai', ...more })

async function start(over: Parameters<typeof launch>[0] & { ownKey?: string | null; openAiKey?: string } = {}) {
  const { ownKey = null, openAiKey, ...rest } = over
  const fake = await launch({ ...rest, kv: { ...rest.kv, ...(ownKey ? { 'ai.keySaved.compatible': '1' } : {}), ...(openAiKey ? { 'ai.keySaved.openai': '1' } : {}) } })
  const { keychain } = fake.app.natives
  if (ownKey) keychain.set(SECURE_KEYS.aiKeyCompatible, JSON.stringify({ origin: new URL(rest.kv!['ai.address']).origin, key: ownKey }))
  if (openAiKey) keychain.set(SECURE_KEYS.aiKeyOpenai, openAiKey)
  return { fake, app: fake.app, service: serve(fake) }
}
/** Another address with a valid consent is in the settings, and no screen has heard of it. */
const changeBehindTheScreen = (app: Fake['app']) => {
  const other = new DatabaseSync(app.natives.dbPath)
  const set = other.prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)')
  for (const [key, value] of Object.entries(ownKv('https://other.example/v1'))) set.run(key, value)
  other.close()
}
const isOff = (label: string) => document.querySelector(`[aria-label="${label}"]`)?.getAttribute('aria-disabled') === 'true'

describe('an own address, from nothing to the test', () => {
  it('refuses a public address without encryption, names the host in the consent, and works without a key', async () => {
    const { app, service } = await start({ kv: consent() })
    await openSettings(app)
    await app.press('Own address. A service that speaks the OpenAI format, or a computer at home.')
    await pinIfAsked(app)
    expect(kv(app, 'ai.provider')).toBe('compatible')
    // The consent for Anthropic does not count here.
    expect(kv(app, 'ai.consent')).toBeNull()
    expect([isOff('Read and agree'), isOff(TEST), isOff('Save key')]).toEqual([true, true, true])

    await app.type('Address', 'http://ai.example.org/v1')
    await app.press('Save address')
    expect(app.screen.has(/has to be on your home network/)).toBe(true)
    await app.type('Address', `https://ai.example.org/v1?key=${OWN_KEY}`)
    await app.press('Save address')
    expect(app.screen.has(/A key has its own field below/)).toBe(true)
    expect(kv(app, 'ai.address')).toBeNull()

    await app.type('Address', `${BASE}/chat/completions`)
    await app.press('Save address')
    await pinIfAsked(app)
    expect(kv(app, 'ai.address')).toBe(BASE)
    expect((app.screen.getByLabel('Address') as HTMLInputElement).value).toBe(BASE)
    expect(isOff(TEST)).toBe(true)

    await app.press('Read and agree')
    expect(app.screen.has('Send recipe data to ai.example.org?')).toBe(true)
    expect(app.screen.has(/Whoever runs ai\.example\.org may keep it, use it or pass it on/)).toBe(true)
    expect(app.screen.queryByLabel('How long ai.example.org keeps data')).toBeNull()
    await app.press('See exactly what is sent')
    expect(app.screen.has(/Answer with one JSON object and nothing else/)).toBe(true)
    await app.press('Agree')
    await pinIfAsked(app)
    expect(JSON.parse(kv(app, 'ai.consent')!)).toMatchObject({ provider: 'compatible', origin: ORIGIN, version: 1 })
    expect(service.asked).toEqual([])

    await app.press(TEST)
    await pinIfAsked(app)
    expect(service.asked).toHaveLength(1)
    expect(service.asked[0]).toMatchObject({ url: `${BASE}/models`, method: 'GET', body: undefined })
    expect(JSON.stringify(service.asked[0].headers).toLowerCase()).not.toContain('authorization')
    expect(app.screen.has(/Test passed\. The address answers\. Now choose a model below\./)).toBe(true)
    await app.press(MODEL)
    await pinIfAsked(app)
    expect(JSON.parse(kv(app, 'ai.model')!)).toMatchObject({ provider: 'compatible', id: MODEL })
    expect(app.screen.has('No request this month.')).toBe(true)
    expect(document.body.textContent).not.toMatch(/Anthropic bills|Claude Console|Prices of/)
    expect(document.body.textContent).toContain('The owner of this address may bill you.')
  })

  it('takes a model name that starts with @, and says when a name cannot be used', async () => {
    const { app } = await start({ kv: ownKv() })
    const wrong = 'This name cannot be used. Copy it from the service.'
    await openSettings(app)
    expect(app.screen.has(wrong)).toBe(false)
    await app.type('Name of the model', 'my model')
    expect(app.screen.has(wrong)).toBe(true)
    await app.type('Name of the model', '@cf/meta/llama-4-scout')
    expect(app.screen.has(wrong)).toBe(false)
    await app.press('Use @cf/meta/llama-4-scout')
    await pinIfAsked(app)
    expect(JSON.parse(kv(app, 'ai.model')!)).toMatchObject({ id: '@cf/meta/llama-4-scout' })
  })

  it('takes a typed model where the service has no list', async () => {
    const { app, service } = await start({ kv: { ...ownKv(), 'ai.model': '' } })
    service.models = () => refusal(404, 'nothing here')
    await openSettings(app)
    await app.press(TEST)
    await pinIfAsked(app)
    expect(app.screen.has(`Test failed. ${AI_ERRORS.no_model_list}`)).toBe(true)
    await app.type('Name of the model', 'my model')
    expect(app.screen.queryByLabel('Use my model')).toBeNull()
    await app.type('Name of the model', 'my-model')
    await app.press('Use my-model')
    await pinIfAsked(app)
    expect(JSON.parse(kv(app, 'ai.model')!)).toMatchObject({ id: 'my-model' })
  })

  it('says what to look at when the computer at home does not answer', async () => {
    const { app, service } = await start({ kv: ownKv(HOME) })
    service.models = () => {
      throw new Error('The Internet connection appears to be offline.')
    }
    await openSettings(app)
    expect(app.screen.has(/iOS asks once whether OpenSlate may find devices on your network/)).toBe(true)
    await app.press(TEST)
    await pinIfAsked(app)
    expect(app.screen.has(`Test failed. ${AI_ERRORS.home_not_reached}`)).toBe(true)
  })
})

describe('a key goes only where it was saved for', () => {
  const save = async (app: Fake['app'], address: string) => {
    await app.type('Address', address)
    await app.press('Save address')
    await pinIfAsked(app)
  }

  it('the key is sent to its host, and another host gets neither the key nor a request before a new consent', async () => {
    const { app, service } = await start({ kv: ownKv(BASE, { 'ai.source': 'provider' }) })
    await openSettings(app)
    await app.type('API key', OWN_KEY)
    await app.press('Save key')
    await pinIfAsked(app)
    expect(JSON.parse(app.natives.keychain.get(SECURE_KEYS.aiKeyCompatible)!)).toEqual({ origin: ORIGIN, key: OWN_KEY })
    await app.press(TEST)
    await pinIfAsked(app)
    expect(service.asked[0].headers).toMatchObject({ Authorization: `Bearer ${OWN_KEY}` })

    await save(app, `${ORIGIN}/v2`)
    expect(app.natives.keychain.has(SECURE_KEYS.aiKeyCompatible)).toBe(true)
    expect(kv(app, 'ai.consent')).not.toBeNull()

    await save(app, 'https://ai.example.org:8443/v1')
    expect(app.natives.keychain.has(SECURE_KEYS.aiKeyCompatible)).toBe(false)
    expect(app.screen.has('No key is saved.')).toBe(true)
    expect([kv(app, 'ai.consent'), kv(app, 'ai.model'), kv(app, 'ai.source')]).toEqual([null, null, 'off'])
    expect(isOff(TEST)).toBe(true)
    expect(service.asked).toHaveLength(1)
  })

  it('an address is stored only after the PIN', async () => {
    const { app } = await start({ kv: ownKv() })
    await openSettings(app)
    await app.advance(6 * 60_000)
    await app.type('Address', 'https://other.example/v1')
    await app.press('Save address')
    await app.advance(1000)
    expect(kv(app, 'ai.address')).toBe(BASE)
    expect(await pinIfAsked(app)).toBe(true)
    expect(kv(app, 'ai.address')).toBe('https://other.example/v1')
  })

  it('the old address stays when its key cannot be removed', async () => {
    const { app } = await start({ kv: ownKv(), ownKey: OWN_KEY })
    await openSettings(app)
    const secure = await import('expo-secure-store')
    const remove = vi.spyOn(secure, 'deleteItemAsync').mockImplementation(async (name) => {
      if (name === SECURE_KEYS.aiKeyCompatible) throw new Error('locked')
      app.natives.keychain.delete(name)
    })
    await save(app, 'https://other.example/v1')
    remove.mockRestore()
    expect(app.screen.has(/The address was not changed\./)).toBe(true)
    expect(kv(app, 'ai.address')).toBe(BASE)
  })

  it('Remove key takes the choice for new recipes back, and the address still works without a key', async () => {
    const { app, service } = await start({ kv: ownKv(BASE, { 'ai.source': 'provider' }), ownKey: OWN_KEY })
    await openSettings(app)
    await app.press('Remove key')
    await pinIfAsked(app)
    await app.answerAlert('Remove key')
    expect(app.natives.keychain.has(SECURE_KEYS.aiKeyCompatible)).toBe(false)
    expect(kv(app, 'ai.source')).toBe('off')
    // The address can work without a key, so the consent stays, and the test is still possible.
    expect(isOff(TEST)).toBe(false)
    await app.press(TEST)
    await pinIfAsked(app)
    expect(JSON.stringify(service.asked[0].headers).toLowerCase()).not.toContain('authorization')
  })

  it('Remove address takes the key, the consent and the model with it', async () => {
    const { app } = await start({ kv: ownKv(), ownKey: OWN_KEY })
    await openSettings(app)
    await app.press('Remove address')
    await pinIfAsked(app)
    await app.answerAlert('Remove address')
    expect(app.natives.keychain.has(SECURE_KEYS.aiKeyCompatible)).toBe(false)
    expect([kv(app, 'ai.address'), kv(app, 'ai.consent'), kv(app, 'ai.model')]).toEqual([null, null, null])
  })

  it('OpenAI gets neither the consent nor the key of Anthropic, and both keys can be there', async () => {
    const { app, service } = await start({ kv: { ...consent(), 'ai.source': 'auto' }, key: KEY })
    await openSettings(app)
    await app.press('OpenAI')
    await pinIfAsked(app)
    expect([kv(app, 'ai.consent'), kv(app, 'ai.source')]).toEqual([null, 'apple'])
    expect(app.screen.has('No key is saved.')).toBe(true)
    expect(document.body.textContent).toContain('OpenAI bills you.')
    expect(document.body.textContent).not.toMatch(/platform\.claude\.com|Anthropic bills/)
    await app.press('Read and agree')
    expect(app.screen.has('Send recipe data to OpenAI?')).toBe(true)
    await app.press('Agree')
    await pinIfAsked(app)
    await app.type('API key', 'sk-proj-dummy-not-a-real-key-1111')
    await app.press('Save key')
    await pinIfAsked(app)
    expect(app.natives.keychain.get(KEY_NAME)).toBe(KEY)
    service.models = () => new Response(JSON.stringify({ data: [{ id: 'gpt-6.2-sol' }, { id: 'whisper-1' }] }), { status: 200 })
    await app.press('Test key and show models')
    await pinIfAsked(app)
    expect(service.asked).toHaveLength(1)
    expect(service.asked[0]).toMatchObject({ url: 'https://api.openai.com/v1/models', headers: { Authorization: 'Bearer sk-proj-dummy-not-a-real-key-1111' } })
    expect(app.screen.has(/it can use gpt-6\.2-sol/)).toBe(true)
    expect(document.body.textContent).not.toContain('whisper-1')

    // Labs off: the keys of all providers can be removed.
    await app.navigate('/settings/labs')
    await pinIfAsked(app)
    await app.press(ROW)
    await pinIfAsked(app)
    await app.answerAlert('Keep the keys')
    await openSettings(app)
    expect(app.screen.has('Anthropic (Claude): A key that ends in 0000 is saved.')).toBe(true)
    expect(app.screen.has('OpenAI: A key that ends in 1111 is saved.')).toBe(true)
    await app.press('Remove keys')
    await pinIfAsked(app)
    await app.answerAlert('Remove keys')
    await app.advance(1000)
    expect([app.natives.keychain.has(KEY_NAME), app.natives.keychain.has(SECURE_KEYS.aiKeyOpenai)]).toEqual([false, false])
    expect([kv(app, 'ai.keySaved.anthropic'), kv(app, 'ai.keySaved.openai')]).toEqual([null, null])
  })
})

describe('an address that is typed and not saved', () => {
  const NEW = 'https://new-service.example/v1'
  const NEW_KEY = 'key-of-the-new-service-9999'
  const FIRST = 'Save the address first.'
  const entry = (app: Fake['app']) => JSON.parse(app.natives.keychain.get(SECURE_KEYS.aiKeyCompatible) ?? 'null') as unknown
  const field = () => document.querySelector<HTMLInputElement>('[aria-label="Address"]')!
  /** Types while the PIN pad is above the screen. */
  const typeBehind = (text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), text)
      field().dispatchEvent(new Event('input', { bubbles: true }))
    })
  /** What a tap on this button runs now. Called later, it is a tap that was already on its way. */
  const tapOnItsWay = (label: string) => {
    const el = document.querySelector(`[aria-label="${label}"]`)!
    const props = (el as unknown as Record<string, { onClick(e: object): void }>)[Object.keys(el).find((k) => k.startsWith('__reactProps'))!]
    return () => act(async () => props.onClick({ stopPropagation() {}, preventDefault() {} }))
  }
  const pinIsUp = (app: Fake['app']) => app.screen.queryByLabel('Unlock') !== null

  it('its key is neither saved for the old address nor sent there, and works after the address is saved', async () => {
    const { app, service } = await start({ kv: ownKv(), ownKey: OWN_KEY })
    await openSettings(app)
    expect(app.screen.has(FIRST)).toBe(false)
    await app.type('Address', NEW)
    await app.type('API key', NEW_KEY)
    expect([isOff('Save key'), isOff(TEST), isOff('Read what is sent')]).toEqual([true, true, true])
    expect(app.screen.has(FIRST)).toBe(true)
    expect(entry(app)).toEqual({ origin: ORIGIN, key: OWN_KEY })

    // The text of the saved address counts as saved.
    await app.type('Address', ` ${BASE} `)
    expect([isOff('Save key'), isOff(TEST), isOff('Read what is sent')]).toEqual([false, false, false])
    expect(app.screen.has(FIRST)).toBe(false)

    await app.type('Address', NEW)
    await app.press('Save address')
    await pinIfAsked(app)
    expect([kv(app, 'ai.address'), field().value, app.screen.has(FIRST)]).toEqual([NEW, NEW, false])
    await app.type('API key', NEW_KEY)
    await app.press('Save key')
    await pinIfAsked(app)
    expect(entry(app)).toEqual({ origin: 'https://new-service.example', key: NEW_KEY })
    expect(service.asked).toEqual([])
  })

  it('the saved address in another spelling keeps everything, and the field shows the saved form', async () => {
    const { app } = await start({ kv: ownKv(), ownKey: OWN_KEY })
    await openSettings(app)
    await app.type('Address', `${BASE}/`)
    expect(isOff(TEST)).toBe(true)
    await app.press('Save address')
    await pinIfAsked(app)
    expect(document.querySelector('[role="alert"]')!.getAttribute('aria-label')).toBe('The address is saved.')
    expect([field().value, app.screen.has(FIRST), isOff(TEST)]).toEqual([BASE, false, false])
    expect(JSON.parse(kv(app, 'ai.model')!)).toMatchObject({ id: MODEL })
    expect(entry(app)).toEqual({ origin: ORIGIN, key: OWN_KEY })

    // Another path on the same host is another place for models.
    await app.type('Address', `${ORIGIN}/v2`)
    await app.press('Save address')
    await pinIfAsked(app)
    expect(document.querySelector('[role="alert"]')!.getAttribute('aria-label')).toBe('The address is saved. Choose the model again.')
    expect(kv(app, 'ai.model')).toBeNull()
  })

  it('counts as unsaved also before there is a first address', async () => {
    const { app } = await start({ kv: { 'labs.ai': '1', 'ai.provider': 'compatible' } })
    await openSettings(app)
    expect(app.screen.has(FIRST)).toBe(false)
    await app.type('Address', NEW)
    expect(app.screen.has(FIRST)).toBe(true)
    expect([isOff('Save key'), isOff(TEST), isOff('Read and agree')]).toEqual([true, true, true])
  })

  it.each(['Save key', TEST])('a tap on "%s" that was already on its way does nothing, and asks for no PIN', async (label) => {
    const { app, service } = await start({ kv: ownKv(), ownKey: OWN_KEY })
    await openSettings(app)
    await app.advance(6 * 60_000)
    await app.type('API key', NEW_KEY)
    const tap = tapOnItsWay(label)
    await app.type('Address', NEW)
    await tap()
    await app.advance(1000)
    expect(pinIsUp(app)).toBe(false)
    expect(entry(app)).toEqual({ origin: ORIGIN, key: OWN_KEY })
    expect(service.asked).toEqual([])
  })

  it.each(['Save key', TEST])('an address that is typed while the PIN for "%s" is asked for stops it', async (label) => {
    const { app, service } = await start({ kv: ownKv(), ownKey: OWN_KEY })
    await openSettings(app)
    await app.advance(6 * 60_000)
    await app.type('API key', NEW_KEY)
    await app.press(label)
    expect(pinIsUp(app)).toBe(true)
    await typeBehind(NEW)
    await pinIfAsked(app)
    expect(entry(app)).toEqual({ origin: ORIGIN, key: OWN_KEY })
    expect(service.asked).toEqual([])
    expect(app.screen.has(FIRST)).toBe(true)
  })

  it('another address in the settings, which this screen has not heard of, gets and gives nothing', async () => {
    const { app, service } = await start({ kv: ownKv(), ownKey: OWN_KEY })
    await openSettings(app)
    await app.type('API key', NEW_KEY)
    changeBehindTheScreen(app)
    await app.press('Save key')
    await pinIfAsked(app)
    expect(entry(app)).toEqual({ origin: ORIGIN, key: OWN_KEY })
    expect(service.asked).toEqual([])
  })

  const openSheet = async (app: Fake['app']) => {
    await openSettings(app)
    await app.advance(6 * 60_000)
    await app.press('Read and agree')
  }
  it('nobody agrees while it is there: not before the PIN, and not after it', async () => {
    const { app } = await start({ kv: { ...ownKv(), 'ai.consent': '' } })
    await openSheet(app)
    await typeBehind(NEW)
    await app.press('Agree')
    await app.advance(1000)
    expect(pinIsUp(app)).toBe(false)
    expect(app.screen.has(FIRST)).toBe(true)
    expect(kv(app, 'ai.consent')).toBe('')

    await app.type('Address', BASE)
    await app.press('Read and agree')
    await app.press('Agree')
    await app.advance(1000)
    expect(pinIsUp(app)).toBe(true)
    await typeBehind(NEW)
    await pinIfAsked(app)
    expect(kv(app, 'ai.consent')).toBe('')
  })
})

describe('Plan my week', () => {
  const dishes = (count: number): Dish[] => Array.from({ length: count }, (_, i) => ({ title: `Dish ${String(i).padStart(2, '0')}` }))
  const planOf = () => Array.from(document.querySelectorAll('[aria-label]'), (e) => e.getAttribute('aria-label')!).filter((l) => l.startsWith('Swap ')).map((l) => l.slice(l.indexOf(', ') + 2))
  const openPlan = async (over: Parameters<typeof start>[0]) => {
    const started = await start({ recipes: dishes(20), ...over })
    await started.app.press('Meals tab')
    await started.app.press('Plan week')
    await started.app.advance(1000)
    return started
  }
  const oneOther = (before: string[]) => (body: ChatBody) => {
    const { recipes, fill } = dataOf(body)
    return chat({ choices: [{ ...fill[0], recipe: recipes.find((r) => !before.includes(r.title))!.alias }] })
  }

  it.each([
    ['OpenAI', { kv: openAiKv(), openAiKey: 'sk-proj-dummy-not-a-real-key-1111' }, 'Ask OpenAI', 'https://api.openai.com/v1/chat/completions'],
    ['an own address', { kv: ownKv(), ownKey: OWN_KEY }, 'Ask AI at ai.example.org', `${BASE}/chat/completions`],
    ['a computer at home without a key', { kv: ownKv(HOME) }, 'Ask AI at 192.168.1.20:11434', `${HOME}/chat/completions`],
  ])('is changed by %s, and the preview is the request', async (_name, over, button, url) => {
    const { app, service } = await openPlan(over)
    const before = planOf()
    service.answer = oneOther(before)
    await app.type('Your wish for this plan', 'one soup')
    await app.press('See exactly what is sent')
    await app.advance(1000)
    const shown = app.screen.getByText(/<wish>\s+one soup\s+<\/wish>/).textContent!
    await app.press(button)
    await pinIfAsked(app)
    await app.advance(1000)
    expect(service.asked).toHaveLength(1)
    expect(service.asked[0].url).toBe(url)
    expect(shown).toBe(bodyOf(service.asked[0]).messages.map((m) => m.content).join('\n\n'))
    expect(app.screen.has('1 meal was changed by AI.')).toBe(true)
    expect(planOf()).not.toEqual(before)
  })

  it('a service that does not know the schema costs one request and a clear word, and the next try is simpler', async () => {
    const { app, service } = await openPlan({ kv: ownKv() })
    const before = planOf()
    service.answer = () => refusal(400, 'This model does not support response format `json_schema`.')
    const ask = async () => {
      await app.press('Ask AI at ai.example.org')
      await pinIfAsked(app)
      await app.advance(1000)
    }
    await app.type('Your wish for this plan', 'one soup')
    await ask()
    expect(service.posts()).toHaveLength(1)
    expect(app.screen.has(`Your plan is unchanged. ${AI_ERRORS.form_refused}`)).toBe(true)
    expect(planOf()).toEqual(before)
    service.answer = oneOther(before)
    await ask()
    expect(service.posts().map((a) => bodyOf(a).response_format?.type)).toEqual(['json_schema', 'json_object'])
    expect(app.screen.has('1 meal was changed by AI.')).toBe(true)
  })

  it('nobody gets the request when another address was saved after the panel named this one', async () => {
    const { app, service } = await openPlan({ kv: ownKv() })
    await app.type('Your wish for this plan', 'one soup')
    changeBehindTheScreen(app)
    await app.press('Ask AI at ai.example.org')
    await pinIfAsked(app)
    await app.advance(1000)
    expect(app.screen.has('Your plan is unchanged. Who is asked has changed in the settings, so nothing was sent.')).toBe(true)
    expect(service.asked).toEqual([])
  })

  it('is not offered while no model is chosen', async () => {
    const { app } = await openPlan({ kv: { ...ownKv(), 'ai.model': '' } })
    expect(app.screen.has('Ask AI to change this plan')).toBe(false)
  })
})

describe('a new recipe', () => {
  const RECIPE = { title: 'Spinach omelette', description: 'A quick omelette. Serves 2.', ingredients: ['4 eggs', '2 cups spinach'], steps: ['Beat the eggs.', 'Cook the spinach with the eggs until set.'] }
  const openPanel = async (over: Parameters<typeof start>[0]) => {
    const started = await start({ settings: PEANUT, ...over })
    const { app } = started
    await app.navigate('/recipe/ideas')
    await app.press('Type')
    await app.type('Add an ingredient', 'eggs, spinach')
    await app.press('Show ideas')
    await app.advance(1000)
    await app.press('New recipe from these')
    return started
  }
  const write = async (app: Fake['app']) => {
    await app.press('Write a recipe')
    await pinIfAsked(app)
    await app.advance(1000)
  }

  it.each([
    ['OpenAI', { kv: openAiKv({ 'ai.source': 'provider' }), openAiKey: 'sk-proj-dummy-not-a-real-key-1111' }, 'Written by OpenAI.'],
    ['a computer at home', { kv: ownKv(HOME, { 'ai.source': 'provider' }) }, 'Written by AI at 192.168.1.20:11434.'],
  ])('from %s passes the same food check', async (_name, over, writtenBy) => {
    const { app, service } = await openPanel(over)
    expect(app.screen.has(writtenBy)).toBe(true)
    service.answer = () => chat({ ...RECIPE, ingredients: [...RECIPE.ingredients, '1 cup peanuts'] })
    await write(app)
    expect(service.posts()).toHaveLength(1)
    expect(document.body.textContent).not.toMatch(/omelette|1 cup peanuts/)
    expect(app.route().pathname).toBe('/recipe/ideas')
    service.answer = () => chat(RECIPE)
    await app.press('Try again')
    await pinIfAsked(app)
    await app.advance(1000)
    expect(app.route().pathname).toBe('/recipe/new')
  })

  it('nobody gets the request when another address was saved after the panel named this one', async () => {
    const { app, service } = await openPanel({ kv: ownKv(BASE, { 'ai.source': 'provider' }) })
    changeBehindTheScreen(app)
    await write(app)
    expect(app.screen.has('What writes new recipes has changed in the settings, so nothing was written.')).toBe(true)
    expect(service.asked).toEqual([])
  })

  it('asks for the consent for this host first, and Not now sends nothing', async () => {
    const { app, service } = await openPanel({ kv: { ...ownKv(BASE, { 'ai.source': 'provider' }), 'ai.consent': '' } })
    service.answer = () => chat(RECIPE)
    await app.press('Write a recipe')
    await app.advance(1000)
    expect(app.screen.has('Send recipe data to ai.example.org?')).toBe(true)
    await app.press('Not now')
    await app.advance(1000)
    expect(service.asked).toEqual([])
    await app.press('Write a recipe')
    await app.advance(1000)
    await app.press('Agree and send')
    await pinIfAsked(app)
    await app.advance(1000)
    expect(service.posts()).toHaveLength(1)
    expect(JSON.parse(kv(app, 'ai.consent')!)).toMatchObject({ provider: 'compatible', origin: ORIGIN })
    expect(app.route().pathname).toBe('/recipe/new')
  })
})
