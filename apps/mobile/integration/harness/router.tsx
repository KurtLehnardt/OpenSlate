/**
 * expo-router in memory, built from the real app/ folder.
 *
 * The route table is `import.meta.glob('../../app/**\/*.tsx')`, so it always
 * matches the files expo-router would see: every `_layout.tsx` is a
 * navigator, every other file a screen, `(group)` folders stay out of URLs
 * and `[param]` segments match any value. The real layouts render, and their
 * <Stack>/<Tabs> elements are this module's navigators:
 *
 *   - Stack keeps every pushed screen mounted (like native-stack) and shows
 *     the top one; the others are `hidden`. It draws a header (back button,
 *     title, headerLeft/headerRight) unless headerShown is false, and records
 *     `presentation` so a test can see that a modal was presented.
 *   - Tabs keeps each visited tab mounted, shows the active one, and draws
 *     the tab bar: the layout's own `tabBar` (RailTabBar on a wide iPad) with
 *     the props bottom-tabs gives it, or a plain bar of tab buttons (none for
 *     a tab with `href: null`).
 *
 * Hooks: useRouter (push, replace, navigate, back, canGoBack, dismiss,
 * dismissAll, dismissTo, setParams, home), useLocalSearchParams,
 * useGlobalSearchParams, useSegments, usePathname, useFocusEffect,
 * useIsFocused, useNavigation (setOptions, addListener incl. beforeRemove and tabPress,
 * dispatch, navigate, goBack), Redirect and Link.
 *
 * Semantics follow expo-router 6 (React Navigation 7): `navigate` pushes unless
 * the route is already the focused one (then it updates its params), and
 * `dismissTo` pops back to an earlier screen, merging params, or replaces when
 * the route is not in the stack.
 *
 * router.setParams throws until the root navigator has mounted, as before a navigation container is ready.
 *
 * Differences from expo-router, none of which app/ depends on today:
 *   - `unstable_settings.initialRouteName` is not read. It only decides which
 *     tab sits first in a tab navigator's history, and this router has no
 *     back behaviour between tabs (back pops the deepest stack only).
 *   - No transitions, no gestures (swipe back), no deep-link URL parsing
 *     beyond path and query, and no nested stacks inside groups (app/ has
 *     none).
 */
import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { Text, TouchableOpacity, View } from 'react-native'
import { world } from './world'

// ---- the route table -------------------------------------------------------------------------------

type ScreenComponent = React.ComponentType<Record<string, never>>
export interface RouteModule {
  default: ScreenComponent
  unstable_settings?: { initialRouteName?: string }
}

interface RouteFile {
  /** 'app/(tabs)/calendar/index.tsx' */
  file: string
  /** ['(tabs)', 'calendar', 'index'] */
  parts: string[]
  load: () => Promise<RouteModule>
}

interface LeafChild {
  kind: 'leaf'
  name: string
  route: RouteFile
}
interface LayoutChild {
  kind: 'layout'
  name: string
  layout: LayoutNode
}
type ChildNode = LeafChild | LayoutChild

interface LayoutNode {
  dir: string[]
  route: RouteFile
  children: ChildNode[]
  parent: LayoutNode | null
}

export interface RouteTable {
  root: LayoutNode
  leaves: { route: RouteFile; chain: ChildNode[] }[]
  modules: Map<string, RouteModule>
  files: RouteFile[]
}

const isGroup = (s: string) => /^\(.+\)$/.test(s)
const isDynamic = (s: string) => /^\[.+\]$/.test(s)

