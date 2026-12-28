import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View, Switch, TouchableOpacity, StyleSheet, ScrollView, Alert, ActivityIndicator } from 'react-native'
import { Text } from '../../components/ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { PLAN_SLOTS, normalizeTag, unknownFoodText, unknownFoods } from '@skylite/shared'
import { useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useAdminGate, usePinSet } from '../../hooks/useAdminGate'
import { useListsQuery } from '../../hooks/queries/useListsQuery'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { ChipSelect } from '../../components/ui/ChipSelect'
import { TimeSelect } from '../../components/ui/TimeSelect'
import { PinNoticeBanner } from '../../components/PinNoticeBanner'
import { getRepos } from '../../lib/db/client'
import { logError } from '../../lib/logger'
import { mergeOptions } from '../../lib/chips'
import { shoppingListsOnly } from '../../lib/list-types'
import { listColorName, listColorOf } from '../../lib/list-colors'
import { ListColorDot } from '../../components/lists/ListColorDot'
import { MEAL_SLOTS, type MealSlot } from '../../lib/meal-event-time'
import { slotLabel } from '../../lib/meal-plan/review'
import { categoriesFromOverrides, categoryNames as categoryNamesOf, effectiveSlots, shownCategories } from '../../lib/meal-plan/categories'
import { requireAdminAccess, showAdminControls } from '../../lib/pin-guard'
import {
  BUDGET_LABELS,
  BUDGET_LEVELS,
  CUISINE_CHOICES,
  DIETARY_CHOICES,
  MAX_FAMILY_SIZE,
  MIN_FAMILY_SIZE,
  RESTRICTIONS_HINT,
  applyMealPreferencesPatch,
  cuisineLabel,
  getMealPreferences,
  restrictionOfLabel,
  saveMealPreferences,
  type MealPreferences,
  type MealPreferencesPatch,
} from '../../lib/meal-prefs'
import {
  ALLERGEN_CHOICES,
  ALLERGY_DISCLAIMER,
  DIET_CHOICES,
  MAX_NO_REPEAT_DAYS,
  applyMealPlanPatch,
  resolveMealPlanSettings,
  saveMealPlanSettings,
  type MealPlanSettings,
  type MealPlanSettingsPatch,
} from '../../lib/meal-plan/settings'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'

/**
 * Settings > Meal planning (issue #82).
 *
 * Household-wide, stored in households.settings.meal_plan (lib/meal-plan/settings.ts)
 * and, for the Meal preferences section (issue #173: dietary restrictions, cuisines,
 * family size, budget), households.settings.meal_preferences (lib/meal-prefs.ts),
 * so it is an ADMIN area like the household and screensaver settings (issue #96):
 * with a parental PIN set, entering asks for it unless the unlock window is open
 * (useAdminGate), and each change re-checks with requireAdminAccess. A profile that
 * is not an admin, with no PIN set, sees the values but cannot change them.
 * Excluded ingredients can include allergens, which is why a child profile with no
 * PIN must not be able to clear them.
 *
 * Every change is saved at once as a one-field patch (json_patch merge through the
 * household repo, so the sync trigger logs it), in order, from a local copy so two
 * quick taps cannot overwrite each other with a stale list. Plan my week reads
 * these as its starting choices; changing them there lasts for one visit only.
 */
