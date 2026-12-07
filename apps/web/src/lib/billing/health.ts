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
    select(
      columns: string,
      options: { count: 'exact'; head: true }
    ): { limit(n: number): PromiseLike<ProbeResult> }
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
        const { error, status } = await client
          .from(table)
          .select('*', { count: 'exact', head: true })
          .limit(1)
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
