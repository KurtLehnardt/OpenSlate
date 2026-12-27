import { useEffect, useState } from 'react'
import { useAppActive } from './useAppActive'
import { logError } from '../lib/logger'
import { getGuidedAccess } from '../modules/openslate-text-recognition/guided-access'

/**
 * Whether Guided Access is on now, or null where the build cannot tell. It follows the change notification, and
 * reads again each time the app comes to the front, in case a change was missed while it was away.
 */
export function useGuidedAccess(): boolean | null {
  const active = useAppActive()
  const [native] = useState(getGuidedAccess)
  const [on, setOn] = useState<boolean | null>(null)

  useEffect(() => {
    if (!native) return
    const sub = native.addListener('onGuidedAccessChange', (e) => setOn(e.enabled === true))
    return () => sub.remove()
  }, [native])

  useEffect(() => {
    if (!native || !active) return
    let current = true
    native.isGuidedAccessEnabledAsync().then(
      (enabled) => current && setOn(enabled === true),
      (err) => logError('wall-display', err, { op: 'guided-access-read' })
    )
    return () => {
      current = false
    }
  }, [native, active])

  return on
}
