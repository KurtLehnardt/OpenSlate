import { describe, expect, it } from 'vitest'
import { IMPORT_FEATURES, IMPORT_SOURCES, visibleImportSources } from './sources'

describe('import sources', () => {
  it('shows paste, file and web today', () => {
    expect(visibleImportSources().map((s) => s.id)).toEqual(['paste', 'file', 'web'])
  })

  it('hides photo until its work lands', () => {
    expect(IMPORT_FEATURES.web).toBe(true)
    expect(IMPORT_FEATURES.photo).toBe(false)
  })

  it('names the web entry without Pinterest until #151', () => {
    const web = IMPORT_SOURCES.find((s) => s.id === 'web')!
    expect(web.label).toBe('From a web page')
    expect(`${web.label} ${web.hint}`).not.toMatch(/pinterest/i)
  })

  it('shows an entry once its flag is on, in menu order', () => {
    const on = { ...IMPORT_FEATURES, photo: true }
    expect(visibleImportSources(on).map((s) => s.id)).toEqual(['paste', 'file', 'web', 'photo'])
    expect(visibleImportSources({ ...IMPORT_FEATURES, paste: false }).map((s) => s.id)).toEqual([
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