export function buildRouteTable(glob: Record<string, () => Promise<unknown>>): RouteTable {
  const files: RouteFile[] = Object.entries(glob).map(([key, load]) => {
    const rel = key.slice(key.indexOf('/app/') + 1)
    return { file: rel, parts: rel.replace(/^app\//, '').replace(/\.tsx$/, '').split('/'), load: load as () => Promise<RouteModule> }
  })
  const layouts = new Map<string, LayoutNode>()
  for (const f of files) {
    if (f.parts[f.parts.length - 1] !== '_layout') continue
    const dir = f.parts.slice(0, -1)
    layouts.set(dir.join('/'), { dir, route: f, children: [], parent: null })
  }
  const root = layouts.get('')
  if (!root) throw new Error('integration router: app/_layout.tsx not found')
  const ownerOf = (dir: string[]): LayoutNode => {
    for (let n = dir.length; n >= 0; n--) {
      const l = layouts.get(dir.slice(0, n).join('/'))
      if (l) return l
    }
    return root
  }
  for (const l of layouts.values()) {
    if (l === root) continue
    const owner = ownerOf(l.dir.slice(0, -1))
    l.parent = owner
    owner.children.push({ kind: 'layout', name: l.dir.slice(owner.dir.length).join('/'), layout: l })
  }
  const leaves: RouteTable['leaves'] = []
  for (const f of files) {
    if (f.parts[f.parts.length - 1] === '_layout') continue
    const owner = ownerOf(f.parts.slice(0, -1))
    const leaf: LeafChild = { kind: 'leaf', name: f.parts.slice(owner.dir.length).join('/'), route: f }
    owner.children.push(leaf)
    const chain: ChildNode[] = [leaf]
    for (let l: LayoutNode | null = owner; l && l.parent; l = l.parent) {
      const child = l.parent.children.find((c) => c.kind === 'layout' && c.layout === l)
      if (child) chain.unshift(child)
    }
    leaves.push({ route: f, chain })
  }
  return { root, leaves, modules: new Map(), files }
}

/** Every file under app/, as expo-router sees them (lazy: loadRouteModules imports them). */
export const appRouteFiles = (): Record<string, () => Promise<unknown>> =>
  // A local cast (Vite's type is not in the app's tsconfig, and must not be: Metro has no glob).
  (import.meta as unknown as { glob: (pattern: string) => Record<string, () => Promise<unknown>> }).glob('../../app/**/*.tsx')

export async function loadRouteModules(table: RouteTable): Promise<void> {
  await Promise.all(
    table.files.map(async (f) => {
      table.modules.set(f.file, await f.load())
    })
  )
}

// ---- hrefs -----------------------------------------------------------------------------------------

export type Params = Record<string, string | string[]>
export type Href = string | { pathname: string; params?: Record<string, unknown> }

interface Target {
  chain: ChildNode[]
  params: Params
}

const asParam = (v: unknown): string | string[] => (Array.isArray(v) ? v.map(String) : String(v))

function parseHref(href: Href): { parts: string[]; params: Params } {
  const raw = typeof href === 'string' ? href : href.pathname
  const [path, query] = raw.split('?')
  const params: Params = {}
  if (query) for (const [k, v] of new URLSearchParams(query)) params[k] = v
  if (typeof href !== 'string' && href.params) for (const [k, v] of Object.entries(href.params)) if (v !== undefined) params[k] = asParam(v)
  return { parts: path.split('/').filter(Boolean), params }
}

const urlParts = (parts: string[]) => {
  const p = parts.filter((s) => !isGroup(s))
  return p[p.length - 1] === 'index' ? p.slice(0, -1) : p
}

export function resolveHref(table: RouteTable, href: Href): Target {
  const { parts, params } = parseHref(href)
  const groups = parts.filter(isGroup)
  const want = urlParts(parts)
  let best: { score: number; target: Target } | null = null
  for (const leaf of table.leaves) {
    if (!groups.every((g) => leaf.route.parts.includes(g))) continue
    const have = urlParts(leaf.route.parts)
    if (have.length !== want.length) continue
    const got: Params = { ...params }
    let score = 0
    let ok = true
    for (let i = 0; i < have.length; i++) {
      if (isDynamic(have[i])) {
        const name = have[i].slice(1, -1)
        if (want[i] !== have[i]) got[name] = decodeURIComponent(want[i])
        else if (got[name] === undefined) ok = false
      } else if (have[i] === want[i]) score += 2
      else ok = false
    }
    if (ok && (!best || score > best.score)) best = { score, target: { chain: leaf.chain, params: got } }
  }
  if (!best) throw new Error(`integration router: no route in app/ matches ${JSON.stringify(href)}`)
  return best.target
}

// ---- navigation state ------------------------------------------------------------------------------

export interface Entry {
  key: string
  node: ChildNode
  params: Params
  /** The navigator state of a layout entry. */
  child?: NavState
}

export interface NavState {
  entries: Entry[]
  /** The focused entry (a stack's top, a tab navigator's active tab). */
  index: number
  /** Set when the layout's navigator first renders. */
  kind?: 'stack' | 'tabs'
}

type Mode = 'push' | 'replace' | 'navigate'

let keySeq = 0
const newKey = (name: string) => `${name}-${++keySeq}`

function build(chain: ChildNode[], params: Params): Entry {
  const [head, ...rest] = chain
  if (head.kind === 'leaf') return { key: newKey(head.name), node: head, params }
  return { key: newKey(head.name), node: head, params: {}, child: { entries: [build(rest, params)], index: 0 } }
}

/** `params` over `current`; an undefined value takes the parameter away (expo-router's hooks hide it). */
function merged(current: Params, params: Record<string, unknown>): Params {
  const next: Params = { ...current }
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) delete next[k]
    else next[k] = asParam(v)
  }
  return next
}

