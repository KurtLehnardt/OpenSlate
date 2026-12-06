import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined }))

const { createRepos } = await import('../db/repos')
const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { loadHouseholdSnapshot } = await import('../household/current-member')
const {
  canonicalTimeZone,
  completeOnboarding,
  filterTimeZones,
  finishOnboarding,
  isOnboardingComplete,
  isValidTimeZone,
  onboardingResumeStep,
  OnboardingValidationError,
  saveOnboarding,
  timeZoneOptions,
  validateHouseholdName,
  validateMembers,
} = await import('./setup')
type Repos = ReturnType<typeof createRepos>

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  repos = createRepos(db)
})
afterEach(() => {
  db.close()
})

const mum = { name: 'Mum', color: '#4F46E5', role: 'admin' as const }
const kid = { name: 'Kid', color: '#EC4899', role: 'child' as const }

describe('validation', () => {
  it('trims the household name and rejects empty or whitespace-only names', () => {
    expect(validateHouseholdName('  The Smiths ')).toEqual({ ok: true, value: 'The Smiths' })
    expect(validateHouseholdName('').ok).toBe(false)
    expect(validateHouseholdName(' \t\n ').ok).toBe(false)
    expect(validateHouseholdName('x'.repeat(81)).ok).toBe(false)
  })

  it('accepts IANA zones (canonicalised) and rejects anything else', () => {
    expect(isValidTimeZone('Pacific/Auckland')).toBe(true)
    expect(isValidTimeZone('UTC')).toBe(true)
    expect(canonicalTimeZone('america/new_york')).toBe('America/New_York')
    expect(canonicalTimeZone(' Europe/Paris ')).toBe('Europe/Paris')
    expect(isValidTimeZone('')).toBe(false)
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false)
    expect(isValidTimeZone('+05:00 nonsense')).toBe(false)
  })

  it('lists zones, includes the device zone, and filters by query', () => {
    const zones = timeZoneOptions('Pacific/Auckland')
    expect(zones).toContain('Pacific/Auckland')
    expect(zones).toContain('UTC')
    expect(filterTimeZones(zones, 'new york')).toContain('America/New_York')
    expect(filterTimeZones(zones, 'NEW_YORK')).toContain('America/New_York')
    expect(filterTimeZones(zones, 'zzzz-no-match')).toEqual([])
    expect(filterTimeZones(zones, '', 5)).toHaveLength(5)
    // A valid zone missing from the list can still be typed.
    expect(filterTimeZones(['UTC'], 'europe/paris')[0]).toBe('Europe/Paris')
  })

  it('requires named members and at least one admin overall', () => {
    expect(() => validateMembers([], [])).toThrow(OnboardingValidationError)
    expect(() => validateMembers([], [kid])).toThrow(/admin/)
    expect(() => validateMembers([], [{ ...mum, name: '   ' }])).toThrow(/name/)
    expect(validateMembers([], [{ ...mum, name: ' Mum ' }])).toEqual([mum])
    // An admin already stored satisfies the rule.
    expect(validateMembers([{ role: 'admin' }], [kid])).toEqual([kid])
    expect(validateMembers([{ role: 'admin' }], [])).toEqual([])
  })

  it('resumes at the members step when a household exists', () => {
    expect(onboardingResumeStep(false)).toBe('household')
    expect(onboardingResumeStep(true)).toBe('members')
  })
})

