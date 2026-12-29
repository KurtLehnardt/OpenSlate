import { useMemo, useRef } from 'react'
import { Alert } from 'react-native'
import { useRouter } from 'expo-router'
import { useHousehold } from '../contexts/HouseholdContext'
import { getDb } from '../lib/db/client'
import { effectiveDeviceMode } from '../lib/device-mode-store'
import { hasPinOrUnknown } from '../lib/pin'
import { hasAdminAccessNow, requestPin, requireAdminAccess } from '../lib/pin-guard'
import { NO_PIN_TEXT, NO_PIN_TITLE, requireAiAccess } from '../lib/recipe-ideas/ai-access'
import { isPadDevice } from './useDeviceMode'

interface RequestOptions {
  /** Closes the open sheet, before "Open Security PIN" goes to that screen. */
  leave?: () => void
  /** The same PIN also gives the consent, so this device must have one, as for `setUp`. */
  consents?: boolean
}

export interface AiParent {
  /**
   * Before the Labs switch goes on, a key is saved, a consent is given or a model is chosen. It needs a PIN on
   * this device: without one the app cannot tell a child from a parent.
   */
  setUp(reason: string): Promise<boolean>
  /** Before something is switched off, withdrawn or removed. It works without a PIN too, for an admin profile. */
  takeBack(reason: string): Promise<boolean>
  /** Before every single request (`requireAiAccess`). On a shared display it asks for the PIN each time, and without a PIN nobody may. */
  request(reason: string, options?: RequestOptions): Promise<boolean>
  /** Whether `request` would allow it now without the PIN pad, so an open sheet can stay. It allows nothing itself. */
  needsNoPin(): Promise<boolean>
}

/**
 * Who may do what with AI (docs/specs/recipe-ideas.md, section 7). Call it right before the action, and not
 * while a sheet is open: the PIN pad cannot appear above it.
 */
export function useAiParent(): AiParent {
  const router = useRouter()
  const { currentMember } = useHousehold()
  // The member at the moment of the action, not at the moment the screen was drawn.
  const member = useRef(currentMember)
  member.current = currentMember

  return useMemo<AiParent>(() => {
    /** Says why when there was no PIN pad that could have said it. */
    const told = async (ok: boolean) => {
      if (!ok && !(await hasPinOrUnknown())) Alert.alert('Only a parent can do this', 'Switch to the profile of a parent first.')
      return ok
    }
    const admin = async (reason: string) => told(await requireAdminAccess(reason, { destructive: { member: member.current } }))
    const readMode = async () => effectiveDeviceMode(await getDb(), { isPad: isPadDevice() })
    const setPinFirst = (leave?: () => void) => {
      Alert.alert(NO_PIN_TITLE, NO_PIN_TEXT, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open Security PIN', onPress: () => (leave?.(), router.push('/settings/security' as never)) },
      ])
      return false
    }
    return {
      setUp: async (reason) => ((await hasPinOrUnknown()) ? admin(reason) : setPinFirst()),
      takeBack: admin,
      request: async (reason, options) => {
        if (options?.consents && !(await hasPinOrUnknown())) return setPinFirst(options.leave)
        const access = await requireAiAccess(member.current, readMode, { ask: () => requestPin(reason) })
        return access === 'no_pin' ? setPinFirst(options?.leave) : told(access === 'allowed')
      },
      needsNoPin: async () => {
        try {
          return (await readMode()) === 'personal' && (await hasAdminAccessNow({}, { destructive: { member: member.current } }))
        } catch {
          return false
        }
      },
    }
  }, [router])
}