const sameParams = (a: Params, b: Params) => JSON.stringify(a) === JSON.stringify(b)

/** Apply a navigation to `state` for `chain`, immutably (the same state when nothing changes). */
function apply(state: NavState, chain: ChildNode[], params: Params, mode: Mode): NavState {
  const [head, ...rest] = chain
  const focused = state.entries[state.index]
  const descend = (i: number): NavState => {
    const e = state.entries[i]
    const next: Entry = rest.length === 0 ? { ...e, params: { ...e.params, ...params } } : { ...e, child: apply(e.child!, rest, params, mode) }
    const entries = state.entries.slice()
    entries[i] = next
    return { ...state, entries, index: i }
  }
  if (state.kind === 'tabs') {
    const i = state.entries.findIndex((e) => e.node.name === head.name)
    if (i >= 0) return descend(i)
    return { ...state, entries: [...state.entries, build(chain, params)], index: state.entries.length }
  }
  // A stack.
  if (focused && focused.node.name === head.name && head.kind === 'layout') return descend(state.index)
  // expo-router 6: navigate to the focused route updates it in place; anywhere else it pushes.
  if (mode === 'navigate' && focused && focused.node.name === head.name) return descend(state.index)
  if (mode === 'replace' && focused && focused.node.name === head.name && head.kind === 'leaf' && sameParams(focused.params, params)) return state
  const entry = build(chain, params)
  if (mode === 'replace' && state.entries.length > 0) {
    const entries = [...state.entries.slice(0, -1), entry]
    return { ...state, entries, index: entries.length - 1 }
  }
  return { ...state, entries: [...state.entries, entry], index: state.entries.length }
}

/** The chain of focused entries, root first. */
function focusedChain(state: NavState): Entry[] {
  const out: Entry[] = []
  let s: NavState | undefined = state
  while (s) {
    const e: Entry | undefined = s.entries[s.index]
    if (!e) break
    out.push(e)
    s = e.child
  }
  return out
}

/** Pop the deepest stack in the focused chain that has more than one screen. */
function popDeepest(state: NavState): { state: NavState; removed: Entry } | null {
  const e = state.entries[state.index]
  if (e?.child) {
    const inner = popDeepest(e.child)
    if (inner) {
      const entries = state.entries.slice()
      entries[state.index] = { ...e, child: inner.state }
      return { state: { ...state, entries }, removed: inner.removed }
    }
  }
  if (state.kind !== 'tabs' && state.entries.length > 1) {
    const entries = state.entries.slice(0, -1)
    return { state: { ...state, entries, index: entries.length - 1 }, removed: state.entries[state.entries.length - 1] }
  }
  return null
}

export interface RouteInfo {
  /** The focused screen's file, e.g. 'app/(tabs)/calendar/index.tsx'. */
  file: string
  /** expo-router segments, e.g. ['(tabs)', 'calendar']. */
  segments: string[]
  /** The URL path with params filled in, e.g. '/list/abc'. */
  pathname: string
  params: Params
  /** Every screen in the root stack, bottom first ('(tabs)', 'list/[id]', ...). */
  stack: string[]
}

type Action = { type: 'GO_BACK' } | { type: 'NAVIGATE'; href: Href; mode: Mode } | { type: 'POP'; count: number } | { type: 'POP_TO_TOP' } | { type: string; [k: string]: unknown }

type BeforeRemove = (e: { data: { action: Action }; preventDefault: () => void }) => void

export class RouterStore {
  state: NavState = { entries: [], index: 0, kind: 'stack' }
  private listeners = new Set<() => void>()
  private optionListeners = new Set<() => void>()
  /** Options set from inside screens (Stack.Screen, navigation.setOptions), by entry key. */
  readonly screenOptions = new Map<string, Record<string, unknown>>()
  readonly beforeRemove = new Map<string, Set<BeforeRemove>>()
  readonly tabPress = new Map<string, Set<() => void>>()
  /** Set once the root navigator has mounted, as with a navigation container: router.setParams throws before. */
  ready = false
  /** Navigations made, for a test to read (e.g. that a modal was presented). */
  readonly log: string[] = []

  constructor(readonly table: RouteTable) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  getSnapshot = () => this.state
  subscribeOptions = (fn: () => void) => {
    this.optionListeners.add(fn)
    return () => void this.optionListeners.delete(fn)
  }

  private set(next: NavState) {
    if (next === this.state) return
    this.state = next
    for (const fn of [...this.listeners]) fn()
  }

