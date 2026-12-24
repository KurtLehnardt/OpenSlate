/**
 * Photos library access for the screensaver albums. Four states: never asked,
 * full access, "Selected Photos" (iOS 14 and later: the app sees only the photos
 * the person selected, and no albums) and denied (also restricted, for example by
 * Screen Time). Only the picker asks (requestLibraryAccess, from its button);
 * the screensaver only reads the state and never shows a prompt.
 */
import type { LibraryPort, PermissionLike } from './native'

export type LibraryAccess = 'undetermined' | 'full' | 'limited' | 'denied'

export function accessOf(response: PermissionLike | null | undefined): LibraryAccess {
  if (!response) return 'denied'
  const granted = response.granted === true || response.status === 'granted'
  if (granted) return response.accessPrivileges === 'limited' ? 'limited' : 'full'
  if (response.status === 'undetermined') return 'undetermined'
  return 'denied'
}

/** The current state, without asking. A failing system call reads as denied. */
export async function getLibraryAccess(port: LibraryPort): Promise<LibraryAccess> {
  try {
    return accessOf(await port.getPermissions())
  } catch {
    return 'denied'
  }
}

/** Show the system prompt (its text is NSPhotoLibraryUsageDescription, from app.config.ts). */
export async function requestLibraryAccess(port: LibraryPort): Promise<LibraryAccess> {
  try {
    return accessOf(await port.requestPermissions())
  } catch {
    return 'denied'
  }
}

/** Whether the screensaver may read the library at all. */
export const canRead = (access: LibraryAccess): boolean => access === 'full' || access === 'limited'

export interface LibraryAccessCopy {
  title: string
  body: string
}

/** What the picker says in each state. */
export function describeLibraryAccess(access: LibraryAccess): LibraryAccessCopy {
  switch (access) {
    case 'undetermined':
      return {
        title: 'Show albums from Photos',
        body:
          'OpenSlate can show the albums you choose from the Photos app on its screensaver, including photos and videos kept in iCloud. ' +
          'It reads them on this device only. Nothing is copied into OpenSlate, and nothing is sent anywhere by OpenSlate. ' +
          'iOS asks you first, and you can choose which photos to share.',
      }
    case 'full':
      return {
        title: 'Choose albums',
        body: 'Tick the albums the screensaver shows. They are read from Photos on this device each time the screensaver starts.',
      }
    case 'limited':
      return {
        title: 'Access is set to Selected Photos',
        body:
          'iOS lets OpenSlate see only the photos you selected, and no albums. The screensaver can show those photos as one album, Selected photos. ' +
          'Use Manage selection to change which photos those are, or allow Full Access in Settings to choose albums.',
      }
    case 'denied':
      return {
        title: 'Access to Photos is off',
        body:
          'OpenSlate cannot see your photos. To choose albums, open Settings, choose OpenSlate, then Photos, and choose Full Access. ' +
          'If the choice cannot be changed, it may be restricted, for example by Screen Time. The screensaver works as usual without it.',
      }
  }
}
