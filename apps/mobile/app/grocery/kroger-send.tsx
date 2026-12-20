import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Alert, ActivityIndicator, Linking } from 'react-native'
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { ProductMatchRow } from '../../components/grocery/ProductMatchRow'
import { getKrogerClient, krogerStorage, watchAppStateForKroger } from '../../components/grocery/krogerRuntime'
import { useListDetailQuery } from '../../hooks/queries/useListsQuery'
import { getDb } from '../../lib/db/client'
import type { Modality } from '../../lib/grocery/kroger/client'
import { isConnected } from '../../lib/grocery/kroger/connect'
import { decideEntry, setupMessage } from '../../lib/grocery/kroger/entry'
import { KrogerHttpError } from '../../lib/grocery/kroger/http'
import { isKrogerLabsOn } from '../../lib/grocery/kroger/labs'
import { KROGER_CART_URL } from '../../lib/grocery/kroger/links'
import { rankProducts, searchTermFor } from '../../lib/grocery/kroger/match'
import { choiceMemory } from '../../lib/grocery/kroger/session'
import {
  IDLE,
  MAX_ITEMS_PER_VISIT,
  ONE_BY_ONE_LABEL,
  UNCERTAIN_MESSAGE,
  acknowledgeUncertain,
  addedMessage,
  beginConfirm,
  beginSend,
  canAdd,
  cancelConfirm,
  cartButtonLabel,
  confirmMessage,
  confirmTitle,
  includedCount,
  performOneByOne,
  performSend,
  rowsForItems,
  selectedProduct,
  setQuantity,
  toggleSelect,
  withResults,
  type SendOutcome,
  type SendPhase,
  type SendRow,
  type Step,
} from '../../lib/grocery/kroger/send-state'
import { getSavedStore } from '../../lib/grocery/kroger/store'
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
  const { data: list } = useListDetailQuery(listId)

  const [ready, setReady] = useState<null | { ok: true; store: KrogerStore } | { ok: false; message: string }>(null)
  const [rows, setRows] = useState<SendRow[]>([])
  const [skipped, setSkipped] = useState(0)
  const [searched, setSearched] = useState(false)
  const [searching, setSearching] = useState(false)
  const [modality, setModality] = useState<Modality>('PICKUP')
  const [error, setError] = useState<string | null>(null)
  // The send phase lives in a ref as well as in state, so two quick taps cannot both pass the check.
  const phaseRef = useRef<SendPhase>(IDLE)
  const [phase, setPhaseState] = useState<SendPhase>(IDLE)
  const setPhase = useCallback((p: SendPhase) => {
    phaseRef.current = p
    setPhaseState(p)
  }, [])
  const step = useCallback(
    (fn: (p: SendPhase) => Step): boolean => {
      const r = fn(phaseRef.current)
      setPhase(r.phase)
      return r.proceed
    },
    [setPhase]
  )
  const sending = phase.kind === 'sending'
  const added = phase.kind === 'added' ? phase.count : null
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    watchAppStateForKroger()
    return () => abort.current?.abort()
  }, [])

  // Check Labs, the connection and the store each time the screen is shown (the user may have come back from Settings).
  useFocusEffect(
    useCallback(() => {
      let current = true
      void (async () => {
        const d = await getDb()
        const labsOn = await isKrogerLabsOn(d)
        const connected = await isConnected(krogerStorage)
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
      }
    }, [list?.list_type])
  )

  // Build the rows once the list is loaded (never from a stale list after a send).
  useEffect(() => {
    if (!list || searched || added !== null) return
    const built = rowsForItems(list.items)
    setRows(built.rows)
    setSkipped(built.skipped)
  }, [list, searched, added])

  const patchRow = useCallback((itemId: string, fn: (r: SendRow) => SendRow) => setRows((rs) => rs.map((r) => (r.itemId === itemId ? fn(r) : r))), [])

  const searchOne = useCallback(
    async (row: SendRow, store: KrogerStore, signal: AbortSignal) => {
      const term = searchTermFor(row.text)
      if (!term) return
      patchRow(row.itemId, (r) => ({ ...r, status: 'loading', error: null }))
      try {
        const found = await getKrogerClient().searchProducts(term, store.locationId, signal)
        const matches = rankProducts(row.text, found)
        patchRow(row.itemId, (r) => withResults(r, matches, choiceMemory.get(row.text)))
      } catch (err) {
        if (signal.aborted) return
        const message = err instanceof KrogerHttpError ? err.message : 'Could not search Kroger.'
        if (!(err instanceof KrogerHttpError)) logError('kroger-send', err)
        patchRow(row.itemId, (r) => ({ ...r, status: 'error', error: message }))
        // A dead sign-in or a daily limit will fail every other item the same way, so stop here.
        if (err instanceof KrogerHttpError && ['invalid_grant', 'unauthorized', 'rate_limited', 'not_connected', 'forbidden'].includes(err.code)) throw err
      }
    },
    [patchRow]
  )

  const search = useCallback(async () => {
    if (!ready?.ok) return
    abort.current?.abort()
    const ctl = new AbortController()
    abort.current = ctl
    setSearching(true)
    setSearched(true)
    setError(null)
    try {
      const todo = rows.filter((r) => r.status !== 'too_short')
      let next = 0
      const worker = async () => {
        while (next < todo.length && !ctl.signal.aborted) await searchOne(todo[next++], ready.store, ctl.signal)
      }
      // Three at a time keeps the screen lively without a burst of requests.
      await Promise.all([worker(), worker(), worker()])
    } catch (err) {
      ctl.abort()
      setError(err instanceof KrogerHttpError ? err.message : 'Could not search Kroger.')
    } finally {
      setSearching(false)
    }
  }, [ready, rows, searchOne])

  const retry = useCallback(
    (itemId: string) => {
      if (!ready?.ok) return
      const row = rows.find((r) => r.itemId === itemId)
      if (row) void searchOne(row, ready.store, new AbortController().signal).catch(() => undefined)
    },
    [ready, rows, searchOne]
  )

  const onToggle = useCallback(
    (itemId: string, upc: string) =>
      patchRow(itemId, (r) => {
        const next = toggleSelect(r, upc)
        const p = selectedProduct(next)
        if (p) choiceMemory.set(r.text, p.upc)
        return next
      }),
    [patchRow]
  )
  const onQuantity = useCallback((itemId: string, q: number) => patchRow(itemId, (r) => setQuantity(r, q)), [patchRow])

  const count = includedCount(rows)

  const finish = useCallback(
    (outcome: SendOutcome) => {
      if (outcome.phase.kind === 'added') {
        // Done: drop what Kroger returned for this list and the remembered choices.
        choiceMemory.clear()
        setRows([])
      } else {
        setRows(outcome.rows)
      }
      setError(null)
      setPhase(outcome.phase)
    },
    [setPhase]
  )

  const send = useCallback(() => {
    if (!ready?.ok) return
    if (!step((p) => beginConfirm(p, count))) return
    const currentRows = rows
    Alert.alert(
      confirmTitle(count),
      confirmMessage(ready.store, modality),
      [
        { text: 'Cancel', style: 'cancel', onPress: () => setPhase(cancelConfirm(phaseRef.current)) },
        {
          text: 'Add to my Kroger cart',
          onPress: () => {
            // Only the one open confirmation can start a send, so a double tap never adds twice.
            if (!step(beginSend)) return
            setError(null)
            void performSend((lines, m) => getKrogerClient().addToCart(lines, m), currentRows, modality).then(finish)
          },
        },
      ],
      { onDismiss: () => setPhase(cancelConfirm(phaseRef.current)) }
    )
  }, [ready, count, rows, modality, step, setPhase, finish])

  const sendOneByOne = useCallback(() => {
    if (phaseRef.current.kind !== 'rejected' || !phaseRef.current.oneByOne) return
    setPhase({ kind: 'sending' })
    void performOneByOne((lines, m) => getKrogerClient().addToCart(lines, m), rows, modality).then(finish)
  }, [rows, modality, setPhase, finish])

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
          <Text style={styles.panelText}>Nothing has been bought. Open your Kroger cart to review the items and check out.</Text>
          <TouchableOpacity style={[styles.primary, { backgroundColor: accent }]} onPress={() => void Linking.openURL(KROGER_CART_URL)} accessibilityRole="button" accessibilityLabel="Open my Kroger cart">
            <Text style={styles.primaryText}>Open my Kroger cart</Text>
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
            Store: {ready.store.name}
            {ready.store.addressLine ? `, ${ready.store.addressLine}` : ''}
          </Text>
          <Text style={styles.hint}>
            When you tap Search, the names of the unchecked items below and your store are sent to Kroger. Then tap the products you want, set the
            quantities, and confirm.
          </Text>
          {skipped > 0 ? <Text style={styles.hint}>Only the first {MAX_ITEMS_PER_VISIT} items are searched. {skipped} more are left out this time.</Text> : null}
          {!searched ? (
            <TouchableOpacity
              style={[styles.primary, { backgroundColor: accent }, rows.length === 0 && styles.dim]}
              onPress={search}
              disabled={rows.length === 0}
              accessibilityRole="button"
              accessibilityLabel={`Search Kroger for ${rows.length} items`}
              accessibilityState={{ disabled: rows.length === 0 }}
            >
              <Text style={styles.primaryText}>{rows.length === 0 ? 'No unchecked items' : `Search Kroger for ${rows.length} ${rows.length === 1 ? 'item' : 'items'}`}</Text>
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
        {phase.kind === 'uncertain' ? (
          <View style={styles.panel}>
            <Text style={styles.panelTitle} accessibilityRole="alert">
              {UNCERTAIN_MESSAGE}
            </Text>
            <TouchableOpacity style={[styles.primary, { backgroundColor: accent }]} onPress={() => void Linking.openURL(KROGER_CART_URL)} accessibilityRole="button" accessibilityLabel="Open cart">
              <Text style={styles.primaryText}>Open cart</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondary} onPress={() => setPhase(acknowledgeUncertain(phaseRef.current))} accessibilityRole="button" accessibilityLabel="I checked my Kroger cart">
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
      <Stack.Screen options={{ title: list?.name ? `Send to Kroger: ${list.name}` : 'Send to Kroger' }} />
      <ScrollView contentContainerStyle={[styles.content, contentStyle, showBar && { paddingBottom: 100 + insets.bottom }]}>{body()}</ScrollView>
      {showBar ? (
        <View style={[styles.bar, { paddingBottom: insets.bottom + 12 }]}>
          <TouchableOpacity
            style={[styles.primary, styles.barButton, { backgroundColor: accent }, !canAdd(phase, count, searching) && styles.dim]}
            onPress={send}
            disabled={!canAdd(phase, count, searching)}
            accessibilityRole="button"
            accessibilityLabel={phase.kind === 'uncertain' ? 'Add to Kroger cart. Check your Kroger cart first.' : count === 0 ? 'Add to Kroger cart. Include at least one product first.' : cartButtonLabel(count)}
            accessibilityState={{ disabled: !canAdd(phase, count, searching), busy: sending }}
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
