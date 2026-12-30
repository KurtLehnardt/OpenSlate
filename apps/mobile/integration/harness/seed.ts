/**
 * Seeded databases, built the way a device builds them: the real migrations
 * on an empty node:sqlite file (so the schema is always the current one),
 * then the real repositories and onboarding code. Nothing here writes SQL by
 * hand, so a seed cannot drift from what the app itself would store.
 */
import { openNodeDriver } from '../../lib/db/testing/node-driver'
import { runMigrations } from '../../lib/db/migrations'
import { ensureFreshInstallSecureReset, KV_KEYS, kvGet } from '../../lib/db/kv'
import { createRepos } from '../../lib/db/repos'
import type { Repos } from '../../lib/db/repos/types'
import type { Driver } from '../../lib/db/driver'
import { completeOnboarding, type DraftMember } from '../../lib/onboarding/setup'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { saveTodaySettings, skipTodayNotice } from '../../lib/today/store'

export interface SeedContext {
  repos: Repos
  driver: Driver
}

/** Write anything with the real repositories; the database is migrated and empty. */
export type SeedFn = (ctx: SeedContext) => Promise<void>

/**
 * 'fresh': no file at all (a new install; the app creates and migrates it).
 * 'household': a finished onboarding (SEED_HOUSEHOLD), current member Mom.
 * A function: migrated, then whatever it writes.
 */
export type Seed = 'fresh' | 'household' | SeedFn

export const SEED_HOUSEHOLD = {
  name: 'Home',
  timezone: 'America/New_York',
  members: [
    { name: 'Mom', role: 'admin', color: MEMBER_COLORS[0] },
    { name: 'Bo', role: 'child', color: MEMBER_COLORS[2] },
  ] satisfies DraftMember[],
} as const

/** A finished onboarding: household, members, current member and onboarding_complete, as the wizard saves them. */
export const seedHousehold: SeedFn = async ({ repos, driver }) => {
  await completeOnboarding(repos, driver, {
    householdName: SEED_HOUSEHOLD.name,
    timezone: SEED_HOUSEHOLD.timezone,
    members: SEED_HOUSEHOLD.members,
  })
}

/** `start`: RenderAppOptions.start (harness/app.tsx). */
export async function seedDatabase(path: string, seed: Seed, start: 'calendar' | 'default' = 'calendar'): Promise<void> {
  if (seed === 'fresh') return
  const driver = openNodeDriver(path)
  try {
    await runMigrations(driver)
    // The first launch that created this database cleared an older install's Keychain entries and
    // set the flag; do the same here so a PIN a journey puts in the Keychain survives the app's launch.
    await ensureFreshInstallSecureReset(driver)
    await (seed === 'household' ? seedHousehold : seed)({ repos: createRepos(driver), driver })
    if (start === 'calendar') {
      if ((await kvGet(driver, KV_KEYS.todayDevice)) === null) await saveTodaySettings(driver, { show: false })
      await skipTodayNotice(driver)
    }
  } finally {
    driver.close()
  }
}
