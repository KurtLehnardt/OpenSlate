import 'server-only'

import type Anthropic from '@anthropic-ai/sdk'

import type { AiJsonSchema } from '@/lib/ai-schemas'
import { LOCAL_MODEL_PREFIX } from '@/lib/billing/model-pricing'
import type { RawUsage } from '@/lib/billing/ai-usage'

/**
 * One interface, two transports: the Anthropic Messages API, and the
 * OpenAI-compatible `/v1/chat/completions` that Ollama, llama.cpp's
 * `llama-server`, LM Studio and vLLM all expose. Selected by `AI_PROVIDER`,
 * defaulting to `anthropic`, so a deployment that sets none of the new
 * variables behaves exactly as it did before this module existed.
 *
 * WHY THE INTERFACE IS ANTHROPIC-SHAPED. The request type below is the
 * Anthropic request, near enough: content blocks, base64 image sources,
 * `stop_reason`. That asymmetry is deliberate. The Anthropic adapter is then an
 * IDENTITY function — it forwards exactly the object lib/ai.ts already built,
 * with exactly the keys it already sent — and all of the translation risk lands
 * on the new path, where a bug is a bug in a feature nobody is using yet rather
 * than a regression in the one everybody is. The alternative, normalising to a
 * neutral third shape, would have put a translation layer in front of the
 * production path to buy symmetry nobody needs.
 *
 * Three behaviours in lib/ai.ts depend on details this interface must preserve,
 * because losing any of them silently breaks a live feature:
 *
 *   1. `thinking: { type: 'disabled' }` on every Anthropic call. Sonnet 5 runs
 *      adaptive thinking when `thinking` is omitted and emits a thinking block
 *      FIRST; the callers read text. The adapter sends it unconditionally so
 *      the invariant cannot be forgotten at a call site.
 *   2. `stop_reason === 'max_tokens'`, which triggers the truncation-salvage
 *      paths. OpenAI's `finish_reason: 'length'` is mapped onto it.
 *   3. `usage`, which is what the billing layer meters. Mapped, never dropped.
 */

// ---------------------------------------------------------------------------
// Wire types
// ---------------------------------------------------------------------------

export type AiProviderId = 'anthropic' | 'openai-compatible'

export interface AiTextBlock {
  type: 'text'
  text: string
}

export interface AiImageBlock {
  type: 'image'
  source: { type: 'base64'; media_type: string; data: string }
}

export interface AiDocumentBlock {
  type: 'document'
  source: { type: 'base64'; media_type: 'application/pdf'; data: string }
}

export type AiRequestBlock = AiTextBlock | AiImageBlock | AiDocumentBlock

export interface AiMessage {
  role: 'user' | 'assistant'
  content: string | AiRequestBlock[]
}

export interface AiRequest {
  max_tokens: number
  system?: string
  messages: AiMessage[]
  /**
   * Schema for constrained decoding. Sent to OpenAI-compatible runtimes as
   * `response_format`; IGNORED by the Anthropic adapter, whose prompts already
   * carry the same contract in prose and whose request shape must not change.
   */
  jsonSchema?: AiJsonSchema
}

/**
 * A response block, narrowed to what callers actually read.
 *
 * Structurally a supertype of `Anthropic.ContentBlock`, so the Anthropic
 * adapter returns the SDK's own array unmodified and `extractText` keeps
 * filtering on `type === 'text'` exactly as before.
 */
export interface AiContentBlock {
  type: string
  text?: string
}

export interface AiResponse {
  content: AiContentBlock[]
  stop_reason: string | null
  usage: RawUsage | undefined
}

