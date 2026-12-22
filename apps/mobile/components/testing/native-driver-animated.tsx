/**
 * A model of React Native 0.81's native-driven Animated.timing under Fabric, for
 * tests that care what an Animated.Value's JS side holds once an animation
 * ends. Tests only, from a vi.mock('react-native', ...) factory (with
 * rn-dom-mock's components for the rest).
 *
 * When a native-driven animation ends, React Native runs, in this order and in
 * one go (node_modules/react-native/Libraries/Animated/animations/Animation.js,
 * __startAnimationIfNative):
 *   1. the start() callback (__notifyAnimationEnd, through AnimatedValue.animate,
 *      which first clears the value's current animation);
 *   2. the copy of the value the native animation ended at into the JS value
 *      (AnimatedValue.__onAnimatedValueUpdateReceived);
 *   3. an update of every AnimatedProps node on the value, which on Fabric
 *      re-renders the Animated component (createAnimatedPropsHook scheduleUpdate).
 * setValue on a native-driven value changes the JS value and the native one and
 * re-renders nothing (AnimatedValue.setValue: no flush when __isNative).
 *
 * Animations end when the test calls finishNativeAnimations(), as the native
 * side would once the duration is up. Animated.View renders the translateX it
 * would hand to Fabric as data-translate-x.
 */
import React, { useEffect, useReducer } from 'react'

type EndResult = { finished: boolean; value: number }

export class NativeDrivenValue {
  value: number
  readonly listeners = new Set<() => void>()
  animation: { stop(): void } | null = null
  constructor(value = 0) {
    this.value = value
  }
  setValue(value: number) {
    this.animation?.stop()
    this.animation = null
    this.value = value
  }
  stopAnimation() {
    this.animation?.stop()
    this.animation = null
  }
}

const pending: (() => void)[] = []

/** Ends every running native animation, in the order React Native does (see the file comment). */
export function finishNativeAnimations(): void {
  while (pending.length > 0) pending.shift()!()
}

function timing(value: NativeDrivenValue, config: { toValue: number }) {
  return {
    start(callback?: (result: EndResult) => void) {
      let running = true
      const end = (finished: boolean) => {
        if (!running) return
        running = false
        const result = { finished, value: finished ? config.toValue : value.value }
        if (value.animation === anim) value.animation = null
        callback?.(result) // 1
        value.value = result.value // 2
        for (const listener of [...value.listeners]) listener() // 3
      }
      const anim = { stop: () => pending.push(() => end(false)) }
      value.animation?.stop()
      value.animation = anim
      pending.push(() => end(true))
    },
    stop() {},
  }
}

function translateXOf(style: unknown): NativeDrivenValue | null {
  const transform = (style as { transform?: { translateX?: unknown }[] } | undefined)?.transform
  const tx = transform?.find((t) => t.translateX !== undefined)?.translateX
  return tx instanceof NativeDrivenValue ? tx : null
}

/** Re-renders when an animation on its translateX ends (step 3), and shows the value it renders with. */
function AnimatedView({ style, children }: { style?: unknown; children?: React.ReactNode }) {
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const tx = translateXOf(style)
  useEffect(() => {
    if (!tx) return
    tx.listeners.add(rerender)
    return () => {
      tx.listeners.delete(rerender)
    }
  }, [tx])
  return React.createElement('div', { 'data-translate-x': tx ? String(tx.value) : undefined }, children)
}

export const nativeDrivenAnimated = {
  Value: NativeDrivenValue,
  View: AnimatedView,
  timing,
}
