/**
 * Config plugin for the UIScene life cycle (issue #470). iOS 27 stops an app at
 * launch when it was built with the iOS 27 SDK and has not adopted scenes. Expo
 * generates a scene delegate from SDK 58 on; this app is on SDK 54, so the plugin
 * adds the same thing in a small form, modelled on SDK 58's ExpoAppSceneDelegate:
 *
 *   - Info.plist: UIApplicationSceneManifest with one scene, no multiple windows;
 *   - AppDelegate.swift: the window and the React Native start move out of
 *     didFinishLaunchingWithOptions into a SceneDelegate class in the same file
 *     (so the Xcode project needs no new file).
 *
 * React Native starts in two steps, because iOS also starts the app in the background,
 * for an App Intent (issue #556, docs/specs/smart-home.md, 4.3). There may be no scene
 * then, or one that stays in the background: Shortcuts on iOS 26 and 27 connects one.
 * So the scene delegate shows the app only when its scene comes to the foreground.
 * Otherwise each command would open every screen, with the sync and the refreshes that
 * PRIVACY.md promises only for the open app.
 *   - AppDelegate.startReactHost() starts JavaScript without a view, once, for whoever
 *     asks first;
 *   - AppDelegate.showReact(in:) puts the app's view on that host. When the host ran
 *     first, it also tells React Native about each new size of the window, because
 *     RCTDeviceInfo watches only a window that is there when JavaScript starts.
 *
 * With scenes, iOS gives links, user activities and the four life cycle events to
 * the scene delegate only. The class hands them to the AppDelegate methods that
 * iOS called before, so Expo's subscribers and React Native's Linking still get
 * them, on every iOS version the app supports. Two things differ from before:
 *   - applicationWillEnterForeground is also called at a cold start, because
 *     sceneWillEnterForeground is;
 *   - a link arrives without its open options (source application, annotation,
 *     open in place). Nothing in the app reads them.
 *
 * The household sync plugin adds the CloudKit invitation to this class, only in a
 * build with its flag. It needs the class to be there: list this plugin AFTER the
 * household one in app.config.ts, because the plugin listed last runs first.
 *
 * When the app moves to Expo SDK 58 or later, remove this plugin and use Expo's.
 */
const { withAppDelegate, withInfoPlist } = require('expo/config-plugins')

const SCENE_MANIFEST = {
  UIApplicationSupportsMultipleScenes: false,
  UISceneConfigurations: {
    UIWindowSceneSessionRoleApplication: [
      {
        UISceneConfigurationName: 'Default Configuration',
        UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
      },
    ],
  },
}

const SCENE_BEGIN = '// @generated begin openslate-scene-delegate'
const SCENE_END = '// @generated end openslate-scene-delegate'
/** Where another plugin may add code that reads `connectionOptions`, before React Native starts. */
const CONNECT_MARKER = '    // Extension point: connection options, before React Native starts.\n'

/** The window and React Native start that Expo SDK 54 generates in didFinishLaunchingWithOptions. */
const OLD_START = `#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif
`
const NEW_START = `    // SceneDelegate (below) makes the window and starts React Native in it.
`

