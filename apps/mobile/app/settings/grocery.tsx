import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView, Alert, ActivityIndicator, Linking, Platform } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { getKrogerClient, krogerFetch, krogerStorage, openKrogerAuth, resetKrogerClient } from '../../components/grocery/krogerRuntime'
import { useAdminGate } from '../../hooks/useAdminGate'
import { getDb } from '../../lib/db/client'
import type { KrogerStore, KrogerStoreChoice } from '../../lib/grocery/kroger/client'
import { connectKroger, disconnectKroger, isConnected } from '../../lib/grocery/kroger/connect'
import { groceryScreenAccess, grocerySections, hasKrogerDetails } from '../../lib/grocery/kroger/availability'
import { KrogerHttpError } from '../../lib/grocery/kroger/http'
import { isKrogerLabsOn } from '../../lib/grocery/kroger/labs'
import { KROGER_DEVELOPER_URL } from '../../lib/grocery/kroger/links'
import { KROGER_REDIRECT_URI, KROGER_SCOPES } from '../../lib/grocery/kroger/oauth'
import { validateCredentials, validateZip } from '../../lib/grocery/kroger/settings-state'
import { clearStore, getSavedStore, saveStore } from '../../lib/grocery/kroger/store'
import { logError } from '../../lib/logger'
import { requireAdminAccess } from '../../lib/pin-guard'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'

/**
 * Settings > Grocery store (Labs). The user pastes the client id and secret of their own Kroger
 * developer app, connects (Kroger's own sign-in page opens in a system sheet), and picks a store
 * by ZIP. The ZIP is not saved. The id, secret and tokens live only in the iOS Keychain on this
 * device. Every change is behind the admin PIN, like the other settings.
 */
