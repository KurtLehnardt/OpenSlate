// @vitest-environment jsdom
/**
 * The add field stays above the keyboard on the pushed list screen (issue #591), whatever the order in which iOS
 * reports the screen, its header and the keyboard. The order of the fault: "Add" on Today pushes the list with the
 * keyboard already asked for, so the keyboard is reported while the screen still has its first layout, as high as the
 * window; only then does the native header take its place, and the screen starts lower and is less high.
 */
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { frameLayout } from '../testing/rn-dom-mock'
import { mount } from '../testing/mount'

type Box = { x: number; y: number; width: number; height: number }
type Coordinates = { screenX: number; screenY: number; width: number; height: number }
type Listener = (e?: unknown) => void
const state = vi.hoisted(() => ({
  keyboard: new Map<string, Set<(e?: unknown) => void>>(),
  navigation: new Map<string, Set<(e?: unknown) => void>>(),
  metrics: undefined as unknown,
  animated: 0,
}))
const on = vi.hoisted(() => (all: Map<string, Set<(e?: unknown) => void>>, event: string, fn: (e?: unknown) => void) => {
  if (!all.has(event)) all.set(event, new Set())
  all.get(event)!.add(fn)
  return () => void all.get(event)!.delete(fn)
})

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    FlatList: () => null,
    RefreshControl: () => null,
    KeyboardAvoidingView: reactNativeMock.View,
    Keyboard: {
      addListener: (event: string, fn: Listener) => ({ remove: on(state.keyboard, event, fn) }),
      metrics: () => state.metrics,
      scheduleLayoutAnimation: () => void state.animated++,
      dismiss: () => undefined,
    },
    useWindowDimensions: () => ({ width: 1024, height: 768 }),
  }
})
vi.mock('react-native-gesture-handler', async () => ({ Swipeable: (await import('../testing/rn-dom-mock')).reactNativeMock.View }))
vi.mock('expo-router', () => {
  const navigation = { addListener: (event: string, fn: Listener) => on(state.navigation, event, fn) }
  return { Stack: { Screen: () => null }, useRouter: () => ({ push: () => undefined }), useNavigation: () => navigation }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialCommunityIcons: () => null }))
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaView: (await import('../testing/rn-dom-mock')).reactNativeMock.View, useSafeAreaInsets: () => ({ top: 20, bottom: 0, left: 0, right: 0 }) }))
vi.mock('../../lib/pin', () => ({ hasPinOrUnknown: async () => false }))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }), MIN_TAP_TARGET: 44 }))
vi.mock('../../hooks/useKrogerLabs', () => ({ useKrogerLabs: () => false }))
vi.mock('../../hooks/queries/useListsQuery', () => {
  const data = { id: 'l1', name: 'Groceries', list_type: 'shopping', color: null, sections: [], items: [] }
  return { useListDetailQuery: () => ({ data, isLoading: false, refetch: () => undefined }) }
})
vi.mock('../../hooks/mutations/useListMutations', () => {
  const idle = () => ({ isPending: false, mutate: () => undefined, mutateAsync: async () => undefined })
  return Object.fromEntries(
    ['useAddItem', 'useChangeSections', 'useClearChecked', 'useDeleteItem', 'useDeleteList', 'useOrganizeList', 'useOrganizePreview', 'useToggleItem', 'useUpdateList'].map((k) => [k, idle])
  )
})

vi.mock('./ListFormModal', () => ({ ListFormModal: () => null }))

const { ListDetail } = await import('./ListDetail')

/** A 6th generation iPad on its side: 1024 x 768, and a status bar and header of 70 together. */
const FIRST: Box = { x: 0, y: 0, width: 1024, height: 768 }
const SETTLED: Box = { x: 0, y: 70, width: 1024, height: 698 }
const KEYBOARD: Coordinates = { screenX: 0, screenY: 368, width: 1024, height: 400 }
const SHORTCUT_BAR: Coordinates = { screenX: 0, screenY: 713, width: 1024, height: 55 }

/** Where the screen is in the window, as `measureInWindow` answers. */
let place = FIRST
const proto = HTMLElement.prototype as unknown as { measureInWindow?: (cb: (...a: number[]) => void) => void }
beforeEach(() => {
  place = FIRST
  state.keyboard.clear()
  state.navigation.clear()
  Object.assign(state, { metrics: undefined, animated: 0 })
  proto.measureInWindow = (cb) => cb(place.x, place.y, place.width, place.height)
})
afterEach(() => void delete proto.measureInWindow)

