/**
 * Loading and saving the sleep mode settings. Bedtime and wake time are the
 * household's sleep_start / sleep_end columns, written through the households
 * repository (so the change_log trigger and the change bus see them); the
 * weekdays and the dim clock are a small kv object (KV_KEYS.sleepSettings, in
 * BACKUP_KV_KEYS). Splitting and validating live in ./sleep-window.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'
import { createHouseholdsRepo } from '../db/repos/households'
import {
  parseSleepExtras,
  planSleepWrite,
  serializeSleepExtras,
  sleepSettingsFrom,
  type SleepExtras,
  type SleepSettings,
} from './sleep-window'

export async function loadSleepExtras(d: Driver): Promise<SleepExtras> {
  return parseSleepExtras(await kvGet(d, KV_KEYS.sleepSettings))
}

/** The settings as stored. With no household yet (before onboarding) sleep mode is off. */
export async function loadSleepSettings(d: Driver): Promise<SleepSettings> {
  const household = await createHouseholdsRepo(d).get()
  return sleepSettingsFrom(household, await loadSleepExtras(d))
}

export type SleepPatch = Partial<SleepSettings> | ((current: SleepSettings) => Partial<SleepSettings>)

/**
 * Apply `patch` (a patch, or a function of the stored settings) and save. The
 * read and the writes are one transaction, so two quick changes (a switch and
 * a chip) cannot overwrite each other with a stale copy. Resolves the saved
 * settings. Changing nothing writes nothing.
 */
export async function patchSleepSettings(d: Driver, patch: SleepPatch): Promise<SleepSettings> {
  return d.tx(async (t) => {
    const households = createHouseholdsRepo(t)
    const household = await households.get()
    const stored = await loadSleepExtras(t)
    const current = sleepSettingsFrom(household, stored)
    const plan = planSleepWrite(current, typeof patch === 'function' ? patch(current) : patch, stored)
    // Without a household there is no row to hold the times: nothing to change.
    if (household && plan.columns) await households.update(plan.columns)
    if (plan.extras) await kvSet(t, KV_KEYS.sleepSettings, serializeSleepExtras(plan.extras))
    return sleepSettingsFrom(household ? { ...household, ...plan.columns } : null, plan.extras ?? stored)
  })
}