export default function MealPlanningSettingsScreen() {
  const router = useRouter()
  const { allowed } = useAdminGate('Meal planning settings')
  const { household, currentMember, members } = useHousehold()
  const pinSet = usePinSet()
  const canEdit = showAdminControls(currentMember, pinSet === true)
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const listsQuery = useListsQuery()
  const shoppingLists = useMemo(() => shoppingListsOnly(listsQuery.data ?? []), [listsQuery.data])

  const server = useMemo(() => resolveMealPlanSettings(household?.settings), [household?.settings])
  const serverKey = JSON.stringify(server)
  const serverRef = useRef(server)
  serverRef.current = server
  const [draft, setDraft] = useState<MealPlanSettings>(server)
  const draftRef = useRef(draft)
  // Meal preferences (issue #173) live beside meal_plan in the same household settings, and share one save queue with it.
  const storedPrefs = useMemo(() => getMealPreferences(household?.settings), [household?.settings])
  const prefsKey = JSON.stringify(storedPrefs)
  const prefsRef = useRef(storedPrefs)
  prefsRef.current = storedPrefs
  const [prefs, setPrefs] = useState<MealPreferences>(storedPrefs)
  const prefsDraftRef = useRef(prefs)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const inFlight = useRef(0)
  // Bumped when a save fails or its PIN prompt is cancelled: changes queued behind it were built on the draft
  // that included it, so they are dropped instead of saving it by the back door.
  const epoch = useRef(0)
  const categories = useMemo(() => categoriesFromOverrides(draft.categories), [draft.categories])
  const slotNames = useMemo(() => categoryNamesOf(categories), [categories])
  const [openTime, setOpenTime] = useState<MealSlot | null>(null)

  // Follow the stored settings (another device, a restore) while nothing is being saved.
  useEffect(() => {
    if (inFlight.current > 0) return
    draftRef.current = server
    setDraft(server)
    // Keyed on serverKey, the value of `server`.
  }, [serverKey])
  useEffect(() => {
    if (inFlight.current > 0) return
    prefsDraftRef.current = prefsRef.current
    setPrefs(prefsRef.current)
    // Keyed on prefsKey, the value of `storedPrefs`.
  }, [prefsKey])

  // One save at a time, in order, each re-checking admin access. A failure or a cancelled PIN prompt puts back
  // what is stored and drops the saves queued behind it (they were built on the draft that included it).
  const enqueue = useCallback((save: () => Promise<unknown>) => {
    inFlight.current++
    const mine = epoch.current
    queue.current = queue.current.then(async () => {
      try {
        if (mine !== epoch.current) return
        if (!(await requireAdminAccess('Change meal planning settings'))) throw new Error('cancelled')
        await save()
      } catch (err) {
        epoch.current++
        // Put back what is stored. A cancelled PIN prompt says nothing.
        draftRef.current = serverRef.current
        setDraft(serverRef.current)
        prefsDraftRef.current = prefsRef.current
        setPrefs(prefsRef.current)
        if (!(err instanceof Error && err.message === 'cancelled')) {
          logError('meal-plan-settings', err)
          Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.')
        }
      } finally {
        inFlight.current--
      }
    })
  }, [])

  const change = useCallback(
    (patch: MealPlanSettingsPatch) => {
      if (!canEdit) return
      const next = applyMealPlanPatch(draftRef.current, patch)
      draftRef.current = next
      setDraft(next)
      enqueue(async () => saveMealPlanSettings((await getRepos()).households, patch))
    },
    [canEdit, enqueue]
  )

  const changePrefs = useCallback(
    (patch: MealPreferencesPatch) => {
      if (!canEdit) return
      const next = applyMealPreferencesPatch(prefsDraftRef.current, patch)
      prefsDraftRef.current = next
      setPrefs(next)
      enqueue(async () => saveMealPreferences((await getRepos()).households, patch))
    },
    [canEdit, enqueue]
  )

  const restrictionOptions = useMemo(() => DIETARY_CHOICES.map((c) => c.label), [])
  const restrictionSelected = useMemo(
    () => DIETARY_CHOICES.filter((c) => prefs.dietaryRestrictions.includes(c.value)).map((c) => c.label),
    [prefs.dietaryRestrictions]
  )
  const cuisineSelected = useMemo(() => prefs.cuisines.map(cuisineLabel), [prefs.cuisines])
  const cuisineOptions = useMemo(() => mergeOptions(CUISINE_CHOICES, [], cuisineSelected), [cuisineSelected])
  // Until a size is saved, plans use the number of household members.
  const memberCount = Math.max(1, members.length)
  const familySize = prefs.familySize ?? memberCount
  const dietOptions = useMemo(() => mergeOptions(DIET_CHOICES, [], draft.diet), [draft.diet])
  const excludeOptions = useMemo(() => mergeOptions(ALLERGEN_CHOICES, [], draft.excludeIngredients), [draft.excludeIngredients])
  // Staples and tags have no preset chips: the chips are what is saved, and tapping one removes it.
  const stapleOptions = useMemo(() => mergeOptions([], [], draft.staples), [draft.staples])
  const tagOptions = useMemo(() => mergeOptions([], [], draft.excludeTags), [draft.excludeTags])

  if (!allowed) {
    return (
      <View style={[styles.container, styles.wait]}>
        <ActivityIndicator color={accent} />
      </View>
    )
  }

  const names = (next: string[]) => next.map((n) => n.trim()).filter((n) => n !== '')
  const tags = (next: string[]) => next.map(normalizeTag).filter((n) => n !== '')

  return (
    <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]} keyboardShouldPersistTaps="handled">
      <PinNoticeBanner />
      {!canEdit && <Text style={styles.notice}>Only an admin can change meal planning settings.</Text>}

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          Dietary restrictions
        </Text>
        <Text style={styles.hint}>{RESTRICTIONS_HINT}</Text>
        <Dimmed dim={!canEdit}>
          <ChipSelect
            options={restrictionOptions}
            selected={restrictionSelected}
            multi
            allowAdd={false}
            disabled={!canEdit}
            groupLabel="Dietary restriction"
            addLabel="Add dietary restriction"
            onChange={(next) =>
              changePrefs({
                dietaryRestrictions: next.flatMap((label) => {
                  const r = restrictionOfLabel(label)
                  return r ? [r] : []
                }),
              })
            }
          />
        </Dimmed>
        <Text style={styles.hint}>{ALLERGY_DISCLAIMER}</Text>

        <Text style={[styles.sectionTitle, styles.spaced]} accessibilityRole="header">
          Preferred cuisines
        </Text>
        <Text style={styles.hint}>Plans lean towards recipes tagged with these. Other recipes can still be planned.</Text>
        <Dimmed dim={!canEdit}>
          <ChipSelect
            options={cuisineOptions}
            selected={cuisineSelected}
            multi
            disabled={!canEdit}
            groupLabel="Cuisine"
            addLabel="Add cuisine"
            onChange={(next) => changePrefs({ cuisines: tags(next) })}
          />
        </Dimmed>

        <Text style={[styles.sectionTitle, styles.spaced]} accessibilityRole="header">
          Family size
        </Text>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.label}>People to plan for</Text>
            <Text style={styles.hint}>
              {prefs.familySize === null
                ? `Using your ${memberCount} household ${memberCount === 1 ? 'member' : 'members'}.`
                : 'Saved. Recipes on this device have no servings yet, so quantities are used as written.'}
            </Text>
          </View>
          <View style={styles.stepper}>
            <TouchableOpacity
              style={[styles.stepButton, (!canEdit || familySize <= MIN_FAMILY_SIZE) && styles.dim]}
              disabled={!canEdit || familySize <= MIN_FAMILY_SIZE}
              onPress={() => changePrefs({ familySize: Math.max(MIN_FAMILY_SIZE, familySize - 1) })}
              accessibilityRole="button"
              accessibilityLabel="Fewer people"
              accessibilityState={{ disabled: !canEdit || familySize <= MIN_FAMILY_SIZE }}
            >
              <Ionicons name="remove" size={22} color={accent} />
            </TouchableOpacity>
            <Text style={styles.stepValue} accessibilityLabel={`${familySize} ${familySize === 1 ? 'person' : 'people'}`}>
              {familySize}
            </Text>
            <TouchableOpacity
              style={[styles.stepButton, (!canEdit || familySize >= MAX_FAMILY_SIZE) && styles.dim]}
              disabled={!canEdit || familySize >= MAX_FAMILY_SIZE}
              onPress={() => changePrefs({ familySize: Math.min(MAX_FAMILY_SIZE, familySize + 1) })}
              accessibilityRole="button"
              accessibilityLabel="More people"
              accessibilityState={{ disabled: !canEdit || familySize >= MAX_FAMILY_SIZE }}
            >
              <Ionicons name="add" size={22} color={accent} />
            </TouchableOpacity>
          </View>
        </View>
        {prefs.familySize !== null ? (
          <TouchableOpacity
            style={[styles.linkButton, !canEdit && styles.dim]}
            disabled={!canEdit}
            onPress={() => changePrefs({ familySize: null })}
            accessibilityRole="button"
            accessibilityLabel="Use the number of household members"
            accessibilityState={{ disabled: !canEdit }}
          >
            <Text style={[styles.doneText, { color: accent }]}>Use household members ({memberCount})</Text>
          </TouchableOpacity>
        ) : null}

        <Text style={[styles.sectionTitle, styles.spaced]} accessibilityRole="header">
          Budget
        </Text>
        <Text style={styles.hint}>Saved for recipe ideas. Plans do not use prices yet.</Text>
        <View style={styles.chipRow} accessibilityRole="radiogroup">
          {BUDGET_LEVELS.map((level) => {
            const selected = prefs.budget === level
            return (
              <TouchableOpacity
                key={level}
                style={[styles.chip, selected && { backgroundColor: accent }, !canEdit && styles.dim]}
                disabled={!canEdit}
                onPress={() => changePrefs({ budget: level })}
                accessibilityRole="radio"
                accessibilityLabel={`Budget ${BUDGET_LABELS[level]}`}
                accessibilityState={{ selected, disabled: !canEdit }}
              >
                <Text style={[styles.chipText, selected && { color: colors.textOnAccent }]}>{BUDGET_LABELS[level]}</Text>
              </TouchableOpacity>
            )
          })}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          Meals to plan
        </Text>
        <Text style={styles.hint}>Plan my week starts with these meals. You can change them there for one plan.</Text>
        <View style={styles.chipRow}>
          {shownCategories(categories).map(({ key: slot }) => {
            const planned = effectiveSlots(draft.slots, categories)
            const selected = planned.includes(slot)
            const onlyOne = selected && planned.length === 1
            return (
              <TouchableOpacity
                key={slot}
                style={[styles.chip, selected && { backgroundColor: accent }, !canEdit && styles.dim]}
                disabled={!canEdit}
                onPress={() => {
                  // At least one meal stays on.
                  if (onlyOne) return
                  // Toggle against the saved list so a hidden category's saved choice survives (it plans again when shown).
                  change({ slots: PLAN_SLOTS.filter((s) => (s === slot ? !selected : planned.includes(s) || draft.slots.includes(s))) })
                }}
                accessibilityRole="button"
                accessibilityLabel={`Plan ${slotLabel(slot, slotNames)}`}
                accessibilityHint={onlyOne ? 'At least one meal must stay on' : undefined}
                accessibilityState={{ selected, disabled: !canEdit }}
              >
                <Text style={[styles.chipText, selected && { color: colors.textOnAccent }]}>{slotLabel(slot, slotNames)}</Text>
              </TouchableOpacity>
            )
          })}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          Meal times
        </Text>
        <Text style={styles.hint}>When a planned meal appears on the calendar. Times are in the household timezone. Meals already on the calendar keep their old time; only new events use a changed time.</Text>
        {MEAL_SLOTS.map((slot) => (
          <TimeSelect
            key={slot}
            label={slotLabel(slot, slotNames)}
            value={draft.mealTimes[slot]}
            open={openTime === slot}
            disabled={!canEdit}
            onToggle={() => setOpenTime(openTime === slot ? null : slot)}
            onChange={(time) => {
              setOpenTime(null)
              if (time !== draft.mealTimes[slot]) change({ mealTimes: { [slot]: time } })
            }}
          />
        ))}
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          Calendar and groceries
        </Text>
        <TouchableOpacity
          style={[styles.row, !canEdit && styles.dim]}
          onPress={() => change({ addToCalendar: !draft.addToCalendar })}
          disabled={!canEdit}
          accessibilityRole="switch"
          accessibilityLabel="Add planned meals to the calendar"
          accessibilityState={{ checked: draft.addToCalendar, disabled: !canEdit }}
        >
          <View style={styles.rowText}>
            <Text style={styles.label}>Add planned meals to the calendar</Text>
            <Text style={styles.hint}>The starting choice in Plan my week.</Text>
          </View>
          <Switch
            value={draft.addToCalendar}
            onValueChange={(addToCalendar) => change({ addToCalendar })}
            disabled={!canEdit}
            trackColor={{ false: colors.border, true: accent }}
            thumbColor={draft.addToCalendar ? colors.textOnAccent : colors.textSecondary}
            accessible={false}
            importantForAccessibility="no"
            pointerEvents="none"
          />
        </TouchableOpacity>

        <Text style={[styles.subLabel, styles.spaced]}>Shopping list for groceries</Text>
        <View style={styles.chipRow} accessibilityRole="radiogroup">
          {[{ id: null as string | null, name: 'Default list', color: null }, ...shoppingLists].map((l) => {
            const selected = draft.listId === l.id
            const color = listColorOf(l)
            return (
              <TouchableOpacity
                key={l.id ?? 'default'}
                style={[styles.chip, styles.listChip, selected && { backgroundColor: accent }, !canEdit && styles.dim]}
                disabled={!canEdit}
                onPress={() => change({ listId: l.id })}
                accessibilityRole="radio"
                accessibilityLabel={l.id === null ? 'Use the default shopping list' : `Shopping list ${l.name}${color ? `, ${listColorName(color)}` : ''}`}
                accessibilityState={{ selected, disabled: !canEdit }}
              >
                {color ? <ListColorDot color={color} ring={selected ? colors.textOnAccent : colors.textSecondary} /> : null}
                <Text style={[styles.chipText, styles.listChipText, selected && { color: colors.textOnAccent }]}>{l.name}</Text>
              </TouchableOpacity>
            )
          })}
        </View>
        {draft.listId !== null && !shoppingLists.some((l) => l.id === draft.listId) && listsQuery.data !== undefined ? (
          <Text style={styles.hint}>The saved list is gone or is no longer a shopping list. The default list is used.</Text>
        ) : null}
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          Diet
        </Text>
        <Text style={styles.hint}>Every planned recipe must carry these tags. For allergies, use Leave out below, not Diet.</Text>
        <Dimmed dim={!canEdit}>
          <ChipSelect
            options={dietOptions}
            selected={draft.diet}
            multi
            disabled={!canEdit}
            groupLabel="Diet"
            addLabel="Add diet"
            onChange={(next) => change({ diet: tags(next) })}
          />
        </Dimmed>

        <Text style={[styles.sectionTitle, styles.spaced]} accessibilityRole="header">
          Leave out
        </Text>
        <Dimmed dim={!canEdit}>
          <ChipSelect
            options={excludeOptions}
            selected={draft.excludeIngredients}
            multi
            disabled={!canEdit}
            groupLabel="Leave out"
            addLabel="Add ingredient to leave out"
            onChange={(next) => change({ excludeIngredients: names(next) })}
          />
        </Dimmed>
        {unknownFoods(draft.excludeIngredients).map((name) => (
          <Text key={name} style={styles.hint}>
            {unknownFoodText(name)}
          </Text>
        ))}
        <Text style={styles.hint}>{ALLERGY_DISCLAIMER}</Text>

        <Text style={[styles.subLabel, styles.spaced]}>Skip tags</Text>
        <Dimmed dim={!canEdit}>
          <ChipSelect
            options={tagOptions}
            selected={draft.excludeTags}
            multi
            disabled={!canEdit}
            groupLabel="Skip tag"
            addLabel="Add tag to skip"
            onChange={(next) => change({ excludeTags: tags(next) })}
          />
        </Dimmed>
        <Text style={styles.hint}>Recipes with any of these tags are not planned. Tap a tag to remove it.</Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          Staples
        </Text>
        <Text style={styles.hint}>
          Things you always have, like salt or olive oil. They never go on a grocery list. Pantry items marked as staples
          count too. Tap a staple to remove it.
        </Text>
        <Dimmed dim={!canEdit}>
          <ChipSelect
            options={stapleOptions}
            selected={draft.staples}
            multi
            disabled={!canEdit}
            groupLabel="Staple"
            addLabel="Add staple"
            onChange={(next) => change({ staples: names(next) })}
          />
        </Dimmed>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          Avoid repeats
        </Text>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.label}>Same recipe again after</Text>
            <Text style={styles.hint}>{draft.noRepeatDays === 0 ? 'Off: a recipe may repeat any day.' : `At least ${draft.noRepeatDays} days apart.`}</Text>
          </View>
          <View style={styles.stepper}>
            <TouchableOpacity
              style={[styles.stepButton, (!canEdit || draft.noRepeatDays <= 0) && styles.dim]}
              disabled={!canEdit || draft.noRepeatDays <= 0}
              onPress={() => change({ noRepeatDays: Math.max(0, draft.noRepeatDays - 1) })}
              accessibilityRole="button"
              accessibilityLabel="Fewer days before a recipe repeats"
            >
              <Ionicons name="remove" size={22} color={accent} />
            </TouchableOpacity>
            <Text style={styles.stepValue} accessibilityLabel={`${draft.noRepeatDays} days`}>
              {draft.noRepeatDays === 0 ? 'Off' : `${draft.noRepeatDays} d`}
            </Text>
            <TouchableOpacity
              style={[styles.stepButton, (!canEdit || draft.noRepeatDays >= MAX_NO_REPEAT_DAYS) && styles.dim]}
              disabled={!canEdit || draft.noRepeatDays >= MAX_NO_REPEAT_DAYS}
              onPress={() => change({ noRepeatDays: Math.min(MAX_NO_REPEAT_DAYS, draft.noRepeatDays + 1) })}
              accessibilityRole="button"
              accessibilityLabel="More days before a recipe repeats"
            >
              <Ionicons name="add" size={22} color={accent} />
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <TouchableOpacity onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Done" style={styles.done}>
        <Text style={[styles.doneText, { color: accent }]}>Done</Text>
      </TouchableOpacity>
    </ScrollView>
  )
}

