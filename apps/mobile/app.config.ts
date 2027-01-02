import { ExpoConfig, ConfigContext } from 'expo/config'
import { assertStoreBuild, isStoreBuild, storeBuildProblems } from './scripts/store-build-check'

// A production build on EAS without Household sharing or Sign in with Kroger stops here. No other build is checked.
assertStoreBuild(process.env)

/**
 * The EAS project id links this app to its expo.dev project, so `eas build` and
 * `eas submit` know which project they belong to. It does not enable push
 * notifications: the app never asks for a remote push token (reminders are local).
 *
 * Get it from the project page on expo.dev (or `eas project:info`) once an Expo
 * account exists, then put it in `apps/mobile/.env` as:
 *   EXPO_PUBLIC_EAS_PROJECT_ID=<uuid>
 * eas-cli ignores `.env` (it sets EXPO_NO_DOTENV=1), so also export it in the
 * shell before running any `eas` command.
 */
function easProjectId(): string {
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID

  if (!projectId) {
    throw new Error(
      'EXPO_PUBLIC_EAS_PROJECT_ID is not set. Create the project at expo.dev ' +
        '(slug skylite) or run `eas init`, then set EXPO_PUBLIC_EAS_PROJECT_ID ' +
        'in apps/mobile/.env AND export it in your shell for eas-cli.'
    )
  }

  if (projectId === 'your-project-id') {
    throw new Error(
      'EXPO_PUBLIC_EAS_PROJECT_ID is still the placeholder value. Replace it ' +
        'with the UUID from `eas project:info`.'
    )
  }

  return projectId
}

/**
 * Household sync through the user's own iCloud (docs/specs/household-sync.md,
 * section 6). Off unless the build sets OPENSLATE_ICLOUD_SYNC=1, as the production
 * profile in eas.json does; without it the
 * generated project claims no iCloud entitlement and the sync module answers
 * every call with `notConfigured`.
 *
 * OPENSLATE_ICLOUD_CONTAINER names a fork's own container (a build with another
 * team or BUNDLE_ID); the plugin refuses the default container
 * iCloud.com.openslate.app for any bundle id but com.openslate.app.
 *
 * The entitlements are written by the module's config plugin, never through a
 * static `ios.entitlements` here, and `ios.usesIcloudStorage` stays unset: the
 * automatically applied expo-document-picker plugin removes the iCloud
 * environment key from any entitlements it sees, and with that setting it would
 * add iCloud Documents and the key-value store (section 6).
 */
function householdSync(): { enabled: boolean; container?: string } {
  const flag = process.env.OPENSLATE_ICLOUD_SYNC ?? ''
  if (flag !== '' && flag !== '0' && flag !== '1') {
    throw new Error(`OPENSLATE_ICLOUD_SYNC must be 1 (household sync) or 0 (off), got "${flag}".`)
  }
  const container = process.env.OPENSLATE_ICLOUD_CONTAINER || undefined
  return container ? { enabled: flag === '1', container } : { enabled: flag === '1' }
}

/**
 * The test intent of modules/openslate-commands (issue #556): only in a build made with OPENSLATE_TEST_INTENT=1, never
 * in the store build. A change needs a native rebuild.
 *
 * In the same way OPENSLATE_SIRI_SCHEMAS=1 adds the trial of Apple's reminders schema for Siri AI on iOS 27 (issue #565,
 * docs/specs/smart-home.md, 5.8). Such a build needs Xcode 27.
 */
function commands(): { testIntent: boolean; siriSchemas: boolean } {
  const on = (name: 'OPENSLATE_TEST_INTENT' | 'OPENSLATE_SIRI_SCHEMAS', what: string): boolean => {
    const flag = process.env[name] ?? ''
    if (flag !== '' && flag !== '0' && flag !== '1') throw new Error(`${name} must be 1 (add ${what}) or 0 (off), got "${flag}".`)
    if (flag === '1' && isStoreBuild(process.env)) throw new Error(`${name}=1 is for development builds, not for the store build.`)
    return flag === '1'
  }
  return { testIntent: on('OPENSLATE_TEST_INTENT', 'the test intent'), siriSchemas: on('OPENSLATE_SIRI_SCHEMAS', 'the trial for Siri AI') }
}

/**
 * Home Screen widgets (issue #253, docs/specs/widgets.md): only in a build made with OPENSLATE_WIDGETS=1. Without it the
 * generated project has no second target and no App Group. The first signed build with the flag makes entries in the
 * Apple developer account (section 3.3). A change needs a native rebuild.
 */
