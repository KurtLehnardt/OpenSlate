import { ExpoConfig, ConfigContext } from 'expo/config'

/**
 * The EAS project id is required by `getExpoPushTokenAsync()`; without a real
 * one it rejects and push notifications silently never work. It used to be the
 * literal string `'your-project-id'`.
 *
 * Get it from `eas init` (or `eas project:info`) once an Expo account exists,
 * then put it in `apps/mobile/.env` as:
 *   EXPO_PUBLIC_EAS_PROJECT_ID=<uuid>
 */
function easProjectId(): string {
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID

  if (!projectId) {
    throw new Error(
      'EXPO_PUBLIC_EAS_PROJECT_ID is not set. Run `eas init` to create the ' +
        'project, then add EXPO_PUBLIC_EAS_PROJECT_ID=<uuid> to apps/mobile/.env. ' +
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

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Skylite',
  slug: 'skylite',
  version: '1.0.0',
  orientation: 'default',
  icon: './assets/images/icon.png',
  scheme: 'skylite',
  // Pinned light rather than 'automatic': dark mode is built in the token layer
  // but gated off by DARK_MODE_ENABLED in theme/useAppTheme.ts, and every screen
  // paints an opaque light background. Letting the OS report dark makes native
  // chrome and useColorScheme() disagree with the palette the app actually renders.
  // REVERT TO 'automatic' WHEN DARK_MODE_ENABLED FLIPS TO TRUE.
  userInterfaceStyle: 'light',
  splash: {
    image: './assets/images/splash-icon.png',
    resizeMode: 'contain',
    backgroundColor: '#ffffff',
  },
  ios: {
    supportsTablet: true,
    bundleIdentifier: 'com.skylite.app',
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
     * If biometric unlock is ever wired up (`lib/auth/biometric.ts` exists but
     * has no callers), `NSFaceIDUsageDescription` must be added here *at the
     * same time*: iOS terminates an app that invokes Face ID without it.
     */
  },
  android: {
    adaptiveIcon: {
      foregroundImage: './assets/images/adaptive-icon.png',
      backgroundColor: '#ffffff',
    },
    package: 'com.skylite.app',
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
         * Skylite has no https App Links today. Note that invite emails send an
         * https URL (apps/web/src/lib/invites.ts builds
         * `${NEXT_PUBLIC_APP_URL}/invite/accept?token=...`), so an invite link
         * opens the website, never this app — see SUBMIT.md for what universal
         * links would require.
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
  },
})
