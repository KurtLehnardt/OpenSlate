import { useEffect, useState } from 'react'
import { AppState } from 'react-native'

/** True while the app is in the foreground ('inactive', the app switcher, counts as not active). */
export function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState === 'active')
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'))
    // The state can have changed between the first render and this effect.
    setActive(AppState.currentState === 'active')
    return () => sub.remove()
  }, [])
  return active
}