const SCENE_DELEGATE = `
${SCENE_BEGIN} (modules/openslate-scene-delegate/app.plugin.js)
/// Kept here, and not in the scene delegate: iOS can drop a scene while the app and its window live on.
@MainActor private var windowFrameObservation: NSKeyValueObservation?

extension AppDelegate {
  /// Starts React Native's JavaScript without a view, unless it runs already. The scene delegate
  /// and the App Intents both call it, in any order. True when this call started it.
  @MainActor
  @discardableResult
  func startReactHost(launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    // The type of reactHost is not visible in Swift, so it is read by name, as Expo does.
    guard let rootViewFactory = reactNativeFactory?.rootViewFactory, rootViewFactory.value(forKey: "reactHost") == nil else {
      return false
    }
    rootViewFactory.initializeReactHost(launchOptions: launchOptions)
    return true
  }

  /// Shows the app in \`window\`, on the host that runs or on a new one.
  ///
  /// The same steps as startReactNative(withModuleName:in:launchOptions:), except for the root view:
  /// Expo's way to it stops a Debug build when a host exists already (recreateRootView).
  @MainActor
  func showReact(in window: UIWindow, launchOptions: [UIApplication.LaunchOptionsKey: Any]?) {
    guard let reactNativeDelegate, let rootViewFactory = reactNativeFactory?.rootViewFactory as? ExpoReactRootViewFactory else {
      fatalError("AppDelegate couldn't show React Native because its factory isn't Expo's.")
    }
    let hostRanBefore = !startReactHost(launchOptions: launchOptions)
    let rootView = rootViewFactory.superView(withModuleName: "main", initialProperties: nil, launchOptions: launchOptions)
    let controller = reactNativeDelegate.createRootViewController()
    reactNativeDelegate.setRootView(rootView, toRootViewController: controller)
    window.rootViewController = controller
    window.makeKeyAndVisible()
    if hostRanBefore { reportFrame(of: window) }
  }

  /// Tells React Native about each new frame of \`window\`. RCTDeviceInfo looks for the key window once, when
  /// JavaScript starts, and watches its frame. Without a window then, an iPad that is turned would keep the old
  /// Dimensions. RCTDeviceInfo reads the size again on this notification, and RCTAppearance reads the appearance
  /// from its trait collection. As in React Native, nothing is posted in the background: iOS changes the window
  /// there for its pictures of the app.
  @MainActor
  private func reportFrame(of window: UIWindow) {
    windowFrameObservation = window.observe(\\.frame) { window, _ in
      MainActor.assumeIsolated {
        guard UIApplication.shared.applicationState != .background else { return }
        NotificationCenter.default.post(
          name: .RCTUserInterfaceStyleDidChange,
          object: window,
          userInfo: [RCTUserInterfaceStyleDidChangeNotificationTraitCollectionKey: window.traitCollection]
        )
      }
    }
  }
}

/// The app's one scene. iOS 27 stops an app built with its SDK that has none.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  private var launchOptions: [UIApplication.LaunchOptionsKey: Any]?

  private var appDelegate: AppDelegate? { UIApplication.shared.delegate as? AppDelegate }

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene else { return }
    guard let appDelegate else {
      fatalError("SceneDelegate couldn't start React Native because the app delegate isn't this app's AppDelegate.")
    }
${CONNECT_MARKER}
    // What launched the app, as the calls that iOS made to the app delegate. Before the view:
    // when JavaScript runs already, the router reads the link as soon as there is a view.
    connectionOptions.urlContexts.forEach { open($0) }
    connectionOptions.userActivities.forEach { self.scene(scene, continue: $0) }

    if let running = appDelegate.window {
      // iOS dropped the scene in the background to free memory, and the app kept
      // running. Show the same window again instead of starting React Native twice.
      running.windowScene = windowScene
      window = running
      running.makeKeyAndVisible()
    } else {
      // The app is shown in sceneWillEnterForeground: this scene may stay in the background.
      launchOptions = Self.launchOptions(connectionOptions)
    }
  }

  /// Makes the window and shows the app in it, once.
  private func showApp(in windowScene: UIWindowScene) {
    guard let appDelegate, appDelegate.window == nil else { return }
    let window = UIWindow(windowScene: windowScene)
    self.window = window
    // Some packages read the window from the app delegate.
    appDelegate.window = window
    appDelegate.showReact(in: window, launchOptions: launchOptions)
    launchOptions = nil
  }

  /// The launch options that React Native's Linking.getInitialURL() reads: with scenes iOS passes
  /// nil to the app delegate and gives the link to the scene. They reach only a host that starts
  /// now. When one ran before the scene, that call answers null; the router does not use it, it
  /// reads the link from expo-linking, which gets it from open(_:) in every case.
  private static func launchOptions(_ options: UIScene.ConnectionOptions) -> [UIApplication.LaunchOptionsKey: Any]? {
    var launchOptions: [UIApplication.LaunchOptionsKey: Any] = [:]
    if let url = options.urlContexts.first?.url {
      launchOptions[.url] = url
    }
    if let activity = options.userActivities.first(where: { $0.activityType == NSUserActivityTypeBrowsingWeb }) {
      launchOptions[.userActivityDictionary] = [
        "UIApplicationLaunchOptionsUserActivityTypeKey": activity.activityType,
        "UIApplicationLaunchOptionsUserActivityKey": activity,
      ]
    }
    return launchOptions.isEmpty ? nil : launchOptions
  }

  private func open(_ context: UIOpenURLContext) {
    _ = appDelegate?.application(UIApplication.shared, open: context.url)
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    URLContexts.forEach { open($0) }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    _ = appDelegate?.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }

  func sceneDidBecomeActive(_ scene: UIScene) {
    appDelegate?.applicationDidBecomeActive(UIApplication.shared)
  }

  func sceneWillResignActive(_ scene: UIScene) {
    appDelegate?.applicationWillResignActive(UIApplication.shared)
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    if let windowScene = scene as? UIWindowScene { showApp(in: windowScene) }
    appDelegate?.applicationWillEnterForeground(UIApplication.shared)
  }

  func sceneDidEnterBackground(_ scene: UIScene) {
    appDelegate?.applicationDidEnterBackground(UIApplication.shared)
  }
}
${SCENE_END}
`

/** Info.plist with the scene manifest (pure, for tests). */
function setSceneManifest(infoPlist) {
  return { ...infoPlist, UIApplicationSceneManifest: structuredClone(SCENE_MANIFEST) }
}

/**
 * AppDelegate.swift with the start moved into a SceneDelegate (pure, for tests).
 * Throws when the generated file no longer has the shape it expects, so an Expo
 * upgrade fails the prebuild instead of building an app that does not start.
 */
function addSceneDelegate(contents) {
  if (contents.includes(SCENE_BEGIN)) return contents
  if (/\bSceneDelegate\b|configurationForConnecting/.test(contents)) {
    throw new Error('scene delegate: AppDelegate.swift already configures scenes. Remove modules/openslate-scene-delegate and use what Expo generates.')
  }
  if (contents.split(OLD_START).length !== 2) {
    throw new Error('scene delegate: could not find the window and React Native start in didFinishLaunchingWithOptions of AppDelegate.swift.')
  }
  return contents.replace(OLD_START, () => NEW_START) + SCENE_DELEGATE
}

function withSceneDelegate(config) {
  config = withInfoPlist(config, (c) => {
    c.modResults = setSceneManifest(c.modResults)
    return c
  })
  return withAppDelegate(config, (c) => {
    if (c.modResults.language !== 'swift') throw new Error('scene delegate: needs a Swift AppDelegate.')
    c.modResults.contents = addSceneDelegate(c.modResults.contents)
    return c
  })
}

module.exports = withSceneDelegate
module.exports.CONNECT_MARKER = CONNECT_MARKER
module.exports.SCENE_MANIFEST = SCENE_MANIFEST
module.exports.setSceneManifest = setSceneManifest
module.exports.addSceneDelegate = addSceneDelegate
