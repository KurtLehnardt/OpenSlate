import { describe, expect, it } from 'vitest'
import { IMPORT_FEATURES, IMPORT_SOURCES, visibleImportSources } from './sources'

describe('import sources', () => {
  it('shows only paste and file today', () => {
    expect(visibleImportSources().map((s) => s.id)).toEqual(['paste', 'file'])
  })

  it('hides web and photo until their work lands', () => {
    expect(IMPORT_FEATURES.web).toBe(false)
    expect(IMPORT_FEATURES.photo).toBe(false)
  })

  it('shows an entry once its flag is on, in menu order', () => {
    const on = { ...IMPORT_FEATURES, web: true, photo: true }
    expect(visibleImportSources(on).map((s) => s.id)).toEqual(['paste', 'file', 'web', 'photo'])
    expect(visibleImportSources({ ...IMPORT_FEATURES, paste: false, web: true }).map((s) => s.id)).toEqual([
      'file',
      'web',
    ])
  })

  it('has a flag and a label for every entry', () => {
    for (const s of IMPORT_SOURCES) {
      expect(typeof IMPORT_FEATURES[s.id]).toBe('boolean')
      expect(s.label.length).toBeGreaterThan(0)
    }
  })
})