  setOptions(key: string, options: Record<string, unknown>) {
    this.screenOptions.set(key, { ...this.screenOptions.get(key), ...options })
    for (const fn of [...this.optionListeners]) fn()
  }

  /** False when a beforeRemove listener prevented it. */
  private allowRemove(removed: Entry[], action: Action): boolean {
    let prevented = false
    for (const e of removed) {
      for (const fn of this.beforeRemove.get(e.key) ?? []) fn({ data: { action }, preventDefault: () => (prevented = true) })
    }
    return !prevented
  }

  dispatch(action: Action, force = false) {
    if (action.type === 'NAVIGATE') return this.navigate((action as { href: Href }).href, (action as { mode: Mode }).mode, force)
    if (action.type === 'GO_BACK') return this.back(force)
    if (action.type === 'POP') return this.back(force, Number((action as { count?: number }).count ?? 1))
    if (action.type === 'POP_TO_TOP') return this.dismissAll(force)
  }

  navigate(href: Href, mode: Mode, force = false) {
    const target = resolveHref(this.table, href)
    this.log.push(`${mode} ${typeof href === 'string' ? href : href.pathname}`)
    const next = this.state.entries.length === 0 ? { ...this.state, entries: [build(target.chain, target.params)], index: 0 } : apply(this.state, target.chain, target.params, mode)
    if (!force) {
      const keep = new Set<string>()
      const walk = (s: NavState) => s.entries.forEach((e) => (keep.add(e.key), e.child && walk(e.child)))
      walk(next)
      const removed: Entry[] = []
      const gone = (s: NavState) => s.entries.forEach((e) => (keep.has(e.key) ? null : removed.push(e), e.child && gone(e.child)))
      gone(this.state)
      if (removed.length > 0 && !this.allowRemove(removed, { type: 'NAVIGATE', href, mode })) return
    }
    this.set(next)
  }

  /**
   * A deep link that reaches the running app. React Navigation pops back to a navigator that is already in the
   * stack (getActionFromState sets `pop`), so the tabs never mount twice.
   */
  openLink(href: Href) {
    const name = resolveHref(this.table, href).chain[0].name
    const i = this.state.entries.findIndex((e) => e.node.name === name)
    if (i >= 0 && i < this.state.entries.length - 1) this.back(true, this.state.entries.length - 1 - i)
    this.navigate(href, 'navigate')
  }

  /** Pop `count` screens off the deepest stacks of the focused chain. */
  back(force = false, count = 1) {
    let state = this.state
    const removed: Entry[] = []
    for (let n = 0; n < count; n++) {
      const popped = popDeepest(state)
      if (!popped) break
      state = popped.state
      removed.push(popped.removed)
    }
    if (removed.length === 0) return
    if (!force && !this.allowRemove(removed, count > 1 ? { type: 'POP', count } : { type: 'GO_BACK' })) return
    this.log.push(count > 1 ? `back ${removed.length}` : 'back')
    this.set(state)
  }

  canGoBack(): boolean {
    return popDeepest(this.state) !== null
  }

  dismissAll(force = false) {
    if (this.state.entries.length <= 1) return
    const removed = this.state.entries.slice(1)
    if (!force && !this.allowRemove(removed, { type: 'POP_TO_TOP' })) return
    this.log.push('dismissAll')
    this.set({ ...this.state, entries: this.state.entries.slice(0, 1), index: 0 })
  }

  /** A screen's own navigation.setParams: its entry, whether or not it is focused. */
  setEntryParams(key: string, params: Record<string, unknown>) {
    const apply = (s: NavState): NavState => ({
      ...s,
      entries: s.entries.map((e) =>
        e.key === key ? { ...e, params: merged(e.params, params) } : e.child ? { ...e, child: apply(e.child) } : e
      ),
    })
    this.set(apply(this.state))
  }

  setParams(params: Record<string, unknown>) {
    if (!this.ready) throw new Error('Attempted to navigate before mounting the Root Layout component.')
    const apply = (s: NavState): NavState => {
      const e = s.entries[s.index]
      const entries = s.entries.slice()
      entries[s.index] = e.child ? { ...e, child: apply(e.child) } : { ...e, params: merged(e.params, params) }
      return { ...s, entries }
    }
    this.set(apply(this.state))
  }

