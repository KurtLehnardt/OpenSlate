import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * The config plugin of the Share extension (docs/specs/share-extension.md, section 5), alone and beside the widgets, run
 * by Expo's own compiler on the project that ships with the installed Expo. What both plugins have in common is checked in
 * more detail in ../openslate-widgets/plugin.test.ts.
 */
const require = createRequire(import.meta.url)

interface Project {
  hash: { project: { objects: Record<string, Record<string, any> | undefined> } }
}
interface Config {
  name: string
  slug: string
  version?: string
  ios?: { bundleIdentifier?: string; buildNumber?: string }
  extra?: { eas?: { build?: { experimental?: { ios?: { appExtensions?: unknown[] } } } } }
}
type Plugin = (config: Config, props?: { enabled?: boolean }) => Config
const share = require('./app.plugin.js') as Plugin & { ACTIVATION_RULE: string; checkShareTarget(project: Project, projectName: string): void }
const widgets = require('../openslate-widgets/app.plugin.js') as Plugin & { checkWidgetTarget(project: Project, projectName: string): void }
const { compileModsAsync } = require('expo/config-plugins') as { compileModsAsync(config: Config, props: { projectRoot: string; platforms: string[] }): Promise<Config> }
const xcode = require('xcode') as { project(file: string): { parseSync(): Project } }

const APP = 'HelloWorld'
const PBXPROJ = `ios/${APP}.xcodeproj/project.pbxproj`
const INFO = 'OpenSlateShare/OpenSlateShare-Info.plist'
const ENTITLEMENTS = 'OpenSlateShare/OpenSlateShare.entitlements'
const folders: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

function template(): string {
  const root = mkdtempSync(join(tmpdir(), 'share-plugin-'))
  folders.push(root)
  execFileSync('tar', ['-xzf', join(dirname(require.resolve('expo/package.json')), 'template.tgz'), '-C', root, '--strip-components=1'])
  return root
}

const config = (more: Partial<Config> = {}): Config => ({ name: 'OpenSlate', slug: 'skylite', version: '1.2.3', ios: { bundleIdentifier: 'com.openslate.app', buildNumber: '700' }, ...more })

/** A project after the given plugins, in this order. */
async function prebuild(plugins: Plugin[], root = template(), base = config()): Promise<string> {
  await compileModsAsync(plugins.reduce((c, plugin) => plugin(c, { enabled: true }), structuredClone(base)), { projectRoot: root, platforms: ['ios'] })
  return root
}

function files(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of readdirSync(join(root, 'ios'), { recursive: true }).map(String)) {
    try {
      out[name] = readFileSync(join(root, 'ios', name), 'utf8')
    } catch (err) {
      if ((err as { code?: string }).code !== 'EISDIR') throw err // A folder has no text.
    }
  }
  return out
}

/** `xcode` invents the identifiers of what it adds. Here each gets its place in the file instead. */
function numbered(all: Record<string, string>): Record<string, string> {
  const seen = new Map<string, string>()
  const project = PBXPROJ.slice('ios/'.length)
  return { ...all, [project]: all[project].replace(/\b[0-9A-F]{24}\b/g, (id) => seen.get(id) ?? (seen.set(id, `id${seen.size}`), seen.get(id)!)) }
}

const open = (root: string) => xcode.project(join(root, PBXPROJ)).parseSync()
const plain = (value: unknown) => String(value).replace(/^"(.*)"$/, '$1')
const objects = (project: Project, isa: string) => Object.entries(project.hash.project.objects[isa] ?? {}).filter(([key]) => !key.endsWith('_comment'))
const targets = (project: Project) => Object.fromEntries(objects(project, 'PBXNativeTarget').map(([id, target]) => [plain(target.name), { id, ...target }]))
const settings = (project: Project, name: string) =>
  (project.hash.project.objects.XCConfigurationList![targets(project)[name].buildConfigurationList].buildConfigurations as { value: string }[]).map(
    ({ value }) => project.hash.project.objects.XCBuildConfiguration![value].buildSettings as Record<string, unknown>
  )
const inPhases = (project: Project, name: string, isa: string) =>
  (targets(project)[name].buildPhases as { value: string }[])
    .flatMap(({ value }) => (project.hash.project.objects[isa]?.[value]?.files ?? []) as { comment: string }[])
    .map((file) => file.comment.split(' in ')[0])
const keys = (plist: string) => [...plist.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1])
const text = (plist: string, key: string) => /^\s*<string>([^<]*)<\/string>/.exec(plist.split(`<key>${key}</key>`)[1] ?? '')?.[1]

const SWIFT = ['ShareInput.swift', 'ShareViewController.swift', 'SharedPicture.swift', 'SharedItems.swift']

