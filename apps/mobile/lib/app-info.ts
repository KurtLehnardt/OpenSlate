import * as Application from 'expo-application'
import Constants from 'expo-constants'

export interface AppVersionInfo {
  version: string
  /** Empty when unknown. */
  build: string
  /** The short commit of a build made by scripts/ios-device-install.sh ("-dirty" with uncommitted changes); empty otherwise. */
  sha: string
  /** When that build was made, UTC like 20261223T174500Z; empty otherwise. */
  builtAt: string
}

/** extra.build from app.config.ts, as plain strings (empty when absent or malformed). */
function buildExtra(): { sha: string; builtAt: string } {
  const raw: unknown = Constants.expoConfig?.extra?.build
  const read = (key: 'sha' | 'builtAt'): string => {
    if (!raw || typeof raw !== 'object') return ''
    const v = (raw as Record<string, unknown>)[key]
    return typeof v === 'string' ? v : ''
  }
  return { sha: read('sha'), builtAt: read('builtAt') }
}

/**
 * Version and build of the installed binary. EAS owns the build number
 * (appVersionSource remote + autoIncrement), so app.config has none for EAS
 * builds; a build made by scripts/ios-device-install.sh gets the commit count, the
 * commit and the build time (app.config.ts, buildIdentity). Read the native values
 * first and fall back to the config only when they are absent (Expo Go, web, tests).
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
  return { version, build, ...buildExtra() }
}

/**
 * The build identity household sync keys on (lib/sync/engine.ts: the quarantine
 * recheck, held-back records, the newer-shape pause and the file attempt reset all
 * compare it for equality). Version, build number, commit and build time together,
 * so installing any other build changes it, even one that kept the build number. An
 * EAS build has no commit or time and keeps the plain "version (build)" form, and
 * with nothing known (Expo Go, tests) it is the version alone: stable, never empty.
 */
export function appBuildKey(info: AppVersionInfo = getAppVersionInfo()): string {
  const parts = [info.build ? `${info.version} (${info.build})` : info.version]
  if (info.sha) parts.push(info.sha)
  if (info.builtAt) parts.push(info.builtAt)
  return parts.join(' ')
}
