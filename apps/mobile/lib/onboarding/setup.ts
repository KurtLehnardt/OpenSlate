/**
 * First-run setup: validating the wizard's input and writing the household,
 * its members and the device's onboarding state.
 *
 * Kept out of app/onboarding so it can be tested against a real database.
 *
 * Write order (crash safety):
 *   1. saveOnboarding(): ONE repos.tx creates the household (or reuses the
 *      one already there) and every new member. Either all of it commits or
 *      none of it does.
 *   2. finishOnboarding(): AFTER that commit, kv current_member_id, the
 *      device mode chosen in the wizard (shared display or personal, issue
 *      #366) and then onboarding_complete are written.
 * A crash between 1 and 2 leaves a household without onboarding_complete.
 * The route gate sends that state back to the wizard, which resumes at the
 * members step (see onboardingResumeStep); saveOnboarding() then reuses the
 * existing household instead of failing on the households singleton.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvRemove, kvSet } from '../db/kv'
import { parseDeviceMode, type DeviceMode } from '../device-mode'
import type { HouseholdRecord, MemberRecord } from '../db/rows'
import type { Repos } from '../db/repos/types'
import { resolveCurrentMember } from '../household/current-member'
import { canonicalTimeZone, isValidTimeZone, timeZoneOptions } from '../timezones'

export type MemberRole = MemberRecord['role']

export const MEMBER_ROLES: readonly MemberRole[] = ['admin', 'member', 'child']

/** A member typed into the wizard, not stored yet. */
export interface DraftMember {
  name: string
  color: string
  role: MemberRole
}

export interface OnboardingInput {
  householdName: string
  timezone: string
  /** Members to create. With the ones already stored, at least one must be an admin. */
  members: readonly DraftMember[]
}

/** Thrown for input the user can fix; `message` is shown as is. */
export class OnboardingValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OnboardingValidationError'
  }
}

export const HOUSEHOLD_NAME_MAX = 80
export const MEMBER_NAME_MAX = 60

/** The trimmed household name, or an error message when it cannot be used. */
export function validateHouseholdName(name: string): { ok: true; value: string } | { ok: false; error: string } {
  const value = name.trim()
  if (!value) return { ok: false, error: 'Enter a name for your household.' }
  if (value.length > HOUSEHOLD_NAME_MAX) {
    return { ok: false, error: `Keep the household name under ${HOUSEHOLD_NAME_MAX} characters.` }
  }
  return { ok: true, value }
}

// The zone primitives live in lib/timezones (pure, no db imports) so the
// picker helpers and their tests do not pull in the database layer.
export { canonicalTimeZone, isValidTimeZone, timeZoneOptions }

const normalizeQuery = (s: string) => s.trim().toLowerCase().replace(/[\s_]+/g, ' ')

/**
 * Zones matching `query` (case-insensitive; spaces and underscores are the
 * same), at most `limit`. When the query itself is a valid zone missing from
 * `zones`, its canonical name comes first so any Intl-valid zone can be
 * picked by typing it.
 */
export function filterTimeZones(zones: readonly string[], query: string, limit = 50): string[] {
  const q = normalizeQuery(query)
  const matches = q ? zones.filter((z) => normalizeQuery(z).includes(q)) : [...zones]
  const typed = canonicalTimeZone(query)
  if (typed && !matches.includes(typed)) matches.unshift(typed)
  return matches.slice(0, limit)
}

/**
 * Checks the draft members against the ones already stored. Resolves the
 * trimmed drafts, or throws OnboardingValidationError: every name must be
 * non-empty, every role known, and at least one admin must exist overall.
 */
export function validateMembers(
  existing: readonly Pick<MemberRecord, 'role'>[],
  drafts: readonly DraftMember[]
): DraftMember[] {
  const cleaned = drafts.map((m) => ({ ...m, name: m.name.trim() }))
  for (const m of cleaned) {
    if (!m.name) throw new OnboardingValidationError('Every member needs a name.')
    if (m.name.length > MEMBER_NAME_MAX) {
      throw new OnboardingValidationError(`Keep member names under ${MEMBER_NAME_MAX} characters.`)
    }
    if (!MEMBER_ROLES.includes(m.role)) throw new OnboardingValidationError(`Unknown role "${m.role}".`)
    if (!m.color) throw new OnboardingValidationError(`Pick a colour for ${m.name}.`)
  }
  const hasAdmin = existing.some((m) => m.role === 'admin') || cleaned.some((m) => m.role === 'admin')
  if (!hasAdmin) throw new OnboardingValidationError('Add at least one admin who manages the household.')
  return cleaned
}

