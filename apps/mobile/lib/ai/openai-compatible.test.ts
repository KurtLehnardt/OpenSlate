/** What only the OpenAI format has. What it has in common with Anthropic is in contract.test.ts and guard.test.ts. */
import { afterEach, describe, expect, it } from 'vitest'
import { startDeadline, type Deadline } from './deadline'
import type { AiErrorCode } from './errors'
import { OPENAI_MAX_TOKENS, OWN_MAX_TOKENS, openAiJson, openAiModels, openAiPhotos, type OpenAiAccess } from './openai-compatible'
import { SCHEMAS } from './schemas'
import { HOME, OWN, PHOTO, PLAN, PLAN_ANSWER, RECIPE, RECIPE_ANSWER, CARD_ANSWER, FOODS_ANSWER, completion, fakeFetch, http, openAiError } from './testing/fakes'
import { isModelName, type AiResponse, type AnswerForm } from './types'

const deadlines: Deadline[] = []
afterEach(() => deadlines.splice(0).forEach((d) => d.end()))

function access(answer: AiResponse, over: Partial<OpenAiAccess> = {}) {
  const { fetchImpl, sent } = fakeFetch(answer)
  const deadline = startDeadline(new AbortController().signal)
  deadlines.push(deadline)
  return { sent, a: { fetchImpl, deadline, to: OWN, key: 'a-key', form: 'schema', ...over } satisfies OpenAiAccess }
}
async function plan(answer: AiResponse, over: Partial<OpenAiAccess> = {}) {
  const { sent, a } = access(answer, over)
  const result = await openAiJson(a, 'a-model', 'plan', PLAN)
  return { sent, result, body: sent[0]?.init.body === undefined ? null : (JSON.parse(sent[0].init.body) as Record<string, unknown>) }
}

