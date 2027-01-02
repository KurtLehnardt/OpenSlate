import { useEffect, useRef } from 'react'
import { Alert } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { takeSharedItem } from '../lib/share/inbox'
import type { SharedContents, SharedKind } from '../lib/share/item'
import { takeMoved, type MovedContent } from '../lib/share/move'

/** The screen has slid in by then. iOS can lose a screen that is replaced while it still moves. */
export const SETTLED_MS = 700

/** The import screens that are open, the newest last, also those that the person opened by hand. */
const open: { idle(): boolean; running(): boolean }[] = []

/** Whether the import screen in front only shows what was shared: it has stopped, and the person changed nothing. */
export const isSharedImportIdle = (): boolean => open.at(-1)?.idle() === true

/** Whether an import runs on any of them. */
export const isSharedImportRunning = (): boolean => open.some((screen) => screen.running())

interface SharedItemUse<K extends SharedKind> {
  /** Gets what was shared, or what the other import screen handed over, once. */
  arrived(content: SharedContents[K] | MovedContent): unknown
  /** The screen stands still: go on without a tap. */
  settled?(): unknown
  /**
   * Asked at any time: whether the screen shows what was shared, and nothing that would be lost with it. Not asked for what
   * the other import screen handed over: that can hold what the person wrote, and it is nowhere else.
   */
  unchanged(content: SharedContents[K]): boolean
  /** Asked at any time: whether the screen waits for an answer that it will act on. */
  running(): boolean
}

/**
 * For an import screen: takes over what was shared from another app, when the route names it. Returns whether the route
 * does. `kinds` has to be the same array in every render.
 */
export function useSharedItem<K extends SharedKind>(kinds: readonly K[], use: SharedItemUse<K>): boolean {
  const { shared } = useLocalSearchParams<{ shared?: string }>()
  const router = useRouter()
  const now = useRef(use)
  now.current = use
  /** What was shared, once the screen stands still. */
  const shows = useRef<SharedContents[K] | MovedContent | null>(null)

  useEffect(() => {
    const running = () => now.current.running()
    const idle = () => {
      const content = shows.current
      return content !== null && content.kind !== 'moved' && !running() && now.current.unchanged(content as SharedContents[K])
    }
    const screen = { running, idle }
    open.push(screen)
    return () => void open.splice(open.indexOf(screen), 1)
  }, [])

  useEffect(() => {
    if (!shared) return
    const content = takeMoved(shared) ?? takeSharedItem(shared, kinds)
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
  }, [shared, kinds, router])
  return Boolean(shared)
}
