import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Alert, FlatList, StyleSheet, TouchableOpacity, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { Stack, useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Text } from '../../components/ui/Text'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { useAnnounce } from '../../hooks/useAnnounce'
import { useRecipesQuery } from '../../hooks/queries/useRecipesQuery'
import { batchAsOne, closeBatch, getBatch, leaveQuestion, setQueue, subscribeBatch, type BatchItem } from '../../lib/recipe-import/batch'
import { hasPendingDraft, setPendingDraft } from '../../lib/recipe-import/draft'

const NO_ITEMS: readonly BatchItem[] = []
const nameKey = (title: string) => title.trim().toLowerCase()

/**
 * The recipes found in one file or pasted text. The user chooses some and goes
 * through them on the normal review form, one after the other, or taps one to
 * open it alone. Nothing is saved without that form. The list lives in memory:
 * leaving it loses the recipes that are not saved, and it says so first.
 */
export default function ImportListScreen() {
  const { host } = useLocalSearchParams<{ host?: string }>()
  const router = useRouter()
  const navigation = useNavigation()
  const insets = useSafeAreaInsets()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('list')
  const batch = useSyncExternalStore(subscribeBatch, getBatch)
  const { data: recipes } = useRecipesQuery()
  // What the user ticked or unticked; every other recipe has its default.
  const [ticks, setTicks] = useState<Readonly<Record<string, boolean>>>({})
  const leaving = useRef(false)
  // Set at once on the first tap, so a double tap does not open two forms for one recipe.
  const opening = useRef(false)
  const [focused, setFocused] = useState(false)
  useFocusEffect(
    useCallback(() => {
      opening.current = false
      setFocused(true)
      return () => setFocused(false)
    }, [])
  )

  const items = batch?.items ?? NO_ITEMS
  // Names of recipes that were there before this list: probably imported earlier, so not chosen by default.
  const known = useMemo(() => {
    const savedHere = new Set(items.map((i) => i.savedId))
    return new Set((recipes ?? []).filter((r) => !savedHere.has(r.id)).map((r) => nameKey(r.title)))
  }, [recipes, items])
  const isChosen = (i: BatchItem) => i.savedId === null && (ticks[i.id] ?? !known.has(nameKey(i.title)))
  const open = items.filter((i) => i.savedId === null)
  const chosen = items.filter(isChosen)
  const savedCount = items.length - open.length
  const progress = savedCount > 0 ? `${savedCount} of ${items.length} saved` : null
  // Read out when the list is shown again. While a form is open, the form speaks.
  useAnnounce(focused ? progress : null)
  const allChosen = open.length > 0 && chosen.length === open.length

  useEffect(() => () => closeBatch(), [])

  // Back asks first while chosen recipes are not saved.
  const ask = chosen.length > 0
  useEffect(() => {
    if (!ask) return
    return navigation.addListener('beforeRemove', (e) => {
      if (leaving.current) return
      e.preventDefault()
      const q = leaveQuestion(items, chosen)
      Alert.alert(q.title, q.message, [
        { text: 'Stay', style: 'cancel' },
        { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(e.data.action) },
      ])
    })
  })

  const review = (ids: readonly string[]) => {
    if (opening.current) return
    opening.current = true
    setQueue(ids)
    router.push({ pathname: '/recipe/new', params: { import: '1', item: ids[0] } })
  }

  const openItem = (i: BatchItem) => {
    if (i.savedId === null) {
      review([i.id])
      return
    }
    if (opening.current) return
    opening.current = true
    router.push(`/recipe/${i.savedId}`)
  }

  const tickAll = (on: boolean) => setTicks(Object.fromEntries(open.map((i) => [i.id, on])))

  const done = () => {
    if (opening.current) return
    opening.current = true
    // Opened from the New Recipe form: that form was only the way here.
    if (host === 'form' && savedCount > 0) router.dismiss(2)
    else router.back()
  }

  // The split can be wrong. The whole text then goes the way of a single recipe.
  const importAsOne = () => {
    if (opening.current) return
    opening.current = true
    const go = () => {
      const draft = batchAsOne()
      if (!draft) return
      leaving.current = true
      setPendingDraft(draft)
      if (host === 'form' && !hasPendingDraft()) router.back()
      else router.replace('/recipe/new?import=1')
    }
    if (savedCount === 0) {
      go()
      return
    }
    Alert.alert(
      'Open the text as one recipe?',
      `${savedCount === 1 ? 'The recipe that you saved stays' : `The ${savedCount} recipes that you saved stay`}. The form then holds the whole text.`,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => (opening.current = false) },
        { text: 'Open', onPress: go },
      ]
    )
  }

  const header = (
    <View style={styles.header}>
      <Text style={styles.help}>
        {items.length === 0
          ? 'This list is closed. Import the text again to see its recipes.'
          : `This text ${batch?.certain ? 'holds' : 'may hold'} ${items.length} recipes. Choose the ones that you want and check them one after the other, or tap a name to open only that one. Nothing is saved until you save it on the next screen.`}
      </Text>
      {batch ? (
        <TouchableOpacity
          style={styles.textButton}
          onPress={importAsOne}
          accessibilityRole="button"
          accessibilityHint="Opens the whole text as a single recipe to check"
        >
          <Text style={[styles.textButtonText, { color: accent }]}>This is one recipe</Text>
        </TouchableOpacity>
      ) : null}
      {progress ? (
        <Text style={styles.progress} accessibilityLiveRegion="polite">
          {progress}
        </Text>
      ) : null}
      {open.length > 1 ? (
        <TouchableOpacity
          style={styles.textButton}
          onPress={() => tickAll(!allChosen)}
          accessibilityRole="button"
          accessibilityLabel={allChosen ? 'Choose none of the recipes' : 'Choose all recipes'}
        >
          <Text style={[styles.textButtonText, { color: accent }]}>{allChosen ? 'Choose none' : 'Choose all'}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  )

  const footer = (
    <View style={styles.footer}>
      {batch?.other ? (
        <View style={styles.other}>
          <Text style={styles.otherTitle}>Not part of a recipe</Text>
          <Text style={styles.help}>This text is not imported.</Text>
          <Text style={styles.otherText} selectable>
            {batch.other}
          </Text>
        </View>
      ) : null}
    </View>
  )

  return (
    <View style={styles.container}>
      {/* iOS closes a screen from its own back button and the edge swipe without asking beforeRemove. While there is
          something to ask, both are off and this button takes their place. */}
      <Stack.Screen
        options={{
          title: 'Choose recipes',
          gestureEnabled: !ask,
          headerBackVisible: !ask,
          headerLeft: ask
            ? () => (
                <TouchableOpacity style={styles.back} onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back">
                  <MaterialCommunityIcons name="chevron-left" size={32} color={accent} />
                </TouchableOpacity>
              )
            : undefined,
        }}
      />
      <FlatList
        style={styles.list}
        data={items}
        keyExtractor={(i) => i.id}
        extraData={[ticks, known]}
        contentContainerStyle={[contentStyle, styles.content]}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        renderItem={({ item }) => (
          <Row
            item={item}
            chosen={isChosen(item)}
            known={known.has(nameKey(item.title))}
            onTick={(on) => setTicks((t) => ({ ...t, [item.id]: on }))}
            onOpen={() => openItem(item)}
            accent={accent}
            colors={colors}
            styles={styles}
          />
        )}
      />
      <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
        <TouchableOpacity
          style={[styles.primary, { backgroundColor: accent }]}
          onPress={() => (chosen.length > 0 ? review(chosen.map((i) => i.id)) : done())}
          accessibilityRole="button"
        >
          <Text style={styles.primaryText}>
            {chosen.length === 0 ? 'Done' : chosen.length === 1 ? 'Check 1 recipe' : `Check ${chosen.length} recipes`}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

interface RowProps {
  item: BatchItem
  chosen: boolean
  known: boolean
  onTick: (on: boolean) => void
  onOpen: () => void
  accent: string
  colors: Palette
  styles: ReturnType<typeof makeStyles>
}

function Row({ item, chosen, known, onTick, onOpen, accent, colors, styles }: RowProps) {
  const saved = item.savedId !== null
  const note = saved ? 'Saved' : known ? 'You have a recipe with this name' : null
  return (
    <View style={styles.row}>
      {saved ? (
        <View style={styles.tick}>
          <MaterialCommunityIcons name="check-circle" size={24} color={colors.success} />
        </View>
      ) : (
        <TouchableOpacity
          style={styles.tick}
          onPress={() => onTick(!chosen)}
          accessibilityRole="checkbox"
          accessibilityLabel={`Choose ${item.title}`}
          accessibilityState={{ checked: chosen }}
        >
          <MaterialCommunityIcons
            name={chosen ? 'checkbox-marked' : 'checkbox-blank-outline'}
            size={24}
            color={chosen ? accent : colors.textSecondary}
          />
        </TouchableOpacity>
      )}
      <TouchableOpacity
        style={styles.open}
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`${saved ? 'Open' : 'Check'} ${item.title}${note ? `, ${note}` : ''}`}
      >
        <View style={styles.names}>
          <Text style={styles.name}>{item.title}</Text>
          {note ? <Text style={styles.note}>{note}</Text> : null}
        </View>
        <MaterialCommunityIcons name="chevron-right" size={24} color={colors.textSecondary} />
      </TouchableOpacity>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    list: { flex: 1 },
    back: { minWidth: MIN_TAP_TARGET, minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
    content: { paddingVertical: spacing.lg, gap: spacing.sm },
    header: { gap: spacing.sm },
    help: { fontSize: 14, color: colors.textSecondary },
    progress: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    textButton: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
    textButtonText: { fontSize: 16, fontWeight: '600' },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
    },
    tick: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
    open: { flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingVertical: spacing.sm, paddingRight: spacing.sm, gap: spacing.sm },
    names: { flex: 1, gap: 2 },
    name: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    note: { fontSize: 14, color: colors.textSecondary },
    footer: { gap: spacing.sm, marginTop: spacing.sm },
    other: { borderRadius: 10, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: spacing.xs },
    otherTitle: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
    otherText: { fontSize: 14, color: colors.textPrimary },
    bar: {
      borderTopWidth: 1,
      borderTopColor: colors.border,
      backgroundColor: colors.background,
      paddingTop: spacing.md,
      paddingHorizontal: spacing.lg,
      alignItems: 'center',
    },
    primary: { width: '100%', maxWidth: 480, minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
    primaryText: { fontSize: 16, fontWeight: '600', color: colors.textOnAccent, textAlign: 'center' },
  })
