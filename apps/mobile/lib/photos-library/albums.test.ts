/**
 * Album references for the screensaver's albums from the Photos library
 * (docs/specs/photos-library-albums.md): what is stored, which albums the picker
 * offers, how a reference finds its album (on this device by id, on another one by
 * title and type), and what the picker saves.
 */
import { describe, expect, it } from 'vitest'
import {
  MAX_LIBRARY_ALBUMS,
  SELECTED_PHOTOS_ID,
  SELECTED_PHOTOS_REF,
  albumKindLabel,
  albumTitle,
  albumTypeOf,
  applyPickerSelection,
  itemCountLabel,
  matchAlbum,
  normalizeAlbumRefs,
  pickerAlbums,
  pickerSelectionSize,
  refOf,
  renamedTitles,
  withTitles,
  withoutAlbum,
  type LibraryAlbum,
  type LibraryAlbumRef,
} from './albums'

const ref = (id: string, title = `Album ${id}`, type: LibraryAlbumRef['type'] = 'album'): LibraryAlbumRef => ({ kind: 'library', id, title, type })
const album = (id: string, title: string, type: LibraryAlbum['type'] = 'album', count = 3, folder: string | null = null): LibraryAlbum => ({ id, title, type, count, folder })

describe('normalizeAlbumRefs', () => {
  it('caps a long (corrupt) list at MAX_LIBRARY_ALBUMS', () => {
    const many = Array.from({ length: MAX_LIBRARY_ALBUMS + 10 }, (_, i) => ref(`a${i}`))
    expect(normalizeAlbumRefs(many)).toHaveLength(MAX_LIBRARY_ALBUMS)
  })

  it('keeps the Selected photos stand-in', () => {
    expect(normalizeAlbumRefs([SELECTED_PHOTOS_REF])).toEqual([SELECTED_PHOTOS_REF])
  })
})

describe('albumTypeOf', () => {
  it('maps expo-media-library album types, and leaves moments out', () => {
    expect(albumTypeOf('album')).toBe('album')
    expect(albumTypeOf('smartAlbum')).toBe('smart')
    expect(albumTypeOf('moment')).toBeNull()
    // Android reports no type: a plain album.
    expect(albumTypeOf(undefined)).toBe('album')
    expect(albumTypeOf(null)).toBe('album')
  })
})

describe('pickerAlbums', () => {
  it('offers user albums first (folders included, by folder then name), then smart albums with items, without moments, duplicates or empty smart albums', () => {
    const list = pickerAlbums([
      { id: 's1', title: 'Favorites', type: 'smartAlbum', assetCount: 12 },
      { id: 's2', title: 'Hidden', type: 'smartAlbum', assetCount: 0 },
      { id: 'm1', title: 'Paris', type: 'moment', assetCount: 40 },
      { id: 'u2', title: 'zoo', type: 'album', assetCount: 5 },
      { id: 'u1', title: 'Beach', type: 'album', assetCount: 7, folderName: 'Trips' },
      { id: 'u3', title: 'Birthday', type: 'album', assetCount: 0 },
      { id: 'u2', title: 'zoo again', type: 'album', assetCount: 5 },
      { id: '', title: 'No id', type: 'album' },
      { id: 's3', title: 'Videos', type: 'smartAlbum', assetCount: 2.7 },
    ])
    expect(list.map((a) => a.id)).toEqual(['u3', 'u2', 'u1', 's1', 's3'])
    expect(list.find((a) => a.id === 'u1')).toEqual({ id: 'u1', title: 'Beach', type: 'album', count: 7, folder: 'Trips' })
    expect(list.find((a) => a.id === 's3')?.count).toBe(2)
    // An empty user album is offered (it may fill up); its count is 0.
    expect(list.find((a) => a.id === 'u3')?.count).toBe(0)
  })

  it('trims titles and reads a missing count as 0', () => {
    expect(pickerAlbums([{ id: 'a', title: '  Garden ', type: 'album' }])).toEqual([album('a', 'Garden', 'album', 0)])
  })
})

describe('matchAlbum', () => {
  const here = [album('id-1', 'Summer'), album('id-2', 'Favorites', 'smart'), album('id-3', 'Kids'), album('id-4', 'Kids')]

  it('finds the album by id on the device that chose it', () => {
    expect(matchAlbum(ref('id-1', 'Renamed since'), here)?.id).toBe('id-1')
  })

  it('by default matches by id only: a gone album is not replaced by another one with its name (say, the same name in another folder)', () => {
    const folders = [album('kids-2024', 'Kids', 'album', 3, '2024')]
    // "Kids" in 2025 was chosen and then deleted; "Kids" in 2024 must not start playing in its place.
    expect(matchAlbum(ref('kids-2025', 'Kids'), folders)).toBeNull()
    expect(matchAlbum(ref('other-device-id', 'Summer'), here)).toBeNull()
  })

  it('with byTitle (references from another device: the household album of #344), finds it by title and type where the ids differ', () => {
    expect(matchAlbum(ref('other-device-id', 'Summer'), here, { byTitle: true })?.id).toBe('id-1')
    expect(matchAlbum(ref('other-device-id', ' Favorites ', 'smart'), here, { byTitle: true })?.id).toBe('id-2')
    // The id still wins when it is there.
    expect(matchAlbum(ref('id-3', 'Summer'), here, { byTitle: true })?.id).toBe('id-3')
  })

  it('byTitle: the type must match too, and a title shared by two albums is not guessed', () => {
    const o = { byTitle: true }
    expect(matchAlbum(ref('x', 'Favorites', 'album'), here, o)).toBeNull()
    expect(matchAlbum(ref('x', 'Kids'), here, o)).toBeNull()
    expect(matchAlbum(ref('x', ''), here, o)).toBeNull()
    expect(matchAlbum(ref('x', 'Nowhere'), here, o)).toBeNull()
  })
})