describe('completeOnboarding', () => {
  it('creates the household and every member, then sets current member and onboarding_complete', async () => {
    const saved = await completeOnboarding(repos, db, {
      householdName: '  The Smiths  ',
      timezone: 'pacific/auckland',
      members: [kid, mum],
    })
    const household = await repos.households.get()
    expect(household?.name).toBe('The Smiths')
    expect(household?.timezone).toBe('Pacific/Auckland')
    const members = await repos.members.list(household!.id)
    expect(members.map((m) => [m.name, m.role])).toEqual([
      ['Kid', 'child'],
      ['Mum', 'admin'],
    ])
    // The first new ADMIN becomes the device's member, not the first member.
    expect(saved.currentMemberId).toBe(members[1].id)
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBe(members[1].id)
    expect(await isOnboardingComplete(db)).toBe(true)
    const snap = await loadHouseholdSnapshot(repos, db)
    expect(snap.onboardingComplete).toBe(true)
    expect(snap.currentMember?.name).toBe('Mum')
  })

  it('rejects an empty household name or a bad timezone without writing anything', async () => {
    await expect(
      completeOnboarding(repos, db, { householdName: '   ', timezone: 'UTC', members: [mum] })
    ).rejects.toBeInstanceOf(OnboardingValidationError)
    await expect(
      completeOnboarding(repos, db, { householdName: 'Home', timezone: 'Not/AZone', members: [mum] })
    ).rejects.toThrow(/timezone/)
    await expect(
      completeOnboarding(repos, db, { householdName: 'Home', timezone: 'UTC', members: [kid] })
    ).rejects.toThrow(/admin/)
    expect(await repos.households.get()).toBeNull()
    expect(await isOnboardingComplete(db)).toBe(false)
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBeNull()
  })

  it('rolls the household back when a member insert fails', async () => {
    let calls = 0
    const failing: Repos = {
      ...repos,
      tx: (fn) =>
        repos.tx((r) =>
          fn({
            ...r,
            members: {
              ...r.members,
              create: async (input) => {
                if (++calls === 2) throw new Error('disk full')
                return r.members.create(input)
              },
            },
          })
        ),
    }
    await expect(
      completeOnboarding(failing, db, { householdName: 'Home', timezone: 'UTC', members: [mum, kid] })
    ).rejects.toThrow('disk full')
    expect(await repos.households.get()).toBeNull()
    expect(await db.all('SELECT id FROM members')).toEqual([])
    expect(await isOnboardingComplete(db)).toBe(false)
    // And a clean retry then works (no singleton conflict left behind).
    await completeOnboarding(repos, db, { householdName: 'Home', timezone: 'UTC', members: [mum, kid] })
    expect(await isOnboardingComplete(db)).toBe(true)
  })

  it('resumes after a crash between the tx and the kv writes, reusing the household', async () => {
    // First attempt: the tx committed, then the app died before finishOnboarding.
    const first = await saveOnboarding(repos, { householdName: 'Home', timezone: 'UTC', members: [mum] })
    expect(await isOnboardingComplete(db)).toBe(false)
    const snap = await loadHouseholdSnapshot(repos, db)
    expect(snap.household).not.toBeNull()
    expect(snap.onboardingComplete).toBe(false)
    expect(onboardingResumeStep(!!snap.household)).toBe('members')

    // The resumed wizard adds a child (the admin is already stored) and may rename.
    const second = await completeOnboarding(repos, db, {
      householdName: 'Home Sweet Home',
      timezone: 'America/New_York',
      members: [kid],
    })
    expect(second.household.id).toBe(first.household.id)
    const household = await repos.households.get()
    expect(household?.name).toBe('Home Sweet Home')
    expect(household?.timezone).toBe('America/New_York')
    const members = await repos.members.list(household!.id)
    expect(members.map((m) => m.name)).toEqual(['Mum', 'Kid'])
    // No new admin was added: the stored admin becomes current.
    expect(second.currentMemberId).toBe(first.currentMemberId)
    expect(await isOnboardingComplete(db)).toBe(true)
  })

  it('a retry with no new members only finishes (no duplicate members)', async () => {
    await saveOnboarding(repos, { householdName: 'Home', timezone: 'UTC', members: [mum, kid] })
    await completeOnboarding(repos, db, { householdName: 'Home', timezone: 'UTC', members: [] })
    const household = await repos.households.get()
    expect((await repos.members.list(household!.id)).map((m) => m.name)).toEqual(['Mum', 'Kid'])
    expect(await isOnboardingComplete(db)).toBe(true)
  })

  it('finishOnboarding writes the current member before the completion flag', async () => {
    const saved = await saveOnboarding(repos, { householdName: 'Home', timezone: 'UTC', members: [mum] })
    await kvSet(db, KV_KEYS.currentMemberId, 'stale')
    await finishOnboarding(db, saved.currentMemberId)
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBe(saved.currentMemberId)
    expect(await kvGet(db, KV_KEYS.onboardingComplete)).toBe('1')
  })
})
