import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AccessibilityInfo, ActivityIndicator, Alert, AppState, Linking, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { AiConsentSheet } from '../../components/ai/AiConsentSheet'
import { aiGuard, aiKeys, changeAiProvider, removeAiKey, removeAiKeys, savedAiKeys, saveAiAddress, saveAiKey } from '../../components/ai/aiRuntime'
import { OwnAddressField } from '../../components/ai/OwnAddressField'
import { ModelPicker, ProviderPicker } from '../../components/ai/ProviderPicker'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { Text, TextInput } from '../../components/ui/Text'
import { useAdminGate } from '../../hooks/useAdminGate'
import { useAiParent } from '../../hooks/useAiParent'
import { ADDRESS_PROBLEMS, readAddress } from '../../lib/ai/address'
import { aiInThisBuild } from '../../lib/ai/build'
import { infoOf, PROVIDER_LABELS } from '../../lib/ai/providers'
import {
  giveAiConsent,
  isAiLabsOn,
  readAiConsent,
  readAiModel,
  readAiProvider,
  readAiReceiver,
  readAiUsage,
  setAiModel,
  withdrawAiConsent,
  type AiUsageMonth,
} from '../../lib/ai/settings'
import { aiSections, aiSettingsVisible, consentState, needsKey, testMessage, type ConsentState } from '../../lib/ai/setup'
import { providerOf, sameReceiver, type ConsentKind, type ModelInfo, type ProviderId, type Receiver } from '../../lib/ai/types'
import { getDb } from '../../lib/db/client'
import { logError } from '../../lib/logger'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'

interface Saved {
  labsOn: boolean
  provider: ProviderId
  /** Who gets the requests. Null while an own address is chosen and none is saved. */
  to: Receiver | null
  consent: ConsentState
  /** The consent for documents, which is given in the event import. */
  documents: ConsentState
  /** The last four characters, none of a very short key, or null when no key is saved. */
  keyEnd: string | null
  /** With Labs off: every provider that still has a key here. */
  leftKeys: ReadonlyArray<{ provider: ProviderId; end: string }>
  /** The Keychain could not be read, so nobody knows whether there is a key. */
  keyProblem: string | null
  /** Null while none is chosen for an own address. */
  model: ModelInfo | null
  usage: AiUsageMonth
}

/** The part of the page a message belongs to. It is shown there, next to the button that was tapped. */
type Part = 'address' | 'consent' | 'key' | 'model'

/** What came of a tap. `ok` picks the picture; the words say it too. */
interface Said {
  ok: boolean
  text: string
}
const done = (text: string): Said => ({ ok: true, text })
const problem = (text: string): Said => ({ ok: false, text })

const keyLine = (end: string | null) => (end === null ? 'No key is saved.' : end === '' ? 'A key is saved.' : `A key that ends in ${end} is saved.`)
const SAVE_ADDRESS_FIRST = 'Save the address first.'
const number = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ',')

