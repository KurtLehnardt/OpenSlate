import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => ({ cache: vi.fn(), images: vi.fn() }))
vi.mock('./cache-files', () => ({ sweepBackupCacheFiles: calls.cache }))
vi.mock('../reward-image-files', () => ({ deleteRewardImagesFolder: calls.images }))

const { eraseLocalFiles } = await import('./erase-files')

beforeEach(() => {
  calls.cache.mockReset()
  calls.images.mockReset()
})

describe('eraseLocalFiles', () => {
  it('sweeps backup copies and deletes the reward-images folder', () => {
    eraseLocalFiles()
    expect(calls.cache).toHaveBeenCalledOnce()
    expect(calls.images).toHaveBeenCalledOnce()
  })

  it('still deletes the pictures when the cache sweep fails, then reports it', () => {
    calls.cache.mockImplementation(() => {
      throw new Error('EACCES')
    })
    expect(() => eraseLocalFiles()).toThrow(/EACCES/)
    expect(calls.images).toHaveBeenCalledOnce()
  })

  it('still sweeps caches when the folder cannot be deleted, then reports it', () => {
    calls.images.mockImplementation(() => {
      throw new Error('busy')
    })
    expect(() => eraseLocalFiles()).toThrow(/busy/)
    expect(calls.cache).toHaveBeenCalledOnce()
  })
})
