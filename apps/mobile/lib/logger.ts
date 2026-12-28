/**
 * Minimal structured logger.
 *
 * Exists so that failure paths that used to be swallowed by bare `catch {}`
 * have somewhere to go. In development this writes to the Metro console; in
 * production it is the single place to wire up a crash reporter later; the
 * privacy policy must change first.
 *
 * Everything that is logged goes through `redact` first: API keys, bearer tokens
 * and the values of Authorization and x-api-key headers are blanked in messages,
 * stacks and context objects. This is a safety net. Code that holds a key still
 * must not log it.
 */

type LogContext = Record<string, unknown>

const REMOVED = '[removed]'
/** How deep a context object is followed. What lies deeper is left out, not logged unchecked. */
const MAX_DEPTH = 4

/** Names whose value is a secret: Authorization, Proxy-Authorization, x-api-key, x-goog-api-key, apiKey, API_KEY. */
const SECRET_NAME = /(?:authorization|api[-_]?key)$/i

const SECRETS_IN_TEXT: ReadonlyArray<[RegExp, string]> = [
  // `Authorization: Bearer abc`, `"x-api-key":"abc"`, `api_key=abc`. The value ends at a quote, comma, brace or line end.
  [/((?:authorization|api[-_]?key)\\?["']?\s*[:=]\s*\\?["']?)[^"'\\,}\r\n]+/gi, `$1${REMOVED}`],
  [/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REMOVED}`],
  // Keys of Anthropic and OpenAI (sk-...) and xAI (xai-...), wherever they are.
  [/\b(?:sk|xai)-[A-Za-z0-9_-]{8,}/g, REMOVED],
]

function redactText(text: unknown): string {
  return SECRETS_IN_TEXT.reduce((t, [pattern, by]) => t.replace(pattern, by), String(text))
}

/** A copy of the value with everything that looks like a key blanked. Never throws. */
export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return redactText(value)
  if (typeof value !== 'object' || value === null || value instanceof Date) return value
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return '[bytes]'
  if (depth >= MAX_DEPTH) return '[too deep]'
  try {
    if (value instanceof Error) return redact(serializeError(value), depth + 1)
    if (value instanceof Map) return redact(Object.fromEntries(value), depth + 1)
    if (value instanceof Set) return redact([...value], depth + 1)
    if (Array.isArray(value)) {
      // A header as a pair: ['x-api-key', '...'].
      if (value.length === 2 && typeof value[0] === 'string' && SECRET_NAME.test(value[0])) return [value[0], REMOVED]
      return value.map((v) => redact(v, depth + 1))
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [redactText(k), SECRET_NAME.test(k) && v != null ? REMOVED : redact(v, depth + 1)]))
  } catch {
    return '[unreadable]'
  }
}

function serializeError(error: unknown): { message: string; name?: string; stack?: string } {
  if (error instanceof Error) {
    return { message: error.message, name: error.name, stack: error.stack }
  }
  if (error && typeof error === 'object') {
    const maybe = error as { message?: unknown; code?: unknown; details?: unknown }
    if (typeof maybe.message === 'string') {
      return { message: maybe.message, name: typeof maybe.code === 'string' ? maybe.code : undefined }
    }
  }
  return { message: String(error) }
}

export function logError(scope: string, error: unknown, context?: LogContext) {
  const serialized = serializeError(error)
  console.error(
    `[skylite:${scope}] ${redactText(serialized.message)}`,
    redact({
      ...serialized,
      ...(context ?? {}),
    })
  )
}

export function logWarn(scope: string, message: string, context?: LogContext) {
  console.warn(`[skylite:${scope}] ${redactText(message)}`, redact(context ?? {}))
}

export function logInfo(scope: string, message: string, context?: LogContext) {
  if (!__DEV__) return
  console.log(`[skylite:${scope}] ${redactText(message)}`, redact(context ?? {}))
}
