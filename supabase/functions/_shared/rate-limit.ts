const limits = new Map<string, { count: number; resetAt: number }>()

export function checkRateLimit(
  key: string,
  maxPerWindow: number,
  windowMs: number
): { allowed: boolean; remaining: number } {
  const now = Date.now()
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
