import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_TOKENS, anthropicJson, anthropicModels, anthropicPhotos, isModelId } from './anthropic'
import { AI_TIMEOUT_MS, startDeadline, type Deadline } from './deadline'
import type { AiErrorCode } from './errors'
import { photoPrompt } from './payload'
import { SCHEMAS } from './schemas'
import { CARD_ANSWER, DUMMY_KEY, FOODS_ANSWER, PHOTO, PLAN, PLAN_ANSWER, RECIPE, RECIPE_ANSWER, apiError, fakeFetch, http, message } from './testing/fakes'
import type { AnthropicAccess } from './anthropic'
import type { AiFetch, AiResponse, PlanPayload } from './types'

const MODEL = 'claude-opus-5-6'
const live = () => new AbortController().signal
const deadlines: Deadline[] = []
/** What the guard would hand over. */
function access(fetchImpl: AiFetch, signal = live()): AnthropicAccess {
  const deadline = startDeadline(signal)
  deadlines.push(deadline)
  return { fetchImpl, key: DUMMY_KEY, deadline }
}
afterEach(() => deadlines.splice(0).forEach((d) => d.end()))
const USED = { inputTokens: 3500, outputTokens: 1500 }

function plan(answer: AiResponse | (() => Promise<AiResponse>), signal = live()) {
  const f = fakeFetch(answer)
  return { sent: f.sent, result: anthropicJson(access(f.fetchImpl, signal), MODEL, 'plan', PLAN) }
}

describe('what is sent', () => {
  it('is one POST to the Messages API, with the documented headers and no others', async () => {
    const { sent, result } = plan(message(PLAN_ANSWER))
    expect(await result).toEqual({ ok: true, value: PLAN_ANSWER, usage: USED })
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toBe('https://api.anthropic.com/v1/messages')
    expect(sent[0].init).toMatchObject({ method: 'POST', redirect: 'manual', credentials: 'omit' })
    expect(sent[0].init.headers).toEqual({
      Authorization: `Bearer ${DUMMY_KEY}`,
      'anthropic-version': '2026-10-21',
      'cache-control': 'no-store',
      'content-type': 'application/json',
    })
  })

  it('has the model, the limit, the prompt and the fixed schema, and no key', async () => {
    const { sent, result } = plan(message(PLAN_ANSWER))
    await result
    const body = JSON.parse(sent[0].init.body!)
    expect(Object.keys(body).sort()).toEqual(['max_tokens', 'messages', 'model', 'output_config', 'system'])
    expect(body).toMatchObject({ model: MODEL, max_tokens: MAX_TOKENS.plan, output_config: { format: { type: 'json_schema', schema: SCHEMAS.plan } } })
    expect(body.messages).toEqual([{ role: 'user', content: expect.stringContaining('Tomato soup') }])
    expect(sent[0].init.body).not.toContain(DUMMY_KEY)
  })

  it('writes a recipe with its own schema', async () => {
    const f = fakeFetch(message(RECIPE_ANSWER))
    const r = await anthropicJson(access(f.fetchImpl), MODEL, 'recipe', RECIPE)
    expect(r).toMatchObject({ ok: true, value: RECIPE_ANSWER })
    expect(JSON.parse(f.sent[0].init.body!).output_config.format.schema).toEqual(SCHEMAS.recipe)
  })

  it('sends a photo as a JPEG before the question', async () => {
    const f = fakeFetch(message(FOODS_ANSWER))
    expect(await anthropicPhotos(access(f.fetchImpl), MODEL, 'photo', [PHOTO])).toMatchObject({ ok: true, value: FOODS_ANSWER })
    const [image, question] = JSON.parse(f.sent[0].init.body!).messages[0].content
    expect(image).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: PHOTO.jpegBase64 } })
    expect(question.type).toBe('text')
  })

  it('sends the pages of a recipe in one message, each after its number', async () => {
    const f = fakeFetch(message(CARD_ANSWER))
    expect(await anthropicPhotos(access(f.fetchImpl), MODEL, 'recipe_photo', [PHOTO, PHOTO])).toMatchObject({ ok: true, value: CARD_ANSWER })
    expect(f.sent).toHaveLength(1)
    const body = JSON.parse(f.sent[0].init.body!)
    expect(body.messages).toHaveLength(1)
    expect(body.messages[0].content.map((b: { type: string; text?: string }) => b.text ?? b.type)).toEqual(['Page 1:', 'image', 'Page 2:', 'image', photoPrompt('recipe_photo', 'anthropic')])
    expect(body.output_config.format.schema).toEqual(SCHEMAS.recipe_photo)
  })

  it('does not send a photo nobody approved', async () => {
    const f = fakeFetch(message(FOODS_ANSWER))
    expect(await anthropicPhotos(access(f.fetchImpl), MODEL, 'photo', [{ ...PHOTO, approved: false }])).toMatchObject({ code: 'photo_not_sendable' })
    expect(f.sent).toHaveLength(0)
  })
})

