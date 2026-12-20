/**
 * Minimal structured logger.
 *
 * Exists so that failure paths that used to be swallowed by bare `catch {}`
 * have somewhere to go. In development this writes to the Metro console; in
 * production it is the single place to wire up a crash reporter later; the
 * privacy policy must change first.
 */

type LogContext = Record<string, unknown>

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
  console.error(`[skylite:${scope}] ${serialized.message}`, {
    ...serialized,
    ...(context ?? {}),
  })
}

export function logWarn(scope: string, message: string, context?: LogContext) {
  console.warn(`[skylite:${scope}] ${message}`, context ?? {})
}

export function logInfo(scope: string, message: string, context?: LogContext) {
  if (!__DEV__) return
  console.log(`[skylite:${scope}] ${message}`, context ?? {})
}
