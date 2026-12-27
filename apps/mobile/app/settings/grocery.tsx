import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View, TouchableOpacity, StyleSheet, ScrollView, Alert, ActivityIndicator, Linking, Platform } from 'react-native'
import { Text, TextInput } from '../../components/ui/Text'
import { useFocusEffect, useRouter } from 'expo-router'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { getKrogerClient, krogerBroker, krogerFetch, krogerProjectApp, krogerStorage, openKrogerAuth, resetKrogerClient } from '../../components/grocery/krogerRuntime'
import { useAdminGate } from '../../hooks/useAdminGate'
import { getDb } from '../../lib/db/client'
import type { KrogerStore, KrogerStoreChoice } from '../../lib/grocery/kroger/client'
import { connectKroger, connectWithKroger, connectionMode, disconnectKroger, isConnected } from '../../lib/grocery/kroger/connect'
import { groceryScreenAccess, grocerySections, hasKrogerDetails } from '../../lib/grocery/kroger/availability'
import { KrogerHttpError } from '../../lib/grocery/kroger/http'
import { isKrogerLabsOn } from '../../lib/grocery/kroger/labs'
import { KROGER_DEVELOPER_URL } from '../../lib/grocery/kroger/links'
import { KROGER_REDIRECT_URI, KROGER_SCOPES } from '../../lib/grocery/kroger/oauth'
import { connectedLabel, connectionLayout, validateCredentials, validateZip } from '../../lib/grocery/kroger/settings-state'
import { CHOOSE_STORE_AGAIN_HINT } from '../../lib/grocery/kroger/links'
import { clearStore, getSavedStore, saveStore } from '../../lib/grocery/kroger/store'
import { logError } from '../../lib/logger'
import { requireAdminAccess } from '../../lib/pin-guard'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'

