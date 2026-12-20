import { beforeEach, describe, expect, it } from 'vitest'
import { slideshowResume } from './resume'

beforeEach(() => slideshowResume.reset())

describe('slideshowResume', () => {
  it('starts at the beginning until something was shown', () => {
    expect(slideshowResume.startId(false)).toBeNull()
  })

  it('remembers the last photo shown with shuffle off', () => {
    slideshowResume.shown('a', false)
    slideshowResume.shown('b', false)
    expect(slideshowResume.startId(false)).toBe('b')
  })

  it('keeps nothing and resumes nothing with shuffle on', () => {
    slideshowResume.shown('a', true)
    expect(slideshowResume.startId(true)).toBeNull()
    slideshowResume.shown('x', false)
    expect(slideshowResume.startId(true)).toBeNull()
  })

  it('a null (the clock alone) does not erase the last photo', () => {
    slideshowResume.shown('a', false)
    slideshowResume.shown(null, false)
    expect(slideshowResume.startId(false)).toBe('a')
  })
})
