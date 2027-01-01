/**
 * What every receiver has to do in the same way, whatever the form of its requests is: one table, run for each of them
 * (docs/specs/recipe-ideas.md, 13). The rules of the guard are in guard.test.ts, for the same table. What only one
 * format has is in anthropic.test.ts and openai-compatible.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({}))
const { createAiGuard } = await import('./guard')
const { AI_TIMEOUT_MS } = await import('./deadline')
const { promptFor } = await import('./payload')
const { CARD_ANSWER, FLYER, FLYER_ANSWER, FLYER_ITEMS, FOODS_ANSWER, PHOTO, PLAN, PLAN_ANSWER, RECIPE, RECIPE_ANSWER, SERVICES, fakeFetch, http, openGate } = await import('./testing/fakes')
const { TAGGED, base64Of } = await import('../testing/jpegs')
import type { AiErrorCode } from './errors'
import { providerOf, type AiResponse, type PlanPayload } from './types'

const USED = { inputTokens: 3500, outputTokens: 1500 }
const live = () => new AbortController().signal

describe.each(SERVICES)('$name', (service) => {
  const { to, model, key, urls } = service
  function open(answer: AiResponse | (() => Promise<AiResponse>)) {
    const { fetchImpl, sent } = fakeFetch(answer)
    const guard = createAiGuard({ fetchImpl, keys: { read: async () => key }, readGate: async () => openGate(to) })
    return { sent, guard, writer: guard.writer(to, model) }
  }
  function plan(answer: AiResponse | (() => Promise<AiResponse>), signal = live()) {
    const { sent, writer } = open(answer)
    return { sent, result: writer.generateJson('plan', PLAN, signal) }
  }

  describe('what is sent', () => {
    it('is one POST to its own address, without cookies, and a redirect is not followed', async () => {
      const { sent, result } = plan(service.answer(PLAN_ANSWER))
      expect(await result).toEqual({ ok: true, value: PLAN_ANSWER, usage: USED })
      expect(sent).toHaveLength(1)
      expect(sent[0].url).toBe(urls.answer)
      expect(sent[0].init).toMatchObject({ method: 'POST', redirect: 'manual', credentials: 'omit' })
      expect(sent[0].init.headers).toMatchObject({ 'cache-control': 'no-store', 'content-type': 'application/json' })
    })

    it('has the key in the one header and nowhere else, and no such header without a key', async () => {
      const { sent, result } = plan(service.answer(PLAN_ANSWER))
      await result
      const { Authorization, ...others } = sent[0].init.headers
      expect(Authorization).toBe(key === null ? undefined : `Bearer ${key}`)
      if (key !== null) expect(JSON.stringify([sent[0].url, others, sent[0].init.body])).not.toContain(key)
      if (key === null) expect(Object.keys(sent[0].init.headers).map((h) => h.toLowerCase())).not.toContain('authorization')
    })

    it('has the texts of the prompt and no others', async () => {
      const { writer, sent } = open(service.answer(RECIPE_ANSWER))
      expect(await writer.generateJson('recipe', RECIPE, live())).toMatchObject({ ok: true, value: RECIPE_ANSWER, usage: USED })
      const prompt = promptFor('recipe', RECIPE, providerOf(to))
      expect(service.texts(sent[0].init.body!)).toEqual([prompt.system, prompt.user])
      expect(JSON.parse(sent[0].init.body!)).toMatchObject({ model })
    })

    it('a photo that a parent approved, and no other', async () => {
      const { writer, sent } = open(service.answer(FOODS_ANSWER))
      expect(await writer.readPhoto!({ ...PHOTO, approved: false }, live())).toMatchObject({ code: 'photo_not_sendable' })
      expect(sent).toHaveLength(0)
      expect(await writer.readPhoto!(PHOTO, live())).toMatchObject({ ok: true, value: FOODS_ANSWER })
      expect(sent[0].init.body).toContain(PHOTO.jpegBase64)
      expect(sent).toHaveLength(1)
    })

    it('a document as its text or as one approved photo, and the answer is read strictly', async () => {
      const { writer, sent } = open(service.answer(FLYER_ANSWER))
      expect(await writer.generateJson('document', FLYER, live())).toMatchObject({ ok: true, value: FLYER_ITEMS, usage: USED })
      const prompt = promptFor('document', FLYER, providerOf(to))
      expect(service.texts(sent[0].init.body!)).toEqual([prompt.system, prompt.user])
      expect(await writer.readDocument!({ ...PHOTO, approved: false }, live())).toMatchObject({ code: 'photo_not_sendable' })
      expect(sent).toHaveLength(1)
      expect(await writer.readDocument!(PHOTO, live())).toMatchObject({ ok: true, value: FLYER_ITEMS })
      expect(sent[1].init.body!.split(PHOTO.jpegBase64)).toHaveLength(2)
      const wrong = open(service.answer({ items: FLYER_ANSWER.items, note: 'x' }))
      expect(await wrong.writer.generateJson('document', FLYER, live())).toMatchObject({ ok: false, code: 'invalid_answer' })
      expect(wrong.sent).toHaveLength(1)
    })

    it('all pages of a recipe in one request, and none when one page may not go', async () => {
      const { writer, sent } = open(service.answer(CARD_ANSWER))
      const tagged = { ...PHOTO, jpegBase64: base64Of(TAGGED) }
      for (const page of [{ ...PHOTO, approved: false }, tagged]) {
        expect(await writer.readRecipe!([PHOTO, page], live())).toMatchObject({ code: 'photo_not_sendable' })
      }
      expect(sent).toHaveLength(0)
      expect(await writer.readRecipe!([PHOTO, PHOTO], live())).toMatchObject({ ok: true, value: CARD_ANSWER })
      expect(sent).toHaveLength(1)
      expect(sent[0].init.body!.split(PHOTO.jpegBase64)).toHaveLength(3)
    })

    it.each<[string, number, string, AiErrorCode]>([
      ['does not take photos', 400, 'This model does not support image input', 'no_images'],
      ['takes fewer photos', 400, 'Too many images provided. This model supports up to 5 images', 'too_many_images'],
      ['finds the photo too large', 400, 'image exceeds 5 MB maximum', 'too_large'],
      ['finds the request too large', 413, 'x', 'too_large'],
    ])('nothing a second time when the service %s', async (_name, status, words, code) => {
      const { writer, sent } = open(service.error(status, words))
      expect(await writer.readRecipe!([PHOTO, PHOTO], live())).toMatchObject({ ok: false, code })
      expect(sent).toHaveLength(1)
      // The same words about a request without a photo mean something else.
      if (code !== 'too_large') expect(await writer.generateJson('plan', PLAN, live())).toMatchObject({ code: 'rejected' })
    })

    it('nothing when the payload may not be sent', async () => {
      const { writer, sent } = open(service.answer(PLAN_ANSWER))
      for (const bad of [{}, { ...PLAN, fill: [{ weekday: '2026-12-28', meal: 'dinner' }] }]) {
        expect(await writer.generateJson('plan', bad as unknown as PlanPayload, live())).toMatchObject({ code: 'not_prepared' })
      }
      for (const text of ['', ' \n ', 'word\n'.repeat(5000)]) expect(await writer.generateJson('document', { text }, live())).toMatchObject({ code: 'not_prepared' })
      expect(sent).toHaveLength(0)
    })
  })

  describe('an answer is used only when it is exactly valid, and nothing is sent twice', () => {
    const choice = PLAN_ANSWER.choices[0]
    it.each<[string, unknown]>([
      ['half a JSON', '{"choices":[{"weekday":"mon'],
      ['no text', ''],
      ['words', 'Here is your plan.'],
      ['a code fence around it', `\`\`\`json\n${JSON.stringify(PLAN_ANSWER)}\n\`\`\``],
      ['words before it', `Here you are: ${JSON.stringify(PLAN_ANSWER)}`],
      ['thoughts before it', `<think>soup</think>${JSON.stringify(PLAN_ANSWER)}`],
      ['words after it', `${JSON.stringify(PLAN_ANSWER)} Enjoy!`],
      ['the list alone', PLAN_ANSWER.choices],
      ['another name', { plan: PLAN_ANSWER.choices }],
      ['a field too many', { ...PLAN_ANSWER, note: 'x' }],
      ['a field too many in a choice', { choices: [{ ...choice, title: 'x' }] }],
      ['a missing field', { choices: [{ weekday: 'monday', meal: 'dinner' }] }],
      ['a recipe that does not exist', { choices: [{ ...choice, recipe: 'r61' }] }],
      ['a title instead of an alias', { choices: [{ ...choice, recipe: 'Tomato soup' }] }],
      ['empty fields', { choices: [{ weekday: '', meal: '', recipe: '' }] }],
      ['the schema itself', { type: 'object', properties: { choices: { type: 'array' } } }],
      ['null', null],
    ])('%s', async (_name, answer) => {
      const { sent, result } = plan(service.answer(answer))
      expect(await result).toMatchObject({ ok: false, code: 'invalid_answer', usage: USED })
      expect(sent).toHaveLength(1)
    })

    it.each<[string, AiResponse, AiErrorCode]>([
      ['cut off', service.cutOff(PLAN_ANSWER), 'too_long'],
      ['refused', service.refused(PLAN_ANSWER), 'refused'],
      ['ended in a way that nobody knows', service.odd(PLAN_ANSWER), 'invalid_answer'],
      ['without a text', service.textless(), 'invalid_answer'],
    ])('valid JSON of an answer that was %s', async (_name, answer, code) => {
      const { sent, result } = plan(answer)
      expect(await result).toMatchObject({ ok: false, code, usage: USED })
      expect(sent).toHaveLength(1)
    })

    it('is used without the number of tokens too', async () => {
      expect(await plan(service.uncounted(PLAN_ANSWER)).result).toEqual({ ok: true, value: PLAN_ANSWER, usage: null })
    })

    it('a body that is not JSON, or far too long', async () => {
      expect(await plan(http(200, 'hello')).result).toMatchObject({ code: 'invalid_answer' })
      const long = `${await service.answer(PLAN_ANSWER).text()}${' '.repeat(2_000_001)}`
      expect(await plan(http(200, long)).result).toMatchObject({ code: 'invalid_answer' })
    })
  })

  describe('every failure is one of the closed list, and nothing is sent twice', () => {
    it.each<[string, AiResponse, AiErrorCode]>([
      ['400', service.error(400), 'rejected'],
      ['401', service.error(401), key === null ? 'key_needed' : 'key_refused'],
      ['402', service.error(402), 'no_credit'],
      ['403', service.error(403), key === null ? 'key_needed' : 'key_refused'],
      ['404, a model that is gone', service.error(404), 'rejected'],
      ['429', service.error(429), 'busy'],
      ['500', service.error(500), 'provider_problem'],
      ['502 with a page instead of JSON', http(502, '<html>bad gateway</html>'), 'provider_problem'],
      ['503', service.error(503), 'busy'],
      ['504', service.error(504), 'timeout'],
      ['529', service.error(529), 'busy'],
      ['a redirect', http(302, ''), 'provider_problem'],
      ['a permanent redirect', http(308, ''), 'provider_problem'],
      ['a redirect the platform followed', { ...service.answer(PLAN_ANSWER), redirected: true }, 'provider_problem'],
      ['an answer from another host', { ...service.answer(PLAN_ANSWER), url: `${new URL(urls.answer).origin}.evil.example/v1` }, 'provider_problem'],
      ['an answer from another port', { ...service.answer(PLAN_ANSWER), url: `${new URL(urls.answer).protocol}//${new URL(urls.answer).hostname}:9/v1` }, 'provider_problem'],
      ['204', http(204, ''), 'provider_problem'],
    ])('%s', async (_name, answer, code) => {
      const { sent, result } = plan(answer)
      expect(await result).toMatchObject({ ok: false, code, usage: null })
      expect(sent).toHaveLength(1)
    })

    it('an answer from its own address is fine', async () => {
      expect(await plan({ ...service.answer(PLAN_ANSWER), url: urls.answer, redirected: false }).result).toMatchObject({ ok: true })
    })

    it('no connection', async () => {
      const { sent, result } = plan(() => Promise.reject(new Error('The Internet connection appears to be offline.')))
      expect(await result).toMatchObject({ code: typeof to !== 'string' && to.local ? 'home_not_reached' : 'no_internet' })
      expect(sent).toHaveLength(1)
    })
  })

  describe('time and Cancel', () => {
    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())
    const never = () => new Promise<never>(() => undefined)

    it.each<[string, () => Promise<AiResponse>]>([
      ['no answer at all', never],
      ['a body that never ends', async () => ({ status: 200, text: never })],
    ])('gives up after 60 seconds: %s', async (_name, answer) => {
      const { sent, result } = plan(answer)
      await vi.advanceTimersByTimeAsync(AI_TIMEOUT_MS)
      expect(await result).toMatchObject({ code: 'timeout' })
      expect(sent[0].init.signal.aborted).toBe(true)
    })

    it('ends at once on Cancel, and cancels the native request', async () => {
      const c = new AbortController()
      const { sent, result } = plan(never, c.signal)
      await vi.advanceTimersByTimeAsync(0)
      expect(sent).toHaveLength(1)
      c.abort()
      expect(await result).toMatchObject({ code: 'cancelled' })
      expect(sent[0].init.signal.aborted).toBe(true)
    })
  })

  describe('the models', () => {
    it('come from its own address, with one free GET that has no body', async () => {
      const { sent, guard } = open(service.models([model, 'bad id\r\nx: y']))
      expect(await guard.listModels(to, live())).toMatchObject({ ok: true, value: [{ id: model }], usage: null })
      expect(sent).toHaveLength(1)
      expect(sent[0]).toMatchObject({ url: urls.models, init: { method: 'GET', redirect: 'manual', credentials: 'omit' } })
      expect(sent[0].init.body).toBeUndefined()
    })

    it('are a failure when there is no list', async () => {
      const { guard } = open(http(200, { data: 'x' }))
      expect(await guard.listModels(to, live())).toMatchObject({ code: typeof to === 'string' ? 'invalid_answer' : 'no_model_list' })
    })
  })
})