function widgets(): { enabled: boolean } {
  const flag = process.env.OPENSLATE_WIDGETS ?? ''
  if (flag !== '' && flag !== '0' && flag !== '1') {
    throw new Error(`OPENSLATE_WIDGETS must be 1 (Home Screen widgets) or 0 (off), got "${flag}".`)
  }
  return { enabled: flag === '1' }
}

/**
 * The Share extension (issue #152, docs/specs/share-extension.md): only in a build made with OPENSLATE_SHARE=1. It works
 * with and without the widgets. Without the flag the generated project has no target for it. The first signed build with
 * the flag makes entries in the Apple developer account (section 5.3). A change needs a native rebuild.
 */
function share(): { enabled: boolean } {
  const flag = process.env.OPENSLATE_SHARE ?? ''
  if (flag !== '' && flag !== '0' && flag !== '1') {
    throw new Error(`OPENSLATE_SHARE must be 1 (Share extension) or 0 (off), got "${flag}".`)
  }
  return { enabled: flag === '1' }
}

/**
 * What the app's privacy manifest says is collected, the same as the App Privacy
 * answers in store/app-privacy.md. Only a build with Sign in with Kroger and
 * Household sharing sends anything that the developer could see: the token server's
 * host records the IP address, which is used to limit requests, and Apple's CloudKit
 * Console shows the developer technical records of requests.
 * Any other build declares nothing.
 */
