import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The household sync config plugin (docs/specs/household-sync.md, sections 5,
 * 6 and 16.4). The final entitlements and Info.plist after every plugin are
 * checked in lib/no-cloud-code.test.ts (rule 6); this file covers the plugin's
 * own steps, the AppDelegate hook against a fixture, and the two Expo behaviours
 * the plugin depends on.
 */
const require = createRequire(import.meta.url)

type Entitlements = Record<string, unknown>
interface ExpoLikeConfig {
  name: string
  slug: string
  ios?: { bundleIdentifier?: string; usesIcloudStorage?: boolean }
  mods?: { ios?: Record<string, unknown> }
}
interface HouseholdSyncPlugin {
  (config: ExpoLikeConfig, props?: { enabled?: boolean; container?: string }): ExpoLikeConfig
  DEFAULT_CONTAINER: string
  CONTAINER_INFO_KEY: string
  resolveContainer(config: ExpoLikeConfig, props: { container?: string }): string
  setHouseholdSyncEntitlements(entitlements: Entitlements, container: string): Entitlements
  setHouseholdSyncInfoPlist(infoPlist: Record<string, unknown>, container: string): Record<string, unknown>
  addInvitationHook(contents: string): string
}

const plugin = require('./app.plugin.js') as HouseholdSyncPlugin
const FIXTURE = readFileSync(join(import.meta.dirname, 'testing/AppDelegate.swift'), 'utf8')
const config = (bundleIdentifier = 'com.openslate.app'): ExpoLikeConfig => ({ name: 'OpenSlate', slug: 'skylite', ios: { bundleIdentifier } })

const count = (text: string, part: string) => text.split(part).length - 1

describe('the household sync plugin without the flag', () => {
  it('changes nothing and registers no native step', () => {
    for (const props of [undefined, {}, { enabled: false }, { enabled: false, container: 'iCloud.com.example.fork' }]) {
      const before = config()
      const after = plugin(structuredClone(before), props)
      expect(after).toEqual(before)
      expect(after.mods).toBeUndefined()
    }
  })

  it('does not even check the container, so a fork without the flag builds as before', () => {
    expect(() => plugin(config('com.example.fork'), { enabled: false })).not.toThrow()
  })
})

describe('the household sync plugin with the flag', () => {
  it('registers the entitlements, Info.plist and AppDelegate steps', () => {
    const out = plugin(config(), { enabled: true })
    expect(Object.keys(out.mods?.ios ?? {}).sort()).toEqual(['appDelegate', 'entitlements', 'infoPlist'])
  })

  it('writes exactly the container, CloudKit and the Production environment, keeping other entitlements', () => {
    const out = plugin.setHouseholdSyncEntitlements({ 'aps-environment': 'development' }, 'iCloud.com.openslate.app')
    expect(out).toEqual({
      'aps-environment': 'development',
      'com.apple.developer.icloud-container-identifiers': ['iCloud.com.openslate.app'],
      'com.apple.developer.icloud-services': ['CloudKit'],
      'com.apple.developer.icloud-container-environment': 'Production',
    })
  })

  it('replaces iCloud values another step left, instead of merging into them', () => {
    const out = plugin.setHouseholdSyncEntitlements(
      { 'com.apple.developer.icloud-services': ['CloudDocuments'], 'com.apple.developer.icloud-container-environment': 'Development' },
      'iCloud.com.openslate.app'
    )
    expect(out['com.apple.developer.icloud-services']).toEqual(['CloudKit'])
    expect(out['com.apple.developer.icloud-container-environment']).toBe('Production')
  })

  it('adds CKSharingSupported and the container the module reads to Info.plist', () => {
    expect(plugin.setHouseholdSyncInfoPlist({ CFBundleName: 'OpenSlate' }, 'iCloud.com.openslate.app')).toEqual({
      CFBundleName: 'OpenSlate',
      CKSharingSupported: true,
      OpenSlateICloudContainer: 'iCloud.com.openslate.app',
    })
    expect(plugin.CONTAINER_INFO_KEY).toBe('OpenSlateICloudContainer')
  })

  it('fails the prebuild when the real Info.plist has a scene manifest (iOS would send invitations to a scene delegate)', () => {
    const scenes = { UIApplicationSceneManifest: { UIApplicationSupportsMultipleScenes: false } }
    expect(() => plugin.setHouseholdSyncInfoPlist(scenes, 'iCloud.com.openslate.app')).toThrow(/scene life cycle/)
    expect(() => plugin.setHouseholdSyncInfoPlist({ UIApplicationSceneManifest: {} }, 'iCloud.com.openslate.app')).toThrow(/windowScene/)
  })

  it('uses iCloud.com.openslate.app for com.openslate.app, and a fork its own container', () => {
    expect(plugin.DEFAULT_CONTAINER).toBe('iCloud.com.openslate.app')
    expect(plugin.resolveContainer(config(), {})).toBe('iCloud.com.openslate.app')
    expect(plugin.resolveContainer(config('com.example.fork'), { container: 'iCloud.com.example.fork' })).toBe('iCloud.com.example.fork')
  })

  it('refuses the default container for another bundle id (section 6)', () => {
    expect(() => plugin(config('com.example.fork'), { enabled: true })).toThrow(/OPENSLATE_ICLOUD_CONTAINER/)
    expect(() => plugin(config('com.example.fork'), { enabled: true, container: 'iCloud.com.openslate.app' })).toThrow(/belongs to com\.openslate\.app/)
  })

  it.each(['com.example.fork', 'iCloud', 'iCloud.', 'icloud.com.example', 'iCloud.com.example/../x', 'iCloud.com.example app'])('refuses the container "%s"', (container) => {
    expect(() => plugin(config(), { enabled: true, container })).toThrow(/must look like/)
  })

  it('refuses ios.usesIcloudStorage, which would add iCloud Documents and the key-value store', () => {
    const c = config()
    c.ios = { ...c.ios, usesIcloudStorage: true }
    expect(() => plugin(c, { enabled: true })).toThrow(/usesIcloudStorage/)
  })
})