export default function GrocerySettingsScreen() {
  const router = useRouter()
  const { allowed } = useAdminGate('Grocery store settings')
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')

  const [labsOn, setLabsOn] = useState<boolean | null>(null)
  const [hasCredentials, setHasCredentials] = useState(false)
  const [hasDetails, setHasDetails] = useState<boolean | null>(null)
  const [connected, setConnected] = useState(false)
  const [store, setStore] = useState<KrogerStore | null>(null)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [zip, setZip] = useState('')
  const [choices, setChoices] = useState<KrogerStoreChoice[] | null>(null)
  const [busy, setBusy] = useState<null | 'save' | 'connect' | 'stores'>(null)
  const [message, setMessage] = useState<string | null>(null)
  const cancel = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    const d = await getDb()
    setLabsOn(await isKrogerLabsOn(d))
    const saved = await getSavedStore(d)
    setStore(saved)
    setHasDetails(await hasKrogerDetails(krogerStorage, saved))
    setConnected(await isConnected(krogerStorage))
    setHasCredentials((await krogerStorage.getCredentials()) !== null)
  }, [])

  useFocusEffect(
    useCallback(() => {
      refresh().catch((err) => logError('grocery-settings', err))
      return () => cancel.current?.abort()
    }, [refresh])
  )

  // With Labs off and nothing saved this screen is not reachable from More; a stale link or a deep link leaves.
  // While details are still saved after Labs was turned off, it stays open so they can be removed.
  useEffect(() => {
    if (labsOn === null || hasDetails === null) return
    if (groceryScreenAccess({ os: Platform.OS, labsOn, hasDetails }) === 'redirect') {
      if (router.canGoBack()) router.back()
      else router.replace('/(tabs)/more' as never)
    }
  }, [labsOn, hasDetails, router])

  const guarded = useCallback(async (reason: string, fn: () => Promise<void>) => {
    if (!(await requireAdminAccess(reason))) return
    try {
      await fn()
    } catch (err) {
      logError('grocery-settings', err)
      setMessage(err instanceof KrogerHttpError ? err.message : 'Something went wrong. Please try again.')
    }
  }, [])

  const save = () =>
    guarded('Save Kroger credentials', async () => {
      const v = validateCredentials(clientId, clientSecret)
      if (!v.ok) return setMessage(v.message)
      setBusy('save')
      try {
        await krogerStorage.saveCredentials(v.value)
        // New credentials mean the old sign-in no longer matches.
        await krogerStorage.clearTokens()
        resetKrogerClient()
        setClientId('')
        setClientSecret('')
        setMessage('Saved. Now tap Connect to Kroger.')
        await refresh()
      } finally {
        setBusy(null)
      }
    })

  const connect = () =>
    guarded('Connect to Kroger', async () => {
      setBusy('connect')
      setMessage(null)
      try {
        const r = await connectKroger({ storage: krogerStorage, fetchImpl: krogerFetch, openAuth: openKrogerAuth })
        setMessage(r.ok ? 'Connected to Kroger.' : r.message)
        await refresh()
      } finally {
        setBusy(null)
      }
    })

  const findStores = () =>
    guarded('Choose a Kroger store', async () => {
      const z = validateZip(zip)
      if (!z.ok) return setMessage(z.message)
      setBusy('stores')
      setMessage(null)
      cancel.current = new AbortController()
      try {
        const found = await getKrogerClient().searchStores(z.value, cancel.current.signal)
        setChoices(found)
        if (found.length === 0) setMessage('Kroger found no stores near that ZIP code.')
      } finally {
        setBusy(null)
      }
    })

  const choose = (s: KrogerStoreChoice) =>
    guarded('Choose a Kroger store', async () => {
      // Only the id and name are kept; the address was shown for choosing and is dropped.
      await saveStore(await getDb(), { locationId: s.locationId, name: s.name })
      // The ZIP is not kept.
      setZip('')
      setChoices(null)
      setMessage(`Using ${s.name}.`)
      await refresh()
    })

  const disconnect = () =>
    Alert.alert(
      'Disconnect from Kroger?',
      'This removes your Kroger client id, secret, sign-in and chosen store from this device. Your Kroger account is not changed.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: () =>
            void guarded('Disconnect from Kroger', async () => {
              await disconnectKroger(krogerStorage)
              resetKrogerClient()
              await clearStore(await getDb())
              setChoices(null)
              setMessage('Disconnected.')
              await refresh()
            }),
        },
      ]
    )

  if (!allowed || labsOn === null || hasDetails === null)
    return <View style={[styles.container, styles.wait]}>{allowed ? <ActivityIndicator color={accent} /> : null}</View>

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, contentStyle]} keyboardShouldPersistTaps="handled">
      {grocerySections({ labsOn }) === 'full' ? (
        <>
          <Text style={styles.notice}>
            Send a shopping list to your own Kroger cart. You use a Kroger developer app that you register yourself, so no one else shares your limits or your
            credentials. The app never checks out and never adds anything you have not confirmed.
          </Text>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>1. Your Kroger app</Text>
            <Text style={styles.hint}>
              At developer.kroger.com, create an app (its name cannot contain the word Kroger), choose the Production environment, select the Cart, Products and
              Locations APIs, and register this redirect address (touch and hold it to copy). Scopes used: {KROGER_SCOPES}.
            </Text>
            <Text selectable style={styles.mono} accessibilityLabel={`Redirect address: ${KROGER_REDIRECT_URI}`}>
              {KROGER_REDIRECT_URI}
            </Text>
            <View style={styles.buttonRow}>
              <TouchableOpacity
                style={styles.secondary}
                onPress={() => void Linking.openURL(KROGER_DEVELOPER_URL)}
                accessibilityRole="link"
                accessibilityLabel="Open developer.kroger.com"
              >
                <Text style={styles.secondaryText}>Open developer.kroger.com</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.status} accessibilityLiveRegion="polite">
              {hasCredentials ? 'Client id and secret are saved on this device.' : 'No client id or secret saved yet.'}
            </Text>
            <Text style={styles.fieldLabel}>Client id</Text>
            <TextInput
              style={styles.input}
              value={clientId}
              onChangeText={setClientId}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={hasCredentials ? 'Saved (paste a new one to replace)' : 'Paste client id'}
              placeholderTextColor={colors.placeholder}
              accessibilityLabel="Kroger client id"
              textContentType="none"
            />
            <Text style={styles.fieldLabel}>Client secret</Text>
            <TextInput
              style={styles.input}
              value={clientSecret}
              onChangeText={setClientSecret}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              placeholder={hasCredentials ? 'Saved (paste a new one to replace)' : 'Paste client secret'}
              placeholderTextColor={colors.placeholder}
              accessibilityLabel="Kroger client secret"
              textContentType="none"
            />
            <TouchableOpacity
              style={[styles.primary, { backgroundColor: accent }, busy !== null && styles.dim]}
              onPress={save}
              disabled={busy !== null}
              accessibilityRole="button"
              accessibilityLabel="Save credentials"
            >
              <Text style={styles.primaryText}>Save credentials</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>2. Connect</Text>
            <Text style={styles.status} accessibilityLiveRegion="polite">
              {connected ? 'Connected to Kroger.' : 'Not connected.'}
            </Text>
            <Text style={styles.hint}>Kroger's own sign-in page opens. The app never sees your Kroger password.</Text>
            <TouchableOpacity
              style={[styles.primary, { backgroundColor: accent }, (!hasCredentials || busy !== null) && styles.dim]}
              onPress={connect}
              disabled={!hasCredentials || busy !== null}
              accessibilityRole="button"
              accessibilityLabel={connected ? 'Connect to Kroger again' : 'Connect to Kroger'}
              accessibilityState={{ disabled: !hasCredentials || busy !== null, busy: busy === 'connect' }}
            >
              {busy === 'connect' ? (
                <ActivityIndicator color={colors.textOnAccent} />
              ) : (
                <Text style={styles.primaryText}>{connected ? 'Connect again' : 'Connect to Kroger'}</Text>
              )}
            </TouchableOpacity>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>3. Your store</Text>
            <Text style={styles.status} accessibilityLiveRegion="polite">
              {store ? store.name : 'No store chosen.'}
            </Text>
            <Text style={styles.hint}>Enter a ZIP code to see nearby stores. The ZIP code is used for this search only and is not saved.</Text>
            <View style={styles.zipRow}>
              <TextInput
                style={[styles.input, styles.zipInput]}
                value={zip}
                onChangeText={setZip}
                keyboardType="number-pad"
                maxLength={10}
                placeholder="ZIP code"
                placeholderTextColor={colors.placeholder}
                accessibilityLabel="ZIP code"
                onSubmitEditing={findStores}
                returnKeyType="search"
              />
              <TouchableOpacity
                style={[styles.primary, styles.zipButton, { backgroundColor: accent }, (!connected || busy !== null) && styles.dim]}
                onPress={findStores}
                disabled={!connected || busy !== null}
                accessibilityRole="button"
                accessibilityLabel="Choose store"
                accessibilityState={{ disabled: !connected || busy !== null, busy: busy === 'stores' }}
              >
                {busy === 'stores' ? <ActivityIndicator color={colors.textOnAccent} /> : <Text style={styles.primaryText}>Choose store</Text>}
              </TouchableOpacity>
            </View>
            {choices?.map((s) => (
              <TouchableOpacity
                key={s.locationId}
                style={styles.storeRow}
                onPress={() => void choose(s)}
                accessibilityRole="button"
                accessibilityLabel={`Use ${s.name}. ${s.addressLine}`}
              >
                <Text style={styles.storeName}>{s.name}</Text>
                {s.addressLine ? <Text style={styles.hint}>{s.addressLine}</Text> : null}
              </TouchableOpacity>
            ))}
          </View>
        </>
      ) : (
        <Text style={styles.notice}>
          Kroger grocery cart is turned off in Labs, but your Kroger details are still saved on this device. Disconnect removes them. Turn Labs back on to
          connect or choose a store.
        </Text>
      )}

      {message ? (
        <Text style={styles.message} accessibilityLiveRegion="polite" accessibilityRole="alert">
          {message}
        </Text>
      ) : null}

      {hasCredentials || connected || store ? (
        <TouchableOpacity style={styles.danger} onPress={disconnect} accessibilityRole="button" accessibilityLabel="Disconnect from Kroger">
          <Text style={styles.dangerText}>Disconnect</Text>
        </TouchableOpacity>
      ) : null}
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    wait: { alignItems: 'center', justifyContent: 'center' },
    content: { paddingVertical: 20, paddingBottom: 40 },
    notice: { fontSize: 14, color: colors.textSecondary, marginBottom: 12 },
    section: { backgroundColor: colors.surface, borderRadius: 12, padding: 16, marginBottom: 16 },
    sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, marginBottom: 8 },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 4, marginBottom: 8 },
    mono: { fontSize: 14, color: colors.textPrimary, marginBottom: 8, fontVariant: ['tabular-nums'] },
    status: { fontSize: 15, fontWeight: '500', color: colors.textPrimary, marginVertical: 6 },
    fieldLabel: { fontSize: 14, fontWeight: '600', color: colors.textSecondary, marginTop: 8, marginBottom: 4 },
    input: {
      minHeight: MIN_TAP_TARGET,
      borderWidth: 1,
      borderColor: colors.borderInput,
      borderRadius: 10,
      paddingHorizontal: 12,
      fontSize: 16,
      color: colors.textPrimary,
      backgroundColor: colors.background,
    },
    buttonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
    primary: { minHeight: MIN_TAP_TARGET, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginTop: 12 },
    primaryText: { color: colors.textOnAccent, fontSize: 16, fontWeight: '600' },
    secondary: { minHeight: MIN_TAP_TARGET, borderRadius: 10, justifyContent: 'center', paddingHorizontal: 12, backgroundColor: colors.surfaceSecondary },
    secondaryText: { color: colors.textPrimary, fontSize: 14, fontWeight: '600' },
    dim: { opacity: 0.5 },
    zipRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
    zipInput: { flex: 1 },
    zipButton: { marginTop: 0 },
    storeRow: {
      minHeight: MIN_TAP_TARGET,
      justifyContent: 'center',
      paddingVertical: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    storeName: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    message: { fontSize: 14, color: colors.textPrimary, backgroundColor: colors.surfaceSecondary, padding: 12, borderRadius: 10, marginBottom: 16 },
    danger: { minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    dangerText: { fontSize: 16, fontWeight: '600', color: colors.dangerText },
  })
