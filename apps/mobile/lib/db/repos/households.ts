import { emit, emitAll } from '../bus'
import type { Driver, SqlValue } from '../driver'
import { decodeRow, encodeRow, type HouseholdRecord } from '../rows'
import { generateId } from '../../utils'
import { deviceTimeZone } from '../../wallclock'
import type { HouseholdsRepo, HouseholdSettingsPatch, Patch } from './types'

const TABLE = 'households'

/** Columns update() never writes: the id is fixed, updated_at is the trigger's job. */
const NOT_UPDATABLE = new Set(['id', 'created_at', 'updated_at'])

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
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
      const cols = encodeRow(TABLE, {
        ...input,
        id: input.id ?? generateId(),
        // Never the schema's 'UTC' placeholder unless the caller asks for it.
        timezone: input.timezone ?? deviceTimeZone(),
      })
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
      const { changes } = await d.run('DELETE FROM households')
      // The cascade wipes every household-scoped table.
      if (changes > 0) emitAll()
      return changes > 0
    },
  }
}
