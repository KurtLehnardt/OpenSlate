/**
 * Classify a database error from the metering path.
 *
 * Pure and not `server-only`, so the mapping is testable without a Supabase
 * client. Metering fails CLOSED on any database error; this decides only what
 * the operator's log and the user's message say about WHY.
 *
 * The classes that matter are the ones an administrator can fix:
 *  - `tables_missing`: the monetization migrations (00033 onward) were never
 *    applied to this Supabase project.
 *  - `key_invalid`: SUPABASE_SERVICE_ROLE_KEY is missing, stale or wrong.
 *  - `permission`: the key is accepted but may not touch the metering tables.
 *  - `other`: contention, timeouts, network. Genuinely transient.
 */

export type MeteringErrorClass = 'tables_missing' | 'key_invalid' | 'permission' | 'other'

export interface MeteringDbError {
  readonly code?: string | null
  readonly message?: string | null
  readonly details?: string | null
  readonly hint?: string | null
  readonly status?: number | null
}

export const METERING_NOT_CONFIGURED = 'METERING_NOT_CONFIGURED' as const

/** The household cannot be metered because the server is not set up for it. */
export interface MeteringSetupError {
  readonly code: typeof METERING_NOT_CONFIGURED
  readonly feature: string
  readonly message: string
}

export const METERING_TABLES_MISSING_LOG =
  '[usage] metering tables missing: apply supabase/migrations/00033_monetization.sql and later (see README: Web app setup)'
export const METERING_KEY_INVALID_LOG = '[usage] SUPABASE_SERVICE_ROLE_KEY is invalid'
export const METERING_PERMISSION_LOG =
  '[usage] service role permission error on metering tables (42501): check table grants and that SUPABASE_SERVICE_ROLE_KEY is the service_role key'

export const METERING_TABLES_MISSING_MESSAGE =
  'Usage metering is not set up on this server. An administrator needs to apply the latest database migrations.'
export const METERING_CONFIG_MESSAGE =
  'Usage metering is not set up on this server. An administrator needs to check the database connection settings and migrations.'
export const METERING_TRANSIENT_MESSAGE =
  'Usage tracking is temporarily unavailable. Please try again in a moment.'

const KEY_PATTERN = /invalid api key|invalid jwt|jwt expired|jwt malformed|no api key|invalid token|bad_jwt/i
// Deliberately narrow. "schema cache" alone is NOT a missing-table signal:
// PGRST002 ("Could not query the database for the schema cache. Retrying.") is
// a transient 503 while PostgREST reloads.
const MISSING_PATTERN = /could not find the table|relation .* does not exist/i

export function classifyMeteringError(
  error: MeteringDbError | null | undefined
): MeteringErrorClass | null {
  if (!error) return null

  const code = error.code ?? ''
  const text = `${error.message ?? ''} ${error.details ?? ''} ${error.hint ?? ''}`
  const status = error.status ?? null

  // Codes first. PGRST205: table not in PostgREST's schema cache. 42P01:
  // undefined_table.
  if (code === 'PGRST205' || code === '42P01') return 'tables_missing'
  if (code === '42501') return 'permission'

  // PGRST001/PGRST002: PostgREST cannot reach or has not loaded the database.
  // Any 5xx is the server's problem, not the configuration's. All transient.
  if (code === 'PGRST001' || code === 'PGRST002' || (status !== null && status >= 500)) {
    return 'other'
  }

  if (MISSING_PATTERN.test(text)) return 'tables_missing'

  if (/permission denied|row-level security/i.test(text)) return 'permission'

  if (
    status === 401 ||
    code === 'PGRST301' ||
    code === 'PGRST300' ||
    code === '401' ||
    KEY_PATTERN.test(text)
  ) {
    return 'key_invalid'
  }

  return 'other'
}

/**
 * Log the real cause with the stable `[usage]` prefix and return the class.
 * `context` names the failing step, e.g. "create usage counter".
 */
export function logMeteringError(
  context: string,
  error: MeteringDbError | null | undefined
): MeteringErrorClass | null {
  const cls = classifyMeteringError(error)
  if (!cls) return null

  switch (cls) {
    case 'tables_missing':
      console.error(METERING_TABLES_MISSING_LOG, `(${context}: ${error?.message ?? ''})`)
      break
    case 'key_invalid':
      console.error(METERING_KEY_INVALID_LOG, `(${context}: ${error?.message ?? ''})`)
      break
    case 'permission':
      console.error(METERING_PERMISSION_LOG, `(${context}: ${error?.message ?? ''})`)
      break
    default:
      console.error(`[usage] failed to ${context}:`, error?.message)
  }
  return cls
}

/** The user-facing error for a setup-class failure; null for transient ones. */
export function meteringSetupError(
  cls: MeteringErrorClass | null,
  feature: string
): MeteringSetupError | null {
  if (cls === 'tables_missing') {
    return { code: METERING_NOT_CONFIGURED, feature, message: METERING_TABLES_MISSING_MESSAGE }
  }
  if (cls === 'key_invalid' || cls === 'permission') {
    return { code: METERING_NOT_CONFIGURED, feature, message: METERING_CONFIG_MESSAGE }
  }
  return null
}
