import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_PHOTO_PAGES } from '../../lib/recipe-import/photo-pages'
import { FILE_ENDINGS, SHARED_VERSION, sharedItemsModule } from './index'

/** The native files must be in git, and both sides of the shared folder must agree. The rules on network, logs and opening the app are in lib/no-cloud-code.test.ts. */
const MODULE_DIR = import.meta.dirname
const REQUIRED = [
  'app.plugin.js',
  'checks/Main.swift',
  'expo-module.config.json',
  'index.ts',
  'ios/OpenSlateSharedItems.podspec',
  'ios/OpenSlateSharedItemsModule.swift',
  'ios/SharedItems.swift',
  'target/SharedPicture.swift',
  'target/ShareInput.swift',
  'target/ShareViewController.swift',
]
const read = (file: string): string => readFileSync(join(MODULE_DIR, file), 'utf8')

function trackedFiles(): string[] | null {
  try {
    return execFileSync('git', ['ls-files', '--', '.', '../extension-target.js'], { cwd: MODULE_DIR, encoding: 'utf8' }).split('\n').filter(Boolean)
  } catch {
    return null // not a git checkout (an exported tarball)
  }
}

describe('openslate-share native files', () => {
  it.each(REQUIRED)('%s is on disk', (file) => {
    expect(existsSync(join(MODULE_DIR, file)), file).toBe(true)
  })

  it('every Swift file and every required file is tracked by git (not hidden by a .gitignore rule)', () => {
    const tracked = trackedFiles()
    if (tracked === null) return
    const swift = ['ios', 'target'].flatMap((dir) => readdirSync(join(MODULE_DIR, dir), { recursive: true }).map((file) => `${dir}/${file}`))
    for (const file of [...REQUIRED, ...swift, '../extension-target.js']) expect(tracked, `${file} is not in git`).toContain(file)
  })

  it('the module config names the Swift module class that exists, on Apple platforms only', () => {
    expect(JSON.parse(read('expo-module.config.json'))).toEqual({ platforms: ['apple'], apple: { modules: ['OpenSlateSharedItemsModule'] } })
    expect(read('ios/OpenSlateSharedItemsModule.swift')).toContain('class OpenSlateSharedItemsModule: Module')
  })

  it('the pod has another name than the extension, and compiles only Swift files, which are the ones that the static rules read', () => {
    const pod = read('ios/OpenSlateSharedItems.podspec')
    expect(/s\.name\s*=\s*'(\w+)'/.exec(pod)![1]).toBe('OpenSlateSharedItems')
    expect(read('app.plugin.js')).toContain("const TARGET = 'OpenSlateShare'")
    expect([...pod.matchAll(/source_files\s*=\s*(.+)/g)].map((m) => m[1])).toEqual(['"**/*.swift"'])
  })

  it('both sides have the same functions, and the App Group is looked up at the first use, not while the app starts', () => {
    const swift = read('ios/OpenSlateSharedItemsModule.swift')
    expect(swift).toContain('Name("OpenSlateSharedItems")')
    expect(read('index.ts')).toContain("requireOptionalNativeModule<SharedItemsModule>('OpenSlateSharedItems')")
    expect([...swift.matchAll(/\b(?:Async)?Function\("(\w+)"\)/g)].map((m) => m[1]).sort()).toEqual(['available', 'clear', 'drop', 'read', 'take', 'waiting'])
    expect(swift.match(/inAppGroup\(\)/g)).toHaveLength(1)
    expect(swift).toContain('private static let items: SharedItems? = SharedItems.inAppGroup()')
    expect(swift).not.toMatch(/\bOnCreate\b|runOnQueue\(\.main\)/)
  })

  it('app and extension agree on the key, the version and the kinds of files', () => {
    const items = read('ios/SharedItems.swift')
    expect(items).toContain('static let groupKey = "OpenSlateShareGroup"')
    expect(read('app.plugin.js')).toContain("const GROUP_INFO_KEY = 'OpenSlateShareGroup'")
    expect(items).toContain(`static let version = ${SHARED_VERSION}\n`)
    const endings = /static let endings = \[([^\]]*)\]/.exec(items)![1]
    expect(Object.fromEntries([...endings.matchAll(/"([^"]+)": "([^"]+)"/g)].map((m) => [m[1], m[2]]))).toEqual(FILE_ENDINGS)
  })

  it('the limits of the extension are those of the import that follows', () => {
    const number = (file: string, name: string) => {
      const value = new RegExp(`\\b${name}(?:: \\w+)? = ([\\d_* ]+)`).exec(readFileSync(join(MODULE_DIR, file), 'utf8'))![1]
      return value.replaceAll('_', '').split('*').reduce((product, part) => product * Number(part), 1)
    }
    expect(number('target/ShareInput.swift', 'maxPictures')).toBe(MAX_PHOTO_PAGES)
    expect(number('target/ShareInput.swift', 'maxLink')).toBe(number('../../lib/recipe-import/url-policy.ts', 'MAX_URL_CHARS'))
    expect(number('target/ShareInput.swift', 'maxText')).toBe(number('../../../../packages/shared/src/recipe-import/split.ts', 'MAX_SPLIT_CHARS'))
    expect(number('target/ShareInput.swift', 'maxPdf')).toBe(number('../../lib/event-import/pdf.ts', 'MAX_PDF_BYTES'))
    expect(number('target/ShareInput.swift', 'maxPdf')).toBeLessThanOrEqual(number('ios/SharedItems.swift', 'maxFile'))
    expect(number('target/ShareInput.swift', 'maxCalendar')).toBe(number('../../lib/external-calendar/ics/fetch-feed.ts', 'FEED_MAX_BYTES'))
    expect(number('target/SharedPicture.swift', 'longestSide')).toBe(number('../../lib/recipe-import/photo-flow.ts', 'OCR_MAX_DIMENSION'))
  })

  it('what was shared is locked with the device and in no backup, and appears in one step', () => {
    const items = read('ios/SharedItems.swift')
    expect(items).toContain('options: [.atomic, .completeFileProtection]')
    expect(items.match(/attributes: Self\.locked\)/g)).toHaveLength(2)
    expect(items).toContain('setAttributes(locked, ofItemAtPath: place.path)')
    expect(items).toMatch(/#if os\(iOS\)\s+private static let locked: \[FileAttributeKey: Any\] = \[\.protectionKey: FileProtectionType\.complete\]/)
    expect(items).toContain('try Self.keepOutOfBackups(root)')
    expect(items).toContain('try files.moveItem(at: draft, to:')
  })

  it('is missing on Android, on the web, in Expo Go and in tests', () => {
    expect(sharedItemsModule()).toBeNull()
  })
})
