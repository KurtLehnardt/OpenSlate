/**
 * A model of React Native 0.81's native-driven Animated.timing under Fabric, for
 * tests that care what an Animated.Value's JS side holds after an animation ends
 * or is stopped. Tests only, from a vi.mock('react-native', ...) factory (with
 * rn-dom-mock's components for the rest).
 *
 * What it follows (node_modules/react-native/...):
 * - start() on a value first stops the value's running animation
 *   (AnimatedValue.animate).
 * - Stopping an animation from JS (TimingAnimation.stop) calls its start()
 *   callback at once with { finished: false }, and asks the native side to stop
 *   it. The native side then sends back { finished: false, value: <where it
 *   stopped> } (RCTFrameAnimation stopAnimation), which reaches JS as a later
 *   task. An animation that already ended natively sends nothing more.
 * - When an animation ends natively, the end ({ finished: true, value: toValue })
 *   reaches JS as a later task.
 * - Each such task (Animation.js __startAnimationIfNative) runs the start()
 *   callback if it has not run yet, then copies the value into the JS value
 *   (__onAnimatedValueUpdateReceived), then re-renders the Animated components
 *   still using the value (AnimatedProps.update, scheduleUpdate on Fabric).
 * - setValue on a native-driven value stops its animation (as above) and sets
 *   the JS and native value, and re-renders nothing.
 * - An Animated.View that unmounts detaches its value, which stops its
 *   animation (AnimatedNode __detach, in a microtask after the commit).
 *
 * The test drives the native side: endNativeAnimation() makes the oldest running
 * animation reach its end, and runNativeTask() delivers one task to JS. Call
 * runNativeTask inside `await act(async () => ...)`, one task per await, so
 * microtasks and React's render run between tasks, as on the device.
 * Animated.View renders the translateX it would hand to Fabric as
 * data-translate-x, and its slot as data-slide-view.
 */
import React, { useEffect, useLayoutEffect, useReducer, useRef } from 'react'

type EndResult = { finished: boolean; value?: number }

interface Anim {
  value: NativeDrivenValue
  from: number
  to: number
  /** Ended or stopped on the native side. */
  nativeDone: boolean
  /** The start() callback, until it has run. */
  onEnd: ((result: EndResult) => void) | null
}

const running: Anim[] = []
const tasks: (() => void)[] = []
let views = 0

export class NativeDrivenValue {
  /** The JS side (what a render reads). */
  value: number
  /** The native side. */
  native: number
  readonly listeners = new Set<() => void>()
  animation: { stop(): void } | null = null
  constructor(value = 0) {
    this.value = value
    this.native = value
  }
  setValue(value: number) {
    this.animation?.stop()
    this.animation = null
    this.value = value
    this.native = value
  }
  stopAnimation() {
    this.animation?.stop()
    this.animation = null
  }
}

/** Animation.js's native end callback, as a task for JS. */
function deliver(anim: Anim, result: { finished: boolean; value: number }) {
  return () => {
    const callback = anim.onEnd
    anim.onEnd = null
    callback?.(result)
    anim.value.value = result.value
    for (const listener of [...anim.value.listeners]) listener()
  }
}

function timing(value: NativeDrivenValue, config: { toValue: number }) {
  return {
    start(callback?: (result: EndResult) => void) {
      value.animation?.stop()
      const anim: Anim = { value, from: value.native, to: config.toValue, nativeDone: false, onEnd: null }
      const handle = {
        stop() {
          if (!anim.nativeDone) {
            anim.nativeDone = true
            running.splice(running.indexOf(anim), 1)
            const at = (anim.from + anim.to) / 2
            value.native = at
            tasks.push(deliver(anim, { finished: false, value: at }))
          }
          const end = anim.onEnd
          anim.onEnd = null
          end?.({ finished: false })
        },
      }
      anim.onEnd = (result) => {
        if (value.animation === handle) value.animation = null
        callback?.(result)
      }
      value.animation = handle
      running.push(anim)
    },
    stop() {},
  }
}

/** The oldest running animation reaches its end on the native side; its end reaches JS with the next runNativeTask(). */
export function endNativeAnimation(): void {
  const anim = running.shift()
  if (!anim) throw new Error('no running native animation')
  anim.nativeDone = true
  anim.value.native = anim.to
  tasks.push(deliver(anim, { finished: true, value: anim.to }))
}

/** Delivers the oldest native task to JS. Returns false when there was none. */
export function runNativeTask(): boolean {
  const task = tasks.shift()
  if (!task) return false
  task()
  return true
}

export function runningNativeAnimations(): number {
  return running.length
}

export function pendingNativeTasks(): number {
  return tasks.length
}

/** Animated.Views mounted now. */
export function mountedAnimatedViews(): number {
  return views
}

export function resetNativeDriverForTests(): void {
  running.length = 0
  tasks.length = 0
  views = 0
}

function translateXOf(style: unknown): NativeDrivenValue | null {
  const transform = (style as { transform?: { translateX?: unknown }[] } | undefined)?.transform
  const tx = transform?.find((t) => t.translateX !== undefined)?.translateX
  return tx instanceof NativeDrivenValue ? tx : null
}

let nextSlot = 0

/** Re-renders when a native task updates its value, shows the value it renders with, and detaches it on unmount. */
function AnimatedView({ style, children }: { style?: unknown; children?: React.ReactNode }) {
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const slot = useRef(0)
  if (slot.current === 0) slot.current = ++nextSlot
  const tx = translateXOf(style)
  useEffect(() => {
    if (!tx) return
    tx.listeners.add(rerender)
    return () => {
      tx.listeners.delete(rerender)
    }
  }, [tx])
  useLayoutEffect(() => {
    views += 1
    return () => {
      views -= 1
      if (tx) queueMicrotask(() => tx.stopAnimation())
    }
  }, [tx])
  return React.createElement(
    'div',
    { 'data-translate-x': tx ? String(tx.value) : undefined, 'data-slide-view': String(slot.current) },
    children
  )
}

export const nativeDrivenAnimated = {
  Value: NativeDrivenValue,
  View: AnimatedView,
  timing,
}
