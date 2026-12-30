/**
 * The leftovers of "What can I make?" (docs/specs/recipe-ideas.md 3.3): each with "Used up", and "Save leftovers" for
 * what was not saved from a meal. Planning them is done where the dinner is suggested, on Meals and on Today.
 */
import React, { useMemo, useState } from 'react'
import { Modal, StyleSheet, TouchableOpacity, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useHousehold } from '../../contexts/HouseholdContext'
import { usePantryQuery } from '../../hooks/queries/usePantryQuery'
import { useRecipesQuery } from '../../hooks/queries/useRecipesQuery'
import { useHouseholdToday } from '../../hooks/useHouseholdToday'
import { getRepos } from '../../lib/db/client'
import { markUsedUp, putBackLeftover, saveLeftovers, undoSaveLeftovers } from '../../lib/recipe-ideas/leftover-actions'
import { leftoverLabel, leftoversFor } from '../../lib/recipe-ideas/leftover-food'
import { createOnce } from '../../lib/recipe-ideas/once'
import { savedAndTell, usedUpAndTell } from '../../lib/recipe-ideas/plan-toast'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'
import { SaveLeftoversSheet } from '../meals/SaveLeftoversSheet'
import type { ToastMessage } from '../pantry/PantryToast'
import { Text } from '../ui/Text'

export function LeftoversBlock({ showToast }: { showToast: (toast: ToastMessage) => void }) {
  const { household } = useHousehold()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const today = useHouseholdToday()
  const { data: pantry } = usePantryQuery()
  const { data: recipes } = useRecipesQuery()
  const settings = household?.settings
  // Not without the recipes: the warning of the dish comes from them.
  const leftovers = useMemo(
    () => (pantry && recipes ? leftoversFor({ pantry, recipes, settings, today, date: today }) : []),
    [pantry, recipes, settings, today]
  )
  const [saving, setSaving] = useState(false)
  const [once] = useState(createOnce)

  return (
    <View style={styles.block}>
      {leftovers.map((leftover) => (
        <View key={leftover.id} style={styles.card}>
          <View style={styles.words} accessible accessibilityLabel={leftoverLabel(leftover)}>
            <Text style={styles.title}>{leftover.title}</Text>
            {leftover.problem ? <Text style={styles.text}>{leftover.problem}</Text> : null}
            <Text style={styles.text}>{leftover.useBy}</Text>
          </View>
          <TouchableOpacity
            style={styles.button}
            onPress={() =>
              void usedUpAndTell({
                leftover,
                markUsedUp: (id) => once(async () => markUsedUp(await getRepos(), id)),
                putBack: async (item) => putBackLeftover(await getRepos(), item),
                showToast,
              })
            }
            accessibilityRole="button"
            accessibilityLabel={`Used up: ${leftover.dish}`}
          >
            <Text style={styles.buttonText}>Used up</Text>
          </TouchableOpacity>
        </View>
      ))}
      <TouchableOpacity style={styles.link} onPress={() => setSaving(true)} accessibilityRole="button" accessibilityLabel="Save leftovers">
        <Text style={[styles.linkText, { color: accent }]}>Save leftovers</Text>
      </TouchableOpacity>
      {saving ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setSaving(false)}>
          <SafeAreaView style={styles.sheet} edges={['top', 'bottom']}>
            <SaveLeftoversSheet
              mealDate={today}
              today={today}
              onCancel={() => setSaving(false)}
              onSave={async (choice) => {
                const saved = await saveLeftovers(await getRepos(), { ...choice, today })
                setSaving(false)
                savedAndTell({ saved, today, takeBack: async (what) => undoSaveLeftovers(await getRepos(), what), showToast })
              }}
            />
          </SafeAreaView>
        </Modal>
      ) : null}
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    block: { gap: spacing.sm },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.md,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    words: { flex: 1, gap: 4 },
    title: { fontSize: 17, fontWeight: '700', color: colors.textPrimary },
    text: { fontSize: 15, color: colors.textPrimary },
    button: {
      minHeight: MIN_TAP_TARGET,
      minWidth: MIN_TAP_TARGET,
      paddingHorizontal: spacing.md,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    buttonText: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
    link: { alignSelf: 'flex-start', minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    linkText: { fontSize: 15, fontWeight: '600' },
    sheet: { flex: 1, backgroundColor: colors.background },
  })
