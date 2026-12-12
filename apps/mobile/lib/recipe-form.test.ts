import { describe, expect, it } from 'vitest'
import {
  canRemovePhoto,
  ingredientsFromText,
  ingredientsToText,
  initialPhotoState,
  photoAfterPick,
  photoAfterRemove,
  photoButtonLabel,
  photoChanged,
  photoView,
  planPhotoSave,
  splitLines,
} from './recipe-form'

describe('recipe form helpers', () => {
  it('splitLines trims and drops blank lines (CRLF too)', () => {
    expect(splitLines('  a \r\n\r\n b\n   \nc')).toEqual(['a', 'b', 'c'])
    expect(splitLines('')).toEqual([])
  })

  it('ingredients survive an edit round trip as display text', () => {
    const stored = ingredientsFromText('2 cups flour\n\n1 tsp salt')
    expect(stored).toEqual([
      { item: '2 cups flour', quantity: '', unit: '' },
      { item: '1 tsp salt', quantity: '', unit: '' },
    ])
    expect(ingredientsToText([{ item: 'flour', quantity: '2', unit: 'cups' }, { item: 'eggs', quantity: '', unit: '' }])).toBe(
      '2 cups flour\neggs'
    )
  })
})

describe('recipe photo form state', () => {
  const SAVED = 'file:dish.jpg'

  it('a new recipe has no picture: Add photo, nothing to remove, nothing to save', () => {
    const s = initialPhotoState(null)
    expect(photoView(s)).toEqual({ kind: 'none' })
    expect(photoButtonLabel(s)).toBe('Add photo')
    expect(canRemovePhoto(s)).toBe(false)
    expect(planPhotoSave(s)).toEqual({ store: null, write: 'keep', release: null })
    expect(photoChanged(s)).toBe(false)
  })

  it('an edited recipe with a saved picture shows it with Change photo and Remove photo', () => {
    const s = initialPhotoState(SAVED)
    expect(photoView(s)).toEqual({ kind: 'stored', name: 'dish.jpg' })
    expect(photoButtonLabel(s)).toBe('Change photo')
    expect(canRemovePhoto(s)).toBe(true)
    expect(planPhotoSave(s)).toEqual({ store: null, write: 'keep', release: null })
  })

  it('picking on a new recipe stores the copy on save and releases nothing', () => {
    const s = photoAfterPick(initialPhotoState(null), '/cache/a.jpg')
    expect(photoView(s)).toEqual({ kind: 'picked', uri: '/cache/a.jpg' })
    expect(photoButtonLabel(s)).toBe('Change photo')
    expect(planPhotoSave(s)).toEqual({ store: '/cache/a.jpg', write: 'set', release: null })
  })

  it('replacing a saved picture stores the new one and releases the old one', () => {
    const s = photoAfterPick(initialPhotoState(SAVED), '/cache/b.jpg')
    expect(planPhotoSave(s)).toEqual({ store: '/cache/b.jpg', write: 'set', release: SAVED })
    expect(photoChanged(s)).toBe(true)
  })

  it('a second pick replaces the first; only the last copy is saved', () => {
    const s = photoAfterPick(photoAfterPick(initialPhotoState(null), '/cache/a.jpg'), '/cache/b.jpg')
    expect(planPhotoSave(s).store).toBe('/cache/b.jpg')
  })

  it('removing a saved picture clears the column and releases the file on save', () => {
    const s = photoAfterRemove(initialPhotoState(SAVED))
    expect(photoView(s)).toEqual({ kind: 'none' })
    expect(photoButtonLabel(s)).toBe('Add photo')
    expect(canRemovePhoto(s)).toBe(false)
    expect(planPhotoSave(s)).toEqual({ store: null, write: 'clear', release: SAVED })
  })

  it('removing a pick that was never saved brings the saved picture back and changes nothing', () => {
    const s = photoAfterRemove(photoAfterPick(initialPhotoState(SAVED), '/cache/b.jpg'))
    expect(photoView(s)).toEqual({ kind: 'stored', name: 'dish.jpg' })
    expect(planPhotoSave(s)).toEqual({ store: null, write: 'keep', release: null })
  })

  it('removing a pick on a new recipe leaves no picture', () => {
    const s = photoAfterRemove(photoAfterPick(initialPhotoState(null), '/cache/a.jpg'))
    expect(photoView(s)).toEqual({ kind: 'none' })
    expect(photoChanged(s)).toBe(false)
  })

  it('picking after removing shows the new picture and still releases the old file', () => {
    const s = photoAfterPick(photoAfterRemove(initialPhotoState(SAVED)), '/cache/c.jpg')
    expect(photoView(s)).toEqual({ kind: 'picked', uri: '/cache/c.jpg' })
    expect(planPhotoSave(s)).toEqual({ store: '/cache/c.jpg', write: 'set', release: SAVED })
  })

  it('a value this app cannot show (a web address, an unsafe name) is left alone unless the user picks', () => {
    for (const odd of ['https://example.test/a.jpg', 'file:../a.jpg', 'icon:star']) {
      const s = initialPhotoState(odd)
      expect(photoView(s)).toEqual({ kind: 'none' })
      expect(canRemovePhoto(s)).toBe(false)
      expect(photoAfterRemove(s)).toEqual(s)
      expect(planPhotoSave(s)).toEqual({ store: null, write: 'keep', release: null })
      // Picking replaces it, and there is no file of ours to release.
      expect(planPhotoSave(photoAfterPick(s, '/cache/a.jpg'))).toEqual({ store: '/cache/a.jpg', write: 'set', release: null })
    }
  })
})
