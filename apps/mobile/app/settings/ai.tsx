import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, AppState, Linking, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { AiConsentSheet } from '../../components/ai/AiConsentSheet'
import { aiGuard, aiKeys } from '../../components/ai/aiRuntime'
import { ModelPicker, ProviderPicker } from '../../components/ai/ProviderPicker'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { Text, TextInput } from '../../components/ui/Text'
import { useAdminGate } from '../../hooks/useAdminGate'
import { useAiParent } from '../../hooks/useAiParent'
import { PROVIDERS } from '../../lib/ai/providers'
import {
  giveAiConsent,
  isAiLabsOn,
  readAiConsent,
  readAiModel,
  readAiProvider,
  readAiUsage,
  setAiModel,
  setAiProvider,
  withdrawAiConsent,
  type AiUsageMonth,
} from '../../lib/ai/settings'
import { aiSections, aiSettingsVisible, consentState, testMessage, type ConsentState } from '../../lib/ai/setup'
import type { ModelInfo, ProviderId } from '../../lib/ai/types'
import { getDb } from '../../lib/db/client'
import { logError } from '../../lib/logger'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'

interface Saved {
  labsOn: boolean
  provider: ProviderId
  consent: ConsentState
  /** The last four characters, or null when no key is saved. */
  keyEnd: string | null
  /** The Keychain could not be read, so nobody knows whether there is a key. */
  keyProblem: string | null
  model: ModelInfo
  usage: AiUsageMonth
}

/** The part of the page a message belongs to. It is shown there, next to the button that was tapped. */
type Part = 'consent' | 'key' | 'model'

const number = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ',')

/**
 * Settings > Tasks & meals > AI with your own key (Labs; docs/specs/recipe-ideas.md, 5.7, 7 and 9). A parent reads
 * what is sent and agrees, pastes a key, picks a model and tests both. The guard sends nothing before that.
 *
 * The pasted key is only in the state of this screen until Save, and goes from there straight to the Keychain. It is
 * never handed to React Query, which keeps the variables of a mutation in memory (ai-screen-source.test.ts).
 */
