import { classifyMeteringError, type MeteringDbError } from './metering-errors'

/**
 * Probe the tables the usage meter needs. Pure over an injected client so it
 * can be tested without Supabase; callers pass the service-role admin client.
 */

export const METERING_TABLES = ['usage_counters', 'usage_events', 'subscriptions'] as const

export interface MeteringHealth {
  readonly ok: boolean
  /** Required tables PostgREST could not find. */
  readonly missing: string[]
  /** SUPABASE_SERVICE_ROLE_KEY was rejected. */
  readonly keyInvalid: boolean
  /** The key works but may not read the tables. */
  readonly permissionDenied: boolean
  /** Tables whose probe failed for some other (likely transient) reason. */
  readonly failed: string[]
}

interface ProbeResult {
  error: MeteringDbError | null
  status?: number | null
}

/** The slice of the Supabase client this check needs. */
export interface MeteringProbeClient {
  from(table: string): {
    select(columns: string): { limit(n: number): PromiseLike<ProbeResult> }
  }
}

export async function checkMeteringHealth(admin: unknown): Promise<MeteringHealth> {
  const client = admin as MeteringProbeClient
  const missing: string[] = []
  const failed: string[] = []
  let keyInvalid = false
  let permissionDenied = false

  await Promise.all(
    METERING_TABLES.map(async (table) => {
      try {
        // A real GET, not HEAD. For a missing table PostgREST answers a HEAD with
        // a 404 and no body, and postgrest-js turns that into status 204 with
        // error null, i.e. a healthy-looking result. A GET carries the JSON
        // error body (PGRST205) that the classifier needs. `household_id`
        // exists on every probed table.
        const { error, status } = await client.from(table).select('household_id').limit(1)
        // postgrest-js maps a 404 with an EMPTY body (a proxy or gateway in
        // front of PostgREST, or a HEAD) to status 204 with error null. A GET
        // on a table that exists answers 200, so 204 here means "not found".
        if (!error && status === 204) {
          missing.push(table)
          return
        }
        const cls = classifyMeteringError(error ? { ...error, status: error.status ?? status } : null)
        if (cls === 'tables_missing') missing.push(table)
        else if (cls === 'key_invalid') keyInvalid = true
        else if (cls === 'permission') permissionDenied = true
        else if (cls === 'other') failed.push(table)
      } catch {
        failed.push(table)
      }
    })
  )

  missing.sort()
  failed.sort()
  return {
    ok: missing.length === 0 && !keyInvalid && !permissionDenied && failed.length === 0,
    missing,
    keyInvalid,
    permissionDenied,
    failed,
  }
}