  /** The focused screen. */
  route(): RouteInfo {
    const chain = focusedChain(this.state)
    const leaf = chain[chain.length - 1]
    if (!leaf || leaf.node.kind !== 'leaf') return { file: '', segments: [], pathname: '/', params: {}, stack: [] }
    const parts = leaf.node.route.parts
    const segments = parts[parts.length - 1] === 'index' ? parts.slice(0, -1) : parts
    const pathname =
      '/' +
      urlParts(parts)
        .map((s) => (isDynamic(s) ? String(leaf.params[s.slice(1, -1)] ?? s) : s))
        .join('/')
    return { file: leaf.node.route.file, segments, pathname, params: leaf.params, stack: this.state.entries.map((e) => e.node.name) }
  }

  readonly router = {
    push: (href: Href) => this.navigate(href, 'push'),
    navigate: (href: Href) => this.navigate(href, 'navigate'),
    replace: (href: Href) => this.navigate(href, 'replace'),
    back: () => this.back(),
    canGoBack: () => this.canGoBack(),
    canDismiss: () => this.state.entries.length > 1,
    dismiss: (count = 1) => this.back(false, count),
    dismissAll: () => this.dismissAll(),
    dismissTo: (href: Href) => {
      const target = resolveHref(this.table, href)
      const name = target.chain[0].name
      // From one tab to another expo-router sends POP_TO to the tab navigator, which does not know it: nothing happens.
      const front = this.state.entries[this.state.index]
      if (front?.child?.kind === 'tabs' && front.node.name === name) return
      const i = this.state.entries.findIndex((e) => e.node.name === name)
      if (i < 0) return this.navigate(href, 'replace')
      const removed = this.state.entries.slice(i + 1)
      if (removed.length > 0 && !this.allowRemove(removed, { type: 'POP', count: removed.length })) return
      const entries = this.state.entries.slice(0, i + 1)
      // Like React Navigation's POP_TO: the screen it returns to gets the href's params.
      if (target.chain.length === 1) entries[i] = { ...entries[i], params: { ...entries[i].params, ...target.params } }
      this.log.push(`dismissTo ${typeof href === 'string' ? href : href.pathname}`)
      this.set({ ...this.state, entries, index: i })
      if (target.chain.length > 1) this.navigate(href, 'navigate', true)
    },
    home: () => this.dismissAll(),
    setParams: (params: Record<string, unknown>) => this.setParams(params),
    prefetch: () => {},
  }
}

// ---- rendering -------------------------------------------------------------------------------------

const StoreContext = createContext<RouterStore | null>(null)

interface NavContextValue {
  layout: LayoutNode
  state: NavState
  focused: boolean
  /** Keys of the entries above this navigator (for setParams/scoping). */
  path: string[]
}
const NavContext = createContext<NavContextValue | null>(null)

interface RouteContextValue {
  entry: Entry
  focused: boolean
  /** The navigator this screen belongs to. */
  nav: NavContextValue
}
const RouteContext = createContext<RouteContextValue | null>(null)

let current: RouterStore | null = null
/** The store of the mounted app (the `router` import and hooks outside the tree use it). */
export function currentRouter(): RouterStore {
  if (!current) throw new Error('integration router: no app is mounted')
  return current
}

function useStore(): RouterStore {
  const s = useContext(StoreContext)
  if (!s) throw new Error('integration router: a router hook was used outside the app root')
  return s
}

export function RouterRoot({ store, Layout }: { store: RouterStore; Layout: React.ComponentType }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
  current = store
  const nav = useMemo<NavContextValue>(() => ({ layout: store.table.root, state, focused: true, path: [] }), [store, state])
  return (
    <StoreContext.Provider value={store}>
      <NavContext.Provider value={nav}>
        <Layout />
      </NavContext.Provider>
    </StoreContext.Provider>
  )
}

type OptionsArg = Record<string, unknown> | ((p: { route: { name: string; key: string; params: Params }; navigation: unknown }) => Record<string, unknown>) | undefined

function resolveOptions(opts: OptionsArg, entry: Entry): Record<string, unknown> {
  if (!opts) return {}
  if (typeof opts === 'function') return opts({ route: { name: entry.node.name, key: entry.key, params: entry.params }, navigation: {} }) ?? {}
  return opts
}

interface ScreenConfig {
  name: string
  options?: OptionsArg
}

function screenConfigs(children: ReactNode): ScreenConfig[] {
  const out: ScreenConfig[] = []
  React.Children.forEach(children, (c) => {
    if (!React.isValidElement(c)) return
    const p = c.props as { name?: string; options?: OptionsArg; children?: ReactNode }
    if (p.name) out.push({ name: p.name, options: p.options })
    else if (p.children) out.push(...screenConfigs(p.children))
  })
  return out
}

