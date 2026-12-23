/**
 * A tiny stand-in for react-native that renders to DOM elements, so component
 * wiring (what unmounts, what a tap reaches) can be tested under vitest with
 * jsdom and react-dom, without a native renderer. Tests only: use it from a
 * vi.mock('react-native', ...) factory, in a file that starts with
 * `// @vitest-environment jsdom`.
 *
 * It is deliberately small. It does not lay anything out; it keeps the element
 * tree (parents and children) and the handlers a component sets, which is all
 * these tests look at. Animated.timing finishes at once.
 */
import React from 'react'

type Props = Record<string, unknown> & { children?: React.ReactNode }

const handlerName = (k: string) => /^on[A-Z]/.test(k)

/** A host component for `tag`: keeps test ids, labels, roles, accessibility state, refs and tap/touch handlers; drops the rest. */
function host(tag: string, role?: string) {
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
    if (props.disabled === true) dom['aria-disabled'] = 'true'
    else if (typeof props.accessibilityState === 'object' && props.accessibilityState && (props.accessibilityState as { disabled?: boolean }).disabled)
      dom['aria-disabled'] = 'true'
    if (typeof props.onPress === 'function' && props.disabled !== true) dom.onClick = props.onPress
    if (typeof props.onTouchEnd === 'function') dom.onTouchEnd = props.onTouchEnd
    if (props.visible !== undefined) dom['data-visible'] = String(props.visible)
    for (const k of Object.keys(props)) if (handlerName(k) && k.startsWith('onTouch') && k !== 'onTouchEnd') dom[k] = props[k]
    return React.createElement(tag, dom, children)
  }
  return Comp
}

class AnimatedValue {
  constructor(public value = 0) {}
  setValue(v: number) {
    this.value = v
  }
  stopAnimation() {}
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
const Switch = (props: Props) => React.createElement('span', { 'data-native-switch': String(props.value) })

const Modal = ({ children, visible = true }: Props) => (visible === false ? null : React.createElement('div', { 'data-modal': 'true' }, children))

export const reactNativeMock = {
  View: host('div'),
  Text: host('span'),
  ScrollView: host('div'),
  Pressable: host('div', 'button'),
  TouchableOpacity: host('div', 'button'),
  Modal,
  TextInput,
  Switch,
  StyleSheet: {
    create: <T,>(s: T) => s,
    absoluteFill: {},
    flatten: (s: unknown) => s,
  },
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
  AccessibilityInfo: {
    announceForAccessibility: () => {},
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  Alert: { alert: () => {} },
  /** iOS unless a test overrides it (VoiceOver announcements are made on iOS only, where live regions are silent). */
  Platform: {
    OS: 'ios',
    select: <T,>(choices: { ios?: T; default?: T }) => choices.ios ?? choices.default,
  },
}
