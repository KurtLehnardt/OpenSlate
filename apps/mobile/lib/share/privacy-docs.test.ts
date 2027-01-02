/** What the documents say of what is shared to OpenSlate (docs/specs/share-extension.md), against the code. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const repo = join(import.meta.dirname, '../../../..')
const read = (path: string) => readFileSync(join(repo, path), 'utf8')
const swift = (path: string) => read(`apps/mobile/modules/openslate-share/${path}`)
const line = (start: string) => read('PRIVACY.md').split('\n').find((l) => l.startsWith(start)) ?? ''

describe('the privacy policy and what is shared', () => {
  it('is the same in both places', () => {
    expect(read('docs/privacy-policy.md')).toBe(read('PRIVACY.md'))
  })

  it('says how long it waits, and where', () => {
    const stored = line('- **What you share to OpenSlate from another app:**')
    // Nothing of ours runs by itself, so no text may promise that it is gone after seven days.
    const removed = 'older than seven days is deleted the next time the app or its share sheet runs'
    for (const text of [stored, line('| 2027-01-01 | iPhone and iPad app, only in versions with the share sheet'), read('apps/mobile/store/app-privacy.md')]) expect(text).toContain(removed)
    for (const path of ['PRIVACY.md', 'apps/mobile/store/app-privacy.md']) expect(read(path)).not.toContain('seven days at most')
    expect(swift('ios/SharedItems.swift')).toContain('static let maxAge = 7 * 24 * 60 * 60 * 1000')
    for (const text of [stored, line('| 2027-01-01 | iPhone and iPad app, only in versions with the share sheet')]) expect(text).toContain('a link, text, pictures, a PDF or a calendar file')
    expect(stored).toContain('not in device backups')
    expect(swift('ios/SharedItems.swift')).toContain('try Self.keepOutOfBackups(root)')
  })

  it('says that a shared link is downloaded when the app opens, and that erase deletes what waits', () => {
    expect(line('4. **Import a recipe from a web page**')).toContain('or you share a link to OpenSlate from another app and open OpenSlate')
    expect(line('- **Erase all data**')).toContain('The same holds for what you shared to OpenSlate from another app and did not open yet.')
  })

  it('the store answers name it', () => {
    expect(read('apps/mobile/store/app-privacy.md')).toMatch(/^\| A link, text, pictures, a PDF or a calendar file that the user shares to OpenSlate [^|]*\| Nowhere by the share sheet/m)
  })
})

describe('the specification', () => {
  it('has each sentence that the sheet can say', () => {
    const spec = read('docs/specs/share-extension.md')
    const words = [...swift('target/ShareInput.swift').matchAll(/case \.\w+: return "([^"]+)"/g)].map(([, text]) => text.replace('\\(ShareInput.maxPictures)', '6'))
    expect(words).toHaveLength(11)
    for (const text of words) expect(spec).toContain(text)
  })
})
