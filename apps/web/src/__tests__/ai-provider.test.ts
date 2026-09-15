import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/**
 * The pluggable AI provider: request shaping on both transports, response
 * parsing on the unreliable one, usage mapping, and the zero-price path into
 * billing.
 *
 * The load-bearing test in this file is the FIRST one. `AI_PROVIDER` defaults
 * to `anthropic`, and the contract of this change is that a deployment which
 * sets none of the new variables sends byte-identical requests to the ones it
 * sent before. So rather than asserting "roughly the right fields", it asserts
 * the exact key set of the object handed to `messages.create` — because the two
 * ways to break the default path are both additive:
 *
 *   - dropping `thinking: { type: 'disabled' }`, after which Sonnet 5 runs
 *     adaptive thinking, emits a thinking block first, and bills reasoning at
 *     output rates on every call in the app; and
 *   - leaking `jsonSchema` or `response_format` through to an API that has
 *     neither, which is a 400 on every call.
 *
 * Neither would be caught by a test that only checks the fields it expects to
 * be present.
 */

const anthropicCreate = vi.fn()
const anthropicCtorArgs: unknown[] = []

vi.mock('@anthropic-ai/sdk', () => ({
  default: class MockAnthropic {
    messages = { create: anthropicCreate }
    constructor(options: unknown) {
      anthropicCtorArgs.push(options)
    }
  },
}))

import {
  getAiProvider,
  mapFinishReason,
  mapOpenAiUsage,
  parseOpenAiCompletion,
  readAiConfig,
  resetAiProviderCache,
  stripInlineReasoning,
  type AiRequest,
} from '@/lib/ai-provider'
import {
  EXTRACTED_ITEMS_SCHEMA,
  GENERATED_MEAL_PLAN_SCHEMA,
  GENERATED_RECIPE_SCHEMA,
  NORMALIZED_GROCERY_ITEMS_SCHEMA,
} from '@/lib/ai-schemas'
import {
  FALLBACK_PRICE,
  costUsd,
  isLocallyHostedModel,
  LOCAL_MODEL_PREFIX,
} from '@/lib/billing/model-pricing'
import { withAiUsage } from '@/lib/billing/ai-usage'
import { MAX_OUTPUT_TOKENS, MODEL, generateRecipe, generateMealPlan } from '@/lib/ai'

const OPTS = { maxRetries: 1, anthropicModel: MODEL }

const fetchMock = vi.fn()

beforeEach(() => {
  resetAiProviderCache()
  anthropicCreate.mockReset()
  anthropicCtorArgs.length = 0
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-key')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

/** Point the environment at a fake local runtime. */
function useLocalProvider(overrides: Record<string, string> = {}) {
  vi.stubEnv('AI_PROVIDER', 'openai-compatible')
  vi.stubEnv('AI_BASE_URL', 'http://localhost:11434/v1')
  vi.stubEnv('AI_MODEL', 'gemma4:e4b')
  for (const [k, v] of Object.entries(overrides)) vi.stubEnv(k, v)
  resetAiProviderCache()
}

/** Queue one OpenAI-shaped chat completion. */
function completionWith(content: string, extra: Record<string, unknown> = {}) {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    statusText: 'OK',
    json: async () => ({
      choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 120, completion_tokens: 340 },
      ...extra,
    }),
  })
}

/** The body of the Nth fetch the adapter made. */
function sentBody(call = 0): Record<string, unknown> {
  return JSON.parse(fetchMock.mock.calls[call][1].body as string)
}

const VALID_RECIPE = {
  title: 'Cacio e Pepe',
  description: 'Roman pasta with pecorino and black pepper.',
  ingredients: [{ item: 'spaghetti', quantity: '400', unit: 'g' }],
  instructions: ['Boil pasta.', 'Toss with cheese and pepper.'],
  tags: ['italian', 'quick'],
}

// ---------------------------------------------------------------------------
// The default path must not move
// ---------------------------------------------------------------------------