describe('every failure is one of the closed list, and nothing is sent twice', () => {
  it.each<[string, AiResponse, AiErrorCode]>([
    ['400', apiError(400, 'invalid_request_error'), 'rejected'],
    ['400 with a spending limit the family set', apiError(400, 'invalid_request_error', 'You have reached your specified API usage limits. You will regain access on 2027-01-01.'), 'no_credit'],
    ['400 with a spending limit of the workspace', apiError(400, 'invalid_request_error', 'You have reached your specified workspace API usage limits.'), 'no_credit'],
    ['400 with an empty balance', apiError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'), 'no_credit'],
    ['400 with a key of no workspace', apiError(400, 'invalid_request_error', 'This API key is not scoped to a workspace.'), 'key_refused'],
    ['400 with an organization on hold', apiError(400, 'invalid_request_error', 'x', 'organization_on_hold'), 'key_refused'],
    ['401', apiError(401, 'authentication_error'), 'key_refused'],
    ['402', apiError(402, 'billing_error'), 'no_credit'],
    ['403', apiError(403, 'permission_error'), 'key_refused'],
    ['404, a model that is gone', apiError(404, 'not_found_error'), 'rejected'],
    ['413', apiError(413, 'request_too_large'), 'rejected'],
    ['429', apiError(429, 'rate_limit_error'), 'busy'],
    ['429 while schemas are compiled', apiError(429, 'rate_limit_error', 'x', 'schema_compilation_rate_limit_exceeded'), 'busy'],
    ['429 with the limit of the tier', apiError(429, 'rate_limit_error', 'x', 'enforced_spend_limit_reached'), 'no_credit'],
    ['429 with the limit of the contract', apiError(429, 'rate_limit_error', 'x', 'contract_spend_limit_reached'), 'no_credit'],
    ['500', apiError(500, 'api_error'), 'provider_problem'],
    ['502 with a page instead of JSON', http(502, '<html>bad gateway</html>'), 'provider_problem'],
    ['503', apiError(503, 'api_error'), 'busy'],
    ['504', apiError(504, 'timeout_error'), 'timeout'],
    ['529', apiError(529, 'overloaded_error'), 'busy'],
    ['a redirect', http(302, ''), 'provider_problem'],
    ['a permanent redirect', http(308, ''), 'provider_problem'],
    ['a redirect the platform followed', { ...message(PLAN_ANSWER), redirected: true }, 'provider_problem'],
    ['an answer from another address', { ...message(PLAN_ANSWER), url: 'https://api.anthropic.com.evil.example/v1/messages' }, 'provider_problem'],
    ['204', http(204, ''), 'provider_problem'],
  ])('%s', async (_name, answer, code) => {
    const { sent, result } = plan(answer)
    expect(await result).toMatchObject({ ok: false, code, usage: null })
    expect(sent).toHaveLength(1)
  })

  it.each<[string, AiResponse, AiErrorCode]>([
    ['a refusal', message('I cannot help with that.', { stop_reason: 'refusal' }), 'refused'],
    ['a refusal with valid JSON', message(PLAN_ANSWER, { stop_reason: 'refusal' }), 'refused'],
    ['an answer that was cut off', message(PLAN_ANSWER, { stop_reason: 'max_tokens' }), 'too_long'],
    ['a full context window', message(PLAN_ANSWER, { stop_reason: 'model_context_window_exceeded' }), 'too_long'],
    ['a schema that was not kept', message(PLAN_ANSWER, { stop_reason: 'schema_enforcement_failed' }), 'invalid_answer'],
    ['a stop reason nobody knows', message(PLAN_ANSWER, { stop_reason: 'something_new' }), 'invalid_answer'],
    ['no stop reason', message(PLAN_ANSWER, { stop_reason: null }), 'invalid_answer'],
    ['no text', message(PLAN_ANSWER, { content: [] }), 'invalid_answer'],
    ['content that is not a list', message(PLAN_ANSWER, { content: 'x' }), 'invalid_answer'],
    ['half a JSON', message('{"choices":[{"weekday":"mon'), 'invalid_answer'],
    ['empty fields', message({ choices: [{ weekday: '', meal: '', recipe: '' }] }), 'invalid_answer'],
  ])('%s, with the tokens it cost', async (_name, answer, code) => {
    const { sent, result } = plan(answer)
    expect(await result).toMatchObject({ ok: false, code, usage: USED })
    expect(sent).toHaveLength(1)
  })

  it('a body that is not JSON, or far too long', async () => {
    expect(await plan(http(200, 'hello')).result).toMatchObject({ code: 'invalid_answer' })
    expect(await plan(message(PLAN_ANSWER, { padding: 'x'.repeat(2_000_001) })).result).toMatchObject({ code: 'invalid_answer' })
  })

  it('reads the last text block, not the first', async () => {
    const content = [{ type: 'text', text: '{"choices":[]}' }, { type: 'text', text: JSON.stringify(PLAN_ANSWER) }]
    expect(await plan(message(PLAN_ANSWER, { content })).result).toMatchObject({ ok: true, value: PLAN_ANSWER })
  })

  it('a payload that may not be sent is not blamed on the provider', async () => {
    const f = fakeFetch(message(PLAN_ANSWER))
    for (const bad of [{}, { ...PLAN, fill: [{ weekday: '2026-12-28', meal: 'dinner' }] }]) {
      expect(await anthropicJson(access(f.fetchImpl), MODEL, 'plan', bad as unknown as PlanPayload)).toMatchObject({ code: 'not_prepared' })
    }
    expect(f.sent).toHaveLength(0)
  })

  it('no connection', async () => {
    const { sent, result } = plan(() => Promise.reject(new Error('The Internet connection appears to be offline.')))
    expect(await result).toMatchObject({ code: 'no_internet' })
    expect(sent).toHaveLength(1)
  })
})

describe('time and Cancel', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const never = () => new Promise<never>(() => undefined)

  it.each<[string, () => Promise<AiResponse>]>([
    ['no answer at all', never],
    // expo/fetch does this when the connection breaks after the headers.
    ['a body that never ends', async () => ({ status: 200, text: never })],
  ])('gives up after 60 seconds: %s', async (_name, answer) => {
    const { sent, result } = plan(answer)
    let done = false
    void result.then(() => (done = true))
    await vi.advanceTimersByTimeAsync(AI_TIMEOUT_MS - 1)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toMatchObject({ code: 'timeout' })
    expect(sent[0].init.signal.aborted).toBe(true)
    expect(AI_TIMEOUT_MS).toBe(60_000)
  })

  it('ends at once on Cancel, and cancels the native request', async () => {
    const c = new AbortController()
    const { sent, result } = plan(never, c.signal)
    c.abort()
    expect(await result).toMatchObject({ code: 'cancelled' })
    expect(sent[0].init.signal.aborted).toBe(true)
  })

  it('throws away an answer that comes after Cancel', async () => {
    const c = new AbortController()
    const { result } = plan(async () => {
      c.abort()
      return message(PLAN_ANSWER)
    }, c.signal)
    expect(await result).toMatchObject({ ok: false, code: 'cancelled' })
  })

  it('sends nothing when it was cancelled before', async () => {
    const { sent, result } = plan(message(PLAN_ANSWER), AbortSignal.abort())
    expect(await result).toMatchObject({ code: 'cancelled' })
    expect(sent).toHaveLength(0)
  })
})

