/**
 * react-native for the integration harness: components/testing/rn-dom-mock.tsx
 * (DOM elements that keep labels, roles, state, styles and tap handlers),
 * extended with what a whole app needs and the unit-level mock leaves out:
 *
 *   - imperative methods: ScrollView/FlatList scrollTo*, TextInput focus/blur,
 *     View measure* (recorded in the world, answering zero sizes);
 *   - FlatList and SectionList that render every row (no virtualization);
 *   - Pressable with function children and styles;
 *   - Modal that calls onShow, and onDismiss after it hides (the iOS order);
 *   - the APIs as a device answers them, read from the world at call time:
 *     Platform (iPad by default), Dimensions/useWindowDimensions, AppState,
 *     AccessibilityInfo (Reduce Motion), Alert and ActionSheetIOS (recorded,
 *     answered by the journey), Linking, Share, Keyboard, Appearance.
 *
 * Still not modelled: layout (onLayout fires only when a test reports a size),
 * the responder system and gestures, and the native animation driver (every
 * Animated animation finishes at once). See integration/README.md.
 */
import React, { useCallback, useEffect, useImperativeHandle, useRef, useSyncExternalStore } from 'react'
import { reactNativeMock } from '../../components/testing/rn-dom-mock'
import { addListener, world, type AlertButton } from './world'

type Props = Record<string, unknown> & { children?: React.ReactNode; ref?: React.Ref<unknown> }
type Comp = (props: Props) => React.ReactNode

const base = reactNativeMock as unknown as Record<string, Comp> & typeof reactNativeMock

/** Give the DOM element a native view's imperative surface, then hand it to the caller's ref. */
function useNativeRef(own: React.Ref<unknown> | undefined) {
  return useCallback(
    (el: (HTMLElement & Record<string, unknown>) | null) => {
      if (el) {
        el.measure ??= (cb: (...a: number[]) => void) => cb(0, 0, 0, 0, 0, 0)
        el.measureInWindow ??= (cb: (...a: number[]) => void) => cb(0, 0, 0, 0)
        el.measureLayout ??= (_rel: unknown, ok: (...a: number[]) => void) => ok(0, 0, 0, 0)
        el.setNativeProps ??= () => {}
      }
      if (typeof own === 'function') return own(el)
      if (own && typeof own === 'object') (own as { current: unknown }).current = el
    },
    [own]
  )
}

const withNativeRef = (Base: Comp): Comp =>
  function NativeView(props: Props) {
    const ref = useNativeRef(props.ref)
    return <Base {...props} ref={ref} />
  }

const View = withNativeRef(base.View)
const TouchableOpacity = withNativeRef(base.TouchableOpacity)

const recordScroll = (method: string) => (...args: unknown[]) => void world().scrolls.push({ method, args })
const scrollMethods = () => ({
  scrollTo: recordScroll('scrollTo'),
  scrollToEnd: recordScroll('scrollToEnd'),
  scrollToIndex: recordScroll('scrollToIndex'),
  scrollToOffset: recordScroll('scrollToOffset'),
  scrollToItem: recordScroll('scrollToItem'),
  scrollToLocation: recordScroll('scrollToLocation'),
  flashScrollIndicators: () => {},
  recordInteraction: () => {},
  getScrollResponder: () => null,
  getNativeScrollRef: () => null,
  measure: (cb: (...a: number[]) => void) => cb(0, 0, 0, 0, 0, 0),
  measureInWindow: (cb: (...a: number[]) => void) => cb(0, 0, 0, 0),
})

function ScrollView({ ref, children, ...rest }: Props) {
  useImperativeHandle(ref, scrollMethods, [])
  return <View {...rest}>{children}</View>
}

/** A list prop that may be a component, an element or nothing. */
function renderSlot(slot: unknown): React.ReactNode {
  if (!slot) return null
  if (React.isValidElement(slot)) return slot
  if (typeof slot === 'function') return React.createElement(slot as React.ComponentType)
  return null
}

function rowKey(item: unknown, index: number, keyExtractor?: (item: unknown, index: number) => string): string {
  if (keyExtractor) return keyExtractor(item, index)
  const k = (item as { key?: unknown; id?: unknown } | null)?.key ?? (item as { id?: unknown } | null)?.id
  return k !== undefined ? String(k) : String(index)
}

const separators = { highlight: () => {}, unhighlight: () => {}, updateProps: () => {} }

