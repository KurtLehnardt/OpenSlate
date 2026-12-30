import React, { useMemo, useRef } from 'react'
import { ActionSheetIOS, Alert, findNodeHandle, Modal, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { usePresented } from '../../hooks/usePresented'
import { ALLERGY_DISCLAIMER } from '../../lib/meal-plan/settings'
import { leftoverLabel, type Leftover } from '../../lib/recipe-ideas/leftover-food'
import type { Idea, IdeaDay } from '../../lib/recipe-ideas/suggestions'
import { emptyWords, ideaLabel, ideaReason, ideasHeading, notKnownText, notNowLabel, whenWord } from '../../lib/recipe-ideas/words'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'
import { RecipeImage } from '../recipes/RecipeImage'
import { Text } from '../ui/Text'

interface Props {
  visible: boolean
  when: IdeaDay['when']
  ideas: readonly Idea[]
  /** Listed above the ideas. */
  leftovers: readonly Leftover[]
  onOpenLeftover: (leftover: Leftover) => void
  onPlanLeftover: (leftover: Leftover) => void
  onUsedUp: (leftover: Leftover) => void
  empty: Parameters<typeof emptyWords>[0]
  /** Food settings that nobody enforces. */
  warnings: readonly string[]
  foodRules: boolean
  busy: boolean
  onClose: () => void
  /** The sheet has gone from the screen (iOS). */
  onClosed: () => void
  onOpen: (idea: Idea) => void
  onPlan: (idea: Idea) => void
  onNotNow: (idea: Idea) => void
  onNever: (idea: Idea) => void
  onHide: () => void
  onShowAgain: () => void
  onAddRecipe: () => void
  onFoodSettings: () => void
  /** "What can I make?" */
  onMake: () => void
}

/** "More ideas" (docs/specs/recipe-ideas.md 5.1): the three ideas with their pictures and reasons, or why there are none. */
export function IdeasSheet(props: Props) {
  const { visible, when, ideas, leftovers, empty, warnings, foodRules, onClose, onClosed, onShowAgain, onAddRecipe, onFoodSettings, onMake } = props
  const modalVisible = usePresented(visible)
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const none = ideas.length === 0 ? emptyWords(empty, when) : null
  const help = { recipe: onAddRecipe, settings: onFoodSettings, again: onShowAgain }

  return (
    <Modal visible={modalVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose} onDismiss={onClosed}>
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Text style={styles.heading} accessibilityRole="header">
            {ideasHeading(when)}
          </Text>
          <TouchableOpacity style={styles.close} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close">
            <Text style={[styles.closeText, { color: accent }]}>Close</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={styles.content}>
          {warnings.length > 0 ? (
            <View style={styles.warning}>
              {warnings.map((text) => (
                <Text key={text} style={styles.text}>
                  {text}
                </Text>
              ))}
              <TouchableOpacity style={styles.button} onPress={onFoodSettings} accessibilityRole="button" accessibilityLabel="Food settings">
                <Text style={styles.buttonText}>Food settings</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {leftovers.map((leftover) => (
            <LeftoverCard key={leftover.id} leftover={leftover} {...props} />
          ))}
          {ideas.map((idea) => (
            <IdeaCard key={idea.recipeId} idea={idea} {...props} />
          ))}
          {none ? (
            <View style={styles.none}>
              <Text style={styles.text}>{none.text}</Text>
              {none.button ? (
                <TouchableOpacity style={styles.button} onPress={help[none.button.does]} accessibilityRole="button" accessibilityLabel={none.button.label}>
                  <Text style={styles.buttonText}>{none.button.label}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
          <TouchableOpacity style={styles.make} onPress={onMake} accessibilityRole="button" accessibilityLabel="What can I make?">
            <Text style={[styles.makeText, { color: accent }]}>What can I make?</Text>
          </TouchableOpacity>
          {foodRules ? <Text style={styles.note}>{ALLERGY_DISCLAIMER}</Text> : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  )
}

function IdeaCard({ idea, when, foodRules, busy, onOpen, onPlan, onNotNow, onNever, onHide }: Props & { idea: Idea }) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const notKnown = notKnownText(idea, foodRules)
  const menuRef = useRef<React.ComponentRef<typeof TouchableOpacity>>(null)

  const openMenu = () => {
    const choices = [
      { label: notNowLabel(when), run: () => onNotNow(idea) },
      { label: 'Never suggest', run: () => onNever(idea) },
      { label: 'Hide suggestions', run: onHide },
    ]
    if (Platform.OS !== 'ios') {
      Alert.alert(idea.title, undefined, choices.map(({ label, run }) => ({ text: label, onPress: run })), { cancelable: true })
      return
    }
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: idea.title,
        options: [...choices.map((c) => c.label), 'Cancel'],
        cancelButtonIndex: choices.length,
        // On an iPad the menu is a popover at the button that opened it.
        anchor: Platform.isPad ? (findNodeHandle(menuRef.current) ?? undefined) : undefined,
      },
      (index) => choices[index]?.run()
    )
  }

  return (
    <View style={styles.card}>
      <TouchableOpacity
        style={styles.dish}
        onPress={() => onOpen(idea)}
        accessibilityRole="button"
        accessibilityLabel={ideaLabel(idea, notKnown)}
        accessibilityHint="Opens the recipe"
      >
        <RecipeImage value={idea.recipe.image_url} style={styles.picture} label={`Photo of ${idea.title}`} />
        <View style={styles.words}>
          <Text style={styles.title}>{idea.title}</Text>
          {notKnown ? <Text style={styles.text}>{notKnown}</Text> : null}
          {idea.sentences.length > 0 ? <Text style={styles.text}>{ideaReason(idea)}</Text> : null}
          {idea.toBuy ? <Text style={styles.toBuy}>{idea.toBuy}</Text> : null}
        </View>
      </TouchableOpacity>
      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.button, styles.plan, { backgroundColor: accent, borderColor: accent }, busy && styles.busy]}
          onPress={() => onPlan(idea)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`Plan it: ${idea.title}`}
          accessibilityHint={`Plans it for ${whenWord(when)}`}
          accessibilityState={{ disabled: busy, busy }}
        >
          <Text style={[styles.buttonText, styles.planText]}>Plan it</Text>
        </TouchableOpacity>
        <TouchableOpacity ref={menuRef} style={styles.button} onPress={openMenu} accessibilityRole="button" accessibilityLabel={`More for ${idea.title}`}>
          <Ionicons name="ellipsis-horizontal" size={22} color={colors.textPrimary} />
        </TouchableOpacity>
      </View>
    </View>
  )
}

function LeftoverCard({ leftover, when, busy, onOpenLeftover, onPlanLeftover, onUsedUp }: Props & { leftover: Leftover }) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])

  return (
    <View style={styles.card}>
      <TouchableOpacity
        style={styles.dish}
        onPress={() => onOpenLeftover(leftover)}
        accessibilityRole="button"
        accessibilityLabel={leftoverLabel(leftover)}
        accessibilityHint="Opens it in the pantry"
      >
        <View style={styles.words}>
          <Text style={styles.title}>{leftover.title}</Text>
          {leftover.problem ? <Text style={styles.text}>{leftover.problem}</Text> : null}
          <Text style={styles.text}>{leftover.useBy}</Text>
        </View>
      </TouchableOpacity>
      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.button, styles.plan, { backgroundColor: accent, borderColor: accent }, busy && styles.busy]}
          onPress={() => onPlanLeftover(leftover)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`Plan it: ${leftover.title}`}
          accessibilityHint={`Plans it for ${whenWord(when)}`}
          accessibilityState={{ disabled: busy, busy }}
        >
          <Text style={[styles.buttonText, styles.planText]}>Plan it</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.button, busy && styles.busy]}
          onPress={() => onUsedUp(leftover)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`Used up: ${leftover.dish}`}
          accessibilityState={{ disabled: busy, busy }}
        >
          <Text style={styles.buttonText}>Used up</Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    heading: { flex: 1, fontSize: 18, fontWeight: '700', color: colors.textPrimary },
    close: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, alignItems: 'flex-end', justifyContent: 'center' },
    closeText: { fontSize: 16, fontWeight: '600' },
    content: { padding: spacing.lg, gap: spacing.md },
    card: { gap: spacing.md, padding: spacing.md, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    dish: { flexDirection: 'row', gap: spacing.md, minHeight: MIN_TAP_TARGET },
    picture: { width: 96, height: 96, borderRadius: 8, backgroundColor: colors.surfaceSecondary },
    words: { flex: 1, gap: 4 },
    title: { fontSize: 20, fontWeight: '700', color: colors.textPrimary },
    text: { fontSize: 16, color: colors.textPrimary },
    toBuy: { fontSize: 15, color: colors.textSecondary },
    actions: { flexDirection: 'row', gap: spacing.sm },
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
    plan: { flex: 1 },
    buttonText: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    planText: { color: colors.textOnAccent },
    busy: { opacity: 0.5 },
    warning: { gap: spacing.sm, padding: spacing.md, borderRadius: 12, borderWidth: 2, borderColor: colors.warning, backgroundColor: colors.surface },
    none: { gap: spacing.md, paddingVertical: spacing.lg },
    make: { alignSelf: 'flex-start', minHeight: 48, justifyContent: 'center' },
    makeText: { fontSize: 15, fontWeight: '600' },
    note: { fontSize: 13, color: colors.textSecondary },
  })
