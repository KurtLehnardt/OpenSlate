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
/** How many values of one context are looked at. Without it, objects that refer to each other take seconds. */
const MAX_VALUES = 2000

/** Names whose value is a secret: Authorization, Proxy-Authorization, x-api-key, x-goog-api-key, apiKey, API_KEY. */
const SECRET_NAME = /(?:authorization|api[-_]?key)$/i

/** What iOS and Expo call the state of a permission, which is often logged as "authorization". */
const STATES =
  'authorized(?:Always|WhenInUse)?|denied|(?:not|un)[-_ ]?determined|restricted|granted|limited|provisional|ephemeral|full[-_ ]?access|write[-_ ]?only|unavailable|unknown|none|null|undefined|true|false|\\d'
const IS_STATE = new RegExp(`^(?:${STATES})$`, 'i')

const SECRETS_IN_TEXT: ReadonlyArray<[RegExp, string]> = [
  // `Authorization: Bearer abc`, `"x-api-key":"abc"`, `api_key=abc`. The value ends at a quote, comma, brace or line end.
  [new RegExp(`((?:authorization|api[-_]?key)\\\\?["']?\\s*[:=]\\s*\\\\?["']?)(?!\\s|(?:${STATES})(?![\\w.~+/=-]))[^"'\\\\,}\\r\\n]+`, 'gi'), `$1${REMOVED}`],
  // `{"name":"x-api-key","value":"abc"}`, the form of a request log.
  [/((?:authorization|api[-_]?key)\\?["']\s*,\s*\\?["']?value\\?["']?\s*:\s*\\?["'])[^"'\\]+/gi, `$1${REMOVED}`],
  [/\b(Bearer)(?:\s|%20)+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REMOVED}`],
  // Keys of Anthropic and OpenAI, whatever stands before them, then the shorter forms, also of xAI and NVIDIA, as whole words.
  [/sk-(?:ant|proj)-[A-Za-z0-9_-]{8,}/g, REMOVED],
  [/\b(?:sk|xai|nvapi)-[A-Za-z0-9_-]{8,}/g, REMOVED],
  // Keys of Groq.
  [/\bgsk_[A-Za-z0-9_-]{8,}/g, REMOVED],
]

function redactText(text: unknown): string {
  return SECRETS_IN_TEXT.reduce((t, [pattern, by]) => t.replace(pattern, by), String(text))
}

/** The value of a field with a secret name. A missing value and the state of a permission may stay. */
const secretValue = (v: unknown): unknown => (v == null || typeof v === 'boolean' || IS_STATE.test(String(v)) ? v : REMOVED)

/** A copy of the value with everything that looks like a key blanked. Never throws. */
export function redact(value: unknown): unknown {
  return walk(value, 0, { values: MAX_VALUES })
}

function walk(value: unknown, depth: number, left: { values: number }): unknown {
  if (left.values-- <= 0) return '[too much]'
  if (typeof value === 'string') return redactText(value)
  if (typeof value !== 'object' || value === null || value instanceof Date) return value
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return '[bytes]'
  if (depth >= MAX_DEPTH) return '[too deep]'
  try {
    if (value instanceof Error) return walk(serializeError(value), depth + 1, left)
    if (value instanceof Map) return walk(Object.fromEntries(value), depth + 1, left)
    if (value instanceof Set) return walk([...value], depth + 1, left)
    if (Array.isArray(value)) {
      // A header as a pair: ['x-api-key', '...'].
      if (value.length === 2 && typeof value[0] === 'string' && SECRET_NAME.test(value[0])) return [value[0], secretValue(value[1])]
      const seen = value.slice(0, left.values + 1).map((v) => walk(v, depth + 1, left))
      return seen.length < value.length ? [...seen, '[too much]'] : seen
    }
    // A header as an object: { name: 'x-api-key', value: '...' }.
    const { name } = value as { name?: unknown }
    const isHeader = typeof name === 'string' && SECRET_NAME.test(name)
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (left.values <= 0) {
        out['[too much]'] = true
        break
      }
      out[redactText(k)] = SECRET_NAME.test(k) || (isHeader && k === 'value') ? secretValue(v) : walk(v, depth + 1, left)
    }
    return out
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
