import React, { useMemo, useState } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { PROVIDER_IDS } from '../../lib/ai/keys'
import { infoOf, PROVIDER_LABELS } from '../../lib/ai/providers'
import { isModelName, type ModelInfo, type ProviderId, type Receiver } from '../../lib/ai/types'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { Text, TextInput } from '../ui/Text'

interface Choice {
  id: string
  label: string
  hint?: string | null
}

/** One choice of several, each a row of its own. */
export function Choices({ label, choices, chosen, disabled, onChoose }: { label: string; choices: readonly Choice[]; chosen: string; disabled?: boolean; onChoose: (id: string) => void }) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  return (
    <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {choices.map((c) => {
        const selected = c.id === chosen
        return (
          <TouchableOpacity
            key={c.id}
            style={[styles.row, selected && { borderColor: accent, backgroundColor: colors.primaryLight }]}
            onPress={() => selected || onChoose(c.id)}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityLabel={c.hint ? `${c.label}. ${c.hint}` : c.label}
            accessibilityState={{ selected, checked: selected, disabled: !!disabled }}
          >
            <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={22} color={selected ? accent : colors.textTertiary} />
            <View style={styles.rowText}>
              <Text style={styles.label}>{c.label}</Text>
              {c.hint ? <Text style={styles.hint}>{c.hint}</Text> : null}
            </View>
          </TouchableOpacity>
        )
      })}
    </View>
  )
}

/** The companies whose AI can be used with a key of one's own, and an address of one's own. */
export function ProviderPicker({ provider, disabled, onChoose }: { provider: ProviderId; disabled?: boolean; onChoose: (p: ProviderId) => void }) {
  const choices = PROVIDER_IDS.map((id) => ({ id, ...PROVIDER_LABELS[id] }))
  return <Choices label="Provider" choices={choices} chosen={provider} disabled={disabled} onChoose={(id) => onChoose(id as ProviderId)} />
}

/** A list that is longer gets a field to look for a name. */
const LONG_LIST = 12
/** So many rows at most: some services have hundreds of models. */
const MOST_ROWS = 30

/**
 * The models to choose from. `models` is null until they were asked for; the chosen one is always shown. A service at an
 * own address can have no list, so there a name can be typed too.
 */
export function ModelPicker({
  to,
  models,
  chosen,
  disabled,
  onChoose,
}: {
  to: Receiver
  models: readonly ModelInfo[] | null
  chosen: ModelInfo | null
  disabled?: boolean
  onChoose: (m: ModelInfo) => void
}) {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [typed, setTyped] = useState('')
  const { modelNote } = infoOf(to)
  const mayType = typeof to !== 'string'
  const listed = models ?? []
  const long = listed.length > LONG_LIST
  // In a long list the chosen one is on top, where it is seen.
  const all = !chosen ? listed : listed.some((m) => m.id === chosen.id) && !long ? listed : [chosen, ...listed.filter((m) => m.id !== chosen.id)]
  const wanted = mayType || long ? typed.trim() : ''
  const found = all.filter((m) => m.id === chosen?.id || `${m.name} ${m.id}`.toLowerCase().includes(wanted.toLowerCase()))
  const rows = found.slice(0, MOST_ROWS)
  const choices = rows.map((m) => ({ id: m.id, label: m.name, hint: [m.images === 'no' ? 'Cannot read photos.' : null, modelNote(m.id)].filter(Boolean).join(' ') || null }))
  const own = mayType && isModelName(wanted) && !all.some((m) => m.id === wanted) ? { id: wanted, name: wanted, images: 'unknown' as const } : null
  const label = mayType ? 'Name of the model' : 'Find a model'
  return (
    <View>
      {mayType || long ? (
        <TextInput
          style={styles.input}
          value={typed}
          onChangeText={setTyped}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          placeholder={label}
          placeholderTextColor={colors.placeholder}
          accessibilityLabel={label}
        />
      ) : null}
      {mayType && wanted !== '' && !isModelName(wanted) ? <Text style={styles.hint}>This name cannot be used. Copy it from the service.</Text> : null}
      <Choices
        label="Model"
        choices={own ? [...choices, { id: own.id, label: `Use ${own.id}` }] : choices}
        chosen={chosen?.id ?? ''}
        disabled={disabled}
        onChoose={(id) => {
          onChoose(all.find((m) => m.id === id) ?? own!)
          setTyped('')
        }}
      />
      {found.length > rows.length ? <Text style={styles.hint}>{`${found.length - rows.length} more. Type a part of the name to find one.`}</Text> : null}
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    group: { gap: 8, marginTop: 8 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: MIN_TAP_TARGET,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    rowText: { flex: 1 },
    label: { fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
    input: {
      minHeight: MIN_TAP_TARGET,
      borderWidth: 1,
      borderColor: colors.borderInput,
      borderRadius: 10,
      paddingHorizontal: 12,
      marginTop: 8,
      fontSize: 16,
      color: colors.textPrimary,
      backgroundColor: colors.background,
    },
  })