function Screen({ entry, nav, focused }: { entry: Entry; nav: NavContextValue; focused: boolean }) {
  const store = useStore()
  const route = useMemo<RouteContextValue>(() => ({ entry, focused, nav }), [entry, focused, nav])
  const child = useMemo<NavContextValue | null>(
    () => (entry.child && entry.node.kind === 'layout' ? { layout: entry.node.layout, state: entry.child, focused, path: [...nav.path, entry.key] } : null),
    [entry, focused, nav.path]
  )
  const file = entry.node.kind === 'leaf' ? entry.node.route.file : entry.node.layout.route.file
  const mod = store.table.modules.get(file)
  if (!mod) throw new Error(`integration router: ${file} was not loaded`)
  const Component = mod.default
  return (
    <RouteContext.Provider value={route}>
      {child ? (
        <NavContext.Provider value={child}>
          <Component />
        </NavContext.Provider>
      ) : (
        <Component />
      )}
    </RouteContext.Provider>
  )
}

function Header({ entry, base, canGoBack }: { entry: Entry; base: Record<string, unknown>; canGoBack: boolean }) {
  const store = useStore()
  useSyncExternalStore(store.subscribeOptions, () => store.screenOptions.get(entry.key))
  const o = { ...base, ...store.screenOptions.get(entry.key) }
  if (o.headerShown === false) return null
  const title = (o.title as string | undefined) ?? entry.node.name
  const headerTitle = o.headerTitle as ((p: { children: string }) => ReactNode) | string | undefined
  const headerLeft = o.headerLeft as ((p: { canGoBack: boolean }) => ReactNode) | undefined
  const headerRight = o.headerRight as ((p: { canGoBack: boolean }) => ReactNode) | undefined
  return (
    // A test reads whether the swipe back is off (gestureEnabled: false) from the header's value.
    <View testID="stack-header" accessibilityRole="header" accessibilityValue={o.gestureEnabled === false ? { text: 'no swipe back' } : undefined}>
      {headerLeft ? headerLeft({ canGoBack }) : null}
      {/* As on iOS: headerLeft takes the place of the back button, unless headerBackVisible asks for both. */}
      {canGoBack && (headerLeft ? o.headerBackVisible === true : o.headerBackVisible !== false) ? (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back" onPress={() => store.back()}>
          <Text>Back</Text>
        </TouchableOpacity>
      ) : null}
      {typeof headerTitle === 'function' ? headerTitle({ children: title }) : <Text>{headerTitle ?? title}</Text>}
      {headerRight ? headerRight({ canGoBack }) : null}
    </View>
  )
}

function StackNavigator({ screenOptions, children }: { screenOptions?: OptionsArg; children?: ReactNode }) {
  const nav = useContext(NavContext)
  if (!nav) throw new Error('integration router: <Stack> outside a layout')
  nav.state.kind ??= 'stack'
  const store = useStore()
  // A parent's effect runs after its children's: the screens that mount with the root navigator run theirs first.
  const root = nav.path.length === 0
  useEffect(() => {
    if (root) store.ready = true
  }, [store, root])
  const configs = screenConfigs(children)
  const top = nav.state.entries.length - 1
  return (
    <>
      {nav.state.entries.map((entry, i) => {
        const config = configs.find((c) => c.name === entry.node.name)
        const options = { ...resolveOptions(screenOptions, entry), ...resolveOptions(config?.options, entry) }
        return (
          <div
            key={entry.key}
            data-route={entry.node.name}
            data-presentation={(options.presentation as string | undefined) ?? 'card'}
            hidden={i !== top}
          >
            <Header entry={entry} base={options} canGoBack={i > 0} />
            <Screen entry={entry} nav={nav} focused={nav.focused && i === top} />
          </div>
        )
      })}
    </>
  )
}

/** `href: null` as expo-router 6 hands it on (layouts/TabsClient): the tab stays registered and its bar item is not drawn. */
function withoutHref({ href, ...options }: Record<string, unknown>): Record<string, unknown> {
  return href === null ? { ...options, tabBarItemStyle: { display: 'none' }, tabBarButton: () => null } : options
}

function DefaultTabBar({ state, descriptors, navigation }: TabBarProps) {
  return (
    <View accessibilityRole="tablist" testID="tab-bar">
      {state.routes.map((route, i) => {
        const o = descriptors[route.key].options
        if ((o.tabBarItemStyle as { display?: string } | undefined)?.display === 'none') return null
        const label = (typeof o.tabBarLabel === 'string' ? o.tabBarLabel : (o.title as string | undefined)) ?? route.name
        return (
          <TouchableOpacity
            key={route.key}
            accessibilityRole="button"
            accessibilityLabel={(o.tabBarAccessibilityLabel as string | undefined) ?? label}
            accessibilityState={{ selected: i === state.index }}
            onPress={() => {
              navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true })
              navigation.navigate(route.name, route.params)
            }}
          >
            <Text>{label}</Text>
          </TouchableOpacity>
        )
      })}
    </View>
  )
}