/** Validated, trimmed input, or OnboardingValidationError. */
export function validateOnboardingInput(
  input: OnboardingInput,
  existing: readonly Pick<MemberRecord, 'role'>[] = []
): { householdName: string; timezone: string; members: DraftMember[] } {
  const name = validateHouseholdName(input.householdName)
  if (!name.ok) throw new OnboardingValidationError(name.error)
  const timezone = canonicalTimeZone(input.timezone)
  if (!timezone) throw new OnboardingValidationError(`"${input.timezone}" is not a timezone this device recognises.`)
  return { householdName: name.value, timezone, members: validateMembers(existing, input.members) }
}

export interface SavedOnboarding {
  household: HouseholdRecord
  /** The members created by this call, in input order. */
  created: MemberRecord[]
  /** Every active member after the save (sort_order asc). */
  members: MemberRecord[]
  /** Who this device should start as: the first new admin, else the first stored admin. */
  currentMemberId: string
}

/**
 * Step 1 of the write: ONE transaction that creates the household (or, when a
 * previous attempt committed it, updates its name and timezone) and every
 * draft member. Throws OnboardingValidationError before touching the database
 * for bad input; any database error rolls the whole transaction back.
 */
export async function saveOnboarding(repos: Repos, input: OnboardingInput): Promise<SavedOnboarding> {
  return repos.tx(async (r) => {
    const existingHousehold = await r.households.get()
    const existingMembers = existingHousehold ? await r.members.list(existingHousehold.id) : []
    const valid = validateOnboardingInput(input, existingMembers)

    let household: HouseholdRecord
    if (!existingHousehold) {
      household = await r.households.create({ name: valid.householdName, timezone: valid.timezone })
    } else if (existingHousehold.name !== valid.householdName || existingHousehold.timezone !== valid.timezone) {
      household = (await r.households.update({ name: valid.householdName, timezone: valid.timezone })) ?? existingHousehold
    } else {
      household = existingHousehold
    }

    const created: MemberRecord[] = []
    for (const m of valid.members) {
      created.push(await r.members.create({ household_id: household.id, name: m.name, color: m.color, role: m.role }))
    }
    const members = await r.members.list(household.id)
    const current = created.find((m) => m.role === 'admin') ?? resolveCurrentMember(members, null)
    if (!current) throw new OnboardingValidationError('Add at least one member.')
    return { household, created, members, currentMemberId: current.id }
  })
}

/**
 * Step 2, only after saveOnboarding() committed: make `currentMemberId` this
 * device's member, store the device mode the wizard asked for (issue #366;
 * kv, this device only, and no "this device is now…" notice is owed), then
 * mark onboarding complete (in that order, in one kv transaction on the app
 * driver, never inside repos.tx). Without a mode, none is written: the first
 * read then gives the default for this kind of device, with the notice.
 */
export async function finishOnboarding(d: Driver, currentMemberId: string, deviceMode?: DeviceMode): Promise<void> {
  const mode = deviceMode === undefined ? null : parseDeviceMode(deviceMode)
  if (deviceMode !== undefined && !mode) throw new OnboardingValidationError('Choose where this device will live.')
  await d.tx(async (t) => {
    await kvSet(t, KV_KEYS.currentMemberId, currentMemberId)
    if (mode) {
      await kvSet(t, KV_KEYS.deviceMode, mode)
      await kvRemove(t, KV_KEYS.deviceModeNotice)
    }
    await kvSet(t, KV_KEYS.onboardingComplete, '1')
  })
}

/** saveOnboarding() then finishOnboarding(). */
export async function completeOnboarding(repos: Repos, d: Driver, input: OnboardingInput, deviceMode?: DeviceMode): Promise<SavedOnboarding> {
  const saved = await saveOnboarding(repos, input)
  await finishOnboarding(d, saved.currentMemberId, deviceMode)
  return saved
}

export async function isOnboardingComplete(d: Driver): Promise<boolean> {
  return (await kvGet(d, KV_KEYS.onboardingComplete)) === '1'
}

/** 'device': "Where will this device live?" (shared family display or personal, issue #366). */
export type WizardStep = 'household' | 'members' | 'pin' | 'device' | 'notifications'

export const WIZARD_STEPS: readonly WizardStep[] = ['household', 'members', 'pin', 'device', 'notifications']

/**
 * Where the wizard starts: at the household step on a fresh install, at the
 * members step when a household was saved but onboarding never finished (a
 * crash between saveOnboarding and finishOnboarding).
 */
export function onboardingResumeStep(hasHousehold: boolean): WizardStep {
  return hasHousehold ? 'members' : 'household'
}