export interface AiProvider {
  readonly id: AiProviderId
  /**
   * The model id recorded against `usage_events.model` and priced by
   * lib/billing/model-pricing.ts. Local models carry the `local/` prefix, which
   * is what makes them price at zero instead of falling through to the Sonnet
   * fallback rate and billing a household for its own electricity.
   */
  readonly meteredModel: string
  createMessage(req: AiRequest): Promise<AiResponse>
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

/** How a JSON contract is communicated to an OpenAI-compatible runtime. */
export type AiJsonMode = 'json_schema' | 'json_object' | 'off'

export interface AiProviderOptions {
  /**
   * Retries on transient failures. lib/ai.ts uses 1; lib/grocery.ts uses 0 and
   * documents why. Part of the cache key, so the two never share a client.
   */
  readonly maxRetries: number
  /** Model to request when `AI_PROVIDER` is `anthropic`. */
  readonly anthropicModel: string
}

export interface OpenAiCompatibleConfig {
  readonly baseUrl: string
  readonly model: string
  readonly apiKey?: string
  readonly jsonMode: AiJsonMode
  readonly timeoutMs: number
  readonly temperature?: number
}

export interface AiConfig {
  readonly provider: AiProviderId
  readonly openai?: OpenAiCompatibleConfig
}

/** 5 minutes. A 14k-token meal plan on consumer hardware genuinely takes minutes. */
const DEFAULT_TIMEOUT_MS = 300_000

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(
      `${name} is required when AI_PROVIDER=openai-compatible. ` +
        `See docs/local-inference.md.`
    )
  }
  return value
}

function parseJsonMode(raw: string | undefined): AiJsonMode {
  const value = (raw ?? 'json_schema').trim().toLowerCase()
  if (value === 'json_schema' || value === 'json_object' || value === 'off') return value
  throw new Error(
    `AI_JSON_MODE must be one of "json_schema", "json_object", "off"; got "${raw}".`
  )
}

function parseNumber(raw: string | undefined, name: string): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined
  const value = Number(raw)
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number; got "${raw}".`)
  return value
}

/**
 * Read provider configuration from the environment.
 *
 * Read on every call rather than captured at module load, so a test can
 * `vi.stubEnv` and so a serverless instance picks up a changed variable without
 * a cold start. It is a handful of string reads; the client itself is cached.
 *
 * An unrecognised `AI_PROVIDER` THROWS rather than falling back to Anthropic. A
 * typo silently routing to the paid API is precisely the outcome someone
 * enabling local inference is trying to avoid.
 */
export function readAiConfig(): AiConfig {
  const raw = process.env.AI_PROVIDER?.trim().toLowerCase()
  if (!raw || raw === 'anthropic') return { provider: 'anthropic' }

  if (raw !== 'openai-compatible') {
    throw new Error(
      `AI_PROVIDER must be "anthropic" or "openai-compatible"; got "${process.env.AI_PROVIDER}".`
    )
  }

  return {
    provider: 'openai-compatible',
    openai: {
      // Trailing slash tolerated: `http://localhost:11434/v1/` and
      // `http://localhost:11434/v1` must behave identically.
      baseUrl: requiredEnv('AI_BASE_URL').replace(/\/+$/, ''),
      model: requiredEnv('AI_MODEL'),
      apiKey: process.env.AI_API_KEY?.trim() || undefined,
      jsonMode: parseJsonMode(process.env.AI_JSON_MODE),
      timeoutMs: parseNumber(process.env.AI_TIMEOUT_MS, 'AI_TIMEOUT_MS') ?? DEFAULT_TIMEOUT_MS,
      temperature: parseNumber(process.env.AI_TEMPERATURE, 'AI_TEMPERATURE'),
    },
  }
}

// ---------------------------------------------------------------------------
// Anthropic adapter
// ---------------------------------------------------------------------------

/**
 * Sonnet 5 runs adaptive thinking when `thinking` is omitted, billing thinking
 * tokens at output rates and emitting a thinking block ahead of the text. Every
 * call here is mechanical structured extraction, so it is always off.
 */
const THINKING_OFF = { type: 'disabled' } as const

type AnthropicClient = InstanceType<typeof Anthropic>

/**
 * Dynamic import, never a static one.
 *
 * lib/grocery.ts deliberately deferred the ~616 KB SDK so that an accidental
 * client-side import of that module could not pull it into a browser bundle.
 * Routing grocery through a statically-importing provider module would have
 * quietly undone that. Deferring here preserves it, and additionally means a
 * deployment running purely on a local model never loads the SDK at all.
 */
