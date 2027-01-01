import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { THEMES } from '../../theme/themes'
import { SNAPSHOT_MAX_BYTES, SNAPSHOT_VERSION, WIDGET_KINDS } from './index'

/** The native files must be in git, and both sides of the shared file must agree. The rules on network and databases are in lib/no-cloud-code.test.ts. */
const MODULE_DIR = import.meta.dirname
const REQUIRED = [
  'app.plugin.js',
  'expo-module.config.json',
  'index.ts',
  'ios/OpenSlateWidgetFile.podspec',
  'ios/OpenSlateWidgetFileModule.swift',
  'ios/WidgetFile.swift',
  'target/OpenSlateWidgetsBundle.swift',
  'target/CalendarViews.swift',
  'target/CalendarWidgets.swift',
  'target/ChoreContent.swift',
  'target/ChoreViews.swift',
  'target/ChoreWidgets.swift',
  'target/SharedViews.swift',
  'target/SharedWidgets.swift',
  'target/WidgetContent.swift',
  'target/WidgetReader.swift',
]
const read = (file: string): string => readFileSync(join(MODULE_DIR, file), 'utf8')

function trackedFiles(): string[] | null {
  try {
    return execFileSync('git', ['ls-files', '--', '.'], { cwd: MODULE_DIR, encoding: 'utf8' }).split('\n').filter(Boolean)
  } catch {
    return null // not a git checkout (an exported tarball)
  }
}

