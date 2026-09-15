/**
 * Best-effort in-memory rate limiter shared by the edge functions.
 *
 * KNOWN LIMITATION — read before relying on this for anything that matters.
 * State lives in the isolate, so:
 *   - every function has its OWN counters (three functions import this, they
 *     do not share a budget);
 *   - counters reset whenever the isolate is evicted, which for a low-traffic
 *     function can be between every request. A "100 searches per day" limit is
 *     therefore a ceiling per isolate lifetime, not per day.
 *
 * It is retained as cheap burst protection. Anything that must actually be
 * enforced (spend caps, abuse prevention) needs a shared store — a Postgres
 * table with an atomic upsert, or Redis. Tracked as a follow-up; it needs a
 * migration, which is out of scope here.
 *
 * What IS fixed here: entries were never evicted, so the Map grew without
 * bound for the lifetime of the isolate — one entry per distinct key, forever,
 * including long-expired windows.
 */

type Entry = { count: number; resetAt: number }

const limits = new Map<string, Entry>()

/** Hard ceiling on tracked keys, so a key-space flood cannot exhaust memory. */
const MAX_TRACKED_KEYS = 10_000

/** Drop expired entries at most this often. */
const SWEEP_INTERVAL_MS = 60_000

let lastSweepAt = 0

function sweep(now: number): void {
  if (now - lastSweepAt < SWEEP_INTERVAL_MS) return
  lastSweepAt = now

  for (const [key, entry] of limits) {
    if (now > entry.resetAt) limits.delete(key)
  }

  // If the live set is still oversized, evict whole windows oldest-first
  // rather than letting the Map grow unbounded.
  if (limits.size > MAX_TRACKED_KEYS) {
    const byOldest = [...limits.entries()].sort((a, b) => a[1].resetAt - b[1].resetAt)
    for (const [key] of byOldest.slice(0, limits.size - MAX_TRACKED_KEYS)) {
      limits.delete(key)
    }
  }
}

export function checkRateLimit(
  key: string,
  maxPerWindow: number,
  windowMs: number
): { allowed: boolean; remaining: number } {
  const now = Date.now()
  sweep(now)

  const entry = limits.get(key)

  if (!entry || now > entry.resetAt) {
    limits.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, remaining: maxPerWindow - 1 }
  }

  if (entry.count >= maxPerWindow) {
    return { allowed: false, remaining: 0 }
  }

  entry.count++
  return { allowed: true, remaining: maxPerWindow - entry.count }
}
