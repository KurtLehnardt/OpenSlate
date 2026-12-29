import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MEDIA_TRASH_DAYS } from './media'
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

describe('photos and pictures not here yet (sync spec 9, phase 5)', () => {
  it('labels each state, and a file with no entry as not shared yet', async () => {
    const { FILE_STATE_LABELS, fileShareStateOf } = await import('./picture-elsewhere')
    expect(FILE_STATE_LABELS).toEqual({ downloading: 'Downloading', not_shared: 'Not shared yet', too_large: 'Too large to share' })
    expect(fileShareStateOf({ state: 'download', system_fields: 'sf' })).toBe('downloading')
    expect(fileShareStateOf({ state: 'download', system_fields: null })).toBe('not_shared')
    expect(fileShareStateOf({ state: 'too_large', system_fields: null })).toBe('too_large')
    expect(fileShareStateOf(null)).toBe('not_shared')
  })

  it('asks before deleting photos not on this device, for one or several', async () => {
    const { photoNotHereQuestion } = await import('./picture-elsewhere')
    const { photoDeleteQuestion } = await import('./photo-albums')
    expect(photoNotHereQuestion({ isPad: false }).message).toBe('This photo is not on this iPhone yet. Delete it on every device?')
    expect(photoDeleteQuestion({ count: 3, sharingOn: true, notHere: 1, isPad: true })).toEqual({
      title: 'Delete 3 photos?',
      message: '1 of them is not on this iPad yet. Delete them on every device?',
      confirm: 'Delete everywhere',
    })
    expect(photoDeleteQuestion({ count: 3, sharingOn: true, notHere: 3, isPad: false }).message).toBe('They are not on this iPhone yet. Delete them on every device?')
    expect(photoDeleteQuestion({ count: 3, sharingOn: true, notHere: 2, isPad: false }).message).toBe('2 of them are not on this iPhone yet. Delete them on every device?')
    expect(photoDeleteQuestion({ count: 2, sharingOn: true, notHere: 0, isPad: false }).message).toContain('removed from every device in the household')
    // Sharing off: as before, whatever is missing.
    expect(photoDeleteQuestion({ count: 2, sharingOn: false, notHere: 2, isPad: false }).message).toContain('removed from this device')
  })
})

// The Photos screen carries no note about where the photos are (#545): the policy says it, the household's iCloud included.
describe('where the photos are, in the privacy policy (#345 L1)', () => {
  it("names the household's iCloud, and that they are uploaded nowhere else", () => {
    const policy = readFileSync(join(import.meta.dirname, '../../../PRIVACY.md'), 'utf8')
    expect(policy).toMatch(/with Household sharing and Include photos and videos on \(item 9\), in your own iCloud for your household; they are never uploaded anywhere else/)
    expect(policy).toContain(`kept for ${MEDIA_TRASH_DAYS} days`)
  })
})