describe('the AppDelegate invitation hook (fixture: the Expo SDK 54 AppDelegate.swift)', () => {
  const out = plugin.addInvitationHook(FIXTURE)
  const hook = out.slice(out.indexOf('// @generated begin openslate-household-sync'), out.indexOf('// @generated end openslate-household-sync'))

  it('the fixture is the shape prebuild generates, without the hook', () => {
    expect(FIXTURE).toMatch(/^public class AppDelegate: ExpoAppDelegate \{$/m)
    expect(FIXTURE).not.toContain('userDidAcceptCloudKitShareWith')
  })

  it('adds exactly one invitation method, inside the AppDelegate class', () => {
    expect(count(out, 'userDidAcceptCloudKitShareWith')).toBe(2) // the selector and the Swift name, one method
    expect(count(out, 'func application(\n    _ application: UIApplication,\n    userDidAcceptCloudKitShareWith')).toBe(1)
    const classStart = out.indexOf('public class AppDelegate: ExpoAppDelegate {')
    const delegateEnd = out.indexOf('class ReactNativeDelegate')
    expect(out.indexOf('userDidAcceptCloudKitShareWith')).toBeGreaterThan(classStart)
    expect(out.indexOf('userDidAcceptCloudKitShareWith')).toBeLessThan(delegateEnd)
  })

  it('exposes it to UIKit under the selector iOS calls, not as an override', () => {
    expect(hook).toContain('@objc(application:userDidAcceptCloudKitShareWithMetadata:)')
    expect(hook).toContain('cloudKitShareMetadata: CKShare.Metadata')
    expect(hook).not.toMatch(/\boverride\b/)
  })

  it('stores the invitation in the module slot and does not accept it', () => {
    expect(hook).toContain('HouseholdSyncInvitations.hold(cloudKitShareMetadata)')
    expect(hook).not.toMatch(/CKAcceptSharesOperation|accept\(|acceptShare|\.add\(/)
    expect(hook.replace(/^\s*\/\/.*$/gm, '').match(/^\s*[A-Za-z].*$/gm)?.filter((l) => !/^\s*(@objc|public func|_ application|userDidAccept|\)|\{|\})/.test(l))).toEqual([
      '    HouseholdSyncInvitations.hold(cloudKitShareMetadata)',
    ])
  })

  it('imports CloudKit and the module once, and keeps the rest of the file', () => {
    expect(count(out, 'import CloudKit\n')).toBe(1)
    expect(count(out, 'import OpenSlateHouseholdSync\n')).toBe(1)
    const removed = out
      .replace(/\n {2}\/\/ @generated begin openslate-household-sync[\s\S]*?\/\/ @generated end openslate-household-sync\n\n/, '\n')
      .replace('import CloudKit\nimport OpenSlateHouseholdSync\n', '')
    expect(removed).toBe(FIXTURE)
  })

  it('is idempotent (prebuild without --clean)', () => {
    expect(plugin.addInvitationHook(out)).toBe(out)
  })

  it('fails the prebuild when the AppDelegate no longer has the expected class line', () => {
    expect(() => plugin.addInvitationHook(FIXTURE.replace('public class AppDelegate: ExpoAppDelegate {', 'public class AppDelegate: UIResponder {'))).toThrow(
      /could not find/
    )
  })

  it.each([
    ['a scene configuration', '  func application(_ a: UIApplication, configurationForConnecting s: UISceneSession, options o: UIScene.ConnectionOptions) -> UISceneConfiguration { fatalError() }'],
    ['a scene delegate', 'class SceneDelegate: UIResponder, UIWindowSceneDelegate {}'],
  ])('fails the prebuild when the AppDelegate has %s (the hook would never run)', (_name, line) => {
    expect(() => plugin.addInvitationHook(FIXTURE.replace('  var window: UIWindow?', `  var window: UIWindow?\n${line}`))).toThrow(/scene life cycle/)
  })

  it('fails the prebuild when the AppDelegate already handles invitations some other way', () => {
    const other = FIXTURE.replace(
      '  var window: UIWindow?',
      '  var window: UIWindow?\n  func application(_ a: UIApplication, userDidAcceptCloudKitShareWith m: CKShare.Metadata) {}'
    )
    expect(() => plugin.addInvitationHook(other)).toThrow(/already handles/)
  })
})

describe('the Expo behaviour the plugin depends on', () => {
  /** The Swift sources of Expo's app delegate classes in the installed packages. */
  function appDelegateSources(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const pkg of ['expo-modules-core', 'expo']) {
      const dir = join(dirname(require.resolve(`${pkg}/package.json`)), 'ios', 'AppDelegates')
      for (const f of readdirSync(dir, { recursive: true }).map(String).filter((n) => n.endsWith('.swift') && !/[\\/]/.test(n))) out[`${pkg}/ios/AppDelegates/${f}`] = readFileSync(join(dir, f), 'utf8')
    }
    return out
  }

  it('reads the installed Expo app delegate sources', () => {
    const files = Object.keys(appDelegateSources())
    expect(files).toContain('expo/ios/AppDelegates/ExpoAppDelegate.swift')
    expect(files.some((f) => f.startsWith('expo-modules-core/'))).toBe(true)
  })

  it('ExpoAppDelegate does not implement userDidAcceptCloudKitShareWith (if it starts to, the hook needs `override` or a subscriber)', () => {
    const hits = Object.entries(appDelegateSources())
      .filter(([, text]) => text.includes('userDidAcceptCloudKitShareWith'))
      .map(([file]) => file)
    expect(hits, 'Expo now forwards CloudKit invitations: switch app.plugin.js to an ExpoAppDelegateSubscriber (section 5)').toEqual([])
  })

  it('expo-document-picker removes the iCloud environment key from the entitlements it sees (M9), so the plugin must write it after', () => {
    const picker = require(join(dirname(require.resolve('expo-document-picker/package.json')), 'plugin/build/withDocumentPickerIOS.js')) as {
      setICloudEntitlements(config: ExpoLikeConfig, opts: object, entitlements: Entitlements): Entitlements
    }
    const ours = plugin.setHouseholdSyncEntitlements({}, 'iCloud.com.openslate.app')
    const afterPicker = picker.setICloudEntitlements(config(), {}, ours)
    expect(afterPicker['com.apple.developer.icloud-container-environment']).toBeUndefined()
    // Writing after the picker keeps it.
    expect(plugin.setHouseholdSyncEntitlements(afterPicker, 'iCloud.com.openslate.app')['com.apple.developer.icloud-container-environment']).toBe('Production')
  })
})
