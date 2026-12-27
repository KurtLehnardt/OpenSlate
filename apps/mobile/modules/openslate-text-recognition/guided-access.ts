/**
 * Whether Guided Access is on (UIAccessibility.isGuidedAccessEnabled), for the wall display guide (#180). Read only.
 * The Swift side is in OpenSlateTextRecognitionModule. `getGuidedAccess()` is null where the call is not in the app:
 * a build made before it was added, Expo Go, Android, the web and unit tests. The guide then shows no status line.
 */
import { requireOptionalNativeModule } from 'expo'

export interface GuidedAccessModule {
  isGuidedAccessEnabledAsync(): Promise<boolean>
  addListener(event: 'onGuidedAccessChange', listener: (e: { enabled: boolean }) => void): { remove(): void }
}

/** The native call, or null. Never throws. */
export function getGuidedAccess(): GuidedAccessModule | null {
  try {
    const native = requireOptionalNativeModule<GuidedAccessModule>('OpenSlateTextRecognition')
    return typeof native?.isGuidedAccessEnabledAsync === 'function' && typeof native.addListener === 'function' ? native : null
  } catch {
    return null
  }
}
