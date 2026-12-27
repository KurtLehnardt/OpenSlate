import { emit, emitAll } from '../bus'
import type { Driver, SqlValue } from '../driver'
import { decodeRow, encodeRow, type HouseholdRecord } from '../rows'
import { generateId } from '../../utils'
import { deviceTimeZone } from '../../wallclock'
import type { HouseholdsRepo, HouseholdSettingsPatch, Patch } from './types'

const TABLE = 'households'

/** Columns update() never writes: the id is fixed, updated_at is the trigger's job. */
const NOT_UPDATABLE = new Set(['id', 'created_at', 'updated_at'])

/**
 * kv keys that belong to the household and go with it on remove(). Literal
 * names (they must equal KV_KEYS.currentMemberId / tappedMemberId /
 * onboardingComplete in lib/db/kv.ts; households.test.ts checks that): kv.ts imports
 * expo-secure-store, which cannot load under Node, and every test that builds
 * createRepos() would then fail to load.
 */
export const HOUSEHOLD_KV_KEYS = ['current_member_id', 'tapped_member_id', 'onboarding_complete'] as const

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Throws a clear error unless `tz` is an IANA zone this runtime's Intl accepts. */
export function assertTimeZone(tz: unknown): asserts tz is string {
  let ok = typeof tz === 'string' && tz.length > 0
  if (ok) {
    try {
      new Intl.DateTimeFormat(undefined, { timeZone: tz as string })
    } catch {
      ok = false
    }
  }
  if (!ok) throw new RangeError(`households.timezone must be an IANA timezone name such as 'Europe/Paris'; got ${JSON.stringify(tz)}`)
}

/**
 * The single local household (households.singleton is UNIQUE and CHECKed to
 * 1, so a second INSERT fails in SQL rather than by a JS pre-check).
 */
export function createHouseholdsRepo(d: Driver): HouseholdsRepo {
  async function get(): Promise<HouseholdRecord | null> {
    const raw = await d.get<Record<string, unknown>>('SELECT * FROM households LIMIT 1')
    return raw ? decodeRow(TABLE, raw) : null
  }

  async function update(patch: Patch<HouseholdRecord>): Promise<HouseholdRecord | null> {
    if (patch.settings !== undefined && !isPlainObject(patch.settings)) {
      throw new TypeError('households.update: settings must be an object (it is merged with json_patch)')
    }
    if (patch.timezone !== undefined) assertTimeZone(patch.timezone)
    const cols = encodeRow(TABLE, patch)
    const sets: string[] = []
    const params: SqlValue[] = []
    for (const [col, value] of Object.entries(cols)) {
      if (NOT_UPDATABLE.has(col)) continue
      // RFC 7396 merge: never replace the whole settings object.
      sets.push(col === 'settings' ? 'settings = json_patch(settings, ?)' : `${col} = ?`)
      params.push(value)
    }
    if (sets.length === 0) return get()
    const { changes } = await d.run(`UPDATE households SET ${sets.join(', ')}`, params)
    if (changes === 0) return null
    emit(TABLE)
    return get()
  }

  return {
    get,

    async create(input) {
      // Never the schema's 'UTC' placeholder unless the caller asks for it.
      const timezone = input.timezone ?? deviceTimeZone()
      assertTimeZone(timezone)
      const cols = encodeRow(TABLE, { ...input, id: input.id ?? generateId(), timezone })
      const names = Object.keys(cols)
      const created = await d.get<Record<string, unknown>>(
        `INSERT INTO households (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')}) RETURNING *`,
        Object.values(cols)
      )
      emit(TABLE)
      return decodeRow(TABLE, created!)
    },

    update,

    patchSettings(partial: HouseholdSettingsPatch) {
      return update({ settings: partial as HouseholdRecord['settings'] })
    },

    async remove() {
      // One transaction: the household (cascading to every household-scoped
      // table) and the kv entries that point into it go together.
      const changes = await d.tx(async (t) => {
        const res = await t.run('DELETE FROM households')
        const kv = await t.run(
          `DELETE FROM kv WHERE key IN (${HOUSEHOLD_KV_KEYS.map(() => '?').join(', ')})`,
          HOUSEHOLD_KV_KEYS
        )
        return { households: res.changes, kv: kv.changes }
      })
      if (changes.households > 0) emitAll()
      else if (changes.kv > 0) emit('kv')
      return changes.households > 0
    },
  }
}
