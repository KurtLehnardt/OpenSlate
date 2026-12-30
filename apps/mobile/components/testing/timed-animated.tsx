/**
 * Animated values that take their time, and a way to read what is on the screen at one moment. Tests only, with
 * vitest's fake timers, from a vi.mock('react-native', ...) factory (rn-dom-mock's components for the rest; its own
 * Animated.timing ends at once, so a fade cannot be interrupted there).
 *
 * What it follows of React Native: starting an animation or setting a value first stops the animation that runs on
 * it, a stopped animation calls its callback with { finished: false }, and a new animation starts at the value the
 * last one had reached. Every step is linear, one per 16 ms frame.
 */
import React from 'react'

const FRAME_MS = 16

type End = (r: { finished: boolean }) => void

export class TimedValue {
  private running: { id: ReturnType<typeof setInterval>; end?: End } | null = null
  constructor(public value = 0) {}
  setValue(v: number) {
    this.stopAnimation()
    this.value = v
  }
  stopAnimation() {
    const r = this.running
    if (!r) return
    this.running = null
    clearInterval(r.id)
    r.end?.({ finished: false })
  }
  run(toValue: number, duration: number, end?: End) {
    this.stopAnimation()
    const from = this.value
    const began = Date.now()
    const id = setInterval(() => {
      const t = Math.min(1, (Date.now() - began) / duration)
      this.value = from + (toValue - from) * t
      if (t < 1) return
      clearInterval(id)
      this.running = null
      end?.({ finished: true })
    }, FRAME_MS)
    this.running = { id, end }
  }
  interpolate(config: { inputRange: number[]; outputRange: number[] }) {
    return { interpolation: { inputRange: config.inputRange, outputRange: config.outputRange } }
  }
}

type LayerElement = HTMLElement & { __style?: Record<string, unknown> }

const flat = (style: unknown): Record<string, unknown> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : style && typeof style === 'object' ? (style as Record<string, unknown>) : {}

/** Keeps its style on the element, so the live value of an opacity can be read between renders. */
function TimedView({ style, children, testID }: { style?: unknown; children?: React.ReactNode; testID?: string }) {
  const ref = (el: LayerElement | null) => {
    if (el) el.__style = flat(style)
  }
  return React.createElement('div', { ref, 'data-testid': testID }, children)
}

export const timedAnimated = {
  Value: TimedValue,
  View: TimedView,
  timing: (value: TimedValue, cfg: { toValue: number; duration: number }) => ({
    start: (end?: End) => value.run(cfg.toValue, cfg.duration, end),
    stop: () => value.stopAnimation(),
  }),
}

/** The names of the photo and video layers in `container`, the topmost first, whatever their opacity. */
export function layerOrder(container: HTMLElement): string[] {
  return layersOf(container).flatMap((l) => (l.name === null ? [] : [l.name]))
}

function layersOf(container: HTMLElement) {
  return (Array.from(container.children) as LayerElement[])
    .map((el, order) => ({
      order,
      z: (el.__style?.zIndex as number | undefined) ?? 0,
      opacity: (el.__style?.opacity as TimedValue | undefined)?.value ?? 1,
      name: el.querySelector('[data-picture]')?.getAttribute('data-picture') ?? null,
    }))
    .sort((a, b) => b.z - a.z || b.order - a.order)
}

/**
 * The share of the picture each layer in `container` has now, 0 to 1, by the name of what it shows (`data-picture`).
 * Layers are drawn by zIndex, the highest on top, and each one covers what is below it by its opacity.
 */
export function pictureShares(container: HTMLElement): Record<string, number> {
  const shares: Record<string, number> = {}
  let left = 1
  for (const l of layersOf(container)) {
    if (l.name !== null && left * l.opacity > 0) shares[l.name] = (shares[l.name] ?? 0) + left * l.opacity
    left *= 1 - l.opacity
  }
  return shares
}
