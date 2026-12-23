import { describe, expect, it } from 'vitest'
import { isPictureElsewhere, pictureElsewhereQuestion, PICTURE_ELSEWHERE } from './picture-elsewhere'

describe('pictures on another device (sync spec 9)', () => {
  it('only while sharing is on, for a named file that is not here', () => {
    expect(isPictureElsewhere(true, 'a.jpg', false)).toBe(true)
    // Sharing off, or a build without it: a missing file looks as before (a restore without photos).
    expect(isPictureElsewhere(false, 'a.jpg', false)).toBe(false)
    expect(isPictureElsewhere(true, 'a.jpg', true)).toBe(false)
    expect(isPictureElsewhere(true, null, false)).toBe(false)
    expect(isPictureElsewhere(true, '', false)).toBe(false)
  })

  it('says what it is and asks before a change that reaches every device', () => {
    expect(PICTURE_ELSEWHERE).toBe('Picture on another device')
    expect(pictureElsewhereQuestion('change').message).toMatch(/replaces it on every device/)
    expect(pictureElsewhereQuestion('remove').message).toMatch(/removes it on every device/)
  })
})
