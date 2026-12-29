import React, { useMemo } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { PROVIDERS } from '../../lib/ai/providers'
import { PROVIDER_IDS } from '../../lib/ai/settings'
import type { ModelInfo, ProviderId } from '../../lib/ai/types'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { Text } from '../ui/Text'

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

/** The companies whose AI can be used with a key of one's own. */
export function ProviderPicker({ provider, disabled, onChoose }: { provider: ProviderId; disabled?: boolean; onChoose: (p: ProviderId) => void }) {
  const choices = PROVIDER_IDS.map((id) => ({ id, label: `${PROVIDERS[id].company} (${PROVIDERS[id].product})` }))
  return <Choices label="Provider" choices={choices} chosen={provider} disabled={disabled} onChoose={(id) => onChoose(id as ProviderId)} />
}

/** The models the saved key can use. `models` is null until they were asked for; the chosen one is always shown. */
export function ModelPicker({
  provider,
  models,
  chosen,
  disabled,
  onChoose,
}: {
  provider: ProviderId
  models: readonly ModelInfo[] | null
  chosen: ModelInfo
  disabled?: boolean
  onChoose: (m: ModelInfo) => void
}) {
  const all = models?.some((m) => m.id === chosen.id) ? models : [chosen, ...(models ?? [])]
  const choices = all.map((m) => ({ id: m.id, label: m.name, hint: PROVIDERS[provider].modelNote(m.id) }))
  return <Choices label="Model" choices={choices} chosen={chosen.id} disabled={disabled} onChoose={(id) => onChoose(all.find((m) => m.id === id)!)} />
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
  })