async function anthropicClient(maxRetries: number): Promise<AnthropicClient> {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not configured')
  const { default: AnthropicSDK } = await import('@anthropic-ai/sdk')
  return new AnthropicSDK({ apiKey, maxRetries })
}

async function createAnthropicProvider(opts: AiProviderOptions): Promise<AiProvider> {
  const client = await anthropicClient(opts.maxRetries)

  return {
    id: 'anthropic',
    meteredModel: opts.anthropicModel,

    async createMessage(req: AiRequest): Promise<AiResponse> {
      // Spread `system` conditionally rather than passing `system: undefined`.
      // `extractRecipeFromImage` sends no system prompt, and this keeps the
      // outgoing object key-for-key identical to what it sent before. Asserted
      // by ai-provider.test.ts.
      const response = await client.messages.create({
        model: opts.anthropicModel,
        max_tokens: req.max_tokens,
        thinking: THINKING_OFF,
        ...(req.system !== undefined ? { system: req.system } : {}),
        messages: req.messages as Anthropic.MessageParam[],
      })

      return {
        content: response.content,
        stop_reason: response.stop_reason,
        usage: response.usage,
      }
    },
  }
}

// ---------------------------------------------------------------------------
// OpenAI-compatible adapter
// ---------------------------------------------------------------------------

interface OpenAiContentPart {
  type: 'text' | 'image_url'
  text?: string
  image_url?: { url: string }
}

interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant'
  content: string | OpenAiContentPart[]
}

/**
 * Anthropic content blocks -> OpenAI content parts.
 *
 * Images become `image_url` parts carrying a data URI, which is how every
 * OpenAI-compatible vision runtime accepts inline bytes.
 *
 * PDFs have no equivalent. Rather than silently dropping the document and
 * asking the model to extract events from nothing — which would return a
 * plausible, empty, entirely fabricated result — this throws.
 */
function toOpenAiContent(content: string | AiRequestBlock[]): string | OpenAiContentPart[] {
  if (typeof content === 'string') return content

  return content.map((block): OpenAiContentPart => {
    switch (block.type) {
      case 'text':
        return { type: 'text', text: block.text }
      case 'image':
        return {
          type: 'image_url',
          image_url: { url: `data:${block.source.media_type};base64,${block.source.data}` },
        }
      case 'document':
        throw new Error(
          'PDF extraction is not supported by AI_PROVIDER=openai-compatible: the ' +
            'OpenAI chat-completions format has no document content block. Convert ' +
            'the PDF to images first, or set AI_PROVIDER=anthropic for this path.'
        )
      default: {
        const exhaustive: never = block
        throw new Error(`Unsupported content block: ${JSON.stringify(exhaustive)}`)
      }
    }
  })
}

function toOpenAiMessages(req: AiRequest): OpenAiMessage[] {
  const messages: OpenAiMessage[] = []
  if (req.system !== undefined) messages.push({ role: 'system', content: req.system })
  for (const m of req.messages) {
    messages.push({ role: m.role, content: toOpenAiContent(m.content) })
  }
  return messages
}

/**
 * Build `response_format`.
 *
 * Ollama reads the schema from `json_schema.schema` and ignores `name` and
 * `strict`; llama.cpp, LM Studio and vLLM read the same location. `name` is
 * sent anyway because the OpenAI wire format requires it and stricter servers
 * reject its absence. `strict` is deliberately NOT sent — see ai-schemas.ts.
 */
function toResponseFormat(
  schema: AiJsonSchema | undefined,
  mode: AiJsonMode
): Record<string, unknown> | undefined {
  if (mode === 'off') return undefined
  if (mode === 'json_object') return { type: 'json_object' }
  if (!schema) return { type: 'json_object' }
  return {
    type: 'json_schema',
    json_schema: { name: schema.name, schema: schema.schema },
  }
}