describe('what is sent', () => {
  it('to OpenAI: the strict schema, the newer limit, and nothing is stored there', async () => {
    // A remembered simpler form is for an own address only.
    const { body, sent } = await plan(completion(PLAN_ANSWER), { to: 'openai', form: 'text' })
    expect(sent[0].url).toBe('https://api.openai.com/v1/chat/completions')
    expect(Object.keys(body!).sort()).toEqual(['max_completion_tokens', 'messages', 'model', 'response_format', 'store'])
    expect(body).toMatchObject({
      max_completion_tokens: OPENAI_MAX_TOKENS.plan,
      store: false,
      response_format: { type: 'json_schema', json_schema: { name: 'plan', strict: true, schema: SCHEMAS.plan } },
    })
    expect(JSON.stringify(body!.messages)).not.toContain('no code fence')
  })

  it.each<[AnswerForm, unknown]>([
    ['schema', { type: 'json_schema', json_schema: { name: 'plan', strict: true, schema: SCHEMAS.plan } }],
    ['json', { type: 'json_object' }],
    ['text', undefined],
  ])('to an own address in the form %s: only what every service knows, and the form in words each time', async (form, responseFormat) => {
    const { body, result } = await plan(completion(PLAN_ANSWER), { form })
    expect(result).toMatchObject({ ok: true, value: PLAN_ANSWER })
    expect(Object.keys(body!).sort()).toEqual(['max_tokens', 'messages', 'model', ...(responseFormat ? ['response_format'] : [])])
    expect(body!.max_tokens).toBe(OWN_MAX_TOKENS.plan)
    expect(body!.response_format).toEqual(responseFormat)
    const [system, user] = body!.messages as Array<{ role: string; content: string }>
    expect([system.role, user.role]).toEqual(['system', 'user'])
    expect(system.content).toMatch(/Answer with one JSON object and nothing else/)
    expect(system.content).toContain(JSON.stringify(PLAN_ANSWER))
  })

  it('names the form of a recipe and of a photo too', async () => {
    const recipe = access(completion(RECIPE_ANSWER))
    expect(await openAiJson(recipe.a, 'a-model', 'recipe', RECIPE)).toMatchObject({ ok: true })
    expect(recipe.sent[0].init.body).toContain('{\\"title\\":\\"text\\",\\"description\\":\\"text\\",\\"ingredients\\":')
    const photo = access(completion(FOODS_ANSWER))
    expect(await openAiPhotos(photo.a, 'a-model', 'photo', [PHOTO])).toMatchObject({ ok: true, value: FOODS_ANSWER })
    const [message] = (JSON.parse(photo.sent[0].init.body!) as { messages: Array<{ content: Array<Record<string, unknown>> }> }).messages
    expect(message.content[0]).toEqual({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${PHOTO.jpegBase64}` } })
    expect(message.content[1].text).toContain('{"foods":["text","text"],"maybe":["text"]}')
  })

  it('the pages of a recipe in one message, each after its number, and the form in words', async () => {
    const { a, sent } = access(completion(CARD_ANSWER))
    expect(await openAiPhotos(a, 'a-model', 'recipe_photo', [PHOTO, PHOTO, PHOTO])).toMatchObject({ ok: true, value: CARD_ANSWER })
    expect(sent).toHaveLength(1)
    const { messages, max_tokens } = JSON.parse(sent[0].init.body!) as { max_tokens: number; messages: Array<{ content: Array<{ type: string; text?: string }> }> }
    expect(messages).toHaveLength(1)
    expect(messages[0].content.map((b) => (b.type === 'text' ? b.text!.slice(0, 7) : b.type))).toEqual(['Page 1:', 'image_url', 'Page 2:', 'image_url', 'Page 3:', 'image_url', 'Copy th'])
    expect(messages[0].content.at(-1)!.text).toContain('{"title":"text","description":"text","ingredients":["text","text"],"steps":["text","text"]}')
    expect(max_tokens).toBe(OWN_MAX_TOKENS.recipe_photo)
  })

  it.each([
    ['a public address without encryption', { ...OWN, base: 'http://ai.example.org/v1', origin: 'http://ai.example.org' }],
    ['the parts of two addresses', { ...OWN, base: 'https://evil.example/v1' }],
    ['an address with a user name', { ...OWN, base: 'https://x@ai.example.org/v1' }],
    ['an address that would be written differently', { ...OWN, base: 'https://ai.example.org/v1/' }],
  ])('nothing to %s, whoever hands it over', async (_name, to) => {
    const { sent, result } = await plan(completion(PLAN_ANSWER), { to })
    expect(result).toMatchObject({ code: 'not_allowed' })
    expect(sent).toHaveLength(0)
    const models = access(completion({}), { to })
    expect(await openAiModels(models.a)).toMatchObject({ code: 'not_allowed' })
    expect(models.sent).toHaveLength(0)
  })
})

describe('a service that does not know the form', () => {
  const UNKNOWN: Array<[string, AiResponse]> = [
    ['Groq, a model without schemas', openAiError(400, 'This model does not support response format `json_schema`.')],
    ['a validation of FastAPI', http(422, { detail: [{ loc: ['body', 'response_format'], msg: 'extra fields not permitted' }] })],
    ['a plain text', http(400, 'unknown field: response_format')],
    ['structured outputs in words', openAiError(400, 'Structured outputs are not available for this model')],
  ]
  it.each(UNKNOWN)('says so, and one request was made: %s', async (_name, answer) => {
    for (const form of ['schema', 'json'] as const) {
      const { sent, result } = await plan(answer, { form })
      expect(result).toMatchObject({ code: 'form_refused', usage: null })
      expect(sent).toHaveLength(1)
    }
    // There is nothing simpler than words, and OpenAI knows the schema.
    expect((await plan(answer, { form: 'text' })).result).toMatchObject({ code: 'rejected' })
    expect((await plan(answer, { to: 'openai' })).result).toMatchObject({ code: 'rejected' })
  })

  it.each([
    openAiError(400, 'Generated JSON does not match the expected schema. Please adjust your prompt. See `response_format`.'),
    openAiError(400, "Failed to generate JSON for response_format. See 'failed_generation'."),
    openAiError(400, 'x response_format', 'json_validate_failed'),
  ])('is not a model that did not keep to it: that answer was made and thrown away', async (answer) => {
    expect((await plan(answer)).result).toMatchObject({ code: 'invalid_answer' })
  })
})

describe('the failures', () => {
  it.each<[string, AiResponse, AiErrorCode]>([
    ['no credit', openAiError(429, 'x', 'credit_balance_exhausted'), 'no_credit'],
    ['an old name for it', openAiError(429, 'x', null, 'insufficient_quota'), 'no_credit'],
    ['the limit of the project', openAiError(429, 'x', 'project_spend_limit_exceeded'), 'no_credit'],
    ['the limit of the organization', openAiError(429, 'x', 'organization_usage_limit_exceeded'), 'no_credit'],
    ['the limit of the key', openAiError(429, 'x', 'api_key_spend_limit_exceeded'), 'no_credit'],
    ['too many requests', openAiError(429, 'x', 'rate_limit_exceeded'), 'busy'],
    ['too many tokens for a free plan', openAiError(413, 'Request too large for model on tokens per minute (TPM): Limit 8000, Requested 9000'), 'too_large'],
    ['more than the model can read', openAiError(400, 'x', 'context_length_exceeded'), 'too_large'],
    ['the same in words', openAiError(400, "This model's maximum context length is 4096 tokens."), 'too_large'],
    ['no capacity at Groq', openAiError(498), 'busy'],
    ['a model that is not there', openAiError(404, 'x', 'model_not_found'), 'rejected'],
    ['a content filter', completion(PLAN_ANSWER, { choice: { finish_reason: 'content_filter' } }), 'refused'],
    ['a tool call', completion(PLAN_ANSWER, { choice: { finish_reason: 'tool_calls' } }), 'invalid_answer'],
    ['no reason for the end', completion(PLAN_ANSWER, { choice: { finish_reason: null } }), 'invalid_answer'],
    ['no choice', completion(PLAN_ANSWER, { body: { choices: [] } }), 'invalid_answer'],
    ['choices that are no list', completion(PLAN_ANSWER, { body: { choices: null } }), 'invalid_answer'],
    ['an error with status 200', http(200, { error: { message: 'x' } }), 'invalid_answer'],
  ])('%s', async (_name, answer, code) => {
    const { sent, result } = await plan(answer)
    expect(result).toMatchObject({ ok: false, code })
    expect(sent).toHaveLength(1)
  })

  it.each([undefined, null, {}, { prompt_tokens: 1 }, { prompt_tokens: '1', completion_tokens: '2' }, { prompt_tokens: -1, completion_tokens: 2 }])('counts no tokens for the usage %j, and keeps the answer', async (usage) => {
    expect((await plan(completion(PLAN_ANSWER, { body: { usage } }))).result).toEqual({ ok: true, value: PLAN_ANSWER, usage: null })
  })
})

describe('the models', () => {
  const ids = async (data: unknown, over: Partial<OpenAiAccess> = {}) => {
    const { a } = access(http(200, { object: 'list', data }), over)
    const r = await openAiModels(a)
    return r.ok ? r.value.map((m) => m.id) : r.code
  }
  const all = (...names: unknown[]) => names.map((id) => ({ id }))

  it('of an own address are all shown, each once, but for names that cannot be sent and models that are switched off', async () => {
    expect(await ids([...all('openai/gpt-oss-120b', 'llama3.2:3b', 'llama3.2:3b', 'a b', '<b>', 7), { id: 'old', active: false }, { id: 'new', active: true }, null])).toEqual(['llama3.2:3b', 'new', 'openai/gpt-oss-120b'])
    expect(await ids(null)).toEqual([])
    expect(await ids('x')).toBe('no_model_list')
  })

  it('of an own address read photos when the list says so, and nobody knows when it says nothing', async () => {
    const { a } = access(
      http(200, {
        data: [
          { id: 'a', architecture: { input_modalities: ['text', 'image'] } },
          { id: 'b', architecture: { input_modalities: ['text'] } },
          { id: 'c', capabilities: { vision: true } },
          { id: 'd', capabilities: { vision: false } },
          { id: 'e-vision' },
          { id: 'f', architecture: { input_modalities: 'image' }, capabilities: ['vision'] },
        ],
      })
    )
    const r = await openAiModels(a)
    expect(r.ok && r.value.map((m) => m.images)).toEqual(['yes', 'no', 'yes', 'no', 'unknown', 'unknown'])
  })

  it('of OpenAI all read photos, but for the small ones of the first years', async () => {
    const { a } = access(http(200, { data: all('gpt-6.2-sol', 'o3', 'o3-mini', 'o4-mini') }), { to: 'openai' })
    const r = await openAiModels(a)
    expect(r.ok && r.value.map((m) => [m.id, m.images])).toEqual([['gpt-6.2-sol', 'yes'], ['o3', 'yes'], ['o3-mini', 'no'], ['o4-mini', 'yes']])
  })

  it('of OpenAI are those that can answer with a schema', async () => {
    const wanted = ['ft:gpt-4o-mini:family', 'gpt-4.1', 'gpt-4o', 'gpt-4o-mini', 'gpt-5-mini', 'gpt-6-luna', 'gpt-6.2-sol', 'gpt-10', 'o3', 'o4-mini']
    const others = ['gpt-4', 'gpt-4-turbo', 'gpt-3.5-turbo', 'gpt-4o-audio-preview', 'gpt-realtime', 'gpt-4o-transcribe', 'gpt-4o-mini-tts', 'gpt-image-2', 'text-embedding-3-large', 'whisper-1', 'dall-e-3', 'omni-moderation-latest', 'sora-2', 'gpt-5-codex', 'gpt-4o-search-preview', 'o3-deep-research', 'babbage-002']
    expect(await ids(all(...wanted, ...others), { to: 'openai' })).toEqual([...wanted].sort())
  })

  it.each([404, 405, 501])('no list at an own address (%i) is no reason to doubt the model', async (status) => {
    expect(await openAiModels(access(openAiError(status)).a)).toMatchObject({ code: 'no_model_list' })
    expect(await openAiModels(access(openAiError(status), { to: 'openai' }).a)).not.toMatchObject({ code: 'no_model_list' })
  })

  it('a wrong key, and a key that is missing', async () => {
    expect(await openAiModels(access(openAiError(401)).a)).toMatchObject({ code: 'key_refused' })
    expect(await openAiModels(access(openAiError(401), { key: null, to: HOME }).a)).toMatchObject({ code: 'key_needed' })
  })

  it('knows the form of a model name', () => {
    expect(['gpt-6.2-sol', 'openai/gpt-oss-120b', 'llama3.2:3b', 'Qwen/Qwen3-8B', 'model@latest', '@cf/meta/llama-4-scout', '@' + 'a'.repeat(199)].every(isModelName)).toBe(true)
    expect(['', ' x', 'a b', 'x\n', '../x', '"x"', 'a'.repeat(201), '@' + 'a'.repeat(200), '@', '@@cf/x', '@/x', undefined].some(isModelName)).toBe(false)
  })
})
