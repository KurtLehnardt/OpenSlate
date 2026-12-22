import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AppState, View, Text, TouchableOpacity, StyleSheet, ScrollView, Alert, ActivityIndicator, Linking } from 'react-native'
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { ProductMatchRow } from '../../components/grocery/ProductMatchRow'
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
  ONE_BY_ONE_LABEL,
  UNCERTAIN_MESSAGE,
  addedMessage,
  canAdd,
  cartButtonLabel,
  confirmMessage,
  confirmTitle,
  includedCount,
  rowsToSearch,
  showSearch,
} from '../../lib/grocery/kroger/send-state'
import type { GuardState } from '../../lib/grocery/kroger/send-guard'
import { createChainBackfill, getSavedStore } from '../../lib/grocery/kroger/store'
import type { KrogerStore } from '../../lib/grocery/kroger/client'
import { logError } from '../../lib/logger'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'

/**
 * Send a shopping list to the user's own Kroger cart (Labs).
 *
 * Nothing is searched until the user taps Search, nothing is included until the user taps a
 * product, and nothing is sent until the user confirms. The app never checks out: when the items
 * are added it only offers to open the Kroger cart page. When the send finishes, what Kroger
 * returned is dropped from memory (Kroger's rules: cart data is temporary).
 */
export default function KrogerSendScreen() {
  const { listId } = useLocalSearchParams<{ listId: string }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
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
        searchProducts: (term, locationId, signal) => getKrogerClient().searchProducts(term, locationId, signal),
        addToCart: (lines, m) => getKrogerClient().addToCart(lines, m),
        guard: sendGuard,
        memory: choiceMemory,
        logError,
      }),
    []
  )
  const { rows, skipped, searched, searching, error, phase } = useSyncExternalStore(ctl.subscribe, ctl.getState)
  // The app wide guard, so a send started before the user left this screen still blocks a second one.
  const [guard, setGuard] = useState<GuardState>(sendGuard.state())
  useEffect(() => {
    setGuard(sendGuard.state())
    return sendGuard.subscribe(setGuard)
  }, [])
  const sending = phase.kind === 'sending' || guard === 'in_flight'
  const unsure = phase.kind === 'uncertain' || guard === 'unsure'
  const added = phase.kind === 'added' ? phase.count : null

  useEffect(() => {
    watchAppStateForKroger()
    return () => ctl.dispose()
  }, [ctl])

  // When the app leaves the foreground, what Kroger returned is dropped from the screen too (Kroger's terms).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') ctl.background()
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
        else if (decision === 'hidden') setReady({ ok: false, message: 'Kroger is not turned on for this list.' })
        else setReady({ ok: false, message: setupMessage(connected, store !== null) })
      })().catch((err) => {
        logError('kroger-send', err)
        if (current) setReady({ ok: false, message: 'Could not read the Kroger settings.' })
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

  const search = useCallback(() => {
    if (!ready?.ok) return
    const store = ready.store
    void ctl.search(store)
    // A store saved before the banner was kept: the Search tap already sends Kroger the store id, so ask
    // for its banner now (once per store, with the sign-in the search uses). It never delays the search.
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
  }, [ready, ctl])
  const retry = useCallback(
    (itemId: string) => {
      if (ready?.ok) void ctl.retry(itemId, ready.store)
    },
    [ready, ctl]
  )
  const onToggle = ctl.toggle
  const onQuantity = ctl.setQuantity

  const count = includedCount(rows)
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
          { text: oneByOne ? 'Add one at a time' : 'Add to my Kroger cart', onPress: () => void ctl.confirmSend() },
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
    if (added !== null) {
      return (
        <View style={styles.panel}>
          <Text style={styles.panelTitle} accessibilityRole="header">
            {addedMessage(added)}
          </Text>
          <Text style={styles.panelText}>Nothing has been bought. Open your cart to review the items and check out.</Text>
          <Text style={styles.panelText}>{noBanner ? CHOOSE_STORE_AGAIN_HINT : cartStoreNote(cart.banner, cart.domain)}</Text>
          <TouchableOpacity style={[styles.primary, { backgroundColor: accent }]} onPress={() => void Linking.openURL(cart.url)} accessibilityRole="button" accessibilityLabel={`Open my ${cart.banner} cart`}>
            <Text style={styles.primaryText}>{`Open my ${cart.banner} cart`}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondary} onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Done">
            <Text style={styles.secondaryText}>Done</Text>
          </TouchableOpacity>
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
            When you tap Search, the names of the unchecked items below and your store are sent to Kroger. Then tap the products you want, set the
            quantities, and confirm.
          </Text>
          {skipped > 0 ? <Text style={styles.hint}>Only the first {MAX_ITEMS_PER_VISIT} items are searched. {skipped} more are left out this time.</Text> : null}
          {rows.length === 0 ? <Text style={styles.hint}>No unchecked items.</Text> : null}
          {showSearch(rows) ? (
            <TouchableOpacity
              style={[styles.primary, { backgroundColor: accent }, searching && styles.dim]}
              onPress={search}
              disabled={searching}
              accessibilityRole="button"
              accessibilityLabel={`Search Kroger for ${toSearch} ${toSearch === 1 ? 'item' : 'items'}`}
              accessibilityState={{ disabled: searching }}
            >
              <Text style={styles.primaryText}>{`Search Kroger for ${toSearch} ${toSearch === 1 ? 'item' : 'items'}`}</Text>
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
        {phase.kind === 'rejected' ? (
          <View>
            <Text style={styles.error} accessibilityRole="alert">
              {phase.message}
            </Text>
            {phase.oneByOne ? (
              <TouchableOpacity style={styles.secondary} onPress={sendOneByOne} accessibilityRole="button" accessibilityLabel={ONE_BY_ONE_LABEL}>
                <Text style={styles.secondaryText}>{ONE_BY_ONE_LABEL}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
        {unsure ? (
          <View style={styles.panel}>
            <Text style={styles.panelTitle} accessibilityRole="alert">
              {UNCERTAIN_MESSAGE}
            </Text>
            <Text style={styles.panelText}>{noBanner ? CHOOSE_STORE_AGAIN_HINT : cartStoreNote(cart.banner, cart.domain)}</Text>
            <TouchableOpacity style={[styles.primary, { backgroundColor: accent }]} onPress={() => void Linking.openURL(cart.url)} accessibilityRole="button" accessibilityLabel={`Open my ${cart.banner} cart`}>
              <Text style={styles.primaryText}>{`Open my ${cart.banner} cart`}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondary} onPress={ctl.acknowledge} accessibilityRole="button" accessibilityLabel="I checked my Kroger cart">
              <Text style={styles.secondaryText}>I checked my Kroger cart</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        {rows.map((r) => (
          <ProductMatchRow key={r.itemId} row={r} onToggle={onToggle} onQuantity={onQuantity} onRetry={retry} />
        ))}
      </>
    )
  }

  const showBar = ready?.ok === true && added === null && searched

  return (
    <View style={styles.container}>
      {/* A beforeRemove listener cannot stop the native back button or the edge swipe, so they are turned off while sending. */}
      <Stack.Screen options={{ title: list?.name ? `Send to Kroger: ${list.name}` : 'Send to Kroger', gestureEnabled: !sending, headerBackVisible: !sending }} />
      <ScrollView contentContainerStyle={[styles.content, contentStyle, showBar && { paddingBottom: 100 + insets.bottom }]}>{body()}</ScrollView>
      {showBar ? (
        <View style={[styles.bar, { paddingBottom: insets.bottom + 12 }]}>
          <TouchableOpacity
            style={[styles.primary, styles.barButton, { backgroundColor: accent }, !canAdd(phase, count, searching, guard) && styles.dim]}
            onPress={send}
            disabled={!canAdd(phase, count, searching, guard)}
            accessibilityRole="button"
            accessibilityLabel={unsure ? 'Add to Kroger cart. Check your Kroger cart first.' : count === 0 ? 'Add to Kroger cart. Include at least one product first.' : cartButtonLabel(count)}
            accessibilityState={{ disabled: !canAdd(phase, count, searching, guard), busy: sending }}
          >
            {sending ? <ActivityIndicator color={colors.textOnAccent} /> : <Text style={styles.primaryText}>{cartButtonLabel(count)}</Text>}
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: 16, paddingBottom: 40 },
    wait: { marginTop: 40 },
    panel: { backgroundColor: colors.surface, borderRadius: 12, padding: 16, marginBottom: 12 },
    panelTitle: { fontSize: 18, fontWeight: '700', color: colors.textPrimary, marginBottom: 8 },
    panelText: { fontSize: 15, color: colors.textPrimary, marginBottom: 8 },
    hint: { fontSize: 13, color: colors.textSecondary, marginBottom: 8 },
    error: { fontSize: 14, color: colors.dangerText, backgroundColor: colors.dangerLight, padding: 12, borderRadius: 10, marginBottom: 12 },
    primary: { minHeight: MIN_TAP_TARGET, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginTop: 8 },
    primaryText: { color: colors.textOnAccent, fontSize: 16, fontWeight: '600' },
    secondary: { minHeight: MIN_TAP_TARGET, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginTop: 8, backgroundColor: colors.surfaceSecondary },
    secondaryText: { color: colors.textPrimary, fontSize: 16, fontWeight: '600' },
    dim: { opacity: 0.5 },
    chips: { flexDirection: 'row', gap: 8, marginTop: 8 },
    chip: { minHeight: MIN_TAP_TARGET, paddingHorizontal: 16, borderRadius: 22, justifyContent: 'center', backgroundColor: colors.surfaceSecondary },
    chipText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
    bar: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 12, paddingHorizontal: 16, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
    barButton: { marginTop: 0 },
  })
