import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

/**
 * The scene life cycle (issue #470): without the manifest and the scene delegate
 * iOS 27 stops the app at launch, and with a scene delegate that does not pass
 * links and invitations on they are lost without a sound. The final Info.plist
 * after every plugin is checked in lib/no-cloud-code.test.ts (rule 6); this file
 * covers the AppDelegate.swift that prebuild writes, with the plugins in the order
 * of app.config.ts. scripts/ios-device-install.sh checks the built app.
 */
const require = createRequire(import.meta.url)
vi.stubEnv('EXPO_PUBLIC_EAS_PROJECT_ID', '00000000-0000-4000-8000-000000000000')

interface Mods {
  mods?: { ios?: Record<string, (c: object) => Promise<{ modResults: { contents: string } & Record<string, unknown> }>> }
}
interface ScenePlugin {
  (config: object): Mods
  SCENE_MANIFEST: Record<string, unknown>
  setSceneManifest(infoPlist: Record<string, unknown>): Record<string, unknown>
  addSceneDelegate(contents: string): string
}
const plugin = require('./app.plugin.js') as ScenePlugin
const FIXTURE = readFileSync(join(import.meta.dirname, '../openslate-household-sync/testing/AppDelegate.swift'), 'utf8')
const SCENE = './modules/openslate-scene-delegate/app.plugin.js'
const HOUSEHOLD = './modules/openslate-household-sync/app.plugin.js'

/** AppDelegate.swift as prebuild writes it: our plugins from app.config.ts, in its order, over Expo's file. */
async function generated(flag: '0' | '1', drop?: string): Promise<{ appDelegate: string; infoPlist: Record<string, unknown> }> {
  vi.stubEnv('OPENSLATE_ICLOUD_SYNC', flag)
  const { default: makeConfig } = await import('../../app.config')
  const config = makeConfig({ config: {} } as never)
  let out: Mods & Record<string, unknown> = { name: 'OpenSlate', slug: 'skylite', ios: { bundleIdentifier: 'com.openslate.app' } }
  for (const entry of config.plugins ?? []) {
    const [name, props] = Array.isArray(entry) ? entry : [entry, undefined]
    if (typeof name !== 'string' || !name.startsWith('./') || name === drop) continue
    out = (require(join('../..', name)) as (c: object, p?: unknown) => Mods & Record<string, unknown>)(out, props)
  }
  const run = async (mod: string, modResults: object) =>
    out.mods?.ios?.[mod] ? (await out.mods.ios[mod]({ ...out, modRequest: { platform: 'ios', modName: mod }, modResults })).modResults : (modResults as Record<string, unknown>)
  return {
    appDelegate: String((await run('appDelegate', { language: 'swift', contents: FIXTURE })).contents),
    infoPlist: await run('infoPlist', {}),
  }
}

function hasSwiftc(): boolean {
  try {
    execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' })
    return true
  } catch {
    return false // not a Mac with Xcode (CI runs on Linux)
  }
}

/** Swift without comments. */
const code = (swift: string) => swift.replace(/^\s*\/\/.*$/gm, '')
const sceneClass = (swift: string) => code(swift).slice(code(swift).indexOf('class SceneDelegate: UIResponder, UIWindowSceneDelegate {'))

