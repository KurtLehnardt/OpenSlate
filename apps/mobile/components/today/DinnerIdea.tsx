/**
 * The dinner tile when tonight is not planned (docs/specs/recipe-ideas.md 5.1): the idea that Meals shows first, one
 * reason, its warnings, "Plan it" and "Another idea". It is mounted only then, so that a planned dinner costs nothing.
 * Without an idea it draws `children`, the tile that says "Not planned".
 */
import React, { useRef, useState, type ReactNode } from 'react'
import { AccessibilityInfo, StyleSheet, View } from 'react-native'
import { useIdeaSettings } from '../../hooks/useIdeaSettings'
import { useSuggestions } from '../../hooks/useSuggestions'
import type { Leftover } from '../../lib/recipe-ideas/leftover-food'
import { planAndTell, usedUpAndTell } from '../../lib/recipe-ideas/plan-toast'
import type { Idea } from '../../lib/recipe-ideas/suggestions'
import { shownIdea, tileIdeaWords, tileLeftoverWords } from '../../lib/today/dinner'
import { buttonsStacked, type TodayMetrics } from '../../lib/today/layout'
import { TileButton, TileCard, TileHeading, TileOpen, tileText } from './TileCard'
import { TodayText } from './TodayText'
import { useTodayToast } from './TodayToasts'

const PLAN = 'Plan it'
const ANOTHER = 'Another idea'
const USED_UP = 'Used up'
/** What the tile can show, by the id that "Another idea" steps with. */
type Offer = { recipeId: string } & ({ idea: Idea; leftover?: undefined } | { leftover: Leftover; idea?: undefined })

/** A long title must be read from across the kitchen: it gets a third line, not smaller letters. */
const TITLE_LINES = 3

interface Props {
  metrics: TodayMetrics
  width: number
  /** As a tap on the words of the planned tile. */
  onOpen: () => void
  children: ReactNode
}

export function DinnerIdea(props: Props) {
  // Nothing of the suggestions is read while they are switched off.
  return useIdeaSettings()?.enabled ? <Suggested {...props} /> : <>{props.children}</>
}

function Suggested({ metrics, width, onOpen, children }: Props) {
  const { ideas, warnings, foodRules, planning, plan, undo, dinnerName, dinnerOn, today, leftovers, planLeftover, markUsedUp, putBack } = useSuggestions(true, true)
  const showToast = useTodayToast()
  const [chosen, setChosen] = useState<string | null>(null)
  // Leftovers come before any recipe.
  const offers: Offer[] = [...leftovers.map((leftover) => ({ recipeId: leftover.id, leftover })), ...ideas.map((idea) => ({ recipeId: idea.recipeId, idea }))]
  const now = shownIdea(offers, chosen)
  // While the dinner is written, and until the tile has read it, the idea stays as it is: "Not planned" must not come up
  // in between.
  const kept = useRef(now)
  if (!planning && !dinnerOn?.(today)) kept.current = now
  const shown = kept.current
  if (!shown) return <>{children}</>

  const { idea: offer, next } = shown
  const { leftover } = offer
  const settings = { warning: warnings.length > 0, foodRules }
  const wordsOf = (of: Offer) => (of.leftover ? tileLeftoverWords(of.leftover, settings) : tileIdeaWords(of.idea, settings))
  const titleOf = (of: Offer) => of.leftover?.title ?? of.idea!.title
  const words = wordsOf(offer)
  const dish = leftover?.dish ?? offer.idea!.title
  const stacked = buttonsStacked(metrics, width, next ? [PLAN, ANOTHER] : [PLAN])
  const planIt = () =>
    void planAndTell(
      leftover
        ? { idea: { recipeId: leftover.id, title: leftover.mealTitle }, when: 'today', dinnerName, plan: planLeftover, undo, showToast }
        : { idea: offer.idea!, when: 'today', dinnerName, plan, undo, showToast }
    )
  // The tile changes without a word, so VoiceOver is told the dish it shows now, and what to know before planning it.
  const another = (recipeId: string) => {
    setChosen(recipeId)
    const to = shownIdea(offers, recipeId)?.idea
    if (to) AccessibilityInfo.announceForAccessibility([`${titleOf(to)}.`, ...wordsOf(to).warnings].join(' '))
  }

  return (
    <TileCard metrics={metrics}>
      <TileHeading metrics={metrics} icon="silverware-fork-knife" label={words.heading} lines={2} />
      <TileOpen metrics={metrics} label={words.label} hint="Opens the meal planner" onPress={onOpen}>
        <TodayText style={[tileText(metrics.size.dish), styles.dish]} numberOfLines={metrics.uncut ? undefined : TITLE_LINES}>
          {titleOf(offer)}
        </TodayText>
        {words.reason ? <TodayText style={tileText(metrics.size.sides)}>{words.reason}</TodayText> : null}
        {/* No line limit, and below a title that has one: a long title never pushes a warning away. */}
        {words.warnings.map((text) => (
          <TodayText key={text} style={[tileText(metrics.size.sides), styles.warning]}>
            {text}
          </TodayText>
        ))}
      </TileOpen>
      {/* Leftovers have a third button: the row wraps, so that "Plan it" and "Used up" stay side by side. */}
      <View style={[leftover ? styles.wrap : stacked ? styles.stacked : styles.row, { gap: metrics.tileGap, marginTop: metrics.tile.gap }]}>
        <TileButton metrics={metrics} strong text={PLAN} label={PLAN} hint={`Plans ${dish} for tonight`} onPress={planIt} disabled={planning} busy={planning} />
        {leftover ? (
          <TileButton
            metrics={metrics}
            text={USED_UP}
            label={USED_UP}
            hint={`Removes ${dish} from the leftovers`}
            onPress={() => void usedUpAndTell({ leftover, markUsedUp, putBack, showToast })}
            disabled={planning}
          />
        ) : null}
        {next ? <TileButton metrics={metrics} text={ANOTHER} label={ANOTHER} onPress={() => another(next)} disabled={planning} /> : null}
      </View>
    </TileCard>
  )
}

const styles = StyleSheet.create({
  dish: { fontWeight: '700' },
  warning: { fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center' },
  stacked: { alignItems: 'flex-start' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
})
