import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * The config plugin of the widgets (docs/specs/widgets.md, sections 3.1 and 8), run by Expo's own compiler on the project
 * that ships with the installed Expo, which is what `expo prebuild` starts from. The entitlements and the Info.plist of
 * the app after every plugin are checked in lib/no-cloud-code.test.ts.
 */
const require = createRequire(import.meta.url)

interface Project {
  hash: { project: { objects: Record<string, Record<string, any> | undefined> } }
  writeSync(): string
  addTarget(...args: string[]): { uuid: string }
}
interface Config {
  name: string
  slug: string
  version?: string
  ios?: { bundleIdentifier?: string; buildNumber?: string }
  extra?: Record<string, unknown>
  mods?: { ios?: Record<string, unknown> }
}
interface WidgetsPlugin {
  (config: Config, props?: { enabled?: boolean }): Config
  addWidgetTarget(project: Project, projectName: string, bundleIdentifier: string): Project
  checkWidgetTarget(project: Project, projectName: string): void
}
const plugin = require('./app.plugin.js') as WidgetsPlugin
const { compileModsAsync } = require('expo/config-plugins') as { compileModsAsync(config: Config, props: { projectRoot: string; platforms: string[] }): Promise<Config> }
const xcode = require('xcode') as { project(file: string): { parseSync(): Project } }

const APP = 'HelloWorld'
const PBXPROJ = `ios/${APP}.xcodeproj/project.pbxproj`
const folders: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

/** A new project from Expo's template. */
function template(): string {
  const root = mkdtempSync(join(tmpdir(), 'widgets-plugin-'))
  folders.push(root)
  execFileSync('tar', ['-xzf', join(dirname(require.resolve('expo/package.json')), 'template.tgz'), '-C', root, '--strip-components=1'])
  return root
}

const config = (more: Partial<Config> = {}): Config => ({ name: 'OpenSlate', slug: 'skylite', version: '1.2.3', ios: { bundleIdentifier: 'com.openslate.app', buildNumber: '700' }, ...more })

