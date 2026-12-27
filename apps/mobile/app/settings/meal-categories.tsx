import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View, TouchableOpacity, StyleSheet, ScrollView, Alert, ActivityIndicator } from 'react-native'
import { Text, TextInput } from '../../components/ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useNavigation, useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useAdminGate, usePinSet } from '../../hooks/useAdminGate'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { PinNoticeBanner } from '../../components/PinNoticeBanner'
import { ToggleRow } from '../../components/ui/ToggleRow'
import { getRepos } from '../../lib/db/client'
import { householdTodayKey } from '../../lib/dates'
import { logError } from '../../lib/logger'
import { requireAdminAccess, showAdminControls } from '../../lib/pin-guard'
import {
  DEFAULT_CATEGORY_NAMES,
  MAX_CATEGORY_NAME_LENGTH,
  MEAL_CATEGORY_KEYS,
  SWATCH_KEYS,
  SWATCH_LABELS,
  categoriesFromOverrides,
  categoryColor,
  hasCustomNamesOrColors,
  hideConfirmMessage,
  humanCategoryError,
  resetNamesAndColors,
  shownCategories,
  validateCategoriesChange,
  type CategoriesChange,
  type MealCategory,
  type MealCategoryKey,
  type SwatchKey,
} from '../../lib/meal-plan/categories'
import { MealPlanSettingsError, resolveMealPlanSettings, saveMealPlanSettings } from '../../lib/meal-plan/settings'
import { useAppTheme, readableOn, MIN_TAP_TARGET, type Palette } from '../../theme'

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
  const navigation = useNavigation()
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
  const storedRef = useRef(stored)
  storedRef.current = stored
  const categoriesRef = useRef(categories)
  categoriesRef.current = categories
  const textOf = (cs: MealCategory[]) => Object.fromEntries(cs.map((c) => [c.key, c.customName ?? ''])) as Record<MealCategoryKey, string>
  const [names, setNames] = useState(() => textOf(categories))
  const namesRef = useRef(names)
  namesRef.current = names
  // Names typed but not saved yet. A saved change elsewhere must never overwrite them, and every save sends them first.
  const dirty = useRef(new Set<MealCategoryKey>())
  const [errors, setErrors] = useState<Partial<Record<MealCategoryKey, string>>>({})
  const [busy, setBusy] = useState(false)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const pending = useRef(0)

  // Follow what is stored (another device, a restore, a saved change), except names being typed.
  useEffect(() => {
    setNames((current) => {
      const next = textOf(categoriesRef.current)
      for (const key of dirty.current) next[key] = current[key]
      return next
    })
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => dirty.current.has(k as MealCategoryKey))))
    // Keyed on storedKey, the value of `stored`.
  }, [storedKey])

  /** The change the typed, unsaved names make. */
  const nameChange = (): CategoriesChange => {
    const change: CategoriesChange = {}
    for (const key of dirty.current) {
      const typed = (namesRef.current[key] ?? '').trim()
      // The default name typed out is no name at all.
      const text = typed === DEFAULT_CATEGORY_NAMES[key] ? '' : typed
      const current = storedRef.current[key].name ?? ''
      if (text !== current) change[key] = { name: text === '' ? null : text }
    }
    return change
  }

  /**
   * Save `change` after the typed names, one save at a time. Typed names that are not valid (a clash, 25 characters)
   * keep their text and show their message; the rest still saves. Resolves true when something was saved.
   */
  const save = useCallback(
    (change: CategoriesChange = {}): Promise<boolean> => {
      if (!canEdit) return Promise.resolve(false)
      pending.current++
      setBusy(true)
      const run = async (): Promise<boolean> => {
        try {
          let typed = nameChange()
          const keys = Object.keys(typed) as MealCategoryKey[]
          const typedCheck = validateCategoriesChange(storedRef.current, typed)
          if (!typedCheck.ok) {
            // Show the problem on the first typed name that is wrong on its own, keep the text, send the rest.
            const failing = keys.find((k) => !validateCategoriesChange(storedRef.current, { [k]: typed[k] }).ok) ?? keys[0]
            setErrors((e) => ({ ...e, [failing]: humanCategoryError(typedCheck.errors[0]) }))
            typed = {}
          } else {
            setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !keys.includes(k as MealCategoryKey))))
          }
          const combined: CategoriesChange = { ...typed }
          for (const k of MEAL_CATEGORY_KEYS) if (change[k]) combined[k] = { ...typed[k], ...change[k] }
          if (Object.keys(combined).length === 0) return false
          if (!(await requireAdminAccess('Change meal categories'))) return false
          await saveMealPlanSettings((await getRepos()).households, { categories: combined })
          for (const k of Object.keys(typed) as MealCategoryKey[]) dirty.current.delete(k)
          return true
        } catch (err) {
          logError('meal-categories', err)
          Alert.alert('Could not save', err instanceof MealPlanSettingsError ? humanCategoryError(err.errors[0]) : err instanceof Error ? err.message : 'Please try again.')
          return false
        } finally {
          if (--pending.current === 0) setBusy(false)
        }
      }
      const result = queue.current.then(run, run)
      queue.current = result
      return result
    },
    // nameChange reads refs only.
    [canEdit]
  )

  const editName = (key: MealCategoryKey, text: string) => {
    dirty.current.add(key)
    setNames((n) => ({ ...n, [key]: text }))
    setErrors((e) => (e[key] ? { ...e, [key]: undefined } : e))
  }
  const commitNames = () => {
    if (Object.keys(nameChange()).length > 0) void save()
    else {
      // Nothing to save (typed the saved name again): show the saved text.
      dirty.current.clear()
      setNames(textOf(categoriesRef.current))
    }
  }

  // Leaving the screen (back, swipe, Done) saves what is still typed.
  useEffect(() => {
    const off = navigation.addListener('beforeRemove', () => {
      if (Object.keys(nameChange()).length > 0) void save()
    })
    return off
  }, [navigation, save])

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
      // Could not count: ask anyway, rather than hide without telling what may be affected.
      logError('meal-categories', err)
      Alert.alert(`Hide ${c.name}?`, `${c.name} may have planned meals. They stay saved and come back when you show ${c.name} again. Until then they are not shown on the meal planner and not added to the shopping list.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Hide', style: 'destructive', onPress: () => void save({ [c.key]: { hidden: true } }) },
      ])
      return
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

  const done = async () => {
    if (Object.keys(nameChange()).length > 0) await save()
    router.back()
  }

  if (!allowed) {
    return (
      <View style={[styles.container, styles.wait]}>
        <ActivityIndicator color={accent} />
      </View>
    )
  }

  const onlyShown = shownCategories(categories).length === 1 ? shownCategories(categories)[0].key : null
  const locked = !canEdit || busy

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
              onChangeText={(text) => editName(c.key, text)}
              onEndEditing={commitNames}
              onSubmitEditing={commitNames}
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
                const fill = categoryColor(colors, { color: swatch })
                return (
                  <TouchableOpacity
                    key={swatch}
                    style={[styles.swatchButton, locked && styles.dim]}
                    disabled={locked}
                    onPress={() => void save({ [c.key]: { color: swatch } })}
                    accessibilityRole="radio"
                    accessibilityLabel={SWATCH_LABELS[swatch]}
                    accessibilityHint={`Colour for ${c.name}`}
                    accessibilityState={{ selected, checked: selected, disabled: locked }}
                  >
                    <View style={[styles.swatch, { backgroundColor: fill }, selected && { borderColor: colors.textPrimary }]}>
                      {selected ? <Ionicons name="checkmark" size={20} color={readableOn(fill)} /> : null}
                    </View>
                  </TouchableOpacity>
                )
              })}
            </View>

            <ToggleRow
              label="Show on the meal planner"
              accessibilityLabel={`Show ${c.name} on the meal planner`}
              hint={last ? 'At least one meal stays shown.' : undefined}
              value={!c.hidden}
              onValueChange={(show) => void setHidden(c, !show)}
              disabled={locked || (last && !c.hidden)}
            />
          </View>
        )
      })}

      {hasCustomNamesOrColors(stored) ? (
        <TouchableOpacity
          style={[styles.resetButton, locked && styles.dim]}
          disabled={locked}
          onPress={() => {
            // Reset puts back every name and colour, so typed text goes too.
            dirty.current.clear()
            void save(resetNamesAndColors())
          }}
          accessibilityRole="button"
          accessibilityLabel="Reset names and colours"
          accessibilityHint="Puts back the original names and colours"
          accessibilityState={{ disabled: locked }}
        >
          <Text style={[styles.doneText, { color: accent }]}>Reset</Text>
        </TouchableOpacity>
      ) : null}

      <TouchableOpacity onPress={() => void done()} accessibilityRole="button" accessibilityLabel="Done" style={styles.done}>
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
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 4, marginBottom: 8 },
    dim: { opacity: 0.5 },
    resetButton: { minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    done: { minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    doneText: { fontSize: 16, fontWeight: '600' },
  })