describe('openslate-widgets native files', () => {
  it.each(REQUIRED)('%s is on disk', (file) => {
    expect(existsSync(join(MODULE_DIR, file)), file).toBe(true)
  })

  it('every Swift file and every required file is tracked by git (not hidden by a .gitignore rule)', () => {
    const tracked = trackedFiles()
    if (tracked === null) return
    const swift = ['ios', 'target'].flatMap((dir) => readdirSync(join(MODULE_DIR, dir), { recursive: true }).map((file) => `${dir}/${file}`))
    for (const file of [...REQUIRED, ...swift]) expect(tracked, `${file} is not in git`).toContain(file)
  })

  it('the module config names the Swift module class that exists, on Apple platforms only', () => {
    const config = JSON.parse(read('expo-module.config.json')) as { platforms: string[]; apple: { modules: string[] } }
    expect(config).toEqual({ platforms: ['apple'], apple: { modules: ['OpenSlateWidgetFileModule'] } })
    expect(read('ios/OpenSlateWidgetFileModule.swift')).toContain('class OpenSlateWidgetFileModule: Module')
  })

  it('the pod and the extension have different names, so no build has two products with one name', () => {
    const pod = /s\.name\s*=\s*'(\w+)'/.exec(read('ios/OpenSlateWidgetFile.podspec'))![1]
    expect(pod).toBe('OpenSlateWidgetFile')
    expect(read('app.plugin.js')).toContain("const TARGET = 'OpenSlateWidgets'")
  })

  it('the builder, the writer and the reader have the same size limit', () => {
    expect(SNAPSHOT_MAX_BYTES).toBe(64 * 1024)
    for (const file of ['ios/WidgetFile.swift', 'target/WidgetReader.swift']) expect(read(file)).toContain('static let limit = 64 * 1024')
  })

  it('both sides have the same functions, and the module does nothing before iOS 17', () => {
    const swift = read('ios/OpenSlateWidgetFileModule.swift')
    const js = read('index.ts')
    expect(swift).toContain('Name("OpenSlateWidgetFile")')
    expect(js).toContain("requireOptionalNativeModule<WidgetFileModule>('OpenSlateWidgetFile')")
    expect([...swift.matchAll(/\b(?:Async)?Function\("(\w+)"\)/g)].map((m) => m[1]).sort()).toEqual(['available', 'clear', 'read', 'reload', 'write'])
    expect(swift).toMatch(/guard #available\(iOS 17\.0, \*\) else \{ return nil \}\s+return WidgetFile\.inAppGroup\(\)/)
  })

  it('the App Group is looked up at the first use, not in definition(), which Expo calls while the app starts', () => {
    const swift = read('ios/OpenSlateWidgetFileModule.swift')
    expect(swift.match(/inAppGroup\(\)/g)).toHaveLength(1)
    expect(swift).toMatch(/private static let file: WidgetFile\? = \{[^}]*\}\s+return WidgetFile\.inAppGroup\(\)\s+\}\(\)/)
    expect(swift).not.toMatch(/\bOnCreate\b|runOnQueue\(\.main\)/)
  })

  it('the pod compiles only Swift files, which are the ones that the static rules read', () => {
    expect([...read('ios/OpenSlateWidgetFile.podspec').matchAll(/source_files\s*=\s*(.+)/g)].map((m) => m[1])).toEqual(['"**/*.swift"'])
  })

  it('app and widgets agree on the key, the path, the limit and the version', () => {
    const writer = read('ios/WidgetFile.swift')
    const reader = read('target/WidgetReader.swift')
    const value = (text: string, name: string) => new RegExp(`static let ${name} = (.+)`).exec(text)?.[1]
    expect(value(writer, 'groupKey')).toBe('"OpenSlateAppGroup"')
    expect(value(reader, 'groupKey')).toBe(value(writer, 'groupKey'))
    expect(read('app.plugin.js')).toContain("const GROUP_INFO_KEY = 'OpenSlateAppGroup'")
    expect(value(reader, 'path')).toBe(JSON.stringify(`${JSON.parse(value(writer, 'folder')!)}/${JSON.parse(value(writer, 'name')!)}`))
    expect(value(reader, 'limit')).toBe(value(writer, 'limit'))
    expect(value(reader, 'version')).toBe(String(SNAPSHOT_VERSION))
  })

  it('the app reloads every widget of the extension by its name, and only those', () => {
    const swift = readdirSync(join(MODULE_DIR, 'target'), { recursive: true }).map((file) => read(`target/${String(file)}`)).join('\n')
    const names = [...swift.matchAll(/static let kind = "(\w+)"/g)].map((m) => m[1])
    const widgets = [...swift.matchAll(/struct (\w+): Widget \{/g)].map((m) => m[1])
    expect(names.sort()).toEqual([...WIDGET_KINDS.calendar, ...WIDGET_KINDS.chores, ...WIDGET_KINDS.everyWrite].sort())
    expect(names).toHaveLength(widgets.length)
    const bundle = read('target/OpenSlateWidgetsBundle.swift')
    for (const widget of widgets) expect(bundle).toContain(`${widget}()`)
  })

  it("the widgets have the colours of the app's Light and Dark themes", () => {
    const views = read('target/SharedViews.swift')
    for (const theme of ['light', 'dark'] as const) {
      const tuple = new RegExp(`static let ${theme} = \\((.+)\\)`).exec(views)![1]
      const colors = Object.fromEntries([...tuple.matchAll(/(\w+): "(#\w{6})"/g)].map((m) => [m[1], m[2]]))
      const palette = THEMES[theme].palette
      expect(colors).toEqual({
        surface: palette.surface,
        primaryLight: palette.primaryLight,
        primaryDark: palette.primaryDark,
        textPrimary: palette.textPrimary,
        textSecondary: palette.textSecondary,
        primary: palette.primary,
      })
    }
  })

  it('every title, time, name and count of the family is hidden where iOS asks for privacy', () => {
    const lines = ['CalendarViews', 'SharedViews', 'ChoreViews'].flatMap((file) => read(`target/${file}.swift`).split('\n'))
    const family = lines.filter((line) => /Text\((?:row\.)?line\.(?:title|lead|time)\)|Text\(WidgetWords\.more|Text\(text\)\.font\(\.subheadline\)|Text\((?:row\.name|mark|count)\)/.test(line))
    // Seven of the calendar widgets and "+ N more"; the name, the letter and the count of a chore row.
    expect(family).toHaveLength(10)
    for (const line of family) expect(line).toContain('.privacySensitive()')
  })

  it('the bar and the check mark of a chore row say nothing where the content is hidden', () => {
    const views = read('target/ChoreViews.swift')
    expect(views).toContain('redaction.contains(.privacy) ? 0 : row.share')
    expect(views).toContain('words(row.count, done: row.isDone && !redaction.contains(.privacy))')
  })

  // swift.test.ts draws the pictures only on request; this mistake cut the sentences at large text.
  it('the notices are given the height of the widget, so that they can choose what fits', () => {
    const views = read('target/SharedViews.swift')
    const notice = views.slice(views.indexOf('struct Notice'))
    expect(notice).toContain('Fitting(')
    // The words themselves keep their full height; nothing around the choice does.
    expect(notice.match(/\.fixedSize\(/g)).toHaveLength(1)
  })

  // Seen in the pictures at large text: "+ 3 m…" beside "As of Thursday".
  it('the count beside the heading of the medium widget keeps its width', () => {
    expect(read('target/CalendarViews.swift')).toContain('More(content.hidden).fixedSize().layoutPriority(3)')
    expect(read('target/ChoreViews.swift')).toContain('More(list.hidden).fixedSize().layoutPriority(3)')
  })

  it('the sentences of the widgets are those of the specification', () => {
    const content = read('target/WidgetContent.swift')
    const spec = read('../../../../docs/specs/widgets.md')
    for (const name of ['update', 'fill']) {
      const sentence = new RegExp(`static let ${name} = "(.+)"`).exec(content)![1]
      expect(spec).toContain(`"${sentence}"`)
    }
  })

  it('the file can be read after the first unlock, is replaced in one step and stays out of device backups', () => {
    const writer = read('ios/WidgetFile.swift')
    expect(writer).toContain('options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]')
    expect(writer).toContain('isExcludedFromBackup = true')
  })

  it('a build that cannot reach the file says when an earlier one may have left it, and the note of that is in no backup', () => {
    const writer = read('ios/WidgetFile.swift')
    expect(read('ios/OpenSlateWidgetFileModule.swift')).toContain('Self.file?.clear() ?? !WidgetFile.mayBeLeft()')
    expect(writer).toMatch(/try writeNote\(\)[\s\S]*try data\.write\(/)
    expect(writer).toContain('try Self.keepOutOfBackups(note)')
  })

  it('the entry of the app does nothing for widgets: their hook does, after the first screen has begun', () => {
    expect(read('../../index.ts')).not.toMatch(/widget/i)
    expect(read('../../app/_layout.tsx').match(/^ {2}useWidgetSnapshot\(\)$/gm)).toHaveLength(1)
  })
})