/**
 * Settings > Tasks & meals > AI with your own key (Labs; docs/specs/recipe-ideas.md, 5.7, 7 and 9). A parent reads
 * what is sent and agrees, pastes a key, picks a model and tests both. The guard sends nothing before that. In place of
 * a company it can be an address of the family's own, which may work without a key.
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
  const [message, setMessage] = useState<(Said & { part: Part }) | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  /** What the sheet is about. It stays while the sheet slides away. */
  const [sheetKind, setSheetKind] = useState<ConsentKind>('recipes')
  const openSheet = (kind: ConsentKind) => {
    setSheetKind(kind)
    setSheetOpen(true)
  }
  /** The test that was started last, from the tap on, so that a second tap finds it before anything is drawn. */
  const testing = useRef<AbortController | null>(null)
  const saving = useRef(false)
  /** What stands in the address field, or null while it shows the saved address. */
  const [typedAddress, setTypedAddress] = useState<string | null>(null)
  /** The same without waiting for the screen to be drawn, for a tap that is already on its way. */
  const typedNow = useRef<string | null>(null)
  const typeAddress = (text: string | null) => {
    typedNow.current = text
    setTypedAddress(text)
  }
  const focused = useRef(false)

  const refresh = useCallback(async () => {
    const d = await getDb()
    const provider = await readAiProvider(d)
    const labsOn = await isAiLabsOn(d)
    const to = await readAiReceiver(d)
    const consent = await readAiConsent(d)
    // With Labs off the Keychain is read only when there may be a key to remove, of any provider.
    const left = labsOn ? { ok: true as const, value: [] } : await savedAiKeys()
    const key = !left.ok ? left : labsOn ? await aiKeys.lastFour(to ?? 'compatible') : { ok: true as const, value: left.value[0]?.end ?? null }
    setSaved({
      labsOn,
      provider,
      to,
      leftKeys: left.ok ? left.value : [],
      consent: consentState(consent, to),
      documents: consentState(consent, to, 'documents'),
      keyEnd: key.ok ? key.value : null,
      keyProblem: key.ok ? null : key.message,
      model: to && (await readAiModel(d, to)),
      usage: await readAiUsage(d, new Date()),
    })
  }, [])

  useFocusEffect(
    useCallback(() => {
      focused.current = true
      refresh().catch((err) => logError('ai-settings', err))
      return () => {
        focused.current = false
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

  /** Shows what came of a tap, and reads it out while the page is open. On Android the live region does that. */
  const say = (part: Part, said: Said) => {
    setMessage({ part, ...said })
    if (focused.current && Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(said.text)
  }

  /**
   * Runs one change after the check, tells what came of it, and reads everything again. Without anything to tell the
   * message stays as it is. Gives back whether the check let it through.
   */
  const change = async (part: Part, check: Promise<boolean>, action: () => Promise<Said | null>): Promise<boolean> => {
    if (!(await check)) return false
    try {
      const said = await action()
      if (said) say(part, said)
    } catch (err) {
      logError('ai-settings', err)
      say(part, problem('Something went wrong. Please try again.'))
    }
    await refresh().catch((err) => logError('ai-settings', err))
    return true
  }

  if (!allowed || !saved) return <View style={[styles.container, styles.wait]}>{allowed ? <ActivityIndicator color={accent} /> : null}</View>

  const { provider, to, model, usage } = saved
  const info = infoOf(to)
  const own = provider === 'compatible'
  const address = typeof to === 'string' ? null : to
  const isUnsaved = (text: string | null) => own && text !== null && text.trim() !== (address?.base ?? '')
  const unsaved = isUnsaved(typedAddress)
  const agreed = saved.consent === 'given'
  const hasKey = saved.keyEnd !== null
  const canTest = to !== null && !unsaved && agreed && (hasKey || !needsKey(to))
  const open = (url: string) => void Linking.openURL(url).catch((err) => logError('ai-settings', err))

  /**
   * Why nothing may be saved for this receiver, sent to it or agreed for it now, or null. A key or a consent that is meant
   * for an address in the field must not go to the saved one. The buttons are off then too. This is asked at the tap and
   * again right before the action, because the text and the settings can change while the PIN is asked for.
   */
  const notForThis = async (): Promise<Said | null> => {
    const same = to !== null && sameReceiver(await readAiReceiver(await getDb()), to)
    if (isUnsaved(typedNow.current)) return problem(SAVE_ADDRESS_FIRST)
    return same ? null : problem('The settings have changed. Please try again.')
  }
  /** The part for the moment of the tap. */
  const stopped = (part: Part) => {
    if (!isUnsaved(typedNow.current)) return false
    say(part, problem(SAVE_ADDRESS_FIRST))
    return true
  }

  const agree = () =>
    to !== null &&
    !stopped('consent') &&
    void change('consent', parent.setUp(`PIN to agree to send data to ${info.company}`), async () => {
      const no = await notForThis()
      if (no) return no
      await giveAiConsent(await getDb(), to, new Date(), sheetKind)
      return done('Saved. You can withdraw your consent here at any time.')
    })

  /** With Labs off there is one button for the keys of every provider. */
  const leftNames = saved.leftKeys.map((k) => PROVIDER_LABELS[k.provider].label)
  const removeKey = async (): Promise<Said> => {
    const removed = saved.labsOn ? await removeAiKey(provider) : await removeAiKeys(saved.leftKeys.map((k) => k.provider))
    setModels(null)
    if (!removed.ok) return problem(removed.message)
    if (leftNames.length > 1) return done('The keys are removed from this device. They still work elsewhere until you delete them where you got them.')
    const { keyEndsAt } = saved.labsOn ? info : infoOf(saved.leftKeys[0]?.provider === 'compatible' ? null : (saved.leftKeys[0]?.provider ?? null))
    return done(`The key is removed from this device. It still works elsewhere until you delete it ${keyEndsAt}.`)
  }

  const withdraw = async () => {
    if (!(await parent.takeBack('PIN to withdraw your consent'))) return
    const now = (alsoKey: boolean) =>
      void change('consent', Promise.resolve(true), async () => {
        await withdrawAiConsent(await getDb())
        if (!alsoKey) return done('Your consent is withdrawn.')
        const key = await removeKey()
        return { ok: key.ok, text: `Your consent is withdrawn. ${key.text}` }
      })
    Alert.alert(
      'Withdraw your consent?',
      `A running request is stopped. What was already sent stays with ${info.company} under its own rules.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: hasKey ? 'Withdraw, keep the key' : 'Withdraw', onPress: () => now(false) },
        ...(hasKey ? [{ text: 'Withdraw and remove the key', style: 'destructive' as const, onPress: () => now(true) }] : []),
      ]
    )
  }

  const askRemoveKey = async () => {
    if (!(await parent.takeBack('PIN to remove the key'))) return
    const names = saved.labsOn ? info.company : leftNames.join(' and ')
    Alert.alert(leftNames.length > 1 ? 'Remove the keys?' : 'Remove the key?', `The ${leftNames.length > 1 ? 'keys' : 'key'} for ${names || 'AI'} ${leftNames.length > 1 ? 'are' : 'is'} deleted from this device.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: leftNames.length > 1 ? 'Remove keys' : 'Remove key', style: 'destructive', onPress: () => void change('key', Promise.resolve(true), removeKey) },
    ])
  }

  const saveKey = async () => {
    // A second tap would be refused by the PIN pad of the first one, and that would empty the field too early.
    if (saving.current || !to || stopped('key')) return
    saving.current = true
    try {
      const allowed = await change('key', parent.setUp('PIN to save the key'), async () => {
        setBusy('save')
        try {
          const no = await notForThis()
          if (no) return no
          const result = await saveAiKey(to, pasted)
          if (!result.ok) return problem(result.code === 'key_refused' ? 'This does not look like an API key. Copy the whole key and paste it again.' : result.message)
          setModels(null)
          return done('The key is saved.')
        } finally {
          // Also after a failure: a key does not stay in a field that nobody can read.
          setPasted('')
          setBusy(null)
        }
      })
      if (!allowed) setPasted('')
    } finally {
      saving.current = false
    }
  }

  const test = async () => {
    if (testing.current || !to || stopped('model')) return
    const cancel = new AbortController()
    testing.current = cancel
    try {
      await change('model', parent.request(own ? 'PIN to test the connection' : 'PIN to test the key'), async () => {
        setBusy('test')
        setMessage(null)
        try {
          const no = await notForThis()
          if (no) return no
          const result = await aiGuard.listModels(to, cancel.signal)
          if (result.ok) setModels(result.value)
          const { works, text } = testMessage(result, model, to)
          // What stopped the test says it better: Withdraw consent and Remove key have a message of their own.
          return cancel.signal.aborted || result.ok || result.code !== 'cancelled' ? { ok: works, text } : null
        } finally {
          setBusy(null)
        }
      })
    } finally {
      if (testing.current === cancel) testing.current = null
    }
  }

  const chooseModel = (next: ModelInfo) =>
    void change('model', parent.setUp('PIN to choose the model'), async () => {
      if (to) await setAiModel(await getDb(), providerOf(to), next)
      return done(`${next.name} is chosen.`)
    })

  const chooseProvider = (next: ProviderId) =>
    void change('consent', parent.setUp('PIN to change the provider'), async () => {
      await changeAiProvider(next)
      setModels(null)
      setPasted('')
      typeAddress(null)
      return done(next === 'compatible' ? 'Own address is chosen. Save the address, then read what is sent and agree.' : `${infoOf(next).company} is chosen. Read what is sent, and agree again.`)
    })

  /** The PIN is asked for only when the address can be used. Another host means another consent and another key. */
  const saveAddress = async (typed: string) => {
    const read = readAddress(typed)
    if (!read.ok) return say('address', problem(ADDRESS_PROBLEMS[read.problem]))
    const sameAddress = address?.base === read.address.base
    const sameHost = address?.origin === read.address.origin
    let stored = false
    await change('address', parent.setUp('PIN to save the address'), async () => {
      const result = await saveAiAddress(read.address)
      setModels(null)
      setPasted('')
      if (!result.ok) return problem(`The address was not changed. ${result.message}`)
      stored = true
      return done(sameAddress ? 'The address is saved.' : sameHost ? 'The address is saved. Choose the model again.' : 'The address is saved. Now read what is sent and agree.')
    })
    // Only now, when the screen has read the new address: until then the field differs from the old one and nothing can be done with that.
    if (stored) typeAddress(null)
  }
  const removeAddress = async () => {
    if (!(await parent.takeBack('PIN to remove the address'))) return
    Alert.alert('Remove the address?', 'Its key, its model and your consent go with it.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove address',
        style: 'destructive',
        onPress: () =>
          void change('address', Promise.resolve(true), async () => {
            const result = await saveAiAddress(null)
            setModels(null)
            if (result.ok) typeAddress(null)
            return result.ok ? done('The address is removed.') : problem(`The address was not removed. ${result.message}`)
          }),
      },
    ])
  }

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
  const saveFirst = unsaved ? <Text style={styles.hint}>{SAVE_ADDRESS_FIRST}</Text> : null
  const status = (text: string) => <Text style={styles.status}>{text}</Text>
  const keyStatus = saved.keyProblem ?? keyLine(saved.keyEnd)
  const messageIn = (part: Part) =>
    message?.part === part ? (
      <View style={styles.message} accessible accessibilityLiveRegion="polite" accessibilityRole="alert" accessibilityLabel={message.text}>
        <Ionicons name={message.ok ? 'checkmark-circle' : 'alert-circle'} size={20} color={message.ok ? colors.successText : colors.dangerText} />
        <Text style={styles.messageText}>{message.text}</Text>
      </View>
    ) : null

  if (aiSections({ labsOn: saved.labsOn }) === 'remove_only') {
    return (
      <ScrollView style={styles.container} contentContainerStyle={[styles.content, contentStyle]}>
        <Text style={styles.notice}>
          {aiInThisBuild()
            ? leftNames.length > 1
              ? 'AI with your own key is turned off in Labs. Your keys are still saved. Remove them here, or turn Labs back on to use them.'
              : 'AI with your own key is turned off in Labs. Your key is still saved. Remove it here, or turn Labs back on to use it.'
            : 'This version of OpenSlate has no AI. A key from another version is still saved. You can remove it here.'}
        </Text>
        <View style={styles.section}>
          {leftNames.length > 1
            ? saved.leftKeys.map((k) => <React.Fragment key={k.provider}>{status(`${PROVIDER_LABELS[k.provider].label}: ${keyLine(k.end)}`)}</React.Fragment>)
            : status(keyStatus)}
          {messageIn('key')}
          {button(leftNames.length > 1 ? 'Remove keys' : 'Remove key', () => void askRemoveKey(), 'danger')}
        </View>
      </ScrollView>
    )
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, contentStyle]} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Text style={styles.notice}>
        {`Experimental. You use your own API key or an address of your own. ${info.bills} `}
        Plan my week can then ask AI to change a plan, and Import events can read a document. To let it write new recipes too, choose it in Settings, Recipe ideas.
      </Text>

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          1. Provider and consent
        </Text>
        <ProviderPicker provider={provider} disabled={busy !== null} onChoose={chooseProvider} />
        {own ? (
          <OwnAddressField
            saved={address}
            typed={typedAddress ?? address?.base ?? ''}
            unsaved={unsaved}
            disabled={busy !== null}
            onType={typeAddress}
            onSave={(typed) => void saveAddress(typed)}
            onRemove={() => void removeAddress()}
          />
        ) : null}
        {messageIn('address')}
        {status(
          agreed
            ? `You agreed to send recipe data to ${info.company}.`
            : saved.consent === 'outdated'
              ? 'What is sent has changed since you agreed. Read it and agree again.'
              : 'You have not agreed yet.'
        )}
        {messageIn('consent')}
        {button(agreed ? 'Read what is sent' : 'Read and agree', () => openSheet('recipes'), agreed ? 'secondary' : 'primary', to === null || unsaved)}
        {saveFirst}
        {saved.documents === 'given' ? (
          <>
            {status(`You agreed to send documents to ${info.company}.`)}
            {button('Read what is sent of documents', () => openSheet('documents'), 'secondary', unsaved)}
          </>
        ) : null}
        {saved.consent === 'none' && saved.documents === 'none' ? null : button('Withdraw consent', () => void withdraw(), 'danger')}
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
        {info.links ? link(info.links.keys.label, info.links.keys.url) : null}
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
          placeholder={hasKey ? 'Paste a new key to replace it' : 'Paste your API key'}
          placeholderTextColor={colors.placeholder}
          accessibilityLabel="API key"
        />
        <Text style={styles.hint}>After you paste the key, it stays on the clipboard until you copy something else.</Text>
        {button('Save key', () => void saveKey(), 'primary', busy !== null || to === null || unsaved || pasted.trim() === '')}
        {saveFirst}
        {hasKey || saved.keyProblem ? button('Remove key', () => void askRemoveKey(), 'danger') : null}
        <Text style={styles.hint}>This key is for this device only.</Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          3. Model and test
        </Text>
        <Text style={styles.hint}>
          {own
            ? `The test asks ${info.company} for its list of models. It is free. When there is no list, type the name of the model.`
            : `The test asks ${info.company} which models your key can use. It is free. The list of models appears here after it.`}
        </Text>
        {address?.local ? <Text style={styles.hint}>iOS asks once whether OpenSlate may find devices on your network. Allow it, then test again.</Text> : null}
        {busy === 'test' ? (
          <View style={styles.running}>
            <ActivityIndicator color={accent} />
            <Text style={styles.runningText}>{`Asking ${info.company}...`}</Text>
            {button('Cancel', () => testing.current?.abort(), 'secondary')}
          </View>
        ) : (
          button(own ? 'Test connection and show models' : 'Test key and show models', () => void test(), 'primary', busy !== null || !canTest)
        )}
        {messageIn('model')}
        {canTest ? null : saveFirst ?? <Text style={styles.hint}>{own ? 'First save the address and agree.' : 'First agree and save a key.'}</Text>}
        {to ? <ModelPicker key={typeof to === 'string' ? to : to.base} to={to} models={models} chosen={model} disabled={busy !== null} onChoose={chooseModel} /> : null}
        {info.links ? link(`Prices of ${info.company}`, info.links.prices) : null}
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
          {`Counted on this device from what the AI provider reported${own ? ', and some report no tokens' : ''}. A request that was cancelled or took too long can cost more than is shown here. Tests are free and not counted.`}
        </Text>
      </View>

      {to ? <AiConsentSheet visible={sheetOpen} to={to} kind={sheetKind} onAgree={agree} onClose={() => setSheetOpen(false)} /> : null}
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
    message: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.surfaceSecondary, padding: 12, borderRadius: 10, marginVertical: 8 },
    messageText: { flex: 1, fontSize: 14, color: colors.textPrimary },
  })
