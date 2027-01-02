/**
 * A tiny stand-in for react-native that renders to DOM elements, so component
 * wiring (what unmounts, what a tap reaches) can be tested under vitest with
 * jsdom and react-dom, without a native renderer. Tests only: use it from a
 * vi.mock('react-native', ...) factory, in a file that starts with
 * `// @vitest-environment jsdom`.
 *
 * It is deliberately small. It does not lay anything out; it keeps the element
 * tree (parents and children), the handlers a component sets and the flattened
 * style (as data-style JSON), which is all these tests look at. Animated.timing finishes at once.
 */
import React from 'react'

type Props = Record<string, unknown> & { children?: React.ReactNode }

const handlerName = (k: string) => /^on[A-Z]/.test(k)

/** A style prop (an object, or nested arrays of objects and falsy values) as one object, like StyleSheet.flatten. */
function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {}
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle))
  return typeof style === 'object' ? (style as Record<string, unknown>) : {}
}

/** What the mock ScrollView puts on its element: the calls a component made, so a test can read where it scrolled. */
type ScrollCalls = { scrollCalls?: unknown[]; scrollTo?: (arg: unknown) => void; scrollToEnd?: (arg?: unknown) => void }

/** A host component for `tag`: keeps test ids, labels, roles, accessibility state, refs and tap/touch handlers; drops the rest. */
function host(tag: string, role?: string, scrolls = false) {
  const Comp = ({ children, ...props }: Props) => {
    const dom: Record<string, unknown> = {}
    if (props.testID !== undefined) dom['data-testid'] = props.testID
    if (props.accessibilityLabel !== undefined) dom['aria-label'] = props.accessibilityLabel
    if (props.accessibilityHint !== undefined) dom['data-hint'] = props.accessibilityHint
    if (props.accessibilityRole !== undefined) dom.role = props.accessibilityRole
    else if (role) dom.role = role
    const selected = (props.accessibilityState as { selected?: boolean } | undefined)?.selected
    if (selected !== undefined) dom['aria-selected'] = String(selected)
    const checked = (props.accessibilityState as { checked?: boolean } | undefined)?.checked
    if (checked !== undefined) dom['aria-checked'] = String(checked)
    // React 19 passes ref as a prop: the DOM element stands in for the native view (focus targets in tests).
    if (props.ref !== undefined) dom.ref = props.ref
    // onLayout: keep the handler on the element, so a test can report a size with `layout(el, w, h)` (nothing is laid out here).
    if (props.accessibilityViewIsModal) dom['data-view-modal'] = 'true'
    if (props.accessible !== undefined) dom['data-accessible'] = String(props.accessible)
    if (props.pointerEvents !== undefined) dom['data-pointer-events'] = String(props.pointerEvents)
    if (props.importantForAccessibility !== undefined) dom['data-important'] = String(props.importantForAccessibility)
    const value = props.accessibilityValue as { text?: string } | undefined
    if (value?.text !== undefined) dom['data-value'] = value.text
    if (Array.isArray(props.accessibilityActions)) dom['data-actions'] = JSON.stringify(props.accessibilityActions)
    if (typeof props.keyboardVerticalOffset === 'number') dom['data-keyboard-offset'] = String(props.keyboardVerticalOffset)
    if (typeof props.onScroll === 'function' || typeof props.onContentSizeChange === 'function' || typeof props.onLayout === 'function' || typeof props.onAccessibilityAction === 'function' || typeof props.onAccessibilityTap === 'function' || typeof props.onAccessibilityEscape === 'function' || typeof props.onTextLayout === 'function' || typeof props.onStartShouldSetResponderCapture === 'function' || typeof props.onScrollBeginDrag === 'function') {
      const own = dom.ref
      dom.ref = (el: (HTMLElement & { __onScroll?: unknown; __onContentSizeChange?: unknown; __onLayout?: unknown; __onAccessibilityAction?: unknown; __onAccessibilityTap?: unknown; __onAccessibilityEscape?: unknown; __onTextLayout?: unknown }) | null) => {
        if (el) {
          el.__onLayout = props.onLayout
          el.__onScroll = props.onScroll
          ;(el as HTMLElement & { __onScrollBeginDrag?: unknown }).__onScrollBeginDrag = props.onScrollBeginDrag
          el.__onContentSizeChange = props.onContentSizeChange
          el.__onAccessibilityAction = props.onAccessibilityAction
          el.__onAccessibilityTap = props.onAccessibilityTap
          el.__onAccessibilityEscape = props.onAccessibilityEscape
          el.__onTextLayout = props.onTextLayout
          ;(el as HTMLElement & { __capturesTouch?: unknown }).__capturesTouch = props.onStartShouldSetResponderCapture
        }
        if (typeof own === 'function') return own(el)
        if (own && typeof own === 'object') (own as { current: unknown }).current = el
      }
    }
    if (scrolls) {
      // The imperative methods of a native ScrollView (scrollTo, scrollToEnd): recorded on the element, never laid out.
      const own = dom.ref
      dom.ref = (el: (HTMLElement & ScrollCalls) | null) => {
        if (el) {
          el.scrollCalls ??= []
          el.scrollTo ??= (arg: unknown) => void el.scrollCalls!.push(arg)
          el.scrollToEnd ??= (arg: unknown) => void el.scrollCalls!.push({ end: true, ...(arg as object) })
        }
        if (typeof own === 'function') return own(el)
        if (own && typeof own === 'object') (own as { current: unknown }).current = el
      }
    }
    if (props.numberOfLines !== undefined) dom['data-lines'] = String(props.numberOfLines)
    // Text that shrinks to fit: the smallest share of its size it may take.
    if (props.adjustsFontSizeToFit === true) dom['data-fit'] = String(props.minimumFontScale ?? '')
    if (props.disabled === true) dom['aria-disabled'] = 'true'
    else if (typeof props.accessibilityState === 'object' && props.accessibilityState && (props.accessibilityState as { disabled?: boolean }).disabled)
      dom['aria-disabled'] = 'true'
    if (typeof props.onPress === 'function' && props.disabled !== true) dom.onClick = props.onPress
    if (typeof props.onTouchEnd === 'function') dom.onTouchEnd = props.onTouchEnd
    // The flattened style as JSON, so a test can read sizes, opacities and shadows (Animated values are not styled here).
    if (props.style !== undefined) dom['data-style'] = JSON.stringify(flattenStyle(props.style))
    if (props.visible !== undefined) dom['data-visible'] = String(props.visible)
    for (const k of Object.keys(props)) if (handlerName(k) && k.startsWith('onTouch') && k !== 'onTouchEnd') dom[k] = props[k]
    return React.createElement(tag, dom, children)
  }
  return Comp
}

