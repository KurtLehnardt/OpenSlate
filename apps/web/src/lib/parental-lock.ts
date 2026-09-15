/**
 * Server-side parental lock enforcement.
 *
 * THE POINT OF THIS FILE. Before this PR the lock lived entirely in React
 * state: `isLocked` gated nothing, every mutation server action accepted every
 * request, and the only observable effect of enabling the lock was an icon in
 * the header. `assertParentalUnlocked` below is the boundary that was missing —
 * every gated server action calls it, and it answers from an httpOnly cookie
 * the browser cannot mint, not from anything the caller sent.
 *
 * A gate enforced in the client is not a gate. The client half (the PIN dialog,
 * `withPinCheck`) stays, because prompting before a doomed request is better UX
 * than a rejection afterwards, but it is now decoration over a real check
 * rather than the check itself.
 */

import { cookies } from 'next/headers'
import {
  UNLOCK_COOKIE_NAME,
  UNLOCK_DURATION_MS,
  signUnlockToken,
  verifyUnlockToken,
  type UnlockTokenFailure,
} from '@/lib/parental-lock-token'

export { UNLOCK_COOKIE_NAME, UNLOCK_DURATION_MS }

/**
 * The slice of a Supabase client this module uses, described structurally.
 *
 * Narrower than `SupabaseClient<Database>` on purpose: it admits both the real
 * service-role client and the E2E mock in lib/supabase/admin.ts, and it makes
 * the *shape* of the only permitted query — select an id, filter on the hash
 * being non-null — part of the type rather than a convention.
 */
interface HouseholdProbeClient {
  from(table: string): {
    select(columns: string): {
      eq(
        column: string,
        value: string
      ): {
        eq(
          column: string,
          value: string
        ): { maybeSingle(): Promise<{ data: { id: string } | null }> }
        not(
          column: string,
          operator: string,
          value: null
        ): { maybeSingle(): Promise<{ data: { id: string } | null }> }
        maybeSingle(): Promise<{ data: { id: string } | null }>
      }
    }
  }
}

/**
 * Shown to the user when a gated action is refused.
 *
 * It names the unlock affordance because there is currently nothing that
 * prompts BEFORE the request: `withPinCheck` has no call sites in the UI, so
 * the first sign of the lock is this message. The header's lock button (visible
 * whenever a PIN is configured) opens the keypad. Pre-emptive prompting is a
 * follow-up; the boundary itself does not depend on it.
 */
export const LOCKED_MESSAGE =
  'Parental lock is on. Tap the lock icon in the header to enter your PIN.'

/**
 * Is the lock switched on for this household?
 *
 * Deliberately phrased as a filter (`.not(hash, 'is', null)`) selecting only
 * `id`, so the digest is never loaded into a JavaScript variable even on the
 * server. There is no defensive need for that — this runs under the service
 * role — but a `select('parental_lock_pin_hash')` here is one careless
 * `return household` away from being the original bug again, and the filter
 * form cannot be misused that way.
 */
export async function isParentalLockEnabled(
  householdId: string,
  admin: HouseholdProbeClient
): Promise<boolean> {
  if (!householdId) return false

  const { data } = await admin
    .from('households')
    .select('id')
    .eq('id', householdId)
    .not('parental_lock_pin_hash', 'is', null)
    .maybeSingle()

  return !!data
}

export type UnlockStatus =
  | { unlocked: true; expiresAt: number }
  | { unlocked: false; reason: UnlockTokenFailure }

/**
 * Read and validate the unlock cookie for a (household, user) pair.
 *
 * Does NOT consider whether the lock is enabled — callers that need
 * "may this mutation proceed?" want `assertParentalUnlocked`, which folds both
 * questions together in the correct order.
 */
export async function readUnlockStatus(
  householdId: string,
  userId: string
): Promise<UnlockStatus> {
  const store = await cookies()
  const token = store.get(UNLOCK_COOKIE_NAME)?.value ?? null

  const result = verifyUnlockToken(token, { householdId, userId })
  if (!result.valid) {
    return { unlocked: false, reason: result.reason }
  }
  return { unlocked: true, expiresAt: result.expiresAt }
}

/**
 * Mint the unlock cookie. Call only after `verify_parental_pin` returned true.
 *
 * httpOnly is the property that matters here and is the reason this is a cookie
 * rather than a value returned to the page: the adversary is sitting at the
 * device with devtools open, and a token in localStorage or React state would
 * be readable, copyable, and — worse — the expiry would be editable. sameSite
 * 'lax' because the cookie is only ever read by same-site server actions and
 * never needs to survive a cross-site POST.
 */
export async function grantUnlock(
  householdId: string,
  userId: string
): Promise<number> {
  const issuedAt = Date.now()
  const token = signUnlockToken(householdId, userId, issuedAt)
  const store = await cookies()

  store.set(UNLOCK_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    // Seconds, and the same TTL the signature carries. Browser-side expiry is
    // a convenience only: a client that ignores Max-Age still gets rejected,
    // because the signed `ts` is what the server actually checks.
    maxAge: Math.floor(UNLOCK_DURATION_MS / 1000),
  })

  return issuedAt + UNLOCK_DURATION_MS
}

/** Drop the unlock cookie — "lock now", and used after a PIN change. */
export async function revokeUnlock(): Promise<void> {
  const store = await cookies()
  store.delete(UNLOCK_COOKIE_NAME)
}

/**
 * THE GATE. Returns `null` to proceed, or `{ error }` to return straight out of
 * the calling server action.
 *
 * Order is deliberate: the cheap "is the lock even on?" question is asked
 * first, so a household with no PIN pays one indexed lookup and no cookie work,
 * and — more importantly — a household with no PIN can never be blocked by a
 * stale or malformed cookie.
 *
 * Note what is NOT here: a role check. `docs/competitive-analysis.md` says
 * "Admin members bypass parental lock when logged in on mobile", and on mobile
 * that is sound because the phone is in the parent's pocket. On the wall
 * display the signed-in account *is* the parent's admin account with a child
 * standing in front of it, so bypassing on role would disable the feature for
 * precisely the case it exists to handle.
 */
export async function assertParentalUnlocked(
  householdId: string,
  userId: string
): Promise<{ error: string } | null> {
  // MEMBERSHIP FIRST, before this function will say anything at all about the
  // household — including whether a lock exists.
  //
  // The service-role client below bypasses RLS, and this function is named
  // `assert*`: a security boundary should hold on its own terms, not on the
  // discipline of its callers. Every current caller checks membership
  // immediately before calling, so this is redundant today; the point is that
  // it stays correct when someone later calls it from a path that forgot.
  //
  // Ordering is deliberate. Checking "is the lock enabled?" first would be one
  // query cheaper for the common no-PIN household, but it would answer that
  // question for a household the caller may not belong to — the same one-bit
  // service-role leak `getParentalLockState` had. A non-member now gets the
  // ordinary locked error, indistinguishable from a member who has not entered
  // the PIN, so there is nothing to probe with.
  const { createAdminClient } = await import('@/lib/supabase/admin')
  const admin = createAdminClient()

  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', userId)
    .maybeSingle()

  if (!callerMember) return { error: LOCKED_MESSAGE }

  // A household with no PIN configured: the lock is off, nothing to check.
  if (!(await isParentalLockEnabled(householdId, admin))) return null

  const status = await readUnlockStatus(householdId, userId)
  if (status.unlocked) return null

  return { error: LOCKED_MESSAGE }
}