export default function AiSettingsScreen() {
  const router = useRouter()
  const { allowed } = useAdminGate('AI settings')
  const parent = useAiParent()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')

  const [saved, setSaved] = useState<Saved | null>(null)
  const [pasted, setPasted] = useState('')
  const [models, setModels] = useState<ModelInfo[] | null>(null)
  const [busy, setBusy] = useState<null | 'save' | 'test'>(null)
  const [message, setMessage] = useState<{ part: Part; text: string } | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const testing = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    const d = await getDb()
    const provider = await readAiProvider(d)
    const key = await aiKeys.lastFour(provider)
    setSaved({
      labsOn: await isAiLabsOn(d),
      provider,
      consent: consentState(await readAiConsent(d), provider),
      keyEnd: key.ok ? key.value : null,
      keyProblem: key.ok ? null : key.message,
      model: await readAiModel(d, provider),
      usage: await readAiUsage(d, new Date()),
    })
  }, [])

  useFocusEffect(
    useCallback(() => {
      refresh().catch((err) => logError('ai-settings', err))
      return () => {
        setPasted('')
        testing.current?.abort()
      }
    }, [refresh])
  )

  // The field shows dots only. A key that was pasted and not saved is also dropped when the app is left.
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'background') setPasted('')
    })
    return () => listener.remove()
  }, [])

  // With Labs off and no key this screen is not in the menu; an old link leaves. While the Keychain cannot be
  // read, it stays, because there may be a key to remove.
  useEffect(() => {
    if (!saved || aiSettingsVisible({ os: Platform.OS, labsOn: saved.labsOn, hasKey: saved.keyEnd !== null || saved.keyProblem !== null })) return
    if (router.canGoBack()) router.back()
    else router.replace('/(tabs)/more' as never)
  }, [saved, router])

  /** Runs one change after the check, tells about a failure, and reads everything again. An empty text leaves the message as it is. */
  const change = async (part: Part, check: Promise<boolean>, action: () => Promise<string>) => {
    if (!(await check)) return
    try {
      const text = await action()
      if (text) setMessage({ part, text })
    } catch (err) {
      logError('ai-settings', err)
      setMessage({ part, text: 'Something went wrong. Please try again.' })
    }
    await refresh().catch((err) => logError('ai-settings', err))
  }

  if (!allowed || !saved) return <View style={[styles.container, styles.wait]}>{allowed ? <ActivityIndicator color={accent} /> : null}</View>

  const { provider, model, usage } = saved
  const info = PROVIDERS[provider]
  const agreed = saved.consent === 'given'
  const open = (url: string) => void Linking.openURL(url).catch((err) => logError('ai-settings', err))

  const agree = () =>
    void change('consent', parent.setUp(`PIN to agree to send data to ${info.company}`), async () => {
      await giveAiConsent(await getDb(), provider, new Date())
      return 'Saved. You can withdraw your consent here at any time.'
    })

  const removeKey = async (): Promise<string> => {
    // The Keychain does not tell the guard of a change, so a running request is stopped here.
    aiGuard.stop()
    const removed = await aiKeys.remove(provider)
    setModels(null)
    return removed.ok ? 'The key is removed from this device. It still works elsewhere until you delete it in the Claude Console.' : removed.message
  }

  const withdraw = async () => {
    if (!(await parent.takeBack('PIN to withdraw your consent'))) return
    const now = (alsoKey: boolean) =>
      void change('consent', Promise.resolve(true), async () => {
        await withdrawAiConsent(await getDb())
        return alsoKey ? `Your consent is withdrawn. ${await removeKey()}` : 'Your consent is withdrawn. Nothing is sent any more.'
      })
    Alert.alert(
      'Withdraw your consent?',
      `OpenSlate then sends nothing to ${info.company} any more, and a running request is stopped. What was already sent stays with ${info.company} under its own rules.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: saved.keyEnd ? 'Withdraw, keep the key' : 'Withdraw', onPress: () => now(false) },
        ...(saved.keyEnd ? [{ text: 'Withdraw and remove the key', style: 'destructive' as const, onPress: () => now(true) }] : []),
      ]
    )
  }

  const askRemoveKey = async () => {
    if (!(await parent.takeBack('PIN to remove the key'))) return
    Alert.alert('Remove the key?', `The key for ${info.company} is deleted from this device.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove key', style: 'destructive', onPress: () => void change('key', Promise.resolve(true), removeKey) },
    ])
  }

  const saveKey = () =>
    void change('key', parent.setUp('PIN to save the key'), async () => {
      setBusy('save')
      try {
        const result = await aiKeys.save(provider, pasted)
        if (!result.ok) return result.code === 'key_refused' ? 'This does not look like an API key. Copy the whole key and paste it again.' : result.message
        setModels(null)
        return 'The key is saved on this device.'
      } finally {
        // Also after a failure: a key does not stay in a field that nobody can read.
        setPasted('')
        setBusy(null)
      }
    })

  const test = () =>
    void change('model', parent.request('PIN to test the key'), async () => {
      const cancel = new AbortController()
      testing.current = cancel
      setBusy('test')
      setMessage(null)
      try {
        const result = await aiGuard.listModels(provider, cancel.signal)
        if (result.ok) setModels(result.value)
        // What stopped the test says it better: Withdraw consent and Remove key have a message of their own.
        return cancel.signal.aborted || result.ok || result.code !== 'cancelled' ? testMessage(result, model).text : ''
      } finally {
        testing.current = null
        setBusy(null)
      }
    })

  const chooseModel = (next: ModelInfo) =>
    void change('model', parent.setUp('PIN to choose the model'), async () => {
      await setAiModel(await getDb(), provider, next)
      return `${next.name} is chosen.`
    })

  const chooseProvider = (next: ProviderId) =>
    void change('consent', parent.setUp('PIN to change the provider'), async () => {
      await setAiProvider(await getDb(), next)
      setModels(null)
      return `${PROVIDERS[next].company} is chosen. Read what is sent, and agree again.`
    })

  const button = (label: string, onPress: () => void, look: 'primary' | 'secondary' | 'danger', disabled = false) => (
    <TouchableOpacity
      style={[look === 'primary' ? [styles.primary, { backgroundColor: accent }] : look === 'secondary' ? styles.secondary : styles.danger, disabled && styles.dim]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
    >
      <Text style={look === 'primary' ? styles.primaryText : look === 'secondary' ? styles.secondaryText : styles.dangerText}>{label}</Text>
    </TouchableOpacity>
  )
  const link = (label: string, url: string) => (
    <TouchableOpacity style={styles.link} onPress={() => open(url)} accessibilityRole="link" accessibilityLabel={label} accessibilityHint="Opens in your browser">
      <Text style={[styles.linkText, { color: accent }]}>{label}</Text>
    </TouchableOpacity>
  )
  const status = (text: string) => <Text style={styles.status}>{text}</Text>
  const keyStatus = saved.keyProblem ?? (saved.keyEnd ? `A key that ends in ${saved.keyEnd} is saved on this device.` : 'No key is saved on this device.')
  const messageIn = (part: Part) =>
    message?.part === part ? (
      <Text style={styles.message} accessibilityLiveRegion="polite" accessibilityRole="alert">
        {message.text}
      </Text>
    ) : null

  if (aiSections({ labsOn: saved.labsOn }) === 'remove_only') {
    return (
      <ScrollView style={styles.container} contentContainerStyle={[styles.content, contentStyle]}>
        <Text style={styles.notice}>
          AI with your own key is turned off in Labs, so nothing is sent. Your key is still saved on this device. Remove it here, or turn Labs back on to use it.
        </Text>
        <View style={styles.section}>
          {status(keyStatus)}
          {messageIn('key')}
          {button('Remove key', () => void askRemoveKey(), 'danger')}
        </View>
      </ScrollView>
    )
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, contentStyle]} keyboardShouldPersistTaps="handled">
      <Text style={styles.notice}>
        Experimental. You use your own API key, and the provider bills you. In this version you can set up and test the key. The features that use it come later.
      </Text>

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          1. Provider and consent
        </Text>
        <ProviderPicker provider={provider} disabled={busy !== null} onChoose={chooseProvider} />
        {status(
          agreed
            ? `You agreed to send recipe data to ${info.company}.`
            : saved.consent === 'outdated'
              ? 'What is sent has changed since you agreed. Nothing is sent until you agree again.'
              : 'Nothing is sent until you have read what is sent and agreed.'
        )}
        {messageIn('consent')}
        {button(agreed ? 'Read what is sent' : 'Read and agree', () => setSheetOpen(true), agreed ? 'secondary' : 'primary')}
        {saved.consent === 'none' ? null : button('Withdraw consent', () => void withdraw(), 'danger')}
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          2. Your key
        </Text>
        {info.keyHelp.map((p) => (
          <Text key={p} style={styles.hint}>
            {p}
          </Text>
        ))}
        {link('Open platform.claude.com', info.keysUrl)}
        {status(keyStatus)}
        {messageIn('key')}
        <TextInput
          style={styles.input}
          value={pasted}
          onChangeText={setPasted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          spellCheck={false}
          textContentType="none"
          placeholder={saved.keyEnd ? 'Paste a new key to replace it' : 'Paste your API key'}
          placeholderTextColor={colors.placeholder}
          accessibilityLabel="API key"
        />
        {button('Save key', saveKey, 'primary', busy !== null || pasted.trim() === '')}
        {saved.keyEnd || saved.keyProblem ? button('Remove key', () => void askRemoveKey(), 'danger') : null}
        <Text style={styles.hint}>The key is kept in the iOS Keychain of this device only. It is in no backup, and other devices of your household do not get it.</Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          3. Model and test
        </Text>
        <Text style={styles.hint}>
          {`The test asks ${info.company} which models your key can use. It is free and sends only the key. The list of models appears here after it.`}
        </Text>
        {busy === 'test' ? (
          <View style={styles.running}>
            <ActivityIndicator color={accent} />
            <Text style={styles.runningText}>{`Asking ${info.company}...`}</Text>
            {button('Cancel', () => testing.current?.abort(), 'secondary')}
          </View>
        ) : (
          button('Test key and show models', test, 'primary', busy !== null || !agreed || !saved.keyEnd)
        )}
        {messageIn('model')}
        {!agreed || !saved.keyEnd ? <Text style={styles.hint}>First agree and save a key.</Text> : null}
        <ModelPicker provider={provider} models={models} chosen={model} disabled={busy !== null} onChoose={chooseModel} />
        {link(`Prices of ${info.company}`, info.pricesUrl)}
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          This month
        </Text>
        {status(
          usage.requests === 0
            ? 'No request this month.'
            : `${number(usage.requests)} ${usage.requests === 1 ? 'request' : 'requests'}. ${number(usage.inputTokens)} tokens sent, ${number(usage.outputTokens)} received.`
        )}
        <Text style={styles.hint}>
          {`Counted on this device from what ${info.company} reported. A request that was cancelled or took too long can cost more than is shown here. Tests are free and not counted.`}
        </Text>
      </View>

      <AiConsentSheet visible={sheetOpen} provider={provider} onAgree={agree} onClose={() => setSheetOpen(false)} />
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
    status: { fontSize: 15, fontWeight: '500', color: colors.textPrimary, marginVertical: 8 },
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
    primary: { minHeight: MIN_TAP_TARGET, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginTop: 12 },
    primaryText: { fontSize: 16, fontWeight: '600', color: colors.textOnAccent },
    secondary: {
      minHeight: MIN_TAP_TARGET,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
      marginTop: 12,
      backgroundColor: colors.surfaceSecondary,
    },
    secondaryText: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    danger: { minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
    dangerText: { fontSize: 16, fontWeight: '600', color: colors.dangerText },
    dim: { opacity: 0.5 },
    link: { minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    linkText: { fontSize: 15, fontWeight: '600' },
    running: { gap: 8, marginTop: 12 },
    runningText: { fontSize: 15, color: colors.textPrimary, textAlign: 'center' },
    message: { fontSize: 14, color: colors.textPrimary, backgroundColor: colors.surfaceSecondary, padding: 12, borderRadius: 10, marginVertical: 8 },
  })