describe('the share plugin without the flag', () => {
  it('returns the config as it was, and the project is byte for byte the one without the plugin', async () => {
    for (const props of [undefined, {}, { enabled: false }]) {
      const before = config()
      expect(share(before, props)).toBe(before)
      expect(before).toEqual(config())
    }
    const off: Plugin = (c) => share(c, { enabled: false })
    expect(files(await prebuild([off]))).toEqual(files(await prebuild([])))
    expect(numbered(files(await prebuild([widgets, off])))).toEqual(numbered(files(await prebuild([widgets]))))
  })
})

describe('the share plugin with the flag', () => {
  it('adds one target with its Swift files, that the app depends on and copies into PlugIns', async () => {
    const root = await prebuild([share])
    const project = open(root)
    expect(Object.keys(targets(project))).toEqual([APP, 'OpenSlateShare'])
    expect(plain(targets(project).OpenSlateShare.productType)).toBe('com.apple.product-type.app-extension')
    expect(() => share.checkShareTarget(project, APP)).not.toThrow()
    expect(inPhases(project, 'OpenSlateShare', 'PBXSourcesBuildPhase').sort()).toEqual([...SWIFT].sort())
    for (const file of SWIFT) expect(inPhases(project, APP, 'PBXSourcesBuildPhase')).not.toContain(file)
    // The one file that the app compiles too comes from ios/, so there is no copy of it in git.
    expect(files(root)['OpenSlateShare/SharedItems.swift']).toBe(readFileSync(join(import.meta.dirname, 'ios/SharedItems.swift'), 'utf8'))
    for (const build of settings(project, 'OpenSlateShare')) {
      expect(Object.fromEntries(Object.entries(build).map(([k, v]) => [k, plain(v)]))).toMatchObject({
        APPLICATION_EXTENSION_API_ONLY: 'YES',
        CODE_SIGN_ENTITLEMENTS: ENTITLEMENTS,
        INFOPLIST_FILE: INFO,
        IPHONEOS_DEPLOYMENT_TARGET: plain(settings(project, APP)[0].IPHONEOS_DEPLOYMENT_TARGET),
        PRODUCT_BUNDLE_IDENTIFIER: 'com.openslate.app.share',
        TARGETED_DEVICE_FAMILY: '1,2',
      })
    }
  })

  it('may use the App Group and nothing else, under a key of its own', async () => {
    const out = files(await prebuild([share]))
    expect(keys(out[ENTITLEMENTS])).toEqual(['com.apple.security.application-groups'])
    expect(out[ENTITLEMENTS].match(/<string>.*<\/string>/g)).toEqual(['<string>group.com.openslate.app</string>'])
    expect(out[`${APP}/${APP}.entitlements`]).toContain('<string>group.com.openslate.app</string>')
    for (const plist of [INFO, `${APP}/Info.plist`]) {
      expect(text(out[plist], 'OpenSlateShareGroup'), plist).toBe('group.com.openslate.app')
      // The widgets look for this one. A build without them must not write their file.
      expect(keys(out[plist]), plist).not.toContain('OpenSlateAppGroup')
    }
  })

  it('is offered for a web address, for text and for pictures, and never for everything', async () => {
    const info = files(await prebuild([share]))[INFO]
    expect(text(info, 'NSExtensionPointIdentifier')).toBe('com.apple.share-services')
    expect(text(info, 'NSExtensionPrincipalClass')).toBe('$(PRODUCT_MODULE_NAME).ShareViewController')
    expect(readFileSync(join(import.meta.dirname, 'target/ShareViewController.swift'), 'utf8')).toContain('final class ShareViewController: UIViewController')
    // What the rule does is tried in checks/Main.swift. Here: it is in the file, whole, and names these kinds only.
    const rule = text(info, 'NSExtensionActivationRule')!.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
    expect(rule).toBe(share.ACTIVATION_RULE)
    expect([...new Set(rule.match(/"[^"]+"/g))].sort()).toEqual(
      ['com.adobe.pdf', 'com.apple.active-webpage', 'com.apple.ical.ics', 'public.file-url', 'public.image', 'public.plain-text', 'public.rtf', 'public.url'].map((type) => `"${type}"`)
    )
    expect(info).not.toContain('TRUEPREDICATE')
    expect([text(info, 'CFBundleDisplayName'), text(info, 'CFBundleShortVersionString'), text(info, 'CFBundleVersion')]).toEqual(['OpenSlate', '1.2.3', '700'])
  })

  it('run twice gives the same project', async () => {
    const root = await prebuild([share])
    const once = files(root)
    await prebuild([share], root)
    expect(files(root)).toEqual(once)
  })

  it('names everything after the bundle identifier of a fork, and stops without one', async () => {
    const out = files(await prebuild([share], template(), config({ ios: { bundleIdentifier: 'com.example.fork' } })))
    expect(Object.values(out).join('\n')).not.toContain('com.openslate.app')
    expect(out[PBXPROJ.slice(4)]).toContain('com.example.fork.share')
    expect(() => share({ name: 'OpenSlate', slug: 'skylite' }, { enabled: true })).toThrow(/bundleIdentifier/)
  })
})

describe('both extensions in one build', () => {
  it.each([
    ['widgets first', [widgets, share]],
    ['share first', [share, widgets]],
  ])('%s: each is whole, with its own copy of nothing', async (_, plugins) => {
    const root = await prebuild(plugins)
    const project = open(root)
    const all = targets(project)
    expect(Object.keys(all).sort()).toEqual([APP, 'OpenSlateShare', 'OpenSlateWidgets'])
    expect(() => share.checkShareTarget(project, APP)).not.toThrow()
    expect(() => widgets.checkWidgetTarget(project, APP)).not.toThrow()

    // One copy phase with both products, and no empty one beside it.
    const copies = objects(project, 'PBXCopyFilesBuildPhase')
    expect(copies).toHaveLength(1)
    const embedded = copies[0][1].files.map((f: { value: string }) => project.hash.project.objects.PBXBuildFile![f.value].fileRef)
    expect(embedded.sort()).toEqual([all.OpenSlateShare.productReference, all.OpenSlateWidgets.productReference].sort())
    expect(all[APP].dependencies).toHaveLength(2)
    expect(inPhases(project, 'OpenSlateWidgets', 'PBXFrameworksBuildPhase')).toEqual(['WidgetKit.framework', 'SwiftUI.framework'])

    // Each has its own files, as if it were alone.
    const out = files(root)
    for (const [name, alone] of [['OpenSlateShare', share], ['OpenSlateWidgets', widgets]] as const) {
      const own = Object.entries(files(await prebuild([alone]))).filter(([file]) => file.startsWith(`${name}/`))
      expect(own.length).toBeGreaterThan(3)
      expect(Object.fromEntries(Object.entries(out).filter(([file]) => file.startsWith(`${name}/`)))).toEqual(Object.fromEntries(own))
    }
    // The group is in the app once, and both keys are.
    expect(out[`${APP}/${APP}.entitlements`].split('<string>group.com.openslate.app</string>')).toHaveLength(2)
    expect(keys(out[`${APP}/Info.plist`])).toEqual(expect.arrayContaining(['OpenSlateAppGroup', 'OpenSlateShareGroup']))

    await prebuild(plugins, root)
    expect(files(root)).toEqual(out)
  })

  it('tells EAS about both', () => {
    const out = share(widgets(config(), { enabled: true }), { enabled: true })
    expect(out.extra!.eas!.build!.experimental!.ios!.appExtensions).toEqual([
      expect.objectContaining({ targetName: 'OpenSlateWidgets', bundleIdentifier: 'com.openslate.app.widgets' }),
      { targetName: 'OpenSlateShare', bundleIdentifier: 'com.openslate.app.share', entitlements: { 'com.apple.security.application-groups': ['group.com.openslate.app'] } },
    ])
  })
})

describe('app.config.ts', () => {
  it('passes OPENSLATE_SHARE on, apart from OPENSLATE_WIDGETS, off by default, and refuses any other value', async () => {
    vi.stubEnv('EXPO_PUBLIC_EAS_PROJECT_ID', '00000000-0000-4000-8000-000000000000')
    const { default: makeConfig } = await import('../../app.config')
    const props = () => {
      const plugins = (makeConfig({ config: {} } as never).plugins ?? []) as [string, { enabled: boolean }][]
      return ['share', 'widgets'].map((name) => plugins.find((p) => p[0] === `./modules/openslate-${name}/app.plugin.js`)?.[1].enabled)
    }
    for (const [shareFlag, widgetsFlag, enabled] of [
      ['', '', [false, false]],
      ['0', '1', [false, true]],
      ['1', '0', [true, false]],
      ['1', '1', [true, true]],
    ] as const) {
      vi.stubEnv('OPENSLATE_SHARE', shareFlag)
      vi.stubEnv('OPENSLATE_WIDGETS', widgetsFlag)
      expect(props()).toEqual(enabled)
    }
    vi.stubEnv('OPENSLATE_SHARE', 'yes')
    expect(props).toThrow(/OPENSLATE_SHARE must be 1/)
  })

  it('no store profile turns it on before the owner has agreed to the new App ID', () => {
    expect(readFileSync(join(import.meta.dirname, '../../eas.json'), 'utf8')).not.toContain('OPENSLATE_SHARE')
  })
})
