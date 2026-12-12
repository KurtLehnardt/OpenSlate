/**
 * Reward redemption celebration (issue #169). Pure rules, so the trigger and
 * the Reduce Motion branch are tested and the overlay only reads them.
 *
 * A redemption is created as "pending" and an admin approves it later (issue
 * #96). The celebration plays when the redemption is accepted (the child
 * spent the stars), not at approval, because the child is the one holding the
 * iPad at that moment.
 */

/** Total length of the animated celebration. */
export const CELEBRATION_MS = 1800
/** How long the static confirmation (Reduce Motion) stays. */
export const STATIC_CELEBRATION_MS = 2000

/** The shape of the redeem result the celebration cares about. */
export type RedeemOutcome = { ok: true; redemption: { id: string } } | { ok: false }

export interface Celebration {
  /** The redemption id: a repeat of the same id never plays twice. */
  id: string
  title: string
}

/**
 * The next celebration state. Only a successful redeem starts one. While one is
 * showing, or when the same redemption comes again, the current state is kept
 * (no stacking, no restart).
 */
export function startCelebration(
  current: Celebration | null,
  outcome: RedeemOutcome,
  title: string,
  lastPlayedId: string | null = null
): Celebration | null {
  if (!outcome.ok) return current
  if (current) return current
  if (outcome.redemption.id === lastPlayedId) return current
  return { id: outcome.redemption.id, title }
}

export interface CelebrationPlan {
  /** False: show a still confirmation, no motion at all. */
  animated: boolean
  durationMs: number
}

export function celebrationPlan(reduceMotion: boolean): CelebrationPlan {
  return reduceMotion
    ? { animated: false, durationMs: STATIC_CELEBRATION_MS }
    : { animated: true, durationMs: CELEBRATION_MS }
}

/** A redeem is always created as pending (repos.rewards.redeem), so the child is told who decides next. */
export const PENDING_APPROVAL_LINE = 'Waiting for a grown-up to approve'

/** The VoiceOver announcement: the reward, then that it still needs approval. */
export function celebrationAnnouncement(title: string): string {
  return `Reward redeemed: ${title}. ${PENDING_APPROVAL_LINE}`
}

/** Star burst offsets (unit circle, deterministic so renders are stable). */
export function burstOffsets(count: number, radius: number): { x: number; y: number }[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = (i * Math.PI * 2) / count
    return { x: Math.round(Math.cos(angle) * radius), y: Math.round(Math.sin(angle) * radius) - 20 }
  })
}