interface TabRoute {
  key: string
  name: string
  params?: Params
}
interface TabBarProps {
  state: { key: string; index: number; routeNames: string[]; routes: TabRoute[]; type: 'tab' }
  descriptors: Record<string, { options: Record<string, unknown>; route: TabRoute; navigation: unknown; render: () => ReactNode }>
  navigation: { navigate: (name: string, params?: Params) => void; emit: (e: { type: string; target?: string; canPreventDefault?: boolean }) => { defaultPrevented: boolean } }
  insets: { top: number; bottom: number; left: number; right: number }
}

function TabsNavigator({ screenOptions, tabBar, children }: { screenOptions?: OptionsArg; tabBar?: (p: TabBarProps) => ReactNode; children?: ReactNode }) {
  const nav = useContext(NavContext)
  const store = useStore()
  if (!nav) throw new Error('integration router: <Tabs> outside a layout')
  nav.state.kind = 'tabs'
  const configs = screenConfigs(children)
  const leafNames = nav.layout.children.map((c) => c.name)
  const names = [...configs.map((c) => c.name).filter((n) => leafNames.includes(n)), ...leafNames.filter((n) => !configs.some((c) => c.name === n))]
  const active = nav.state.entries[nav.state.index]
  const layoutKey = nav.path[nav.path.length - 1] ?? 'tabs'
  const routes: TabRoute[] = names.map((name) => ({ key: `${layoutKey}:${name}`, name, params: nav.state.entries.find((e) => e.node.name === name)?.params }))
  const optionsFor = (name: string, key: string) => {
    const fake = { key, node: { kind: 'leaf', name } as ChildNode, params: {} } as Entry
    return { ...resolveOptions(screenOptions, fake), ...withoutHref(resolveOptions(configs.find((c) => c.name === name)?.options, fake)) }
  }
  const descriptors: TabBarProps['descriptors'] = {}
  for (const r of routes) descriptors[r.key] = { options: optionsFor(r.name, r.key), route: r, navigation: {}, render: () => null }
  const prefix = nav.layout.dir.join('/')
  const props: TabBarProps = {
    state: { key: layoutKey, index: Math.max(0, names.indexOf(active?.node.name ?? '')), routeNames: names, routes, type: 'tab' },
    descriptors,
    navigation: {
      navigate: (name) => store.navigate(`/${prefix}/${name}`, 'navigate'),
      emit: ({ type, target }) => {
        const name = routes.find((r) => r.key === target)?.name
        const entry = nav.state.entries.find((e) => e.node.name === name)
        if (type === 'tabPress' && entry) for (const fn of store.tabPress.get(entry.key) ?? []) fn()
        return { defaultPrevented: false }
      },
    },
    insets: world().device.insets,
  }
  const position = (optionsFor(active?.node.name ?? names[0], layoutKey).tabBarPosition as string | undefined) ?? 'bottom'
  const bar = tabBar ? tabBar(props) : <DefaultTabBar {...props} />
  return (
    <div data-navigator="tabs" data-tab-bar-position={position}>
      {position === 'left' ? bar : null}
      {nav.state.entries.map((entry, i) => (
        <div key={entry.key} data-route={entry.node.name} hidden={i !== nav.state.index}>
          <Screen entry={entry} nav={nav} focused={nav.focused && i === nav.state.index} />
        </div>
      ))}
      {position === 'left' ? null : bar}
    </div>
  )
}

/** In a navigator's children: configuration. Rendered inside a screen: that screen's options. */
function StackScreen({ options }: { name?: string; options?: Record<string, unknown> }) {
  const route = useContext(RouteContext)
  const store = useContext(StoreContext)
  useLayoutEffect(() => {
    if (route && store && options && typeof options === 'object') store.setOptions(route.entry.key, options)
  })
  return null
}

export const Stack = Object.assign(StackNavigator, { Screen: StackScreen, Protected: ({ children }: { children?: ReactNode }) => <>{children}</> })
export const Tabs = Object.assign(TabsNavigator, { Screen: StackScreen })

// ---- hooks -----------------------------------------------------------------------------------------

export function useRouter() {
  return useStore().router
}

export function useLocalSearchParams<T = Params>(): T {
  const route = useContext(RouteContext)
  return (route?.entry.params ?? {}) as T
}

