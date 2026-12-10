import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from '../db/driver'

const calls = vi.hoisted(() => ({ rewards: vi.fn(), photos: vi.fn() }))
vi.mock('../reward-image-files', () => ({ sweepOrphanRewardImages: calls.rewards }))
vi.mock('../media-files', () => ({ sweepOrphanMediaFiles: calls.photos }))

const { sweepOrphanFiles } = await import('./orphan-files')
const d = {} as Driver

beforeEach(() => {
  calls.rewards.mockReset().mockResolvedValue(2)
  calls.photos.mockReset().mockResolvedValue(3)
})

describe('sweepOrphanFiles', () => {
  it('sweeps reward pictures and photos with the same driver and adds up the deletions', async () => {
    expect(await sweepOrphanFiles(d)).toBe(5)
    expect(calls.rewards).toHaveBeenCalledWith(d)
    expect(calls.photos).toHaveBeenCalledWith(d)
  })

  it('still sweeps photos when the reward sweep fails, then reports the failure', async () => {
    calls.rewards.mockRejectedValue(new Error('cannot list'))
    await expect(sweepOrphanFiles(d)).rejects.toThrow('cannot list')
    expect(calls.photos).toHaveBeenCalledOnce()
  })

  it('reports a failing photo sweep', async () => {
    calls.photos.mockRejectedValue(new Error('db closed'))
    await expect(sweepOrphanFiles(d)).rejects.toThrow('db closed')
    expect(calls.rewards).toHaveBeenCalledOnce()
  })
})