/** OpenAI `finish_reason` -> the Anthropic `stop_reason` the callers branch on. */
export function mapFinishReason(reason: unknown): string | null {
  switch (reason) {
    case 'length':
      // Drives salvageTruncatedJson / salvageTruncatedArray. Getting this
      // wrong turns a recoverable truncation into a hard parse failure.
      return 'max_tokens'
    case 'stop':
      return 'end_turn'
    case 'tool_calls':
    case 'function_call':
      return 'tool_use'
    case 'content_filter':
      return 'refusal'
    default:
      return typeof reason === 'string' ? reason : null
  }
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * OpenAI `usage` -> the shape `recordAiTokenUsage` reads.
 *
 * Returns zeroed counts rather than `undefined` when a runtime reports no usage
 * at all: `recordAiTokenUsage` no-ops on a falsy usage block, which would mean
 * no `usage_events` row and a call that is invisible to the household's usage
 * history. At the local price of zero the dollar figure is the same either way,
 * so a zero row is strictly more informative than no row.
 */
export function mapOpenAiUsage(raw: unknown): RawUsage {
  if (!raw || typeof raw !== 'object') return { input_tokens: 0, output_tokens: 0 }
  const u = raw as Record<string, unknown>
  return {
    input_tokens: finiteNumber(u.prompt_tokens) ?? finiteNumber(u.input_tokens) ?? 0,
    output_tokens: finiteNumber(u.completion_tokens) ?? finiteNumber(u.output_tokens) ?? 0,
  }
}

/**
 * Strip chain-of-thought that the model emitted inline.
 *
 * The exact hazard `thinking: { type: 'disabled' }` guards against on the
 * Anthropic side, arriving through a different door. Many open-weight models —
 * including the `gemma4` tags Ollama ships, which advertise a `thinking`
 * capability — wrap reasoning in `<think>...</think>` and put it in the
 * ordinary content string, where it lands in front of the JSON and breaks the
 * parse.
 *
 * An UNTERMINATED opening tag means the model was still reasoning when it hit
 * `max_tokens`. Everything after it is reasoning, not answer, so it is dropped
 * rather than fed to the salvage logic, which would otherwise try to close
 * JSON containers inside prose.
 */
export function stripInlineReasoning(text: string): string {
  let out = text.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
  const unterminated = out.search(/<think(?:ing)?>/i)
  if (unterminated !== -1) out = out.slice(0, unterminated)
  return out.trim()
}

/**
 * Pull the assistant text out of a chat-completions body.
 *
 * Written defensively on purpose. A local runtime is a moving target: some
 * return `content` as an array of parts, some return a 200 with an `error`
 * field, some return an empty `choices` array when the model fails to load, and
 * a reasoning model can return `content: null` having spent the whole budget
 * thinking. Each of those produces a specific message here, because the
 * alternative is a `TypeError` on `undefined` that tells the operator nothing.
 */
export function parseOpenAiCompletion(raw: unknown): AiResponse {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`AI response was not a JSON object (got ${typeof raw})`)
  }
  const body = raw as Record<string, unknown>

  if (typeof body.error === 'string') throw new Error(`AI provider error: ${body.error}`)
  if (body.error && typeof body.error === 'object') {
    const message = (body.error as Record<string, unknown>).message
    throw new Error(`AI provider error: ${typeof message === 'string' ? message : JSON.stringify(body.error)}`)
  }

  const choices = body.choices
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new Error('AI response contained no choices')
  }

  const choice = choices[0] as Record<string, unknown>
  const message = (choice.message ?? {}) as Record<string, unknown>

  let text: string
  if (typeof message.content === 'string') {
    text = message.content
  } else if (Array.isArray(message.content)) {
    // Some runtimes mirror the multimodal request shape back in the response.
    text = message.content
      .map((part) => {
        if (typeof part === 'string') return part
        const p = part as Record<string, unknown>
        return typeof p.text === 'string' ? p.text : ''
      })
      .join('')
  } else {
    throw new Error(
      'AI response had no text content. A reasoning model may have spent its ' +
        'entire token budget on reasoning — raise max_tokens, or choose a model ' +
        'without a thinking mode.'
    )
  }

  const cleaned = stripInlineReasoning(text)
  const stop_reason = mapFinishReason(choice.finish_reason)

  // Empty after stripping and NOT truncated: the model genuinely said nothing.
  // When it WAS truncated, fall through — the caller's salvage path owns that
  // case and will produce a better message.
  if (!cleaned && stop_reason !== 'max_tokens') {
    throw new Error('Unexpected response type from AI')
  }

  return {
    content: [{ type: 'text', text: cleaned }],
    stop_reason,
    usage: mapOpenAiUsage(body.usage),
  }
}