describe('anthropic provider — request shaping', () => {
  it('sends exactly the keys it sent before the abstraction existed', async () => {
    anthropicCreate.mockResolvedValueOnce({
      content: [{ type: 'text', text: JSON.stringify(VALID_RECIPE) }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 10, output_tokens: 20 },
    })

    await generateRecipe('something with pepper')

    const req = anthropicCreate.mock.calls[0][0]
    expect(Object.keys(req).sort()).toEqual(
      ['max_tokens', 'messages', 'model', 'system', 'thinking'].sort()
    )
    expect(req.model).toBe(MODEL)
    expect(req.max_tokens).toBe(MAX_OUTPUT_TOKENS.recipe)
    expect(req.thinking).toEqual({ type: 'disabled' })
  })

  it('never leaks the JSON schema to the Messages API', async () => {
    anthropicCreate.mockResolvedValueOnce({
      content: [{ type: 'text', text: JSON.stringify(VALID_RECIPE) }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
    })

    await generateRecipe('anything')

    const req = anthropicCreate.mock.calls[0][0]
    expect(req).not.toHaveProperty('jsonSchema')
    expect(req).not.toHaveProperty('response_format')
  })

  it('omits `system` entirely rather than sending undefined', async () => {
    const provider = await getAiProvider(OPTS)
    anthropicCreate.mockResolvedValueOnce({
      content: [{ type: 'text', text: '{}' }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
    })

    await provider.createMessage({ max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] })

    expect('system' in anthropicCreate.mock.calls[0][0]).toBe(false)
  })

  it('passes maxRetries through to the SDK, per call site', async () => {
    await getAiProvider({ maxRetries: 1, anthropicModel: MODEL })
    await getAiProvider({ maxRetries: 0, anthropicModel: MODEL })

    expect(anthropicCtorArgs).toEqual([
      { apiKey: 'test-key', maxRetries: 1 },
      { apiKey: 'test-key', maxRetries: 0 },
    ])
  })

  it('still throws the original error when the key is missing', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    resetAiProviderCache()
    await expect(getAiProvider(OPTS)).rejects.toThrow('ANTHROPIC_API_KEY not configured')
  })

  it('does not poison the cache after a failed construction', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    resetAiProviderCache()
    await expect(getAiProvider(OPTS)).rejects.toThrow()

    vi.stubEnv('ANTHROPIC_API_KEY', 'now-set')
    await expect(getAiProvider(OPTS)).resolves.toMatchObject({ id: 'anthropic' })
  })

  it('meters against the Anthropic model id, which is priced', async () => {
    const provider = await getAiProvider(OPTS)
    expect(provider.meteredModel).toBe(MODEL)
    expect(costUsd(provider.meteredModel, { inputTokens: 1_000_000, outputTokens: 0 })).toBe(3)
  })
})

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

describe('readAiConfig', () => {
  it('defaults to anthropic when nothing is set', () => {
    expect(readAiConfig()).toEqual({ provider: 'anthropic' })
  })

  it('treats an explicit anthropic value the same as the default', () => {
    vi.stubEnv('AI_PROVIDER', 'Anthropic')
    expect(readAiConfig().provider).toBe('anthropic')
  })

  it('throws on an unrecognised provider rather than falling back', () => {
    // Silently routing a typo to the paid API is the exact outcome someone
    // enabling local inference is trying to avoid.
    vi.stubEnv('AI_PROVIDER', 'ollama')
    expect(() => readAiConfig()).toThrow(/AI_PROVIDER must be/)
  })

  it('requires a base URL and a model', () => {
    vi.stubEnv('AI_PROVIDER', 'openai-compatible')
    expect(() => readAiConfig()).toThrow(/AI_BASE_URL is required/)
    vi.stubEnv('AI_BASE_URL', 'http://localhost:11434/v1')
    expect(() => readAiConfig()).toThrow(/AI_MODEL is required/)
  })

  it('normalises a trailing slash on the base URL', () => {
    useLocalProvider({ AI_BASE_URL: 'http://localhost:11434/v1/' })
    expect(readAiConfig().openai?.baseUrl).toBe('http://localhost:11434/v1')
  })

  it('defaults to schema-constrained decoding', () => {
    useLocalProvider()
    expect(readAiConfig().openai?.jsonMode).toBe('json_schema')
  })

  it('rejects an unknown JSON mode', () => {
    useLocalProvider({ AI_JSON_MODE: 'grammar' })
    expect(() => readAiConfig()).toThrow(/AI_JSON_MODE must be/)
  })

  it('rejects a non-numeric timeout', () => {
    useLocalProvider({ AI_TIMEOUT_MS: 'soon' })
    expect(() => readAiConfig()).toThrow(/AI_TIMEOUT_MS must be a number/)
  })
})

