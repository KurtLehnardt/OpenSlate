/**
 * The one address that this build may talk to for Alexa: a server that the family runs itself (apps/web, docs/specs/smart-home.md,
 * 10.5). It is set when the app is built. Without it, or when it is malformed, the app has no Alexa connection at all: no
 * request, no timer, nothing in the Keychain, and nothing on the screens.
 *
 * This is the only file that reads EXPO_PUBLIC_ALEXA_SERVER_URL (lib/no-cloud-code.test.ts). It is no secret.
 */
import { ALEXA_DEVICE_PATH } from '@skylite/shared'

/** The address of the requests, or null. Only https, a host and maybe a port: no path, no user name, no question mark. */
export function alexaServerUrl(setting: string | undefined): string | null {
  const text = (setting ?? '').trim()
  if (!/^https:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?\/?$/.test(text)) return null
  try {
    return `${new URL(text).origin}${ALEXA_DEVICE_PATH}`
  } catch {
    return null
  }
}

/** Expo writes the value into the bundle, so the name must stand here in full. */
export const ALEXA_SERVER_URL: string | null = alexaServerUrl(process.env.EXPO_PUBLIC_ALEXA_SERVER_URL)