describe('applyPickerSelection', () => {
  const shown = [album('a', 'A'), album('b', 'B'), album('c', 'C')]

  it('adds the newly ticked albums at the end, in the picker order, as references', () => {
    expect(applyPickerSelection([], shown, new Set(['c', 'a']))).toEqual([refOf(shown[0]), refOf(shown[2])])
  })

  it('albums already chosen keep their place; unticked ones are removed', () => {
    expect(applyPickerSelection([ref('b', 'B'), ref('a', 'A')], shown, new Set(['a', 'c']))).toEqual([ref('a', 'A'), ref('c', 'C')])
  })

  it('a chosen album the picker could not show stays (it may be on another device, or hidden by Selected Photos access)', () => {
    const missing = ref('gone', 'Old trip')
    expect(applyPickerSelection([missing, SELECTED_PHOTOS_REF], shown, new Set(['b']))).toEqual([missing, SELECTED_PHOTOS_REF, ref('b', 'B')])
  })

  it('a reference whose id is not here stays as it is, even when an album of this device has its name', () => {
    expect(applyPickerSelection([ref('elsewhere', 'B')], shown, new Set(['b']))).toEqual([ref('elsewhere', 'B'), ref('b', 'B')])
  })

  it('pickerSelectionSize counts the ticked albums and the chosen ones the picker does not show', () => {
    expect(pickerSelectionSize([ref('gone', 'Old'), ref('a', 'A')], shown, new Set(['a', 'c']))).toBe(3)
    expect(pickerSelectionSize([], shown, new Set())).toBe(0)
  })

  it('the renamed album is saved with its new title', () => {
    expect(applyPickerSelection([ref('a', 'Old name')], [album('a', 'New name')], new Set(['a']))).toEqual([ref('a', 'New name')])
  })
})

describe('renamed albums', () => {
  it('renamedTitles maps the id of each album renamed in Photos to its current title (by id only)', () => {
    const refs = [ref('a', 'Old name'), ref('b', 'Same'), ref('gone', 'Gone')]
    const now = [
      { id: 'a', title: ' New name ', type: 'album' },
      { id: 'b', title: 'Same', type: 'album' },
      { id: 'c', title: 'Gone', type: 'album' },
    ]
    expect(renamedTitles(refs, now)).toEqual({ a: 'New name' })
    expect(renamedTitles([ref('b', 'Same')], now)).toEqual({})
  })

  it('withTitles applies them by id, and gives back the same array when nothing changes', () => {
    const list = [ref('a', 'Old'), ref('b', 'B')]
    expect(withTitles(list, { a: 'New', zzz: 'x' })).toEqual([ref('a', 'New'), ref('b', 'B')])
    expect(withTitles(list, { b: 'B' })).toBe(list)
    expect(withTitles(list, {})).toBe(list)
  })
})

describe('labels', () => {
  it('names the kind of each chosen album', () => {
    expect(albumKindLabel(ref('a'))).toBe('Album')
    expect(albumKindLabel(ref('s', 'Favorites', 'smart'))).toBe('Smart album')
    expect(albumKindLabel(ref('c', 'Family', 'shared-cloud'))).toBe('Shared album')
    expect(albumKindLabel(SELECTED_PHOTOS_REF)).toContain('selected')
    expect(SELECTED_PHOTOS_REF.id).toBe(SELECTED_PHOTOS_ID)
  })

  it('an untitled album has a name to show', () => {
    expect(albumTitle('  ')).toBe('Untitled album')
    expect(albumTitle(' Zoo ')).toBe('Zoo')
  })

  it('counts items with grouping, and never a negative or fractional count', () => {
    expect(itemCountLabel(1)).toBe('1 item')
    expect(itemCountLabel(0)).toBe('0 items')
    expect(itemCountLabel(12)).toBe('12 items')
    expect(itemCountLabel(1204)).toBe('1,204 items')
    expect(itemCountLabel(1234567)).toBe('1,234,567 items')
    expect(itemCountLabel(-3)).toBe('0 items')
    expect(itemCountLabel(Number.NaN)).toBe('0 items')
  })

  it('withoutAlbum removes one album by id', () => {
    expect(withoutAlbum([ref('a'), ref('b')], 'a')).toEqual([ref('b')])
  })
})
