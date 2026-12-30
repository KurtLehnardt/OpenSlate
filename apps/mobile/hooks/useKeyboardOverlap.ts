import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { Keyboard, Platform, type KeyboardEvent, type View } from 'react-native'
import { useNavigation } from 'expo-router'
import { keyboardOverlap, type KeyboardBox } from '../lib/keyboard-overlap'

/**
 * How much of `frame` the keyboard covers (iOS; 0 on Android), to be kept free at the bottom inside it. `frame` must
 * not itself change size with the answer. Pass `measure` to its onLayout.
 *
 * For a screen whose field is focused as it opens (issue #591). KeyboardAvoidingView adds the height from its last
 * layout to an offset the screen measured, and does not compute again when only the offset changes: when the keyboard
 * comes up before the native header has its place, the two are of different moments and the field ends up behind the
 * keyboard by the height of the header. Here position and height are read together, and read again on every event
 * after which they can be different.
 */
export function useKeyboardOverlap(frame: RefObject<View | null>): { overlap: number; measure: () => void } {
  const navigation = useNavigation()
  const keyboard = useRef<KeyboardBox | null>(null)
  const shown = useRef(0)
  const [overlap, setOverlap] = useState(0)

  const update = useCallback(
    (event?: KeyboardEvent) => {
      const apply = (next: number) => {
        if (next === shown.current) return
        shown.current = next
        // Along with the keyboard, when it is the keyboard that moves.
        if (event) Keyboard.scheduleLayoutAnimation(event)
        setOverlap(next)
      }
      if (!keyboard.current || !frame.current) return apply(0)
      frame.current.measureInWindow((_x, y, width, height) => apply(keyboardOverlap({ y, width, height }, keyboard.current)))
    },
    [frame]
  )
  const measure = useCallback(() => update(), [update])

  useEffect(() => {
    if (Platform.OS !== 'ios') return
    const up = (e?: KeyboardEvent) => {
      keyboard.current = e?.endCoordinates ?? null
      update(e)
    }
    // Also sent when the keyboard is undocked, split or made to float.
    const down = (e?: KeyboardEvent) => {
      keyboard.current = null
      update(e)
    }
    // It can be up already, from the screen before.
    keyboard.current = Keyboard.metrics() ?? null
    update()
    const subs = [
      Keyboard.addListener('keyboardWillShow', up),
      Keyboard.addListener('keyboardDidShow', up),
      Keyboard.addListener('keyboardWillHide', down),
      Keyboard.addListener('keyboardDidHide', down),
    ]
    return () => subs.forEach((sub) => sub.remove())
  }, [update])

  // The native stack sends this once the screen is in its place; expo-router's type does not know it.
  useEffect(() => navigation.addListener('transitionEnd' as never, measure as never), [navigation, measure])

  return { overlap, measure }
}