function collectedData() {
  if (storeBuildProblems(process.env).length > 0) return {}
  const types = ['DeviceID', 'OtherDiagnosticData']
  return {
    privacyManifests: {
      NSPrivacyCollectedDataTypes: types.map((type) => ({
        NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`,
        NSPrivacyCollectedDataTypeLinked: true,
        NSPrivacyCollectedDataTypeTracking: false,
        NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
      })),
    },
  }
}

/** Whether this build has AI with your own key. The check is the one of lib/ai/build.ts, which cannot be imported here. */
const hasAi = () => (process.env.EXPO_PUBLIC_OPENSLATE_AI ?? '').trim().toLowerCase() !== 'off'

/**
 * What iOS needs for an AI service on a computer at home (docs/specs/recipe-ideas.md, 10.4): plain http to names and
 * addresses of the home network, and the text of the question whether the app may find devices on it. Nothing else may
 * go without encryption: lib/ai/address.ts decides which address is one, and NSAllowsArbitraryLoads stays off.
 * A build without AI, which is the one for the App Store, gets neither. A change of these entries needs a native rebuild.
 */
function homeNetwork() {
  if (!hasAi()) return { NSAppTransportSecurity: { NSAllowsArbitraryLoads: false } }
  return {
    NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true },
    NSLocalNetworkUsageDescription: 'OpenSlate connects to a computer on your home network only when you enter its address in the settings for AI with your own key.',
  }
}

/** Android's largest versionCode; iOS has no tighter limit on a one-number buildNumber. */
const MAX_BUILD_NUMBER = 2100000000

interface BuildIdentity {
  ios: { buildNumber?: string }
  android: { versionCode?: number }
  extra: { build?: { sha?: string; builtAt?: string } }
}

/**
 * The identity of a build made outside EAS (scripts/ios-device-install.sh). Every
 * such build used to report build "1", so household sync (lib/sync/engine.ts),
 * which rechecks the quarantine and retries held-back records and files when the
 * build changes, never saw an update (architecture review H1).
 *
 * OPENSLATE_BUILD_NUMBER becomes ios.buildNumber and android.versionCode: the
 * script sets the commit count (`git rev-list --count HEAD`), which grows along
 * main. OPENSLATE_BUILD_SHA (the short commit, ending in "-dirty" when the tree
 * had uncommitted changes) and OPENSLATE_BUILD_TIME (UTC, like 20261223T174500Z)
 * go into extra.build for Settings > About, bug reports and the sync build key
 * (lib/app-info.ts), so every rebuild counts as a new build.
 *
 * All three are unset in EAS builds: there eas.json's autoIncrement, with the
 * remote version source, owns the build number, so nothing is written here.
 */
function buildIdentity(): BuildIdentity {
  const number = process.env.OPENSLATE_BUILD_NUMBER ?? ''
  const sha = process.env.OPENSLATE_BUILD_SHA ?? ''
  const builtAt = process.env.OPENSLATE_BUILD_TIME ?? ''
  if (number !== '' && !(/^[1-9][0-9]{0,9}$/.test(number) && Number(number) <= MAX_BUILD_NUMBER)) {
    throw new Error(`OPENSLATE_BUILD_NUMBER must be a whole number from 1 to ${MAX_BUILD_NUMBER}, got "${number}".`)
  }
  if (sha !== '' && !/^[0-9a-f]{7,40}(-dirty)?$/.test(sha)) {
    throw new Error(`OPENSLATE_BUILD_SHA must be a lowercase commit hash, optionally ending in -dirty, got "${sha}".`)
  }
  if (builtAt !== '' && !/^[0-9]{8}T[0-9]{6}Z$/.test(builtAt)) {
    throw new Error(`OPENSLATE_BUILD_TIME must be a UTC time like 20261223T174500Z, got "${builtAt}".`)
  }
  const build = { ...(sha !== '' ? { sha } : {}), ...(builtAt !== '' ? { builtAt } : {}) }
  return {
    ios: number !== '' ? { buildNumber: number } : {},
    android: number !== '' ? { versionCode: Number(number) } : {},
    extra: Object.keys(build).length > 0 ? { build } : {},
  }
}

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'OpenSlate',
  slug: 'skylite',
  version: '1.0.0',
  orientation: 'default',
  icon: './assets/images/icon.png',
  scheme: 'skylite',
  // 'automatic': the OS appearance reaches the app, so Auto and the Dark theme
  // work (ThemeProvider calls Appearance.setColorScheme to keep native chrome in
  // step with the chosen theme). Changing this is a native config change: it
  // needs a native rebuild (the normal install script does it), not an OTA update.
  userInterfaceStyle: 'automatic',
  ios: {
    supportsTablet: true,
    // Explicit rather than relying on the default: multitasking (Split View,
    // Slide Over) requires UIRequiresFullScreen to be false or absent, and
    // the layouts react to window width. Do not set this to true.
    requireFullScreen: false,
    bundleIdentifier: 'com.openslate.app',
    // Only in a build made by scripts/ios-device-install.sh (see buildIdentity above).
    ...buildIdentity().ios,
    ...collectedData(),
    config: {
      /**
       * Skylite uses only the platform's standard HTTPS/TLS, which is exempt
       * from US export regulation. Declaring it here answers the export
       * compliance question up front instead of blocking every single build in
       * App Store Connect waiting for a manual answer.
       *
       * This must be revisited if the app ever ships its own cryptography.
       */
      usesNonExemptEncryption: false,
    },
    /**
     * `NSUserTrackingUsageDescription` was removed along with the
     * `expo-tracking-transparency` plugin — see the note on `plugins` below.
     *
     * `NSFaceIDUsageDescription` is required before anything calls Face ID
     * (expo-local-authentication): iOS terminates an app that invokes it
     * without this string. The parental PIN reset uses it.
     *
     * `CFBundleAllowMixedLocalizations` lets iOS localise system UI (alerts,
     * pickers, share sheet) to the device language. The removed
     * Apple sign-in plugin used to set it; without it, system UI
     * falls back to English on non-English iPads.
     */
    infoPlist: {
      CFBundleAllowMixedLocalizations: true,
      ...homeNetwork(),
      NSFaceIDUsageDescription: 'OpenSlate uses Face ID to reset your Security PIN.',
      // iOS needs this text for recognition on the device too, and terminates an app that asks without it.
      // The question may carry a fixed sentence of iOS, that speech data is sent to Apple. This text stands
      // below it, so it says why that does not happen here.
      NSSpeechRecognitionUsageDescription:
        'OpenSlate turns what you say after you tap Speak into a list of ingredients, on this device only. iOS may say here that speech is sent to Apple. OpenSlate has switched that off: nothing you say is sent to Apple or to anyone else.',
    },
  },
  android: {
    adaptiveIcon: {
      foregroundImage: './assets/images/adaptive-icon.png',
      backgroundColor: '#3B82F6',
    },
    package: 'com.openslate.app',
    ...buildIdentity().android,
    /**
     * No `permissions` array on purpose.
     *
     * It used to read `['NOTIFICATIONS']`, which is not an Android permission —
     * the constant is `android.permission.POST_NOTIFICATIONS`. Expo writes
     * unrecognised entries into the manifest verbatim, so the build declared a
     * permission that does not exist while the one it needed came from
     * somewhere else entirely: the `expo-notifications` config plugin adds
     * `POST_NOTIFICATIONS` itself.
     *
     * Leaving the key out means the manifest contains exactly the permissions
     * the installed plugins require, which is what Play's permissions
     * disclosure is checked against. Add `blockedPermissions` if a dependency
     * ever drags in something unwanted.
     *
     * Blocked: the photo library permission that expo-media-library's own manifest declares. The
     * screensaver's albums from Photos are iOS only (docs/specs/photos-library-albums.md), and the
     * Android photo picker that the Photos screen uses needs no permission. And the microphone, which
     * the expo-image-picker plugin adds together with the iOS text for speaking ingredients (iOS only).
     */
    blockedPermissions: ['android.permission.READ_MEDIA_VISUAL_USER_SELECTED', 'android.permission.RECORD_AUDIO'],
    intentFilters: [
      {
        action: 'VIEW',
        /**
         * `autoVerify` is deliberately absent.
         *
         * It only means anything for `http`/`https` App Links, where Android
         * fetches `/.well-known/assetlinks.json` from the host to verify the
         * claim. On a custom scheme there is no host and nothing to verify, so
         * it was inert — and it had no iOS counterpart (`ios.associatedDomains`
         * is unset), so the two platforms were not even claiming to do the same
         * thing.
         *
         * The app has no https App Links and no household invites: it is
         * local only, and the invite screen (app/(auth)/join/[token].tsx) was
         * removed, so `skylite://join/...` matches no route. The scheme is
         * still used for notification and in-app deep links.
         */
        data: [{ scheme: 'skylite' }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    /**
     * `expo-tracking-transparency` was removed, together with its
     * `NSUserTrackingUsageDescription` string.
     *
     * Nothing in the app ever called `requestTrackingPermissionsAsync`, and no
     * analytics or advertising SDK is initialised or declared (see lib/logger.ts). Shipping
     * the ATT framework and a tracking usage string for an app that does no
     * tracking is an App Review privacy-questionnaire mismatch: the binary
     * links AppTrackingTransparency while the Privacy Nutrition Label truthfully
     * declares no tracking.
     *
     * Add it back — plugin, dependency, usage string, and an actual
     * `requestTrackingPermissionsAsync()` call before any tracking begins — only
     * if the app ever collects data used to track users across other companies'
     * apps or websites.
     */
    'expo-font',
    'expo-web-browser',
    [
      /**
       * Photos screen (issue #176) and recipe import from a photo (issue #153).
       * Adding this plugin needs a native rebuild.
       *
       * Photos are picked with the system picker, which shows only what the
       * user chooses. For the Photos screen they are copied into the app's own
       * storage; for a recipe import the picture is only read on the device
       * (Apple Vision) and then deleted. The strings below are what iOS shows
       * when it asks for access to the photo library or the camera. The camera
       * opens only when the user taps "Take a photo" on the recipe import
       * screen. The microphone text is for speaking ingredients on "What can I
       * make?" (modules/openslate-speech, issue #518), not for this picker. It
       * stands here because this plugin owns the key: it deletes the text on
       * `false` and writes its own without one. The Android permission that comes
       * with it is blocked above, as speaking is iOS only. Only a build with household sync
       * (OPENSLATE_ICLOUD_SYNC=1) says that Household sharing can store photos in
       * the household's iCloud; every other build says they stay on the device.
       * Both texts also name the screensaver's albums from Photos, read on the
       * device only and never uploaded (expo-media-library below sets no text).
       */
      'expo-image-picker',
      {
        photosPermission: householdSync().enabled
          ? "OpenSlate reads the photos you pick, to copy them into its own albums on this device, to put a photo on a recipe, or to read the text of a recipe or a calendar document. They stay on this device, unless Household sharing is on: then album photos and recipe photos are also stored in the household's iCloud, its owner's iCloud account. OpenSlate also shows the albums you choose from your photo library on its screensaver; those are read on this device only and never uploaded." +
            (hasAi() ? ' A photo goes to an AI provider only when a parent chooses to send it.' : '')
          : 'OpenSlate reads the photos you pick, to copy them into its own albums on this device, to put a photo on a recipe, or to read the text of a recipe or a calendar document, and shows the albums you choose from your photo library on its screensaver, reading them on this device only. They stay on this device and are never uploaded' +
            (hasAi() ? ', unless a parent chooses to send one to an AI provider.' : '.'),
        // Only a build with AI can send a photo, and only one that a parent has seen and approved (hooks/useSendPhotos.ts).
        cameraPermission: hasAi()
          ? 'OpenSlate uses the camera only when you tap Take a photo (recipes and the food you have) or Take photo (events), to read a recipe, to find foods, or to read a calendar document, such as a school calendar. The picture is deleted after that. It is never uploaded, unless a parent chooses to send it to an AI provider.'
          : 'OpenSlate uses the camera only when you tap Take a photo (recipes) or Take photo (events) to read a recipe or a calendar document, such as a school calendar. The picture is read on this device, then deleted. It is never uploaded.',
        microphonePermission:
          'OpenSlate uses the microphone only after you tap Speak, so that you can say which ingredients you have. What you say is turned into text on this device. The sound is never stored or sent.',
      },
    ],
    [
      /**
       * Albums from the Photos library on the screensaver (docs/specs/photos-library-albums.md),
       * iOS only. Adding this plugin needs a native rebuild.
       *
       * No photosPermission here on purpose: the plugin then keeps the NSPhotoLibraryUsageDescription
       * that expo-image-picker writes above (it only fills the key when it is empty), so there is one
       * text, whichever plugin runs first. Read only: the "add photos" string is removed
       * (savePhotosPermission: false), since the app never saves to the library. iOS's own "select
       * more photos" alert is turned off (PHPhotoLibraryPreventAutomaticLimitedAccessAlert): with
       * Selected Photos access the album picker offers Manage selection itself. Prebuild would apply
       * this plugin by itself with its defaults (an add-photos string, audio access); listing it here
       * sets these instead.
       *
       * Android: the feature is not offered (the settings hide it), so no media permission is added
       * (granularPermissions: []) and the one the library's own manifest declares is blocked
       * (android.blockedPermissions above).
       */
      'expo-media-library',
      {
        savePhotosPermission: false,
        isAccessMediaLocationEnabled: false,
        preventAutomaticLimitedAccessAlert: true,
        granularPermissions: [],
      },
    ],
    [
      /**
       * Calendar sync (issue #188): OpenSlate reads and writes the iPad's own calendars (iCloud,
       * and any Google, Outlook or Exchange account added in iPadOS Settings) through EventKit.
       * Adding this plugin needs a native rebuild.
       *
       * Full access is requested because the app must read events to show them. The plugin writes
       * NSCalendarsFullAccessUsageDescription (iOS 17 and later) and NSCalendarsUsageDescription
       * from the text below. The reminders string is disabled (false): the app never touches the
       * Reminders lists. Nothing is uploaded; there is no network code for calendars.
       */
      'expo-calendar',
      {
        calendarPermission:
          'OpenSlate shows the events of the calendars on this device that you choose, and saves new events to the calendars you pick. Your calendar data stays on this device and is never sent anywhere by OpenSlate.',
        remindersPermission: false,
      },
    ],
    [
      /**
       * Splash via the config plugin (the legacy top-level `splash` key used the
       * 1024x1024 splash-icon.png at resizeMode 'contain', which scaled with the
       * screen and looked oversized on iPad). A centred
       * white S on the app-icon blue, fixed at 200pt wide, so it is the same
       * on phones and every iPad size. No `dark` variant: it would be identical,
       * and expo-prebuild would need a `dark` splash entry to differ, so one splash
       * serves both modes.
       */
      'expo-splash-screen',
      {
        backgroundColor: '#3B82F6',
        image: './assets/images/adaptive-icon.png',
        imageWidth: 200,
      },
    ],
    [
      'expo-notifications',
      {
        icon: './assets/images/notification-icon.png',
        color: '#3B82F6',
      },
    ],
    /**
     * Household sync (issue #244), on in the store build: see householdSync() above.
     * With OPENSLATE_ICLOUD_SYNC=1 it adds the iCloud (CloudKit) entitlements,
     * CKSharingSupported and the invitation hook in the scene delegate. Changing
     * the flag needs a native rebuild.
     */
    ['./modules/openslate-household-sync/app.plugin.js', householdSync()],
    /**
     * The UIScene life cycle (issue #470): iOS 27 stops an app built with its SDK
     * that has not adopted it. Keep this AFTER the household sync plugin: the last
     * plugin listed runs first, and that one adds the invitation to this one's class.
     */
    './modules/openslate-scene-delegate/app.plugin.js',
    /** App Intents in the main app target (issue #556). They call AppDelegate.startReactHost() of the plugin above. */
    ['./modules/openslate-commands/app.plugin.js', commands()],
    /** The extension with the Home Screen widgets, a target of its own: see widgets() above. */
    ['./modules/openslate-widgets/app.plugin.js', widgets()],
    /** The extension in the share sheet of other apps, a target of its own: see share() above. */
    ['./modules/openslate-share/app.plugin.js', share()],
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    router: {
      origin: false,
    },
    eas: {
      projectId: easProjectId(),
    },
    // extra.build, read by lib/app-info.ts; absent in EAS builds.
    ...buildIdentity().extra,
  },
})
