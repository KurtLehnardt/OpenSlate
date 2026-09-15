'use server'

/**
 * Parental lock server actions.
 *
 * Every PIN comparison in the web app now happens here and, from here, inside
 * Postgres. The browser sends a candidate PIN and receives a boolean; it never
 * sees the digest, never sees a salt, and cannot mint its own unlock.
 *
 * These call the SAME RPCs the mobile app calls — `verify_parental_pin` and
 * `set_parental_pin` from migration 00032 — rather than a web-specific
 * reimplementation. One implementation of a security check is the only number
 * that stays correct.
 */

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  grantUnlock,
  isParentalLockEnabled,
  readUnlockStatus,
  revokeUnlock,
} from '@/lib/parental-lock'

export interface UnlockResult {
  success?: true
  /** Epoch ms at which this unlock lapses; drives the client countdown. */
  expiresAt?: number
  error?: string
  /** True when the RPC threw PT429 — the UI hides the keypad instead of shaking it. */
  throttled?: boolean
}

/**
 * `verify_parental_pin` raises with a custom SQLSTATE rather than returning
 * false when the caller is locked out; PostgREST forwards the SQLSTATE as
 * `code`. Recognised here so the user is told to wait instead of being told
 * their correct PIN is wrong.
 */
const THROTTLED_SQLSTATE = 'PT429'
/** Raised when a row still holds a pre-00037 PBKDF2 digest. */
const LEGACY_PIN_SQLSTATE = '22023'

/**
 * Exchange a PIN for an unlock cookie.
 *
 * The RPC is called with the END USER'S client, not the service-role client, on
 * purpose: `verify_parental_pin` scopes itself with `auth.uid()` — for the
 * membership check, and for the per-caller throttle ledger. A service-role call
 * has no `auth.uid()`, so it would return false for every PIN, and a
 * service-role call that "worked" would attribute every household member's
 * failed guesses to one shared bucket.
 */
export async function unlockParentalLock(
  householdId: string,
  pin: string
): Promise<UnlockResult> {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return { error: 'Not authenticated' }
  if (!householdId) return { error: 'Missing household' }

  // Shape check only. Whether the PIN is *correct* is decided in the database;
  // rejecting obvious garbage here just avoids a bcrypt round trip and, more
  // usefully, avoids burning one of the caller's five throttled attempts on a
  // partially typed PIN.
  if (!/^\d{4}$/.test(pin ?? '')) {
    return { error: 'PIN must be 4 digits' }
  }

  const { data, error } = await supabase.rpc('verify_parental_pin', {
    p_household_id: householdId,
    p_pin: pin,
  })

  if (error) {
    if (error.code === THROTTLED_SQLSTATE) {
      return { error: error.message, throttled: true }
    }
    if (error.code === LEGACY_PIN_SQLSTATE) {
      return {
        error:
          'This PIN was stored in an old format and must be set again from Household Settings.',
      }
    }
    return { error: 'Could not verify PIN. Please try again.' }
  }

  if (data !== true) {
    // Intentionally generic and identical for "wrong PIN" and "not a member of
    // this household": distinguishing them would tell a guesser which of the
    // two they got wrong.
    return { error: 'Incorrect PIN' }
  }

  const expiresAt = await grantUnlock(householdId, user.id)
  return { success: true, expiresAt }
}

/** Re-lock immediately — the header lock button, and after a PIN change. */
export async function lockParentalLock(): Promise<{ success: true }> {
  await revokeUnlock()
  return { success: true }
}

export interface ParentalLockState {
  enabled: boolean
  unlocked: boolean
  expiresAt: number | null
}

/**
 * Current lock state for this household and this session.
 *
 * The client provider calls this on mount so that a page navigation or refresh
 * does not re-prompt for a PIN that is still within its window — the unlock
 * lives in an httpOnly cookie the client cannot read for itself.
 *
 * Reveals only whether a lock exists and whether this session already
 * satisfied it — but only for a household the caller actually belongs to.
 */
export async function getParentalLockState(
  householdId: string
): Promise<ParentalLockState> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user || !householdId) {
    return { enabled: false, unlocked: false, expiresAt: null }
  }

  const admin = createAdminClient()

  // MEMBERSHIP CHECK. `householdId` is a server-action argument, so it is
  // attacker-controlled, and `createAdminClient()` bypasses RLS — without this,
  // any signed-in user who knows (or guesses) another household's UUID could
  // call this action and learn whether that family has a parental lock
  // configured. One bit, but it is one bit of someone else's household read
  // with a service-role key, which is exactly the class of mistake this PR is
  // about. An earlier revision of this file asserted in its own docstring that
  // the action was "safe to expose"; the CI guard ratchet disagreed and was
  // right.
  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (!callerMember) {
    return { enabled: false, unlocked: false, expiresAt: null }
  }

  const enabled = await isParentalLockEnabled(householdId, admin)
  if (!enabled) return { enabled: false, unlocked: false, expiresAt: null }

  const status = await readUnlockStatus(householdId, user.id)
  return {
    enabled: true,
    unlocked: status.unlocked,
    expiresAt: status.unlocked ? status.expiresAt : null,
  }
}

/**
 * Set, change, or clear the household PIN.
 *
 * Replaces `updateParentalLockPin`, which took a hash and a salt computed in
 * the browser and wrote them straight to the column. Here the server receives
 * only the PIN itself and never hashes it in JavaScript; `set_parental_pin`
 * does the bcrypt inside the database.
 *
 * `currentPin` is verified through the same throttled RPC as a normal unlock,
 * so "change the PIN" is not a cheaper oracle than "enter the PIN" — without
 * that, a child could brute-force via this action instead.
 *
 * @param newPin `null` disables the lock.
 */
export async function setParentalPin(
  householdId: string,
  currentPin: string | null,
  newPin: string | null
): Promise<{ success?: true; error?: string; throttled?: boolean }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return { error: 'Not authenticated' }
  if (!householdId) return { error: 'Missing household' }

  if (newPin !== null && !/^\d{4}$/.test(newPin)) {
    return { error: 'PIN must be exactly 4 digits' }
  }

  const admin = createAdminClient()

  // `set_parental_pin` enforces admin itself and returns false if the caller is
  // not one; this pre-check exists only to turn that silent false into a
  // specific message.
  const { data: member } = await admin
    .from('members')
    .select('role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (member?.role !== 'admin') {
    return { error: 'Only admins can manage parental lock' }
  }

  // Knowing the current PIN is required to replace or remove it. Skipped only
  // when there is no PIN to know.
  if (await isParentalLockEnabled(householdId, admin)) {
    const check = await unlockParentalLock(householdId, currentPin ?? '')
    if (check.error) {
      return {
        error: check.error === 'PIN must be 4 digits' ? 'Enter your current PIN' : check.error,
        throttled: check.throttled,
      }
    }
  }

  const { data, error } = await supabase.rpc('set_parental_pin', {
    p_household_id: householdId,
    p_pin: newPin,
  })

  if (error) return { error: error.message }
  if (data !== true) return { error: 'Only admins can manage parental lock' }

  // A PIN change invalidates the unlock that authorised it. The parent re-enters
  // the new PIN once; the alternative is a window in which a cookie minted
  // against a PIN that no longer exists still opens the lock — which is exactly
  // what someone changing the PIN is trying to stop.
  await revokeUnlock()

  revalidatePath('/', 'layout')
  return { success: true }
}