export function useGlobalSearchParams<T = Params>(): T {
  const store = useStore()
  useSyncExternalStore(store.subscribe, store.getSnapshot)
  return store.route().params as T
}

function useRouteInfo(): RouteInfo {
  const store = useStore()
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
  return useMemo(() => store.route(), [store, state])
}

export function useSegments(): string[] {
  const info = useRouteInfo()
  const joined = info.segments.join('/')
  return useMemo(() => (joined ? joined.split('/') : []), [joined])
}

export function usePathname(): string {
  return useRouteInfo().pathname
}

export function useIsFocused(): boolean {
  return useContext(RouteContext)?.focused ?? true
}

export function useFocusEffect(effect: () => void | (() => void)) {
  const focused = useIsFocused()
  useEffect(() => {
    if (!focused) return
    return effect()
  }, [focused, effect])
}

export function useNavigation() {
  const store = useStore()
  const route = useContext(RouteContext)
  return useMemo(
    () => ({
      setOptions: (options: Record<string, unknown>) => route && store.setOptions(route.entry.key, options),
      setParams: (params: Record<string, unknown>) => route && store.setEntryParams(route.entry.key, params),
      addListener: (type: string, fn: BeforeRemove) => {
        if (type === 'tabPress' && route) {
          const set = store.tabPress.get(route.entry.key) ?? new Set()
          const press = fn as unknown as () => void
          set.add(press)
          store.tabPress.set(route.entry.key, set)
          return () => void set.delete(press)
        }
        if (type !== 'beforeRemove' || !route) return () => {}
        const set = store.beforeRemove.get(route.entry.key) ?? new Set()
        set.add(fn)
        store.beforeRemove.set(route.entry.key, set)
        return () => void set.delete(fn)
      },
      removeListener: () => {},
      dispatch: (action: Action) => store.dispatch(action, true),
      navigate: (name: string, params?: Params) => store.navigate({ pathname: `/${name}`, params }, 'navigate'),
      goBack: () => store.back(),
      canGoBack: () => store.canGoBack(),
      isFocused: () => route?.focused ?? true,
      getState: () => store.state,
      getParent: () => undefined,
      emit: () => ({ defaultPrevented: false }),
    }),
    [store, route]
  )
}

export function Redirect({ href }: { href: Href }) {
  const store = useStore()
  const done = useRef(false)
  // As in expo-router, a redirect on a screen that is covered waits until the screen is in front.
  const focused = useIsFocused()
  useEffect(() => {
    if (!focused || done.current) return
    done.current = true
    store.navigate(href, 'replace')
  }, [store, href, focused])
  return null
}

export function Link({ href, children, replace, ...rest }: { href: Href; children?: ReactNode; replace?: boolean; [k: string]: unknown }) {
  const store = useStore()
  return (
    <TouchableOpacity accessibilityRole="link" {...rest} onPress={() => store.navigate(href, replace ? 'replace' : 'push')}>
      {typeof children === 'string' ? <Text>{children}</Text> : children}
    </TouchableOpacity>
  )
}

/** The `router` export: forwards to the mounted app. */
export const router = new Proxy({} as RouterStore['router'], {
  get: (_t, key) => currentRouter().router[key as keyof RouterStore['router']],
})

/** Unused by app/ today; present so an import does not crash. */
export const useRootNavigationState = () => ({ key: 'root' })

/** React Navigation's state of `state`: expo-router names a screen by its path below the layout that holds it. */
function reactNavigationState(state: NavState): object {
  return {
    type: state.kind === 'tabs' ? 'tab' : 'stack',
    index: state.index,
    routes: state.entries.map((e) => ({ name: e.node.name, key: e.key, params: e.params, ...(e.child ? { state: reactNavigationState(e.child) } : {}) })),
  }
}

export function useNavigationContainerRef() {
  const store = useStore()
  return useMemo(
    () => ({
      isReady: () => store.ready,
      getRootState: () => ({ type: 'stack', index: 0, routes: [{ name: '__root', key: '__root', state: reactNavigationState(store.state) }] }),
    }),
    [store]
  )
}

export const expoRouter = {
  /** The harness's handle on this module instance (a relaunch loads a fresh one). */
  __harness: { RouterRoot, RouterStore, buildRouteTable, loadRouteModules, appRouteFiles },
  Stack,
  Tabs,
  Redirect,
  Link,
  router,
  useRouter,
  useLocalSearchParams,
  useGlobalSearchParams,
  useSegments,
  usePathname,
  useFocusEffect,
  useIsFocused,
  useNavigation,
  useRootNavigationState,
  useNavigationContainerRef,
}
