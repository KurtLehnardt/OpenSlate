import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => ({ cache: vi.fn(), qr: vi.fn(), images: vi.fn(), recipes: vi.fn(), photos: vi.fn(), widgets: vi.fn() }))
vi.mock('./cache-files', () => ({ sweepBackupCacheFiles: calls.cache, deleteInviteQrCodes: calls.qr }))
vi.mock('../reward-image-files', () => ({ deleteRewardImagesFolder: calls.images }))
vi.mock('../recipe-image-files', () => ({ deleteRecipeImagesFolder: calls.recipes }))
vi.mock('../media-files', () => ({ deleteMediaFolder: calls.photos }))
vi.mock('../../modules/openslate-widgets', () => ({ deleteWidgetFile: calls.widgets }))

const { eraseLocalFiles } = await import('./erase-files')

beforeEach(() => {
  calls.cache.mockReset()
  calls.qr.mockReset()
  calls.images.mockReset()
  calls.recipes.mockReset()
  calls.photos.mockReset()
  calls.widgets.mockReset()
})

describe('eraseLocalFiles', () => {
  it('sweeps backup copies and deletes the reward-images, recipe-images and photos folders', () => {
    eraseLocalFiles()
    expect(calls.recipes).toHaveBeenCalledOnce()
    expect(calls.cache).toHaveBeenCalledOnce()
    // The household sharing invitation QR code (phase 4) goes too.
    expect(calls.qr).toHaveBeenCalledOnce()
    expect(calls.images).toHaveBeenCalledOnce()
    expect(calls.photos).toHaveBeenCalledOnce()
  })

  it('deletes the file of the widgets, also when another sweep fails, and reports when it stays', () => {
    eraseLocalFiles()
    expect(calls.widgets).toHaveBeenCalledOnce()
    calls.photos.mockImplementationOnce(() => {
      throw new Error('locked')
    })
    expect(() => eraseLocalFiles()).toThrow(/locked/)
    expect(calls.widgets).toHaveBeenCalledTimes(2)
    calls.widgets.mockImplementation(() => {
      throw new Error('widgets')
    })
    expect(() => eraseLocalFiles()).toThrow(/widgets/)
  })

  it('still deletes the pictures and photos when the cache sweep fails, then reports it', () => {
    calls.cache.mockImplementation(() => {
      throw new Error('EACCES')
    })
    expect(() => eraseLocalFiles()).toThrow(/EACCES/)
    expect(calls.images).toHaveBeenCalledOnce()
    expect(calls.photos).toHaveBeenCalledOnce()
  })

  it('still sweeps caches and photos when the reward folder cannot be deleted, then reports it', () => {
    calls.images.mockImplementation(() => {
      throw new Error('busy')
    })
    expect(() => eraseLocalFiles()).toThrow(/busy/)
    expect(calls.cache).toHaveBeenCalledOnce()
    expect(calls.photos).toHaveBeenCalledOnce()
  })

  it('still deletes the photos when the recipe folder cannot be deleted, then reports it', () => {
    calls.recipes.mockImplementation(() => {
      throw new Error('recipes busy')
    })
    expect(() => eraseLocalFiles()).toThrow(/recipes busy/)
    expect(calls.cache).toHaveBeenCalledOnce()
    expect(calls.images).toHaveBeenCalledOnce()
    expect(calls.photos).toHaveBeenCalledOnce()
  })

  it('reports a photos folder that cannot be deleted after doing the rest', () => {
    calls.photos.mockImplementation(() => {
      throw new Error('locked')
    })
    expect(() => eraseLocalFiles()).toThrow(/locked/)
    expect(calls.cache).toHaveBeenCalledOnce()
    expect(calls.images).toHaveBeenCalledOnce()
  })
})
