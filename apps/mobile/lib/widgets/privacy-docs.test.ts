/** What the documents say of the file for the Home Screen widgets (docs/specs/widgets.md, section 6.3), against the code. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const repo = join(import.meta.dirname, '../../../..')
const read = (path: string) => readFileSync(join(repo, path), 'utf8')
const policy = read('PRIVACY.md')
const line = (start: string) => policy.split('\n').find((l) => l.startsWith(start)) ?? ''

describe('the privacy policy and the copy for the widgets', () => {
  it('is the same in both places', () => {
    expect(read('docs/privacy-policy.md')).toBe(policy)
  })

  it('says what is in the copy, where it is and who sees it, and is true for a version without widgets too', () => {
    const stored = line('- **A copy for the Home Screen widgets')
    expect(stored).toContain(
      'If your version has Home Screen widgets, the app keeps a small copy of the next seven days (event titles and times, the names of family members and chore counts) in a part of your device that only OpenSlate and its widgets can read. It is not in device backups, and Erase all data deletes it.'
    )
    expect(stored).toContain('A widget shows this on your Home Screen. It is hidden while the device is locked, if the device has a passcode.')
    expect(stored).toContain('sent nowhere')
  })

  it('does not promise that a version without widgets deletes the copy of one that had them', () => {
    const erase = line('- **Erase all data**')
    expect(erase).toContain('If your version has Home Screen widgets, their copy of the next days is deleted too')
    expect(erase).toContain('this version cannot reach that copy: it tells you that the copy may still be there')
  })

  it('the store answers name it, with nothing that leaves the device', () => {
    expect(read('apps/mobile/store/app-privacy.md')).toMatch(/^\| The small copy of the next seven days for the Home Screen widgets [^|]*\| Nowhere \|/m)
  })
})

describe('the code behind these sentences', () => {
  const swift = (name: string) => read(`apps/mobile/modules/openslate-widgets/ios/${name}`)

  it('the copy is outside of device backups', () => {
    expect(swift('WidgetFile.swift')).toContain('isExcludedFromBackup = true')
  })

  it('only the writer writes it, and nothing that makes it can send it', () => {
    for (const name of ['writer', 'run', 'load', 'triggers', 'snapshot', 'background-time', 'calendar-memory']) {
      const text = read(`apps/mobile/lib/widgets/${name}.ts`)
      expect(text.includes('native.write('), name).toBe(name === 'writer')
      expect(text, name).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|expo\/fetch|Share\./)
    }
  })
})