function open(props: object = {}) {
  const { host } = mount(createElement(ListDetail, { id: 'l1', focusAdd: true, ...props } as never))
  const screen = host.firstElementChild as HTMLElement
  /** The screen gets this place, and its views are told, as after one native layout. */
  const laidOut = (next: Box) =>
    act(async () => {
      place = next
      const frame = { x: 0, y: 0, width: next.width, height: next.height }
      frameLayout(screen, frame)
      frameLayout(screen.firstElementChild as HTMLElement, frame)
    })
  /** Window y of the bottom edge of the add bar: the bottom of the screen, less what is kept free there. */
  const addBarBottom = () => {
    const bar = host.querySelector('[placeholder="Add item..."]')!.parentElement!
    let free = 0
    for (let el = bar.parentElement; el && el !== host; el = el.parentElement) {
      free += (JSON.parse(el.getAttribute('data-style') ?? '{}') as { paddingBottom?: number }).paddingBottom ?? 0
    }
    return place.y + place.height - free
  }
  return { laidOut, addBarBottom }
}
const send = (event: string, endCoordinates?: Coordinates) =>
  act(async () => state.keyboard.get(event)?.forEach((fn) => fn({ duration: 250, easing: 'keyboard', endCoordinates })))
const transitionEnd = () => act(async () => state.navigation.get('transitionEnd')?.forEach((fn) => fn({ data: { closing: false } })))

it('the keyboard comes before the header has its place: the field is above it at every step (#591)', async () => {
  const { laidOut, addBarBottom } = open()
  await laidOut(FIRST)
  await send('keyboardWillShow', KEYBOARD)
  expect(addBarBottom()).toBe(368)
  await laidOut(SETTLED)
  expect(addBarBottom()).toBe(368)
  await send('keyboardDidShow', KEYBOARD)
  await transitionEnd()
  expect(addBarBottom()).toBe(368)
  // Moved with the keyboard, once: what came later changed nothing.
  expect(state.animated).toBe(1)
})

it('the same for every other order of layout and keyboard', async () => {
  const steps: Record<string, (s: ReturnType<typeof open>) => Promise<void>> = {
    first: (s) => s.laidOut(FIRST),
    settled: (s) => s.laidOut(SETTLED),
    will: () => send('keyboardWillShow', KEYBOARD),
    did: () => send('keyboardDidShow', KEYBOARD),
  }
  const orders = ['first settled will did', 'will first settled did', 'first will did settled', 'will did first settled', 'settled will did', 'first settled did', 'did first settled']
  for (const order of orders) {
    place = FIRST
    state.keyboard.clear()
    const screen = open()
    for (const step of order.split(' ')) await steps[step](screen)
    expect(screen.addBarBottom(), order).toBe(368)
  }
})

it('a header that moves the screen without a layout is seen once the keyboard is up, or the transition ends', async () => {
  for (const last of [() => send('keyboardDidShow', KEYBOARD), transitionEnd]) {
    const { laidOut, addBarBottom } = open()
    await laidOut({ ...SETTLED, y: 0 })
    await send('keyboardWillShow', KEYBOARD)
    place = SETTLED
    await last()
    expect(addBarBottom()).toBe(368)
  }
})

it('a keyboard that was up before the screen opened counts too', async () => {
  state.metrics = KEYBOARD
  const { laidOut, addBarBottom } = open({ focusAdd: false })
  await laidOut(SETTLED)
  expect(addBarBottom()).toBe(368)
})

it('hidden, shown again, only the shortcut bar, floating, and turned to portrait', async () => {
  const { laidOut, addBarBottom } = open({ focusAdd: false })
  await laidOut(FIRST)
  await laidOut(SETTLED)
  expect(addBarBottom()).toBe(768)
  await send('keyboardWillShow', KEYBOARD)
  expect(addBarBottom()).toBe(368)
  await send('keyboardWillHide', { ...KEYBOARD, screenY: 768 })
  expect(addBarBottom()).toBe(768)
  await send('keyboardWillShow', SHORTCUT_BAR)
  expect(addBarBottom()).toBe(713)
  await send('keyboardWillShow', KEYBOARD)
  // Undocked, split or floating: iOS says that the keyboard hides.
  await send('keyboardWillHide', { screenX: 600, screenY: 300, width: 320, height: 260 })
  expect(addBarBottom()).toBe(768)

  await send('keyboardWillShow', KEYBOARD)
  await laidOut({ x: 0, y: 70, width: 768, height: 954 })
  await send('keyboardWillShow', { screenX: 0, screenY: 711, width: 768, height: 313 })
  expect(addBarBottom()).toBe(711)
})

it('in the pane of the Lists tab the add bar is at the top, and the keyboard moves nothing', async () => {
  const { laidOut, addBarBottom } = open({ embedded: true, focusAdd: false })
  await laidOut(SETTLED)
  await send('keyboardWillShow', KEYBOARD)
  await send('keyboardDidShow', KEYBOARD)
  expect(addBarBottom()).toBe(768)
  expect(state.animated).toBe(0)
})
