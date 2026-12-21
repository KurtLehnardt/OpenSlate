import type { Driver } from './driver'
import { openExpoDriver } from './expo-driver'
import { ensureFreshInstallSecureReset } from './kv'
import { compactChangeLog, runMigrations } from './migrations'
import { ensurePantryKeys } from './pantry-keys'
import { logError } from '../logger'
import { mark } from '../startup/trace'
import { createRepos } from './repos'
import type { RepoHooks, Repos } from './repos/types'

// Deliberately does NOT delete the legacy skylite.db: it may still hold an
// old offline cache and unsent writes from the removed cloud design, and
// deleting a user's file is not this cleanup's call. See deleteLegacyDatabase().

/**
 * Side effects the repositories ask for. Loaded on demand so the file module
 * (native expo-file-system) is not pulled into every test that opens the db.
 */
const repoHooks: RepoHooks = {
  releaseRewardImage: (value) => {
    void import('../reward-image-files').then((m) => m.deleteRewardImageValue(value)).catch(() => {})
  },
  releaseMediaFile: (fileName) => {
    void import('../media-files').then((m) => m.deleteMediaFile(fileName)).catch(() => {})
  },
}

let pending: Promise<Driver> | null = null
let repos: { driver: Driver; repos: Repos } | null = null

async function open(): Promise<Driver> {
  mark('db:open')
  const d = await openExpoDriver()
  mark('db:migrate')
  const version = await runMigrations(d)
  mark('db:secure-reset', `v${version}`)
  // A fresh database (first run, reinstall) must not inherit the PIN and
  // lockout state the Keychain kept from an earlier install.
  await ensureFreshInstallSecureReset(d)
  mark('db:pantry-keys')
  // Pantry name_keys follow INGREDIENT_KEY_VERSION.storage: re-key and merge
  // duplicates in one transaction when the stored version differs. A failure
  // rolls back and must not stop the app from opening; the next pantry write
  // runs the same check.
  try {
    await ensurePantryKeys(d)
  } catch (err) {
    logError('db.pantry-keys', err)
  }
  mark('db:compact')
  await compactChangeLog(d)
  mark('db:ready')
  return d
}

/**
 * The app-wide database driver. Opened, migrated and compacted on first
 * call; every later call (including concurrent ones during startup) shares
 * the same promise.
 *
 * Application code should use `getRepos()` instead. Never call this from
 * inside a transaction callback (it is the outer driver; using it there
 * deadlocks), and never from lib/db/repos/ (lint-enforced).
 */
export function getDb(): Promise<Driver> {
  if (!pending) {
    pending = open().catch((err) => {
      // Let the next call retry instead of caching a rejected promise forever.
      pending = null
      throw err
    })
  }
  return pending
}

/** The app-wide repositories over `getDb()`. Use `repos.tx(r => ...)` for atomic work. */
export async function getRepos(): Promise<Repos> {
  const d = await getDb()
  if (!repos || repos.driver !== d) repos = { driver: d, repos: createRepos(d, repoHooks) }
  return repos.repos
}

/**
 * Tests only: replace the singleton with `driver` (already migrated, e.g. an
 * in-memory node driver), or clear it with `null`.
 */
export function resetDbForTests(driver: Driver | null = null): void {
  pending = driver ? Promise.resolve(driver) : null
  repos = null
}
