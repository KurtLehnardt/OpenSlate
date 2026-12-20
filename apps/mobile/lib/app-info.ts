import * as Application from 'expo-application'
import Constants from 'expo-constants'

export interface AppVersionInfo {
  version: string
  /** Empty when unknown. */
  build: string
}

/**
 * Version and build of the installed binary. EAS owns the build number
 * (appVersionSource remote + autoIncrement), so app.config has none: read the
 * native values first and fall back to the config only when they are absent
 * (Expo Go, web, tests).
 */
export function getAppVersionInfo(): AppVersionInfo {
  const version =
    Application.nativeApplicationVersion ??
    Constants.expoConfig?.version ??
    Constants.manifest2?.extra?.expoClient?.version ??
    '1.0.0'
  const build =
    Application.nativeBuildVersion ??
    Constants.expoConfig?.ios?.buildNumber ??
    (Constants.expoConfig?.android?.versionCode != null
      ? String(Constants.expoConfig.android.versionCode)
      : '')
  return { version, build }
}
