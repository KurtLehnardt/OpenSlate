/**
 * Where the day and week time grids stand: at the current hour when they first appear, after the Today button and
 * after the app's own return to Today. Nothing else moves them, so a person who has scrolled stays where they are when events arrive, at midnight and
 * when the week or day changes.
 *
 * The first scroll waits for the ScrollView to report both its own height and its content's. A scroll sent on a
 * timer can arrive before the content is laid out, and is then lost, which leaves the grid at 12 AM.
 */
import { useCallback, useEffect, useRef } from 'react'
import type { LayoutChangeEvent, ScrollView } from 'react-native'
import { minuteOfDayNow } from '../lib/dates'

/** The offset that puts the hour of `minuteOfDay` a little below the top of the grid. */
export function nowScrollY(hourHeight: number, minuteOfDay: number): number {
  return Math.max(0, Math.floor(minuteOfDay / 60) * hourHeight - 100)
}

/**
 * Spread the result onto the ScrollView (`ref` is `scrollRef`). `todayRequest` counts the presses of the Today
 * button and the returns to Today: each new value scrolls to the current hour again. The hour is the one in
 * `timezone`, the household's, as the grid shows the household's day.
 */
export function useScrollToNow(hourHeight: number, todayRequest = 0, timezone?: string) {
  const scrollRef = useRef<ScrollView>(null)
  const sizes = useRef({ frame: 0, content: 0 })
  /** The hour height the grid was last placed for (a larger text size makes the hours taller). */
  const placedFor = useRef<number | null>(null)
  const byHand = useRef(false)
  const answered = useRef(todayRequest)

  const scrollToNow = useCallback(() => {
    // A test renderer's stand-in may not implement scrollTo.
    const view = scrollRef.current
    if (typeof view?.scrollTo === 'function') view.scrollTo({ y: nowScrollY(hourHeight, minuteOfDayNow(timezone)), animated: false })
  }, [hourHeight, timezone])

  const place = useCallback(() => {
    if (byHand.current || placedFor.current === hourHeight) return
    if (!sizes.current.frame || !sizes.current.content) return
    placedFor.current = hourHeight
    scrollToNow()
  }, [hourHeight, scrollToNow])

  useEffect(() => {
    if (answered.current === todayRequest) return
    answered.current = todayRequest
    scrollToNow()
  }, [todayRequest, scrollToNow])

  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      sizes.current.frame = e.nativeEvent.layout.height
      place()
    },
    [place]
  )
  const onContentSizeChange = useCallback(
    (_width: number, height: number) => {
      sizes.current.content = height
      place()
    },
    [place]
  )
  const onScrollBeginDrag = useCallback(() => {
    byHand.current = true
  }, [])

  return { scrollRef, onLayout, onContentSizeChange, onScrollBeginDrag }
}
