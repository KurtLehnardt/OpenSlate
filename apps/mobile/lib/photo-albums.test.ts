import { describe, expect, it } from 'vitest'
import {
  MAX_ALBUM_TITLE_CHARS,
  PHOTOS_BACKUP_NOTE,
  PHOTOS_STAY_NOTE,
  albumGridLayout,
  clampIndex,
  indexAfterRemoval,
  photoCountLabel,
  photoDeleteMessage,
  photoGridLayout,
  planAlbumDelete,
  validateAlbumTitle,
  validateCaption,
} from './photo-albums'
import { MAX_CAPTION_CHARS } from './media'

describe('validateCaption', () => {
  it('trims, and blank clears', () => {
    expect(validateCaption('  Beach day  ')).toEqual({ ok: true, caption: 'Beach day' })
    expect(validateCaption('   ')).toEqual({ ok: true, caption: null })
  })
  it('allows exactly 500 characters and refuses 501', () => {
    expect(validateCaption('a'.repeat(MAX_CAPTION_CHARS)).ok).toBe(true)
    const r = validateCaption('a'.repeat(MAX_CAPTION_CHARS + 1))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('500')
  })
})

describe('validateAlbumTitle', () => {
  it('trims and collapses spaces', () => {
    expect(validateAlbumTitle('  Summer   2026 ')).toEqual({ ok: true, title: 'Summer 2026' })
  })
  it('refuses blank, too long and control characters', () => {
    expect(validateAlbumTitle('   ').ok).toBe(false)
    expect(validateAlbumTitle('x'.repeat(MAX_ALBUM_TITLE_CHARS + 1)).ok).toBe(false)
    expect(validateAlbumTitle('x'.repeat(MAX_ALBUM_TITLE_CHARS)).ok).toBe(true)
    expect(validateAlbumTitle('a\u0000b').ok).toBe(false)
  })
  it('refuses a duplicate name but lets an album keep its own', () => {
    expect(validateAlbumTitle('summer', ['Summer', 'Winter']).ok).toBe(false)
    expect(validateAlbumTitle('SUMMER', ['Summer', 'Winter'], 'Summer')).toEqual({ ok: true, title: 'SUMMER' })
  })
})

describe('planAlbumDelete', () => {
  it('asks only for a confirm when the album is empty', () => {
    const p = planAlbumDelete('Old', 0)
    expect(p.choices.map((c) => c.key)).toEqual(['cancel', 'confirm'])
  })
  it('offers keep or delete with the album photos, and says deleted photos are unrecoverable from a backup', () => {
    const p = planAlbumDelete('Trip', 12)
    expect(p.choices.map((c) => c.key)).toEqual(['cancel', 'keep', 'delete'])
    expect(p.choices.find((c) => c.key === 'delete')).toMatchObject({ destructive: true, label: expect.stringContaining('12 photos') })
    expect(p.choices.find((c) => c.key === 'keep')?.destructive).toBeFalsy()
    expect(p.message).toContain('All photos')
    expect(p.message).toContain('cannot be recovered from a backup')
  })
  it('says 1 photo in the singular', () => {
    expect(planAlbumDelete('A', 1).message).toContain('1 photo.')
  })
})

describe('copy and counts', () => {
  it('states the #175 requirements', () => {
    expect(PHOTOS_STAY_NOTE).toContain('stay on this iPad')
    expect(PHOTOS_BACKUP_NOTE).toContain('not include the photos')
    expect(PHOTOS_BACKUP_NOTE).toContain('Include photos')
    expect(PHOTOS_BACKUP_NOTE).toContain('30 days')
    expect(photoDeleteMessage(1).message).toContain('cannot be recovered from a backup')
    expect(photoDeleteMessage(3).title).toBe('Delete 3 photos?')
  })
  it('labels counts', () => {
    expect(photoCountLabel(0)).toBe('0 photos')
    expect(photoCountLabel(1)).toBe('1 photo')
    expect(photoCountLabel(2000)).toBe('2,000 photos')
  })
})

describe('grid layout', () => {
  it('fits square thumbnails without overflow', () => {
    for (const w of [320, 600, 744, 1024, 1366]) {
      const { columns, size } = photoGridLayout(w)
      expect((size + 4) * columns).toBeLessThanOrEqual(w)
      expect(size).toBeGreaterThanOrEqual(100)
    }
    expect(photoGridLayout(0).columns).toBe(1)
    expect(albumGridLayout(1000).columns).toBeGreaterThan(albumGridLayout(400).columns)
  })
  it('clamps swipe indexes', () => {
    expect(clampIndex(-3, 5)).toBe(0)
    expect(clampIndex(9, 5)).toBe(4)
    expect(clampIndex(2, 0)).toBe(0)
    expect(indexAfterRemoval(4, 5)).toBe(3)
    expect(indexAfterRemoval(1, 5)).toBe(1)
    expect(indexAfterRemoval(0, 1)).toBe(0)
  })
})