function FlatList({ ref, data, renderItem, keyExtractor, ListEmptyComponent, ListHeaderComponent, ListFooterComponent, ItemSeparatorComponent, testID, accessibilityLabel, accessibilityRole }: Props) {
  useImperativeHandle(ref, scrollMethods, [])
  const items = (data as unknown[] | null | undefined) ?? []
  const render = renderItem as (info: { item: unknown; index: number; separators: typeof separators }) => React.ReactNode
  const extract = keyExtractor as ((item: unknown, index: number) => string) | undefined
  return (
    <View testID={testID} accessibilityLabel={accessibilityLabel} accessibilityRole={accessibilityRole}>
      {renderSlot(ListHeaderComponent)}
      {items.length === 0
        ? renderSlot(ListEmptyComponent)
        : items.map((item, index) => (
            <React.Fragment key={rowKey(item, index, extract)}>
              {index > 0 ? renderSlot(ItemSeparatorComponent) : null}
              {render({ item, index, separators })}
            </React.Fragment>
          ))}
      {renderSlot(ListFooterComponent)}
    </View>
  )
}

type Section = { data: unknown[]; key?: string; title?: unknown; [k: string]: unknown }

function SectionList({ ref, sections, renderItem, renderSectionHeader, renderSectionFooter, keyExtractor, ListEmptyComponent, ListHeaderComponent, ListFooterComponent, testID }: Props) {
  useImperativeHandle(ref, scrollMethods, [])
  const list = (sections as Section[] | undefined) ?? []
  const render = renderItem as (info: { item: unknown; index: number; section: Section; separators: typeof separators }) => React.ReactNode
  const header = renderSectionHeader as ((info: { section: Section }) => React.ReactNode) | undefined
  const footer = renderSectionFooter as ((info: { section: Section }) => React.ReactNode) | undefined
  const extract = keyExtractor as ((item: unknown, index: number) => string) | undefined
  const empty = list.every((s) => s.data.length === 0)
  return (
    <View testID={testID}>
      {renderSlot(ListHeaderComponent)}
      {empty
        ? renderSlot(ListEmptyComponent)
        : list.map((section, si) => (
            <React.Fragment key={section.key ?? String(si)}>
              {header?.({ section })}
              {section.data.map((item, index) => (
                <React.Fragment key={rowKey(item, index, extract)}>{render({ item, index, section, separators })}</React.Fragment>
              ))}
              {footer?.({ section })}
            </React.Fragment>
          ))}
      {renderSlot(ListFooterComponent)}
    </View>
  )
}

const pressState = { pressed: false, hovered: false, focused: false }

function Pressable({ children, style, ...rest }: Props) {
  const content = typeof children === 'function' ? (children as (s: typeof pressState) => React.ReactNode)(pressState) : children
  const flat = typeof style === 'function' ? (style as (s: typeof pressState) => unknown)(pressState) : style
  return (
    <TouchableOpacity {...rest} style={flat}>
      {content}
    </TouchableOpacity>
  )
}

/** A text field. Typing goes through `app.type()`; Enter submits, blur ends editing. */
function TextInput({ ref, ...props }: Props) {
  const el = useRef<HTMLInputElement | null>(null)
  useImperativeHandle(
    ref,
    () => ({
      focus: () => el.current?.focus(),
      blur: () => el.current?.blur(),
      isFocused: () => el.current !== null && el.current === el.current.ownerDocument.activeElement,
      clear: () => (props.onChangeText as ((t: string) => void) | undefined)?.(''),
      setNativeProps: () => {},
      measure: (cb: (...a: number[]) => void) => cb(0, 0, 0, 0, 0, 0),
      measureInWindow: (cb: (...a: number[]) => void) => cb(0, 0, 0, 0),
    }),
    [props.onChangeText]
  )
  const controlled = props.value !== undefined
  const changeText = props.onChangeText as ((t: string) => void) | undefined
  const change = props.onChange as ((e: { nativeEvent: { text: string } }) => void) | undefined
  return React.createElement(props.multiline ? 'textarea' : 'input', {
    ref: el,
    'aria-label': props.accessibilityLabel,
    'data-hint': props.accessibilityHint,
    'data-testid': props.testID,
    placeholder: props.placeholder,
    type: props.secureTextEntry ? 'password' : undefined,
    ...(controlled ? { value: (props.value as string | null) ?? '' } : { defaultValue: props.defaultValue as string | undefined }),
    disabled: props.editable === false,
    maxLength: props.maxLength,
    onChange: (e: { target: { value: string } }) => {
      changeText?.(e.target.value)
      change?.({ nativeEvent: { text: e.target.value } })
    },
    onFocus: () => (props.onFocus as (() => void) | undefined)?.(),
    onBlur: () => {
      ;(props.onEndEditing as (() => void) | undefined)?.()
      ;(props.onBlur as (() => void) | undefined)?.()
    },
    onKeyDown: (e: { key: string; target: { value: string } }) => {
      if (e.key === 'Enter' && !props.multiline)
        (props.onSubmitEditing as ((e: { nativeEvent: { text: string } }) => void) | undefined)?.({ nativeEvent: { text: e.target.value } })
    },
  })
}