function isRetryable(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500
}

function createOpenAiCompatibleProvider(
  cfg: OpenAiCompatibleConfig,
  opts: AiProviderOptions
): AiProvider {
  return {
    id: 'openai-compatible',
    // `local/` is what prices this at zero. See model-pricing.ts — and note the
    // assumption it encodes: that AI_BASE_URL points at hardware the operator
    // pays for directly. Pointing it at a paid hosted endpoint makes that
    // assumption false and the cost budget blind to the spend.
    meteredModel: `${LOCAL_MODEL_PREFIX}${cfg.model}`,

    async createMessage(req: AiRequest): Promise<AiResponse> {
      const responseFormat = toResponseFormat(req.jsonSchema, cfg.jsonMode)

      const body = {
        model: cfg.model,
        messages: toOpenAiMessages(req),
        max_tokens: req.max_tokens,
        stream: false,
        ...(cfg.temperature !== undefined ? { temperature: cfg.temperature } : {}),
        ...(responseFormat ? { response_format: responseFormat } : {}),
      }

      const url = `${cfg.baseUrl}/chat/completions`
      let lastError: Error | undefined

      // `maxRetries` attempts AFTER the first, matching the Anthropic SDK's
      // meaning of the option so the two providers behave the same at a call
      // site that chose 0 for a reason.
      for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
        try {
          const response = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              // Ollama and llama.cpp ignore this; vLLM and LM Studio can be
              // configured to require it.
              ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(cfg.timeoutMs),
          })

          if (!response.ok) {
            const detail = (await response.text().catch(() => '')).slice(0, 500)
            const err = new Error(
              `AI provider returned ${response.status} ${response.statusText}: ${detail}`
            )
            // A 4xx that is not a rate limit is a bad request; retrying it just
            // spends wall clock to fail the same way.
            if (!isRetryable(response.status) || attempt === opts.maxRetries) throw err
            lastError = err
            continue
          }

          return parseOpenAiCompletion(await response.json())
        } catch (err) {
          const error = err as Error
          // Parse and translation failures are deterministic — a retry produces
          // the same result. Only transport failures are worth another attempt.
          const transport =
            error.name === 'TimeoutError' ||
            error.name === 'AbortError' ||
            error.name === 'TypeError'
          if (!transport || attempt === opts.maxRetries) throw error
          lastError = error
        }
      }

      throw lastError ?? new Error('AI provider request failed')
    },
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

const cache = new Map<string, Promise<AiProvider>>()

/**
 * Resolve the configured provider, memoised per option set.
 *
 * The promise is cached, not the resolved value, so concurrent server actions
 * racing on a cold start share one client construction instead of each building
 * their own. A rejected construction is evicted, so a request that arrives
 * before `ANTHROPIC_API_KEY` is set does not poison the cache for the life of
 * the process.
 */
export function getAiProvider(opts: AiProviderOptions): Promise<AiProvider> {
  const config = readAiConfig()
  const key = `${config.provider}:${opts.anthropicModel}:${opts.maxRetries}:${config.openai?.baseUrl ?? ''}:${config.openai?.model ?? ''}:${config.openai?.jsonMode ?? ''}`

  const cached = cache.get(key)
  if (cached) return cached

  const pending =
    config.provider === 'openai-compatible'
      ? Promise.resolve(createOpenAiCompatibleProvider(config.openai!, opts))
      : createAnthropicProvider(opts)

  const guarded = pending.catch((err) => {
    cache.delete(key)
    throw err
  })

  cache.set(key, guarded)
  return guarded
}

/** Test seam. Provider instances capture env at construction time. */
export function resetAiProviderCache(): void {
  cache.clear()
}