// ---------------------------------------------------------------------------
// OpenAI-compatible request shaping
// ---------------------------------------------------------------------------

describe('openai-compatible provider — request shaping', () => {
  it('posts to /chat/completions with the system prompt as the first message', async () => {
    useLocalProvider()
    completionWith(JSON.stringify(VALID_RECIPE))

    await generateRecipe('pepper pasta')

    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:11434/v1/chat/completions')
    const body = sentBody()
    expect(body.model).toBe('gemma4:e4b')
    expect(body.max_tokens).toBe(MAX_OUTPUT_TOKENS.recipe)
    expect(body.stream).toBe(false)
    const messages = body.messages as { role: string; content: string }[]
    expect(messages[0].role).toBe('system')
    expect(messages[1].role).toBe('user')
    expect(messages[1].content).toContain('pepper pasta')
  })

  it('sends the schema where every local runtime reads it', async () => {
    useLocalProvider()
    completionWith(JSON.stringify(VALID_RECIPE))

    await generateRecipe('anything')

    // Ollama, llama.cpp, LM Studio and vLLM all read `json_schema.schema`.
    expect(sentBody().response_format).toEqual({
      type: 'json_schema',
      json_schema: {
        name: GENERATED_RECIPE_SCHEMA.name,
        schema: GENERATED_RECIPE_SCHEMA.schema,
      },
    })
  })

  it('does not send `strict`, which would forbid the optional meal-plan recipe', async () => {
    useLocalProvider()
    completionWith(JSON.stringify({ days: [] }))

    await generateMealPlan(
      { dietary_restrictions: [], cuisine_preferences: [], family_size: 2, budget: 'moderate' },
      [],
      '2026-01-05'
    ).catch(() => undefined) // days.length !== 7 throws; the request is what matters

    const rf = sentBody().response_format as Record<string, Record<string, unknown>>
    expect(rf.json_schema).not.toHaveProperty('strict')
    expect(rf.json_schema.schema).toEqual(GENERATED_MEAL_PLAN_SCHEMA.schema)
  })

  it('omits the Authorization header when no key is configured', async () => {
    useLocalProvider()
    completionWith(JSON.stringify(VALID_RECIPE))
    await generateRecipe('x')
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty('Authorization')
  })

  it('sends a bearer token when AI_API_KEY is set, for vLLM and LM Studio', async () => {
    useLocalProvider({ AI_API_KEY: 'sk-local' })
    completionWith(JSON.stringify(VALID_RECIPE))
    await generateRecipe('x')
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer sk-local')
  })

  it('downgrades to json_object when the runtime cannot take a schema', async () => {
    useLocalProvider({ AI_JSON_MODE: 'json_object' })
    completionWith(JSON.stringify(VALID_RECIPE))
    await generateRecipe('x')
    expect(sentBody().response_format).toEqual({ type: 'json_object' })
  })

  it('sends no response_format at all when constrained decoding is off', async () => {
    useLocalProvider({ AI_JSON_MODE: 'off' })
    completionWith(JSON.stringify(VALID_RECIPE))
    await generateRecipe('x')
    expect(sentBody()).not.toHaveProperty('response_format')
  })

  it('omits temperature unless asked, and sends it when asked', async () => {
    useLocalProvider()
    completionWith(JSON.stringify(VALID_RECIPE))
    await generateRecipe('x')
    expect(sentBody()).not.toHaveProperty('temperature')

    useLocalProvider({ AI_TEMPERATURE: '0' })
    completionWith(JSON.stringify(VALID_RECIPE))
    await generateRecipe('x')
    expect(sentBody(1).temperature).toBe(0)
  })

  it('converts an image block to a data URI', async () => {
    useLocalProvider()
    const provider = await getAiProvider(OPTS)
    completionWith('{"items":[]}')

    await provider.createMessage({
      max_tokens: 100,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } },
            { type: 'text', text: 'what is this' },
          ],
        },
      ],
    })

    const parts = (sentBody().messages as { content: Record<string, unknown>[] }[])[0].content
    expect(parts[0]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } })
    expect(parts[1]).toEqual({ type: 'text', text: 'what is this' })
  })

  it('refuses a PDF instead of silently dropping it', async () => {
    // Dropping the document would leave the model extracting events from an
    // empty prompt, which returns a confident, plausible, fabricated result.
    useLocalProvider()
    const provider = await getAiProvider(OPTS)
    const req: AiRequest = {
      max_tokens: 100,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'document',
              source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' },
            },
          ],
        },
      ],
    }
    await expect(provider.createMessage(req)).rejects.toThrow(/PDF extraction is not supported/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// Response parsing — where a small local model actually misbehaves
// ---------------------------------------------------------------------------

describe('parseOpenAiCompletion', () => {
  function completion(message: unknown, finish = 'stop', rest: Record<string, unknown> = {}) {
    return { choices: [{ message, finish_reason: finish }], ...rest }
  }

  it('extracts assistant text', () => {
    expect(parseOpenAiCompletion(completion({ content: '{"a":1}' }))).toMatchObject({
      content: [{ type: 'text', text: '{"a":1}' }],
      stop_reason: 'end_turn',
    })
  })

  it('maps finish_reason=length onto the stop_reason the salvage logic branches on', () => {
    // Getting this wrong turns a recoverable truncation — already billed, quota
    // already spent — into a hard parse failure.
    expect(parseOpenAiCompletion(completion({ content: '{"a":' }, 'length')).stop_reason).toBe(
      'max_tokens'
    )
  })

  it('strips inline chain-of-thought that precedes the JSON', () => {
    const raw = '<think>The user wants pasta. I should list ingredients.</think>\n{"title":"x"}'
    expect(parseOpenAiCompletion(completion({ content: raw })).content[0].text).toBe('{"title":"x"}')
  })

  it('joins an array-shaped content field', () => {
    const parsed = parseOpenAiCompletion(
      completion({ content: [{ type: 'text', text: '{"a":' }, { type: 'text', text: '1}' }] })
    )
    expect(parsed.content[0].text).toBe('{"a":1}')
  })

  it('reports a runtime error returned with a 200', () => {
    expect(() => parseOpenAiCompletion({ error: 'model requires more system memory' })).toThrow(
      /model requires more system memory/
    )
    expect(() => parseOpenAiCompletion({ error: { message: 'not found' } })).toThrow(/not found/)
  })

  it('reports an empty choices array rather than throwing a TypeError', () => {
    expect(() => parseOpenAiCompletion({ choices: [] })).toThrow(/no choices/)
  })

  it('rejects a non-object body', () => {
    expect(() => parseOpenAiCompletion('<html>502 Bad Gateway</html>')).toThrow(
      /not a JSON object/
    )
  })

  it('explains a reasoning model that spent its whole budget thinking', () => {
    expect(() => parseOpenAiCompletion(completion({ content: null }))).toThrow(
      /entire token budget on reasoning/
    )
  })

  it('rejects a response that is only chain-of-thought', () => {
    expect(() => parseOpenAiCompletion(completion({ content: '<think>hmm</think>' }))).toThrow(
      'Unexpected response type from AI'
    )
  })

  it('lets a truncated empty response through to the caller-owned salvage path', () => {
    expect(parseOpenAiCompletion(completion({ content: '' }, 'length')).stop_reason).toBe(
      'max_tokens'
    )
  })
})

describe('stripInlineReasoning', () => {
  it('drops everything after an unterminated opening tag', () => {
    // Truncated mid-thought: nothing after the tag is answer text, and feeding
    // prose to salvageTruncatedJson would have it close containers inside it.
    expect(stripInlineReasoning('{"a":1}<think>still reasoning when I ran out')).toBe('{"a":1}')
  })

  it('handles the <thinking> spelling too', () => {
    expect(stripInlineReasoning('<thinking>x</thinking> {"a":1}')).toBe('{"a":1}')
  })

  it('leaves ordinary text alone', () => {
    expect(stripInlineReasoning('  {"a":1}  ')).toBe('{"a":1}')
  })
})

describe('mapFinishReason', () => {
  it('maps the reasons the callers branch on', () => {
    expect(mapFinishReason('length')).toBe('max_tokens')
    expect(mapFinishReason('stop')).toBe('end_turn')
    expect(mapFinishReason('content_filter')).toBe('refusal')
    expect(mapFinishReason(undefined)).toBeNull()
    expect(mapFinishReason('something_new')).toBe('something_new')
  })
})

// ---------------------------------------------------------------------------
// Usage mapping
// ---------------------------------------------------------------------------

describe('mapOpenAiUsage', () => {
  it('maps OpenAI token names onto the billing layer names', () => {
    expect(mapOpenAiUsage({ prompt_tokens: 120, completion_tokens: 340, total_tokens: 460 })).toEqual(
      { input_tokens: 120, output_tokens: 340 }
    )
  })

  it('accepts a runtime that already uses the Anthropic names', () => {
    expect(mapOpenAiUsage({ input_tokens: 5, output_tokens: 6 })).toEqual({
      input_tokens: 5,
      output_tokens: 6,
    })
  })

  it('returns zeroes rather than undefined when a runtime reports nothing', () => {
    // `recordAiTokenUsage` no-ops on falsy usage, which would mean no
    // usage_events row at all — a call invisible in the household's history.
    expect(mapOpenAiUsage(undefined)).toEqual({ input_tokens: 0, output_tokens: 0 })
    expect(mapOpenAiUsage(null)).toEqual({ input_tokens: 0, output_tokens: 0 })
    expect(mapOpenAiUsage({})).toEqual({ input_tokens: 0, output_tokens: 0 })
  })

  it('ignores non-numeric garbage', () => {
    expect(mapOpenAiUsage({ prompt_tokens: 'lots', completion_tokens: NaN })).toEqual({
      input_tokens: 0,
      output_tokens: 0,
    })
  })
})

// ---------------------------------------------------------------------------
// Zero pricing, all the way into billing
// ---------------------------------------------------------------------------

describe('local inference is priced at zero', () => {
  it('recognises the prefix the provider stamps on', () => {
    expect(isLocallyHostedModel(`${LOCAL_MODEL_PREFIX}gemma4:e4b`)).toBe(true)
    expect(isLocallyHostedModel(MODEL)).toBe(false)
    expect(isLocallyHostedModel(null)).toBe(false)
  })

  it('costs nothing however many tokens it produced', () => {
    expect(
      costUsd(`${LOCAL_MODEL_PREFIX}gemma4:26b`, {
        inputTokens: 5_000_000,
        outputTokens: 5_000_000,
      })
    ).toBe(0)
  })

  it('does not fall through to the Sonnet fallback rate', () => {
    // The whole point: an unknown model id is metered at FALLBACK_PRICE, which
    // for a locally-hosted model would bill a household for its own hardware
    // and eventually exhaust a cost budget on imaginary spend.
    const unknown = costUsd('gemma4:e4b', { inputTokens: 1_000_000, outputTokens: 1_000_000 })
    expect(unknown).toBe(FALLBACK_PRICE.inputPerMTok + FALLBACK_PRICE.outputPerMTok)
    expect(costUsd(`${LOCAL_MODEL_PREFIX}gemma4:e4b`, {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    })).toBe(0)
  })

  it('does not warn about a missing price, because the absence is the design', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    costUsd(`${LOCAL_MODEL_PREFIX}whatever`, { inputTokens: 1, outputTokens: 1 })
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('reaches withAiUsage as a zero-cost, correctly-attributed call', async () => {
    useLocalProvider()
    completionWith(JSON.stringify(VALID_RECIPE))
    vi.spyOn(console, 'info').mockImplementation(() => {})

    const { usage } = await withAiUsage(() => generateRecipe('pasta'))

    expect(usage.calls).toHaveLength(1)
    expect(usage.calls[0].fn).toBe('generateRecipe')
    expect(usage.model).toBe(`${LOCAL_MODEL_PREFIX}gemma4:e4b`)
    // Tokens are still recorded — the call remains visible in usage_events and
    // still consumed a per-call quota slot. Only the dollars are zero.
    expect(usage.inputTokens).toBe(120)
    expect(usage.outputTokens).toBe(340)
    expect(usage.costUsd).toBe(0)
  })

  it('still bills the Anthropic path normally', async () => {
    anthropicCreate.mockResolvedValueOnce({
      content: [{ type: 'text', text: JSON.stringify(VALID_RECIPE) }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1_000_000, output_tokens: 1_000_000 },
    })
    vi.spyOn(console, 'info').mockImplementation(() => {})

    const { usage } = await withAiUsage(() => generateRecipe('pasta'))

    expect(usage.model).toBe(MODEL)
    expect(usage.costUsd).toBe(18)
  })
})

// ---------------------------------------------------------------------------
// Transport failures
// ---------------------------------------------------------------------------

describe('openai-compatible provider — failures', () => {
  it('surfaces the status and body of an HTTP error', async () => {
    useLocalProvider()
    fetchMock.mockResolvedValue({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      text: async () => '{"error":"model \'gemma4:e4b\' not found"}',
    })

    await expect(generateRecipe('x')).rejects.toThrow(/404 Not Found.*not found/s)
  })

  it('does not retry a non-retryable 4xx', async () => {
    useLocalProvider()
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      statusText: 'Bad Request',
      text: async () => 'unsupported response_format',
    })

    await expect(generateRecipe('x')).rejects.toThrow(/400/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('retries a 503 once, matching the Anthropic call site budget of 1', async () => {
    useLocalProvider()
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      text: async () => 'loading model',
    })
    completionWith(JSON.stringify(VALID_RECIPE))

    await expect(generateRecipe('x')).resolves.toMatchObject({ title: 'Cacio e Pepe' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not retry a malformed body, which a retry cannot fix', async () => {
    useLocalProvider()
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({ choices: [] }),
    })

    await expect(generateRecipe('x')).rejects.toThrow(/no choices/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

// ---------------------------------------------------------------------------
// Schemas track the validators they were derived from
// ---------------------------------------------------------------------------

describe('ai-schemas', () => {
  function required(schema: AiSchemaLike): string[] {
    return (schema.required ?? []) as string[]
  }
  type AiSchemaLike = Record<string, unknown> & { required?: unknown }

  it('requires exactly the recipe fields generateRecipe validates', () => {
    // lib/ai.ts throws unless title, description, ingredients, instructions and
    // tags are all present.
    expect(required(GENERATED_RECIPE_SCHEMA.schema).sort()).toEqual(
      ['description', 'ingredients', 'instructions', 'tags', 'title'].sort()
    )
  })

  it('pins the meal plan to the seven days generateMealPlan demands', () => {
    const days = (GENERATED_MEAL_PLAN_SCHEMA.schema as Record<string, Record<string, Record<string, unknown>>>)
      .properties.days
    expect(days.minItems).toBe(7)
    expect(days.maxItems).toBe(7)
  })

  it('constrains extracted item types and confidence to the validator range', () => {
    const item = (EXTRACTED_ITEMS_SCHEMA.schema as Record<string, Record<string, Record<string, Record<string, Record<string, Record<string, unknown>>>>>>)
      .properties.items.items.properties
    expect(item.type.enum).toEqual(['event', 'task', 'list_item'])
    expect(item.confidence.minimum).toBe(0)
    expect(item.confidence.maximum).toBe(1)
    // `data` is a three-way union the validator only checks is an object.
    // Pinning it would reject responses the app would have accepted.
    expect(item.data).toEqual({ type: 'object' })
  })

  it('keeps the grocery schema a root array, matching Array.isArray(parsed)', () => {
    const schema = NORMALIZED_GROCERY_ITEMS_SCHEMA.schema as Record<string, Record<string, unknown>>
    expect(schema.type).toBe('array')
    expect((schema.items.required as string[]).sort()).toEqual(
      [
        'estimatedPrice',
        'isPantryStaple',
        'originalItems',
        'productName',
        'quantity',
        'unit',
      ].sort()
    )
  })
})