/** iOS order: onShow once it is up; onDismiss on the next tick after it hides. */
function Modal({ visible = true, children, onShow, onDismiss, onRequestClose, testID }: Props) {
  const shown = useRef(false)
  const handlers = useRef({ onShow, onDismiss })
  handlers.current = { onShow, onDismiss }
  useEffect(() => {
    if (visible && !shown.current) {
      shown.current = true
      ;(handlers.current.onShow as (() => void) | undefined)?.()
      return
    }
    if (!visible && shown.current) {
      shown.current = false
      const t = setTimeout(() => (handlers.current.onDismiss as (() => void) | undefined)?.(), 0)
      return () => clearTimeout(t)
    }
  }, [visible])
  if (visible === false) return null
  // For requestClose() of the DOM stand-in: the system asking to close, as on a swipe down.
  const ref = (el: (HTMLElement & { __onRequestClose?: unknown }) | null) => {
    if (el) el.__onRequestClose = onRequestClose
  }
  return React.createElement('div', { ref, 'data-modal': 'true', role: 'dialog', 'aria-modal': 'true', 'data-testid': testID }, children)
}

const ActivityIndicator = ({ accessibilityLabel, testID }: Props) =>
  React.createElement('span', { role: 'progressbar', 'aria-label': accessibilityLabel ?? 'Loading', 'aria-busy': 'true', 'data-testid': testID })

function Image({ accessibilityLabel, testID, source }: Props) {
  const uri = (source as { uri?: string } | undefined)?.uri
  return React.createElement('span', { role: 'img', 'aria-label': accessibilityLabel, 'data-testid': testID, 'data-src': uri })
}
Image.getSize = (_uri: string, ok: (w: number, h: number) => void) => ok(1, 1)
Image.prefetch = async () => true
Image.resolveAssetSource = (s: unknown) => s

// ---- Animated: every animation finishes at once (no native driver) -------------------------------

type Listener = (s: { value: number }) => void

class AnimatedValue {
  private listeners = new Map<string, Listener>()
  private nextId = 0
  constructor(public value = 0) {}
  setValue(v: number) {
    this.value = v
    for (const fn of this.listeners.values()) fn({ value: v })
  }
  setOffset() {}
  flattenOffset() {}
  extractOffset() {}
  stopAnimation(cb?: (v: number) => void) {
    cb?.(this.value)
  }
  resetAnimation(cb?: (v: number) => void) {
    cb?.(this.value)
  }
  addListener(fn: Listener) {
    const id = String(this.nextId++)
    this.listeners.set(id, fn)
    return id
  }
  removeListener(id: string) {
    this.listeners.delete(id)
  }
  removeAllListeners() {
    this.listeners.clear()
  }
  interpolate(config: { inputRange: number[]; outputRange: (number | string)[] }) {
    return { interpolation: { inputRange: config.inputRange, outputRange: config.outputRange }, interpolate: () => this.interpolate(config) }
  }
  __getValue() {
    return this.value
  }
}

class AnimatedValueXY {
  x: AnimatedValue
  y: AnimatedValue
  constructor(init?: { x: number; y: number }) {
    this.x = new AnimatedValue(init?.x ?? 0)
    this.y = new AnimatedValue(init?.y ?? 0)
  }
  setValue(v: { x: number; y: number }) {
    this.x.setValue(v.x)
    this.y.setValue(v.y)
  }
  stopAnimation(cb?: (v: { x: number; y: number }) => void) {
    cb?.({ x: this.x.value, y: this.y.value })
  }
  getTranslateTransform() {
    return [{ translateX: this.x.value }, { translateY: this.y.value }]
  }
  getLayout() {
    return { left: this.x.value, top: this.y.value }
  }
}

type Anim = { start: (done?: (r: { finished: boolean }) => void) => void; stop: () => void; reset: () => void }

