import { describe, expect, it, vi } from 'vitest'
import { prepareRewardPicture } from './reward-picture'

const shrinkTo = (uri = 'file:///cache/out.webp') => vi.fn(async () => ({ uri }))

describe('prepareRewardPicture', () => {
  it('shrinks a big picture to 2732 on the long edge as WebP, keeping orientation', async () => {
    const shrink = shrinkTo()
    const r = await prepareRewardPicture({ uri: 'file:///cache/a.png', width: 6048, height: 8064 }, shrink)
    expect(r).toEqual({ ok: true, uri: 'file:///cache/out.webp', ext: 'webp' })
    expect(shrink).toHaveBeenCalledWith('file:///cache/a.png', { width: 2049, height: 2732 }, 'webp')
  })

  it('still re-encodes a small picture at its own size', async () => {
    const shrink = shrinkTo()
    await prepareRewardPicture({ uri: 'u', width: 300, height: 200 }, shrink)
    expect(shrink).toHaveBeenCalledWith('u', { width: 300, height: 200 }, 'webp')
  })

  it('refuses over 100 megapixels without decoding (the shrink is never called)', async () => {
    const shrink = shrinkTo()
    const r = await prepareRewardPicture({ uri: 'u', width: 20000, height: 20000 }, shrink)
    expect(r).toEqual({ ok: false, error: 'That picture is too large (over 100 megapixels). Choose a smaller one.' })
    expect(shrink).not.toHaveBeenCalled()
  })

  it('refuses an unreadable size, and a shrink that throws', async () => {
    const shrink = shrinkTo()
    expect(await prepareRewardPicture({ uri: 'u', width: 0, height: 0 }, shrink)).toMatchObject({ ok: false })
    expect(shrink).not.toHaveBeenCalled()
    const bad = vi.fn(async () => {
      throw new Error('decode')
    })
    expect(await prepareRewardPicture({ uri: 'u', width: 10, height: 10 }, bad)).toEqual({
      ok: false,
      error: 'That file could not be read as a picture.',
    })
  })
})
