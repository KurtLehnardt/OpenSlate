import { useEffect, useRef } from 'react'
import { Alert } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { takeSharedItem } from '../lib/share/inbox'
import type { SharedContents, SharedKind } from '../lib/share/item'

/** The screen has slid in by then. iOS can lose a screen that is replaced while it still moves. */
export const SETTLED_MS = 700

/** The import screens that are open, the newest last. Each answers whether another shared item may take its place. */
const open: (() => boolean)[] = []

/** Whether the import screen in front only shows what was shared: it has stopped, and the person changed nothing. */
export const isSharedImportIdle = (): boolean => open.at(-1)?.() === true

interface SharedItemUse<K extends SharedKind> {
  /** Gets what was shared, once. */
  arrived(content: SharedContents[K]): unknown
  /** The screen stands still: go on without a tap. */
  settled?(): unknown
  /** Asked at any time: nothing runs, and nothing on the screen would be lost with it. */
  idle(content: SharedContents[K]): boolean
}

/** For an import screen: takes over what was shared from another app, when the route names it. Returns whether the route does. */
export function useSharedItem<K extends SharedKind>(kind: K, use: SharedItemUse<K>): boolean {
  const { shared } = useLocalSearchParams<{ shared?: string }>()
  const router = useRouter()
  const now = useRef(use)
  now.current = use
  /** What was shared, once the screen stands still. */
  const shows = useRef<SharedContents[K] | null>(null)

  useEffect(() => {
    const mayGo = () => shows.current !== null && now.current.idle(shows.current)
    open.push(mayGo)
    return () => void open.splice(open.indexOf(mayGo), 1)
  }, [])

  useEffect(() => {
    if (!shared) return
    const content = takeSharedItem(shared, kind)
    if (!content) return
    if (content === 'failed') {
      // The empty screen goes, and the item does not come back before the next start.
      const leave = setTimeout(() => {
        router.back()
        Alert.alert('The shared item could not be opened.')
      }, SETTLED_MS)
      return () => clearTimeout(leave)
    }
    void now.current.arrived(content)
    const timer = setTimeout(() => {
      shows.current = content
      void now.current.settled?.()
    }, SETTLED_MS)
    return () => clearTimeout(timer)
  }, [shared, kind, router])
  return Boolean(shared)
}