/**
 * More > Tasks & meals > Grocery store (Labs). When this build has the OpenSlate token server
 * (EXPO_PUBLIC_KROGER_CLIENT_ID and EXPO_PUBLIC_KROGER_BROKER_URL), the user signs in with their
 * normal Kroger account, and the own-developer-app form is folded under Advanced. Otherwise, or
 * under Advanced, the user pastes the client id and secret of their own Kroger developer app, connects (Kroger's own sign-in page opens in a system sheet), and picks a store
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
  const [mode, setMode] = useState<'byo' | 'project' | null>(null)
  const [advanced, setAdvanced] = useState<boolean | null>(null)
  const [store, setStore] = useState<KrogerStore | null>(null)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [zip, setZip] = useState('')
  const [choices, setChoices] = useState<KrogerStoreChoice[] | null>(null)
  const [busy, setBusy] = useState<null | 'save' | 'connect' | 'signin' | 'stores'>(null)
  const [message, setMessage] = useState<string | null>(null)
  const cancel = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    const d = await getDb()
    setLabsOn(await isKrogerLabsOn(d))
    const saved = await getSavedStore(d)
    setStore(saved)
    setHasDetails(await hasKrogerDetails(krogerStorage, saved))
    setConnected(await isConnected(krogerStorage, krogerProjectApp))
    setMode(await connectionMode(krogerStorage))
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

  const layout = connectionLayout({ projectConfigured: krogerProjectApp !== null, hasOwnCredentials: hasCredentials })
  // Folded unless the user opens it, or already saved their own developer app's details.
  const advancedShown = advanced ?? layout.advancedOpen
  const ownConnected = connected && mode === 'byo'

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
        // New credentials mean the old sign-in no longer matches. It goes first, so a sign-in of another
        // app (the project's, or an earlier developer app) is never left next to these credentials.
        await krogerStorage.clearTokens()
        await krogerStorage.saveCredentials(v.value)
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

  const runSignIn = () =>
    guarded('Sign in with Kroger', async () => {
      if (!krogerProjectApp || !krogerBroker) return
      setBusy('signin')
      setMessage(null)
      try {
        const r = await connectWithKroger({ storage: krogerStorage, clientId: krogerProjectApp.clientId, broker: krogerBroker, openAuth: openKrogerAuth })
        // The sign-in replaced any saved developer app details, and with them the cached app token.
        if (r.ok) resetKrogerClient()
        setMessage(r.ok ? 'Connected with your Kroger account.' : r.message)
        if (r.ok) setAdvanced(null)
        await refresh()
      } finally {
        setBusy(null)
      }
    })

  const signIn = () => {
    if (!hasCredentials) return void runSignIn()
    Alert.alert(
      'Sign in with Kroger?',
      'Once you are signed in, the client id and secret of your own Kroger developer app are removed from this device. If the sign-in does not finish, they are kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign in', onPress: () => void runSignIn() },
      ]
    )
  }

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
      // Only the id, name and chain are kept; the address was shown for choosing and is dropped.
      await saveStore(await getDb(), { locationId: s.locationId, name: s.name, chain: s.chain, chainChecked: true })
      // The ZIP is not kept.
      setZip('')
      setChoices(null)
      setMessage(`Using ${s.name}.`)
      await refresh()
    })

  const disconnect = () =>
    Alert.alert(
      'Disconnect from Kroger?',
      'This removes your Kroger sign-in, any client id and secret you saved, and your chosen store from this device. Your Kroger account is not changed.',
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

  const ownAppSections = (
    <>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{layout.signInWithKroger ? 'Your Kroger developer app' : '1. Your Kroger app'}</Text>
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
        <Text style={styles.sectionTitle}>{layout.signInWithKroger ? 'Connect with your developer app' : '2. Connect'}</Text>
        <Text style={styles.status} accessibilityLiveRegion="polite">
          {connected ? connectedLabel(mode) : 'Not connected.'}
        </Text>
        <Text style={styles.hint}>Kroger's own sign-in page opens. The app never sees your Kroger password.</Text>
        <TouchableOpacity
          style={[styles.primary, { backgroundColor: accent }, (!hasCredentials || busy !== null) && styles.dim]}
          onPress={connect}
          disabled={!hasCredentials || busy !== null}
          accessibilityRole="button"
          accessibilityLabel={ownConnected ? 'Connect to Kroger again' : 'Connect to Kroger'}
          accessibilityState={{ disabled: !hasCredentials || busy !== null, busy: busy === 'connect' }}
        >
          {busy === 'connect' ? (
            <ActivityIndicator color={colors.textOnAccent} />
          ) : (
            <Text style={styles.primaryText}>{ownConnected ? 'Connect again' : 'Connect to Kroger'}</Text>
          )}
        </TouchableOpacity>
      </View>
    </>
  )

  const storeSection = (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{layout.signInWithKroger ? '2. Your store' : '3. Your store'}</Text>
      <Text style={styles.status} accessibilityLiveRegion="polite">
        {store ? store.name : 'No store chosen.'}
      </Text>
      {store && !store.chain && !store.chainChecked ? <Text style={styles.hint}>{CHOOSE_STORE_AGAIN_HINT}</Text> : null}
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
  )

  if (!allowed || labsOn === null || hasDetails === null)
    return <View style={[styles.container, styles.wait]}>{allowed ? <ActivityIndicator color={accent} /> : null}</View>

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, contentStyle]} keyboardShouldPersistTaps="handled">
      {grocerySections({ labsOn }) === 'full' ? (
        layout.signInWithKroger ? (
          <>
            <Text style={styles.notice}>
              Send a shopping list to your Kroger cart. Sign in with your normal Kroger account. The app never checks out and never adds anything you have not
              confirmed.
            </Text>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>1. Sign in with Kroger</Text>
              <Text style={styles.status} accessibilityLiveRegion="polite">
                {connected ? connectedLabel(mode) : 'Not connected.'}
              </Text>
              <Text style={styles.hint}>
                Kroger's own sign-in page opens. The app never sees your Kroger password. The one-time sign-in code and the renewal token pass through
                OpenSlate's token server, which stores none of them. The server sees this device's IP address, and its host may keep it in request logs.
                Your list items go straight from this device to Kroger.
              </Text>
              <TouchableOpacity
                style={[styles.primary, { backgroundColor: accent }, busy !== null && styles.dim]}
                onPress={signIn}
                disabled={busy !== null}
                accessibilityRole="button"
                accessibilityLabel={mode === 'project' ? 'Sign in with Kroger again' : 'Sign in with Kroger'}
                accessibilityState={{ disabled: busy !== null, busy: busy === 'signin' }}
              >
                {busy === 'signin' ? (
                  <ActivityIndicator color={colors.textOnAccent} />
                ) : (
                  <Text style={styles.primaryText}>{mode === 'project' ? 'Sign in again' : 'Sign in with Kroger'}</Text>
                )}
              </TouchableOpacity>
            </View>

            {storeSection}

            <TouchableOpacity
              style={styles.advancedToggle}
              onPress={() => setAdvanced(!advancedShown)}
              accessibilityRole="button"
              accessibilityLabel="Advanced: use your own Kroger developer app"
              accessibilityState={{ expanded: advancedShown }}
            >
              <Text style={styles.advancedText}>
                {advancedShown ? '▾' : '▸'} Advanced: use your own Kroger developer app
              </Text>
            </TouchableOpacity>
            {advancedShown ? (
              <>
                <Text style={styles.hint}>
                  For people who registered their own app at developer.kroger.com. Your own app has its own daily limits, and the app then talks only to Kroger.
                </Text>
                {ownAppSections}
              </>
            ) : null}
          </>
        ) : (
          <>
            <Text style={styles.notice}>
              Send a shopping list to your own Kroger cart. You use a Kroger developer app that you register yourself, so no one else shares your limits or your
              credentials. The app never checks out and never adds anything you have not confirmed.
            </Text>

            {ownAppSections}

            {storeSection}
          </>
        )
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

      {hasDetails ? (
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
    advancedToggle: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', marginBottom: 8 },
    advancedText: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
    message: { fontSize: 14, color: colors.textPrimary, backgroundColor: colors.surfaceSecondary, padding: 12, borderRadius: 10, marginBottom: 16 },
    danger: { minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    dangerText: { fontSize: 16, fontWeight: '600', color: colors.dangerText },
  })