describe.each(['0', '1'] as const)('the generated project has the scene life cycle (OPENSLATE_ICLOUD_SYNC=%s)', (flag) => {
  it('Info.plist has one scene with the delegate class, and no multiple windows', async () => {
    const { infoPlist } = await generated(flag)
    expect(infoPlist.UIApplicationSceneManifest).toEqual({
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          { UISceneConfigurationName: 'Default Configuration', UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate' },
        ],
      },
    })
  })

  it('the scene delegate, and only it, makes the window and shows React Native in it', async () => {
    const { appDelegate } = await generated(flag)
    expect(code(appDelegate).match(/class SceneDelegate\b/g)).toHaveLength(1)
    const before = code(appDelegate).slice(0, code(appDelegate).indexOf('class SceneDelegate'))
    expect(before).not.toMatch(/UIWindow\(/)
    expect(sceneClass(appDelegate).match(/showReact\(/g)).toHaveLength(1)
    expect(sceneClass(appDelegate)).toMatch(
      /let window = UIWindow\(windowScene: windowScene\)\s*self\.window = window\s*appDelegate\.window = window\s*appDelegate\.showReact\(in: window, launchOptions: launchOptions\)/
    )
  })

  it('React Native starts in one function without a view, at most once, and a scene attaches its view to that host (#556)', async () => {
    const swift = code((await generated(flag)).appDelegate)
    // Expo's own way starts the host and the view together and stops a Debug build when a host exists.
    expect(swift).not.toMatch(/startReactNative\(|recreateRootView\(/)
    expect(swift.match(/initializeReactHost\(/g)).toHaveLength(1)
    expect(swift).toMatch(
      /func startReactHost\([^{]*\{\s*guard let rootViewFactory = reactNativeFactory\?\.rootViewFactory, rootViewFactory\.value\(forKey: "reactHost"\) == nil else \{\s*return false\s*\}\s*rootViewFactory\.initializeReactHost\(launchOptions: launchOptions\)\s*return true/
    )
    const show = swift.slice(swift.indexOf('func showReact('), swift.indexOf('class SceneDelegate'))
    expect(show).toMatch(/let hostRanBefore = !startReactHost\(launchOptions: launchOptions\)\s*let rootView = rootViewFactory\.superView\(withModuleName: "main"/)
    expect(show).toMatch(/window\.rootViewController = controller\s*window\.makeKeyAndVisible\(\)/)
  })

  it('reports the frame of the window to React Native only when the host ran before the view (#556)', async () => {
    const swift = code((await generated(flag)).appDelegate)
    expect(swift).toMatch(/window\.makeKeyAndVisible\(\)\s*if hostRanBefore \{ reportFrame\(of: window\) \}/)
    expect(swift.match(/reportFrame\(of: /g)).toHaveLength(1)
    // One observation, outside of the classes: a new one replaces it, and a dropped scene does not end it.
    expect(swift).toMatch(/^@MainActor private var windowFrameObservation: NSKeyValueObservation\?$/m)
    expect(swift).toMatch(/windowFrameObservation = window\.observe\(\\\.frame\)/)
    expect(swift).toMatch(/guard UIApplication\.shared\.applicationState != \.background else \{ return \}\s*NotificationCenter\.default\.post\(\s*name: \.RCTUserInterfaceStyleDidChange,/)
  })

  it('shows the app when its scene comes to the foreground, once, and starts nothing for a scene in the background (#556)', async () => {
    const scene = sceneClass((await generated(flag)).appDelegate)
    // iOS connects a scene in the background for an intent. Showing the app there would sync and refresh, against PRIVACY.md.
    const connect = scene.slice(scene.indexOf('willConnectTo'), scene.indexOf('private func showApp('))
    expect(connect).not.toMatch(/showApp\(|showReact\(|startReactHost\(|UIWindow\(/)
    expect(connect).toContain('launchOptions = Self.launchOptions(connectionOptions)')
    expect(scene).toMatch(/func showApp\(in windowScene: UIWindowScene\) \{\s*guard let appDelegate, appDelegate\.window == nil else \{ return \}/)
    expect(scene.match(/ showApp\(in: /g)).toHaveLength(1)
    expect(scene).toMatch(/func sceneWillEnterForeground\(_ scene: UIScene\) \{\s*if let windowScene = scene as\? UIWindowScene \{ showApp\(in: windowScene\) \}\s*appDelegate\?/)
  })

  it('shows the running window again, in the new scene, when iOS connects one while the app runs', async () => {
    expect(sceneClass((await generated(flag)).appDelegate)).toMatch(
      /if let running = appDelegate\.window \{\s*running\.windowScene = windowScene\s*window = running\s*running\.makeKeyAndVisible\(\)\s*\} else \{/
    )
  })

  it('stops with a message, not a black screen, when the app delegate is another class', async () => {
    expect(sceneClass((await generated(flag)).appDelegate)).toMatch(/guard let appDelegate else \{\s*fatalError\("SceneDelegate couldn't start React Native/)
  })

  it('passes links and user activities on, when they start the app and while it runs', async () => {
    const scene = sceneClass((await generated(flag)).appDelegate)
    expect(scene).toContain('launchOptions = Self.launchOptions(connectionOptions)')
    expect(scene).toContain('launchOptions[.url] = url')
    expect(scene).toMatch(
      /userActivities\.first\(where: \{ \$0\.activityType == NSUserActivityTypeBrowsingWeb \}\) \{\s*launchOptions\[\.userActivityDictionary\] = \[\s*"UIApplicationLaunchOptionsUserActivityTypeKey": activity\.activityType,\s*"UIApplicationLaunchOptionsUserActivityKey": activity,\s*\]\s*\}/
    )
    // Before the view: after a start in the background JavaScript runs already and reads the link at once.
    for (const call of ['connectionOptions.urlContexts.forEach { open($0) }', 'connectionOptions.userActivities.forEach { self.scene(scene, continue: $0) }']) {
      expect(scene).toContain(call)
      expect(scene.indexOf(call)).toBeLessThan(scene.indexOf('if let running = appDelegate.window'))
    }
    expect(scene).toMatch(/openURLContexts URLContexts: Set<UIOpenURLContext>\) \{\s*URLContexts\.forEach \{ open\(\$0\) \}\s*\}\s*func /)
    expect(scene).toContain('application(UIApplication.shared, open: context.url)')
    expect(scene).toContain('application(UIApplication.shared, continue: userActivity')
  })

  it('passes the four life cycle events on to the app delegate', async () => {
    const scene = sceneClass((await generated(flag)).appDelegate)
    for (const [from, to] of [
      ['sceneDidBecomeActive', 'applicationDidBecomeActive'],
      ['sceneWillResignActive', 'applicationWillResignActive'],
      ['sceneWillEnterForeground', 'applicationWillEnterForeground'],
      ['sceneDidEnterBackground', 'applicationDidEnterBackground'],
    ]) {
      expect(scene).toMatch(new RegExp(`func ${from}\\(_ scene: UIScene\\) \\{[^}]*(?:\\}\\s*)?appDelegate\\?\\.${to}\\(UIApplication\\.shared\\)`))
    }
  })

  it('has balanced braces, and swiftc parses it (when Xcode is installed)', async () => {
    const { appDelegate } = await generated(flag)
    expect(code(appDelegate).split('{').length).toBe(code(appDelegate).split('}').length)
    if (!hasSwiftc()) return
    const dir = mkdtempSync(join(tmpdir(), 'openslate-scene-delegate-'))
    try {
      writeFileSync(join(dir, 'AppDelegate.swift'), appDelegate)
      expect(() => execFileSync('xcrun', ['swiftc', '-parse', join(dir, 'AppDelegate.swift')], { stdio: 'pipe' })).not.toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})

describe('the household invitation in the generated scene delegate', () => {
  it('with the flag: held both while the app runs and when the tap starts it, before React Native starts', async () => {
    const scene = sceneClass((await generated('1')).appDelegate)
    expect(scene).toMatch(/func windowScene\(\s*_ windowScene: UIWindowScene,\s*userDidAcceptCloudKitShareWith cloudKitShareMetadata: CKShare\.Metadata\s*\) \{\s*HouseholdSyncInvitations\.hold\(cloudKitShareMetadata\)\s*\}/)
    const cold = scene.search(/if let invitation = connectionOptions\.cloudKitShareMetadata \{\s*HouseholdSyncInvitations\.hold\(invitation\)\s*\}/)
    expect(cold).toBeGreaterThan(scene.indexOf('willConnectTo'))
    expect(cold).toBeLessThan(scene.indexOf('if let running = appDelegate.window'))
    expect(cold).toBeLessThan(scene.indexOf('showReact('))
  })

  it('without the flag: no CloudKit, no sync module', async () => {
    expect((await generated('0')).appDelegate).not.toMatch(/CloudKit|OpenSlateHouseholdSync|HouseholdSyncInvitations/)
  })

  it('fails the prebuild with the flag when the scene delegate is missing or runs after the household plugin', async () => {
    await expect(generated('1', SCENE)).rejects.toThrow(/no SceneDelegate/)
    const names = await import('../../app.config').then((m) => (m.default({ config: {} } as never).plugins ?? []).map((p) => (Array.isArray(p) ? p[0] : p)))
    expect(names.indexOf(SCENE)).toBeGreaterThan(names.indexOf(HOUSEHOLD))
  })
})

describe('what the start relies on in Expo and React Native', () => {
  const packages = [join(import.meta.dirname, '../../node_modules'), join(import.meta.dirname, '../../../../node_modules')].filter((dir) => existsSync(dir))
  const source = (file: string) => readFileSync(packages.map((dir) => join(dir, file)).find((path) => existsSync(path))!, 'utf8')

  it('no installed package makes the root view itself: showReact does not ask them', () => {
    // expo-updates and expo-dev-client would. With one of them, showReact must go through their handlers.
    const { dependencies } = JSON.parse(readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8')) as { dependencies: Record<string, string> }
    const names = Object.keys(dependencies)
    expect(names).toContain('expo-router')
    const asking = names.filter((name) =>
      packages.some((dir) => {
        const config = join(dir, name, 'expo-module.config.json')
        return existsSync(config) && readFileSync(config, 'utf8').includes('reactDelegateHandlers')
      })
    )
    expect(asking).toEqual([])
  })

  it('a host is made once, and a view uses the host that runs', () => {
    const factory = source('react-native/Libraries/AppDelegate/RCTRootViewFactory.mm')
    expect(factory).toMatch(/createReactHostIfNeeded:\(NSDictionary \*\)launchOptions\s*\{\s*if \(self\.reactHost\) \{\s*return;/)
    expect(source('expo/ios/AppDelegates/EXReactRootViewFactory.h')).toContain('superViewWithModuleName:')
    // The reason for showReact. When this is gone, startReactNative can be used again.
    expect(source('expo/ios/AppDelegates/ExpoAppDelegate.swift')).toContain('assert(rootViewFactory.value(forKey: "reactHost") == nil')
  })

  it('React Native watches the window that is there when JavaScript starts, and reads the size again on the notification', () => {
    const info = source('react-native/React/CoreModules/RCTDeviceInfo.mm')
    // The reason for reportFrame. When React Native looks for the window later, it can go.
    expect(info).toMatch(/_applicationWindow = RCTKeyWindow\(\);\s*\[_applicationWindow addObserver:self/)
    expect(info).toMatch(/selector:@selector\(interfaceFrameDidChange\)\s*name:RCTUserInterfaceStyleDidChangeNotification/)
    expect(source('react-native/React/CoreModules/RCTAppearance.mm')).toContain('userInfo[RCTUserInterfaceStyleDidChangeNotificationTraitCollectionKey]')
  })

  it('the router reads the first link from expo-linking, which knows it also when the host ran before the scene', () => {
    expect(source('expo-router/build/link/linking.js')).toMatch(/Platform\.OS === 'ios'\) \{[^}]*Linking\.getLinkingURL\(\)/)
    expect(source('expo-linking/ios/LinkingAppDelegateSubscriber.swift')).toMatch(/open url: URL[^{]*\{\s*ExpoLinkingRegistry\.shared\.initialURL = url/)
  })
})

describe('the scene delegate plugin', () => {
  it('keeps the rest of Info.plist and of the file, and is idempotent', () => {
    expect(plugin.setSceneManifest({ CFBundleName: 'OpenSlate' })).toEqual({ CFBundleName: 'OpenSlate', UIApplicationSceneManifest: plugin.SCENE_MANIFEST })
    const out = plugin.addSceneDelegate(FIXTURE)
    expect(plugin.addSceneDelegate(out)).toBe(out)
    expect(out).toContain('bindReactNativeFactory(factory)')
    expect(out).toContain('return super.application(application, didFinishLaunchingWithOptions: launchOptions)')
  })

  it('fails the prebuild when the generated file has another shape, or scenes of its own (an Expo upgrade)', () => {
    expect(() => plugin.addSceneDelegate(FIXTURE.replace('UIWindow(frame: UIScreen.main.bounds)', 'UIWindow()'))).toThrow(/could not find/)
    expect(() => plugin.addSceneDelegate(`${FIXTURE}\nclass SceneDelegate: ExpoAppSceneDelegate {}\n`)).toThrow(/already configures scenes/)
  })
})