const toValue = (value: AnimatedValue | AnimatedValueXY, to: unknown) => {
  if (value instanceof AnimatedValueXY) value.setValue(to as { x: number; y: number })
  else if (typeof to === 'number') value.setValue(to)
}
const single = (value: AnimatedValue | AnimatedValueXY, cfg: { toValue?: unknown }): Anim => ({
  start: (done) => {
    toValue(value, cfg.toValue)
    done?.({ finished: true })
  },
  stop: () => {},
  reset: () => {},
})
const group = (anims: Anim[]): Anim => ({
  start: (done) => {
    for (const a of anims) a.start()
    done?.({ finished: true })
  },
  stop: () => anims.forEach((a) => a.stop()),
  reset: () => {},
})

const Animated = {
  Value: AnimatedValue,
  ValueXY: AnimatedValueXY,
  View,
  Text: base.Text,
  Image,
  ScrollView,
  FlatList,
  timing: single,
  spring: single,
  decay: (value: AnimatedValue) => single(value, {}),
  sequence: group,
  parallel: group,
  stagger: (_ms: number, anims: Anim[]) => group(anims),
  delay: (): Anim => ({ start: (done) => done?.({ finished: true }), stop: () => {}, reset: () => {} }),
  /** A loop never finishes on its own; starting it runs nothing (no frames here). */
  loop: (): Anim => ({ start: () => {}, stop: () => {}, reset: () => {} }),
  event: () => () => {},
  createAnimatedComponent: <T,>(c: T) => c,
  add: (a: AnimatedValue, b: AnimatedValue) => new AnimatedValue((a?.value ?? 0) + (b?.value ?? 0)),
  multiply: (a: AnimatedValue, b: AnimatedValue) => new AnimatedValue((a?.value ?? 0) * (b?.value ?? 0)),
  diffClamp: (a: AnimatedValue) => a,
  modulo: (a: AnimatedValue) => a,
}

const ease = (t: number) => t
const Easing = {
  linear: ease,
  ease,
  quad: (t: number) => t * t,
  cubic: (t: number) => t * t * t,
  poly: () => ease,
  sin: ease,
  circle: ease,
  exp: ease,
  elastic: () => ease,
  back: () => ease,
  bounce: ease,
  bezier: () => ease,
  in: (f: (t: number) => number) => f,
  out: (f: (t: number) => number) => f,
  inOut: (f: (t: number) => number) => f,
}

// ---- device APIs -----------------------------------------------------------------------------------

const Platform = {
  get OS(): 'ios' | 'android' {
    return 'ios'
  },
  get isPad() {
    return world().device.kind === 'ipad'
  },
  isTV: false,
  isTesting: true,
  Version: '17.5',
  get constants() {
    return { osVersion: '17.5', interfaceIdiom: world().device.kind === 'ipad' ? 'pad' : 'phone', isTesting: true }
  },
  select: <T,>(choices: { ios?: T; native?: T; default?: T }) => ('ios' in choices ? choices.ios : (choices.native ?? choices.default)),
}

type WindowDims = { width: number; height: number; scale: number; fontScale: number }
const dimsCache = new WeakMap<object, WindowDims>()
function windowDims(): WindowDims {
  const d = world().device
  let dims = dimsCache.get(d)
  if (!dims) {
    dims = { width: d.width, height: d.height, scale: 2, fontScale: 1 }
    dimsCache.set(d, dims)
  }
  return dims
}
const subscribeWindow = (fn: () => void) => addListener(world().windowListeners, fn)

const Dimensions = {
  get: (_which: 'window' | 'screen') => windowDims(),
  addEventListener: (_type: string, fn: () => void) => ({ remove: subscribeWindow(fn) }),
}

const useWindowDimensions = () => useSyncExternalStore(subscribeWindow, windowDims)
const useColorScheme = () => world().device.colorScheme

const remover = { remove: () => {} }

const AppState = {
  get currentState() {
    return world().appState.current
  },
  isAvailable: true,
  addEventListener: (type: string, fn: (s: string) => void) => {
    if (type !== 'change') return remover
    return { remove: addListener(world().appState.listeners, fn) }
  },
}

const AccessibilityInfo = {
  announceForAccessibility: (text: string) => {
    world().announcements.push(text)
    // VoiceOver reports the end of what it said (iOS).
    for (const listener of [...world().announcementListeners]) listener({ announcement: text, success: true })
  },
  announceForAccessibilityWithOptions: (text: string) => void world().announcements.push(text),
  setAccessibilityFocus: () => {},
  sendAccessibilityEvent: () => {},
  isReduceMotionEnabled: async () => world().reduceMotion,
  isScreenReaderEnabled: async () => world().screenReader,
  isBoldTextEnabled: async () => false,
  isGrayscaleEnabled: async () => false,
  isInvertColorsEnabled: async () => false,
  isReduceTransparencyEnabled: async () => false,
  prefersCrossFadeTransitions: async () => false,
  addEventListener: (type: string, fn: (e: { announcement: string; success: boolean }) => void) => {
    if (type !== 'announcementFinished') return remover
    world().announcementListeners.add(fn)
    return { remove: () => void world().announcementListeners.delete(fn) }
  },
}