/** Dims a chip group a non-admin cannot change (the chips themselves announce that they are disabled). */
function Dimmed({ dim, children }: { dim: boolean; children: React.ReactNode }) {
  return <View style={dim ? { opacity: 0.6 } : undefined}>{children}</View>
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    wait: { alignItems: 'center', justifyContent: 'center' },
    content: { paddingVertical: 20, paddingBottom: 40 },
    notice: { fontSize: 14, color: colors.textSecondary, marginBottom: 12 },
    section: {
      backgroundColor: colors.surface,
      borderRadius: 12,
      padding: 16,
      marginBottom: 16,
      shadowColor: colors.black,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 4,
      elevation: 2,
    },
    sectionTitle: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, marginBottom: 8 },
    spaced: { marginTop: 20 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: MIN_TAP_TARGET, gap: 12 },
    rowText: { flex: 1 },
    label: { fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    subLabel: { fontSize: 14, fontWeight: '600', color: colors.textSecondary, marginBottom: 8 },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 4, marginBottom: 8 },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 22,
      backgroundColor: colors.surfaceSecondary,
      minHeight: MIN_TAP_TARGET,
      justifyContent: 'center',
    },
    chipText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
    // A list choice: room for the colour dot, and a long name wraps inside the chip.
    listChip: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%' },
    listChipText: { flexShrink: 1 },
    dim: { opacity: 0.5 },
    stepper: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    stepButton: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    stepValue: { minWidth: 48, textAlign: 'center', fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    linkButton: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
    done: { minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    doneText: { fontSize: 16, fontWeight: '600' },
  })
