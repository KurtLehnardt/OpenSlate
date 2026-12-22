import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { View, Text, Switch, TextInput, TouchableOpacity, StyleSheet, ScrollView, Alert, ActivityIndicator } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useAdminGate, usePinSet } from '../../hooks/useAdminGate'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { PinNoticeBanner } from '../../components/PinNoticeBanner'
import { getRepos } from '../../lib/db/client'
import { householdTodayKey } from '../../lib/dates'
import { logError } from '../../lib/logger'
import { requireAdminAccess, showAdminControls } from '../../lib/pin-guard'
import {
  MAX_CATEGORY_NAME_LENGTH,
  SWATCH_KEYS,
  SWATCH_LABELS,
  categoriesFromOverrides,
  categoryColor,
  hasCustomNamesOrColors,
  hideConfirmMessage,
  resetNamesAndColors,
  shownCategories,
  validateCategoriesChange,
  type CategoriesChange,
  type MealCategory,
  type MealCategoryKey,
  type SwatchKey,
} from '../../lib/meal-plan/categories'
import { resolveMealPlanSettings, saveMealPlanSettings } from '../../lib/meal-plan/settings'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'

/**
 * Settings > Tasks & meals > Meal categories (issue #307, design 10.4).
 *
 * Rename, colour and hide the four meal categories. Stored in
 * households.settings.meal_plan.categories (lib/meal-plan/categories.ts), so no
 * migration: the four meal_type keys stay the ids. Admin area like Meal planning:
 * entering asks for the PIN unless the unlock window is open (useAdminGate), and each
 * change re-checks with requireAdminAccess. Each change saves at once as a one-category
 * patch (json_patch merge), so it never touches other meal_plan keys.
 */
