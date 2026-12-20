import { describe, expect, it } from 'vitest'
import {
  CELEBRATION_MS,
  burstOffsets,
  PENDING_APPROVAL_LINE,
  celebrationAnnouncement,
  celebrationPlan,
  startCelebration,
} from './reward-celebration'

const ok = (id: string) => ({ ok: true as const, redemption: { id } })

describe('startCelebration', () => {
  it('starts on a successful redeem', () => {
    expect(startCelebration(null, ok('r1'), 'Movie night')).toEqual({ id: 'r1', title: 'Movie night' })
  })

  it('does not start on failure', () => {
    expect(startCelebration(null, { ok: false }, 'Movie night')).toBeNull()
  })

  it('does not stack: a second success while one is showing keeps the first', () => {
    const first = startCelebration(null, ok('r1'), 'Movie night')
    expect(startCelebration(first, ok('r2'), 'Ice cream')).toBe(first)
  })

  it('a failure while one is showing keeps it', () => {
    const first = startCelebration(null, ok('r1'), 'Movie night')
    expect(startCelebration(first, { ok: false }, 'x')).toBe(first)
  })

  it('does not replay the same redemption', () => {
    expect(startCelebration(null, ok('r1'), 'Movie night', 'r1')).toBeNull()
  })

  it('plays a new redemption after the previous one ended', () => {
    expect(startCelebration(null, ok('r2'), 'Ice cream', 'r1')).toEqual({ id: 'r2', title: 'Ice cream' })
  })
})

describe('celebrationPlan', () => {
  it('animates by default and stays under 2.5 s', () => {
    const plan = celebrationPlan(false)
    expect(plan.animated).toBe(true)
    expect(plan.durationMs).toBe(CELEBRATION_MS)
    expect(plan.durationMs).toBeLessThan(2500)
  })

  it('shows a static confirmation with Reduce Motion', () => {
    const plan = celebrationPlan(true)
    expect(plan.animated).toBe(false)
    expect(plan.durationMs).toBeLessThan(2500)
  })
})

describe('copy and geometry', () => {
  it('announces the reward by name', () => {
    expect(celebrationAnnouncement('Movie night')).toMatch(/^Reward redeemed: Movie night/)
  })

  it('says the redemption is still waiting for approval', () => {
    expect(PENDING_APPROVAL_LINE).toBe('Waiting for a grown-up to approve')
    expect(celebrationAnnouncement('Movie night')).toBe(
      'Reward redeemed: Movie night. Waiting for a grown-up to approve'
    )
  })

  it('spreads the burst evenly and deterministically', () => {
    const a = burstOffsets(8, 100)
    expect(a).toHaveLength(8)
    expect(a).toEqual(burstOffsets(8, 100))
    expect(a[0]).toEqual({ x: 100, y: -20 })
  })
})
