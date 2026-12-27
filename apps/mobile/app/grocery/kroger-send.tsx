import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  AccessibilityInfo,
  AppState,
  View,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
} from 'react-native'
import { Text } from '../../components/ui/Text'
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { KrogerCartBar } from '../../components/grocery/KrogerCartBar'
import { ProductMatchRow, type RowSearchActions } from '../../components/grocery/ProductMatchRow'
import { getKrogerClient, krogerProjectApp, krogerStorage, sendGuard, watchAppStateForKroger } from '../../components/grocery/krogerRuntime'
import { useListDetailQuery } from '../../hooks/queries/useListsQuery'
import { getDb } from '../../lib/db/client'
import type { Modality } from '../../lib/grocery/kroger/client'
import { isConnected } from '../../lib/grocery/kroger/connect'
import { decideEntry, setupMessage } from '../../lib/grocery/kroger/entry'
import { isKrogerLabsOn } from '../../lib/grocery/kroger/labs'
import { CHOOSE_STORE_AGAIN_HINT, cartLinkForStore, cartStoreNote } from '../../lib/grocery/kroger/links'
import { choiceMemory } from '../../lib/grocery/kroger/session'
import { createSendController } from '../../lib/grocery/kroger/send-controller'
import {
  MAX_ITEMS_PER_VISIT,
  STORE_NAME,
  cartBarView,
  confirmMessage,
  confirmTitle,
  includedCount,
  rowsToSearch,
  showSearch,
  type CartBarAction,
} from '../../lib/grocery/kroger/send-state'
import { createChainBackfill, getSavedStore } from '../../lib/grocery/kroger/store'
import type { KrogerStore } from '../../lib/grocery/kroger/client'
import { logError } from '../../lib/logger'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'

/**
 * Send a shopping list to the user's own Kroger cart (Labs).
 *
 * Nothing is searched until the user taps Search, nothing is included until the user taps a
 * product, and nothing is sent until the user confirms. The app never checks out: when the items
 * are added it only offers to open the Kroger cart page. The result of a send and its buttons are
 * in the bottom bar (KrogerCartBar). When the send finishes, what Kroger returned is dropped from
 * memory (Kroger's rules: cart data is temporary). Words typed under "Change search" are searched only on
 * submit, and are held in memory like the results (Kroger's rules: searches are not stored or tracked).
 */
