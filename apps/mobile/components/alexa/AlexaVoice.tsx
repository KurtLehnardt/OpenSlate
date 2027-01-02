import React, { useMemo, useState, useSyncExternalStore } from 'react'
import { Alert, StyleSheet, TouchableOpacity, View } from 'react-native'
import { useUnsavedInput } from '../../hooks/useUnsavedInput'
import type { AlexaSync } from '../../lib/alexa/sync'
import { requireAdminAccess } from '../../lib/pin-guard'
import { ALEXA_CODE_PHRASE, ALEXA_VOICE_PHRASES, voiceProblem } from '../../lib/settings/alexa'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { Text, TextInput } from '../ui/Text'

/**
 * Groceries, dinner and chores with Alexa (issue #554): a parent types the code that Alexa says, and can turn it off again.
 * The page is an admin area; both steps ask for the PIN again. It says what leaves the device before the code is typed.
 */
export function AlexaVoice({ sync, host }: { sync: AlexaSync; host: string }) {
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const { connected, problem } = useSyncExternalStore(sync.state.subscribe, sync.state.get)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const digits = code.replace(/\D/g, '')
  // Nothing opens over a code that is half typed: it works for ten minutes only.
  useUnsavedInput(code !== '')

  const doIt = async (work: () => Promise<void>) => {
    if (busy || !(await requireAdminAccess('Change Alexa'))) return
    setBusy(true)
    try {
      await work()
    } finally {
      setBusy(false)
    }
  }
  const connect = () =>
    doIt(async () => {
      const wrong = await sync.connect(digits)
      if (wrong) Alert.alert('Not connected', voiceProblem(wrong, 'connect'))
      else setCode('')
    })
  const disconnect = () =>
    doIt(async () => {
      if (!(await sync.disconnect())) Alert.alert('Not turned off', 'Your server did not answer, so what it has could not be deleted. Please try again.')
    })

  if (connected === null) return null
  return (
    <View style={styles.all}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        Groceries, dinner and chores
      </Text>
      <View style={styles.card}>
        {connected ? (
          <>
            <Text style={styles.label}>Alexa is connected</Text>
            {problem ? <Text style={styles.body}>{voiceProblem(problem, 'sync')}</Text> : null}
            <TouchableOpacity style={styles.button} onPress={() => void disconnect()} disabled={busy} accessibilityRole="button" accessibilityLabel="Turn off Alexa" accessibilityState={{ disabled: busy }}>
              <Text style={[styles.buttonText, { color: colors.dangerText }]}>Turn off Alexa</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            {problem === 'refused' ? <Text style={styles.body}>{voiceProblem(problem, 'sync')}</Text> : null}
            <Text style={styles.body}>{`Say “${ALEXA_CODE_PHRASE}”, and type the code that you hear.`}</Text>
            <TextInput
              style={styles.input}
              value={code}
              onChangeText={setCode}
              editable={!busy}
              keyboardType="number-pad"
              autoComplete="off"
              maxLength={12}
              placeholder="Code"
              placeholderTextColor={colors.placeholder}
              accessibilityLabel="Code from Alexa"
            />
            <TouchableOpacity
              style={[styles.button, { backgroundColor: accent }, (busy || digits.length !== 6) && styles.dim]}
              onPress={() => void connect()}
              disabled={busy || digits.length !== 6}
              accessibilityRole="button"
              accessibilityLabel="Connect Alexa"
              accessibilityState={{ disabled: busy || digits.length !== 6 }}
            >
              <Text style={[styles.buttonText, { color: colors.textOnAccent }]}>Connect Alexa</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
      <Text style={styles.note}>
        {`While it is connected, the open groceries, the dinners of the next days, the chores and the names of the family go to your own server, ${host}. Amazon hears each question and each answer.`}
      </Text>
      <Text style={styles.note}>Anybody near an Echo can hear these, add groceries and mark chores done. No PIN is asked.</Text>
      <Text style={styles.note}>
        Connect one device that is on most of the time, such as the display on the wall. What you say reaches OpenSlate while it is open there, and the other
        devices through Household sharing.
      </Text>
      {connected ? (
        <View style={[styles.card, styles.phrases]}>
          {ALEXA_VOICE_PHRASES.map(({ title, phrase }) => (
            <View key={title} style={styles.group}>
              <Text style={styles.label}>{title}</Text>
              <Text style={styles.body}>{`“${phrase}”`}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    all: { marginBottom: 32 },
    sectionTitle: { fontSize: 13, fontWeight: '600', color: colors.textSecondary, textTransform: 'uppercase', marginBottom: 8 },
    card: { backgroundColor: colors.surface, borderRadius: 12, padding: 16, gap: 12 },
    phrases: { marginTop: 16 },
    group: { gap: 4 },
    label: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    body: { fontSize: 16, color: colors.textPrimary },
    note: { fontSize: 13, color: colors.textSecondary, marginTop: 8 },
    input: {
      minHeight: MIN_TAP_TARGET,
      borderWidth: 1,
      borderColor: colors.borderInput,
      borderRadius: 10,
      paddingHorizontal: 12,
      fontSize: 20,
      color: colors.textPrimary,
      backgroundColor: colors.background,
    },
    button: { minHeight: MIN_TAP_TARGET, borderRadius: 10, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16 },
    buttonText: { fontSize: 16, fontWeight: '600' },
    dim: { opacity: 0.5 },
  })