async function prebuild(root: string, enabled: boolean, base = config()): Promise<void> {
  await compileModsAsync(plugin(structuredClone(base), { enabled }), { projectRoot: root, platforms: ['ios'] })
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

const open = (root: string) => xcode.project(join(root, PBXPROJ)).parseSync()
const objects = (project: Project, isa: string) => Object.entries(project.hash.project.objects[isa] ?? {}).filter(([key]) => !key.endsWith('_comment'))
const plain = (value: unknown) => String(value).replace(/^"(.*)"$/, '$1')
const targets = (project: Project) => Object.fromEntries(objects(project, 'PBXNativeTarget').map(([id, target]) => [plain(target.name), { id, ...target }]))
const settings = (project: Project, target: { buildConfigurationList: string }) =>
  (project.hash.project.objects.XCConfigurationList![target.buildConfigurationList].buildConfigurations as { value: string }[]).map(
    ({ value }) => project.hash.project.objects.XCBuildConfiguration![value] as { name: string; buildSettings: Record<string, unknown> }
  )
const plistValue = (text: string, key: string) => /^\s*<string>([^<]*)<\/string>/.exec(text.split(`<key>${key}</key>`)[1] ?? '')?.[1]

describe('the widgets plugin without the flag', () => {
  it('returns the config as it was, with no native step', () => {
    for (const props of [undefined, {}, { enabled: false }]) {
      const before = config()
      const after = plugin(before, props)
      expect(after).toBe(before)
      expect(after).toEqual(config())
    }
  })

  it('leaves every generated file as it is without the plugin, byte for byte', async () => {
    const [without, off] = [template(), template()]
    await compileModsAsync(config(), { projectRoot: without, platforms: ['ios'] })
    await prebuild(off, false)
    expect(files(off)).toEqual(files(without))
    expect(Object.keys(files(off))).toContain(`${APP}.xcodeproj/project.pbxproj`)
  })
})

describe('the widgets plugin with the flag', () => {
  it('starts from a project that lacks the two sections without which `xcode` drops the dependency in silence', () => {
    const project = open(template())
    expect(project.hash.project.objects.PBXTargetDependency).toBeUndefined()
    expect(project.hash.project.objects.PBXContainerItemProxy).toBeUndefined()
    // What the package does by itself: a target that the app does not wait for, without sources.
    project.addTarget('OpenSlateWidgets', 'app_extension', 'OpenSlateWidgets', 'com.openslate.app.widgets')
    expect(targets(project)[APP].dependencies).toEqual([])
    expect(targets(project).OpenSlateWidgets.buildPhases).toEqual([])
    expect(() => plugin.checkWidgetTarget(project, APP)).toThrow(/does not depend on the extension/)
  })

  it('adds one target that the app depends on and copies into PlugIns', async () => {
    const root = template()
    await prebuild(root, true)
    const project = open(root)
    const { [APP]: app, OpenSlateWidgets: widgets, ...others } = targets(project)
    expect(others).toEqual({})
    expect(plain(widgets.productType)).toBe('com.apple.product-type.app-extension')
    // The app stays the first target: Expo and `xcode` take the first one for the app.
    expect(objects(project, 'PBXProject')[0][1].targets.map((t: { value: string }) => t.value)).toEqual([app.id, widgets.id])

    expect(app.dependencies).toHaveLength(1)
    const dependency = project.hash.project.objects.PBXTargetDependency![app.dependencies[0].value]
    expect(dependency.target).toBe(widgets.id)
    expect(project.hash.project.objects.PBXContainerItemProxy![dependency.targetProxy]).toMatchObject({ remoteGlobalIDString: widgets.id, proxyType: 1 })

    const copies = objects(project, 'PBXCopyFilesBuildPhase')
    expect(copies).toHaveLength(1)
    expect(app.buildPhases.map((p: { value: string }) => p.value)).toContain(copies[0][0])
    expect(copies[0][1]).toMatchObject({ dstSubfolderSpec: 13, dstPath: '""' })
    expect(copies[0][1].files.map((f: { value: string }) => project.hash.project.objects.PBXBuildFile![f.value].fileRef)).toEqual([widgets.productReference])
  })

  it('compiles the Swift files of target/ into the extension only, and links WidgetKit and SwiftUI there', async () => {
    const root = template()
    const before = targets(open(root))[APP].buildPhases.length
    await prebuild(root, true)
    const project = open(root)
    const { [APP]: app, OpenSlateWidgets: widgets } = targets(project)
    const inPhase = (target: { buildPhases: { value: string }[] }, isa: string) =>
      target.buildPhases.flatMap(({ value }) => (project.hash.project.objects[isa]?.[value]?.files ?? []) as { comment: string }[]).map((f) => f.comment.split(' in ')[0])
    const swift = readdirSync(join(import.meta.dirname, 'target'), { recursive: true }).map(String).sort()
    expect(swift).toContain('CalendarWidgets.swift')
    expect(inPhase(widgets, 'PBXSourcesBuildPhase').sort()).toEqual(swift)
    expect(inPhase(widgets, 'PBXFrameworksBuildPhase')).toEqual(['WidgetKit.framework', 'SwiftUI.framework'])
    for (const file of [...swift, 'WidgetKit.framework', 'SwiftUI.framework']) {
      expect([...inPhase(app, 'PBXSourcesBuildPhase'), ...inPhase(app, 'PBXFrameworksBuildPhase')]).not.toContain(file)
    }
    expect(app.buildPhases).toHaveLength(before + 1)
    for (const file of swift) expect(files(root)[`OpenSlateWidgets/${file}`]).toBe(readFileSync(join(import.meta.dirname, 'target', file), 'utf8'))
  })

  it('sets what `xcode` leaves out, in Debug and Release, and changes no setting of the app', async () => {
    const [root, untouched] = [template(), template()]
    await prebuild(root, true)
    await compileModsAsync(config(), { projectRoot: untouched, platforms: ['ios'] })
    const project = open(root)
    const { [APP]: app, OpenSlateWidgets: widgets } = targets(project)
    // Expo makes the entitlements file of the app when a plugin asks for one. In OpenSlate expo-notifications already does.
    const ofApp = settings(project, app).map(({ buildSettings: { CODE_SIGN_ENTITLEMENTS, ...rest }, ...c }) => ({ file: CODE_SIGN_ENTITLEMENTS, c: { ...c, buildSettings: rest } }))
    expect(ofApp.map(({ file }) => file)).toEqual([`${APP}/${APP}.entitlements`, `${APP}/${APP}.entitlements`])
    expect(ofApp.map(({ c }) => c)).toEqual(settings(open(untouched), targets(open(untouched))[APP]))
    expect(settings(project, widgets).map((c) => plain(c.name)).sort()).toEqual(['Debug', 'Release'])
    for (const { buildSettings } of settings(project, widgets)) {
      expect(Object.fromEntries(Object.entries(buildSettings).map(([k, v]) => [k, plain(v)]))).toMatchObject({
        APPLICATION_EXTENSION_API_ONLY: 'YES',
        CODE_SIGN_ENTITLEMENTS: 'OpenSlateWidgets/OpenSlateWidgets.entitlements',
        INFOPLIST_FILE: 'OpenSlateWidgets/OpenSlateWidgets-Info.plist',
        IPHONEOS_DEPLOYMENT_TARGET: '17.0',
        PRODUCT_BUNDLE_IDENTIFIER: 'com.openslate.app.widgets',
        PRODUCT_NAME: 'OpenSlateWidgets',
        SKIP_INSTALL: 'YES',
        SWIFT_VERSION: plain(settings(project, app)[0].buildSettings.SWIFT_VERSION),
        TARGETED_DEVICE_FAMILY: '1,2',
      })
    }
  })

  it('gives the extension the App Group and Data Protection and nothing else, and the app the same group', async () => {
    const root = template()
    await prebuild(root, true)
    const out = files(root)
    const entitlements = out['OpenSlateWidgets/OpenSlateWidgets.entitlements']
    expect([...entitlements.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1])).toEqual(['com.apple.security.application-groups', 'com.apple.developer.default-data-protection'])
    expect(plistValue(entitlements, 'com.apple.developer.default-data-protection')).toBe('NSFileProtectionComplete')
    const group = /<key>com\.apple\.security\.application-groups<\/key>\s*<array>\s*<string>group\.com\.openslate\.app<\/string>\s*<\/array>/
    expect(entitlements).toMatch(group)
    expect(out[`${APP}/${APP}.entitlements`]).toMatch(group)
    for (const plist of ['OpenSlateWidgets/OpenSlateWidgets-Info.plist', `${APP}/Info.plist`]) expect(plistValue(out[plist], 'OpenSlateAppGroup'), plist).toBe('group.com.openslate.app')
  })

  it('writes the version and the build number as plain values, equal to those that Expo gives the app', async () => {
    for (const [base, version, build] of [[config(), '1.2.3', '700'], [config({ version: undefined, ios: { bundleIdentifier: 'com.openslate.app' } }), '1.0.0', '1']] as const) {
      const root = template()
      await prebuild(root, true, base)
      const info = files(root)['OpenSlateWidgets/OpenSlateWidgets-Info.plist']
      expect(plistValue(info, 'CFBundleShortVersionString')).toBe(version)
      expect(plistValue(info, 'CFBundleVersion')).toBe(build)
      expect(plistValue(info, 'NSExtensionPointIdentifier')).toBe('com.apple.widgetkit-extension')
    }
  })

  it('names its Info.plist so that Expo finds only the one of the app', async () => {
    const root = template()
    await prebuild(root, true)
    expect(Object.keys(files(root)).filter((f) => /^[^/]+\/Info\.plist$/.test(f))).toEqual([`${APP}/Info.plist`])
  })

  it('run twice gives the same project: one target, one dependency, one copy phase', async () => {
    const root = template()
    await prebuild(root, true)
    const once = files(root)
    await prebuild(root, true)
    expect(files(root)).toEqual(once)
    const project = open(root)
    expect(Object.keys(targets(project)).sort()).toEqual([APP, 'OpenSlateWidgets'])
    for (const isa of ['PBXTargetDependency', 'PBXContainerItemProxy', 'PBXCopyFilesBuildPhase']) expect(objects(project, isa), isa).toHaveLength(1)
  })

  it('stops the prebuild when a part is missing, instead of leaving the widgets out in silence', async () => {
    const root = template()
    await prebuild(root, true)
    const broken = (change: (project: Project) => void) => {
      const project = open(root)
      change(project)
      return () => plugin.checkWidgetTarget(project, APP)
    }
    expect(broken(() => undefined)).not.toThrow()
    expect(broken((p) => (targetOf(p, APP).dependencies = []))).toThrow(/does not depend/)
    expect(broken((p) => (objects(p, 'PBXCopyFilesBuildPhase')[0][1].dstSubfolderSpec = 10))).toThrow(/PlugIns/)
    expect(broken((p) => (objects(p, 'PBXCopyFilesBuildPhase')[0][1].files = []))).toThrow(/PlugIns/)
    expect(broken((p) => (targetOf(p, 'OpenSlateWidgets').buildPhases = []))).toThrow(/0 of \d+ Swift files/)
    expect(broken((p) => (targetOf(p, 'OpenSlateWidgets').name = 'Other'))).toThrow(/0 targets/)
  })

  it('names everything after the bundle identifier of a fork, and stops without one', async () => {
    const root = template()
    await prebuild(root, true, config({ ios: { bundleIdentifier: 'com.example.fork' } }))
    const out = files(root)
    expect(Object.values(out).join('\n')).not.toContain('com.openslate.app')
    expect(plain(settings(open(root), targets(open(root)).OpenSlateWidgets)[0].buildSettings.PRODUCT_BUNDLE_IDENTIFIER)).toBe('com.example.fork.widgets')
    expect(out['OpenSlateWidgets/OpenSlateWidgets.entitlements']).toContain('<string>group.com.example.fork</string>')
    expect(() => plugin({ name: 'OpenSlate', slug: 'skylite' }, { enabled: true })).toThrow(/bundleIdentifier/)
  })

  it('tells EAS about the extension once, and keeps what else is in extra', () => {
    const extra = { router: { origin: false }, eas: { projectId: 'x', build: { experimental: { ios: { appExtensions: [{ targetName: 'Share' }] } } } } }
    const out = plugin(plugin(config({ extra }), { enabled: true }), { enabled: true })
    expect(out.extra).toEqual({
      router: { origin: false },
      eas: {
        projectId: 'x',
        build: {
          experimental: {
            ios: {
              appExtensions: [
                { targetName: 'Share' },
                {
                  targetName: 'OpenSlateWidgets',
                  bundleIdentifier: 'com.openslate.app.widgets',
                  entitlements: {
                    'com.apple.security.application-groups': ['group.com.openslate.app'],
                    'com.apple.developer.default-data-protection': 'NSFileProtectionComplete',
                  },
                },
              ],
            },
          },
        },
      },
    })
  })
})

const targetOf = (project: Project, name: string) => objects(project, 'PBXNativeTarget').find(([, target]) => plain(target.name) === name)![1]

describe('app.config.ts', () => {
  it('passes OPENSLATE_WIDGETS on, off by default, and refuses any other value', async () => {
    vi.stubEnv('EXPO_PUBLIC_EAS_PROJECT_ID', '00000000-0000-4000-8000-000000000000')
    const { default: makeConfig } = await import('../../app.config')
    const props = () =>
      ((makeConfig({ config: {} } as never).plugins ?? []) as [string, unknown][]).find((p) => p[0] === './modules/openslate-widgets/app.plugin.js')?.[1]
    for (const [flag, enabled] of [['', false], ['0', false], ['1', true]] as const) {
      vi.stubEnv('OPENSLATE_WIDGETS', flag)
      expect(props()).toEqual({ enabled })
    }
    vi.stubEnv('OPENSLATE_WIDGETS', 'yes')
    expect(props).toThrow(/OPENSLATE_WIDGETS must be 1/)
  })

  it('no store profile turns the widgets on before step W6', () => {
    expect(readFileSync(join(import.meta.dirname, '../../eas.json'), 'utf8')).not.toContain('OPENSLATE_WIDGETS')
  })
})