export default function KrogerSendScreen() {
  const { listId } = useLocalSearchParams<{ listId: string }>()
  const router = useRouter()
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const { data: list, isPending: listPending } = useListDetailQuery(listId)

  const [ready, setReady] = useState<null | { ok: true; store: KrogerStore } | { ok: false; message: string }>(null)
  const cart = cartLinkForStore(ready?.ok ? ready.store : null)
  // A store saved before the banner was kept has no chain until the lookup after the Search tap fills it in.
  const noBanner = ready?.ok === true && !ready.store.chain && !ready.store.chainChecked
  // The banner lookup: only after a Search tap, once per store, stopped when the screen is left.
  const backfill = useRef<ReturnType<typeof createChainBackfill> | null>(null)
  const backfillAbort = useRef<AbortController | null>(null)
  const [modality, setModality] = useState<Modality>('PICKUP')

  // The send, search and wipe rules live in the controller (lib/grocery/kroger/send-controller.ts).
  const ctl = useMemo(
    () =>
      createSendController({
        searchProducts: (term, locationId, signal, start) => getKrogerClient().searchProducts(term, locationId, signal, start),
        announce: (text) => AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true }),
        addToCart: (lines, m) => getKrogerClient().addToCart(lines, m),
        guard: sendGuard,
        listId,
        memory: choiceMemory,
        logError,
        inBackground: () => AppState.currentState === 'background',
      }),
    [listId]
  )
  const { rows, skipped, searched, searching, error, phase } = useSyncExternalStore(ctl.subscribe, ctl.getState)
  // The app wide guard, so a send started before the user left this screen still blocks a second one.
  const guard = useSyncExternalStore(sendGuard.subscribe, ctl.guardState)
  // Its result, when it ends, is shown here too.
  useEffect(() => ctl.follow(), [ctl])
  const sending = phase.kind === 'sending' || guard === 'in_flight'
  const added = phase.kind === 'added' ? phase.count : null

  useEffect(() => {
    watchAppStateForKroger()
    return () => ctl.dispose()
  }, [ctl])

  // When the app leaves the foreground, what Kroger returned is dropped from the screen too (Kroger's terms).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      // Text not yet searched with survives a brief inactive state; the background drops it.
      if (state !== 'active') ctl.background(state === 'inactive')
    })
    return () => sub.remove()
  }, [ctl])

  // Check Labs, the connection and the store each time the screen is shown (the user may have come back from Settings).
  useFocusEffect(
    useCallback(() => {
      let current = true
      // Wait for the list: its type is part of the decision, and "not turned on" must not flash before it loads.
      // Without a list id there is no list to wait for.
      if (listId && listPending) return
      void (async () => {
        const d = await getDb()
        const labsOn = await isKrogerLabsOn(d)
        const connected = await isConnected(krogerStorage, krogerProjectApp)
        const store = await getSavedStore(d)
        const decision = decideEntry({ labsOn, listType: list?.list_type ?? undefined, connected, storeChosen: store !== null })
        if (!current) return
        if (decision === 'open' && store) setReady({ ok: true, store })
        else if (decision === 'hidden') setReady({ ok: false, message: `${STORE_NAME} is not turned on for this list.` })
        else setReady({ ok: false, message: setupMessage(connected, store !== null) })
      })().catch((err) => {
        logError('kroger-send', err)
        if (current) setReady({ ok: false, message: `Could not read the ${STORE_NAME} settings.` })
      })
      return () => {
        current = false
        // Leaving the screen stops a banner lookup that is still waiting for Kroger.
        backfillAbort.current?.abort()
      }
    }, [list?.list_type, listPending, listId])
  )

  // Build the rows once the list is loaded (never from a stale list after a send). The controller skips
  // this while a search is on screen or after the items were added; leaving the foreground rebuilds them.
  useEffect(() => {
    if (list) ctl.loadItems(list.items)
  }, [ctl, list, searched, added])

  // A store saved before the banner was kept: a search already sends Kroger the store id, so ask for its
  // banner then (once per store, with the sign-in the search uses). It never delays the search.
  const fillBanner = useCallback((store: KrogerStore) => {
    if (!store.chain && !store.chainChecked) {
      // One controller serves every tap until the screen is left (which aborts it).
      const abort = backfillAbort.current && !backfillAbort.current.signal.aborted ? backfillAbort.current : new AbortController()
      backfillAbort.current = abort
      void (async () => {
        backfill.current ??= createChainBackfill(await getDb(), (id, signal) => getKrogerClient().getStore(id, signal), logError)
        const next = await backfill.current.run(store, abort.signal)
        if (abort.signal.aborted || next === store) return
        setReady((prev) => (prev?.ok && prev.store.locationId === next.locationId ? { ok: true, store: next } : prev))
      })().catch((err) => logError('kroger-send', err))
    }
  }, [])
  const search = useCallback(() => {
    if (!ready?.ok) return
    void ctl.search(ready.store)
    fillBanner(ready.store)
  }, [ready, ctl, fillBanner])

  // The keyboard must not cover the field being typed in: the field is scrolled to the top of what is left.
  const scroll = useRef<ScrollView>(null)
  const rowTops = useRef(new Map<string, number>())
  const fieldTops = useRef(new Map<string, number>())
  const focused = useRef<string | null>(null)
  const listHeight = useRef(0)
  const contentHeight = useRef(0)
  /** The last scroll stopped at the end of the list: more content may let it reach the field. */
  const short = useRef(false)
  const showField = useCallback(() => {
    const id = focused.current
    // A field that has closed since (searched, cancelled, wiped) no longer moves the list.
    if (id === null || ctl.getState().rows.find((r) => r.itemId === id)?.draft == null) return
    const top = rowTops.current.get(id)
    if (top === undefined) return
    const wanted = Math.max(0, top + (fieldTops.current.get(id) ?? 0) - 8)
    // scrollTo goes past the end of the content when asked to, so the target is held to it here.
    const end = listHeight.current > 0 && contentHeight.current > 0 ? Math.max(0, contentHeight.current - listHeight.current) : wanted
    short.current = wanted > end
    scroll.current?.scrollTo({ y: Math.min(wanted, end), animated: true })
  }, [ctl])
  /** Keeps a position, and follows the field when the one being typed in has moved. */
  const place = useCallback(
    (tops: Map<string, number>, itemId: string, top: number) => {
      if (tops.get(itemId) === top) return
      tops.set(itemId, top)
      if (focused.current === itemId) showField()
    },
    [showField]
  )
  const onPlace = useCallback((itemId: string, top: number) => place(rowTops.current, itemId, top), [place])
  const onPlaceField = useCallback((itemId: string, top: number) => place(fieldTops.current, itemId, top), [place])

  const rowSearch = useMemo<RowSearchActions>(() => {
    const withStore = (run: (store: KrogerStore) => void) => {
      if (ready?.ok) run(ready.store)
    }
    return {
      retry: (itemId) => withStore((store) => void ctl.retry(itemId, store)),
      open: ctl.openSearch,
      edit: ctl.editSearch,
      cancel: ctl.cancelSearch,
      submit: (itemId) => {
        if (!ready?.ok) return false
        void ctl.submitSearch(itemId, ready.store)
        // Words that are too short leave the field open: nothing was sent.
        const sent = ctl.getState().rows.find((r) => r.itemId === itemId)?.draft === null
        if (sent) fillBanner(ready.store)
        return sent
      },
      original: (itemId) => withStore((store) => void ctl.originalSearch(itemId, store)),
      more: (itemId) => void ctl.more(itemId),
      focus: (itemId) => {
        focused.current = itemId
        showField()
      },
    }
  }, [ready, ctl, fillBanner, showField])
  const onToggle = ctl.toggle
  const onQuantity = ctl.setQuantity

  // Where the screen starts in the window (under the header): what the keyboard is measured against.
  const frame = useRef<View>(null)
  const [frameTop, setFrameTop] = useState(0)
  const measureFrame = useCallback(() => {
    frame.current?.measureInWindow((_x, y) => {
      if (Number.isFinite(y)) setFrameTop(y)
    })
  }, [])
  const [keyboardUp, setKeyboardUp] = useState(false)
  useEffect(() => {
    const ios = Platform.OS === 'ios'
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardUp(true))
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardUp(false))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])

  const count = includedCount(rows)
  // Off under this screen's own send too: it puts its rows back when it ends.
  const searchOff = searching || phase.kind === 'sending'
  const toSearch = rowsToSearch(rows).length

  /** Both sends go through the same confirmation. `oneByOne` is the "Send items one at a time" send. */
  const confirmAndSend = useCallback(
    (oneByOne: boolean) => {
      if (!ready?.ok) return
      if (!ctl.requestConfirm(oneByOne, modality)) return
      Alert.alert(
        confirmTitle(count),
        confirmMessage(ready.store, modality, oneByOne),
        [
          { text: 'Cancel', style: 'cancel', onPress: () => ctl.cancelConfirm() },
          { text: oneByOne ? 'Add one at a time' : `Add to my ${STORE_NAME} cart`, onPress: () => void ctl.confirmSend() },
        ],
        { onDismiss: () => ctl.cancelConfirm() }
      )
    },
    [ready, count, modality, ctl]
  )
  const send = useCallback(() => confirmAndSend(false), [confirmAndSend])
  const sendOneByOne = useCallback(() => confirmAndSend(true), [confirmAndSend])

  const body = () => {
    if (!ready) return <ActivityIndicator color={accent} style={styles.wait} />
    if (!ready.ok) {
      return (
        <View style={styles.panel}>
          <Text style={styles.panelText}>{ready.message}</Text>
          <TouchableOpacity style={[styles.primary, { backgroundColor: accent }]} onPress={() => router.push('/settings/grocery' as never)} accessibilityRole="button" accessibilityLabel="Open Grocery store settings">
            <Text style={styles.primaryText}>Open Grocery store settings</Text>
          </TouchableOpacity>
        </View>
      )
    }
    // The result and its buttons are in the bottom bar (KrogerCartBar).
    if (added !== null) {
      return (
        <View style={styles.panel}>
          <Text style={styles.panelText}>Review the items and check out in your cart.</Text>
          <Text style={styles.panelText}>{storeNote}</Text>
        </View>
      )
    }
    return (
      <>
        <View style={styles.panel}>
          <Text style={styles.panelText}>
            Prices for: {ready.store.name}
          </Text>
          <Text style={styles.hint}>
            When you tap Search, the names of the unchecked items below and your store are sent to {STORE_NAME}, and so are words you type under Change
            search. Then tap the products you want, set the quantities, and confirm.
          </Text>
          {skipped > 0 ? <Text style={styles.hint}>Only the first {MAX_ITEMS_PER_VISIT} items are searched. {skipped} more are left out this time.</Text> : null}
          {rows.length === 0 ? <Text style={styles.hint}>No unchecked items.</Text> : null}
          {showSearch(rows) ? (
            <TouchableOpacity
              style={[styles.primary, { backgroundColor: accent }, searchOff && styles.dim]}
              onPress={search}
              disabled={searchOff}
              accessibilityRole="button"
              accessibilityLabel={`Search ${STORE_NAME} for ${toSearch} ${toSearch === 1 ? 'item' : 'items'}`}
              accessibilityState={{ disabled: searchOff }}
            >
              <Text style={styles.primaryText}>{`Search ${STORE_NAME} for ${toSearch} ${toSearch === 1 ? 'item' : 'items'}`}</Text>
            </TouchableOpacity>
          ) : null}
          <View style={styles.chips} accessibilityRole="radiogroup">
            {(['PICKUP', 'DELIVERY'] as const).map((m) => (
              <TouchableOpacity
                key={m}
                style={[styles.chip, modality === m && { backgroundColor: accent }]}
                onPress={() => setModality(m)}
                accessibilityRole="radio"
                accessibilityState={{ selected: modality === m }}
                accessibilityLabel={m === 'PICKUP' ? 'Pickup' : 'Delivery'}
              >
                <Text style={[styles.chipText, modality === m && { color: colors.textOnAccent }]}>{m === 'PICKUP' ? 'Pickup' : 'Delivery'}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
        {error ? (
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        {rows.map((r) => (
          <ProductMatchRow
            key={r.itemId}
            row={r}
            onToggle={onToggle}
            onQuantity={onQuantity}
            search={rowSearch}
            searchDisabled={sending || phase.kind === 'confirming'}
            tapsDisabled={phase.kind === 'sending'}
            onPlace={onPlace}
            onPlaceField={onPlaceField}
          />
        ))}
      </>
    )
  }

  // Which site holds the cart: under an added cart, and in the bar beside the result of an unclear or partly added send.
  const storeNote = noBanner ? CHOOSE_STORE_AGAIN_HINT : cartStoreNote(cart.banner, cart.domain)
  // Add waits for a row whose new results are still on their way, as it does for a whole search.
  const waiting = searching || rows.some((r) => r.status === 'loading')
  const bar = ready?.ok ? cartBarView({ phase, guard, count, searched, searching: waiting }) : null
  const onBarAction = useCallback(
    (action: CartBarAction) => {
      if (action === 'add') send()
      else if (action === 'one_by_one') sendOneByOne()
      else if (action === 'view') void Linking.openURL(cart.url).catch((err) => logError('kroger-send', err))
      else if (action === 'acknowledge') ctl.acknowledge()
      else router.back()
    },
    [send, sendOneByOne, cart.url, ctl, router]
  )

  return (
    <View ref={frame} collapsable={false} onLayout={measureFrame} style={styles.container}>
      {/* A beforeRemove listener cannot stop the native back button or the edge swipe, so they are turned off while sending. */}
      <Stack.Screen options={{ title: list?.name ? `Send to ${STORE_NAME}: ${list.name}` : `Send to ${STORE_NAME}`, gestureEnabled: !sending, headerBackVisible: !sending }} />
      <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={frameTop}>
        <ScrollView
          ref={scroll}
          style={styles.scroll}
          contentContainerStyle={[styles.content, contentStyle]}
          keyboardShouldPersistTaps="handled"
          onLayout={(e) => {
            listHeight.current = e.nativeEvent.layout.height
            showField()
          }}
          onContentSizeChange={(_width, height) => {
            contentHeight.current = height
            if (short.current) showField()
          }}
        >
          {body()}
        </ScrollView>
        {bar ? <KrogerCartBar view={bar} hint={`Opens ${cart.domain}`} note={storeNote} onAction={onBarAction} keyboardUp={keyboardUp} /> : null}
      </KeyboardAvoidingView>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    scroll: { flex: 1 },
    content: { paddingVertical: 16, paddingBottom: 40 },
    wait: { marginTop: 40 },
    panel: { backgroundColor: colors.surface, borderRadius: 12, padding: 16, marginBottom: 12 },
    panelText: { fontSize: 15, color: colors.textPrimary, marginBottom: 8 },
    hint: { fontSize: 13, color: colors.textSecondary, marginBottom: 8 },
    error: { fontSize: 14, color: colors.dangerText, backgroundColor: colors.dangerLight, padding: 12, borderRadius: 10, marginBottom: 12 },
    primary: { minHeight: MIN_TAP_TARGET, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginTop: 8 },
    primaryText: { color: colors.textOnAccent, fontSize: 16, fontWeight: '600' },
    dim: { opacity: 0.5 },
    chips: { flexDirection: 'row', gap: 8, marginTop: 8 },
    chip: { minHeight: MIN_TAP_TARGET, paddingHorizontal: 16, borderRadius: 22, justifyContent: 'center', backgroundColor: colors.surfaceSecondary },
    chipText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
  })