/** Without buttons, or without a text on the last one, iOS draws its own "OK". */
const alertButtons = (buttons: AlertButton[] = []): AlertButton[] =>
  buttons.length === 0 ? [{ text: 'OK' }] : buttons.map((b, i) => (b.text || i < buttons.length - 1 ? b : { ...b, text: 'OK' }))

const Alert = {
  alert: (title: string, message?: string, buttons?: AlertButton[]) => void world().alerts.push({ title, message, buttons: alertButtons(buttons), open: true }),
  prompt: (title: string, message?: string, buttons?: AlertButton[]) => void world().alerts.push({ title, message, buttons: alertButtons(buttons), open: true }),
}

const ActionSheetIOS = {
  showActionSheetWithOptions: (options: { options: string[] }, callback: (i: number) => void) => void world().actionSheets.push({ options, callback, open: true }),
  showShareActionSheetWithOptions: (content: unknown) => void world().shares.push(content),
  dismissActionSheet: () => {},
}

const Keyboard = {
  addListener: () => remover,
  dismiss: () => {},
  isVisible: () => false,
  metrics: () => undefined,
  scheduleLayoutAnimation: () => {},
}

const Linking = {
  openURL: async (url: string) => void world().openedUrls.push(url),
  openSettings: async () => void world().openedUrls.push('app-settings:'),
  canOpenURL: async () => true,
  getInitialURL: async () => null,
  addEventListener: (_type: string, fn: (e: { url: string }) => void) => {
    world().linkListeners.add(fn)
    return { remove: () => void world().linkListeners.delete(fn) }
  },
}

const Share = {
  sharedAction: 'sharedAction',
  dismissedAction: 'dismissedAction',
  share: async (content: unknown) => {
    world().shares.push(content)
    return { action: 'sharedAction' }
  },
}

const InteractionManager = {
  runAfterInteractions: (task?: (() => void) | { gen?: () => Promise<void> }) => {
    const t = setTimeout(() => (typeof task === 'function' ? task() : undefined), 0)
    return { cancel: () => clearTimeout(t), then: (fn: () => void) => Promise.resolve().then(fn), done: () => {} }
  },
  createInteractionHandle: () => 0,
  clearInteractionHandle: () => {},
}

const Appearance = {
  getColorScheme: () => world().device.colorScheme,
  setColorScheme: () => {},
  addChangeListener: () => remover,
}

export const reactNative = {
  ...reactNativeMock,
  View,
  Text: base.Text,
  ScrollView,
  FlatList,
  SectionList,
  Pressable,
  TouchableOpacity,
  TouchableHighlight: TouchableOpacity,
  TouchableWithoutFeedback: TouchableOpacity,
  Modal,
  TextInput,
  Switch: base.Switch,
  ActivityIndicator,
  Image,
  ImageBackground: View,
  KeyboardAvoidingView: View,
  SafeAreaView: View,
  RefreshControl: () => null,
  StatusBar: () => null,
  StyleSheet: {
    create: <T,>(s: T) => s,
    flatten: reactNativeMock.StyleSheet.flatten,
    compose: (a: unknown, b: unknown) => [a, b],
    hairlineWidth: 0.5,
    absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  },
  Animated,
  Easing,
  Platform,
  Dimensions,
  useWindowDimensions,
  useColorScheme,
  Appearance,
  AppState,
  AccessibilityInfo,
  Alert,
  ActionSheetIOS,
  Keyboard,
  Linking,
  Share,
  InteractionManager,
  PanResponder: { create: () => ({ panHandlers: {} }) },
  BackHandler: { addEventListener: () => remover, exitApp: () => {} },
  LayoutAnimation: { configureNext: () => {}, create: () => ({}), Presets: { easeInEaseOut: {}, linear: {}, spring: {} }, Types: {}, Properties: {} },
  UIManager: { setLayoutAnimationEnabledExperimental: () => {} },
  PixelRatio: { get: () => 2, getFontScale: () => 1, roundToNearestPixel: (n: number) => n, getPixelSizeForLayoutSize: (n: number) => n * 2 },
  I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  Vibration: { vibrate: () => {}, cancel: () => {} },
  findNodeHandle: (ref: unknown) => (ref ? 1 : null),
  processColor: (c: unknown) => c,
}
