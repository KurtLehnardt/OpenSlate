/**
 * Unlock tokens for the parental lock.
 *
 * WHAT THIS TOKEN IS. Proof that *someone entered the correct PIN in this
 * browser, for this household, as this user, within the last few minutes*. It
 * is minted only by `unlockParentalLock`, and only after
 * `public.verify_parental_pin` — which compares the PIN inside the database and
 * throttles wrong guesses — has returned true. It is handed back to the browser
 * as an httpOnly cookie, so page JavaScript cannot read it, mint it, or extend
 * it; the only way to obtain one is to know the PIN.
 *
 * WHY HMAC AND NOT ENCRYPTION. The payload holds no secret: a household id, a
 * user id, a timestamp, a nonce. All three identifiers are already known to the
 * client. What matters is that the client cannot *forge* or *edit* one, which
 * is integrity, not confidentiality — so this reuses the HMAC-signed,
 * timestamped, base64url state format the OAuth connect/callback routes already
 * use (see app/api/calendar-sync/google/{connect,callback}/route.ts) rather
 * than the AES-256-GCM helper in lib/crypto.ts, which exists for data that must
 * stay hidden from the party holding it (provider refresh tokens).
 *
 * WHAT IT BINDS. Signature, expiry, household, and user are all checked:
 *   - a token whose payload was edited fails the HMAC check;
 *   - a token older than TTL fails on `ts`, so a cookie copied off the display
 *     is useless minutes later;
 *   - a token minted for household A does not unlock household B, which
 *     matters because a parent can belong to several households and switch
 *     between them without re-authenticating;
 *   - a token minted for user A does not unlock for user B, so it cannot be
 *     replayed into another family member's session.
 *
 * WHAT IT DOES NOT DEFEND AGAINST, deliberately: a holder of ENCRYPTION_KEY
 * (they can already decrypt every stored OAuth token, so the PIN is the least
 * of it), and an attacker who has the PIN. See the PR body for the full threat
 * model.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'crypto'

/**
 * Name of the httpOnly cookie carrying the token.
 *
 * Prefixed to match the app's other cookies (`skylite-selected-household`).
 */
export const UNLOCK_COOKIE_NAME = 'skylite-parental-unlock'

/**
 * How long one PIN entry keeps the lock open.
 *
 * Five minutes, which is what Household Settings has always advertised
 * ("After entering the correct PIN, the lock stays open for 5 minutes") and
 * what the client provider used for its in-memory timer. The cookie's Max-Age
 * and the signed `ts` are both derived from this constant, so the browser and
 * the server expire together and there is no window where the UI believes it is
 * unlocked but every mutation is rejected.
 */
export const UNLOCK_DURATION_MS = 5 * 60 * 1000

export interface UnlockTokenPayload {
  /** Household this unlock applies to. */
  hid: string
  /** auth.users id the unlock was minted for. */
  uid: string
  /** Issued-at, epoch milliseconds. */
  ts: number
  /** Random, so two unlocks in the same millisecond are still distinct tokens. */
  n: string
}

export type UnlockTokenFailure =
  | 'missing'
  | 'malformed'
  | 'bad-signature'
  | 'expired'
  | 'household-mismatch'
  | 'user-mismatch'

export type UnlockTokenResult =
  | { valid: true; payload: UnlockTokenPayload; expiresAt: number }
  | { valid: false; reason: UnlockTokenFailure }

/**
 * The OAuth routes key their state HMAC off ENCRYPTION_KEY; same key, same
 * reason — it is the one secret already required to be present and 32 bytes of
 * entropy in every deployed environment.
 *
 * Throwing rather than falling back to a default is load-bearing. A default
 * key would make every token in every deployment forgeable by anyone who read
 * this file, and the failure would be invisible because the lock would still
 * appear to work.
 */
function getHmacKey(): string {
  const key = process.env.ENCRYPTION_KEY
  if (!key) throw new Error('ENCRYPTION_KEY is not set')
  return key
}

function hmac(json: string): string {
  return createHmac('sha256', getHmacKey()).update(json).digest('hex')
}

/**
 * Mint a token. `now` is injectable so tests can produce an already-expired
 * token without sleeping.
 */
export function signUnlockToken(
  householdId: string,
  userId: string,
  now: number = Date.now()
): string {
  const payload: UnlockTokenPayload = {
    hid: householdId,
    uid: userId,
    ts: now,
    n: randomBytes(9).toString('base64url'),
  }
  const json = JSON.stringify(payload)
  return Buffer.from(`${json}.${hmac(json)}`).toString('base64url')
}

/**
 * Verify a token against the household and user it must be bound to.
 *
 * Order matters: signature before payload interpretation, so nothing derived
 * from an unauthenticated payload is ever acted on — not even to decide which
 * error to report.
 */
export function verifyUnlockToken(
  token: string | null | undefined,
  expected: { householdId: string; userId: string; now?: number }
): UnlockTokenResult {
  if (!token) return { valid: false, reason: 'missing' }

  const now = expected.now ?? Date.now()

  let json: string
  let receivedHmac: string
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf-8')
    // lastIndexOf, not indexOf: the JSON body can legitimately contain a dot
    // (base64url nonces do not, but ids from a future payload version might),
    // and splitting on the first one would silently truncate the signed body.
    const dotIndex = decoded.lastIndexOf('.')
    if (dotIndex === -1) return { valid: false, reason: 'malformed' }
    json = decoded.slice(0, dotIndex)
    receivedHmac = decoded.slice(dotIndex + 1)
  } catch {
    return { valid: false, reason: 'malformed' }
  }

  const expectedHmac = hmac(json)

  // timingSafeEqual throws on a length mismatch rather than returning false, so
  // the lengths are compared first. A wrong length is by definition a wrong
  // signature and leaks nothing — every honest signature is the same length.
  const received = Buffer.from(receivedHmac, 'hex')
  const computed = Buffer.from(expectedHmac, 'hex')
  if (received.length !== computed.length) {
    return { valid: false, reason: 'bad-signature' }
  }
  if (!timingSafeEqual(received, computed)) {
    return { valid: false, reason: 'bad-signature' }
  }

  let payload: UnlockTokenPayload
  try {
    payload = JSON.parse(json)
  } catch {
    return { valid: false, reason: 'malformed' }
  }

  if (
    typeof payload?.hid !== 'string' ||
    typeof payload?.uid !== 'string' ||
    typeof payload?.ts !== 'number' ||
    !Number.isFinite(payload.ts)
  ) {
    return { valid: false, reason: 'malformed' }
  }

  // `now - ts` rather than `ts + TTL < now` so a token stamped in the future —
  // only reachable by forging, which the HMAC already prevents, or by a clock
  // step — does not read as valid forever.
  const age = now - payload.ts
  if (age < 0 || age > UNLOCK_DURATION_MS) {
    return { valid: false, reason: 'expired' }
  }

  if (payload.hid !== expected.householdId) {
    return { valid: false, reason: 'household-mismatch' }
  }
  if (payload.uid !== expected.userId) {
    return { valid: false, reason: 'user-mismatch' }
  }

  return { valid: true, payload, expiresAt: payload.ts + UNLOCK_DURATION_MS }
}
