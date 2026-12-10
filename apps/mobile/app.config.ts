import { ExpoConfig, ConfigContext } from 'expo/config'

/**
 * The EAS project id is required by `getExpoPushTokenAsync()`; without a real
 * one it rejects and push notifications silently never work. It used to be the
 * literal string `'your-project-id'`.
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
        'in apps/mobile/.env AND export it in your shell for eas-cli. ' +
        'Push notifications cannot work without it.'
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
 * Public https origin of the Skylite web app, no trailing slash — the same
 * value the web app reads as `NEXT_PUBLIC_APP_URL`.
 *
 * Household invites need it. An invite is shared with someone who does *not*
 * have the app yet, so the link has to be an https URL that opens the web
 * accept page (`apps/web/src/app/(auth)/invite/accept`). `Linking.createURL()`
 * produces `skylite://join/<token>`, which does nothing at all on a device
 * where Skylite is not installed — i.e. exactly the audience an invite is for.
 *
 * This throws rather than defaulting, the same way `easProjectId()` does,
 * because there is no correct default:
 *   - a hardcoded origin is wrong for every deployment but one (SUBMIT.md
 *     already lists the Devices screen's single build-time origin, read from
 *     `EXPO_PUBLIC_APP_URL` but shared by all households, among the known
 *     defects), and
 *   - `http://localhost:3000`, the web app's fallback, is unreachable from a
 *     phone.
 * Failing at config time is loud; silently minting dead invite links is not.
 *
 * Put it in `apps/mobile/.env` (see `.env.example`) and register it with
 * `eas env:create` so EAS's builders have it too — SUBMIT.md §1.3.
 */
function appUrl(): string {
  const raw = process.env.EXPO_PUBLIC_APP_URL

  if (!raw) {
    throw new Error(
      'EXPO_PUBLIC_APP_URL is not set. Add the public origin of the Skylite ' +
        'web deployment (e.g. EXPO_PUBLIC_APP_URL=https://skylite.app) to ' +
        'apps/mobile/.env, and register it with `eas env:create` for builds. ' +
        'Household invite links are dead without it — see SUBMIT.md §1.3.'
    )
  }

  const trimmed = raw.replace(/\/+$/, '')

  if (!/^https?:\/\//.test(trimmed)) {
    throw new Error(
      `EXPO_PUBLIC_APP_URL must be an absolute http(s) origin, got "${raw}". ` +
        'Invite links are built by string concatenation, so a bare hostname ' +
        'produces a URL nothing can open.'
    )
  }

  return trimmed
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
    usesAppleSignIn: true,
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
     */
    infoPlist: {
      NSFaceIDUsageDescription: 'OpenSlate uses Face ID to reset your Security PIN.',
    },
  },
  android: {
    adaptiveIcon: {
      foregroundImage: './assets/images/adaptive-icon.png',
      backgroundColor: '#3B82F6',
    },
    package: 'com.openslate.app',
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
     */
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
         * Skylite has no https App Links today. Invites are https URLs
         * (`${EXPO_PUBLIC_APP_URL}/invite/accept?token=...&household=...`,
         * matching apps/web/src/lib/invites.ts), so an invite link opens the
         * website and the web flow completes the join. That is correct for the
         * recipient an invite targets — someone who does not have the app —
         * but it means a recipient who *does* have Skylite installed still
         * lands in a browser. Making the same link open the app requires
         * universal links: see SUBMIT.md "Universal links".
         *
         * The app is now local-only: the invite screen
         * (app/(auth)/join/[token].tsx) was removed, so `skylite://join/...`
         * no longer matches a route. The scheme is still used for notification
         * and in-app deep links.
         */
        data: [{ scheme: 'skylite' }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-apple-authentication',
    /**
     * `expo-tracking-transparency` was removed, together with its
     * `NSUserTrackingUsageDescription` string.
     *
     * Nothing in the app ever called `requestTrackingPermissionsAsync`, and no
     * analytics or advertising SDK is initialised (`posthog-react-native` is a
     * declared dependency but is imported nowhere — see lib/logger.ts). Shipping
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
       * Photos screen (issue #176). Adding this plugin needs a native rebuild.
       *
       * Photos are picked with the system picker, which shows only what the
       * user chooses, and are copied into the app's own storage. The strings
       * below are what iOS shows when it asks for access to the photo library.
       * The app does not take pictures: the camera string exists because the
       * picker module can offer the camera, and iOS requires the text for any
       * app that links that code. The microphone is declared unused (false) so
       * no microphone string or Android permission is added.
       */
      'expo-image-picker',
      {
        photosPermission:
          'OpenSlate reads the photos you choose so it can copy them into its albums on this iPad. They stay on the iPad and are never uploaded.',
        cameraPermission:
          'OpenSlate does not use the camera. iOS requires this text because the photo picker the app uses can offer the camera.',
        microphonePermission: false,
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
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
    supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    appUrl: appUrl(),
  },
})
