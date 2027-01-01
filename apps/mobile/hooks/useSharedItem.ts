import { useEffect, useRef } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { takeSharedItem } from '../lib/share/inbox'
import type { SharedContents, SharedKind } from '../lib/share/item'

/** The screen has slid in by then. iOS can lose a screen that is replaced while it still moves. */
export const SETTLED_MS = 700

/**
 * For an import screen: takes over what was shared from another app, when the route names it. `arrived` gets it once.
 * `settled` follows when the screen stands still, to go on without a tap. Returns whether the route names an item.
 */
export function useSharedItem<K extends SharedKind>(kind: K, arrived: (content: SharedContents[K]) => unknown, settled?: () => unknown): boolean {
  const { shared } = useLocalSearchParams<{ shared?: string }>()
  const now = useRef({ arrived, settled })
  now.current = { arrived, settled }
  useEffect(() => {
    if (!shared) return
    const content = takeSharedItem(shared, kind)
    if (!content) return
    void now.current.arrived(content)
    if (!now.current.settled) return
    const timer = setTimeout(() => void now.current.settled?.(), SETTLED_MS)
    return () => clearTimeout(timer)
  }, [shared, kind])
  return Boolean(shared)
}