/** Report a size to a view's onLayout handler (the handler it was given, through the mock's `host`). Call inside act. */
export function layout(el: HTMLElement, width: number, height: number) {
  const handler = (el as HTMLElement & { __onLayout?: (e: { nativeEvent: { layout: { width: number; height: number } } }) => void }).__onLayout
  handler?.({ nativeEvent: { layout: { width, height } } })
}

/** Report a frame, position and size, to a view's onLayout handler. Call inside act. */
export function frameLayout(el: HTMLElement, frame: { x: number; y: number; width: number; height: number }) {
  const handler = (el as HTMLElement & { __onLayout?: (e: { nativeEvent: { layout: typeof frame } }) => void }).__onLayout
  handler?.({ nativeEvent: { layout: frame } })
}

/** Whether a view takes a touch that begins now away from what is in it (onStartShouldSetResponderCapture). */
export function capturesTouch(el: HTMLElement): boolean {
  return (el as HTMLElement & { __capturesTouch?: () => boolean }).__capturesTouch?.() ?? false
}

/** Report the lines a Text was laid out in to its onTextLayout handler. Call inside act. */
export function textLayout(el: HTMLElement, lines: number) {
  const handler = (el as HTMLElement & { __onTextLayout?: (e: { nativeEvent: { lines: unknown[] } }) => void }).__onTextLayout
  handler?.({ nativeEvent: { lines: Array.from({ length: lines }, () => ({})) } })
}

/** Perform an accessibility action (VoiceOver's 'increment' and 'decrement') on a view that handles them. Call inside act. */
export function accessibilityAction(el: HTMLElement, actionName: string) {
  const handler = (el as HTMLElement & { __onAccessibilityAction?: (e: { nativeEvent: { actionName: string } }) => void }).__onAccessibilityAction
  handler?.({ nativeEvent: { actionName } })
}

