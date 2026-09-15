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
    infoPlist: {
      NSUserTrackingUsageDescription: 'This identifier will be used to improve your app experience',
    },
  },
  android: {
    adaptiveIcon: {
      foregroundImage: './assets/images/adaptive-icon.png',
      backgroundColor: '#ffffff',
    },
    package: 'com.skylite.app',
    permissions: ['NOTIFICATIONS'],
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [{ scheme: 'skylite' }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-apple-authentication',
    'expo-tracking-transparency',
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