export default function MealCategoriesScreen() {
  const router = useRouter()
  const { allowed } = useAdminGate('Meal category settings')
  const { household, currentMember, timezone } = useHousehold()
  const pinSet = usePinSet()
  const canEdit = showAdminControls(currentMember, pinSet === true)
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')

  const stored = useMemo(() => resolveMealPlanSettings(household?.settings).categories, [household?.settings])
  const categories = useMemo(() => categoriesFromOverrides(stored), [stored])
  const storedKey = JSON.stringify(stored)
  const textOf = useCallback((cs: MealCategory[]) => Object.fromEntries(cs.map((c) => [c.key, c.customName ?? ''])) as Record<MealCategoryKey, string>, [])
  const [names, setNames] = useState(() => textOf(categories))
  const [errors, setErrors] = useState<Partial<Record<MealCategoryKey, string>>>({})
  const [saving, setSaving] = useState(false)

  // Follow what is stored (another device, a restore, a saved change).
  useEffect(() => {
    setNames(textOf(categories))
    setErrors({})
    // Keyed on storedKey, the value of `stored`.
  }, [storedKey])

  const save = useCallback(
    async (change: CategoriesChange, key?: MealCategoryKey): Promise<boolean> => {
      if (!canEdit) return false
      const checked = validateCategoriesChange(stored, change)
      if (!checked.ok) {
        if (key) setErrors((e) => ({ ...e, [key]: checked.errors[0].replace(/^categories(\.\w+)*: /, '') }))
        else Alert.alert('Could not save', checked.errors[0])
        setNames(textOf(categories))
        return false
      }
      if (key) setErrors((e) => ({ ...e, [key]: undefined }))
      setSaving(true)
      try {
        if (!(await requireAdminAccess('Change meal categories'))) {
          setNames(textOf(categories))
          return false
        }
        await saveMealPlanSettings((await getRepos()).households, { categories: change })
        return true
      } catch (err) {
        logError('meal-categories', err)
        setNames(textOf(categories))
        Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.')
        return false
      } finally {
        setSaving(false)
      }
    },
    [canEdit, stored, categories, textOf]
  )

  const commitName = (c: MealCategory) => {
    const text = (names[c.key] ?? '').trim()
    if (text === (c.customName ?? '')) {
      setNames((n) => ({ ...n, [c.key]: c.customName ?? '' }))
      return
    }
    void save({ [c.key]: { name: text === '' ? null : text } }, c.key)
  }

  const setHidden = async (c: MealCategory, hidden: boolean) => {
    if (!hidden) {
      void save({ [c.key]: { hidden: false } })
      return
    }
    let upcoming = 0
    try {
      const repos = await getRepos()
      if (household) {
        const meals = await repos.meals.listRange(household.id, householdTodayKey(timezone), '9999-12-31')
        upcoming = meals.filter((m) => m.meal_type === c.key).length
      }
    } catch (err) {
      logError('meal-categories', err)
    }
    if (upcoming === 0) {
      void save({ [c.key]: { hidden: true } })
      return
    }
    Alert.alert(`Hide ${c.name}?`, hideConfirmMessage(c.name, upcoming), [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Hide', style: 'destructive', onPress: () => void save({ [c.key]: { hidden: true } }) },
    ])
  }

  if (!allowed) {
    return (
      <View style={[styles.container, styles.wait]}>
        <ActivityIndicator color={accent} />
      </View>
    )
  }

  const onlyShown = shownCategories(categories).length === 1 ? shownCategories(categories)[0].key : null

  return (
    <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]} keyboardShouldPersistTaps="handled">
      <PinNoticeBanner />
      {!canEdit && <Text style={styles.notice}>Only an admin can change meal categories.</Text>}
      <Text style={styles.hint}>
        Give each meal its own name and colour, or hide the ones you do not plan. Hidden meals stay saved and come back when you show them again.
      </Text>

      {categories.map((c) => {
        const last = onlyShown === c.key
        return (
          <View key={c.key} style={styles.section}>
            <View style={styles.titleLine}>
              <View style={[styles.dot, { backgroundColor: categoryColor(colors, c) }]} importantForAccessibility="no" accessibilityElementsHidden />
              <Text style={styles.sectionTitle} accessibilityRole="header">
                {c.name}
              </Text>
            </View>

            <TextInput
              style={[styles.input, !canEdit && styles.dim]}
              value={names[c.key] ?? ''}
              onChangeText={(text) => setNames((n) => ({ ...n, [c.key]: text }))}
              onEndEditing={() => commitName(c)}
              placeholder={c.defaultName}
              placeholderTextColor={colors.placeholder}
              maxLength={MAX_CATEGORY_NAME_LENGTH}
              editable={canEdit}
              autoCapitalize="sentences"
              returnKeyType="done"
              accessibilityLabel={`Name for ${c.defaultName}`}
              accessibilityHint={`Leave empty to use ${c.defaultName}`}
            />
            {errors[c.key] ? (
              <Text style={styles.error} accessibilityLiveRegion="polite" accessibilityRole="alert">
                {errors[c.key]}
              </Text>
            ) : null}

            <Text style={styles.subLabel}>Colour</Text>
            <View style={styles.swatchRow} accessibilityRole="radiogroup" accessibilityLabel={`Colour for ${c.name}`}>
              {SWATCH_KEYS.map((swatch: SwatchKey) => {
                const selected = c.color === swatch
                return (
                  <TouchableOpacity
                    key={swatch}
                    style={[styles.swatchButton, !canEdit && styles.dim]}
                    disabled={!canEdit}
                    onPress={() => void save({ [c.key]: { color: swatch } })}
                    accessibilityRole="radio"
                    accessibilityLabel={SWATCH_LABELS[swatch]}
                    accessibilityState={{ selected, disabled: !canEdit }}
                  >
                    <View
                      style={[
                        styles.swatch,
                        { backgroundColor: categoryColor(colors, { color: swatch }) },
                        selected && { borderColor: colors.textPrimary },
                      ]}
                    >
                      {selected ? <Ionicons name="checkmark" size={20} color={colors.white} /> : null}
                    </View>
                  </TouchableOpacity>
                )
              })}
            </View>

            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.label}>Show on the meal planner</Text>
                {last ? <Text style={styles.hint}>At least one meal stays shown.</Text> : null}
              </View>
              <Switch
                value={!c.hidden}
                onValueChange={(show) => void setHidden(c, !show)}
                disabled={!canEdit || (last && !c.hidden)}
                accessibilityLabel={`Show ${c.name} on the meal planner`}
                accessibilityHint={last ? 'At least one meal stays shown' : undefined}
                trackColor={{ true: accent }}
              />
            </View>
          </View>
        )
      })}

      {hasCustomNamesOrColors(stored) ? (
        <TouchableOpacity
          style={[styles.resetButton, (!canEdit || saving) && styles.dim]}
          disabled={!canEdit || saving}
          onPress={() => void save(resetNamesAndColors())}
          accessibilityRole="button"
          accessibilityLabel="Reset names and colours"
          accessibilityHint="Puts back the original names and colours"
          accessibilityState={{ disabled: !canEdit || saving }}
        >
          <Text style={[styles.doneText, { color: accent }]}>Reset</Text>
        </TouchableOpacity>
      ) : null}

      <TouchableOpacity onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Done" style={styles.done}>
        <Text style={[styles.doneText, { color: accent }]}>Done</Text>
      </TouchableOpacity>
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
    titleLine: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
    dot: { width: 12, height: 12, borderRadius: 6 },
    sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, flexShrink: 1 },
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
    error: { fontSize: 13, color: colors.dangerText, marginTop: 6 },
    subLabel: { fontSize: 14, fontWeight: '600', color: colors.textSecondary, marginTop: 12, marginBottom: 4 },
    swatchRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
    swatchButton: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    swatch: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: MIN_TAP_TARGET, gap: 12, marginTop: 12 },
    rowText: { flex: 1 },
    label: { fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 4, marginBottom: 8 },
    dim: { opacity: 0.5 },
    resetButton: { minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    done: { minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    doneText: { fontSize: 16, fontWeight: '600' },
  })
