import React, { useMemo } from 'react'
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { Choices } from '../../components/ai/ProviderPicker'
import { MeasureRecipes } from '../../components/recipe-ideas/MeasureRecipes'
import { Text } from '../../components/ui/Text'
import { ToggleRow } from '../../components/ui/ToggleRow'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useRecipesQuery } from '../../hooks/queries/useRecipesQuery'
import { useAiParent } from '../../hooks/useAiParent'
import { useIdeaFacts } from '../../hooks/useIdeaFacts'
import { useIdeaSettings, useIdeaSettingsActions } from '../../hooks/useIdeaSettings'
import { useRecipeSource } from '../../hooks/useRecipeSource'
import { householdTodayKey } from '../../lib/dates'
import { ideaCapabilities } from '../../lib/recipe-ideas/capabilities'
import { SOURCE_CHECKED, SOURCE_PIN_OFF, SOURCE_PIN_ON, SOURCE_TITLE, sourceChoices, sourceExplained, sourceHint, sourceLabel } from '../../lib/recipe-ideas/new-recipe-words'
import type { RecipeSource } from '../../lib/recipe-ideas/source'
import { dismissedOn } from '../../lib/recipe-ideas/store'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'

const isDevBuild = typeof __DEV__ !== 'undefined' && __DEV__ === true

/** Settings > Tasks & meals > Recipe ideas (docs/specs/recipe-ideas.md 5.7). Planning a meal asks for no PIN, so only the choice of AI for new recipes does. */
export default function RecipeIdeasSettingsScreen() {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const { timezone } = useHousehold()
  const settings = useIdeaSettings()
  const { data: recipes } = useRecipesQuery()
  const { setEnabled, setNever, showAgain } = useIdeaSettingsActions()

  const facts = useIdeaFacts()
  const { settingsRow, writers, newRecipeBy } = ideaCapabilities(facts)
  const explained = settingsRow === 'explain' ? sourceExplained(facts.appleText) : null
  const { source, setSource } = useRecipeSource()
  const parent = useAiParent()
  const writeWith = async (next: RecipeSource) => {
    if (await (next === 'off' ? parent.takeBack(SOURCE_PIN_OFF) : parent.request(SOURCE_PIN_ON))) await setSource(next)
  }
  const [writer] = writers

  const never = useMemo(() => {
    const titles = new Map((recipes ?? []).map((r) => [r.id, r.title]))
    // A deleted recipe has nothing to show. Its id stays: a recipe can come back from another device.
    return (settings?.never ?? []).flatMap((id) => (titles.has(id) ? [{ id, title: titles.get(id)! }] : []))
  }, [settings?.never, recipes])
  const away = settings ? dismissedOn(settings.dismissed, householdTodayKey(timezone)).length : 0

  if (!settings) return <View style={styles.container} />
  return (
    <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]}>
      <View style={styles.card}>
        <ToggleRow
          label="Suggest meals"
          hint="One of your recipes for the next dinner that is not planned, above the week in Meals."
          value={settings.enabled}
          onValueChange={(on) => void setEnabled(on)}
        />
      </View>
      {recipes?.length === 0 ? <Text style={styles.note}>Add a few recipes and OpenSlate can suggest dinner.</Text> : null}
      {writers.length === 1 ? (
        <View style={[styles.card, styles.next]}>
          <ToggleRow
            label={sourceLabel(writer)}
            hint={sourceHint(writer)}
            value={newRecipeBy === writer}
            onValueChange={(on) => void writeWith(on ? (writer === 'apple' ? 'apple' : 'provider') : 'off')}
          />
        </View>
      ) : null}
      {writers.length > 1 ? (
        <>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {SOURCE_TITLE}
          </Text>
          <Choices
            label={SOURCE_TITLE}
            choices={sourceChoices(writers).map((c) => ({ id: c.source, label: c.label, hint: c.hint }))}
            chosen={source}
            onChoose={(id) => void writeWith(id as RecipeSource)}
          />
          <Text style={styles.note}>{SOURCE_CHECKED}</Text>
        </>
      ) : null}
      {explained ? <Text style={styles.note}>{explained}</Text> : null}
      {away > 0 ? (
        <View style={[styles.card, styles.next, styles.row]}>
          <Text style={styles.title}>{away === 1 ? '1 recipe is put aside for now.' : `${away} recipes are put aside for now.`}</Text>
          <TouchableOpacity style={styles.button} onPress={() => void showAgain()} accessibilityRole="button" accessibilityLabel="Show them again">
            <Text style={[styles.buttonText, { color: accent }]}>Show them again</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      <Text style={styles.sectionTitle} accessibilityRole="header">
        Never suggested
      </Text>
      {never.length === 0 ? (
        <Text style={styles.note}>No recipe. To add one, open More ideas in Meals and choose Never suggest.</Text>
      ) : (
        <View style={styles.card}>
          {never.map(({ id, title }) => (
            <View key={id} style={styles.row}>
              <Text style={styles.title}>{title}</Text>
              <TouchableOpacity style={styles.button} onPress={() => void setNever(id, false)} accessibilityRole="button" accessibilityLabel={`Suggest ${title} again`}>
                <Text style={[styles.buttonText, { color: accent }]}>Suggest again</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}
      <Text style={styles.note}>These settings are for this device. They are kept in backups, but not what is put aside for now{settingsRow === 'show' ? ' and not what writes new recipes' : ''}.</Text>
      {isDevBuild && writers.includes('apple') ? <MeasureRecipes /> : null}
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: 20 },
    sectionTitle: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginTop: 24,
      marginBottom: 8,
      marginLeft: 4,
    },
    card: { backgroundColor: colors.surface, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10 },
    next: { marginTop: 24 },
    row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, minHeight: MIN_TAP_TARGET },
    title: { flexShrink: 1, fontSize: 16, color: colors.textPrimary },
    button: { minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    buttonText: { fontSize: 16, fontWeight: '600' },
    note: { fontSize: 13, color: colors.textSecondary, marginTop: 8, marginHorizontal: 4 },
  })