describe('the models', () => {
  const model = (id: string, over = {}) => ({ type: 'model', id, display_name: 'Claude', capabilities: { structured_outputs: { supported: true }, image_input: { supported: true } }, ...over })
  const list = (data: unknown) => {
    const f = fakeFetch(http(200, { data, has_more: false }))
    return { sent: f.sent, result: anthropicModels(access(f.fetchImpl)) }
  }

  it('come from the API, only those that can answer in JSON', async () => {
    const { sent, result } = list([
      model('claude-opus-5-6', { display_name: 'Claude Opus 5.6' }),
      model('old', { capabilities: { structured_outputs: { supported: false } } }),
      model('blind', { capabilities: { structured_outputs: { supported: true } } }),
      model('bad id\r\nx: y'),
      null,
    ])
    expect(await result).toMatchObject({
      ok: true,
      value: [
        { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', images: 'yes' },
        { id: 'blind', name: 'Claude', images: 'no' },
      ],
    })
    expect(sent[0]).toMatchObject({ url: 'https://api.anthropic.com/v1/models?limit=1000', init: { method: 'GET' } })
    expect(sent[0].init.body).toBeUndefined()
  })

  it('is a failure when there is no list', async () => {
    expect(await list('x').result).toMatchObject({ code: 'invalid_answer' })
  })

  it('knows the form of a model id', () => {
    expect(['claude-haiku-5-5', 'claude-opus-4-5-20251101'].every(isModelId)).toBe(true)
    expect(['', '../x', 'a b', 'A', 'a'.repeat(101), undefined].some(isModelId)).toBe(false)
  })
})