/** VoiceOver's double tap on a view that handles it (onAccessibilityTap). Call inside act. */
export function accessibilityTap(el: HTMLElement) {
  ;(el as HTMLElement & { __onAccessibilityTap?: () => void }).__onAccessibilityTap?.()
}

/** VoiceOver's two-finger Z on a view that handles it (onAccessibilityEscape). Call inside act. */
export function accessibilityEscape(el: HTMLElement) {
  ;(el as HTMLElement & { __onAccessibilityEscape?: () => void }).__onAccessibilityEscape?.()
}

/** A swipe down on a sheet, or the back gesture: iOS asks, the component decides (onRequestClose). Call inside act. */
export function requestClose(el: HTMLElement) {
  ;(el as HTMLElement & { __onRequestClose?: () => void }).__onRequestClose?.()
}

class AnimatedValue {
  constructor(public value = 0) {}
  setValue(v: number) {
    this.value = v
  }
  stopAnimation() {}
  /** An interpolation is kept as plain data (its two ends), so a test can read what a transform moves between. */
  interpolate(config: { inputRange: number[]; outputRange: number[] }) {
    return { interpolation: { inputRange: config.inputRange, outputRange: config.outputRange } }
  }
}

class AnimatedValueXY {
  x = 0
  y = 0
  constructor(init?: { x: number; y: number }) {
    if (init) {
      this.x = init.x
      this.y = init.y
    }
  }
  setValue(v: { x: number; y: number }) {
    this.x = v.x
    this.y = v.y
  }
  getTranslateTransform() {
    return [{ translateX: this.x }, { translateY: this.y }]
  }
}

/** A text field: `value`, typing (onChangeText), blur (onEndEditing) and Enter (onSubmitEditing). */
const TextInput = (props: Props) =>
  React.createElement('input', {
    'aria-label': props.accessibilityLabel,
    'data-hint': props.accessibilityHint,
    placeholder: props.placeholder,
    value: (props.value as string | undefined) ?? '',
    disabled: props.editable === false,
    maxLength: props.maxLength,
    onChange: (e: { target: { value: string } }) => (props.onChangeText as ((t: string) => void) | undefined)?.(e.target.value),
    onBlur: () => (props.onEndEditing as (() => void) | undefined)?.(),
    onKeyDown: (e: { key: string }) => {
      if (e.key === 'Enter') (props.onSubmitEditing as (() => void) | undefined)?.()
    },
  })

/** The native switch: drawn, never a role of its own (the row around it is the control). */
const Switch = (props: Props) =>
  React.createElement('span', {
    'data-native-switch': String(props.value),
    // Its label, and a click that flips it the way the native switch reports a change.
    'data-switch-label': props.accessibilityLabel as string | undefined,
    onClick: props.disabled === true ? undefined : () => (props.onValueChange as ((v: boolean) => void) | undefined)?.(!props.value),
  })

const Modal = ({ children, visible = true }: Props) => (visible === false ? null : React.createElement('div', { 'data-modal': 'true' }, children))

export const reactNativeMock = {
  View: host('div'),
  Text: host('span'),
  ScrollView: host('div', undefined, true),
  Pressable: host('div', 'button'),
  TouchableOpacity: host('div', 'button'),
  Modal,
  TextInput,
  Switch,
  StyleSheet: {
    create: <T,>(s: T) => s,
    absoluteFill: {},
    flatten: flattenStyle,
  },
  Easing: { linear: (t: number) => t },
  Animated: {
    Value: AnimatedValue,
    ValueXY: AnimatedValueXY,
    View: host('div'),
    timing: (value: AnimatedValue, cfg: { toValue: number }) => ({
      start: (done?: (r: { finished: boolean }) => void) => {
        value.setValue(cfg.toValue)
        done?.({ finished: true })
      },
      stop: () => {},
    }),
  },
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: () => {} }),
  },
  /** An upright iPad with iOS's normal text size, unless a test overrides it. */
  useWindowDimensions: () => ({ width: 768, height: 1024, scale: 2, fontScale: 1 }),
  AccessibilityInfo: {
    announceForAccessibility: () => {},
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  Alert: { alert: () => {} },
  Keyboard: { dismiss: () => {} },
  /** iOS unless a test overrides it (VoiceOver announcements are made on iOS only, where live regions are silent). */
  Platform: {
    OS: 'ios',
    select: <T,>(choices: { ios?: T; default?: T }) => choices.ios ?? choices.default,
  },
}
